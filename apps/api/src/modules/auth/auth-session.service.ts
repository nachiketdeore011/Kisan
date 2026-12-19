import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/app.config';
import type { VerifiedActorClaims } from '../../common/auth/actor-context';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import { AuthAuditEventType, UserType } from '../../generated/prisma/client';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import { generateOpaqueToken, sha256Hex } from './auth-crypto.util';

export interface IssuedSessionTokens {
  sessionId: string;
  userType: UserType;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  tokenType: 'Bearer';
}

@Injectable()
export class AuthSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  private getAccessTtlSeconds(): number {
    const appCfg = this.configService.get<AppConfig>('app');
    return appCfg?.auth?.accessTokenTtlSeconds ?? 15 * 60;
  }

  private getRefreshTtlSeconds(): number {
    const appCfg = this.configService.get<AppConfig>('app');
    return appCfg?.auth?.refreshTokenTtlSeconds ?? 30 * 24 * 60 * 60;
  }

  private getSecret(): string {
    const appCfg = this.configService.get<AppConfig>('app');
    const secret = appCfg?.authTokenSecret ?? process.env.AUTH_TOKEN_SECRET;
    if (!secret || secret.length < 16) {
      throw new AppException(
        'Authentication token secret is not configured',
        HttpStatus.INTERNAL_SERVER_ERROR,
        'AUTH_MISCONFIGURED',
      );
    }
    return secret;
  }

  signClaims(claims: VerifiedActorClaims): string {
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const signature = createHmac('sha256', this.getSecret()).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  async createSession(params: {
    userId: string;
    userType: UserType;
    deviceInfo?: string;
    ipAddress?: string;
    userAgent?: string;
    tokenFamilyId?: string;
    rotatedFromSessionId?: string;
  }): Promise<IssuedSessionTokens> {
    const now = new Date();
    const sessionId = randomUUID();
    const jti = randomUUID();
    const tokenFamilyId = params.tokenFamilyId ?? randomUUID();
    const rawRefreshToken = generateOpaqueToken(32);
    const refreshTokenHash = sha256Hex(rawRefreshToken);

    const accessExpSeconds = Math.floor(now.getTime() / 1000) + this.getAccessTtlSeconds();
    const refreshExpiresAt = new Date(now.getTime() + this.getRefreshTtlSeconds() * 1000);

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        userId: params.userId,
        userType: params.userType,
        accessTokenJti: jti,
        refreshTokenHash,
        tokenFamilyId,
        rotatedFromSessionId: params.rotatedFromSessionId ?? null,
        deviceInfo: params.deviceInfo?.slice(0, 200),
        ipAddress: params.ipAddress?.slice(0, 64),
        userAgent: params.userAgent?.slice(0, 400),
        expiresAt: refreshExpiresAt,
      },
    });

    const accessToken = this.signClaims({
      kind: params.userType === UserType.STAFF ? 'STAFF' : 'CUSTOMER',
      tokenKind: 'ACCESS',
      sub: params.userId,
      sid: sessionId,
      jti,
      exp: accessExpSeconds,
    });

    return {
      sessionId,
      userType: params.userType,
      accessToken,
      refreshToken: rawRefreshToken,
      accessTokenExpiresAt: new Date(accessExpSeconds * 1000).toISOString(),
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
      tokenType: 'Bearer',
    };
  }

  async rotateRefreshToken(params: {
    refreshToken: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<IssuedSessionTokens> {
    const tokenHash = sha256Hex(params.refreshToken);
    const existing = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: { user: { select: { id: true, userType: true, accountStatus: true } } },
    });

    if (!existing) {
      throw new AppException(
        'Refresh token is invalid',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_REFRESH_TOKEN_INVALID,
      );
    }

    const now = new Date();
    if (existing.revokedAt) {
      // Refresh-token reuse detected: revoke the entire session family immediately.
      await this.prisma.$transaction(async (tx) => {
        await tx.authSession.updateMany({
          where: { tokenFamilyId: existing.tokenFamilyId, revokedAt: null },
          data: { revokedAt: now, revocationReason: 'TOKEN_REUSE_DETECTED' },
        });
        await tx.authAuditEvent.create({
          data: {
            userId: existing.userId,
            sessionId: existing.id,
            eventType: AuthAuditEventType.SESSION_REUSE_DETECTED,
            ipAddress: params.ipAddress?.slice(0, 64),
            userAgent: params.userAgent?.slice(0, 400),
            correlationId: params.correlationId,
            metadata: { tokenFamilyId: existing.tokenFamilyId },
          },
        });
      });

      if (this.domainEvents) {
        void this.domainEvents.emitAuthSecurityAlert({
          userId: existing.userId,
          eventType: 'SESSION_REUSE_DETECTED',
          eventRef: existing.id,
          correlationId: params.correlationId,
        });
      }

      throw new AppException(
        'Session has been revoked due to suspicious activity. Please sign in again',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_SESSION_REVOKED,
      );
    }

    if (existing.expiresAt <= now) {
      await this.prisma.authSession.update({
        where: { id: existing.id },
        data: { revokedAt: now, revocationReason: 'EXPIRED' },
      });
      throw new AppException(
        'Your authentication session has expired. Please authenticate again',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
      );
    }

    if (existing.user.accountStatus !== 'ACTIVE') {
      throw new AppException(
        'Account is not active',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_ACCOUNT_INACTIVE,
      );
    }

    const newSessionId = randomUUID();
    const newJti = randomUUID();
    const newRawRefreshToken = generateOpaqueToken(32);
    const newRefreshHash = sha256Hex(newRawRefreshToken);
    const accessExpSeconds = Math.floor(now.getTime() / 1000) + this.getAccessTtlSeconds();
    const refreshExpiresAt = new Date(now.getTime() + this.getRefreshTtlSeconds() * 1000);

    // Atomic conditional revoke prevents concurrent rotation race conditions.
    const rotated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.authSession.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: {
          revokedAt: now,
          revocationReason: 'ROTATED',
          lastRefreshedAt: now,
        },
      });
      if (claim.count === 0) {
        await tx.authSession.updateMany({
          where: { tokenFamilyId: existing.tokenFamilyId, revokedAt: null },
          data: { revokedAt: now, revocationReason: 'TOKEN_REUSE_DETECTED' },
        });
        await tx.authAuditEvent.create({
          data: {
            userId: existing.userId,
            sessionId: existing.id,
            eventType: AuthAuditEventType.SESSION_REUSE_DETECTED,
            ipAddress: params.ipAddress?.slice(0, 64),
            userAgent: params.userAgent?.slice(0, 400),
            correlationId: params.correlationId,
            metadata: { tokenFamilyId: existing.tokenFamilyId, concurrentRace: true },
          },
        });
        return false;
      }
      await tx.authSession.create({
        data: {
          id: newSessionId,
          userId: existing.userId,
          userType: existing.userType,
          accessTokenJti: newJti,
          refreshTokenHash: newRefreshHash,
          tokenFamilyId: existing.tokenFamilyId,
          rotatedFromSessionId: existing.id,
          deviceInfo: existing.deviceInfo,
          ipAddress: params.ipAddress?.slice(0, 64) ?? existing.ipAddress,
          userAgent: params.userAgent?.slice(0, 400) ?? existing.userAgent,
          expiresAt: refreshExpiresAt,
        },
      });
      await tx.authAuditEvent.create({
        data: {
          userId: existing.userId,
          sessionId: newSessionId,
          eventType: AuthAuditEventType.SESSION_REFRESHED,
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { rotatedFromSessionId: existing.id },
        },
      });
      return true;
    });

    if (!rotated) {
      if (this.domainEvents) {
        void this.domainEvents.emitAuthSecurityAlert({
          userId: existing.userId,
          eventType: 'SESSION_REUSE_DETECTED',
          eventRef: existing.id,
          correlationId: params.correlationId,
        });
      }

      throw new AppException(
        'Session has been revoked due to suspicious activity. Please sign in again',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_SESSION_REVOKED,
      );
    }

    const accessToken = this.signClaims({
      kind: existing.userType === UserType.STAFF ? 'STAFF' : 'CUSTOMER',
      tokenKind: 'ACCESS',
      sub: existing.userId,
      sid: newSessionId,
      jti: newJti,
      exp: accessExpSeconds,
    });

    return {
      sessionId: newSessionId,
      userType: existing.userType,
      accessToken,
      refreshToken: newRawRefreshToken,
      accessTokenExpiresAt: new Date(accessExpSeconds * 1000).toISOString(),
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
      tokenType: 'Bearer',
    };
  }

  async revokeSession(params: {
    sessionId: string;
    userId: string;
    reason: string;
    eventType: AuthAuditEventType;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<void> {
    const existing = await this.prisma.authSession.findFirst({
      where: { id: params.sessionId, userId: params.userId },
    });
    if (!existing) {
      throw new AppException(
        'Session not found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_SESSION_NOT_FOUND,
      );
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (!existing.revokedAt) {
        await tx.authSession.update({
          where: { id: existing.id },
          data: { revokedAt: now, revocationReason: params.reason },
        });
      }
      await tx.authAuditEvent.create({
        data: {
          userId: params.userId,
          sessionId: existing.id,
          eventType: params.eventType,
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { reason: params.reason },
        },
      });
    });
  }

  async revokeAllUserSessions(params: {
    userId: string;
    reason: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<number> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.authSession.updateMany({
        where: { userId: params.userId, revokedAt: null },
        data: { revokedAt: now, revocationReason: params.reason },
      });
      await tx.authAuditEvent.create({
        data: {
          userId: params.userId,
          eventType: AuthAuditEventType.LOGOUT_ALL,
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { revokedCount: result.count },
        },
      });
      return result.count;
    });
  }

  async listActiveSessions(userId: string) {
    return this.prisma.authSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        deviceInfo: true,
        ipAddress: true,
        createdAt: true,
        lastRefreshedAt: true,
        expiresAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}
