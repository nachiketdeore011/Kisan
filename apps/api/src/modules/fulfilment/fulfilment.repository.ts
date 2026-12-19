import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  DeliveryAssignmentStatus,
  DeliverySlotReservationStatus,
  FulfilmentAuditEventType,
  type FulfilmentConfiguration,
  type FulfilmentExecutionType,
  type FulfilmentLifecycleStatus,
  InventoryBatchStatus,
  OrderStatusActorType,
  Prisma,
  ReservationStatus,
  StockMovementType,
} from '../../generated/prisma/client';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';

export const DEFAULT_RESCHEDULE_POLICY = {
  maxReschedules: 2,
  minHoursBeforeSlot: 0,
  escalateAfterFailedAttempts: 2,
};

@Injectable()
export class FulfilmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(tx), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async lockOrderRowForUpdate(orderId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM customer_orders WHERE id = ${orderId}::uuid FOR UPDATE`;
  }

  async lockFulfilmentRowForUpdate(
    fulfilmentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$executeRaw`SELECT id FROM fulfilments WHERE id = ${fulfilmentId}::uuid FOR UPDATE`;
  }

  async lockSlotRowForUpdate(slotId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM delivery_slots WHERE id = ${slotId}::uuid FOR UPDATE`;
  }

  async lockAgentRowForUpdate(agentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM delivery_agents WHERE id = ${agentId}::uuid FOR UPDATE`;
  }

  async getOrCreateConfiguration(tx?: Prisma.TransactionClient): Promise<FulfilmentConfiguration> {
    const db = tx ?? this.prisma;
    const existing = await db.fulfilmentConfiguration.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      return existing;
    }

    const newId = randomUUID();
    const policyJson = JSON.stringify(DEFAULT_RESCHEDULE_POLICY);
    await db.$executeRaw`
      INSERT INTO fulfilment_configurations (
        id,
        is_active,
        sunday_preorder_enabled,
        preorder_timezone,
        preorder_cutoff_weekday,
        preorder_cutoff_time,
        preorder_prep_offset_days,
        max_delivery_attempts,
        allow_customer_reschedule,
        reschedule_policy,
        otp_expiry_minutes,
        max_otp_attempts,
        qr_expiry_minutes,
        created_at,
        updated_at
      )
      VALUES (
        ${newId}::uuid,
        true,
        false,
        'Asia/Kolkata',
        NULL,
        NULL,
        1,
        3,
        true,
        ${policyJson}::jsonb,
        30,
        5,
        120,
        NOW(),
        NOW()
      )
      ON CONFLICT (is_active) WHERE is_active = true DO NOTHING
    `;

    const created = await db.fulfilmentConfiguration.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    if (created) {
      return created;
    }

    throw new FulfilmentException(
      HttpStatus.SERVICE_UNAVAILABLE,
      FULFILMENT_ERROR_CODES.FULFILMENT_SERVICE_UNAVAILABLE,
      'Fulfilment configuration store is unavailable',
    );
  }

  async atomicReserveSlotCapacity(slotId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const updatedCount = await tx.$executeRaw`
      UPDATE delivery_slots
      SET booked_capacity = booked_capacity + 1,
          updated_at = NOW()
      WHERE id = ${slotId}::uuid
        AND is_active = true
        AND is_blackout = false
        AND booked_capacity < capacity
    `;
    return updatedCount === 1;
  }

  async atomicReleaseSlotCapacity(slotId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const updatedCount = await tx.$executeRaw`
      UPDATE delivery_slots
      SET booked_capacity = booked_capacity - 1,
          updated_at = NOW()
      WHERE id = ${slotId}::uuid
        AND booked_capacity > 0
    `;
    return updatedCount === 1;
  }

  async releaseActiveSlotReservationForFulfilment(
    params: {
      fulfilmentId: string;
      targetStatus: 'RELEASED' | 'EXPIRED' | 'CANCELLED' | 'CONSUMED';
      now: Date;
    },
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const activeRes = await tx.deliverySlotReservation.findFirst({
      where: {
        fulfilmentId: params.fulfilmentId,
        status: DeliverySlotReservationStatus.ACTIVE,
      },
    });
    if (!activeRes) {
      return false;
    }

    const updated = await tx.deliverySlotReservation.updateMany({
      where: {
        id: activeRes.id,
        status: DeliverySlotReservationStatus.ACTIVE,
      },
      data: {
        status: params.targetStatus,
        ...(params.targetStatus === 'CONSUMED'
          ? { consumedAt: params.now }
          : { releasedAt: params.now }),
      },
    });
    if (updated.count !== 1) {
      return false;
    }

    if (params.targetStatus !== 'CONSUMED') {
      await this.atomicReleaseSlotCapacity(activeRes.slotId, tx);
    }
    return true;
  }

  async atomicReserveInventoryForOrder(
    params: {
      orderId: string;
      warehouseId: string;
      items: Array<{
        id: string;
        productVariantId: string | null;
        skuSnapshot: string;
        quantity: number;
      }>;
      now: Date;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    // Check existing active or committed reservations so inventory is NEVER double-reserved
    const existingReservations = await tx.inventoryReservation.findMany({
      where: {
        customerOrderId: params.orderId,
        reservationStatus: { in: [ReservationStatus.ACTIVE, ReservationStatus.COMMITTED] },
      },
    });

    if (existingReservations.length > 0) {
      const reservedByVariant = new Map<string, number>();
      for (const r of existingReservations) {
        reservedByVariant.set(
          r.productVariantId,
          (reservedByVariant.get(r.productVariantId) ?? 0) + r.reservedQuantity,
        );
      }

      const allSatisfied = params.items.every(
        (item) =>
          item.productVariantId &&
          (reservedByVariant.get(item.productVariantId) ?? 0) >= item.quantity,
      );
      if (allSatisfied) {
        return;
      }
    }

    const alreadyReservedMap = new Map<string, number>();
    for (const r of existingReservations) {
      alreadyReservedMap.set(
        r.productVariantId,
        (alreadyReservedMap.get(r.productVariantId) ?? 0) + r.reservedQuantity,
      );
    }

    const todayDateOnly = new Date(
      Date.UTC(params.now.getUTCFullYear(), params.now.getUTCMonth(), params.now.getUTCDate()),
    );
    const expiresAt = new Date(params.now.getTime() + 7 * 24 * 60 * 60 * 1000);

    for (const item of params.items) {
      if (!item.productVariantId) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          `Order item ${item.skuSnapshot} lacks a linked product variant for stock verification`,
        );
      }

      const alreadyQty = alreadyReservedMap.get(item.productVariantId) ?? 0;
      let remainingNeeded = item.quantity - alreadyQty;
      if (remainingNeeded <= 0) {
        continue;
      }

      // Lock FEFO sellable balances & batches: exclude QUARANTINED, REJECTED, ON_HOLD, DEPLETED, unpassed, or expired batches
      const eligibleBalances = await tx.$queryRaw<
        Array<{
          balance_id: string;
          inventory_batch_id: string;
          on_hand_quantity: number;
          reserved_quantity: number;
        }>
      >`
        SELECT ibal.id AS balance_id,
               ibal.inventory_batch_id,
               ibal.on_hand_quantity,
               ibal.reserved_quantity
        FROM inventory_balances ibal
        INNER JOIN inventory_batches ibat ON ibat.id = ibal.inventory_batch_id
        WHERE ibal.product_variant_id = ${item.productVariantId}::uuid
          AND ibal.warehouse_id = ${params.warehouseId}::uuid
          AND ibat.batch_status = 'RELEASED'
          AND ibat.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
          AND (ibat.expiry_date IS NULL OR ibat.expiry_date >= ${todayDateOnly}::date)
          AND (ibal.on_hand_quantity - ibal.reserved_quantity) > 0
        ORDER BY ibat.expiry_date ASC NULLS LAST, ibat.received_date ASC
        FOR UPDATE OF ibal
      `;

      for (const bal of eligibleBalances) {
        if (remainingNeeded <= 0) {
          break;
        }
        const avail = bal.on_hand_quantity - bal.reserved_quantity;
        if (avail <= 0) {
          continue;
        }
        const take = Math.min(avail, remainingNeeded);

        const updated = await tx.$executeRaw`
          UPDATE inventory_balances
          SET reserved_quantity = reserved_quantity + ${take},
              updated_at = NOW()
          WHERE id = ${bal.balance_id}::uuid
            AND (on_hand_quantity - reserved_quantity) >= ${take}
        `;
        if (updated !== 1) {
          continue;
        }

        await tx.inventoryReservation.create({
          data: {
            productVariantId: item.productVariantId,
            inventoryBatchId: bal.inventory_batch_id,
            warehouseId: params.warehouseId,
            referenceType: 'ORDER_FULFILMENT',
            referenceId: params.orderId,
            customerOrderId: params.orderId,
            reservedQuantity: take,
            reservationStatus: ReservationStatus.ACTIVE,
            reservedAt: params.now,
            expiresAt,
          },
        });

        await tx.stockMovement.create({
          data: {
            productVariantId: item.productVariantId,
            warehouseId: params.warehouseId,
            inventoryBatchId: bal.inventory_batch_id,
            movementType: StockMovementType.RESERVATION,
            quantityChange: take,
            previousQuantity: bal.reserved_quantity,
            resultingQuantity: bal.reserved_quantity + take,
            referenceType: 'ORDER_FULFILMENT',
            referenceId: params.orderId,
            reason: 'Reserved stock for scheduled fulfilment (FEFO)',
          },
        });

        remainingNeeded -= take;
      }

      if (remainingNeeded > 0) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
          `Insufficient sellable inventory for SKU ${item.skuSnapshot} in selected warehouse`,
        );
      }
    }
  }

  async commitOrderInventoryOnce(
    params: { orderId: string; staffUserId?: string | null; now: Date },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const activeReservations = await tx.inventoryReservation.findMany({
      where: {
        customerOrderId: params.orderId,
        reservationStatus: ReservationStatus.ACTIVE,
      },
      orderBy: { reservedAt: 'asc' },
    });

    if (activeReservations.length === 0) {
      // Check if already committed previously — never deduct stock twice!
      const committedCount = await tx.inventoryReservation.count({
        where: {
          customerOrderId: params.orderId,
          reservationStatus: ReservationStatus.COMMITTED,
        },
      });
      if (committedCount > 0) {
        return;
      }
      return;
    }

    let staffProfileId: string | null = null;
    if (params.staffUserId) {
      const sp = await tx.staffProfile.findUnique({
        where: { userId: params.staffUserId },
        select: { id: true },
      });
      staffProfileId = sp?.id ?? null;
    }

    for (const res of activeReservations) {
      const claimed = await tx.inventoryReservation.updateMany({
        where: {
          id: res.id,
          reservationStatus: ReservationStatus.ACTIVE,
        },
        data: {
          reservationStatus: ReservationStatus.COMMITTED,
          releasedAt: params.now,
        },
      });
      if (claimed.count !== 1) {
        continue;
      }

      const balRows = await tx.$queryRaw<
        Array<{ id: string; on_hand_quantity: number; reserved_quantity: number }>
      >`
        SELECT id, on_hand_quantity, reserved_quantity
        FROM inventory_balances
        WHERE product_variant_id = ${res.productVariantId}::uuid
          AND warehouse_id = ${res.warehouseId}::uuid
          AND inventory_batch_id = ${res.inventoryBatchId}::uuid
        FOR UPDATE
      `;
      const bal = balRows[0];
      if (
        !bal ||
        bal.on_hand_quantity < res.reservedQuantity ||
        bal.reserved_quantity < res.reservedQuantity
      ) {
        throw new FulfilmentException(
          HttpStatus.CONFLICT,
          FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
          'Inventory balance state cannot satisfy packed stock deduction',
        );
      }

      await tx.inventoryBalance.update({
        where: { id: bal.id },
        data: {
          onHandQuantity: { decrement: res.reservedQuantity },
          reservedQuantity: { decrement: res.reservedQuantity },
        },
      });

      const batch = await tx.inventoryBatch.update({
        where: { id: res.inventoryBatchId },
        data: {
          currentBatchQuantity: { decrement: res.reservedQuantity },
        },
        select: { currentBatchQuantity: true },
      });

      if (batch.currentBatchQuantity <= 0) {
        await tx.inventoryBatch.update({
          where: { id: res.inventoryBatchId },
          data: { batchStatus: InventoryBatchStatus.DEPLETED },
        });
      }

      await tx.stockMovement.create({
        data: {
          productVariantId: res.productVariantId,
          warehouseId: res.warehouseId,
          inventoryBatchId: res.inventoryBatchId,
          movementType: StockMovementType.SALE,
          quantityChange: -res.reservedQuantity,
          previousQuantity: bal.on_hand_quantity,
          resultingQuantity: bal.on_hand_quantity - res.reservedQuantity,
          referenceType: 'ORDER_FULFILMENT',
          referenceId: params.orderId,
          reason: 'Committed stock upon fulfilment packing completion',
          performedByStaffId: staffProfileId,
        },
      });
    }
  }

  async atomicIncrementAgentLoad(agentId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const updatedCount = await tx.$executeRaw`
      UPDATE delivery_agents
      SET current_active_assignments = current_active_assignments + 1,
          updated_at = NOW()
      WHERE id = ${agentId}::uuid
        AND is_active = true
        AND is_available = true
        AND current_active_assignments < max_active_assignments
    `;
    return updatedCount === 1;
  }

  async atomicDecrementAgentLoad(agentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`
      UPDATE delivery_agents
      SET current_active_assignments = GREATEST(0, current_active_assignments - 1),
          updated_at = NOW()
      WHERE id = ${agentId}::uuid
    `;
  }

  async findEligibleAgentsForAutomaticAssignment(params: {
    deliveryZone: string;
    fulfilmentType: FulfilmentExecutionType;
    warehouseId: string;
    tx: Prisma.TransactionClient;
  }) {
    return params.tx.deliveryAgent.findMany({
      where: {
        isActive: true,
        isAvailable: true,
        supportedZones: { has: params.deliveryZone },
        supportedFulfilmentTypes: { has: params.fulfilmentType },
        OR: [{ warehouseId: params.warehouseId }, { warehouseId: null }],
      },
      orderBy: [{ currentActiveAssignments: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async closeActiveAssignmentForFulfilment(
    params: {
      fulfilmentId: string;
      targetStatus: DeliveryAssignmentStatus;
      now: Date;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const active = await tx.deliveryAssignment.findFirst({
      where: {
        fulfilmentId: params.fulfilmentId,
        status: {
          in: [
            DeliveryAssignmentStatus.ASSIGNED,
            DeliveryAssignmentStatus.ACCEPTED,
            DeliveryAssignmentStatus.OUT_FOR_DELIVERY,
          ],
        },
      },
    });
    if (!active) {
      return;
    }

    await tx.deliveryAssignment.update({
      where: { id: active.id },
      data: {
        status: params.targetStatus,
        ...(params.targetStatus === DeliveryAssignmentStatus.COMPLETED
          ? { completedAt: params.now }
          : { cancelledAt: params.now }),
      },
    });

    await this.atomicDecrementAgentLoad(active.agentId, tx);
  }

  async recordStatusHistory(
    params: {
      fulfilmentId: string;
      previousStatus: FulfilmentLifecycleStatus | null;
      newStatus: FulfilmentLifecycleStatus;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string;
      metadata?: Prisma.InputJsonValue;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.fulfilmentStatusHistory.create({
      data: {
        fulfilmentId: params.fulfilmentId,
        previousStatus: params.previousStatus,
        newStatus: params.newStatus,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
        metadata: params.metadata ?? Prisma.JsonNull,
      },
    });
  }

  async recordAuditEvent(
    params: {
      fulfilmentId?: string | null;
      orderId?: string | null;
      eventType: FulfilmentAuditEventType;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
      correlationId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.fulfilmentAuditEvent.create({
      data: {
        fulfilmentId: params.fulfilmentId ?? null,
        orderId: params.orderId ?? null,
        eventType: params.eventType,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
        correlationId: params.correlationId ?? null,
        metadata: params.metadata ?? Prisma.JsonNull,
      },
    });
  }
}
