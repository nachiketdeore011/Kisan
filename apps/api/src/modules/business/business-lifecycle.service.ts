import { HttpStatus, Injectable } from '@nestjs/common';
import { ApprovalStatus, BusinessVerificationStatus } from '../../generated/prisma/client';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';

const APPLICATION_TRANSITION_MAP: Record<
  BusinessVerificationStatus,
  ReadonlyArray<BusinessVerificationStatus>
> = {
  [BusinessVerificationStatus.DRAFT]: [
    BusinessVerificationStatus.DRAFT,
    BusinessVerificationStatus.SUBMITTED,
    BusinessVerificationStatus.UNDER_REVIEW,
  ],
  [BusinessVerificationStatus.SUBMITTED]: [
    BusinessVerificationStatus.UNDER_REVIEW,
    BusinessVerificationStatus.APPROVED,
    BusinessVerificationStatus.REJECTED,
    BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
    BusinessVerificationStatus.SUSPENDED,
  ],
  [BusinessVerificationStatus.UNDER_REVIEW]: [
    BusinessVerificationStatus.UNDER_REVIEW,
    BusinessVerificationStatus.APPROVED,
    BusinessVerificationStatus.REJECTED,
    BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
    BusinessVerificationStatus.SUSPENDED,
  ],
  [BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED]: [
    BusinessVerificationStatus.SUBMITTED,
    BusinessVerificationStatus.UNDER_REVIEW,
    BusinessVerificationStatus.APPROVED,
    BusinessVerificationStatus.REJECTED,
    BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
    BusinessVerificationStatus.SUSPENDED,
  ],
  [BusinessVerificationStatus.APPROVED]: [BusinessVerificationStatus.SUSPENDED],
  [BusinessVerificationStatus.REJECTED]: [
    BusinessVerificationStatus.DRAFT,
    BusinessVerificationStatus.SUBMITTED,
    BusinessVerificationStatus.UNDER_REVIEW,
  ],
  [BusinessVerificationStatus.SUSPENDED]: [BusinessVerificationStatus.APPROVED],
};

const PRICING_TRANSITION_MAP: Record<ApprovalStatus, ReadonlyArray<ApprovalStatus>> = {
  [ApprovalStatus.PENDING]: [ApprovalStatus.APPROVED, ApprovalStatus.REJECTED],
  [ApprovalStatus.APPROVED]: [],
  [ApprovalStatus.REJECTED]: [],
};

@Injectable()
export class BusinessLifecycleService {
  assertValidApplicationTransition(
    current: BusinessVerificationStatus,
    target: BusinessVerificationStatus,
  ): void {
    const allowed = APPLICATION_TRANSITION_MAP[current] ?? [];
    if (!allowed.includes(target)) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
        `Business application cannot transition from ${current} to ${target}`,
      );
    }
  }

  assertValidPricingProposalTransition(current: ApprovalStatus, target: ApprovalStatus): void {
    const allowed = PRICING_TRANSITION_MAP[current] ?? [];
    if (!allowed.includes(target)) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
        `Wholesale pricing rule cannot transition from ${current} to ${target}`,
      );
    }
  }
}
