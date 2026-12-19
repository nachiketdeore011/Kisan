import type { RoleCode } from '../../generated/prisma/client';

export type AuthenticatedActor =
  | {
      kind: 'CUSTOMER';
      userId: string;
      customerId: string;
    }
  | {
      kind: 'GUEST';
      orderId: string;
      guestMobileNumber: string;
      otpVerificationRef: string;
    }
  | {
      kind: 'STAFF';
      userId: string;
      staffId: string;
      roles: RoleCode[];
      permissions: string[];
    };

export interface VerifiedActorClaims {
  kind: 'CUSTOMER' | 'GUEST' | 'STAFF';
  tokenKind?: 'ACCESS' | 'REFRESH' | 'GUEST';
  sub: string;
  orderId?: string;
  otpVerificationRef?: string;
  sid?: string;
  jti?: string;
  exp: number;
}

export const ACTOR_TOKEN_VERIFIER = Symbol('ACTOR_TOKEN_VERIFIER');

export interface ActorTokenVerifier {
  verifyToken(token: string, tokenKind: 'bearer' | 'guest'): Promise<VerifiedActorClaims>;
}
