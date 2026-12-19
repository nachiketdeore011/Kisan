import { ConfigService } from '@nestjs/config';
import { HttpStatus } from '@nestjs/common';
import { validateEnv } from '../../../config/env.schema';
import { HmacActorTokenVerifier } from '../../../common/auth/hmac-actor-token.verifier';
import { AuthOtpPurpose, UserType } from '../../../generated/prisma/client';
import { AuthOtpService } from '../auth-otp.service';
import { AuthSessionService } from '../auth-session.service';
import {
  parseCookieHeader,
  verifyCsrfDoubleSubmit,
  isOriginAllowedForCookieRefresh,
} from '../auth-cookie.util';
import type { SmsOtpProvider } from '../../notifications/providers/notification-provider.types';
import { NotificationProviderRegistry } from '../../notifications/providers/notification-provider.registry';
import type { PrismaService } from '../../../database/prisma.service';

const TEST_SECRET = 'phase2-unit-test-secret-minimum-32-chars!!';

function createConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  return {
    get: (key: string) => {
      if (key !== 'app') return undefined;
      return {
        environment: 'test',
        authTokenSecret: TEST_SECRET,
        corsOrigins: ['http://localhost:3000'],
        auth: {
          exposeDevOtp: true,
          accessTokenTtlSeconds: 600,
          refreshTokenTtlSeconds: 86400,
          otpTtlSeconds: 300,
          otpResendCooldownSeconds: 30,
          otpMaxAttempts: 3,
          otpLockMinutes: 15,
          otpRateLimitMax: 5,
          otpIpRateLimitMax: 20,
          cookieEnabled: true,
          cookieSecure: false,
          cookieSameSite: 'lax',
        },
        notifications: {
          emailProvider: 'MOCK',
          smsProvider: 'MOCK',
          whatsappProvider: 'MOCK',
          providerTimeoutMs: 2000,
          webhookToleranceSeconds: 300,
        },
        ...overrides,
      };
    },
  } as unknown as ConfigService;
}

describe('Phase 2 — Env validation & production safety guards', () => {
  it('rejects AUTH_EXPOSE_DEV_OTP=true in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://shop.example.com',
        DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
        PAYMENT_PROVIDER: 'RAZORPAY',
        AUTH_EXPOSE_DEV_OTP: 'true',
      }),
    ).toThrow(/AUTH_EXPOSE_DEV_OTP must be false in production/);
  });

  it('rejects MOCK EMAIL/SMS/WHATSAPP providers in production', () => {
    for (const key of ['EMAIL_PROVIDER', 'SMS_PROVIDER', 'WHATSAPP_PROVIDER'] as const) {
      expect(() =>
        validateEnv({
          NODE_ENV: 'production',
          CORS_ORIGINS: 'https://shop.example.com',
          DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
          PAYMENT_PROVIDER: 'RAZORPAY',
          [key]: 'MOCK',
        }),
      ).toThrow(new RegExp(`MOCK ${key} cannot be used in production`));
    }
  });
});

describe('Phase 2 — AuthOtpService hardening', () => {
  function setupOtpTest(smsProvider?: SmsOtpProvider, configOverrides: Record<string, unknown> = {}) {
    const challenges = new Map<string, Record<string, unknown>>();
    const audits: Array<Record<string, unknown>> = [];

    const tx = {
      authOtpChallenge: {
        updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const [id, row] of challenges.entries()) {
            const matchId = !where.id || where.id === id;
            const matchMobile = !where.targetMobile || where.targetMobile === row.targetMobile;
            const matchPurpose = !where.purpose || where.purpose === row.purpose;
            const matchConsumed = where.consumedAt === undefined || row.consumedAt === where.consumedAt;
            const matchNotExpired =
              !where.expiresAt ||
              ((row.expiresAt as Date).getTime() > ((where.expiresAt as { gt: Date }).gt).getTime());
            if (matchId && matchMobile && matchPurpose && matchConsumed && matchNotExpired) {
              challenges.set(id, { ...row, ...data });
              count++;
            }
          }
          return { count };
        }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            attemptCount: 0,
            verifiedAt: null,
            consumedAt: null,
            lockedUntil: null,
            createdAt: new Date(),
            ...data,
          };
          challenges.set(String(data.id), row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const current = challenges.get(where.id)!;
          const nextAttempt =
            typeof data.attemptCount === 'object' && data.attemptCount !== null && 'increment' in data.attemptCount
              ? (current.attemptCount as number) + (data.attemptCount as { increment: number }).increment
              : (data.attemptCount ?? current.attemptCount);
          const updated = { ...current, ...data, attemptCount: nextAttempt };
          challenges.set(where.id, updated);
          return updated;
        }),
      },
      authAuditEvent: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          audits.push(data);
          return data;
        }),
      },
    };

    const prisma = {
      authOtpChallenge: {
        findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
          Array.from(challenges.values())
            .filter(
              (c) =>
                c.targetMobile === where.targetMobile &&
                c.purpose === where.purpose &&
                (c.createdAt as Date) >= ((where.createdAt as { gte: Date }).gte),
            )
            .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime()),
        ),
        count: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
          Array.from(challenges.values()).filter(
            (c) =>
              c.ipHash === where.ipHash &&
              (c.createdAt as Date) >= ((where.createdAt as { gte: Date }).gte),
          ).length,
        ),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => challenges.get(where.id) ?? null),
      },
      authAuditEvent: tx.authAuditEvent,
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;

    const config = createConfigService(configOverrides);
    const registry = new NotificationProviderRegistry(config);
    if (smsProvider) {
      registry.registerSmsOtpProvider(smsProvider);
    }
    const service = new AuthOtpService(prisma, config, registry);
    return { service, challenges, audits, registry };
  }

  it('issues, verifies once, and rejects OTP reuse', async () => {
    const { service, audits } = setupOtpTest();
    const issued = await service.issueOtpChallenge({
      targetMobile: '+919876543210',
      purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      ipAddress: '127.0.0.1',
    });

    expect(issued.devOtp).toMatch(/^\d{6}$/);
    const verified = await service.verifyAndConsumeOtp({
      challengeId: issued.challengeId,
      targetMobile: '+919876543210',
      otp: issued.devOtp!,
      allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN],
    });
    expect(verified.challengeId).toBe(issued.challengeId);

    // Reusing the same OTP must fail with AUTH_OTP_EXPIRED.
    await expect(
      service.verifyAndConsumeOtp({
        challengeId: issued.challengeId,
        targetMobile: '+919876543210',
        otp: issued.devOtp!,
        allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN],
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_OTP_EXPIRED' });

    expect(audits.some((e) => e.eventType === 'OTP_SENT')).toBe(true);
    expect(audits.some((e) => e.eventType === 'OTP_VERIFIED')).toBe(true);
  });

  it('locks challenge after max invalid attempts and rejects resend during cooldown', async () => {
    const { service } = setupOtpTest();
    const issued = await service.issueOtpChallenge({
      targetMobile: '+919876543211',
      purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      ipAddress: '127.0.0.1',
    });

    await expect(
      service.issueOtpChallenge({
        targetMobile: '+919876543211',
        purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
        ipAddress: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_OTP_COOLDOWN' });

    const wrongOtp = issued.devOtp === '000000' ? '111111' : '000000';
    await expect(
      service.verifyAndConsumeOtp({
        challengeId: issued.challengeId,
        targetMobile: '+919876543211',
        otp: wrongOtp,
        allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN],
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_OTP_INVALID' });

    await expect(
      service.verifyAndConsumeOtp({
        challengeId: issued.challengeId,
        targetMobile: '+919876543211',
        otp: wrongOtp,
        allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN],
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_OTP_INVALID' });

    await expect(
      service.verifyAndConsumeOtp({
        challengeId: issued.challengeId,
        targetMobile: '+919876543211',
        otp: wrongOtp,
        allowedPurposes: [AuthOtpPurpose.CUSTOMER_LOGIN],
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_OTP_LOCKED' });
  });

  it('invalidates previous active challenge when issuing a new OTP', async () => {
    const { service, challenges } = setupOtpTest();
    const first = await service.issueOtpChallenge({
      targetMobile: '+919876543212',
      purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      ipAddress: '127.0.0.2',
    });

    // Simulate cooldown expiry on first challenge.
    const row = challenges.get(first.challengeId)!;
    row.cooldownUntil = new Date(Date.now() - 1000);

    const second = await service.issueOtpChallenge({
      targetMobile: '+919876543212',
      purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      ipAddress: '127.0.0.2',
    });
    expect(second.challengeId).not.toBe(first.challengeId);
    expect(challenges.get(first.challengeId)!.consumedAt).not.toBeNull();
  });

  it('enforces IP-based rate limit and fails explicitly when SMS provider fails', async () => {
    const { service } = setupOtpTest(undefined, {
      auth: {
        exposeDevOtp: true,
        otpTtlSeconds: 300,
        otpResendCooldownSeconds: 10,
        otpMaxAttempts: 5,
        otpLockMinutes: 15,
        otpRateLimitMax: 5,
        otpIpRateLimitMax: 1,
      },
    });
    await service.issueOtpChallenge({
      targetMobile: '+919876543213',
      purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      ipAddress: '10.0.0.9',
    });
    await expect(
      service.issueOtpChallenge({
        targetMobile: '+919876543214',
        purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
        ipAddress: '10.0.0.9',
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_RATE_LIMITED' });

    const failingSms: SmsOtpProvider = {
      providerName: 'UNCONFIGURED_SMS',
      isMock: false,
      sendOtp: async () => ({
        ok: false,
        status: 'FAILED',
        providerName: 'UNCONFIGURED_SMS',
        isMock: false,
        safeErrorCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
        safeErrorMessage: 'Not configured',
        retryable: false,
      }),
    };
    const { service: prodLikeService, challenges } = setupOtpTest(failingSms);
    await expect(
      prodLikeService.issueOtpChallenge({
        targetMobile: '+919876543215',
        purpose: AuthOtpPurpose.CUSTOMER_LOGIN,
      }),
    ).rejects.toMatchObject({
      errorCode: 'AUTH_OTP_DELIVERY_FAILED',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
    const only = Array.from(challenges.values())[0];
    expect(only).toBeDefined();
    expect(only!.consumedAt).not.toBeNull();
  });
});

describe('Phase 2 — Session lifecycle, refresh rotation, reuse detection & CSRF', () => {
  it('rotates refresh tokens, revokes session family on reuse, and rejects refresh token as access token', async () => {
    const sessions = new Map<string, Record<string, unknown>>();
    const audits: Array<Record<string, unknown>> = [];

    const tx = {
      authSession: {
        updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const [id, row] of sessions.entries()) {
            const matchId = !where.id || where.id === id;
            const matchFamily = !where.tokenFamilyId || where.tokenFamilyId === row.tokenFamilyId;
            const matchRevoked = where.revokedAt === undefined || row.revokedAt === where.revokedAt;
            if (matchId && matchFamily && matchRevoked) {
              sessions.set(id, { ...row, ...data });
              count++;
            }
          }
          return { count };
        }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { revokedAt: null, lastRefreshedAt: null, ...data };
          sessions.set(String(data.id), row);
          return row;
        }),
      },
      authAuditEvent: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          audits.push(data);
          return data;
        }),
      },
    };

    const prisma = {
      authSession: {
        create: tx.authSession.create,
        findUnique: jest.fn(async ({ where }: { where: { refreshTokenHash?: string } }) => {
          const found = Array.from(sessions.values()).find(
            (s) => s.refreshTokenHash === where.refreshTokenHash,
          );
          if (!found) return null;
          return {
            ...found,
            user: { id: found.userId, userType: found.userType, accountStatus: 'ACTIVE' },
          };
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const cur = sessions.get(where.id)!;
          const next = { ...cur, ...data };
          sessions.set(where.id, next);
          return next;
        }),
      },
      authAuditEvent: tx.authAuditEvent,
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;

    const config = createConfigService();
    const sessionService = new AuthSessionService(prisma, config);
    const verifier = new HmacActorTokenVerifier(config);

    const first = await sessionService.createSession({
      userId: 'user-1',
      userType: UserType.CUSTOMER,
    });
    const verifiedAccess = await verifier.verifyToken(first.accessToken, 'bearer');
    expect(verifiedAccess.tokenKind).toBe('ACCESS');

    // Signed token with tokenKind=REFRESH must NEVER verify as bearer access token.
    const fakeRefreshJwt = sessionService.signClaims({
      kind: 'CUSTOMER',
      tokenKind: 'REFRESH',
      sub: 'user-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    await expect(verifier.verifyToken(fakeRefreshJwt, 'bearer')).rejects.toMatchObject({
      errorCode: 'AUTHENTICATION_INVALID',
    });

    // Normal rotation succeeds and issues a new refresh token.
    const second = await sessionService.rotateRefreshToken({ refreshToken: first.refreshToken });
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(second.refreshToken).not.toBe(first.refreshToken);

    // Reusing the OLD refresh token revokes the entire session family!
    await expect(
      sessionService.rotateRefreshToken({ refreshToken: first.refreshToken }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_SESSION_REVOKED' });
    expect(sessions.get(second.sessionId)!.revokedAt).not.toBeNull();
    expect(audits.some((a) => a.eventType === 'SESSION_REUSE_DETECTED')).toBe(true);
  });

  it('validates CSRF double-submit cookies and allowed origins', () => {
    const cookies = parseCookieHeader('kisan_csrf_token=abc123; kisan_customer_refresh=tok');
    expect(cookies.kisan_csrf_token).toBe('abc123');
    expect(cookies.kisan_customer_refresh).toBe('tok');

    const req = {
      header: (name: string) => {
        if (name.toLowerCase() === 'cookie') return 'kisan_csrf_token=abc123';
        if (name.toLowerCase() === 'x-csrf-token') return 'abc123';
        if (name.toLowerCase() === 'origin') return 'https://evil.example.com';
        return undefined;
      },
    } as never;

    expect(verifyCsrfDoubleSubmit(req)).toBe(true);
    expect(isOriginAllowedForCookieRefresh(req, ['http://localhost:3000'], 'production')).toBe(
      false,
    );
  });
});
