import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import {
  BusinessAccountStatus,
  BusinessVerificationStatus,
  RoleCode,
} from '../../generated/prisma/client';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';

export const BUSINESS_APPLICATIONS_READ_PERMISSION = 'business.applications.read';
export const BUSINESS_APPLICATIONS_REVIEW_PERMISSION = 'business.applications.review';
export const BUSINESS_PROFILE_READ_PERMISSION = 'business.profile.read';
export const BUSINESS_PROFILE_MANAGE_PERMISSION = 'business.profile.manage';
export const BUSINESS_DOCUMENTS_READ_PERMISSION = 'business.documents.read';
export const BUSINESS_DOCUMENTS_REVIEW_PERMISSION = 'business.documents.review';
export const BUSINESS_PRICING_READ_PERMISSION = 'business.pricing.read';
export const BUSINESS_PRICING_MANAGE_PERMISSION = 'business.pricing.manage';
export const BUSINESS_ORDERS_READ_PERMISSION = 'business.orders.read';
export const BUSINESS_ORDERS_MANAGE_PERMISSION = 'business.orders.manage';

export interface BusinessPurchaseEligibilityRecord {
  id: string;
  customerId: string;
  accountStatus: BusinessAccountStatus;
  verificationStatus: BusinessVerificationStatus;
}

@Injectable()
export class BusinessAccessPolicy {
  assertCustomerActor(
    actor: AuthenticatedActor,
    deniedMessage = 'This endpoint is available only to authenticated customers',
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind !== 'CUSTOMER') {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    deniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        deniedMessage,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertDocumentStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    deniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes(permission)) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertMainAdminWithPermission(
    actor: AuthenticatedActor,
    permission: string,
    adminDeniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        'Administrative privileges are required',
      );
    }

    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_MAIN_ADMIN_REQUIRED,
        adminDeniedMessage,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        `Permission ${permission} is required`,
      );
    }
  }

  assertApprovedActiveBusinessForPurchasing(
    business: BusinessPurchaseEligibilityRecord | null,
  ): asserts business is BusinessPurchaseEligibilityRecord {
    if (!business) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_APPROVAL_REQUIRED,
        'An approved business profile is required for wholesale purchasing',
      );
    }

    if (
      business.accountStatus === BusinessAccountStatus.SUSPENDED ||
      business.verificationStatus === BusinessVerificationStatus.SUSPENDED
    ) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
        'This business account is suspended and cannot perform wholesale purchasing',
      );
    }

    if (
      business.verificationStatus !== BusinessVerificationStatus.APPROVED ||
      business.accountStatus !== BusinessAccountStatus.ACTIVE
    ) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_APPROVAL_REQUIRED,
        'Business verification must be approved before accessing wholesale purchasing',
      );
    }
  }
}
