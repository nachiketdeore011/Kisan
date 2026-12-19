import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { PrismaService } from '../../database/prisma.service';
import {
  DeliveryAssignmentStatus,
  DeliveryAssignmentType,
  DeliveryAttemptStatus,
  type DeliveryFailureReason,
  DeliverySlotReservationStatus,
  DeliveryVerificationMethod,
  DeliveryVerificationStatus,
  FulfilmentAuditEventType,
  FulfilmentExecutionType,
  FulfilmentLifecycleStatus,
  FulfilmentType,
  OrderChannel,
  OrderStatus,
  OrderStatusActorType,
  OrderType,
  PaymentStatus,
  Prisma,
  RoleCode,
  ServiceabilityStatus,
  StaffStatus,
  SupportAuditEventType,
  SupportChannel,
  SupportMessageSenderType,
  SupportMessageVisibility,
  SupportTicketPriority,
  SupportTicketStatus,
  WarehouseStatus,
} from '../../generated/prisma/client';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import {
  FULFILMENT_AGENTS_MANAGE_PERMISSION,
  FULFILMENT_ASSIGN_PERMISSION,
  FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
  FULFILMENT_MANAGE_PERMISSION,
  FULFILMENT_PRICING_MANAGE_PERMISSION,
  FULFILMENT_READ_PERMISSION,
  FULFILMENT_VERIFY_PERMISSION,
  FulfilmentAccessPolicy,
} from './fulfilment-access.policy';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';
import { FulfilmentLifecycleService } from './fulfilment-lifecycle.service';
import { FulfilmentNotificationService } from './fulfilment-notification.service';
import { FulfilmentPricingService } from './fulfilment-pricing.service';
import { FulfilmentRateLimitService } from './fulfilment-rate-limit.service';
import { FulfilmentVerificationService } from './fulfilment-verification.service';
import { DEFAULT_RESCHEDULE_POLICY, FulfilmentRepository } from './fulfilment.repository';
import type {
  AdminFulfilmentDetailDto,
  AdminFulfilmentListResponseDto,
  AssignDeliveryStaffDto,
  AvailableSlotItemDto,
  CalculateDeliveryChargeDto,
  CheckServiceabilityDto,
  CreateDeliveryAgentDto,
  CreateDeliveryPricingRuleDto,
  CreateDeliverySlotDto,
  CreateOrderFulfilmentDto,
  CreateServiceabilityRuleDto,
  CustomerFulfilmentResponseDto,
  CustomerRescheduleFulfilmentDto,
  DeliveryAssignmentItemDto,
  DeliveryChargeResponseDto,
  IssueFulfilmentVerificationDto,
  ListAdminFulfilmentsQueryDto,
  ListAvailableSlotsQueryDto,
  RecordDeliveryFailureDto,
  ServiceabilityResponseDto,
  UpdateAdminFulfilmentDto,
  UpdateDeliveryAgentDto,
  UpdateDeliveryAssignmentStatusDto,
  UpdateDeliveryPricingRuleDto,
  UpdateDeliverySlotDto,
  UpdateServiceabilityRuleDto,
  UpdateSundayPreorderConfigDto,
  VerifyFulfilmentDto,
} from './dto/fulfilment.dto';

const PAID_PAYMENT_STATUSES: ReadonlyArray<PaymentStatus> = [
  PaymentStatus.CAPTURED,
  PaymentStatus.PARTIALLY_REFUNDED,
];

@Injectable()
export class FulfilmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: FulfilmentRepository,
    private readonly accessPolicy: FulfilmentAccessPolicy,
    private readonly lifecycleService: FulfilmentLifecycleService,
    private readonly pricingService: FulfilmentPricingService,
    private readonly verificationService: FulfilmentVerificationService,
    private readonly notificationService: FulfilmentNotificationService,
    private readonly rateLimiter: FulfilmentRateLimitService,
    private readonly logger: StructuredLoggerService,
  ) {}

  // =========================================================================
  // Phase 2 & 3: Serviceability, Slots & Delivery Pricing
  // =========================================================================

  async checkServiceability(
    actor: AuthenticatedActor,
    dto: CheckServiceabilityDto,
  ): Promise<ServiceabilityResponseDto> {
    this.rateLimiter.consumeOrThrow(`serviceability:${this.actorKey(actor)}`, 60, 60_000);
    const now = new Date();
    const rule = await this.findActiveServiceabilityRule(dto.postalCode, now);

    if (!rule) {
      return {
        postalCode: dto.postalCode,
        fulfilmentType: dto.fulfilmentType,
        serviceable: false,
        serviceabilityStatus: ServiceabilityStatus.UNSERVICEABLE,
        deliveryZone: null,
        city: null,
        state: null,
        warehouseId: null,
        distanceKm: null,
        minOrderValuePaise: null,
        reason: 'Postal code is not configured for serviceability',
      };
    }

    const typeSupported = rule.supportedFulfilmentTypes.includes(dto.fulfilmentType);
    const isBlackout = dto.date ? rule.blackoutDates.includes(dto.date) : false;
    const isServiceable =
      rule.serviceabilityStatus === ServiceabilityStatus.SERVICEABLE &&
      typeSupported &&
      !isBlackout;

    return {
      postalCode: rule.postalCode,
      fulfilmentType: dto.fulfilmentType,
      serviceable: isServiceable,
      serviceabilityStatus: rule.serviceabilityStatus,
      deliveryZone: rule.deliveryZone,
      city: rule.city,
      state: rule.state,
      warehouseId: rule.warehouseId,
      distanceKm: rule.distanceKm !== null ? Number(rule.distanceKm) : null,
      minOrderValuePaise: rule.minOrderValuePaise ?? null,
      reason: isServiceable
        ? null
        : isBlackout
          ? `Delivery/pickup is blacked out on ${dto.date}`
          : !typeSupported
            ? `Fulfilment type ${dto.fulfilmentType} is not supported in ${rule.postalCode}`
            : `Postal code status is ${rule.serviceabilityStatus}`,
    };
  }

  async listAvailableSlots(
    actor: AuthenticatedActor,
    query: ListAvailableSlotsQueryDto,
  ): Promise<AvailableSlotItemDto[]> {
    this.rateLimiter.consumeOrThrow(`slots:${this.actorKey(actor)}`, 60, 60_000);
    const now = new Date();

    let zoneFilter: string | undefined;
    let warehouseFilter = query.warehouseId;

    if (query.postalCode) {
      const rule = await this.findActiveServiceabilityRule(query.postalCode, now);
      if (!rule || rule.serviceabilityStatus !== ServiceabilityStatus.SERVICEABLE) {
        return [];
      }
      if (query.date && rule.blackoutDates.includes(query.date)) {
        return [];
      }
      if (query.fulfilmentType && !rule.supportedFulfilmentTypes.includes(query.fulfilmentType)) {
        return [];
      }
      zoneFilter = rule.deliveryZone;
      warehouseFilter = warehouseFilter ?? rule.warehouseId;
    }

    const parsedDate = query.date
      ? this.lifecycleService.parseIsoDateAsUtcMidnight(query.date)
      : undefined;

    const slots = await this.prisma.deliverySlot.findMany({
      where: {
        isActive: true,
        isBlackout: false,
        ...(query.fulfilmentType ? { fulfilmentType: query.fulfilmentType } : {}),
        ...(zoneFilter ? { deliveryZone: zoneFilter } : {}),
        ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
        ...(parsedDate ? { slotDate: parsedDate } : {}),
        OR: [{ bookingCutoffAt: null }, { bookingCutoffAt: { gt: now } }],
      },
      orderBy: [{ slotDate: 'asc' }, { startTime: 'asc' }],
    });

    return slots
      .filter((s) => s.bookedCapacity < s.capacity)
      .map((s) => ({
        slotId: s.id,
        fulfilmentType: s.fulfilmentType,
        warehouseId: s.warehouseId,
        deliveryZone: s.deliveryZone,
        serviceAreaLabel: s.serviceAreaLabel,
        slotName: s.serviceAreaLabel,
        slotDate: s.slotDate.toISOString().slice(0, 10),
        startTime: s.startTime.toISOString(),
        endTime: s.endTime.toISOString(),
        capacity: s.capacity,
        bookedCapacity: s.bookedCapacity,
        reservedCapacity: s.bookedCapacity,
        remainingCapacity: s.capacity - s.bookedCapacity,
        availableCapacity: s.capacity - s.bookedCapacity,
        isSundayPreorderSlot: s.isSundayPreorderSlot,
      }));
  }

  async calculateDeliveryCharge(
    actor: AuthenticatedActor,
    dto: CalculateDeliveryChargeDto,
  ): Promise<DeliveryChargeResponseDto> {
    const order = await this.prisma.customerOrder.findUnique({
      where: { id: dto.orderId },
      include: {
        items: {
          include: {
            productVariant: {
              select: {
                packageQuantity: true,
                packageUnit: true,
                weightGrams: true,
              },
            },
          },
        },
      },
    });

    if (actor.kind === 'STAFF') {
      this.accessPolicy.assertStaffPermission(
        actor,
        FULFILMENT_READ_PERMISSION,
        'You do not have permission to calculate delivery charges for orders',
      );
      if (!order) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
          'The requested order could not be found',
        );
      }
    } else {
      this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, order);
    }

    const fullOrder = order!;
    const now = new Date();
    const fulfilmentType = dto.fulfilmentType ?? FulfilmentExecutionType.HOME_DELIVERY;
    const serviceRule = await this.findActiveServiceabilityRule(dto.postalCode, now);

    if (
      !serviceRule ||
      serviceRule.serviceabilityStatus !== ServiceabilityStatus.SERVICEABLE ||
      !serviceRule.supportedFulfilmentTypes.includes(fulfilmentType)
    ) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
        `Postal code ${dto.postalCode} is not serviceable for ${fulfilmentType}`,
      );
    }

    const pricingRule = await this.resolvePricingRuleForZone(
      serviceRule.deliveryZone,
      serviceRule.pricingRuleId,
      now,
    );

    const calc = this.pricingService.calculateCharge({
      fulfilmentType,
      items: fullOrder.items,
      distanceKm: serviceRule.distanceKm,
      pricingRule,
      postalCode: dto.postalCode,
      deliveryZone: serviceRule.deliveryZone,
    });

    return {
      orderId: fullOrder.id,
      fulfilmentType,
      postalCode: dto.postalCode,
      deliveryZone: serviceRule.deliveryZone,
      totalWeightGrams: calc.totalWeightGrams,
      distanceKm: calc.distanceKm,
      deliveryChargePaise: calc.deliveryChargePaise,
      currency: 'INR',
      pricingRuleId: calc.pricingRuleId,
      breakdown: calc.snapshot as Record<string, unknown>,
    };
  }

  // =========================================================================
  // Phase 4 & 8: Create / Schedule Fulfilment, Customer Read & Reschedule
  // =========================================================================

  async createOrScheduleOrderFulfilment(
    actor: AuthenticatedActor,
    orderId: string,
    dto: CreateOrderFulfilmentDto,
    correlationId?: string,
  ): Promise<CustomerFulfilmentResponseDto> {
    if (dto.overrideSundayCutoff && actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
        'Only MAIN_ADMIN may override Sunday preorder cutoff rules',
      );
    }

    if (actor.kind === 'STAFF') {
      this.accessPolicy.assertMainAdminWithPermission(
        actor,
        FULFILMENT_MANAGE_PERMISSION,
        'Only MAIN_ADMIN may schedule or override order fulfilment administratively',
      );
    }

    const now = new Date();

    const outcome = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockOrderRowForUpdate(orderId, tx);

      const order = await tx.customerOrder.findUnique({
        where: { id: orderId },
        include: {
          items: {
            include: {
              productVariant: {
                select: {
                  packageQuantity: true,
                  packageUnit: true,
                  weightGrams: true,
                },
              },
            },
          },
          addressSnapshot: true,
          businessProfile: { select: { id: true, allowedPostalCodes: true } },
          payments: { select: { id: true, status: true } },
          deliveryFulfilment: {
            include: { statusHistory: { orderBy: { recordedAt: 'asc' } } },
          },
        },
      });

      if (actor.kind !== 'STAFF') {
        this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, order);
      } else if (!order) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
          'The requested order could not be found',
        );
      }

      const validOrder = order!;

      // Idempotency: repeat identical scheduling returns existing fulfilment without double slot booking
      if (validOrder.deliveryFulfilment) {
        const existing = validOrder.deliveryFulfilment;
        if (
          existing.fulfilmentType === dto.fulfilmentType &&
          existing.selectedSlotId === dto.slotId
        ) {
          return {
            fulfilment: existing,
            orderNumber: validOrder.orderNumber,
            customerId: validOrder.customerId,
            created: false,
            isSundayPreorder: existing.isSundayPreorder,
          };
        }
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          'Fulfilment has already been created for this order; use reschedule to change slot',
        );
      }

      if (
        validOrder.orderStatus === OrderStatus.CANCELLED ||
        validOrder.orderStatus === OrderStatus.FAILED
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          `Order in status ${validOrder.orderStatus} cannot be scheduled for fulfilment`,
        );
      }

      const hasCapturedPayment = validOrder.payments.some((p) =>
        PAID_PAYMENT_STATUSES.includes(p.status),
      );
      if (!hasCapturedPayment) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          'Fulfilment cannot be scheduled until order payment is captured',
        );
      }

      const config = await this.repository.getOrCreateConfiguration(tx);

      // Lock & validate slot
      await this.repository.lockSlotRowForUpdate(dto.slotId, tx);
      const slot = await tx.deliverySlot.findUnique({
        where: { id: dto.slotId },
        include: { warehouse: true },
      });

      if (!slot || !slot.isActive || slot.isBlackout) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          'Selected delivery or pickup slot is unavailable',
        );
      }

      if (slot.fulfilmentType !== dto.fulfilmentType) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          `Selected slot is configured for ${slot.fulfilmentType}, not ${dto.fulfilmentType}`,
        );
      }

      if (slot.bookingCutoffAt && now >= slot.bookingCutoffAt) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          'Booking cutoff for the selected slot has passed',
        );
      }

      const slotDateIst = slot.slotDate.toISOString().slice(0, 10);

      // Resolve address / warehouse & validate serviceability
      let warehouseId = slot.warehouseId;
      let orderAddressId: string | null = validOrder.addressSnapshot?.id ?? null;
      let addressSnapshotJson: Prisma.InputJsonValue | undefined;
      let pickupLocationSnapshotJson: Prisma.InputJsonValue | undefined;
      let targetPostalCode: string;

      if (dto.fulfilmentType === FulfilmentExecutionType.HOME_DELIVERY) {
        if (dto.addressId && actor.kind === 'CUSTOMER') {
          const custAddr = await tx.customerAddress.findFirst({
            where: { id: dto.addressId, customerId: actor.customerId },
          });
          if (!custAddr) {
            throw new FulfilmentException(
              HttpStatus.NOT_FOUND,
              FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
              'Customer delivery address could not be found',
            );
          }
          targetPostalCode = custAddr.pinCode;
          addressSnapshotJson = {
            addressId: custAddr.id,
            recipientName: custAddr.recipientName,
            recipientPhone: custAddr.recipientPhone,
            addressLine1: custAddr.addressLine1,
            addressLine2: custAddr.addressLine2,
            landmark: custAddr.landmark,
            city: custAddr.city,
            state: custAddr.state,
            pinCode: custAddr.pinCode,
            country: custAddr.country,
          };
        } else if (validOrder.addressSnapshot) {
          targetPostalCode = validOrder.addressSnapshot.pinCode;
          addressSnapshotJson = {
            orderAddressId: validOrder.addressSnapshot.id,
            recipientName: validOrder.addressSnapshot.recipientName,
            mobileNumber: validOrder.addressSnapshot.mobileNumber,
            addressLine1: validOrder.addressSnapshot.addressLine1,
            addressLine2: validOrder.addressSnapshot.addressLine2,
            landmark: validOrder.addressSnapshot.landmark,
            city: validOrder.addressSnapshot.city,
            state: validOrder.addressSnapshot.state,
            pinCode: validOrder.addressSnapshot.pinCode,
            country: validOrder.addressSnapshot.country,
          };
        } else {
          throw new FulfilmentException(
            HttpStatus.BAD_REQUEST,
            FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
            'A valid delivery address is required for HOME_DELIVERY',
          );
        }
      } else {
        warehouseId = dto.pickupWarehouseId ?? slot.warehouseId;
        if (warehouseId !== slot.warehouseId) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
            'Pickup slot does not belong to the selected pickup warehouse',
          );
        }
        const pickupWarehouse = await tx.warehouse.findUnique({ where: { id: warehouseId } });
        if (!pickupWarehouse || pickupWarehouse.status !== WarehouseStatus.ACTIVE) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
            'Selected pickup warehouse is inactive or unavailable',
          );
        }
        targetPostalCode = pickupWarehouse.pinCode;
        orderAddressId = null;
        pickupLocationSnapshotJson = {
          warehouseId: pickupWarehouse.id,
          warehouseCode: pickupWarehouse.warehouseCode,
          name: pickupWarehouse.name,
          address: pickupWarehouse.address,
          city: pickupWarehouse.city,
          state: pickupWarehouse.state,
          pinCode: pickupWarehouse.pinCode,
          contactNumber: pickupWarehouse.contactNumber,
        };
      }

      const serviceRule = await this.findActiveServiceabilityRule(targetPostalCode, now, tx);
      if (
        validOrder.orderChannel === OrderChannel.B2B &&
        validOrder.businessProfile &&
        validOrder.businessProfile.allowedPostalCodes.length > 0 &&
        !validOrder.businessProfile.allowedPostalCodes.includes(targetPostalCode)
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
          `Postal code ${targetPostalCode} is outside configured business delivery restrictions`,
        );
      }
      if (
        !serviceRule ||
        serviceRule.serviceabilityStatus !== ServiceabilityStatus.SERVICEABLE ||
        !serviceRule.supportedFulfilmentTypes.includes(dto.fulfilmentType) ||
        serviceRule.blackoutDates.includes(slotDateIst)
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
          `Postal code ${targetPostalCode} is not serviceable for ${dto.fulfilmentType} on ${slotDateIst}`,
        );
      }

      if (serviceRule.deliveryZone !== slot.deliveryZone) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          `Selected slot belongs to zone ${slot.deliveryZone}, which does not match postal code zone ${serviceRule.deliveryZone}`,
        );
      }

      if (
        serviceRule.minOrderValuePaise !== null &&
        serviceRule.minOrderValuePaise !== undefined &&
        validOrder.productSubtotalPaise < serviceRule.minOrderValuePaise
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          `Order subtotal ${validOrder.productSubtotalPaise} paise is below the minimum required ${serviceRule.minOrderValuePaise} paise for postal code ${targetPostalCode}`,
        );
      }

      // Sunday preorder evaluation (Phase 8)
      const isSundayPreorder =
        validOrder.orderType === OrderType.SUNDAY_PREORDER || slot.isSundayPreorderSlot;
      let targetSundayDate: Date | null = validOrder.targetSundayDate;
      let cutoffOverrideReason: string | null = null;
      let cutoffOverriddenByUserId: string | null = null;

      if (isSundayPreorder) {
        if (
          !config.sundayPreorderEnabled ||
          config.preorderCutoffWeekday === null ||
          !config.preorderCutoffTime
        ) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
            'Sunday preorder cutoff configuration is missing or disabled',
          );
        }

        targetSundayDate = targetSundayDate ?? slot.slotDate;
        const cutoffEval = this.lifecycleService.computeSundayCutoffUtc({
          targetSundayDate,
          cutoffWeekday: config.preorderCutoffWeekday,
          cutoffTime: config.preorderCutoffTime,
          prepOffsetDays: config.preorderPrepOffsetDays,
          timezone: config.preorderTimezone,
        });

        if (now >= cutoffEval.cutoffAtUtc) {
          if (
            dto.overrideSundayCutoff &&
            actor.kind === 'STAFF' &&
            actor.roles.includes(RoleCode.MAIN_ADMIN)
          ) {
            if (!dto.overrideReason || dto.overrideReason.trim().length < 3) {
              throw new FulfilmentException(
                HttpStatus.BAD_REQUEST,
                FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
                'A non-empty overrideReason is required for MAIN_ADMIN Sunday cutoff override',
              );
            }
            cutoffOverrideReason = dto.overrideReason.trim();
            cutoffOverriddenByUserId = actor.userId;
          } else {
            throw new FulfilmentException(
              HttpStatus.CONFLICT,
              FULFILMENT_ERROR_CODES.FULFILMENT_CUTOFF_PASSED,
              `Sunday preorder cutoff (${cutoffEval.cutoffAtUtc.toISOString()}) has passed`,
            );
          }
        }
      }

      // Pricing calculation (Phase 3)
      const pricingRule =
        dto.fulfilmentType === FulfilmentExecutionType.HOME_DELIVERY
          ? await this.resolvePricingRuleForZone(
              serviceRule.deliveryZone,
              serviceRule.pricingRuleId,
              now,
              tx,
            )
          : null;

      const pricing = this.pricingService.calculateCharge({
        fulfilmentType: dto.fulfilmentType,
        items: validOrder.items,
        distanceKm: serviceRule.distanceKm,
        pricingRule,
        postalCode: targetPostalCode,
        deliveryZone: serviceRule.deliveryZone,
      });

      // Reserve inventory FEFO without double reserving
      await this.repository.atomicReserveInventoryForOrder(
        {
          orderId: validOrder.id,
          warehouseId,
          items: validOrder.items,
          now,
        },
        tx,
      );

      // Atomic slot capacity increment
      const slotReserved = await this.repository.atomicReserveSlotCapacity(slot.id, tx);
      if (!slotReserved) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
          'Selected slot capacity has been exhausted',
        );
      }

      const actorType =
        actor.kind === 'CUSTOMER'
          ? OrderStatusActorType.CUSTOMER
          : actor.kind === 'GUEST'
            ? OrderStatusActorType.GUEST
            : OrderStatusActorType.STAFF;
      const actorUserId = actor.kind === 'CUSTOMER' || actor.kind === 'STAFF' ? actor.userId : null;

      const createdFulfilment = await tx.fulfilment.create({
        data: {
          orderId: validOrder.id,
          fulfilmentType: dto.fulfilmentType,
          status: FulfilmentLifecycleStatus.SCHEDULED,
          warehouseId,
          orderAddressId,
          addressSnapshot: addressSnapshotJson ?? Prisma.JsonNull,
          pickupLocationSnapshot: pickupLocationSnapshotJson ?? Prisma.JsonNull,
          selectedSlotId: slot.id,
          slotSnapshot: {
            slotId: slot.id,
            fulfilmentType: slot.fulfilmentType,
            deliveryZone: slot.deliveryZone,
            serviceAreaLabel: slot.serviceAreaLabel,
            slotDate: slotDateIst,
            startTime: slot.startTime.toISOString(),
            endTime: slot.endTime.toISOString(),
            isSundayPreorderSlot: slot.isSundayPreorderSlot,
          },
          deliveryInstructions: dto.instructions?.trim() || null,
          scheduledDate: slot.slotDate,
          scheduledStartAt: slot.startTime,
          scheduledEndAt: slot.endTime,
          deliveryChargePaise: pricing.deliveryChargePaise,
          calculatedWeightGrams: pricing.totalWeightGrams,
          calculatedDistanceKm: new Prisma.Decimal(pricing.distanceKm.toFixed(2)),
          pricingRuleId: pricing.pricingRuleId,
          pricingSnapshot: pricing.snapshot,
          isSundayPreorder,
          targetSundayDate,
          preorderCutoffOverrideReason: cutoffOverrideReason,
          preorderCutoffOverriddenByUserId: cutoffOverriddenByUserId,
        },
        include: {
          statusHistory: { orderBy: { recordedAt: 'asc' } },
        },
      });

      await tx.deliverySlotReservation.create({
        data: {
          fulfilmentId: createdFulfilment.id,
          slotId: slot.id,
          status: DeliverySlotReservationStatus.ACTIVE,
          expiresAt: slot.endTime,
          reservedAt: now,
        },
      });

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: createdFulfilment.id,
          previousStatus: null,
          newStatus: FulfilmentLifecycleStatus.CREATED,
          actorType,
          actorUserId,
          reason: 'Fulfilment initialized',
        },
        tx,
      );

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: createdFulfilment.id,
          previousStatus: FulfilmentLifecycleStatus.CREATED,
          newStatus: FulfilmentLifecycleStatus.SCHEDULED,
          actorType,
          actorUserId,
          reason: cutoffOverrideReason
            ? `Scheduled with MAIN_ADMIN Sunday cutoff override: ${cutoffOverrideReason}`
            : 'Delivery/pickup slot reserved and scheduled',
        },
        tx,
      );

      // Sync existing Task 9 OrderFulfilment cleanly
      const legacyType =
        dto.fulfilmentType === FulfilmentExecutionType.STORE_PICKUP
          ? FulfilmentType.COMPANY_PICKUP
          : FulfilmentType.HOME_DELIVERY;

      await tx.orderFulfilment.upsert({
        where: { orderId: validOrder.id },
        create: {
          orderId: validOrder.id,
          fulfilmentType: legacyType,
          fulfilmentStatus: this.lifecycleService.mapToLegacyOrderFulfilmentStatus(
            FulfilmentLifecycleStatus.SCHEDULED,
          ),
          requestedFulfilmentDate: slot.slotDate,
          deliverySlotRef: slot.id,
          pickupWarehouseId: legacyType === FulfilmentType.COMPANY_PICKUP ? warehouseId : null,
          pickupLocationSnapshot: pickupLocationSnapshotJson ?? Prisma.JsonNull,
          notes: dto.instructions?.trim() || null,
        },
        update: {
          fulfilmentType: legacyType,
          fulfilmentStatus: this.lifecycleService.mapToLegacyOrderFulfilmentStatus(
            FulfilmentLifecycleStatus.SCHEDULED,
          ),
          requestedFulfilmentDate: slot.slotDate,
          deliverySlotRef: slot.id,
          pickupWarehouseId: legacyType === FulfilmentType.COMPANY_PICKUP ? warehouseId : null,
          pickupLocationSnapshot: pickupLocationSnapshotJson ?? Prisma.JsonNull,
          notes: dto.instructions?.trim() || null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: createdFulfilment.id,
          orderId: validOrder.id,
          eventType: FulfilmentAuditEventType.FULFILMENT_CREATED,
          actorType,
          actorUserId,
          correlationId,
          metadata: {
            fulfilmentType: dto.fulfilmentType,
            slotId: slot.id,
            deliveryChargePaise: pricing.deliveryChargePaise,
            isSundayPreorder,
          },
        },
        tx,
      );

      if (cutoffOverrideReason) {
        await this.repository.recordAuditEvent(
          {
            fulfilmentId: createdFulfilment.id,
            orderId: validOrder.id,
            eventType: FulfilmentAuditEventType.SUNDAY_CUTOFF_OVERRIDDEN,
            actorType,
            actorUserId,
            reason: cutoffOverrideReason,
            correlationId,
          },
          tx,
        );
      }

      const fullWithHistory = await tx.fulfilment.findUniqueOrThrow({
        where: { id: createdFulfilment.id },
        include: { statusHistory: { orderBy: { recordedAt: 'asc' } } },
      });

      return {
        fulfilment: fullWithHistory,
        orderNumber: validOrder.orderNumber,
        customerId: validOrder.customerId,
        created: true,
        isSundayPreorder,
      };
    });

    if (outcome.created) {
      await this.notificationService.notifyCustomerEvent({
        trigger: outcome.isSundayPreorder ? 'SUNDAY_PREORDER_CONFIRMED' : 'FULFILMENT_SCHEDULED',
        dedupKey: `fulfilment_scheduled_${outcome.fulfilment.id}`,
        fulfilmentId: outcome.fulfilment.id,
        orderId: outcome.fulfilment.orderId,
        orderNumber: outcome.orderNumber,
        customerId: outcome.customerId,
        correlationId,
      });
    }

    const config = await this.repository.getOrCreateConfiguration();
    return this.toCustomerFulfilmentDto(outcome.fulfilment, config);
  }

  async getCustomerOrderFulfilment(
    actor: AuthenticatedActor,
    orderId: string,
  ): Promise<CustomerFulfilmentResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(actor);

    const order = await this.prisma.customerOrder.findUnique({
      where: { id: orderId },
      include: {
        deliveryFulfilment: {
          include: {
            statusHistory: { orderBy: { recordedAt: 'asc' } },
          },
        },
      },
    });

    this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, order);
    if (!order!.deliveryFulfilment) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
        'Fulfilment for the requested order could not be found',
      );
    }

    const config = await this.repository.getOrCreateConfiguration();
    return this.toCustomerFulfilmentDto(order!.deliveryFulfilment, config);
  }

  async rescheduleCustomerFulfilment(
    actor: AuthenticatedActor,
    orderId: string,
    dto: CustomerRescheduleFulfilmentDto,
    correlationId?: string,
  ): Promise<CustomerFulfilmentResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(actor);

    const now = new Date();
    const res = await this.repository.runInTransaction(async (tx) => {
      const order = await tx.customerOrder.findUnique({
        where: { id: orderId },
        include: { deliveryFulfilment: true },
      });
      this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, order);

      if (!order!.deliveryFulfilment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment for the requested order could not be found',
        );
      }

      await this.repository.lockFulfilmentRowForUpdate(order!.deliveryFulfilment.id, tx);
      const fulfilment = await tx.fulfilment.findUniqueOrThrow({
        where: { id: order!.deliveryFulfilment.id },
      });

      const config = await this.repository.getOrCreateConfiguration(tx);
      if (!config.allowCustomerReschedule) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_RESCHEDULE_NOT_ALLOWED,
          'Customer rescheduling is disabled by policy',
        );
      }

      const policy =
        (config.reschedulePolicy as Record<string, unknown>) ?? DEFAULT_RESCHEDULE_POLICY;
      const maxReschedules = typeof policy.maxReschedules === 'number' ? policy.maxReschedules : 2;
      if (fulfilment.rescheduleCount >= maxReschedules) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_RESCHEDULE_NOT_ALLOWED,
          'Maximum reschedule limit reached for this fulfilment',
        );
      }

      if (fulfilment.attemptCount >= config.maxDeliveryAttempts) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_RESCHEDULE_NOT_ALLOWED,
          'Maximum delivery attempt limit reached; please contact support',
        );
      }

      this.lifecycleService.assertValidTransition({
        fulfilmentType: fulfilment.fulfilmentType,
        currentStatus: fulfilment.status,
        targetStatus: FulfilmentLifecycleStatus.RESCHEDULED,
      });

      if (fulfilment.selectedSlotId === dto.newSlotId) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          'New slot must differ from the currently reserved slot',
        );
      }

      // Lock & reserve new slot BEFORE releasing old slot so failures preserve old slot cleanly
      await this.repository.lockSlotRowForUpdate(dto.newSlotId, tx);
      const newSlot = await tx.deliverySlot.findUnique({ where: { id: dto.newSlotId } });
      if (
        !newSlot ||
        !newSlot.isActive ||
        newSlot.isBlackout ||
        newSlot.fulfilmentType !== fulfilment.fulfilmentType
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          'Requested reschedule slot is unavailable or incompatible',
        );
      }

      if (newSlot.bookingCutoffAt && now >= newSlot.bookingCutoffAt) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
          'Booking cutoff for the new slot has passed',
        );
      }

      const postalCode = this.extractPostalCodeFromFulfilment(fulfilment);
      const newSlotDateStr = newSlot.slotDate.toISOString().slice(0, 10);
      if (postalCode) {
        const rule = await this.findActiveServiceabilityRule(postalCode, now, tx);
        if (
          !rule ||
          rule.serviceabilityStatus !== ServiceabilityStatus.SERVICEABLE ||
          rule.deliveryZone !== newSlot.deliveryZone ||
          rule.blackoutDates.includes(newSlotDateStr)
        ) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
            `New slot is not serviceable for postal code ${postalCode} on ${newSlotDateStr}`,
          );
        }
      }

      const reservedNew = await this.repository.atomicReserveSlotCapacity(newSlot.id, tx);
      if (!reservedNew) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
          'Requested reschedule slot has no remaining capacity',
        );
      }

      // Release old slot reservation exactly once
      await this.repository.releaseActiveSlotReservationForFulfilment(
        { fulfilmentId: fulfilment.id, targetStatus: 'RELEASED', now },
        tx,
      );

      await tx.deliverySlotReservation.create({
        data: {
          fulfilmentId: fulfilment.id,
          slotId: newSlot.id,
          status: DeliverySlotReservationStatus.ACTIVE,
          expiresAt: newSlot.endTime,
          reservedAt: now,
        },
      });

      const actorType =
        actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST;
      const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;

      await tx.fulfilment.update({
        where: { id: fulfilment.id },
        data: {
          status: FulfilmentLifecycleStatus.RESCHEDULED,
          selectedSlotId: newSlot.id,
          scheduledDate: newSlot.slotDate,
          scheduledStartAt: newSlot.startTime,
          scheduledEndAt: newSlot.endTime,
          rescheduleCount: { increment: 1 },
          slotSnapshot: {
            slotId: newSlot.id,
            fulfilmentType: newSlot.fulfilmentType,
            deliveryZone: newSlot.deliveryZone,
            serviceAreaLabel: newSlot.serviceAreaLabel,
            slotDate: newSlotDateStr,
            startTime: newSlot.startTime.toISOString(),
            endTime: newSlot.endTime.toISOString(),
            isSundayPreorderSlot: newSlot.isSundayPreorderSlot,
          },
        },
        include: { statusHistory: { orderBy: { recordedAt: 'asc' } } },
      });

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: fulfilment.id,
          previousStatus: fulfilment.status,
          newStatus: FulfilmentLifecycleStatus.RESCHEDULED,
          actorType,
          actorUserId,
          reason: dto.reason.trim(),
          metadata: { previousSlotId: fulfilment.selectedSlotId, newSlotId: newSlot.id },
        },
        tx,
      );

      await tx.orderFulfilment.updateMany({
        where: { orderId: order!.id },
        data: {
          fulfilmentStatus: this.lifecycleService.mapToLegacyOrderFulfilmentStatus(
            FulfilmentLifecycleStatus.RESCHEDULED,
          ),
          requestedFulfilmentDate: newSlot.slotDate,
          deliverySlotRef: newSlot.id,
        },
      });

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: fulfilment.id,
          orderId: order!.id,
          eventType: FulfilmentAuditEventType.FULFILMENT_RESCHEDULED,
          actorType,
          actorUserId,
          reason: dto.reason.trim(),
          correlationId,
          metadata: { previousSlotId: fulfilment.selectedSlotId, newSlotId: newSlot.id },
        },
        tx,
      );

      const latest = await tx.fulfilment.findUniqueOrThrow({
        where: { id: fulfilment.id },
        include: { statusHistory: { orderBy: { recordedAt: 'asc' } } },
      });

      return {
        fulfilment: latest,
        config,
        orderNumber: order!.orderNumber,
        customerId: order!.customerId,
      };
    });

    await this.notificationService.notifyCustomerEvent({
      trigger: 'FULFILMENT_RESCHEDULED',
      dedupKey: `fulfilment_rescheduled_${res.fulfilment.id}_${res.fulfilment.rescheduleCount}`,
      fulfilmentId: res.fulfilment.id,
      orderId: res.fulfilment.orderId,
      orderNumber: res.orderNumber,
      customerId: res.customerId,
      correlationId,
    });

    return this.toCustomerFulfilmentDto(res.fulfilment, res.config);
  }

  // =========================================================================
  // Phase 5: Delivery Agent Endpoints
  // =========================================================================

  async getMyDeliveryAssignments(actor: AuthenticatedActor): Promise<DeliveryAssignmentItemDto[]> {
    this.accessPolicy.assertDeliveryStaffActor(actor);

    const agent = await this.prisma.deliveryAgent.findUnique({
      where: { staffUserId: actor.userId },
    });
    if (!agent || !agent.isActive) {
      return [];
    }

    const assignments = await this.prisma.deliveryAssignment.findMany({
      where: {
        agentId: agent.id,
        status: {
          in: [
            DeliveryAssignmentStatus.ASSIGNED,
            DeliveryAssignmentStatus.ACCEPTED,
            DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
          ],
        },
      },
      include: {
        fulfilment: {
          include: {
            order: { select: { id: true, orderNumber: true } },
          },
        },
      },
      orderBy: { assignedAt: 'asc' },
    });

    return assignments.map((a) => ({
      assignmentId: a.id,
      fulfilmentId: a.fulfilmentId,
      orderId: a.fulfilment.order.id,
      orderNumber: a.fulfilment.order.orderNumber,
      assignmentStatus: a.status,
      fulfilmentStatus: a.fulfilment.status,
      scheduledStartAt: a.fulfilment.scheduledStartAt?.toISOString() ?? null,
      scheduledEndAt: a.fulfilment.scheduledEndAt?.toISOString() ?? null,
      deliveryInstructions: a.fulfilment.deliveryInstructions,
      addressSnapshot: a.fulfilment.addressSnapshot,
    }));
  }

  async updateMyDeliveryAssignmentStatus(
    actor: AuthenticatedActor,
    assignmentId: string,
    dto: UpdateDeliveryAssignmentStatusDto,
    correlationId?: string,
  ): Promise<DeliveryAssignmentItemDto> {
    this.accessPolicy.assertDeliveryStaffActor(actor);
    this.lifecycleService.assertDeliveryAgentStatusAllowed(dto.status);

    const now = new Date();
    const res = await this.repository.runInTransaction(async (tx) => {
      const assignment = await tx.deliveryAssignment.findUnique({
        where: { id: assignmentId },
        include: {
          agent: true,
          fulfilment: {
            include: {
              order: true,
            },
          },
        },
      });

      if (!assignment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Delivery assignment could not be found',
        );
      }

      if (
        assignment.agent.staffUserId !== actor.userId ||
        assignment.assignedStaffUserId !== actor.userId
      ) {
        throw new FulfilmentException(
          HttpStatus.FORBIDDEN,
          FULFILMENT_ERROR_CODES.FULFILMENT_AGENT_ASSIGNMENT_REQUIRED,
          'Delivery agents can update only their own assigned fulfilments',
        );
      }

      if (
        assignment.status === DeliveryAssignmentStatus.CANCELLED ||
        assignment.status === DeliveryAssignmentStatus.REASSIGNED ||
        assignment.status === DeliveryAssignmentStatus.COMPLETED
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
          `Assignment in status ${assignment.status} is no longer active`,
        );
      }

      await this.repository.lockFulfilmentRowForUpdate(assignment.fulfilmentId, tx);
      const fulfilment = await tx.fulfilment.findUniqueOrThrow({
        where: { id: assignment.fulfilmentId },
      });

      this.lifecycleService.assertValidTransition({
        fulfilmentType: fulfilment.fulfilmentType,
        currentStatus: fulfilment.status,
        targetStatus: dto.status,
      });

      await this.repository.commitOrderInventoryOnce(
        { orderId: fulfilment.orderId, staffUserId: actor.userId, now },
        tx,
      );

      const updatedFulfilment = await tx.fulfilment.update({
        where: { id: fulfilment.id },
        data: {
          status: dto.status,
          ...(dto.status === FulfilmentLifecycleStatus.DISPATCHED && !fulfilment.dispatchedAt
            ? { dispatchedAt: now }
            : {}),
          ...(dto.status === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY &&
          !fulfilment.outForDeliveryAt
            ? { outForDeliveryAt: now }
            : {}),
        },
        include: {
          order: { select: { id: true, orderNumber: true, customerId: true, orderStatus: true } },
        },
      });

      const updatedAssignment = await tx.deliveryAssignment.update({
        where: { id: assignment.id },
        data: {
          status:
            dto.status === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY
              ? DeliveryAssignmentStatus.OUT_FOR_DELIVERY
              : DeliveryAssignmentStatus.ACCEPTED,
          ...(assignment.acceptedAt ? {} : { acceptedAt: now }),
        },
      });

      await this.syncOrderStatusTx(
        {
          orderId: fulfilment.orderId,
          currentOrderStatus: updatedFulfilment.order.orderStatus,
          newFulfilmentStatus: dto.status,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.note?.trim() || `Delivery agent transitioned status to ${dto.status}`,
        },
        tx,
      );

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: fulfilment.id,
          previousStatus: fulfilment.status,
          newStatus: dto.status,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.note?.trim() || `Agent updated status to ${dto.status}`,
        },
        tx,
      );

      let issuedOtp: { verificationId: string; plaintextOtp: string } | null = null;
      if (dto.status === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY) {
        const issued = await this.issueVerificationTx(
          {
            fulfilmentId: fulfilment.id,
            method: DeliveryVerificationMethod.OTP,
            now,
          },
          tx,
        );
        if (issued.plaintextOtp) {
          issuedOtp = {
            verificationId: issued.verificationId,
            plaintextOtp: issued.plaintextOtp,
          };
        }
      }

      return {
        assignment: updatedAssignment,
        fulfilment: updatedFulfilment,
        issuedOtp,
      };
    });

    if (dto.status === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY) {
      if (res.issuedOtp) {
        this.notificationService.emitEphemeralOtpDispatch({
          fulfilmentId: res.fulfilment.id,
          orderId: res.fulfilment.orderId,
          verificationId: res.issuedOtp.verificationId,
          plaintextOtp: res.issuedOtp.plaintextOtp,
        });
      }

      await this.notificationService.notifyCustomerEvent({
        trigger: 'OUT_FOR_DELIVERY',
        dedupKey: `fulfilment_ofd_${res.fulfilment.id}`,
        fulfilmentId: res.fulfilment.id,
        orderId: res.fulfilment.orderId,
        orderNumber: res.fulfilment.order.orderNumber,
        customerId: res.fulfilment.order.customerId,
        correlationId,
      });

      if (res.issuedOtp) {
        await this.notificationService.notifyCustomerEvent({
          trigger: 'VERIFICATION_INSTRUCTIONS',
          dedupKey: `fulfilment_otp_${res.issuedOtp.verificationId}`,
          fulfilmentId: res.fulfilment.id,
          orderId: res.fulfilment.orderId,
          orderNumber: res.fulfilment.order.orderNumber,
          customerId: res.fulfilment.order.customerId,
          containsSensitiveVerification: true,
          correlationId,
        });
      }
    }

    return {
      assignmentId: res.assignment.id,
      fulfilmentId: res.fulfilment.id,
      orderId: res.fulfilment.order.id,
      orderNumber: res.fulfilment.order.orderNumber,
      assignmentStatus: res.assignment.status,
      fulfilmentStatus: res.fulfilment.status,
      scheduledStartAt: res.fulfilment.scheduledStartAt?.toISOString() ?? null,
      scheduledEndAt: res.fulfilment.scheduledEndAt?.toISOString() ?? null,
      deliveryInstructions: res.fulfilment.deliveryInstructions,
      addressSnapshot: res.fulfilment.addressSnapshot,
    };
  }

  // =========================================================================
  // Phase 4-7: Administrative Fulfilment Management & Verification
  // =========================================================================

  async listAdminFulfilments(
    actor: AuthenticatedActor,
    query: ListAdminFulfilmentsQueryDto,
  ): Promise<AdminFulfilmentListResponseDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_READ_PERMISSION,
      'You do not have permission to list fulfilments',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const parsedDate = query.date
      ? this.lifecycleService.parseIsoDateAsUtcMidnight(query.date)
      : undefined;

    const where: Prisma.FulfilmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.fulfilmentType ? { fulfilmentType: query.fulfilmentType } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(parsedDate ? { scheduledDate: parsedDate } : {}),
      ...(query.isSundayPreorder !== undefined
        ? { isSundayPreorder: query.isSundayPreorder === 'true' }
        : {}),
      ...(query.deliveryZone
        ? {
            selectedSlot: {
              deliveryZone: query.deliveryZone,
            },
          }
        : {}),
      ...(query.assignedStaffUserId
        ? {
            assignments: {
              some: {
                assignedStaffUserId: query.assignedStaffUserId,
                status: {
                  in: [
                    DeliveryAssignmentStatus.ASSIGNED,
                    DeliveryAssignmentStatus.ACCEPTED,
                    DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
                  ],
                },
              },
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.fulfilment.findMany({
        where,
        include: {
          order: { select: { orderNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.fulfilment.count({ where }),
    ]);

    return {
      items: items.map((f) => ({
        fulfilmentId: f.id,
        orderId: f.orderId,
        orderNumber: f.order.orderNumber,
        fulfilmentType: f.fulfilmentType,
        status: f.status,
        warehouseId: f.warehouseId,
        scheduledDate: f.scheduledDate?.toISOString().slice(0, 10) ?? null,
        deliveryChargePaise: f.deliveryChargePaise,
        isSundayPreorder: f.isSundayPreorder,
        attemptCount: f.attemptCount,
        rescheduleCount: f.rescheduleCount,
        createdAt: f.createdAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getAdminFulfilmentById(
    actor: AuthenticatedActor,
    fulfilmentId: string,
  ): Promise<AdminFulfilmentDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_READ_PERMISSION,
      'You do not have permission to view fulfilment details',
    );

    const f = await this.prisma.fulfilment.findUnique({
      where: { id: fulfilmentId },
      include: {
        order: { select: { orderNumber: true } },
        assignments: { orderBy: { assignedAt: 'desc' } },
        attempts: { orderBy: { attemptNumber: 'asc' } },
        statusHistory: { orderBy: { recordedAt: 'asc' } },
      },
    });

    if (!f) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
        'Fulfilment could not be found',
      );
    }

    return this.toAdminFulfilmentDetailDto(f);
  }

  async updateAdminFulfilment(
    actor: AuthenticatedActor,
    fulfilmentId: string,
    dto: UpdateAdminFulfilmentDto,
    correlationId?: string,
  ): Promise<AdminFulfilmentDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_MANAGE_PERMISSION,
      'You do not have permission to update fulfilments',
    );

    if (
      dto.deliveryChargeAdjustmentPaise !== undefined &&
      !actor.roles.includes(RoleCode.MAIN_ADMIN)
    ) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
        'Only MAIN_ADMIN may adjust confirmed delivery charges',
      );
    }

    const now = new Date();
    const res = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockFulfilmentRowForUpdate(fulfilmentId, tx);

      const current = await tx.fulfilment.findUnique({
        where: { id: fulfilmentId },
        include: { order: true },
      });
      if (!current) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment could not be found',
        );
      }

      if (dto.status && dto.status !== current.status) {
        this.lifecycleService.assertValidTransition({
          fulfilmentType: current.fulfilmentType,
          currentStatus: current.status,
          targetStatus: dto.status,
          verified: false,
        });
      }

      // Handle optional warehouse change prior to packing
      let nextWarehouseId = current.warehouseId;
      if (dto.warehouseId && dto.warehouseId !== current.warehouseId) {
        const wh = await tx.warehouse.findUnique({ where: { id: dto.warehouseId } });
        if (!wh || wh.status !== WarehouseStatus.ACTIVE) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_NOT_SERVICEABLE,
            'Target warehouse is inactive or unavailable',
          );
        }
        nextWarehouseId = wh.id;
      }

      // Commit reserved FEFO stock once when reaching PACKED or READY_FOR_PICKUP or DISPATCHED or OUT_FOR_DELIVERY
      const stockCommitStatuses = new Set<FulfilmentLifecycleStatus>([
        FulfilmentLifecycleStatus.PACKED,
        FulfilmentLifecycleStatus.READY_FOR_PICKUP,
        FulfilmentLifecycleStatus.DISPATCHED,
        FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
      ]);

      if (dto.status && stockCommitStatuses.has(dto.status)) {
        await this.repository.commitOrderInventoryOnce(
          { orderId: current.orderId, staffUserId: actor.userId, now },
          tx,
        );
      }

      // Optional slot swap by staff
      let nextSlotUpdate: Prisma.FulfilmentUpdateInput = {};
      if (dto.newSlotId && dto.newSlotId !== current.selectedSlotId) {
        await this.repository.lockSlotRowForUpdate(dto.newSlotId, tx);
        const newSlot = await tx.deliverySlot.findUnique({ where: { id: dto.newSlotId } });
        if (
          !newSlot ||
          !newSlot.isActive ||
          newSlot.isBlackout ||
          newSlot.fulfilmentType !== current.fulfilmentType
        ) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
            'Target slot is unavailable or incompatible',
          );
        }
        const ok = await this.repository.atomicReserveSlotCapacity(newSlot.id, tx);
        if (!ok) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
            'Target slot has no remaining capacity',
          );
        }
        await this.repository.releaseActiveSlotReservationForFulfilment(
          { fulfilmentId: current.id, targetStatus: 'RELEASED', now },
          tx,
        );
        await tx.deliverySlotReservation.create({
          data: {
            fulfilmentId: current.id,
            slotId: newSlot.id,
            status: DeliverySlotReservationStatus.ACTIVE,
            expiresAt: newSlot.endTime,
            reservedAt: now,
          },
        });
        nextSlotUpdate = {
          selectedSlot: { connect: { id: newSlot.id } },
          scheduledDate: newSlot.slotDate,
          scheduledStartAt: newSlot.startTime,
          scheduledEndAt: newSlot.endTime,
          rescheduleCount: { increment: 1 },
          slotSnapshot: {
            slotId: newSlot.id,
            fulfilmentType: newSlot.fulfilmentType,
            deliveryZone: newSlot.deliveryZone,
            serviceAreaLabel: newSlot.serviceAreaLabel,
            slotDate: newSlot.slotDate.toISOString().slice(0, 10),
            startTime: newSlot.startTime.toISOString(),
            endTime: newSlot.endTime.toISOString(),
          },
        };
      }

      if (dto.status === FulfilmentLifecycleStatus.CANCELLED) {
        await this.repository.releaseActiveSlotReservationForFulfilment(
          { fulfilmentId: current.id, targetStatus: 'CANCELLED', now },
          tx,
        );
        await this.repository.closeActiveAssignmentForFulfilment(
          { fulfilmentId: current.id, targetStatus: DeliveryAssignmentStatus.CANCELLED, now },
          tx,
        );
      }

      const nextStatus = dto.status ?? current.status;
      let nextDeliveryChargePaise = current.deliveryChargePaise;
      if (dto.deliveryChargeAdjustmentPaise !== undefined) {
        const adjusted = current.deliveryChargePaise + dto.deliveryChargeAdjustmentPaise;
        if (adjusted < 0) {
          throw new FulfilmentException(
            HttpStatus.BAD_REQUEST,
            FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
            'Adjusted delivery charge cannot be negative',
          );
        }
        nextDeliveryChargePaise = adjusted;
      }

      const updated = await tx.fulfilment.update({
        where: { id: current.id },
        data: {
          status: nextStatus,
          ...(nextWarehouseId !== current.warehouseId
            ? { warehouse: { connect: { id: nextWarehouseId } } }
            : {}),
          ...(dto.instructions !== undefined
            ? { deliveryInstructions: dto.instructions.trim() || null }
            : {}),
          ...(dto.deliveryChargeAdjustmentPaise !== undefined
            ? { deliveryChargePaise: nextDeliveryChargePaise }
            : {}),
          ...nextSlotUpdate,
          ...(nextStatus === FulfilmentLifecycleStatus.PACKED && !current.packedAt
            ? { packedAt: now }
            : {}),
          ...(nextStatus === FulfilmentLifecycleStatus.READY_FOR_PICKUP && !current.readyForPickupAt
            ? { readyForPickupAt: now }
            : {}),
          ...(nextStatus === FulfilmentLifecycleStatus.DISPATCHED && !current.dispatchedAt
            ? { dispatchedAt: now }
            : {}),
          ...(nextStatus === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY && !current.outForDeliveryAt
            ? { outForDeliveryAt: now }
            : {}),
          ...(nextStatus === FulfilmentLifecycleStatus.CANCELLED && !current.cancelledAt
            ? { cancelledAt: now }
            : {}),
        },
        include: {
          order: { select: { orderNumber: true, customerId: true, orderStatus: true } },
          assignments: { orderBy: { assignedAt: 'desc' } },
          attempts: { orderBy: { attemptNumber: 'asc' } },
          statusHistory: { orderBy: { recordedAt: 'asc' } },
        },
      });

      if (nextStatus !== current.status) {
        await this.repository.recordStatusHistory(
          {
            fulfilmentId: current.id,
            previousStatus: current.status,
            newStatus: nextStatus,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason: dto.reason.trim(),
          },
          tx,
        );

        await this.syncOrderStatusTx(
          {
            orderId: current.orderId,
            currentOrderStatus: updated.order.orderStatus,
            newFulfilmentStatus: nextStatus,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason: dto.reason.trim(),
          },
          tx,
        );
      }

      if (
        nextStatus === FulfilmentLifecycleStatus.PROCESSING ||
        nextStatus === FulfilmentLifecycleStatus.PACKED ||
        nextStatus === FulfilmentLifecycleStatus.READY_FOR_PICKUP
      ) {
        await this.repository.recordAuditEvent(
          {
            fulfilmentId: current.id,
            orderId: current.orderId,
            eventType: FulfilmentAuditEventType.WAREHOUSE_PREP_UPDATED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason: dto.reason.trim(),
            correlationId,
            metadata: { previousStatus: current.status, newStatus: nextStatus },
          },
          tx,
        );
      }

      if (dto.deliveryChargeAdjustmentPaise !== undefined) {
        await this.repository.recordAuditEvent(
          {
            fulfilmentId: current.id,
            orderId: current.orderId,
            eventType: FulfilmentAuditEventType.PRICING_ADJUSTED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason: dto.reason.trim(),
            correlationId,
            metadata: {
              previousChargePaise: current.deliveryChargePaise,
              adjustmentPaise: dto.deliveryChargeAdjustmentPaise,
              newChargePaise: nextDeliveryChargePaise,
            },
          },
          tx,
        );
      }

      let issuedSecret: {
        method: DeliveryVerificationMethod;
        verificationId: string;
        plaintextOtp?: string;
      } | null = null;

      if (
        nextStatus === FulfilmentLifecycleStatus.OUT_FOR_DELIVERY &&
        current.status !== FulfilmentLifecycleStatus.OUT_FOR_DELIVERY
      ) {
        const otp = await this.issueVerificationTx(
          { fulfilmentId: current.id, method: DeliveryVerificationMethod.OTP, now },
          tx,
        );
        issuedSecret = {
          method: DeliveryVerificationMethod.OTP,
          verificationId: otp.verificationId,
          plaintextOtp: otp.plaintextOtp,
        };
      } else if (
        nextStatus === FulfilmentLifecycleStatus.READY_FOR_PICKUP &&
        current.status !== FulfilmentLifecycleStatus.READY_FOR_PICKUP
      ) {
        const qr = await this.issueVerificationTx(
          { fulfilmentId: current.id, method: DeliveryVerificationMethod.QR, now },
          tx,
        );
        issuedSecret = {
          method: DeliveryVerificationMethod.QR,
          verificationId: qr.verificationId,
        };
      }

      const detail = await tx.fulfilment.findUniqueOrThrow({
        where: { id: current.id },
        include: {
          order: { select: { orderNumber: true, customerId: true } },
          assignments: { orderBy: { assignedAt: 'desc' } },
          attempts: { orderBy: { attemptNumber: 'asc' } },
          statusHistory: { orderBy: { recordedAt: 'asc' } },
        },
      });

      return {
        detail,
        previousStatus: current.status,
        nextStatus,
        customerId: updated.order.customerId,
        orderNumber: updated.order.orderNumber,
        issuedSecret,
      };
    });

    if (res.issuedSecret?.plaintextOtp) {
      this.notificationService.emitEphemeralOtpDispatch({
        fulfilmentId: res.detail.id,
        orderId: res.detail.orderId,
        verificationId: res.issuedSecret.verificationId,
        plaintextOtp: res.issuedSecret.plaintextOtp,
      });
    }

    if (res.nextStatus !== res.previousStatus) {
      const triggerMap: Partial<
        Record<
          FulfilmentLifecycleStatus,
          | 'WAREHOUSE_PREP_STARTED'
          | 'ORDER_PACKED'
          | 'PICKUP_READY'
          | 'OUT_FOR_DELIVERY'
          | 'FULFILMENT_RESCHEDULED'
        >
      > = {
        PROCESSING: 'WAREHOUSE_PREP_STARTED',
        PACKED: 'ORDER_PACKED',
        READY_FOR_PICKUP: 'PICKUP_READY',
        OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
        RESCHEDULED: 'FULFILMENT_RESCHEDULED',
      };
      const trigger = triggerMap[res.nextStatus];
      if (trigger) {
        await this.notificationService.notifyCustomerEvent({
          trigger,
          dedupKey: `fulfilment_status_${res.detail.id}_${res.nextStatus}_${res.detail.statusHistory.length}`,
          fulfilmentId: res.detail.id,
          orderId: res.detail.orderId,
          orderNumber: res.orderNumber,
          customerId: res.customerId,
          correlationId,
        });
      }
    }

    return this.toAdminFulfilmentDetailDto(res.detail);
  }

  async assignDeliveryStaff(
    actor: AuthenticatedActor,
    fulfilmentId: string,
    dto: AssignDeliveryStaffDto,
    correlationId?: string,
  ): Promise<{
    assigned: boolean;
    fulfilmentId: string;
    assignmentId: string | null;
    agentId: string | null;
    status: FulfilmentLifecycleStatus;
    reason?: string;
  }> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_ASSIGN_PERMISSION,
      'You do not have permission to assign delivery agents',
    );

    const assignmentType = dto.assignmentType ?? DeliveryAssignmentType.MANUAL;
    const now = new Date();

    const outcome = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockFulfilmentRowForUpdate(fulfilmentId, tx);

      const fulfilment = await tx.fulfilment.findUnique({
        where: { id: fulfilmentId },
        include: {
          order: { select: { id: true, orderNumber: true, customerId: true } },
          selectedSlot: true,
        },
      });
      if (!fulfilment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment could not be found',
        );
      }

      if (
        fulfilment.status === FulfilmentLifecycleStatus.DELIVERED ||
        fulfilment.status === FulfilmentLifecycleStatus.PICKED_UP
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
          'Cannot assign delivery agent to a completed fulfilment',
        );
      }

      if (fulfilment.status === FulfilmentLifecycleStatus.CANCELLED) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
          'Cannot assign delivery agent to a cancelled fulfilment',
        );
      }

      const zone =
        fulfilment.selectedSlot?.deliveryZone ??
        ((fulfilment.slotSnapshot as Record<string, unknown> | null)?.deliveryZone as
          string | undefined) ??
        '';

      let chosenAgent: Awaited<ReturnType<typeof tx.deliveryAgent.findUnique>> | null = null;

      if (assignmentType === DeliveryAssignmentType.MANUAL) {
        if (!dto.agentId && !dto.assigneeId) {
          throw new FulfilmentException(
            HttpStatus.BAD_REQUEST,
            FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
            'assigneeId or agentId is required for manual assignment',
          );
        }

        chosenAgent = await tx.deliveryAgent.findFirst({
          where: dto.agentId ? { id: dto.agentId } : { staffUserId: dto.assigneeId },
          include: { staffUser: { include: { staffProfile: true } } },
        });

        if (!chosenAgent || !chosenAgent.isActive || !chosenAgent.isAvailable) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
            'Target delivery agent is inactive or unavailable',
          );
        }

        if (
          chosenAgent.staffUserId &&
          (await tx.staffProfile.findUnique({ where: { userId: chosenAgent.staffUserId } }))
            ?.staffStatus !== StaffStatus.ACTIVE
        ) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
            'Assigned staff account is not ACTIVE',
          );
        }

        if (
          zone &&
          chosenAgent.supportedZones.length > 0 &&
          !chosenAgent.supportedZones.includes(zone)
        ) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
            `Delivery agent does not service zone ${zone}`,
          );
        }

        if (!chosenAgent.supportedFulfilmentTypes.includes(fulfilment.fulfilmentType)) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
            `Delivery agent does not support ${fulfilment.fulfilmentType}`,
          );
        }

        await this.repository.lockAgentRowForUpdate(chosenAgent.id, tx);
        const incremented = await this.repository.atomicIncrementAgentLoad(chosenAgent.id, tx);
        if (!incremented) {
          throw new FulfilmentException(
            HttpStatus.CONFLICT,
            FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
            'Target delivery agent has reached maximum active assignments',
          );
        }
      } else {
        const candidates = await this.repository.findEligibleAgentsForAutomaticAssignment({
          deliveryZone: zone,
          fulfilmentType: fulfilment.fulfilmentType,
          warehouseId: fulfilment.warehouseId,
          tx,
        });

        for (const cand of candidates) {
          await this.repository.lockAgentRowForUpdate(cand.id, tx);
          const ok = await this.repository.atomicIncrementAgentLoad(cand.id, tx);
          if (ok) {
            chosenAgent = cand;
            break;
          }
        }

        if (!chosenAgent) {
          return {
            assigned: false,
            fulfilment,
            assignment: null,
            isReassignment: false,
          };
        }
      }

      // Close previous active assignment if reassigning
      const prevActive = await tx.deliveryAssignment.findFirst({
        where: {
          fulfilmentId: fulfilment.id,
          status: {
            in: [
              DeliveryAssignmentStatus.ASSIGNED,
              DeliveryAssignmentStatus.ACCEPTED,
              DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
            ],
          },
        },
      });
      if (prevActive) {
        await this.repository.closeActiveAssignmentForFulfilment(
          {
            fulfilmentId: fulfilment.id,
            targetStatus: DeliveryAssignmentStatus.REASSIGNED,
            now,
          },
          tx,
        );
      }

      const createdAssignment = await tx.deliveryAssignment.create({
        data: {
          fulfilmentId: fulfilment.id,
          agentId: chosenAgent.id,
          assignedStaffUserId: chosenAgent.staffUserId,
          assignmentType,
          status: DeliveryAssignmentStatus.ASSIGNED,
          assignedByUserId: actor.userId,
          assignmentReason: dto.reason.trim(),
          reassignedFromId: prevActive?.id ?? null,
          assignedAt: now,
        },
      });

      let nextStatus = fulfilment.status;
      if (
        fulfilment.status !== FulfilmentLifecycleStatus.ASSIGNED &&
        (fulfilment.status === FulfilmentLifecycleStatus.SCHEDULED ||
          fulfilment.status === FulfilmentLifecycleStatus.PROCESSING ||
          fulfilment.status === FulfilmentLifecycleStatus.PACKED ||
          fulfilment.status === FulfilmentLifecycleStatus.DELIVERY_FAILED ||
          fulfilment.status === FulfilmentLifecycleStatus.RESCHEDULED)
      ) {
        nextStatus = FulfilmentLifecycleStatus.ASSIGNED;
        await tx.fulfilment.update({
          where: { id: fulfilment.id },
          data: { status: FulfilmentLifecycleStatus.ASSIGNED },
        });
        await this.repository.recordStatusHistory(
          {
            fulfilmentId: fulfilment.id,
            previousStatus: fulfilment.status,
            newStatus: FulfilmentLifecycleStatus.ASSIGNED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason: dto.reason.trim(),
          },
          tx,
        );
      }

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: fulfilment.id,
          orderId: fulfilment.orderId,
          eventType: prevActive
            ? FulfilmentAuditEventType.AGENT_REASSIGNED
            : FulfilmentAuditEventType.AGENT_ASSIGNED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
          metadata: {
            assignmentId: createdAssignment.id,
            agentId: chosenAgent.id,
            assignmentType,
            reassignedFromId: prevActive?.id ?? null,
          },
        },
        tx,
      );

      return {
        assigned: true,
        fulfilment: { ...fulfilment, status: nextStatus },
        assignment: createdAssignment,
        isReassignment: Boolean(prevActive),
      };
    });

    if (!outcome.assigned) {
      const opsStaff = await this.prisma.user.findMany({
        where: {
          userRoles: {
            some: {
              role: { code: { in: [RoleCode.MAIN_ADMIN, RoleCode.OPERATIONS_MANAGER] } },
            },
          },
        },
        select: { id: true },
        take: 10,
      });

      await this.notificationService.notifyStaffAlert({
        trigger: 'NO_AGENT_AVAILABLE',
        dedupKey: `no_agent_${outcome.fulfilment.id}_${Math.floor(Date.now() / 60_000)}`,
        fulfilmentId: outcome.fulfilment.id,
        orderId: outcome.fulfilment.orderId,
        orderNumber: outcome.fulfilment.order.orderNumber,
        staffUserIds: opsStaff.map((u) => u.id),
        correlationId,
      });

      return {
        assigned: false,
        fulfilmentId: outcome.fulfilment.id,
        assignmentId: null,
        agentId: null,
        status: outcome.fulfilment.status,
        reason: 'NO_ELIGIBLE_AGENT_AVAILABLE',
      };
    }

    await this.notificationService.notifyCustomerEvent({
      trigger: 'DELIVERY_ASSIGNED',
      dedupKey: `fulfilment_assigned_${outcome.assignment!.id}`,
      fulfilmentId: outcome.fulfilment.id,
      orderId: outcome.fulfilment.orderId,
      orderNumber: outcome.fulfilment.order.orderNumber,
      customerId: outcome.fulfilment.order.customerId,
      correlationId,
    });

    return {
      assigned: true,
      fulfilmentId: outcome.fulfilment.id,
      assignmentId: outcome.assignment!.id,
      agentId: outcome.assignment!.agentId,
      status: outcome.fulfilment.status,
    };
  }

  async recordDeliveryFailure(
    actor: AuthenticatedActor,
    fulfilmentId: string,
    dto: RecordDeliveryFailureDto,
    correlationId?: string,
  ): Promise<{
    fulfilmentId: string;
    attemptNumber: number;
    status: FulfilmentLifecycleStatus;
    failureReason: DeliveryFailureReason;
    nextEligibleAction: string;
    escalationSupportTicketId: string | null;
  }> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_MANAGE_PERMISSION,
      'You do not have permission to record delivery failures',
    );

    const now = new Date();
    const res = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockFulfilmentRowForUpdate(fulfilmentId, tx);

      const fulfilment = await tx.fulfilment.findUnique({
        where: { id: fulfilmentId },
        include: {
          order: { select: { id: true, orderNumber: true, customerId: true } },
          assignments: {
            where: {
              status: {
                in: [
                  DeliveryAssignmentStatus.ASSIGNED,
                  DeliveryAssignmentStatus.ACCEPTED,
                  DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
                ],
              },
            },
            take: 1,
          },
        },
      });
      if (!fulfilment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment could not be found',
        );
      }

      this.lifecycleService.assertValidTransition({
        fulfilmentType: fulfilment.fulfilmentType,
        currentStatus: fulfilment.status,
        targetStatus: FulfilmentLifecycleStatus.DELIVERY_FAILED,
      });

      const config = await this.repository.getOrCreateConfiguration(tx);
      const nextAttemptNumber = fulfilment.attemptCount + 1;
      const exceededLimit = nextAttemptNumber >= config.maxDeliveryAttempts;
      const nextEligibleAction = exceededLimit
        ? 'SUPPORT_ESCALATION_REQUIRED'
        : 'RESCHEDULE_ELIGIBLE';

      await tx.deliveryAttempt.create({
        data: {
          fulfilmentId: fulfilment.id,
          attemptNumber: nextAttemptNumber,
          status: exceededLimit
            ? DeliveryAttemptStatus.FAILED
            : DeliveryAttemptStatus.RESCHEDULE_REQUIRED,
          failureReason: dto.reason,
          agentId: fulfilment.assignments[0]?.agentId ?? null,
          actorUserId: actor.userId,
          operationalNote: dto.note?.trim() || null,
          nextEligibleAction,
          attemptedAt: now,
        },
      });

      // Automatic support escalation when max delivery attempts reached (never cancels order or refunds!)
      let escalationTicketId = fulfilment.escalationSupportTicketId;
      if (exceededLimit && !escalationTicketId) {
        const yearIst = Number(this.lifecycleService.toIstDateString(now).slice(0, 4));
        const seqRow = await tx.supportTicketNumberSequence.upsert({
          where: { ticketYear: yearIst },
          create: { ticketYear: yearIst, lastAllocatedSequence: 1 },
          update: { lastAllocatedSequence: { increment: 1 } },
        });
        const ticketNumber = `SUP-${yearIst}-${String(seqRow.lastAllocatedSequence).padStart(6, '0')}`;

        const ticket = await tx.supportTicket.create({
          data: {
            ticketNumber,
            customerId: fulfilment.order.customerId,
            guestOrderId: fulfilment.order.customerId ? null : fulfilment.order.id,
            subject: `Repeated delivery failure for order ${fulfilment.order.orderNumber}`,
            category: 'DELIVERY_ISSUE',
            priority: SupportTicketPriority.HIGH,
            status: SupportTicketStatus.OPEN,
            channel: SupportChannel.ADMIN_CREATED,
            orderId: fulfilment.order.id,
            messages: {
              create: {
                senderUserId: actor.userId,
                senderType: SupportMessageSenderType.SYSTEM,
                visibility: SupportMessageVisibility.INTERNAL,
                content: `Automated escalation after ${nextAttemptNumber} delivery failures (${dto.reason}).`,
              },
            },
            statusHistory: {
              create: {
                previousStatus: null,
                newStatus: SupportTicketStatus.OPEN,
                actorType: OrderStatusActorType.SYSTEM,
                actorUserId: actor.userId,
                reason: 'Escalated due to repeated failed delivery attempts',
              },
            },
          },
        });
        escalationTicketId = ticket.id;

        await tx.supportAuditEvent.create({
          data: {
            ticketId: ticket.id,
            customerId: fulfilment.order.customerId,
            eventType: SupportAuditEventType.TICKET_CREATED,
            actorType: OrderStatusActorType.SYSTEM,
            actorUserId: actor.userId,
            correlationId: correlationId ?? null,
            metadata: { fulfilmentId: fulfilment.id, attemptNumber: nextAttemptNumber },
          },
        });
      }

      await tx.fulfilment.update({
        where: { id: fulfilment.id },
        data: {
          status: FulfilmentLifecycleStatus.DELIVERY_FAILED,
          attemptCount: nextAttemptNumber,
          escalationSupportTicketId: escalationTicketId,
        },
      });

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: fulfilment.id,
          previousStatus: fulfilment.status,
          newStatus: FulfilmentLifecycleStatus.DELIVERY_FAILED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: `Attempt #${nextAttemptNumber} failed: ${dto.reason}`,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: fulfilment.id,
          orderId: fulfilment.orderId,
          eventType: FulfilmentAuditEventType.DELIVERY_FAILED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.note?.trim() || dto.reason,
          correlationId,
          metadata: {
            attemptNumber: nextAttemptNumber,
            failureReason: dto.reason,
            nextEligibleAction,
            escalationSupportTicketId: escalationTicketId,
          },
        },
        tx,
      );

      return {
        fulfilment,
        nextAttemptNumber,
        nextEligibleAction,
        escalationTicketId,
      };
    });

    await this.notificationService.notifyCustomerEvent({
      trigger: 'DELIVERY_FAILED',
      dedupKey: `fulfilment_failed_${res.fulfilment.id}_${res.nextAttemptNumber}`,
      fulfilmentId: res.fulfilment.id,
      orderId: res.fulfilment.orderId,
      orderNumber: res.fulfilment.order.orderNumber,
      customerId: res.fulfilment.order.customerId,
      correlationId,
    });

    return {
      fulfilmentId: res.fulfilment.id,
      attemptNumber: res.nextAttemptNumber,
      status: FulfilmentLifecycleStatus.DELIVERY_FAILED,
      failureReason: dto.reason,
      nextEligibleAction: res.nextEligibleAction,
      escalationSupportTicketId: res.escalationTicketId,
    };
  }

  async issueCustomerOrderVerification(
    actor: AuthenticatedActor,
    orderId: string,
    dto: IssueFulfilmentVerificationDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerOrVerifiedGuest(actor);
    const order = await this.prisma.customerOrder.findUnique({
      where: { id: orderId },
      include: { deliveryFulfilment: { select: { id: true } } },
    });
    this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, order);
    if (!order!.deliveryFulfilment) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
        'Fulfilment for the requested order could not be found',
      );
    }
    return this.issueVerificationForFulfilment(
      actor,
      order!.deliveryFulfilment.id,
      dto,
      correlationId,
    );
  }

  async issueVerificationForFulfilment(
    actor: AuthenticatedActor,
    fulfilmentId: string,
    dto: IssueFulfilmentVerificationDto,
    correlationId?: string,
  ): Promise<{
    verificationId: string;
    method: DeliveryVerificationMethod;
    expiresAt: string;
    qrPayload?: string;
  }> {
    if (actor.kind === 'STAFF') {
      const canIssue =
        actor.permissions.includes(FULFILMENT_VERIFY_PERMISSION) ||
        actor.permissions.includes(FULFILMENT_MANAGE_PERMISSION);
      if (!canIssue) {
        throw new FulfilmentException(
          HttpStatus.FORBIDDEN,
          FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
          'You do not have permission to issue delivery/pickup verification codes',
        );
      }
    }

    const now = new Date();
    const res = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockFulfilmentRowForUpdate(fulfilmentId, tx);
      const fulfilment = await tx.fulfilment.findUnique({
        where: { id: fulfilmentId },
        include: {
          order: true,
        },
      });
      if (!fulfilment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment could not be found',
        );
      }

      if (actor.kind !== 'STAFF') {
        this.accessPolicy.assertActorOwnsOrderOrNotFound(actor, fulfilment.order);
      }

      if (
        fulfilment.status === FulfilmentLifecycleStatus.DELIVERED ||
        fulfilment.status === FulfilmentLifecycleStatus.PICKED_UP
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
          'Fulfilment has already been completed',
        );
      }

      const issued = await this.issueVerificationTx(
        {
          fulfilmentId: fulfilment.id,
          method: dto.verificationMethod,
          now,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: fulfilment.id,
          orderId: fulfilment.orderId,
          eventType: FulfilmentAuditEventType.VERIFICATION_ISSUED,
          actorType:
            actor.kind === 'STAFF'
              ? OrderStatusActorType.STAFF
              : actor.kind === 'CUSTOMER'
                ? OrderStatusActorType.CUSTOMER
                : OrderStatusActorType.GUEST,
          actorUserId: actor.kind !== 'GUEST' ? actor.userId : null,
          correlationId,
          metadata: { method: dto.verificationMethod, verificationId: issued.verificationId },
        },
        tx,
      );

      return { fulfilment, issued };
    });

    if (res.issued.plaintextOtp) {
      this.notificationService.emitEphemeralOtpDispatch({
        fulfilmentId: res.fulfilment.id,
        orderId: res.fulfilment.orderId,
        verificationId: res.issued.verificationId,
        plaintextOtp: res.issued.plaintextOtp,
      });

      await this.notificationService.notifyCustomerEvent({
        trigger: 'VERIFICATION_INSTRUCTIONS',
        dedupKey: `fulfilment_otp_${res.issued.verificationId}`,
        fulfilmentId: res.fulfilment.id,
        orderId: res.fulfilment.orderId,
        orderNumber: res.fulfilment.order.orderNumber,
        customerId: res.fulfilment.order.customerId,
        containsSensitiveVerification: true,
        correlationId,
      });
    }

    // Never return plaintext OTP in API responses; opaque QR payload may be returned for QR rendering
    return {
      verificationId: res.issued.verificationId,
      method: dto.verificationMethod,
      expiresAt: res.issued.expiresAt.toISOString(),
      ...(res.issued.qrToken ? { qrPayload: res.issued.qrToken } : {}),
    };
  }

  async verifyFulfilmentCompletion(
    actor: AuthenticatedActor,
    fulfilmentId: string,
    dto: VerifyFulfilmentDto,
    correlationId?: string,
  ): Promise<{
    verified: boolean;
    fulfilmentId: string;
    orderId: string;
    status: FulfilmentLifecycleStatus;
    completedAt: string;
  }> {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_VERIFY_PERMISSION,
      'You do not have permission to verify delivery or pickup',
    );

    this.rateLimiter.consumeOrThrow(`verify:${actor.userId}:${fulfilmentId}`, 20, 60_000);
    const now = new Date();

    const outcome = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockFulfilmentRowForUpdate(fulfilmentId, tx);

      const fulfilment = await tx.fulfilment.findUnique({
        where: { id: fulfilmentId },
        include: {
          order: { select: { id: true, orderNumber: true, customerId: true, orderStatus: true } },
          assignments: {
            where: {
              status: {
                in: [
                  DeliveryAssignmentStatus.ASSIGNED,
                  DeliveryAssignmentStatus.ACCEPTED,
                  DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
                ],
              },
            },
            include: { agent: true },
            take: 1,
          },
        },
      });
      if (!fulfilment) {
        throw new FulfilmentException(
          HttpStatus.NOT_FOUND,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_FOUND,
          'Fulfilment could not be found',
        );
      }

      if (
        fulfilment.status === FulfilmentLifecycleStatus.DELIVERED ||
        fulfilment.status === FulfilmentLifecycleStatus.PICKED_UP
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
          'Fulfilment has already been completed',
        );
      }

      // If fulfilment is HOME_DELIVERY and has an active agent assignment, restrict verification to assigned agent unless MAIN_ADMIN or fulfilment.manage override
      const activeAssignment = fulfilment.assignments[0] ?? null;
      const isPrivilegedOverride =
        actor.roles.includes(RoleCode.MAIN_ADMIN) ||
        actor.permissions.includes(FULFILMENT_MANAGE_PERMISSION);

      if (
        fulfilment.fulfilmentType === FulfilmentExecutionType.HOME_DELIVERY &&
        activeAssignment &&
        activeAssignment.assignedStaffUserId !== actor.userId &&
        !isPrivilegedOverride
      ) {
        throw new FulfilmentException(
          HttpStatus.FORBIDDEN,
          FULFILMENT_ERROR_CODES.FULFILMENT_AGENT_ASSIGNMENT_REQUIRED,
          'Only the assigned delivery agent or authorized supervisor may verify this delivery',
        );
      }

      const targetStatus =
        fulfilment.fulfilmentType === FulfilmentExecutionType.STORE_PICKUP
          ? FulfilmentLifecycleStatus.PICKED_UP
          : FulfilmentLifecycleStatus.DELIVERED;

      this.lifecycleService.assertValidTransition({
        fulfilmentType: fulfilment.fulfilmentType,
        currentStatus: fulfilment.status,
        targetStatus,
        verified: true,
      });

      const verification = await tx.deliveryVerification.findFirst({
        where: {
          fulfilmentId: fulfilment.id,
          method: dto.verificationMethod,
          status: DeliveryVerificationStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!verification) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
          `No active ${dto.verificationMethod} verification challenge exists for this fulfilment`,
        );
      }

      if (now >= verification.expiresAt) {
        await tx.deliveryVerification.update({
          where: { id: verification.id },
          data: { status: DeliveryVerificationStatus.EXPIRED, invalidatedAt: now },
        });
        return {
          verified: false as const,
          statusCode: HttpStatus.CONFLICT,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_EXPIRED,
          message: `${dto.verificationMethod} verification code has expired`,
        };
      }

      if (verification.failedAttemptCount >= verification.maxFailedAttempts) {
        await tx.deliveryVerification.update({
          where: { id: verification.id },
          data: { status: DeliveryVerificationStatus.FAILED, invalidatedAt: now },
        });
        return {
          verified: false as const,
          statusCode: HttpStatus.CONFLICT,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
          message: 'Maximum verification attempts exceeded',
        };
      }

      const matches =
        dto.verificationMethod === DeliveryVerificationMethod.OTP
          ? this.verificationService.verifyOtpSecret(dto.verificationCode, verification.codeHash)
          : this.verificationService.verifyQrTokenSecret(
              dto.verificationCode,
              verification.codeHash,
            );

      if (!matches) {
        const nextFails = verification.failedAttemptCount + 1;
        await tx.deliveryVerification.update({
          where: { id: verification.id },
          data: {
            failedAttemptCount: nextFails,
            ...(nextFails >= verification.maxFailedAttempts
              ? { status: DeliveryVerificationStatus.FAILED, invalidatedAt: now }
              : {}),
          },
        });

        await this.repository.recordAuditEvent(
          {
            fulfilmentId: fulfilment.id,
            orderId: fulfilment.orderId,
            eventType: FulfilmentAuditEventType.VERIFICATION_FAILED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            correlationId,
            metadata: {
              method: dto.verificationMethod,
              failedAttemptCount: nextFails,
              maxFailedAttempts: verification.maxFailedAttempts,
            },
          },
          tx,
        );

        return {
          verified: false as const,
          statusCode: HttpStatus.CONFLICT,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
          message: 'Provided verification code is invalid',
        };
      }

      // Verification matched -> atomically mark verification used, complete assignment, consume slot, update fulfilment & order!
      await tx.deliveryVerification.update({
        where: { id: verification.id },
        data: {
          status: DeliveryVerificationStatus.VERIFIED,
          verifiedByUserId: actor.userId,
          verifiedByAgentId: activeAssignment?.agentId ?? null,
          verifiedAt: now,
        },
      });

      await tx.deliveryVerification.updateMany({
        where: {
          fulfilmentId: fulfilment.id,
          id: { not: verification.id },
          status: DeliveryVerificationStatus.PENDING,
        },
        data: { status: DeliveryVerificationStatus.INVALIDATED, invalidatedAt: now },
      });

      await this.repository.commitOrderInventoryOnce(
        { orderId: fulfilment.orderId, staffUserId: actor.userId, now },
        tx,
      );

      await this.repository.closeActiveAssignmentForFulfilment(
        { fulfilmentId: fulfilment.id, targetStatus: DeliveryAssignmentStatus.COMPLETED, now },
        tx,
      );

      await this.repository.releaseActiveSlotReservationForFulfilment(
        { fulfilmentId: fulfilment.id, targetStatus: 'CONSUMED', now },
        tx,
      );

      const completedFulfilment = await tx.fulfilment.update({
        where: { id: fulfilment.id },
        data: {
          status: targetStatus,
          completedAt: now,
        },
      });

      const nextAttemptNumber = fulfilment.attemptCount + 1;
      await tx.deliveryAttempt.create({
        data: {
          fulfilmentId: fulfilment.id,
          attemptNumber: nextAttemptNumber,
          status: DeliveryAttemptStatus.SUCCEEDED,
          agentId: activeAssignment?.agentId ?? null,
          actorUserId: actor.userId,
          operationalNote: `Verified via ${dto.verificationMethod}`,
          attemptedAt: now,
        },
      });

      await tx.fulfilment.update({
        where: { id: fulfilment.id },
        data: { attemptCount: nextAttemptNumber },
      });

      await this.repository.recordStatusHistory(
        {
          fulfilmentId: fulfilment.id,
          previousStatus: fulfilment.status,
          newStatus: targetStatus,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: `Completed after ${dto.verificationMethod} verification`,
        },
        tx,
      );

      await this.syncOrderStatusTx(
        {
          orderId: fulfilment.orderId,
          currentOrderStatus: fulfilment.order.orderStatus,
          newFulfilmentStatus: targetStatus,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: `Order completed via ${dto.verificationMethod} verification`,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          fulfilmentId: fulfilment.id,
          orderId: fulfilment.orderId,
          eventType: FulfilmentAuditEventType.VERIFICATION_SUCCEEDED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId,
          metadata: { method: dto.verificationMethod, targetStatus },
        },
        tx,
      );

      return {
        verified: true as const,
        fulfilment: completedFulfilment,
        orderNumber: fulfilment.order.orderNumber,
        customerId: fulfilment.order.customerId,
      };
    });

    if (!outcome.verified) {
      throw new FulfilmentException(outcome.statusCode, outcome.code, outcome.message);
    }

    await this.notificationService.notifyCustomerEvent({
      trigger:
        outcome.fulfilment.status === FulfilmentLifecycleStatus.PICKED_UP
          ? 'PICKUP_COMPLETED'
          : 'DELIVERY_COMPLETED',
      dedupKey: `fulfilment_completed_${outcome.fulfilment.id}`,
      fulfilmentId: outcome.fulfilment.id,
      orderId: outcome.fulfilment.orderId,
      orderNumber: outcome.orderNumber,
      customerId: outcome.customerId,
      correlationId,
    });

    return {
      verified: true,
      fulfilmentId: outcome.fulfilment.id,
      orderId: outcome.fulfilment.orderId,
      status: outcome.fulfilment.status,
      completedAt: outcome.fulfilment.completedAt!.toISOString(),
    };
  }

  // =========================================================================
  // Phase 2, 3, 5 & 8: Administrative Configuration Endpoints
  // =========================================================================

  async createServiceabilityRule(
    actor: AuthenticatedActor,
    dto: CreateServiceabilityRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
      'You do not have permission to configure serviceability rules',
    );

    const rule = await this.prisma.serviceabilityRule.create({
      data: {
        postalCode: dto.postalCode,
        deliveryZone: dto.deliveryZone.trim(),
        city: dto.city.trim(),
        state: dto.state.trim(),
        warehouseId: dto.warehouseId,
        supportedFulfilmentTypes: dto.supportedFulfilmentTypes,
        serviceabilityStatus: dto.serviceabilityStatus ?? ServiceabilityStatus.SERVICEABLE,
        distanceKm:
          dto.distanceKm !== undefined && dto.distanceKm !== null
            ? new Prisma.Decimal(dto.distanceKm.toFixed(2))
            : null,
        pricingRuleId: dto.pricingRuleId ?? null,
        minOrderValuePaise: dto.minOrderValuePaise ?? null,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        blackoutDates: dto.blackoutDates ?? [],
        isActive: dto.isActive ?? true,
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Created serviceability rule for ${rule.postalCode}`,
      correlationId,
      metadata: { serviceabilityRuleId: rule.id, postalCode: rule.postalCode },
    });

    return rule;
  }

  async updateServiceabilityRule(
    actor: AuthenticatedActor,
    ruleId: string,
    dto: UpdateServiceabilityRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
      'You do not have permission to update serviceability rules',
    );

    const existing = await this.prisma.serviceabilityRule.findUnique({ where: { id: ruleId } });
    if (!existing) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
        'Serviceability rule could not be found',
      );
    }

    const updated = await this.prisma.serviceabilityRule.update({
      where: { id: ruleId },
      data: {
        ...(dto.supportedFulfilmentTypes
          ? { supportedFulfilmentTypes: dto.supportedFulfilmentTypes }
          : {}),
        ...(dto.serviceabilityStatus ? { serviceabilityStatus: dto.serviceabilityStatus } : {}),
        ...(dto.distanceKm !== undefined
          ? {
              distanceKm:
                dto.distanceKm === null ? null : new Prisma.Decimal(dto.distanceKm.toFixed(2)),
            }
          : {}),
        ...(dto.pricingRuleId !== undefined ? { pricingRuleId: dto.pricingRuleId } : {}),
        ...(dto.minOrderValuePaise !== undefined
          ? { minOrderValuePaise: dto.minOrderValuePaise }
          : {}),
        ...(dto.effectiveTo !== undefined
          ? { effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null }
          : {}),
        ...(dto.blackoutDates !== undefined ? { blackoutDates: dto.blackoutDates } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Updated serviceability rule ${ruleId}`,
      correlationId,
      metadata: { serviceabilityRuleId: ruleId },
    });

    return updated;
  }

  async createDeliverySlot(
    actor: AuthenticatedActor,
    dto: CreateDeliverySlotDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
      'You do not have permission to create delivery or pickup slots',
    );

    const startTime = new Date(dto.startTime);
    const endTime = new Date(dto.endTime);
    if (endTime <= startTime) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        'Slot endTime must be strictly after startTime',
      );
    }

    const slot = await this.prisma.deliverySlot.create({
      data: {
        fulfilmentType: dto.fulfilmentType,
        warehouseId: dto.warehouseId,
        deliveryZone: dto.deliveryZone.trim(),
        serviceAreaLabel: dto.serviceAreaLabel.trim(),
        slotDate: this.lifecycleService.parseIsoDateAsUtcMidnight(dto.slotDate),
        startTime,
        endTime,
        capacity: dto.capacity,
        bookedCapacity: 0,
        isActive: dto.isActive ?? true,
        isSundayPreorderSlot: dto.isSundayPreorderSlot ?? false,
        isBlackout: dto.isBlackout ?? false,
        blackoutReason: dto.blackoutReason ?? null,
        bookingCutoffAt: dto.bookingCutoffAt ? new Date(dto.bookingCutoffAt) : null,
        createdByUserId: actor.userId,
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Created slot ${slot.id}`,
      correlationId,
      metadata: { slotId: slot.id, slotDate: dto.slotDate },
    });

    return slot;
  }

  async updateDeliverySlot(
    actor: AuthenticatedActor,
    slotId: string,
    dto: UpdateDeliverySlotDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
      'You do not have permission to update delivery or pickup slots',
    );

    const existing = await this.prisma.deliverySlot.findUnique({ where: { id: slotId } });
    if (!existing) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
        'Delivery slot could not be found',
      );
    }

    if (dto.capacity !== undefined && dto.capacity < existing.bookedCapacity) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
        'Cannot reduce slot capacity below currently booked capacity',
      );
    }

    const updated = await this.prisma.deliverySlot.update({
      where: { id: slotId },
      data: {
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.isBlackout !== undefined ? { isBlackout: dto.isBlackout } : {}),
        ...(dto.blackoutReason !== undefined ? { blackoutReason: dto.blackoutReason } : {}),
        ...(dto.bookingCutoffAt !== undefined
          ? { bookingCutoffAt: dto.bookingCutoffAt ? new Date(dto.bookingCutoffAt) : null }
          : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Updated slot ${slotId}`,
      correlationId,
      metadata: { slotId },
    });

    return updated;
  }

  async createPricingRule(
    actor: AuthenticatedActor,
    dto: CreateDeliveryPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithAnyPermission(
      actor,
      [FULFILMENT_PRICING_MANAGE_PERMISSION, FULFILMENT_CONFIGURATION_MANAGE_PERMISSION],
      'Only MAIN_ADMIN may create or modify delivery pricing rules',
    );

    if (dto.maxChargePaise < dto.minChargePaise) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        'maxChargePaise must be greater than or equal to minChargePaise',
      );
    }

    const rule = await this.prisma.deliveryPricingRule.create({
      data: {
        ruleName: dto.ruleName.trim(),
        deliveryZone: dto.deliveryZone.trim(),
        baseChargePaise: dto.baseChargePaise,
        baseDistanceKm: new Prisma.Decimal(dto.baseDistanceKm.toFixed(2)),
        additionalDistanceKmStep: new Prisma.Decimal(dto.additionalDistanceKmStep.toFixed(2)),
        additionalDistanceChargePaise: dto.additionalDistanceChargePaise,
        baseWeightGrams: dto.baseWeightGrams,
        additionalWeightGramsStep: dto.additionalWeightGramsStep,
        additionalWeightChargePaise: dto.additionalWeightChargePaise,
        minChargePaise: dto.minChargePaise,
        maxChargePaise: dto.maxChargePaise,
        distanceBands: dto.distanceBands
          ? (dto.distanceBands as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        weightBands: dto.weightBands
          ? (dto.weightBands as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        isActive: dto.isActive ?? true,
        createdByUserId: actor.userId,
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Created pricing rule ${rule.ruleName}`,
      correlationId,
      metadata: { pricingRuleId: rule.id, deliveryZone: rule.deliveryZone },
    });

    return rule;
  }

  async updatePricingRule(
    actor: AuthenticatedActor,
    ruleId: string,
    dto: UpdateDeliveryPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithAnyPermission(
      actor,
      [FULFILMENT_PRICING_MANAGE_PERMISSION, FULFILMENT_CONFIGURATION_MANAGE_PERMISSION],
      'Only MAIN_ADMIN may create or modify delivery pricing rules',
    );

    const existing = await this.prisma.deliveryPricingRule.findUnique({ where: { id: ruleId } });
    if (!existing) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
        'Delivery pricing rule could not be found',
      );
    }

    const updated = await this.prisma.deliveryPricingRule.update({
      where: { id: ruleId },
      data: {
        ...(dto.baseChargePaise !== undefined ? { baseChargePaise: dto.baseChargePaise } : {}),
        ...(dto.minChargePaise !== undefined ? { minChargePaise: dto.minChargePaise } : {}),
        ...(dto.maxChargePaise !== undefined ? { maxChargePaise: dto.maxChargePaise } : {}),
        ...(dto.effectiveTo !== undefined
          ? { effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Updated pricing rule ${ruleId}`,
      correlationId,
      metadata: { pricingRuleId: ruleId },
    });

    return updated;
  }

  async createDeliveryAgent(
    actor: AuthenticatedActor,
    dto: CreateDeliveryAgentDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_AGENTS_MANAGE_PERMISSION,
      'You do not have permission to register delivery agents',
    );

    if (dto.agentType === 'STAFF' && !dto.staffUserId) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        'staffUserId is required when registering a STAFF delivery agent',
      );
    }

    const agent = await this.prisma.deliveryAgent.create({
      data: {
        agentCode: dto.agentCode.trim(),
        agentType: dto.agentType,
        staffUserId: dto.staffUserId ?? null,
        externalPartnerRef: dto.externalPartnerRef?.trim() ?? null,
        fullName: dto.fullName.trim(),
        contactPhone: dto.contactPhone.trim(),
        supportedZones: dto.supportedZones,
        supportedFulfilmentTypes: dto.supportedFulfilmentTypes,
        warehouseId: dto.warehouseId ?? null,
        isActive: dto.isActive ?? true,
        isAvailable: dto.isAvailable ?? true,
        maxActiveAssignments: dto.maxActiveAssignments ?? 5,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Registered delivery agent ${agent.agentCode}`,
      correlationId,
      metadata: { agentId: agent.id, agentCode: agent.agentCode },
    });

    return agent;
  }

  async updateDeliveryAgent(
    actor: AuthenticatedActor,
    agentId: string,
    dto: UpdateDeliveryAgentDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      FULFILMENT_AGENTS_MANAGE_PERMISSION,
      'You do not have permission to update delivery agents',
    );

    const existing = await this.prisma.deliveryAgent.findUnique({ where: { id: agentId } });
    if (!existing) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
        'Delivery agent could not be found',
      );
    }

    if (
      dto.maxActiveAssignments !== undefined &&
      dto.maxActiveAssignments < existing.currentActiveAssignments
    ) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
        'Cannot reduce agent capacity below current active assignments',
      );
    }

    const updated = await this.prisma.deliveryAgent.update({
      where: { id: agentId },
      data: {
        ...(dto.supportedZones !== undefined ? { supportedZones: dto.supportedZones } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.isAvailable !== undefined ? { isAvailable: dto.isAvailable } : {}),
        ...(dto.maxActiveAssignments !== undefined
          ? { maxActiveAssignments: dto.maxActiveAssignments }
          : {}),
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: `Updated delivery agent ${agentId}`,
      correlationId,
      metadata: { agentId },
    });

    return updated;
  }

  async getSundayPreorderConfig(actor: AuthenticatedActor) {
    if (actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Administrative permission is required to view fulfilment configuration',
      );
    }
    const canView =
      actor.permissions.includes(FULFILMENT_READ_PERMISSION) ||
      actor.permissions.includes(FULFILMENT_CONFIGURATION_MANAGE_PERMISSION);
    if (!canView) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Permission fulfilment.read or fulfilment.configuration.manage is required',
      );
    }
    return this.repository.getOrCreateConfiguration();
  }

  async updateSundayPreorderConfig(
    actor: AuthenticatedActor,
    dto: UpdateSundayPreorderConfigDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      FULFILMENT_CONFIGURATION_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may modify Sunday preorder cutoff and operational configuration',
    );

    const existing = await this.repository.getOrCreateConfiguration();
    const updated = await this.prisma.fulfilmentConfiguration.update({
      where: { id: existing.id },
      data: {
        ...(dto.sundayPreorderEnabled !== undefined
          ? { sundayPreorderEnabled: dto.sundayPreorderEnabled }
          : {}),
        ...(dto.preorderTimezone !== undefined ? { preorderTimezone: dto.preorderTimezone } : {}),
        ...(dto.preorderCutoffWeekday !== undefined
          ? { preorderCutoffWeekday: dto.preorderCutoffWeekday }
          : {}),
        ...(dto.preorderCutoffTime !== undefined
          ? { preorderCutoffTime: dto.preorderCutoffTime }
          : {}),
        ...(dto.preorderPrepOffsetDays !== undefined
          ? { preorderPrepOffsetDays: dto.preorderPrepOffsetDays }
          : {}),
        ...(dto.sundayOperatingWindow !== undefined
          ? { sundayOperatingWindow: dto.sundayOperatingWindow as Prisma.InputJsonValue }
          : {}),
        ...(dto.maxDeliveryAttempts !== undefined
          ? { maxDeliveryAttempts: dto.maxDeliveryAttempts }
          : {}),
        ...(dto.allowCustomerReschedule !== undefined
          ? { allowCustomerReschedule: dto.allowCustomerReschedule }
          : {}),
        ...(dto.reschedulePolicy !== undefined
          ? { reschedulePolicy: dto.reschedulePolicy as Prisma.InputJsonValue }
          : {}),
        ...(dto.otpExpiryMinutes !== undefined ? { otpExpiryMinutes: dto.otpExpiryMinutes } : {}),
        ...(dto.maxOtpAttempts !== undefined ? { maxOtpAttempts: dto.maxOtpAttempts } : {}),
        ...(dto.qrExpiryMinutes !== undefined ? { qrExpiryMinutes: dto.qrExpiryMinutes } : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: FulfilmentAuditEventType.CONFIG_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      reason: 'Updated Sunday preorder & fulfilment configuration',
      correlationId,
      metadata: {
        configId: updated.id,
        sundayPreorderEnabled: updated.sundayPreorderEnabled,
        preorderCutoffWeekday: updated.preorderCutoffWeekday,
        preorderCutoffTime: updated.preorderCutoffTime,
      },
    });

    return updated;
  }

  // =========================================================================
  // Internal Helpers
  // =========================================================================

  private async findActiveServiceabilityRule(
    postalCode: string,
    now: Date,
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    return db.serviceabilityRule.findFirst({
      where: {
        postalCode,
        isActive: true,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  private async resolvePricingRuleForZone(
    deliveryZone: string,
    explicitPricingRuleId: string | null,
    now: Date,
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    if (explicitPricingRuleId) {
      const explicit = await db.deliveryPricingRule.findFirst({
        where: {
          id: explicitPricingRuleId,
          isActive: true,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
      });
      if (explicit) {
        return explicit;
      }
    }

    return db.deliveryPricingRule.findFirst({
      where: {
        deliveryZone,
        isActive: true,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  private async issueVerificationTx(
    params: {
      fulfilmentId: string;
      method: DeliveryVerificationMethod;
      now: Date;
    },
    tx: Prisma.TransactionClient,
  ): Promise<{
    verificationId: string;
    expiresAt: Date;
    plaintextOtp?: string;
    qrToken?: string;
  }> {
    const config = await this.repository.getOrCreateConfiguration(tx);

    // Invalidate all prior pending verifications of the same method
    await tx.deliveryVerification.updateMany({
      where: {
        fulfilmentId: params.fulfilmentId,
        method: params.method,
        status: DeliveryVerificationStatus.PENDING,
      },
      data: {
        status: DeliveryVerificationStatus.INVALIDATED,
        invalidatedAt: params.now,
      },
    });

    if (params.method === DeliveryVerificationMethod.OTP) {
      const { plaintextOtp, codeHash } = this.verificationService.generateOtpSecret();
      const expiresAt = new Date(params.now.getTime() + config.otpExpiryMinutes * 60_000);
      const created = await tx.deliveryVerification.create({
        data: {
          fulfilmentId: params.fulfilmentId,
          method: DeliveryVerificationMethod.OTP,
          codeHash,
          expiresAt,
          status: DeliveryVerificationStatus.PENDING,
          failedAttemptCount: 0,
          maxFailedAttempts: config.maxOtpAttempts,
        },
      });
      return { verificationId: created.id, expiresAt, plaintextOtp };
    }

    const { opaqueToken, codeHash } = this.verificationService.generateQrTokenSecret();
    const expiresAt = new Date(params.now.getTime() + config.qrExpiryMinutes * 60_000);
    const created = await tx.deliveryVerification.create({
      data: {
        fulfilmentId: params.fulfilmentId,
        method: DeliveryVerificationMethod.QR,
        codeHash,
        expiresAt,
        status: DeliveryVerificationStatus.PENDING,
        failedAttemptCount: 0,
        maxFailedAttempts: config.maxOtpAttempts,
      },
    });
    return { verificationId: created.id, expiresAt, qrToken: opaqueToken };
  }

  private async syncOrderStatusTx(
    params: {
      orderId: string;
      currentOrderStatus: OrderStatus;
      newFulfilmentStatus: FulfilmentLifecycleStatus;
      actorType: OrderStatusActorType;
      actorUserId: string | null;
      reason: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const legacyStatus = this.lifecycleService.mapToLegacyOrderFulfilmentStatus(
      params.newFulfilmentStatus,
    );
    await tx.orderFulfilment.updateMany({
      where: { orderId: params.orderId },
      data: { fulfilmentStatus: legacyStatus },
    });

    const mappedOrderStatus = this.lifecycleService.mapToOrderStatus(params.newFulfilmentStatus);
    if (!mappedOrderStatus || mappedOrderStatus === params.currentOrderStatus) {
      return;
    }

    // Do not regress CANCELLED or COMPLETED orders
    if (
      params.currentOrderStatus === OrderStatus.CANCELLED ||
      params.currentOrderStatus === OrderStatus.COMPLETED
    ) {
      return;
    }

    await tx.customerOrder.update({
      where: { id: params.orderId },
      data: {
        orderStatus: mappedOrderStatus,
        ...(mappedOrderStatus === OrderStatus.COMPLETED ? { completedAt: new Date() } : {}),
        ...(mappedOrderStatus === OrderStatus.CANCELLED ? { cancelledAt: new Date() } : {}),
      },
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId: params.orderId,
        previousStatus: params.currentOrderStatus,
        newStatus: mappedOrderStatus,
        statusReason: params.reason,
        actorType: params.actorType,
        actorUserId: params.actorUserId,
        isCustomerVisible: true,
      },
    });
  }

  private extractPostalCodeFromFulfilment(f: {
    addressSnapshot: Prisma.JsonValue | null;
    pickupLocationSnapshot: Prisma.JsonValue | null;
  }): string | null {
    const snap = f.addressSnapshot ?? f.pickupLocationSnapshot;
    if (snap && typeof snap === 'object' && !Array.isArray(snap)) {
      const pc = (snap as Record<string, unknown>).pinCode;
      if (typeof pc === 'string' && pc.length > 0) {
        return pc;
      }
    }
    return null;
  }

  private actorKey(actor: AuthenticatedActor): string {
    return actor.kind === 'GUEST' ? `guest:${actor.orderId}` : `${actor.kind}:${actor.userId}`;
  }

  private toCustomerFulfilmentDto(
    f: {
      id: string;
      orderId: string;
      fulfilmentType: FulfilmentExecutionType;
      status: FulfilmentLifecycleStatus;
      scheduledDate: Date | null;
      scheduledStartAt: Date | null;
      scheduledEndAt: Date | null;
      slotSnapshot: Prisma.JsonValue | null;
      pickupLocationSnapshot: Prisma.JsonValue | null;
      addressSnapshot: Prisma.JsonValue | null;
      deliveryInstructions: string | null;
      deliveryChargePaise: number;
      isSundayPreorder: boolean;
      targetSundayDate: Date | null;
      rescheduleCount: number;
      attemptCount: number;
      statusHistory: Array<{
        previousStatus: FulfilmentLifecycleStatus | null;
        newStatus: FulfilmentLifecycleStatus;
        reason: string | null;
        recordedAt: Date;
      }>;
    },
    config: {
      allowCustomerReschedule: boolean;
      maxDeliveryAttempts: number;
      reschedulePolicy: Prisma.JsonValue;
    },
  ): CustomerFulfilmentResponseDto {
    const policy =
      (config.reschedulePolicy as Record<string, unknown>) ?? DEFAULT_RESCHEDULE_POLICY;
    const maxReschedules = typeof policy.maxReschedules === 'number' ? policy.maxReschedules : 2;
    const nonReschedulable = new Set<FulfilmentLifecycleStatus>([
      FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
      FulfilmentLifecycleStatus.DISPATCHED,
      FulfilmentLifecycleStatus.DELIVERED,
      FulfilmentLifecycleStatus.PICKED_UP,
      FulfilmentLifecycleStatus.CANCELLED,
    ]);

    const rescheduleEligible =
      config.allowCustomerReschedule &&
      f.rescheduleCount < maxReschedules &&
      f.attemptCount < config.maxDeliveryAttempts &&
      !nonReschedulable.has(f.status);

    return {
      fulfilmentId: f.id,
      orderId: f.orderId,
      fulfilmentType: f.fulfilmentType,
      status: f.status,
      scheduledDate: f.scheduledDate?.toISOString().slice(0, 10) ?? null,
      scheduledStartAt: f.scheduledStartAt?.toISOString() ?? null,
      scheduledEndAt: f.scheduledEndAt?.toISOString() ?? null,
      slotSnapshot: f.slotSnapshot,
      pickupLocationSnapshot: f.pickupLocationSnapshot,
      deliveryAddressSummary: f.addressSnapshot,
      deliveryInstructions: f.deliveryInstructions,
      deliveryChargePaise: f.deliveryChargePaise,
      isSundayPreorder: f.isSundayPreorder,
      targetSundayDate: f.targetSundayDate?.toISOString().slice(0, 10) ?? null,
      rescheduleEligible,
      rescheduleCount: f.rescheduleCount,
      attemptCount: f.attemptCount,
      timeline: f.statusHistory.map((h) => ({
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        reason: h.reason,
        recordedAt: h.recordedAt.toISOString(),
      })),
    };
  }

  private toAdminFulfilmentDetailDto(f: {
    id: string;
    orderId: string;
    order: { orderNumber: string };
    fulfilmentType: FulfilmentExecutionType;
    status: FulfilmentLifecycleStatus;
    warehouseId: string;
    scheduledDate: Date | null;
    deliveryChargePaise: number;
    isSundayPreorder: boolean;
    attemptCount: number;
    rescheduleCount: number;
    createdAt: Date;
    addressSnapshot: Prisma.JsonValue | null;
    pickupLocationSnapshot: Prisma.JsonValue | null;
    slotSnapshot: Prisma.JsonValue | null;
    pricingSnapshot: Prisma.JsonValue | null;
    deliveryInstructions: string | null;
    targetSundayDate: Date | null;
    escalationSupportTicketId: string | null;
    assignments: Array<{
      id: string;
      agentId: string;
      assignedStaffUserId: string | null;
      assignmentType: DeliveryAssignmentType;
      status: DeliveryAssignmentStatus;
      assignmentReason: string;
      assignedAt: Date;
    }>;
    attempts: Array<{
      id: string;
      attemptNumber: number;
      status: DeliveryAttemptStatus;
      failureReason: DeliveryFailureReason | null;
      operationalNote: string | null;
      nextEligibleAction: string | null;
      attemptedAt: Date;
    }>;
    statusHistory: Array<{
      previousStatus: FulfilmentLifecycleStatus | null;
      newStatus: FulfilmentLifecycleStatus;
      actorType: OrderStatusActorType;
      actorUserId: string | null;
      reason: string | null;
      recordedAt: Date;
    }>;
  }): AdminFulfilmentDetailDto {
    return {
      fulfilmentId: f.id,
      orderId: f.orderId,
      orderNumber: f.order.orderNumber,
      fulfilmentType: f.fulfilmentType,
      status: f.status,
      warehouseId: f.warehouseId,
      scheduledDate: f.scheduledDate?.toISOString().slice(0, 10) ?? null,
      deliveryChargePaise: f.deliveryChargePaise,
      isSundayPreorder: f.isSundayPreorder,
      attemptCount: f.attemptCount,
      rescheduleCount: f.rescheduleCount,
      createdAt: f.createdAt.toISOString(),
      addressSnapshot: f.addressSnapshot,
      pickupLocationSnapshot: f.pickupLocationSnapshot,
      slotSnapshot: f.slotSnapshot,
      pricingSnapshot: f.pricingSnapshot,
      deliveryInstructions: f.deliveryInstructions,
      targetSundayDate: f.targetSundayDate?.toISOString().slice(0, 10) ?? null,
      escalationSupportTicketId: f.escalationSupportTicketId,
      assignments: f.assignments.map((a) => ({
        assignmentId: a.id,
        agentId: a.agentId,
        assignedStaffUserId: a.assignedStaffUserId,
        assignmentType: a.assignmentType,
        status: a.status,
        assignmentReason: a.assignmentReason,
        assignedAt: a.assignedAt.toISOString(),
      })),
      attempts: f.attempts.map((a) => ({
        attemptId: a.id,
        attemptNumber: a.attemptNumber,
        status: a.status,
        failureReason: a.failureReason,
        operationalNote: a.operationalNote,
        nextEligibleAction: a.nextEligibleAction,
        attemptedAt: a.attemptedAt.toISOString(),
      })),
      statusHistory: f.statusHistory.map((h) => ({
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        actorType: h.actorType,
        actorUserId: h.actorUserId,
        reason: h.reason,
        recordedAt: h.recordedAt.toISOString(),
      })),
    };
  }
}
