import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../database/prisma.service';
import {
  AccountStatus,
  GuestOtpVerificationStatus,
  type RoleCode,
  StaffStatus,
  UserType,
} from '../../generated/prisma/client';
import {
  ACTOR_TOKEN_VERIFIER,
  type ActorTokenVerifier,
  type AuthenticatedActor,
} from '../auth/actor-context';
import { AUTH_ERROR_CODES } from '../auth/auth-errors';
import { AppException } from '../exceptions/app.exception';
import type { RequestWithActor } from '../decorators/current-actor.decorator';
import {
  ALLOWED_ACTOR_KINDS_KEY,
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_STAFF_ROLES_KEY,
} from '../decorators/require-actor.decorator';

@Injectable()
export class ActorContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    @Inject(ACTOR_TOKEN_VERIFIER) private readonly tokenVerifier: ActorTokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithActor>();
    const actor = await this.resolveActor(request);
    request.actor = actor;

    const allowedKinds = this.reflector.getAllAndOverride<Array<AuthenticatedActor['kind']>>(
      ALLOWED_ACTOR_KINDS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (allowedKinds && !allowedKinds.includes(actor.kind)) {
      throw new ForbiddenException('You do not have permission to access this resource.');
    }

    const requiredRoles = this.reflector.getAllAndOverride<RoleCode[]>(REQUIRED_STAFF_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiredRoles && requiredRoles.length > 0) {
      if (actor.kind !== 'STAFF' || !requiredRoles.some((role) => actor.roles.includes(role))) {
        throw new ForbiddenException('Required staff privilege is missing.');
      }
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredPermissions && requiredPermissions.length > 0) {
      if (
        actor.kind !== 'STAFF' ||
        !requiredPermissions.every((perm) => actor.permissions.includes(perm))
      ) {
        throw new ForbiddenException('Required permission is missing.');
      }
    }

    return true;
  }

  private async resolveActor(request: RequestWithActor): Promise<AuthenticatedActor> {
    const authHeader = request.header('authorization');
    const guestHeader = request.header('x-guest-order-token');

    if (authHeader !== undefined) {
      const trimmedAuth = authHeader.trim();
      if (trimmedAuth.length > 0) {
        if (/^Bearer$/i.test(trimmedAuth)) {
          throw new AppException(
            'Authentication is required to access this resource',
            HttpStatus.UNAUTHORIZED,
            AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
          );
        }

        const bearerMatch = /^Bearer\s+(.+)$/i.exec(trimmedAuth);
        if (!bearerMatch) {
          throw new AppException(
            'The authentication credentials are invalid',
            HttpStatus.UNAUTHORIZED,
            AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
          );
        }

        const token = bearerMatch[1]?.trim() ?? '';
        if (!token) {
          throw new AppException(
            'Authentication is required to access this resource',
            HttpStatus.UNAUTHORIZED,
            AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
          );
        }

        const claims = await this.tokenVerifier.verifyToken(token, 'bearer');
        if (claims.sid) {
          request.authSessionId = claims.sid;
        }
        return this.loadUserActor(claims.sub, claims.kind, claims.sid, claims.jti);
      }
    }

    if (guestHeader !== undefined) {
      const trimmedGuest = guestHeader.trim();
      if (trimmedGuest.length === 0) {
        throw new AppException(
          'Guest order verification is required',
          HttpStatus.UNAUTHORIZED,
          AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_REQUIRED,
        );
      }
      const claims = await this.tokenVerifier.verifyToken(trimmedGuest, 'guest');
      return this.loadGuestActor(claims.orderId, claims.otpVerificationRef);
    }

    throw new AppException(
      'Authentication is required to access this resource',
      HttpStatus.UNAUTHORIZED,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );
  }

  private async loadUserActor(
    userId: string,
    expectedKind: 'CUSTOMER' | 'GUEST' | 'STAFF',
    sessionId?: string,
    tokenJti?: string,
  ): Promise<AuthenticatedActor> {
    if (sessionId) {
      const session = await this.prisma.authSession.findUnique({
        where: { id: sessionId },
        select: {
          userId: true,
          accessTokenJti: true,
          revokedAt: true,
          expiresAt: true,
        },
      });
      if (!session || session.userId !== userId || (tokenJti && session.accessTokenJti !== tokenJti)) {
        throw new AppException(
          'The authentication credentials are invalid',
          HttpStatus.UNAUTHORIZED,
          AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
        );
      }
      if (session.revokedAt) {
        throw new AppException(
          'This session has been revoked. Please sign in again',
          HttpStatus.UNAUTHORIZED,
          AUTH_ERROR_CODES.AUTH_SESSION_REVOKED,
        );
      }
      if (session.expiresAt <= new Date()) {
        throw new AppException(
          'Your authentication session has expired. Please authenticate again',
          HttpStatus.UNAUTHORIZED,
          AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
        );
      }
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        customerProfile: { select: { id: true } },
        staffProfile: { select: { id: true, staffStatus: true } },
        userRoles: {
          where: { revokedAt: null },
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: { select: { identifier: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!user || user.accountStatus !== AccountStatus.ACTIVE) {
      throw new AppException(
        'The authentication credentials are invalid',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
      );
    }

    if (expectedKind === 'CUSTOMER') {
      if (user.userType !== UserType.CUSTOMER || !user.customerProfile) {
        throw new ForbiddenException('Customer profile is required.');
      }
      return {
        kind: 'CUSTOMER',
        userId: user.id,
        customerId: user.customerProfile.id,
      };
    }

    if (expectedKind === 'STAFF') {
      if (
        user.userType !== UserType.STAFF ||
        !user.staffProfile ||
        user.staffProfile.staffStatus !== StaffStatus.ACTIVE
      ) {
        throw new ForbiddenException('Active staff profile is required.');
      }

      const roles = user.userRoles.map((ur) => ur.role.code);
      const permissions = Array.from(
        new Set(
          user.userRoles.flatMap((ur) =>
            ur.role.rolePermissions.map((rp) => rp.permission.identifier),
          ),
        ),
      );

      return {
        kind: 'STAFF',
        userId: user.id,
        staffId: user.staffProfile.id,
        roles,
        permissions,
      };
    }

    throw new AppException(
      'The authentication credentials are invalid',
      HttpStatus.UNAUTHORIZED,
      AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
    );
  }

  private async loadGuestActor(
    orderId?: string,
    otpVerificationRef?: string,
  ): Promise<AuthenticatedActor> {
    if (!orderId || !otpVerificationRef) {
      throw new AppException(
        'Guest order verification failed',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID,
      );
    }

    const order = await this.prisma.customerOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        customerId: true,
        guestMobileNumber: true,
        guestOtpVerificationStatus: true,
        guestOtpVerificationRef: true,
      },
    });

    if (
      !order ||
      order.customerId !== null ||
      !order.guestMobileNumber ||
      order.guestOtpVerificationStatus !== GuestOtpVerificationStatus.VERIFIED ||
      !order.guestOtpVerificationRef ||
      order.guestOtpVerificationRef !== otpVerificationRef
    ) {
      throw new AppException(
        'Guest order verification failed',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID,
      );
    }

    return {
      kind: 'GUEST',
      orderId: order.id,
      guestMobileNumber: order.guestMobileNumber,
      otpVerificationRef: order.guestOtpVerificationRef,
    };
  }
}
