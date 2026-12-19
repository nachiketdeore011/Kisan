import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  AccountStatus,
  AuthAuditEventType,
  AuthOtpPurpose,
  GuestOtpVerificationStatus,
  PreferredLanguage,
  StaffStatus,
  UserType,
} from '../../generated/prisma/client';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import { normalizeIndianMobile, verifyPassword } from './auth-crypto.util';
import { AuthOtpService } from './auth-otp.service';
import { AuthSessionService } from './auth-session.service';
import type {
  RefreshTokenDto,
  SendCustomerOtpDto,
  SendGuestOrderOtpDto,
  StaffLoginDto,
  VerifyCustomerOtpDto,
  VerifyGuestOrderOtpDto,
} from './dto/auth.dto';

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
}

@Injectable()
export class AuthService {
  private readonly staffMaxFailedAttempts = 5;
  private readonly staffLockMinutes = 15;

  constructor(
    private readonly prisma: PrismaService,
    private readonly otpService: AuthOtpService,
    private readonly sessionService: AuthSessionService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  async sendCustomerOtp(dto: SendCustomerOtpDto, meta: RequestMeta) {
    const mobile = normalizeIndianMobile(dto.mobileNumber);
    if (!mobile) {
      throw new AppException(
        'Please provide a valid mobile number',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
      );
    }

    const purpose =
      dto.purpose === AuthOtpPurpose.CUSTOMER_REGISTER
        ? AuthOtpPurpose.CUSTOMER_REGISTER
        : AuthOtpPurpose.CUSTOMER_LOGIN;

    return this.otpService.issueOtpChallenge({
      targetMobile: mobile,
      purpose,
      ...meta,
    });
  }

  async verifyCustomerOtp(dto: VerifyCustomerOtpDto, meta: RequestMeta) {
    const mobile = normalizeIndianMobile(dto.mobileNumber);
    if (!mobile) {
      throw new AppException(
        'Please provide a valid mobile number',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
      );
    }

    await this.otpService.verifyAndConsumeOtp({
      challengeId: dto.challengeId,
      targetMobile: mobile,
      otp: dto.otp,
      allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN, AuthOtpPurpose.CUSTOMER_REGISTER],
      ...meta,
    });

    const now = new Date();
    let user = await this.prisma.user.findUnique({
      where: { mobileNumber: mobile },
      include: { customerProfile: true },
    });
    let isNewCustomer = false;

    if (user) {
      if (user.userType !== UserType.CUSTOMER) {
        throw new AppException(
          'This mobile number cannot be used for customer OTP login',
          HttpStatus.FORBIDDEN,
          AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
        );
      }
      if (user.accountStatus !== AccountStatus.ACTIVE) {
        throw new AppException(
          'Your account is not active. Please contact support',
          HttpStatus.FORBIDDEN,
          AUTH_ERROR_CODES.AUTH_ACCOUNT_INACTIVE,
        );
      }

      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: now },
        include: { customerProfile: true },
      });

      await this.prisma.authAuditEvent.create({
        data: {
          userId: user.id,
          eventType: AuthAuditEventType.CUSTOMER_LOGIN_SUCCEEDED,
          ipAddress: meta.ipAddress?.slice(0, 64),
          userAgent: meta.userAgent?.slice(0, 400),
          correlationId: meta.correlationId,
        },
      });
    } else {
      isNewCustomer = true;
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            mobileNumber: mobile,
            email: dto.email?.trim().toLowerCase() || null,
            userType: UserType.CUSTOMER,
            accountStatus: AccountStatus.ACTIVE,
            lastLoginAt: now,
            customerProfile: {
              create: {
                fullName: dto.fullName?.trim() || 'Customer',
                preferredLanguage: dto.preferredLanguage ?? PreferredLanguage.ENGLISH,
              },
            },
          },
          include: { customerProfile: true },
        });
        await tx.authAuditEvent.create({
          data: {
            userId: created.id,
            eventType: AuthAuditEventType.CUSTOMER_REGISTERED,
            ipAddress: meta.ipAddress?.slice(0, 64),
            userAgent: meta.userAgent?.slice(0, 400),
            correlationId: meta.correlationId,
          },
        });
        return created;
      });
    }

    const tokens = await this.sessionService.createSession({
      userId: user.id,
      userType: UserType.CUSTOMER,
      deviceInfo: dto.deviceInfo,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    if (this.domainEvents && !isNewCustomer) {
      void this.domainEvents.emitAuthSecurityAlert({
        userId: user.id,
        eventType: 'LOGIN_SUCCEEDED',
        eventRef: tokens.sessionId,
        correlationId: meta.correlationId,
      });
    }

    return {
      ...tokens,
      isNewCustomer,
      user: {
        id: user.id,
        customerId: user.customerProfile?.id ?? null,
        mobileNumber: user.mobileNumber,
        email: user.email,
        fullName: user.customerProfile?.fullName ?? null,
        preferredLanguage: user.customerProfile?.preferredLanguage ?? PreferredLanguage.ENGLISH,
        userType: user.userType,
      },
    };
  }

  async staffLogin(dto: StaffLoginDto, meta: RequestMeta) {
    if (!dto.email && !dto.employeeRef) {
      throw new AppException(
        'Email or employee reference is required',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS,
      );
    }

    const user = await this.prisma.user.findFirst({
      where: dto.email
        ? { email: dto.email.trim().toLowerCase(), userType: UserType.STAFF }
        : {
            userType: UserType.STAFF,
            staffProfile: { employeeRef: dto.employeeRef!.trim() },
          },
      include: {
        staffProfile: true,
        userRoles: {
          where: { revokedAt: null },
          include: {
            role: {
              include: {
                rolePermissions: { include: { permission: { select: { identifier: true } } } },
              },
            },
          },
        },
      },
    });

    if (!user || !user.staffProfile) {
      throw new AppException(
        'Invalid staff credentials',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS,
      );
    }

    const now = new Date();
    if (user.staffProfile.lockedUntil && user.staffProfile.lockedUntil > now) {
      throw new AppException(
        'Staff account is temporarily locked due to failed login attempts',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_ACCOUNT_LOCKED,
      );
    }

    if (
      user.accountStatus !== AccountStatus.ACTIVE ||
      user.staffProfile.staffStatus !== StaffStatus.ACTIVE
    ) {
      throw new AppException(
        'Staff account is not active',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_ACCOUNT_INACTIVE,
      );
    }

    const passwordValid =
      user.staffProfile.passwordHash !== null &&
      (await verifyPassword(dto.password, user.staffProfile.passwordHash));

    if (!passwordValid) {
      const nextFailures = user.staffProfile.failedLoginAttempts + 1;
      const shouldLock = nextFailures >= this.staffMaxFailedAttempts;
      await this.prisma.$transaction(async (tx) => {
        await tx.staffProfile.update({
          where: { id: user.staffProfile!.id },
          data: {
            failedLoginAttempts: nextFailures,
            lockedUntil: shouldLock
              ? new Date(now.getTime() + this.staffLockMinutes * 60 * 1000)
              : null,
          },
        });
        await tx.authAuditEvent.create({
          data: {
            userId: user.id,
            eventType: shouldLock
              ? AuthAuditEventType.STAFF_ACCOUNT_LOCKED
              : AuthAuditEventType.STAFF_LOGIN_FAILED,
            ipAddress: meta.ipAddress?.slice(0, 64),
            userAgent: meta.userAgent?.slice(0, 400),
            correlationId: meta.correlationId,
          },
        });
      });

      throw new AppException(
        shouldLock
          ? 'Staff account is temporarily locked due to failed login attempts'
          : 'Invalid staff credentials',
        shouldLock ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.UNAUTHORIZED,
        shouldLock
          ? AUTH_ERROR_CODES.AUTH_ACCOUNT_LOCKED
          : AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.staffProfile.update({
        where: { id: user.staffProfile!.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: now },
      });
      await tx.authAuditEvent.create({
        data: {
          userId: user.id,
          eventType: AuthAuditEventType.STAFF_LOGIN_SUCCEEDED,
          ipAddress: meta.ipAddress?.slice(0, 64),
          userAgent: meta.userAgent?.slice(0, 400),
          correlationId: meta.correlationId,
        },
      });
    });

    const tokens = await this.sessionService.createSession({
      userId: user.id,
      userType: UserType.STAFF,
      deviceInfo: dto.deviceInfo,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    if (this.domainEvents) {
      void this.domainEvents.emitAuthSecurityAlert({
        userId: user.id,
        eventType: 'LOGIN_SUCCEEDED',
        eventRef: tokens.sessionId,
        correlationId: meta.correlationId,
      });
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
      ...tokens,
      staff: {
        userId: user.id,
        staffId: user.staffProfile.id,
        employeeRef: user.staffProfile.employeeRef,
        fullName: user.staffProfile.fullName,
        email: user.email,
        mfaEnabled: user.staffProfile.mfaEnabled,
        roles,
        permissions,
      },
    };
  }

  async refresh(dto: RefreshTokenDto, meta: RequestMeta) {
    if (!dto.refreshToken) {
      throw new AppException(
        'Refresh token is required',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_REFRESH_TOKEN_REQUIRED,
      );
    }
    return this.sessionService.rotateRefreshToken({
      refreshToken: dto.refreshToken,
      ...meta,
    });
  }

  async logout(actor: AuthenticatedActor, sessionId: string | undefined, meta: RequestMeta) {
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Guest verification cannot log out a user session',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }

    if (sessionId) {
      await this.sessionService.revokeSession({
        sessionId,
        userId: actor.userId,
        reason: 'USER_LOGOUT',
        eventType: AuthAuditEventType.LOGOUT,
        ...meta,
      });
    }
    return { loggedOut: true };
  }

  async logoutAll(actor: AuthenticatedActor, meta: RequestMeta) {
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Guest verification cannot revoke user sessions',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }
    const revokedCount = await this.sessionService.revokeAllUserSessions({
      userId: actor.userId,
      reason: 'USER_LOGOUT_ALL',
      ...meta,
    });
    if (this.domainEvents) {
      void this.domainEvents.emitAuthSecurityAlert({
        userId: actor.userId,
        eventType: 'LOGOUT_ALL',
        eventRef: meta.correlationId ?? randomUUID(),
        correlationId: meta.correlationId,
      });
    }
    return { loggedOutAll: true, revokedCount };
  }

  async sendGuestOrderOtp(dto: SendGuestOrderOtpDto, meta: RequestMeta) {
    const mobile = normalizeIndianMobile(dto.mobileNumber);
    if (!mobile) {
      throw new AppException(
        'Please provide a valid mobile number',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
      );
    }

    const order = await this.prisma.customerOrder.findUnique({
      where: { orderNumber: dto.orderNumber.trim() },
      select: { id: true, customerId: true, guestMobileNumber: true },
    });

    if (
      !order ||
      order.customerId !== null ||
      !order.guestMobileNumber ||
      normalizeIndianMobile(order.guestMobileNumber) !== mobile
    ) {
      throw new AppException(
        'No matching guest order could be found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_GUEST_ORDER_NOT_FOUND,
      );
    }

    return this.otpService.issueOtpChallenge({
      targetMobile: mobile,
      purpose: AuthOtpPurpose.GUEST_ORDER_VERIFY,
      orderId: order.id,
      ...meta,
    });
  }

  async verifyGuestOrderOtp(dto: VerifyGuestOrderOtpDto, meta: RequestMeta) {
    const mobile = normalizeIndianMobile(dto.mobileNumber);
    if (!mobile) {
      throw new AppException(
        'Please provide a valid mobile number',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
      );
    }

    const order = await this.prisma.customerOrder.findUnique({
      where: { orderNumber: dto.orderNumber.trim() },
      select: { id: true, orderNumber: true, customerId: true, guestMobileNumber: true },
    });

    if (
      !order ||
      order.customerId !== null ||
      !order.guestMobileNumber ||
      normalizeIndianMobile(order.guestMobileNumber) !== mobile
    ) {
      throw new AppException(
        'No matching guest order could be found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_GUEST_ORDER_NOT_FOUND,
      );
    }

    await this.otpService.verifyAndConsumeOtp({
      challengeId: dto.challengeId,
      targetMobile: mobile,
      otp: dto.otp,
      allowedPurposes: [AuthOtpPurpose.GUEST_ORDER_VERIFY],
      orderId: order.id,
      ...meta,
    });

    const verificationRef = randomUUID();
    const now = new Date();
    await this.prisma.customerOrder.update({
      where: { id: order.id },
      data: {
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerifiedAt: now,
        guestOtpVerificationRef: verificationRef,
      },
    });

    const exp = Math.floor(now.getTime() / 1000) + 60 * 60;
    const guestOrderToken = this.sessionService.signClaims({
      kind: 'GUEST',
      sub: order.id,
      orderId: order.id,
      otpVerificationRef: verificationRef,
      exp,
    });

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      guestOrderToken,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }
}
