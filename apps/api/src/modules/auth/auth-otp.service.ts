import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/app.config';
import { AppException } from '../../common/exceptions/app.exception';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { PrismaService } from '../../database/prisma.service';
import { AuthAuditEventType, AuthOtpPurpose } from '../../generated/prisma/client';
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
  private readonly otpTtlSeconds = 300;
  private readonly resendCooldownSeconds = 30;
  private readonly maxAttempts = 5;
  private readonly lockMinutes = 15;
  private readonly maxChallengesPerWindow = 5;
  private readonly windowMinutes = 15;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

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

  private canExposeDevOtp(): boolean {
    const appCfg = this.configService.get<AppConfig>('app');
    return appCfg?.environment !== 'production' && process.env.AUTH_EXPOSE_DEV_OTP === 'true';
  }

  async issueOtpChallenge(params: {
    targetMobile: string;
    purpose: AuthOtpPurpose;
    orderId?: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): Promise<IssueOtpResult> {
    const now = new Date();
    const windowStart = new Date(now.getTime() - this.windowMinutes * 60 * 1000);

    const recentChallenges = await this.prisma.authOtpChallenge.findMany({
      where: {
        targetMobile: params.targetMobile,
        purpose: params.purpose,
        createdAt: { gte: windowStart },
      },
      orderBy: { createdAt: 'desc' },
      take: this.maxChallengesPerWindow + 1,
    });

    const lockedChallenge = recentChallenges.find((c) => c.lockedUntil && c.lockedUntil > now);
    if (lockedChallenge) {
      throw new AppException(
        'Too many failed OTP attempts. Please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_LOCKED,
      );
    }

    const latest = recentChallenges[0];
    if (latest && !latest.consumedAt && latest.cooldownUntil > now) {
      throw new AppException(
        'Please wait before requesting another OTP',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_OTP_COOLDOWN,
      );
    }

    if (recentChallenges.length >= this.maxChallengesPerWindow) {
      throw new AppException(
        'Too many OTP requests. Please try again later',
        HttpStatus.TOO_MANY_REQUESTS,
        AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
      );
    }

    const challengeId = randomUUID();
    const otp = generateNumericOtp(6);
    const otpHash = hashOtpValue(otp, challengeId, this.getSecret());
    const expiresAt = new Date(now.getTime() + this.otpTtlSeconds * 1000);
    const cooldownUntil = new Date(now.getTime() + this.resendCooldownSeconds * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.authOtpChallenge.create({
        data: {
          id: challengeId,
          purpose: params.purpose,
          targetMobile: params.targetMobile,
          orderId: params.orderId,
          otpHash,
          expiresAt,
          maxAttempts: this.maxAttempts,
          resendCount: recentChallenges.length,
          cooldownUntil,
          ipHash: params.ipAddress ? sha256Hex(params.ipAddress) : null,
        },
      });
      await tx.authAuditEvent.create({
        data: {
          eventType: AuthAuditEventType.OTP_SENT,
          targetRef: this.maskMobile(params.targetMobile),
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { purpose: params.purpose, challengeId },
        },
      });
    });

    const result: IssueOtpResult = {
      challengeId,
      purpose: params.purpose,
      expiresAt: expiresAt.toISOString(),
      resendAvailableAt: cooldownUntil.toISOString(),
    };

    if (this.canExposeDevOtp()) {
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
    const now = new Date();
    const challenge = await this.prisma.authOtpChallenge.findUnique({
      where: { id: params.challengeId },
    });

    if (
      !challenge ||
      challenge.targetMobile !== params.targetMobile ||
      !params.allowedPurposes.includes(challenge.purpose) ||
      (params.orderId && challenge.orderId !== params.orderId)
    ) {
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
        ? new Date(now.getTime() + this.lockMinutes * 60 * 1000)
        : null;

      await this.prisma.$transaction(async (tx) => {
        await tx.authOtpChallenge.update({
          where: { id: challenge.id },
          data: {
            attemptCount: nextAttempts,
            lockedUntil,
          },
        });
        await tx.authAuditEvent.create({
          data: {
            eventType: shouldLock ? AuthAuditEventType.OTP_LOCKED : AuthAuditEventType.OTP_FAILED,
            targetRef: this.maskMobile(params.targetMobile),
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

    await this.prisma.$transaction(async (tx) => {
      await tx.authOtpChallenge.update({
        where: { id: challenge.id },
        data: {
          attemptCount: challenge.attemptCount + 1,
          verifiedAt: now,
          consumedAt: now,
        },
      });
      await tx.authAuditEvent.create({
        data: {
          eventType: AuthAuditEventType.OTP_VERIFIED,
          targetRef: this.maskMobile(params.targetMobile),
          ipAddress: params.ipAddress?.slice(0, 64),
          userAgent: params.userAgent?.slice(0, 400),
          correlationId: params.correlationId,
          metadata: { challengeId: challenge.id, purpose: challenge.purpose },
        },
      });
    });

    return { challengeId: challenge.id, purpose: challenge.purpose };
  }

  private maskMobile(mobile: string): string {
    if (mobile.length <= 4) {
      return '****';
    }
    return `${'*'.repeat(Math.max(0, mobile.length - 4))}${mobile.slice(-4)}`;
  }
}
