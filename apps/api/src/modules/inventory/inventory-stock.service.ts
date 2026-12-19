import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  InventoryBatchStatus,
  type Prisma,
  ReservationStatus,
  StockMovementType,
} from '../../generated/prisma/client';
import { INVENTORY_ERROR_CODES } from './inventory-errors';

interface LockedBalanceRow {
  balance_id: string;
  inventory_batch_id: string;
  warehouse_id: string;
  on_hand_quantity: number;
  reserved_quantity: number;
  expiry_date: Date | null;
  received_date: Date;
}

export interface ReserveItemRequest {
  productVariantId: string;
  quantity: number;
}

@Injectable()
export class InventoryStockService {
  constructor(private readonly prisma: PrismaService) {}

  async getAvailableQuantityByVariants(
    variantIds: string[],
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, number>> {
    const db = tx ?? this.prisma;
    const map = new Map<string, number>();
    if (variantIds.length === 0) {
      return map;
    }

    const rows = await db.$queryRaw<
      Array<{ product_variant_id: string; available_quantity: bigint | number }>
    >`
      SELECT
        ib.product_variant_id,
        COALESCE(SUM(GREATEST(ib.on_hand_quantity - ib.reserved_quantity, 0)), 0)::bigint AS available_quantity
      FROM inventory_balances ib
      INNER JOIN inventory_batches b ON b.id = ib.inventory_batch_id
      WHERE ib.product_variant_id = ANY(${variantIds}::uuid[])
        AND b.batch_status = 'RELEASED'
        AND b.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
        AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)
      GROUP BY ib.product_variant_id
    `;

    for (const row of rows) {
      map.set(row.product_variant_id, Number(row.available_quantity));
    }
    return map;
  }

  /**
   * Allocates and reserves stock atomically inside an existing DB transaction using
   * FEFO (earliest non-null expiry_date first) with FIFO fallback (received_date ASC).
   * Row-level FOR UPDATE locks guarantee zero overselling under concurrent checkouts.
   */
  async allocateAndReserveFefoTx(
    tx: Prisma.TransactionClient,
    params: {
      items: ReserveItemRequest[];
      referenceType: string;
      referenceId: string;
      customerOrderId?: string;
      expiresAt: Date;
      performedByStaffId?: string;
    },
  ): Promise<Array<{ reservationId: string; productVariantId: string; inventoryBatchId: string; warehouseId: string; reservedQuantity: number }>> {
    const sortedItems = [...params.items].sort((a, b) =>
      a.productVariantId.localeCompare(b.productVariantId),
    );
    const createdReservations: Array<{
      reservationId: string;
      productVariantId: string;
      inventoryBatchId: string;
      warehouseId: string;
      reservedQuantity: number;
    }> = [];

    for (const item of sortedItems) {
      if (item.quantity <= 0) {
        continue;
      }

      const candidates = await tx.$queryRaw<LockedBalanceRow[]>`
        SELECT
          ib.id AS balance_id,
          ib.inventory_batch_id,
          ib.warehouse_id,
          ib.on_hand_quantity,
          ib.reserved_quantity,
          b.expiry_date,
          b.received_date
        FROM inventory_balances ib
        INNER JOIN inventory_batches b ON b.id = ib.inventory_batch_id
        WHERE ib.product_variant_id = ${item.productVariantId}::uuid
          AND b.batch_status = 'RELEASED'
          AND b.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
          AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)
          AND (ib.on_hand_quantity - ib.reserved_quantity) > 0
        ORDER BY b.expiry_date ASC NULLS LAST, b.received_date ASC, ib.id ASC
        FOR UPDATE OF ib
      `;

      let remaining = item.quantity;
      const totalAvailable = candidates.reduce(
        (sum, c) => sum + Math.max(0, c.on_hand_quantity - c.reserved_quantity),
        0,
      );

      if (totalAvailable < remaining) {
        throw new AppException(
          `Insufficient sellable stock for variant ${item.productVariantId}`,
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_INSUFFICIENT_STOCK,
        );
      }

      for (const candidate of candidates) {
        if (remaining <= 0) {
          break;
        }
        const avail = candidate.on_hand_quantity - candidate.reserved_quantity;
        if (avail <= 0) {
          continue;
        }
        const take = Math.min(avail, remaining);
        remaining -= take;

        await tx.inventoryBalance.update({
          where: { id: candidate.balance_id },
          data: { reservedQuantity: { increment: take } },
        });

        const reservation = await tx.inventoryReservation.create({
          data: {
            productVariantId: item.productVariantId,
            inventoryBatchId: candidate.inventory_batch_id,
            warehouseId: candidate.warehouse_id,
            referenceType: params.referenceType,
            referenceId: params.referenceId,
            customerOrderId: params.customerOrderId ?? null,
            reservedQuantity: take,
            reservationStatus: ReservationStatus.ACTIVE,
            expiresAt: params.expiresAt,
          },
        });

        await tx.stockMovement.create({
          data: {
            productVariantId: item.productVariantId,
            warehouseId: candidate.warehouse_id,
            inventoryBatchId: candidate.inventory_batch_id,
            movementType: StockMovementType.RESERVATION,
            quantityChange: -take,
            previousQuantity: avail,
            resultingQuantity: avail - take,
            referenceType: params.referenceType,
            referenceId: params.referenceId,
            reason: `FEFO reservation for ${params.referenceType}`,
            performedByStaffId: params.performedByStaffId ?? null,
          },
        });

        createdReservations.push({
          reservationId: reservation.id,
          productVariantId: item.productVariantId,
          inventoryBatchId: candidate.inventory_batch_id,
          warehouseId: candidate.warehouse_id,
          reservedQuantity: take,
        });
      }
    }

    return createdReservations;
  }

  async commitOrderReservationsTx(
    tx: Prisma.TransactionClient,
    customerOrderId: string,
    reason = 'Order payment verified and confirmed',
  ): Promise<number> {
    const activeReservations = await tx.inventoryReservation.findMany({
      where: { customerOrderId, reservationStatus: ReservationStatus.ACTIVE },
      orderBy: { id: 'asc' },
    });

    for (const res of activeReservations) {
      const balance = await tx.inventoryBalance.findUnique({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: res.productVariantId,
            warehouseId: res.warehouseId,
            inventoryBatchId: res.inventoryBatchId,
          },
        },
      });
      if (!balance) {
        continue;
      }

      const newOnHand = balance.onHandQuantity - res.reservedQuantity;
      const newReserved = balance.reservedQuantity - res.reservedQuantity;
      if (newOnHand < 0 || newReserved < 0) {
        throw new AppException(
          'Negative stock state detected while committing order reservation',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_NEGATIVE_STOCK_PREVENTED,
        );
      }

      await tx.inventoryBalance.update({
        where: { id: balance.id },
        data: { onHandQuantity: newOnHand, reservedQuantity: newReserved },
      });

      const batch = await tx.inventoryBatch.findUnique({ where: { id: res.inventoryBatchId } });
      if (batch) {
        const nextBatchQty = Math.max(0, batch.currentBatchQuantity - res.reservedQuantity);
        await tx.inventoryBatch.update({
          where: { id: batch.id },
          data: {
            currentBatchQuantity: nextBatchQty,
            ...(nextBatchQty === 0 && batch.batchStatus === InventoryBatchStatus.RELEASED
              ? { batchStatus: InventoryBatchStatus.DEPLETED }
              : {}),
          },
        });
      }

      await tx.inventoryReservation.update({
        where: { id: res.id },
        data: { reservationStatus: ReservationStatus.COMMITTED },
      });

      await tx.stockMovement.create({
        data: {
          productVariantId: res.productVariantId,
          warehouseId: res.warehouseId,
          inventoryBatchId: res.inventoryBatchId,
          movementType: StockMovementType.SALE,
          quantityChange: -res.reservedQuantity,
          previousQuantity: balance.onHandQuantity,
          resultingQuantity: newOnHand,
          referenceType: 'CUSTOMER_ORDER',
          referenceId: customerOrderId,
          reason,
        },
      });
    }

    return activeReservations.length;
  }

  async releaseOrderReservationsTx(
    tx: Prisma.TransactionClient,
    customerOrderId: string,
    targetStatus: ReservationStatus = ReservationStatus.RELEASED,
    reason = 'Order cancelled or payment expired',
  ): Promise<number> {
    const activeReservations = await tx.inventoryReservation.findMany({
      where: { customerOrderId, reservationStatus: ReservationStatus.ACTIVE },
      orderBy: { id: 'asc' },
    });

    const now = new Date();
    for (const res of activeReservations) {
      const balance = await tx.inventoryBalance.findUnique({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: res.productVariantId,
            warehouseId: res.warehouseId,
            inventoryBatchId: res.inventoryBatchId,
          },
        },
      });

      if (balance) {
        const nextReserved = Math.max(0, balance.reservedQuantity - res.reservedQuantity);
        await tx.inventoryBalance.update({
          where: { id: balance.id },
          data: { reservedQuantity: nextReserved },
        });
        await tx.stockMovement.create({
          data: {
            productVariantId: res.productVariantId,
            warehouseId: res.warehouseId,
            inventoryBatchId: res.inventoryBatchId,
            movementType:
              targetStatus === ReservationStatus.CANCELLED
                ? StockMovementType.CANCELLATION
                : StockMovementType.RESERVATION_RELEASE,
            quantityChange: res.reservedQuantity,
            previousQuantity: balance.onHandQuantity - balance.reservedQuantity,
            resultingQuantity: balance.onHandQuantity - nextReserved,
            referenceType: 'CUSTOMER_ORDER',
            referenceId: customerOrderId,
            reason,
          },
        });
      }

      await tx.inventoryReservation.update({
        where: { id: res.id },
        data: { reservationStatus: targetStatus, releasedAt: now },
      });
    }

    return activeReservations.length;
  }

  async sweepExpiredReservations(batchSize = 50): Promise<number> {
    const now = new Date();
    const expired = await this.prisma.inventoryReservation.findMany({
      where: {
        reservationStatus: ReservationStatus.ACTIVE,
        expiresAt: { lte: now },
      },
      select: { id: true, customerOrderId: true },
      take: batchSize,
    });

    let released = 0;
    const processedOrders = new Set<string>();
    for (const row of expired) {
      if (row.customerOrderId) {
        if (processedOrders.has(row.customerOrderId)) {
          continue;
        }
        processedOrders.add(row.customerOrderId);
        await this.prisma.$transaction(async (tx) => {
          released += await this.releaseOrderReservationsTx(
            tx,
            row.customerOrderId!,
            ReservationStatus.EXPIRED,
            'Reservation expired before payment completion',
          );
        });
      } else {
        await this.prisma.$transaction(async (tx) => {
          const r = await tx.inventoryReservation.findUnique({ where: { id: row.id } });
          if (!r || r.reservationStatus !== ReservationStatus.ACTIVE) {
            return;
          }
          const bal = await tx.inventoryBalance.findUnique({
            where: {
              productVariantId_warehouseId_inventoryBatchId: {
                productVariantId: r.productVariantId,
                warehouseId: r.warehouseId,
                inventoryBatchId: r.inventoryBatchId,
              },
            },
          });
          if (bal) {
            await tx.inventoryBalance.update({
              where: { id: bal.id },
              data: { reservedQuantity: Math.max(0, bal.reservedQuantity - r.reservedQuantity) },
            });
          }
          await tx.inventoryReservation.update({
            where: { id: r.id },
            data: { reservationStatus: ReservationStatus.EXPIRED, releasedAt: now },
          });
          released += 1;
        });
      }
    }
    return released;
  }
}
