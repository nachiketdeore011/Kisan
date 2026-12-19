import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { PrismaService } from '../../database/prisma.service';
import {
  BusinessAccountStatus,
  BusinessAuditEventType,
  BusinessDocumentReviewStatus,
  type BusinessDocumentType,
  BusinessMembershipRole,
  BusinessMembershipStatus,
  BusinessType,
  BusinessVerificationStatus,
  OrderStatusActorType,
  Prisma,
} from '../../generated/prisma/client';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import { resolveIndianGstState } from '../invoices/gst-state-codes';
import {
  BUSINESS_APPLICATIONS_READ_PERMISSION,
  BUSINESS_APPLICATIONS_REVIEW_PERMISSION,
  BUSINESS_DOCUMENTS_READ_PERMISSION,
  BUSINESS_DOCUMENTS_REVIEW_PERMISSION,
  BUSINESS_PROFILE_MANAGE_PERMISSION,
  BusinessAccessPolicy,
} from './business-access.policy';
import {
  DEFAULT_BUSINESS_ALLOWED_MIMES,
  validateAndInspectBusinessDocument,
} from './business-document.validator';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';
import { BusinessLifecycleService } from './business-lifecycle.service';
import { BusinessNotificationService } from './business-notification.service';
import { BusinessRepository } from './business.repository';
import {
  BusinessApplicationReviewDecision,
  type BusinessDocumentResponseDto,
  BusinessDocumentReviewDecision,
  type BusinessProfileResponseDto,
  type CreateBusinessMembershipDto,
  type ListAdminBusinessApplicationsQueryDto,
  type ReviewBusinessApplicationDto,
  type ReviewBusinessDocumentDto,
  type SubmitBusinessApplicationDto,
  type SuspendBusinessAccountDto,
  type UpdateBusinessCommerceConfigurationDto,
  type UpdateBusinessControlsDto,
  type UpdateBusinessProfileDto,
  type UploadBusinessDocumentBodyDto,
  type UpsertBusinessCategoryConfigDto,
} from './dto/business.dto';

const BUSINESS_PRIVATE_BUCKET = 'kisan-business-private';

export interface UploadedBinaryFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

@Injectable()
export class BusinessOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: BusinessRepository,
    private readonly accessPolicy: BusinessAccessPolicy,
    private readonly lifecycleService: BusinessLifecycleService,
    private readonly storageService: MinioObjectStorageService,
    private readonly notificationService: BusinessNotificationService,
  ) {}

  async submitOrCreateApplication(
    actor: AuthenticatedActor,
    dto: SubmitBusinessApplicationDto,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const stateInfo = resolveIndianGstState(dto.state);
    if (!stateInfo) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        `Invalid or unrecognized Indian state "${dto.state}"`,
        [{ field: 'state', code: 'INVALID_STATE', message: 'Provide a valid Indian state' }],
      );
    }

    let normalizedGstin: string | null = null;
    if (dto.gstin && dto.gstin.trim()) {
      normalizedGstin = dto.gstin.trim().toUpperCase();
      if (normalizedGstin.slice(0, 2) !== stateInfo.code) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          'GSTIN state prefix does not match registered business state',
          [
            {
              field: 'gstin',
              code: 'GSTIN_STATE_MISMATCH',
              message: 'First two digits of GSTIN must match the registered state code',
            },
          ],
        );
      }
    }

    const billingStateResolved = dto.billingState
      ? resolveIndianGstState(dto.billingState)
      : stateInfo;
    if (dto.billingState && !billingStateResolved) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        `Invalid billing state "${dto.billingState}"`,
      );
    }

    if (dto.defaultDeliveryAddressId) {
      const addr = await this.prisma.customerAddress.findFirst({
        where: { id: dto.defaultDeliveryAddressId, customerId: actor.customerId },
      });
      if (!addr) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          'Selected default delivery address does not belong to your customer account',
        );
      }
    }

    if (dto.businessCategoryCode) {
      const cat = await this.prisma.businessCategoryConfig.findFirst({
        where: { code: dto.businessCategoryCode.trim().toUpperCase(), isActive: true },
      });
      if (!cat) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          `Business category "${dto.businessCategoryCode}" is not configured or inactive`,
        );
      }
    }

    const now = new Date();
    const outcome = await this.repository.runInTransaction(async (tx) => {
      const existing = await tx.businessProfile.findUnique({
        where: { customerId: actor.customerId },
        include: { documents: true },
      });

      if (
        existing &&
        (existing.verificationStatus === BusinessVerificationStatus.APPROVED ||
          existing.verificationStatus === BusinessVerificationStatus.SUSPENDED ||
          existing.accountStatus === BusinessAccountStatus.SUSPENDED)
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          'Cannot submit a new business application for an existing approved or suspended business profile',
        );
      }

      if (normalizedGstin) {
        const duplicateGstin = await tx.businessProfile.findFirst({
          where: {
            gstin: normalizedGstin,
            ...(existing ? { id: { not: existing.id } } : {}),
          },
          select: { id: true },
        });
        if (duplicateGstin) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
            'Another business profile is already registered with this GSTIN',
          );
        }
      }

      const categoryCode = dto.businessCategoryCode?.trim().toUpperCase() ?? null;
      if (dto.submitForReview) {
        const requiredDocs = await this.repository.resolveRequiredDocumentTypesForBusiness(
          { businessCategoryCode: categoryCode, businessType: dto.businessType },
          tx,
        );
        const existingDocs = existing?.documents ?? [];
        const missingDocs = requiredDocs.filter(
          (reqType) =>
            !existingDocs.some(
              (doc) =>
                doc.documentType === reqType &&
                doc.reviewStatus !== BusinessDocumentReviewStatus.REJECTED &&
                doc.reviewStatus !== BusinessDocumentReviewStatus.SUPERSEDED,
            ),
        );

        if (missingDocs.length > 0) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
            `Required verification documents missing: ${missingDocs.join(', ')}`,
            missingDocs.map((d) => ({
              field: 'documents',
              code: 'REQUIRED_DOCUMENT_MISSING',
              message: `Upload required document type ${d} before submitting for review`,
            })),
          );
        }
      }

      const targetStatus = dto.submitForReview
        ? BusinessVerificationStatus.UNDER_REVIEW
        : BusinessVerificationStatus.DRAFT;

      const dataPayload = {
        businessName: dto.businessName.trim(),
        displayName: dto.displayName?.trim() || dto.businessName.trim(),
        businessType: dto.businessType,
        businessCategoryCode: categoryCode,
        gstin: normalizedGstin,
        gstRegistrationType: dto.gstRegistrationType?.trim() || null,
        gstinVerified: false,
        businessAddressLine1: dto.businessAddressLine1.trim(),
        businessAddressLine2: dto.businessAddressLine2?.trim() || null,
        city: dto.city.trim(),
        state: stateInfo.name,
        stateCode: stateInfo.code,
        pinCode: dto.pinCode.trim(),
        country: dto.country?.trim().toUpperCase() ?? 'IN',
        billingAddressLine1: (dto.billingAddressLine1 ?? dto.businessAddressLine1).trim(),
        billingAddressLine2: (dto.billingAddressLine2 ?? dto.businessAddressLine2)?.trim() || null,
        billingCity: (dto.billingCity ?? dto.city).trim(),
        billingState: billingStateResolved!.name,
        billingStateCode: billingStateResolved!.code,
        billingPinCode: (dto.billingPinCode ?? dto.pinCode).trim(),
        billingCountry: dto.country?.trim().toUpperCase() ?? 'IN',
        defaultDeliveryAddressId: dto.defaultDeliveryAddressId ?? null,
        contactPersonName: dto.contactPersonName.trim(),
        contactPhone: dto.contactPhone.trim(),
        contactEmail: dto.contactEmail?.trim() || null,
        accountStatus: BusinessAccountStatus.PENDING,
        verificationStatus: targetStatus,
        requiresAdvancePayment: true,
        submittedAt: dto.submitForReview ? now : (existing?.submittedAt ?? null),
        rejectionReason: null,
        additionalInfoRequestReason: null,
      };

      const saved = existing
        ? await tx.businessProfile.update({
            where: { id: existing.id },
            data: dataPayload,
          })
        : await tx.businessProfile.create({
            data: {
              customerId: actor.customerId,
              ...dataPayload,
              memberships: {
                create: {
                  userId: actor.userId,
                  membershipRole: BusinessMembershipRole.OWNER,
                  membershipStatus: BusinessMembershipStatus.ACTIVE,
                  grantedPermissions: ['*'],
                  createdByUserId: actor.userId,
                },
              },
            },
          });

      if (dto.submitForReview) {
        await this.repository.recordStatusHistory(
          {
            businessProfileId: saved.id,
            previousStatus: existing?.verificationStatus ?? BusinessVerificationStatus.DRAFT,
            newStatus: BusinessVerificationStatus.SUBMITTED,
            actorType: OrderStatusActorType.CUSTOMER,
            actorUserId: actor.userId,
            reason: 'Customer submitted business verification application',
          },
          tx,
        );
        await this.repository.recordStatusHistory(
          {
            businessProfileId: saved.id,
            previousStatus: BusinessVerificationStatus.SUBMITTED,
            newStatus: BusinessVerificationStatus.UNDER_REVIEW,
            actorType: OrderStatusActorType.SYSTEM,
            actorUserId: actor.userId,
            reason: 'Validated submission queued for administrative review',
          },
          tx,
        );
      } else {
        await this.repository.recordStatusHistory(
          {
            businessProfileId: saved.id,
            previousStatus: existing?.verificationStatus ?? null,
            newStatus: BusinessVerificationStatus.DRAFT,
            actorType: OrderStatusActorType.CUSTOMER,
            actorUserId: actor.userId,
            reason: existing
              ? 'Updated business draft application'
              : 'Created business application draft',
          },
          tx,
        );
      }

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: dto.submitForReview
            ? BusinessAuditEventType.APPLICATION_SUBMITTED
            : BusinessAuditEventType.APPLICATION_CREATED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            businessType: saved.businessType,
            verificationStatus: saved.verificationStatus,
          },
        },
        tx,
      );

      return { saved, submitted: Boolean(dto.submitForReview) };
    });

    if (outcome.submitted) {
      await this.notificationService.notifyBusinessCustomer({
        trigger: 'BUSINESS_APPLICATION_SUBMITTED',
        dedupKey: `biz_app_submitted_${outcome.saved.id}_${outcome.saved.submittedAt?.getTime() ?? Date.now()}`,
        customerId: actor.customerId,
        businessName: outcome.saved.businessName,
        correlationId,
      });
    }

    return this.toProfileDto(outcome.saved);
  }

  async submitApplicationForReview(
    actor: AuthenticatedActor,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const updated = await this.repository.runInTransaction(async (tx) => {
      const existing = await tx.businessProfile.findUnique({
        where: { customerId: actor.customerId },
        include: { documents: true },
      });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile application could not be found',
        );
      }

      await this.repository.lockBusinessProfileForUpdate(existing.id, tx);

      this.lifecycleService.assertValidApplicationTransition(
        existing.verificationStatus,
        BusinessVerificationStatus.SUBMITTED,
      );

      const requiredDocs = await this.repository.resolveRequiredDocumentTypesForBusiness(
        {
          businessCategoryCode: existing.businessCategoryCode,
          businessType: existing.businessType,
        },
        tx,
      );

      const missingDocs = requiredDocs.filter(
        (reqType) =>
          !existing.documents.some(
            (doc) =>
              doc.documentType === reqType &&
              doc.reviewStatus !== BusinessDocumentReviewStatus.REJECTED &&
              doc.reviewStatus !== BusinessDocumentReviewStatus.SUPERSEDED,
          ),
      );

      if (missingDocs.length > 0) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          `Required verification documents missing: ${missingDocs.join(', ')}`,
          missingDocs.map((d) => ({
            field: 'documents',
            code: 'REQUIRED_DOCUMENT_MISSING',
            message: `Upload required document type ${d} before submitting`,
          })),
        );
      }

      const saved = await tx.businessProfile.update({
        where: { id: existing.id },
        data: {
          verificationStatus: BusinessVerificationStatus.UNDER_REVIEW,
          accountStatus: BusinessAccountStatus.PENDING,
          submittedAt: now,
          rejectionReason: null,
          additionalInfoRequestReason: null,
        },
      });

      const isResubmission = existing.verificationStatus !== BusinessVerificationStatus.DRAFT;

      await this.repository.recordStatusHistory(
        {
          businessProfileId: saved.id,
          previousStatus: existing.verificationStatus,
          newStatus: BusinessVerificationStatus.SUBMITTED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          reason: isResubmission
            ? 'Customer resubmitted updated business application'
            : 'Customer submitted business application',
        },
        tx,
      );
      await this.repository.recordStatusHistory(
        {
          businessProfileId: saved.id,
          previousStatus: BusinessVerificationStatus.SUBMITTED,
          newStatus: BusinessVerificationStatus.UNDER_REVIEW,
          actorType: OrderStatusActorType.SYSTEM,
          actorUserId: actor.userId,
          reason: 'Business application moved to UNDER_REVIEW',
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: isResubmission
            ? BusinessAuditEventType.APPLICATION_RESUBMITTED
            : BusinessAuditEventType.APPLICATION_SUBMITTED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
        },
        tx,
      );

      return saved;
    });

    await this.notificationService.notifyBusinessCustomer({
      trigger: 'BUSINESS_APPLICATION_SUBMITTED',
      dedupKey: `biz_app_submitted_${updated.id}_${now.getTime()}`,
      customerId: actor.customerId,
      businessName: updated.businessName,
      correlationId,
    });

    return this.toProfileDto(updated);
  }

  async getOwnProfile(actor: AuthenticatedActor): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const resolved = await this.repository.resolveCustomerAccessibleBusiness(actor);
    if (!resolved) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found for this customer account',
      );
    }

    return this.toProfileDto(resolved.business);
  }

  async getOwnApplication(actor: AuthenticatedActor) {
    this.accessPolicy.assertCustomerActor(actor);

    const resolved = await this.repository.resolveCustomerAccessibleBusiness(actor);
    if (!resolved) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business application could not be found for this customer account',
      );
    }

    const profile = await this.prisma.businessProfile.findUniqueOrThrow({
      where: { id: resolved.business.id },
      include: {
        documents: { orderBy: { uploadedAt: 'desc' } },
        statusHistory: { orderBy: { recordedAt: 'asc' } },
      },
    });

    const requiredDocumentTypes = await this.repository.resolveRequiredDocumentTypesForBusiness({
      businessCategoryCode: profile.businessCategoryCode,
      businessType: profile.businessType,
    });

    return {
      applicationId: profile.id,
      profile: this.toProfileDto(profile),
      requiredDocumentTypes,
      documents: profile.documents.map((d) => this.toDocumentDto(d)),
      statusHistory: profile.statusHistory,
    };
  }

  async listOwnMemberships(actor: AuthenticatedActor) {
    this.accessPolicy.assertCustomerActor(actor);

    const profile = await this.prisma.businessProfile.findUnique({
      where: { customerId: actor.customerId },
      select: { id: true },
    });
    if (!profile) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found',
      );
    }

    return this.prisma.businessUserMembership.findMany({
      where: { businessProfileId: profile.id },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addBusinessMembership(
    actor: AuthenticatedActor,
    dto: CreateBusinessMembershipDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    return this.repository.runInTransaction(async (tx) => {
      const profile = await tx.businessProfile.findUnique({
        where: { customerId: actor.customerId },
      });
      if (!profile) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }

      const targetUser = await tx.user.findUnique({ where: { id: dto.userId } });
      if (!targetUser) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Target user account could not be found',
        );
      }

      const role = dto.membershipRole ?? BusinessMembershipRole.BUYER;
      const saved = await tx.businessUserMembership.upsert({
        where: {
          businessProfileId_userId: { businessProfileId: profile.id, userId: dto.userId },
        },
        update: {
          membershipRole: role,
          membershipStatus: BusinessMembershipStatus.ACTIVE,
          grantedPermissions: dto.grantedPermissions ?? ['catalogue.read', 'orders.manage'],
          revokedAt: null,
        },
        create: {
          businessProfileId: profile.id,
          userId: dto.userId,
          membershipRole: role,
          membershipStatus: BusinessMembershipStatus.ACTIVE,
          grantedPermissions: dto.grantedPermissions ?? ['catalogue.read', 'orders.manage'],
          createdByUserId: actor.userId,
        },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: profile.id,
          eventType: BusinessAuditEventType.MEMBERSHIP_ADDED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: { memberUserId: dto.userId, membershipRole: role },
        },
        tx,
      );

      return saved;
    });
  }

  async revokeBusinessMembership(
    actor: AuthenticatedActor,
    membershipId: string,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    return this.repository.runInTransaction(async (tx) => {
      const profile = await tx.businessProfile.findUnique({
        where: { customerId: actor.customerId },
        select: { id: true },
      });
      if (!profile) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }

      const member = await tx.businessUserMembership.findFirst({
        where: { id: membershipId, businessProfileId: profile.id },
      });
      if (!member) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business membership could not be found',
        );
      }

      if (
        member.userId === actor.userId &&
        member.membershipRole === BusinessMembershipRole.OWNER
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          'Business owner cannot revoke their own owner membership',
        );
      }

      const updated = await tx.businessUserMembership.update({
        where: { id: member.id },
        data: { membershipStatus: BusinessMembershipStatus.REVOKED, revokedAt: new Date() },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: profile.id,
          eventType: BusinessAuditEventType.MEMBERSHIP_REVOKED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: { membershipId: member.id, revokedUserId: member.userId },
        },
        tx,
      );

      return updated;
    });
  }

  async updateOwnProfile(
    actor: AuthenticatedActor,
    dto: UpdateBusinessProfileDto,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const updated = await this.repository.runInTransaction(async (tx) => {
      const existing = await tx.businessProfile.findUnique({
        where: { customerId: actor.customerId },
      });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }

      if (
        existing.accountStatus === BusinessAccountStatus.SUSPENDED ||
        existing.verificationStatus === BusinessVerificationStatus.SUSPENDED
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
          'Suspended business accounts cannot modify profile details',
        );
      }

      if (dto.defaultDeliveryAddressId) {
        const addr = await tx.customerAddress.findFirst({
          where: { id: dto.defaultDeliveryAddressId, customerId: actor.customerId },
        });
        if (!addr) {
          throw new BusinessException(
            HttpStatus.BAD_REQUEST,
            BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
            'Default delivery address does not belong to your account',
          );
        }
      }

      const nextStateName = dto.state ?? existing.state;
      const stateInfo = resolveIndianGstState(nextStateName);
      if (!stateInfo) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          `Invalid state "${nextStateName}"`,
        );
      }

      let nextGstin = existing.gstin;
      let resetGstinVerified = false;
      if (dto.gstin !== undefined) {
        nextGstin = dto.gstin ? dto.gstin.trim().toUpperCase() : null;
        if (nextGstin && nextGstin.slice(0, 2) !== stateInfo.code) {
          throw new BusinessException(
            HttpStatus.BAD_REQUEST,
            BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
            'GSTIN prefix does not match business state code',
          );
        }
        if (nextGstin !== existing.gstin) {
          resetGstinVerified = true;
          if (nextGstin) {
            const dup = await tx.businessProfile.findFirst({
              where: { gstin: nextGstin, id: { not: existing.id } },
              select: { id: true },
            });
            if (dup) {
              throw new BusinessException(
                HttpStatus.CONFLICT,
                BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
                'Another business profile already uses this GSTIN',
              );
            }
          }
        }
      }

      const nextBillingStateInfo = dto.billingState
        ? resolveIndianGstState(dto.billingState)
        : null;
      if (dto.billingState && !nextBillingStateInfo) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          `Invalid billing state "${dto.billingState}"`,
        );
      }

      const saved = await tx.businessProfile.update({
        where: { id: existing.id },
        data: {
          ...(dto.businessName !== undefined ? { businessName: dto.businessName.trim() } : {}),
          ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
          ...(dto.businessType !== undefined ? { businessType: dto.businessType } : {}),
          ...(dto.businessCategoryCode !== undefined
            ? { businessCategoryCode: dto.businessCategoryCode.trim().toUpperCase() }
            : {}),
          ...(dto.gstin !== undefined ? { gstin: nextGstin } : {}),
          ...(resetGstinVerified ? { gstinVerified: false } : {}),
          ...(dto.businessAddressLine1 !== undefined
            ? { businessAddressLine1: dto.businessAddressLine1.trim() }
            : {}),
          ...(dto.businessAddressLine2 !== undefined
            ? { businessAddressLine2: dto.businessAddressLine2?.trim() || null }
            : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.state !== undefined ? { state: stateInfo.name, stateCode: stateInfo.code } : {}),
          ...(dto.pinCode !== undefined ? { pinCode: dto.pinCode.trim() } : {}),
          ...(dto.billingAddressLine1 !== undefined
            ? { billingAddressLine1: dto.billingAddressLine1.trim() }
            : {}),
          ...(dto.billingAddressLine2 !== undefined
            ? { billingAddressLine2: dto.billingAddressLine2?.trim() || null }
            : {}),
          ...(dto.billingCity !== undefined ? { billingCity: dto.billingCity.trim() } : {}),
          ...(nextBillingStateInfo
            ? {
                billingState: nextBillingStateInfo.name,
                billingStateCode: nextBillingStateInfo.code,
              }
            : {}),
          ...(dto.billingPinCode !== undefined
            ? { billingPinCode: dto.billingPinCode.trim() }
            : {}),
          ...(dto.defaultDeliveryAddressId !== undefined
            ? { defaultDeliveryAddressId: dto.defaultDeliveryAddressId }
            : {}),
          ...(dto.contactPersonName !== undefined
            ? { contactPersonName: dto.contactPersonName.trim() }
            : {}),
          ...(dto.contactPhone !== undefined
            ? { contactPhone: dto.contactPhone.trim(), contactPhoneVerified: false }
            : {}),
          ...(dto.contactEmail !== undefined
            ? { contactEmail: dto.contactEmail?.trim() || null }
            : {}),
        },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: BusinessAuditEventType.PROFILE_UPDATED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: { resetGstinVerified },
        },
        tx,
      );

      return saved;
    });

    return this.toProfileDto(updated);
  }

  async uploadOwnDocument(
    actor: AuthenticatedActor,
    dto: UploadBusinessDocumentBodyDto,
    file: UploadedBinaryFile | undefined,
    correlationId?: string,
  ): Promise<BusinessDocumentResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const profile = await this.prisma.businessProfile.findUnique({
      where: { customerId: actor.customerId },
    });
    if (!profile) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Submit or create a business profile before uploading verification documents',
      );
    }

    if (
      profile.accountStatus === BusinessAccountStatus.SUSPENDED ||
      profile.verificationStatus === BusinessVerificationStatus.SUSPENDED
    ) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
        'Suspended business accounts cannot upload new documents',
      );
    }

    if (!file) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'A verification document file is required in multipart field "file"',
      );
    }

    const cfg = await this.repository.getOrCreateCommerceConfiguration();
    const allowedMimes = Array.isArray(cfg.allowedDocumentMimeTypes)
      ? (cfg.allowedDocumentMimeTypes as string[])
      : [...DEFAULT_BUSINESS_ALLOWED_MIMES];

    const inspected = validateAndInspectBusinessDocument({
      buffer: file.buffer,
      declaredMimeType: file.mimetype,
      originalFileName: file.originalname,
      maxSizeBytes: cfg.maxDocumentSizeBytes,
      allowedMimeTypes: allowedMimes,
    });

    const objectKey = `business/${profile.id}/${dto.documentType}/${randomUUID()}/${inspected.safeFileName}`;

    await this.storageService.putPrivateBinaryObject({
      bucketName: BUSINESS_PRIVATE_BUCKET,
      objectKey,
      buffer: file.buffer,
      contentType: inspected.verifiedMimeType,
      sha256Checksum: inspected.sha256Checksum,
      errorCode: BUSINESS_ERROR_CODES.BUSINESS_SERVICE_UNAVAILABLE,
    });

    const createdDoc = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockBusinessProfileForUpdate(profile.id, tx);

      let supersededDocId: string | null = null;
      let nextVersion = 1;

      if (dto.replacesDocumentId) {
        const targetOld = await tx.businessDocument.findFirst({
          where: { id: dto.replacesDocumentId, businessProfileId: profile.id },
        });
        if (!targetOld) {
          throw new BusinessException(
            HttpStatus.NOT_FOUND,
            BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
            'Target business document to replace was not found',
          );
        }
        supersededDocId = targetOld.id;
        nextVersion = targetOld.version + 1;
      } else {
        const latestSameType = await tx.businessDocument.findFirst({
          where: {
            businessProfileId: profile.id,
            documentType: dto.documentType,
            reviewStatus: { not: BusinessDocumentReviewStatus.SUPERSEDED },
          },
          orderBy: { version: 'desc' },
        });
        if (latestSameType) {
          supersededDocId = latestSameType.id;
          nextVersion = latestSameType.version + 1;
        }
      }

      if (supersededDocId) {
        await tx.businessDocument.update({
          where: { id: supersededDocId },
          data: { reviewStatus: BusinessDocumentReviewStatus.SUPERSEDED },
        });
      }

      const saved = await tx.businessDocument.create({
        data: {
          businessProfileId: profile.id,
          documentType: dto.documentType,
          bucketName: BUSINESS_PRIVATE_BUCKET,
          storageKey: objectKey,
          originalFilename: inspected.safeFileName,
          mimeType: inspected.verifiedMimeType,
          fileSizeBytes: inspected.fileSizeBytes,
          sha256Checksum: inspected.sha256Checksum,
          reviewStatus: BusinessDocumentReviewStatus.PENDING_REVIEW,
          expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
          replacesDocumentId: supersededDocId,
          version: nextVersion,
        },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: profile.id,
          documentId: saved.id,
          eventType: supersededDocId
            ? BusinessAuditEventType.DOCUMENT_REPLACED
            : BusinessAuditEventType.DOCUMENT_UPLOADED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            documentType: saved.documentType,
            version: saved.version,
            sha256Checksum: saved.sha256Checksum,
            replacesDocumentId: supersededDocId,
          },
        },
        tx,
      );

      return saved;
    });

    return this.toDocumentDto(createdDoc);
  }

  async listOwnDocuments(actor: AuthenticatedActor): Promise<BusinessDocumentResponseDto[]> {
    this.accessPolicy.assertCustomerActor(actor);

    const resolved = await this.repository.resolveCustomerAccessibleBusiness(actor);
    if (!resolved) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found',
      );
    }

    const docs = await this.prisma.businessDocument.findMany({
      where: { businessProfileId: resolved.business.id },
      orderBy: [{ uploadedAt: 'desc' }],
    });

    return docs.map((d) => this.toDocumentDto(d));
  }

  async getOwnDocument(
    actor: AuthenticatedActor,
    documentId: string,
  ): Promise<BusinessDocumentResponseDto> {
    this.accessPolicy.assertCustomerActor(actor);

    const resolved = await this.repository.resolveCustomerAccessibleBusiness(actor);
    const doc = await this.prisma.businessDocument.findUnique({
      where: { id: documentId },
      include: { businessProfile: { select: { id: true, customerId: true } } },
    });
    if (!doc || !resolved || doc.businessProfile.id !== resolved.business.id) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_NOT_FOUND,
        'Requested business document could not be found',
      );
    }

    return this.toDocumentDto(doc);
  }

  async downloadOwnDocument(
    actor: AuthenticatedActor,
    documentId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    this.accessPolicy.assertCustomerActor(actor);

    const resolved = await this.repository.resolveCustomerAccessibleBusiness(actor);
    const doc = await this.prisma.businessDocument.findUnique({
      where: { id: documentId },
      include: { businessProfile: { select: { id: true, customerId: true } } },
    });
    if (!doc || !resolved || doc.businessProfile.id !== resolved.business.id) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_NOT_FOUND,
        'Requested business document could not be found',
      );
    }

    const binary = await this.storageService.getPrivateBinaryObject({
      bucketName: doc.bucketName ?? BUSINESS_PRIVATE_BUCKET,
      objectKey: doc.storageKey,
      expectedSha256: doc.sha256Checksum ?? undefined,
      errorCode: BUSINESS_ERROR_CODES.BUSINESS_SERVICE_UNAVAILABLE,
    });

    return {
      buffer: binary.buffer,
      mimeType: doc.mimeType,
      filename: doc.originalFilename,
    };
  }

  // =========================================================================
  // Admin Business Applications, Documents & Commercial Controls
  // =========================================================================

  async listApplicationsForAdmin(
    actor: AuthenticatedActor,
    query: ListAdminBusinessApplicationsQueryDto,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_APPLICATIONS_READ_PERMISSION,
      'You do not have permission to view business applications',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.BusinessProfileWhereInput = {
      ...(query.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
      ...(query.accountStatus ? { accountStatus: query.accountStatus } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.businessProfile.count({ where }),
      this.prisma.businessProfile.findMany({
        where,
        include: {
          documents: {
            select: { id: true, documentType: true, reviewStatus: true, version: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: rows.map((r) => ({
        ...this.toProfileDto(r),
        documentsCount: r.documents.length,
        adminNotes: r.adminNotes,
      })),
      total,
      page,
      limit,
    };
  }

  async getApplicationForAdmin(actor: AuthenticatedActor, applicationId: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_APPLICATIONS_READ_PERMISSION,
      'You do not have permission to view business application details',
    );

    const profile = await this.prisma.businessProfile.findUnique({
      where: { id: applicationId },
      include: {
        documents: { orderBy: { uploadedAt: 'desc' } },
        statusHistory: { orderBy: { recordedAt: 'asc' } },
        pricingAssignments: {
          where: { isActive: true },
          include: { pricingTier: true },
        },
      },
    });
    if (!profile) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business application could not be found',
      );
    }

    return {
      ...this.toProfileDto(profile),
      adminNotes: profile.adminNotes,
      documents: profile.documents.map((d) => this.toDocumentDto(d)),
      statusHistory: profile.statusHistory,
      pricingAssignments: profile.pricingAssignments,
    };
  }

  async reviewApplicationForAdmin(
    actor: AuthenticatedActor,
    applicationId: string,
    dto: ReviewBusinessApplicationDto,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_APPLICATIONS_REVIEW_PERMISSION,
      'You do not have permission to review business applications',
    );

    if (
      (dto.decision === BusinessApplicationReviewDecision.REJECTED ||
        dto.decision === BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED) &&
      (!dto.reason || dto.reason.trim().length < 3)
    ) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        `A descriptive reason is required when decision is ${dto.decision}`,
      );
    }

    const now = new Date();
    const reviewed = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockBusinessProfileForUpdate(applicationId, tx);

      const existing = await tx.businessProfile.findUnique({
        where: { id: applicationId },
        include: { documents: true },
      });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business application could not be found',
        );
      }

      if (
        existing.verificationStatus === BusinessVerificationStatus.SUSPENDED ||
        existing.accountStatus === BusinessAccountStatus.SUSPENDED
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
          'Suspended business profiles must be reactivated rather than application-reviewed',
        );
      }

      const reviewableStatuses: BusinessVerificationStatus[] = [
        BusinessVerificationStatus.SUBMITTED,
        BusinessVerificationStatus.UNDER_REVIEW,
        BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
      ];
      if (!reviewableStatuses.includes(existing.verificationStatus)) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          `Business application in status ${existing.verificationStatus} cannot be reviewed with decision ${dto.decision}`,
        );
      }

      const reason = dto.reason?.trim() ?? null;
      let nextVerificationStatus: BusinessVerificationStatus;
      let nextAccountStatus: BusinessAccountStatus;
      let auditEventType: BusinessAuditEventType;

      if (dto.decision === BusinessApplicationReviewDecision.APPROVED) {
        const requiredDocs = await this.repository.resolveRequiredDocumentTypesForBusiness(
          {
            businessCategoryCode: existing.businessCategoryCode,
            businessType: existing.businessType,
          },
          tx,
        );
        const missingOrRejected = requiredDocs.filter(
          (reqType) =>
            !existing.documents.some(
              (d) =>
                d.documentType === reqType &&
                d.reviewStatus !== BusinessDocumentReviewStatus.REJECTED &&
                d.reviewStatus !== BusinessDocumentReviewStatus.SUPERSEDED,
            ),
        );
        if (missingOrRejected.length > 0) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
            `Cannot approve business without required verification documents: ${missingOrRejected.join(', ')}`,
          );
        }

        nextVerificationStatus = BusinessVerificationStatus.APPROVED;
        nextAccountStatus = BusinessAccountStatus.ACTIVE;
        auditEventType = BusinessAuditEventType.APPLICATION_APPROVED;
      } else if (dto.decision === BusinessApplicationReviewDecision.REJECTED) {
        nextVerificationStatus = BusinessVerificationStatus.REJECTED;
        nextAccountStatus = BusinessAccountStatus.REJECTED;
        auditEventType = BusinessAuditEventType.APPLICATION_REJECTED;
      } else if (
        dto.decision === BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED
      ) {
        nextVerificationStatus = BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED;
        nextAccountStatus = BusinessAccountStatus.PENDING;
        auditEventType = BusinessAuditEventType.APPLICATION_INFO_REQUESTED;
      } else {
        nextVerificationStatus = BusinessVerificationStatus.UNDER_REVIEW;
        nextAccountStatus = BusinessAccountStatus.PENDING;
        auditEventType = BusinessAuditEventType.APPLICATION_UNDER_REVIEW;
      }

      this.lifecycleService.assertValidApplicationTransition(
        existing.verificationStatus,
        nextVerificationStatus,
      );

      const saved = await tx.businessProfile.update({
        where: { id: existing.id },
        data: {
          verificationStatus: nextVerificationStatus,
          accountStatus: nextAccountStatus,
          ...(dto.adminNotes !== undefined ? { adminNotes: dto.adminNotes.trim() } : {}),
          ...(dto.decision === BusinessApplicationReviewDecision.APPROVED
            ? {
                verifiedAt: now,
                verifiedByUserId: actor.userId,
                approvedAt: now,
                approvedByUserId: actor.userId,
                gstinVerified: dto.gstinVerified ?? false,
                ...(dto.gstRegistrationType !== undefined
                  ? { gstRegistrationType: dto.gstRegistrationType.trim() }
                  : {}),
                ...(dto.contactPhoneVerified !== undefined
                  ? { contactPhoneVerified: dto.contactPhoneVerified }
                  : {}),
                rejectionReason: null,
                additionalInfoRequestReason: null,
              }
            : {}),
          ...(dto.decision === BusinessApplicationReviewDecision.REJECTED
            ? { rejectionReason: reason }
            : {}),
          ...(dto.decision === BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED
            ? { additionalInfoRequestReason: reason }
            : {}),
        },
      });

      await this.repository.recordStatusHistory(
        {
          businessProfileId: saved.id,
          previousStatus: existing.verificationStatus,
          newStatus: nextVerificationStatus,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: auditEventType,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason,
          correlationId,
          metadata: {
            decision: dto.decision,
            gstinVerified: saved.gstinVerified,
          },
        },
        tx,
      );

      return saved;
    });

    const triggerMap: Partial<
      Record<
        BusinessApplicationReviewDecision,
        | 'BUSINESS_APPLICATION_APPROVED'
        | 'BUSINESS_APPLICATION_REJECTED'
        | 'BUSINESS_APPLICATION_INFO_REQUIRED'
      >
    > = {
      [BusinessApplicationReviewDecision.APPROVED]: 'BUSINESS_APPLICATION_APPROVED',
      [BusinessApplicationReviewDecision.REJECTED]: 'BUSINESS_APPLICATION_REJECTED',
      [BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED]:
        'BUSINESS_APPLICATION_INFO_REQUIRED',
    };

    const trigger = triggerMap[dto.decision];
    if (trigger) {
      await this.notificationService.notifyBusinessCustomer({
        trigger,
        dedupKey: `biz_review_${reviewed.id}_${dto.decision}_${now.getTime()}`,
        customerId: reviewed.customerId,
        businessName: reviewed.businessName,
        reason: dto.reason?.trim(),
        correlationId,
      });
    }

    return this.toProfileDto(reviewed);
  }

  async suspendBusinessAccount(
    actor: AuthenticatedActor,
    businessId: string,
    dto: SuspendBusinessAccountDto,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_APPLICATIONS_REVIEW_PERMISSION,
      'Only MAIN_ADMIN may suspend business accounts',
    );

    const now = new Date();
    const suspended = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockBusinessProfileForUpdate(businessId, tx);

      const existing = await tx.businessProfile.findUnique({ where: { id: businessId } });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }

      if (existing.accountStatus === BusinessAccountStatus.SUSPENDED) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
          'Business account is already suspended',
        );
      }

      this.lifecycleService.assertValidApplicationTransition(
        existing.verificationStatus,
        BusinessVerificationStatus.SUSPENDED,
      );

      const saved = await tx.businessProfile.update({
        where: { id: existing.id },
        data: {
          accountStatus: BusinessAccountStatus.SUSPENDED,
          verificationStatus: BusinessVerificationStatus.SUSPENDED,
          suspendedAt: now,
          suspendedByUserId: actor.userId,
          suspensionReason: dto.reason.trim(),
        },
      });

      await this.repository.recordStatusHistory(
        {
          businessProfileId: saved.id,
          previousStatus: existing.verificationStatus,
          newStatus: BusinessVerificationStatus.SUSPENDED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: BusinessAuditEventType.ACCOUNT_SUSPENDED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
          metadata: { previousStatus: existing.verificationStatus },
        },
        tx,
      );

      return saved;
    });

    await this.notificationService.notifyBusinessCustomer({
      trigger: 'BUSINESS_ACCOUNT_SUSPENDED',
      dedupKey: `biz_suspended_${suspended.id}_${now.getTime()}`,
      customerId: suspended.customerId,
      businessName: suspended.businessName,
      reason: dto.reason.trim(),
      correlationId,
    });

    return this.toProfileDto(suspended);
  }

  async reactivateBusinessAccount(
    actor: AuthenticatedActor,
    businessId: string,
    dto: SuspendBusinessAccountDto,
    correlationId?: string,
  ): Promise<BusinessProfileResponseDto> {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_APPLICATIONS_REVIEW_PERMISSION,
      'Only MAIN_ADMIN may reactivate suspended business accounts',
    );

    const now = new Date();
    const reactivated = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockBusinessProfileForUpdate(businessId, tx);

      const existing = await tx.businessProfile.findUnique({ where: { id: businessId } });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }

      if (existing.accountStatus !== BusinessAccountStatus.SUSPENDED) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          'Only suspended business accounts can be reactivated',
        );
      }

      if (!existing.approvedAt || !existing.approvedByUserId) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          'Business profile was never previously approved and must go through verification review',
        );
      }

      this.lifecycleService.assertValidApplicationTransition(
        existing.verificationStatus,
        BusinessVerificationStatus.APPROVED,
      );

      const saved = await tx.businessProfile.update({
        where: { id: existing.id },
        data: {
          accountStatus: BusinessAccountStatus.ACTIVE,
          verificationStatus: BusinessVerificationStatus.APPROVED,
          suspensionReason: null,
        },
      });

      await this.repository.recordStatusHistory(
        {
          businessProfileId: saved.id,
          previousStatus: BusinessVerificationStatus.SUSPENDED,
          newStatus: BusinessVerificationStatus.APPROVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          businessProfileId: saved.id,
          eventType: BusinessAuditEventType.ACCOUNT_REACTIVATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });

    await this.notificationService.notifyBusinessCustomer({
      trigger: 'BUSINESS_ACCOUNT_REACTIVATED',
      dedupKey: `biz_reactivated_${reactivated.id}_${now.getTime()}`,
      customerId: reactivated.customerId,
      businessName: reactivated.businessName,
      correlationId,
    });

    return this.toProfileDto(reactivated);
  }

  async listBusinessDocumentsForAdmin(
    actor: AuthenticatedActor,
    businessId: string,
  ): Promise<BusinessDocumentResponseDto[]> {
    this.accessPolicy.assertDocumentStaffPermission(
      actor,
      BUSINESS_DOCUMENTS_READ_PERMISSION,
      'You do not have permission to view business documents',
    );

    const profile = await this.prisma.businessProfile.findUnique({
      where: { id: businessId },
      select: { id: true },
    });
    if (!profile) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found',
      );
    }

    const docs = await this.prisma.businessDocument.findMany({
      where: { businessProfileId: businessId },
      orderBy: { uploadedAt: 'desc' },
    });

    return docs.map((d) => this.toDocumentDto(d));
  }

  async reviewDocumentForAdmin(
    actor: AuthenticatedActor,
    documentId: string,
    dto: ReviewBusinessDocumentDto,
    correlationId?: string,
  ): Promise<BusinessDocumentResponseDto> {
    this.accessPolicy.assertDocumentStaffPermission(
      actor,
      BUSINESS_DOCUMENTS_REVIEW_PERMISSION,
      'You do not have permission to review business documents',
    );

    if (
      dto.decision === BusinessDocumentReviewDecision.REJECTED &&
      (!dto.reason || dto.reason.trim().length < 3)
    ) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'A rejection reason is required when rejecting a business document',
      );
    }

    const now = new Date();
    const outcome = await this.repository.runInTransaction(async (tx) => {
      const existing = await tx.businessDocument.findUnique({
        where: { id: documentId },
        include: { businessProfile: { select: { customerId: true, businessName: true } } },
      });
      if (!existing) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_NOT_FOUND,
          'Business document could not be found',
        );
      }

      if (
        existing.reviewStatus === BusinessDocumentReviewStatus.SUPERSEDED ||
        existing.reviewStatus === BusinessDocumentReviewStatus.REPLACED
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
          'Superseded documents cannot be reviewed',
        );
      }

      const isVerified =
        dto.decision === BusinessDocumentReviewDecision.APPROVED ||
        dto.decision === BusinessDocumentReviewDecision.VERIFIED;

      const nextStatus =
        dto.decision === BusinessDocumentReviewDecision.VERIFIED
          ? BusinessDocumentReviewStatus.VERIFIED
          : dto.decision === BusinessDocumentReviewDecision.APPROVED
            ? BusinessDocumentReviewStatus.APPROVED
            : BusinessDocumentReviewStatus.REJECTED;

      const saved = await tx.businessDocument.update({
        where: { id: existing.id },
        data: {
          reviewStatus: nextStatus,
          reviewedByUserId: actor.userId,
          reviewedAt: now,
          rejectionReason:
            dto.decision === BusinessDocumentReviewDecision.REJECTED ? dto.reason!.trim() : null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: existing.businessProfileId,
          documentId: saved.id,
          eventType: isVerified
            ? BusinessAuditEventType.DOCUMENT_APPROVED
            : BusinessAuditEventType.DOCUMENT_REJECTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason?.trim() ?? null,
          correlationId,
        },
        tx,
      );

      return { saved, businessProfile: existing.businessProfile, isVerified };
    });

    await this.notificationService.notifyBusinessCustomer({
      trigger: outcome.isVerified ? 'BUSINESS_DOCUMENT_VERIFIED' : 'BUSINESS_DOCUMENT_REJECTED',
      dedupKey: `biz_doc_review_${outcome.saved.id}_${outcome.saved.reviewStatus}_${now.getTime()}`,
      customerId: outcome.businessProfile.customerId,
      businessName: outcome.businessProfile.businessName,
      reason: dto.reason?.trim(),
      correlationId,
    });

    return this.toDocumentDto(outcome.saved);
  }

  async downloadDocumentForAdmin(
    actor: AuthenticatedActor,
    documentId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    this.accessPolicy.assertDocumentStaffPermission(
      actor,
      BUSINESS_DOCUMENTS_READ_PERMISSION,
      'You do not have permission to download business verification documents',
    );

    const doc = await this.prisma.businessDocument.findUnique({ where: { id: documentId } });
    if (!doc) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_NOT_FOUND,
        'Business document could not be found',
      );
    }

    const binary = await this.storageService.getPrivateBinaryObject({
      bucketName: doc.bucketName ?? BUSINESS_PRIVATE_BUCKET,
      objectKey: doc.storageKey,
      expectedSha256: doc.sha256Checksum ?? undefined,
      errorCode: BUSINESS_ERROR_CODES.BUSINESS_SERVICE_UNAVAILABLE,
    });

    return {
      buffer: binary.buffer,
      mimeType: doc.mimeType,
      filename: doc.originalFilename,
    };
  }

  async updateBusinessControls(
    actor: AuthenticatedActor,
    businessId: string,
    dto: UpdateBusinessControlsDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PROFILE_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may configure business purchasing limits and restrictions',
    );

    const existing = await this.prisma.businessProfile.findUnique({ where: { id: businessId } });
    if (!existing) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found',
      );
    }

    const saved = await this.prisma.businessProfile.update({
      where: { id: businessId },
      data: {
        ...(dto.minOrderValuePaise !== undefined
          ? { minOrderValuePaise: dto.minOrderValuePaise }
          : {}),
        ...(dto.maxOrderQuantity !== undefined ? { maxOrderQuantity: dto.maxOrderQuantity } : {}),
        ...(dto.allowedCategoryIds !== undefined
          ? { allowedCategoryIds: dto.allowedCategoryIds }
          : {}),
        ...(dto.restrictedCategoryIds !== undefined
          ? { restrictedCategoryIds: dto.restrictedCategoryIds }
          : {}),
        ...(dto.allowedPostalCodes !== undefined
          ? { allowedPostalCodes: dto.allowedPostalCodes }
          : {}),
        ...(dto.allowRetailPriceFallback !== undefined
          ? { allowRetailPriceFallback: dto.allowRetailPriceFallback }
          : {}),
      },
    });

    await this.repository.recordAuditEvent({
      businessProfileId: saved.id,
      eventType: BusinessAuditEventType.BUSINESS_CONTROLS_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: {
        minOrderValuePaise: saved.minOrderValuePaise,
        maxOrderQuantity: saved.maxOrderQuantity,
        allowRetailPriceFallback: saved.allowRetailPriceFallback,
      },
    });

    return saved;
  }

  async upsertCategoryConfig(
    actor: AuthenticatedActor,
    rawCode: string,
    dto: UpsertBusinessCategoryConfigDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PROFILE_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may configure business types and required document classifications',
    );

    const code = rawCode.trim().toUpperCase();
    const saved = await this.prisma.businessCategoryConfig.upsert({
      where: { code },
      update: {
        displayName: dto.displayName.trim(),
        businessType: dto.businessType,
        requiredDocumentTypes: dto.requiredDocumentTypes,
        isActive: dto.isActive ?? true,
        updatedByUserId: actor.userId,
      },
      create: {
        code,
        displayName: dto.displayName.trim(),
        businessType: dto.businessType,
        requiredDocumentTypes: dto.requiredDocumentTypes,
        isActive: dto.isActive ?? true,
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: BusinessAuditEventType.CATEGORY_CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: { code: saved.code, requiredDocumentTypes: saved.requiredDocumentTypes },
    });

    return saved;
  }

  async updateCommerceConfiguration(
    actor: AuthenticatedActor,
    dto: UpdateBusinessCommerceConfigurationDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PROFILE_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may modify global B2B commercial configuration',
    );

    const current = await this.repository.getOrCreateCommerceConfiguration();
    const saved = await this.prisma.businessCommerceConfiguration.update({
      where: { id: current.id },
      data: {
        ...(dto.defaultMinOrderValuePaise !== undefined
          ? { defaultMinOrderValuePaise: dto.defaultMinOrderValuePaise }
          : {}),
        ...(dto.defaultMaxOrderQuantity !== undefined
          ? { defaultMaxOrderQuantity: dto.defaultMaxOrderQuantity }
          : {}),
        ...(dto.allowRetailPriceFallbackDefault !== undefined
          ? { allowRetailPriceFallbackDefault: dto.allowRetailPriceFallbackDefault }
          : {}),
        ...(dto.allowedCategoryIdsGlobal !== undefined
          ? { allowedCategoryIdsGlobal: dto.allowedCategoryIdsGlobal }
          : {}),
        ...(dto.maxDocumentSizeBytes !== undefined
          ? { maxDocumentSizeBytes: dto.maxDocumentSizeBytes }
          : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: BusinessAuditEventType.COMMERCE_CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: {
        defaultMinOrderValuePaise: saved.defaultMinOrderValuePaise,
        defaultMaxOrderQuantity: saved.defaultMaxOrderQuantity,
      },
    });

    return saved;
  }

  private toProfileDto(profile: {
    id: string;
    customerId: string;
    businessName: string;
    displayName: string | null;
    businessType: BusinessType;
    businessCategoryCode: string | null;
    gstin: string | null;
    gstRegistrationType: string | null;
    gstinVerified: boolean | null;
    businessAddressLine1: string;
    businessAddressLine2: string | null;
    city: string;
    state: string;
    stateCode: string | null;
    pinCode: string;
    country: string;
    billingAddressLine1: string | null;
    billingCity: string | null;
    billingState: string | null;
    billingPinCode: string | null;
    defaultDeliveryAddressId: string | null;
    contactPersonName: string;
    contactPhone: string;
    contactPhoneVerified: boolean;
    contactEmail: string | null;
    accountStatus: BusinessAccountStatus;
    verificationStatus: BusinessVerificationStatus;
    requiresAdvancePayment: boolean;
    rejectionReason: string | null;
    additionalInfoRequestReason: string | null;
    suspensionReason: string | null;
    submittedAt: Date | null;
    approvedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): BusinessProfileResponseDto {
    return {
      id: profile.id,
      customerId: profile.customerId,
      businessName: profile.businessName,
      displayName: profile.displayName,
      businessType: profile.businessType,
      businessCategoryCode: profile.businessCategoryCode,
      gstin: profile.gstin,
      gstRegistrationType: profile.gstRegistrationType,
      gstinVerified: profile.gstinVerified,
      businessAddressLine1: profile.businessAddressLine1,
      businessAddressLine2: profile.businessAddressLine2,
      city: profile.city,
      state: profile.state,
      stateCode: profile.stateCode,
      pinCode: profile.pinCode,
      country: profile.country,
      billingAddressLine1: profile.billingAddressLine1,
      billingCity: profile.billingCity,
      billingState: profile.billingState,
      billingPinCode: profile.billingPinCode,
      defaultDeliveryAddressId: profile.defaultDeliveryAddressId,
      contactPersonName: profile.contactPersonName,
      contactPhone: profile.contactPhone,
      contactPhoneVerified: profile.contactPhoneVerified,
      contactEmail: profile.contactEmail,
      accountStatus: profile.accountStatus,
      verificationStatus: profile.verificationStatus,
      requiresAdvancePayment: profile.requiresAdvancePayment,
      rejectionReason: profile.rejectionReason,
      additionalInfoRequestReason: profile.additionalInfoRequestReason,
      suspensionReason: profile.suspensionReason,
      submittedAt: profile.submittedAt ? profile.submittedAt.toISOString() : null,
      approvedAt: profile.approvedAt ? profile.approvedAt.toISOString() : null,
      createdAt: profile.createdAt.toISOString(),
      updatedAt: profile.updatedAt.toISOString(),
    };
  }

  private toDocumentDto(doc: {
    id: string;
    businessProfileId: string;
    documentType: BusinessDocumentType;
    originalFilename: string;
    mimeType: string;
    fileSizeBytes: number;
    sha256Checksum: string | null;
    reviewStatus: BusinessDocumentReviewStatus;
    rejectionReason: string | null;
    replacesDocumentId: string | null;
    version: number;
    uploadedAt: Date;
    reviewedAt: Date | null;
  }): BusinessDocumentResponseDto {
    return {
      id: doc.id,
      businessProfileId: doc.businessProfileId,
      documentType: doc.documentType,
      originalFilename: doc.originalFilename,
      mimeType: doc.mimeType,
      fileSizeBytes: doc.fileSizeBytes,
      sha256Checksum: doc.sha256Checksum,
      reviewStatus: doc.reviewStatus,
      rejectionReason: doc.rejectionReason,
      replacesDocumentId: doc.replacesDocumentId,
      version: doc.version,
      uploadedAt: doc.uploadedAt.toISOString(),
      reviewedAt: doc.reviewedAt ? doc.reviewedAt.toISOString() : null,
    };
  }
}
