import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/app.config';
import { AppException } from '../../common/exceptions/app.exception';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { PrismaService } from '../../database/prisma.service';
import { AuthAuditEventType, AuthOtpPurpose } from '../../generated/prisma/client';
import { NotificationProviderRegistry } from '../notifications/providers/notification-provider.registry';
import { maskMobile } from '../notifications/providers/notification-template-renderer';
import {
  generateNumericOtp,
  hashOtpValue,
  sha256Hex,
  verifyOtpHash,
} from './auth-crypto.util';

export interface IssueOtpResult {
  challengeId: string;
  purpose: AuthOtpPurpose;
  expiresAt: string;
  resendAvailableAt: string;
  devOtp?: string;
}

@Injectable()
export class AuthOtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly notificationProviders?: NotificationProviderRegistry,
  ) {}

  private getAuthSettings() {
    const appCfg = this.configService.get<AppConfig>('app');
    return {
      environment: appCfg?.environment ?? process.env.NODE_ENV ?? 'development',
      exposeDevOtp:
        (appCfg?.environment ?? process.env.NODE_ENV) !== 'production' &&
        (appCfg?.auth?.exposeDevOtp ?? process.env.AUTH_EXPOSE_DEV_OTP === 'true'),
      otpTtlSeconds: appCfg?.auth?.otpTtlSeconds ?? 300,
      resendCooldownSeconds: appCfg?.auth?.otpResendCooldownSeconds ?? 30,
      maxAttempts: appCfg?.auth?.otpMaxAttempts ?? 5,
      lockMinutes: appCfg?.auth?.otpLockMinutes ?? 15,
      maxChallengesPerWindow: appCfg?.auth?.otpRateLimitMax ?? 5,
      maxIpChallengesPerWindow: appCfg?.auth?.otpIpRateLimitMax ?? 20,
      windowMinutes: 15,
    };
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

  private getProviderRegistry(): NotificationProviderRegistry {
    if (this.notificationProviders) {
      return this.notificationProviders;
    }
    return new NotificationProviderRegistry(this.configService);
  }

  async issueOtpChallenge(params: {
    targetMobile: string;
    purpose: AuthOtpPurpose;
    orderId?: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<IssueOtpResult> {
    const settings = this.getAuthSettings();
    const now = new Date();
    const windowStart = new Date(now.getTime() - settings.windowMinutes * 60 * 1000);
    const ipHash = params.ipAddress ? sha256Hex(params.ipAddress) : null;
    const maskedTarget = maskMobile(params.targetMobile);

    const recentChallenges = await this.prisma.authOtpChallenge.findMany({
      where: {
        targetMobile: params.targetMobile,
        purpose: params.purpose,
        createdAt: { gte: windowStart },
      },
      orderBy: { createdAt: 'desc' },
      take: settings.maxChallengesPerWindow + 1,
    });

    const lockedChallenge = recentChallenges.find((c) => c.lockedUntil && c.lockedUntil > now);
    if (lockedChallenge) {
      await this.recordAuditSafe({
        eventType: AuthAuditEventType.OTP_LOCKED,
        targetRef: maskedTarget,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        correlationId: params.correlationId,
        metadata: { purpose: params.purpose, reason: 'ACTIVE_LOCKOUT' },
      });
      throw new AppException(
        'Too many failed OTP attempts. Please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_LOCKED,
      );
    }

    const latest = recentChallenges[0];
    if (latest && !latest.verifiedAt && latest.cooldownUntil > now) {
      throw new AppException(
        'Please wait before requesting another OTP',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_COOLDOWN,
      );
    }

    if (recentChallenges.length >= settings.maxChallengesPerWindow) {
      await this.recordAuditSafe({
        eventType: AuthAuditEventType.OTP_FAILED,
        targetRef: maskedTarget,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        correlationId: params.correlationId,
        metadata: { purpose: params.purpose, reason: 'MOBILE_RATE_LIMITED' },
      });
      throw new AppException(
        'Too many OTP requests. Please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
      );
    }

    if (ipHash) {
      const ipCount = await this.prisma.authOtpChallenge.count({
        where: {
          ipHash,
          createdAt: { gte: windowStart },
        },
      });
      if (ipCount >= settings.maxIpChallengesPerWindow) {
        await this.recordAuditSafe({
          eventType: AuthAuditEventType.OTP_FAILED,
          targetRef: maskedTarget,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
          correlationId: params.correlationId,
          metadata: { purpose: params.purpose, reason: 'IP_RATE_LIMITED' },
        });
        throw new AppException(
          'Too many OTP requests from this network. Please try again later',
          HttpStatus.TOO_MANY_REQUESTS,
          AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
        );
      }
    }

    const challengeId = randomUUID();
    const otp = generateNumericOtp(6);
    const otpHash = hashOtpValue(otp, challengeId, this.getSecret());
    const expiresAt = new Date(now.getTime() + settings.otpTtlSeconds * 1000);
    const cooldownUntil = new Date(now.getTime() + settings.resendCooldownSeconds * 1000);

    await this.prisma.$transaction(async (tx) => {
      // Invalidate previously active unconsumed challenges for the same mobile + purpose.
      await tx.authOtpChallenge.updateMany({
        where: {
          targetMobile: params.targetMobile,
          purpose: params.purpose,
          consumedAt: null,
        },
        data: {
          consumedAt: now,
          expiresAt: now,
        },
      });

      await tx.authOtpChallenge.create({
        data: {
          id: challengeId,
          purpose: params.purpose,
          targetMobile: params.targetMobile,
          orderId: params.orderId,
          otpHash,
          expiresAt,
          maxAttempts: settings.maxAttempts,
          resendCount: recentChallenges.length,
          cooldownUntil,
          ipHash,
        },
      });
    });

    const delivery = await this.getProviderRegistry().dispatchOtp({
      challengeId,
      recipientMobile: params.targetMobile,
      otp,
      expiresInMinutes: Math.max(1, Math.ceil(settings.otpTtlSeconds / 60)),
      purpose: params.purpose,
      correlationId: params.correlationId,
    });

    if (!delivery.ok) {
      // Immediately invalidate challenge if SMS delivery failed so it cannot be abused.
      await this.prisma.$transaction(async (tx) => {
        await tx.authOtpChallenge.update({
          where: { id: challengeId },
          data: { consumedAt: new Date(), expiresAt: new Date() },
        });
        await tx.authAuditEvent.create({
          data: {
            eventType: AuthAuditEventType.OTP_FAILED,
            targetRef: maskedTarget,
            ipAddress: params.ipAddress?.slice(0, 64),
            userAgent: params.userAgent?.slice(0, 400),
            correlationId: params.correlationId,
            metadata: {
              purpose: params.purpose,
              challengeId,
              providerName: delivery.providerName,
              safeErrorCode: delivery.safeErrorCode ?? 'SMS_SEND_FAILED',
            },
          },
        });
      });

      throw new AppException(
        'OTP delivery service is currently unavailable. Please try again later',
        HttpStatus.SERVICE_UNAVAILABLE,
        AUTH_ERROR_CODES.AUTH_OTP_DELIVERY_FAILED,
      );
    }

    await this.recordAuditSafe({
      eventType: AuthAuditEventType.OTP_SENT,
      targetRef: maskedTarget,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      correlationId: params.correlationId,
      metadata: {
        purpose: params.purpose,
        challengeId,
        providerName: delivery.providerName,
        providerMessageRef: delivery.providerMessageRef ?? null,
        isMock: delivery.isMock,
      },
    });

    const result: IssueOtpResult = {
      challengeId,
      purpose: params.purpose,
      expiresAt: expiresAt.toISOString(),
      resendAvailableAt: cooldownUntil.toISOString(),
    };

    if (settings.exposeDevOtp) {
      result.devOtp = otp;
    }

    return result;
  }

  async verifyAndConsumeOtp(params: {
    challengeId: string;
    targetMobile: string;
    otp: string;
    allowedPurposes: AuthOtpPurpose[];
    orderId?: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<{ challengeId: string; purpose: AuthOtpPurpose }> {
    const settings = this.getAuthSettings();
    const now = new Date();
    const maskedTarget = maskMobile(params.targetMobile);
    const challenge = await this.prisma.authOtpChallenge.findUnique({
      where: { id: params.challengeId },
    });

    if (
      !challenge ||
      challenge.targetMobile !== params.targetMobile ||
      !params.allowedPurposes.includes(challenge.purpose) ||
      (params.orderId && challenge.orderId !== params.orderId)
    ) {
      await this.recordAuditSafe({
        eventType: AuthAuditEventType.OTP_FAILED,
        targetRef: maskedTarget,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        correlationId: params.correlationId,
        metadata: { challengeId: params.challengeId, reason: 'CHALLENGE_MISMATCH' },
      });
      throw new AppException(
        'The OTP code is invalid or expired',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_OTP_INVALID,
      );
    }

    if (challenge.consumedAt || challenge.expiresAt <= now) {
      throw new AppException(
        'The OTP code has expired. Please request a new one',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_OTP_EXPIRED,
      );
    }

    if (challenge.lockedUntil && challenge.lockedUntil > now) {
      throw new AppException(
        'Too many failed OTP attempts. Please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_LOCKED,
      );
    }

    if (challenge.attemptCount >= challenge.maxAttempts) {
      throw new AppException(
        'Maximum OTP verification attempts exceeded',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_MAX_ATTEMPTS,
      );
    }

    const isValid = verifyOtpHash(params.otp, challenge.id, challenge.otpHash, this.getSecret());
    if (!isValid) {
      const nextAttempts = challenge.attemptCount + 1;
      const shouldLock = nextAttempts >= challenge.maxAttempts;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + settings.lockMinutes * 60 * 1000)
        : null;

      await this.prisma.$transaction(async (tx) => {
        await tx.authOtpChallenge.update({
          where: { id: challenge.id },
          data: {
            attemptCount: { increment: 1 },
            ...(lockedUntil ? { lockedUntil } : {}),
          },
        });
        await tx.authAuditEvent.create({
          data: {
            eventType: shouldLock ? AuthAuditEventType.OTP_LOCKED : AuthAuditEventType.OTP_FAILED,
            targetRef: maskedTarget,
            ipAddress: params.ipAddress?.slice(0, 64),
            userAgent: params.userAgent?.slice(0, 400),
            correlationId: params.correlationId,
            metadata: { challengeId: challenge.id, attemptCount: nextAttempts },
          },
        });
      });

      if (shouldLock) {
        throw new AppException(
          'Too many failed OTP attempts. Please try again later',
          HttpStatus.TOO_MANY_REQUESTS,
          AUTH_ERROR_CODES.AUTH_OTP_LOCKED,
        );
      }

      throw new AppException(
        'The OTP code is invalid',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_OTP_INVALID,
      );
    }

    // Atomic single-use consumption prevents concurrent replay of the same OTP code.
    const consumed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.authOtpChallenge.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          attemptCount: { increment: 1 },
          verifiedAt: now,
          consumedAt: now,
        },
      });
      if (updated.count === 0) {
        return false;
      }
      await tx.authAuditEvent.create({
        data: {
          eventType: AuthAuditEventType.OTP_VERIFIED,
          targetRef: maskedTarget,
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { challengeId: challenge.id, purpose: challenge.purpose },
        },
      });
      return true;
    });

    if (!consumed) {
      throw new AppException(
        'The OTP code has expired. Please request a new one',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTH_OTP_EXPIRED,
      );
    }

    return { challengeId: challenge.id, purpose: challenge.purpose };
  }

  private async recordAuditSafe(params: {
    eventType: AuthAuditEventType;
    targetRef: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.authAuditEvent.create({
        data: {
          eventType: params.eventType,
          targetRef: params.targetRef,
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: params.metadata as object | undefined,
        },
      });
    } catch {
      // Never break auth flow solely because of audit persistence hiccup.
    }
  }
}
