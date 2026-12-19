import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import { AuthAuditEventType, ConsentStatus, ConsentType } from '../../generated/prisma/client';
import { normalizeIndianMobile } from './auth-crypto.util';
import { AuthSessionService } from './auth-session.service';
import type {
  CreateAddressDto,
  UpdateAddressDto,
  UpdateConsentDto,
  UpdateProfileDto,
} from './dto/auth.dto';

@Injectable()
export class CustomerAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: AuthSessionService,
  ) {}

  private requireCustomer(actor: AuthenticatedActor): { userId: string; customerId: string } {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'This endpoint is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }
    return { userId: actor.userId, customerId: actor.customerId };
  }

  async getMe(actor: AuthenticatedActor) {
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Guest verification cannot access account profiles',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      include: {
        customerProfile: {
          include: {
            businessProfile: {
              select: {
                id: true,
                businessName: true,
                verificationStatus: true,
                accountStatus: true,
              },
            },
          },
        },
        staffProfile: {
          select: { id: true, fullName: true, employeeRef: true, department: true, mfaEnabled: true },
        },
      },
    });

    if (!user) {
      throw new AppException(
        'Account not found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
      );
    }

    return {
      id: user.id,
      userType: user.userType,
      mobileNumber: user.mobileNumber,
      email: user.email,
      accountStatus: user.accountStatus,
      lastLoginAt: user.lastLoginAt,
      customerProfile: user.customerProfile
        ? {
            id: user.customerProfile.id,
            fullName: user.customerProfile.fullName,
            preferredLanguage: user.customerProfile.preferredLanguage,
            businessProfile: user.customerProfile.businessProfile,
          }
        : null,
      staffProfile:
        actor.kind === 'STAFF'
          ? {
              ...user.staffProfile,
              roles: actor.roles,
              permissions: actor.permissions,
            }
          : null,
    };
  }

  async updateMe(actor: AuthenticatedActor, dto: UpdateProfileDto, correlationId?: string) {
    const { userId, customerId } = this.requireCustomer(actor);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.email !== undefined) {
        await tx.user.update({
          where: { id: userId },
          data: { email: dto.email.trim().toLowerCase() },
        });
      }
      if (dto.fullName !== undefined || dto.preferredLanguage !== undefined) {
        await tx.customerProfile.update({
          where: { id: customerId },
          data: {
            ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
            ...(dto.preferredLanguage !== undefined
              ? { preferredLanguage: dto.preferredLanguage }
              : {}),
          },
        });
      }
      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.PROFILE_UPDATED,
          correlationId,
        },
      });
      return tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: { customerProfile: true },
      });
    });

    return {
      id: updated.id,
      mobileNumber: updated.mobileNumber,
      email: updated.email,
      fullName: updated.customerProfile?.fullName ?? null,
      preferredLanguage: updated.customerProfile?.preferredLanguage ?? null,
    };
  }

  async listAddresses(actor: AuthenticatedActor) {
    const { customerId } = this.requireCustomer(actor);
    return this.prisma.customerAddress.findMany({
      where: { customerId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async createAddress(actor: AuthenticatedActor, dto: CreateAddressDto, correlationId?: string) {
    const { userId, customerId } = this.requireCustomer(actor);
    const phone = normalizeIndianMobile(dto.recipientPhone);
    if (!phone) {
      throw new AppException(
        'Please provide a valid recipient mobile number',
        HttpStatus.BAD_REQUEST,
        AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const existingCount = await tx.customerAddress.count({ where: { customerId } });
      const shouldBeDefault = dto.isDefault === true || existingCount === 0;
      if (shouldBeDefault) {
        await tx.customerAddress.updateMany({
          where: { customerId, isDefault: true },
          data: { isDefault: false },
        });
      }
      const created = await tx.customerAddress.create({
        data: {
          customerId,
          addressName: dto.addressName.trim(),
          recipientName: dto.recipientName.trim(),
          recipientPhone: phone,
          addressLine1: dto.addressLine1.trim(),
          addressLine2: dto.addressLine2?.trim() || null,
          landmark: dto.landmark?.trim() || null,
          locality: dto.locality?.trim() || null,
          city: dto.city.trim(),
          district: dto.district?.trim() || null,
          state: dto.state.trim(),
          pinCode: dto.pinCode.trim(),
          deliveryInstructions: dto.deliveryInstructions?.trim() || null,
          isDefault: shouldBeDefault,
        },
      });
      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.ADDRESS_CREATED,
          targetRef: created.id,
          correlationId,
        },
      });
      return created;
    });
  }

  async updateAddress(
    actor: AuthenticatedActor,
    addressId: string,
    dto: UpdateAddressDto,
    correlationId?: string,
  ) {
    const { userId, customerId } = this.requireCustomer(actor);
    const existing = await this.prisma.customerAddress.findFirst({
      where: { id: addressId, customerId },
    });
    if (!existing) {
      throw new AppException(
        'Address not found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_ADDRESS_NOT_FOUND,
      );
    }

    let phone = existing.recipientPhone;
    if (dto.recipientPhone !== undefined) {
      const normalized = normalizeIndianMobile(dto.recipientPhone);
      if (!normalized) {
        throw new AppException(
          'Please provide a valid recipient mobile number',
          HttpStatus.BAD_REQUEST,
          AUTH_ERROR_CODES.AUTH_MOBILE_INVALID,
        );
      }
      phone = normalized;
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.customerAddress.update({
        where: { id: addressId },
        data: {
          ...(dto.addressName !== undefined ? { addressName: dto.addressName.trim() } : {}),
          ...(dto.recipientName !== undefined ? { recipientName: dto.recipientName.trim() } : {}),
          ...(dto.recipientPhone !== undefined ? { recipientPhone: phone } : {}),
          ...(dto.addressLine1 !== undefined ? { addressLine1: dto.addressLine1.trim() } : {}),
          ...(dto.addressLine2 !== undefined
            ? { addressLine2: dto.addressLine2.trim() || null }
            : {}),
          ...(dto.landmark !== undefined ? { landmark: dto.landmark.trim() || null } : {}),
          ...(dto.locality !== undefined ? { locality: dto.locality.trim() || null } : {}),
          ...(dto.city !== undefined ? { city: dto.city.trim() } : {}),
          ...(dto.district !== undefined ? { district: dto.district.trim() || null } : {}),
          ...(dto.state !== undefined ? { state: dto.state.trim() } : {}),
          ...(dto.pinCode !== undefined ? { pinCode: dto.pinCode.trim() } : {}),
          ...(dto.deliveryInstructions !== undefined
            ? { deliveryInstructions: dto.deliveryInstructions.trim() || null }
            : {}),
        },
      });
      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.ADDRESS_UPDATED,
          targetRef: addressId,
          correlationId,
        },
      });
      return updated;
    });
  }

  async setDefaultAddress(actor: AuthenticatedActor, addressId: string, correlationId?: string) {
    const { userId, customerId } = this.requireCustomer(actor);
    const existing = await this.prisma.customerAddress.findFirst({
      where: { id: addressId, customerId },
    });
    if (!existing) {
      throw new AppException(
        'Address not found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_ADDRESS_NOT_FOUND,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.customerAddress.updateMany({
        where: { customerId, isDefault: true },
        data: { isDefault: false },
      });
      const updated = await tx.customerAddress.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.ADDRESS_UPDATED,
          targetRef: addressId,
          correlationId,
          metadata: { isDefault: true },
        },
      });
      return updated;
    });
  }

  async deleteAddress(actor: AuthenticatedActor, addressId: string, correlationId?: string) {
    const { userId, customerId } = this.requireCustomer(actor);
    const existing = await this.prisma.customerAddress.findFirst({
      where: { id: addressId, customerId },
    });
    if (!existing) {
      throw new AppException(
        'Address not found',
        HttpStatus.NOT_FOUND,
        AUTH_ERROR_CODES.AUTH_ADDRESS_NOT_FOUND,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.customerAddress.delete({ where: { id: addressId } });
      if (existing.isDefault) {
        const next = await tx.customerAddress.findFirst({
          where: { customerId },
          orderBy: { updatedAt: 'desc' },
        });
        if (next) {
          await tx.customerAddress.update({ where: { id: next.id }, data: { isDefault: true } });
        }
      }
      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.ADDRESS_DELETED,
          targetRef: addressId,
          correlationId,
        },
      });
    });

    return { deleted: true, id: addressId };
  }

  async listSessions(actor: AuthenticatedActor, currentSessionId?: string) {
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Guest verification cannot access user sessions',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }
    const sessions = await this.sessionService.listActiveSessions(actor.userId);
    return sessions.map((s) => ({ ...s, isCurrent: s.id === currentSessionId }));
  }

  async revokeSession(actor: AuthenticatedActor, sessionId: string, correlationId?: string) {
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Guest verification cannot revoke user sessions',
        HttpStatus.FORBIDDEN,
        AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
      );
    }
    await this.sessionService.revokeSession({
      sessionId,
      userId: actor.userId,
      reason: 'USER_REVOKED_SESSION',
      eventType: AuthAuditEventType.SESSION_REVOKED,
      correlationId,
    });
    return { revoked: true, sessionId };
  }

  async getConsents(actor: AuthenticatedActor) {
    const { userId } = this.requireCustomer(actor);
    const records = await this.prisma.consentRecord.findMany({
      where: { userId },
      orderBy: { recordedAt: 'desc' },
    });

    const latestByType = new Map<ConsentType, (typeof records)[number]>();
    for (const r of records) {
      if (!latestByType.has(r.consentType)) {
        latestByType.set(r.consentType, r);
      }
    }

    return {
      current: Array.from(latestByType.values()),
      history: records.slice(0, 50),
    };
  }

  async updateConsent(actor: AuthenticatedActor, dto: UpdateConsentDto, correlationId?: string) {
    const { userId, customerId } = this.requireCustomer(actor);
    const record = await this.prisma.$transaction(async (tx) => {
      const created = await tx.consentRecord.create({
        data: {
          userId,
          consentType: dto.consentType,
          purpose: dto.consentType.replace(/_/g, ' ').toLowerCase(),
          status: dto.status,
          policyVersion: dto.policyVersion ?? '1.0',
          source: dto.source ?? 'CUSTOMER_ACCOUNT_API',
        },
      });

      if (dto.consentType === ConsentType.MARKETING_COMMUNICATIONS) {
        const granted = dto.status === ConsentStatus.GRANTED;
        await tx.notificationPreference.upsert({
          where: { customerId },
          update: {
            marketingConsentGranted: granted,
            lastConsentSource: dto.source ?? 'CUSTOMER_ACCOUNT_API',
            lastConsentUpdatedAt: new Date(),
            lastConsentUpdatedByUserId: userId,
          },
          create: {
            customerId,
            marketingConsentGranted: granted,
            lastConsentSource: dto.source ?? 'CUSTOMER_ACCOUNT_API',
            lastConsentUpdatedAt: new Date(),
            lastConsentUpdatedByUserId: userId,
          },
        });
      }

      await tx.authAuditEvent.create({
        data: {
          userId,
          eventType: AuthAuditEventType.CONSENT_UPDATED,
          targetRef: dto.consentType,
          correlationId,
          metadata: { status: dto.status, policyVersion: dto.policyVersion ?? '1.0' },
        },
      });

      return created;
    });

    return record;
  }
}
