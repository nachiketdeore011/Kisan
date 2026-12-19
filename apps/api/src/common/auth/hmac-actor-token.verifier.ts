import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from '../../config/app.config';
import { AppException } from '../exceptions/app.exception';
import { AUTH_ERROR_CODES } from './auth-errors';
import type { ActorTokenVerifier, VerifiedActorClaims } from './actor-context';

@Injectable()
export class HmacActorTokenVerifier implements ActorTokenVerifier {
  constructor(private readonly configService: ConfigService) {}

  async verifyToken(token: string, tokenKind: 'bearer' | 'guest'): Promise<VerifiedActorClaims> {
    const appConfig = this.configService.get<AppConfig>('app');
    const secret = appConfig?.authTokenSecret;

    const invalidCode =
      tokenKind === 'guest'
        ? AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID
        : AUTH_ERROR_CODES.AUTHENTICATION_INVALID;
    const invalidMessage =
      tokenKind === 'guest'
        ? 'Guest order verification failed'
        : 'The authentication credentials are invalid';

    if (!secret) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    const [encodedPayload, providedSignature] = parts;
    const expectedSignature = createHmac('sha256', secret)
      .update(encodedPayload)
      .digest('base64url');

    const providedBuffer = Buffer.from(providedSignature, 'utf8');
    const expectedBuffer = Buffer.from(expectedSignature, 'utf8');

    if (
      providedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    } catch {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    if (typeof decoded !== 'object' || decoded === null) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    const claims = decoded as Partial<VerifiedActorClaims>;
    if (
      !claims.kind ||
      !claims.sub ||
      typeof claims.exp !== 'number' ||
      !['CUSTOMER', 'GUEST', 'STAFF'].includes(claims.kind)
    ) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    if (claims.tokenKind === 'REFRESH') {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    if (tokenKind === 'guest' && claims.kind !== 'GUEST') {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    if (tokenKind === 'bearer' && (claims.kind === 'GUEST' || claims.tokenKind === 'GUEST')) {
      throw new AppException(invalidMessage, HttpStatus.UNAUTHORIZED, invalidCode);
    }

    if (claims.exp <= Math.floor(Date.now() / 1000)) {
      throw new AppException(
        'Your authentication session has expired. Please authenticate again',
        HttpStatus.UNAUTHORIZED,
        AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
      );
    }

    return claims as VerifiedActorClaims;
  }
}

export function signActorTokenForTesting(claims: VerifiedActorClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
