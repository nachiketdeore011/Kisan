import { ApprovalStatus, BusinessVerificationStatus } from '../../../generated/prisma/client';
import { BUSINESS_ERROR_CODES, BusinessException } from '../business-errors';
import { BusinessLifecycleService } from '../business-lifecycle.service';

describe('BusinessLifecycleService', () => {
  let service: BusinessLifecycleService;

  beforeEach(() => {
    service = new BusinessLifecycleService();
  });

  describe('application transitions', () => {
    it('allows DRAFT -> SUBMITTED -> UNDER_REVIEW -> APPROVED', () => {
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.DRAFT,
          BusinessVerificationStatus.SUBMITTED,
        ),
      ).not.toThrow();
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.SUBMITTED,
          BusinessVerificationStatus.UNDER_REVIEW,
        ),
      ).not.toThrow();
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.UNDER_REVIEW,
          BusinessVerificationStatus.APPROVED,
        ),
      ).not.toThrow();
    });

    it('allows SUSPENDED -> APPROVED reactivation and APPROVED -> SUSPENDED suspension', () => {
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.APPROVED,
          BusinessVerificationStatus.SUSPENDED,
        ),
      ).not.toThrow();
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.SUSPENDED,
          BusinessVerificationStatus.APPROVED,
        ),
      ).not.toThrow();
    });

    it('allows REJECTED and ADDITIONAL_INFORMATION_REQUIRED resubmissions', () => {
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
          BusinessVerificationStatus.SUBMITTED,
        ),
      ).not.toThrow();
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.REJECTED,
          BusinessVerificationStatus.SUBMITTED,
        ),
      ).not.toThrow();
    });

    it('blocks invalid transitions such as APPROVED -> REJECTED or DRAFT -> APPROVED', () => {
      expect(() =>
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.APPROVED,
          BusinessVerificationStatus.REJECTED,
        ),
      ).toThrow(BusinessException);

      try {
        service.assertValidApplicationTransition(
          BusinessVerificationStatus.DRAFT,
          BusinessVerificationStatus.APPROVED,
        );
        throw new Error('Expected BusinessException');
      } catch (err) {
        expect(err).toBeInstanceOf(BusinessException);
        expect((err as BusinessException).errorCode).toBe(
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
        );
      }
    });
  });

  describe('pricing proposal transitions', () => {
    it('allows PENDING -> APPROVED and PENDING -> REJECTED', () => {
      expect(() =>
        service.assertValidPricingProposalTransition(
          ApprovalStatus.PENDING,
          ApprovalStatus.APPROVED,
        ),
      ).not.toThrow();
      expect(() =>
        service.assertValidPricingProposalTransition(
          ApprovalStatus.PENDING,
          ApprovalStatus.REJECTED,
        ),
      ).not.toThrow();
    });

    it('blocks terminal APPROVED/REJECTED transitions with BUSINESS_PRICING_CONFLICT', () => {
      try {
        service.assertValidPricingProposalTransition(
          ApprovalStatus.APPROVED,
          ApprovalStatus.REJECTED,
        );
        throw new Error('Expected BusinessException');
      } catch (err) {
        expect(err).toBeInstanceOf(BusinessException);
        expect((err as BusinessException).errorCode).toBe(
          BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
        );
      }
    });
  });
});
