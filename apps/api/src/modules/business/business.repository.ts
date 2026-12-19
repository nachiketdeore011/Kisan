import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  type BusinessAuditEventType,
  type BusinessCommerceConfiguration,
  BusinessMembershipRole,
  BusinessMembershipStatus,
  BusinessType,
  type BusinessVerificationStatus,
  OrderStatusActorType,
  Prisma,
  ReservationStatus,
} from '../../generated/prisma/client';
import { DEFAULT_BUSINESS_ALLOWED_MIMES } from './business-document.validator';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';

@Injectable()
export class BusinessRepository {
  constructor(private readonly prisma: PrismaService) {}

  async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(tx), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async resolveCustomerAccessibleBusiness(
    actor: { customerId: string; userId: string },
    requiredMembershipPermission?: string,
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    const owned = await db.businessProfile.findUnique({
      where: { customerId: actor.customerId },
      include: { defaultDeliveryAddress: true },
    });
    if (owned) {
      return {
        business: owned,
        isOwner: true,
        membership: null,
      };
    }

    const membership = await db.businessUserMembership.findFirst({
      where: {
        userId: actor.userId,
        membershipStatus: BusinessMembershipStatus.ACTIVE,
      },
      include: {
        businessProfile: {
          include: { defaultDeliveryAddress: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) {
      return null;
    }

    if (
      requiredMembershipPermission &&
      membership.membershipRole !== BusinessMembershipRole.OWNER &&
      !membership.grantedPermissions.includes('*') &&
      !membership.grantedPermissions.includes(requiredMembershipPermission)
    ) {
      throw new BusinessException(
        HttpStatus.FORBIDDEN,
        BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
        'Your business membership does not grant permission for this operation',
      );
    }

    return {
      business: membership.businessProfile,
      isOwner: membership.membershipRole === BusinessMembershipRole.OWNER,
      membership,
    };
  }

  async lockBusinessProfileForUpdate(
    businessProfileId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$executeRaw`SELECT id FROM business_profiles WHERE id = ${businessProfileId}::uuid FOR UPDATE`;
  }

  async lockPricingRuleScopeForUpdate(
    pricingTierId: string,
    productVariantId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$executeRaw`
      SELECT id FROM business_pricing_tiers WHERE id = ${pricingTierId}::uuid FOR UPDATE
    `;
    await tx.$executeRaw`
      SELECT id FROM product_variants WHERE id = ${productVariantId}::uuid FOR UPDATE
    `;
  }

  async getOrCreateCommerceConfiguration(
    tx?: Prisma.TransactionClient,
  ): Promise<BusinessCommerceConfiguration> {
    const db = tx ?? this.prisma;
    const existing = await db.businessCommerceConfiguration.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      return existing;
    }

    const newId = randomUUID();
    const mimesJson = JSON.stringify(DEFAULT_BUSINESS_ALLOWED_MIMES);
    await db.$executeRaw`
      INSERT INTO business_commerce_configurations (
        id,
        is_active,
        allow_retail_price_fallback_default,
        allowed_category_ids_global,
        max_document_size_bytes,
        allowed_document_mime_types,
        created_at,
        updated_at
      )
      VALUES (
        ${newId}::uuid,
        true,
        false,
        ARRAY[]::text[],
        5242880,
        ${mimesJson}::jsonb,
        NOW(),
        NOW()
      )
      ON CONFLICT (is_active) WHERE is_active = true DO NOTHING
    `;

    const created = await db.businessCommerceConfiguration.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    if (created) {
      return created;
    }

    throw new BusinessException(
      HttpStatus.SERVICE_UNAVAILABLE,
      BUSINESS_ERROR_CODES.BUSINESS_SERVICE_UNAVAILABLE,
      'Business commerce configuration store is unavailable',
    );
  }

  async resolveRequiredDocumentTypesForBusiness(
    params: {
      businessCategoryCode: string | null;
      businessType: BusinessType;
    },
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    if (params.businessCategoryCode) {
      const byCode = await db.businessCategoryConfig.findFirst({
        where: { code: params.businessCategoryCode, isActive: true },
      });
      if (byCode) {
        return byCode.requiredDocumentTypes;
      }
    }

    const byType = await db.businessCategoryConfig.findFirst({
      where: { businessType: params.businessType, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (byType) {
      return byType.requiredDocumentTypes;
    }

    return [];
  }

  async getSellableStockByVariantIds(
    variantIds: string[],
    now: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (variantIds.length === 0) {
      return result;
    }

    const db = tx ?? this.prisma;
    const todayDateOnly = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    const rows = await db.$queryRaw<Array<{ product_variant_id: string; available_qty: bigint }>>`
      SELECT ibal.product_variant_id,
             COALESCE(SUM(GREATEST(0, ibal.on_hand_quantity - ibal.reserved_quantity)), 0)::bigint AS available_qty
      FROM inventory_balances ibal
      INNER JOIN inventory_batches ibat ON ibat.id = ibal.inventory_batch_id
      INNER JOIN warehouses wh ON wh.id = ibal.warehouse_id
      WHERE ibal.product_variant_id = ANY(${variantIds}::uuid[])
        AND wh.status = 'ACTIVE'
        AND ibat.batch_status = 'RELEASED'
        AND ibat.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
        AND (ibat.expiry_date IS NULL OR ibat.expiry_date >= ${todayDateOnly}::date)
      GROUP BY ibal.product_variant_id
    `;

    for (const row of rows) {
      result.set(row.product_variant_id, Number(row.available_qty));
    }

    return result;
  }

  async reserveSellableStockForOrder(
    params: {
      orderId: string;
      items: Array<{ productVariantId: string; skuSnapshot: string; quantity: number }>;
      now: Date;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const todayDateOnly = new Date(
      Date.UTC(params.now.getUTCFullYear(), params.now.getUTCMonth(), params.now.getUTCDate()),
    );
    const expiresAt = new Date(params.now.getTime() + 7 * 24 * 60 * 60 * 1000);

    for (const item of params.items) {
      let remainingNeeded = item.quantity;
      const eligibleBalances = await tx.$queryRaw<
        Array<{
          balance_id: string;
          warehouse_id: string;
          inventory_batch_id: string;
          on_hand_quantity: number;
          reserved_quantity: number;
        }>
      >`
        SELECT ibal.id AS balance_id,
               ibal.warehouse_id,
               ibal.inventory_batch_id,
               ibal.on_hand_quantity,
               ibal.reserved_quantity
        FROM inventory_balances ibal
        INNER JOIN inventory_batches ibat ON ibat.id = ibal.inventory_batch_id
        INNER JOIN warehouses wh ON wh.id = ibal.warehouse_id
        WHERE ibal.product_variant_id = ${item.productVariantId}::uuid
          AND wh.status = 'ACTIVE'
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
            warehouseId: bal.warehouse_id,
            referenceType: 'B2B_ORDER',
            referenceId: params.orderId,
            customerOrderId: params.orderId,
            reservedQuantity: take,
            reservationStatus: ReservationStatus.ACTIVE,
            reservedAt: params.now,
            expiresAt,
          },
        });

        remainingNeeded -= take;
      }

      if (remainingNeeded > 0) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_INSUFFICIENT_STOCK,
          `Insufficient sellable stock for SKU ${item.skuSnapshot}`,
        );
      }
    }
  }

  async recordStatusHistory(
    params: {
      businessProfileId: string;
      previousStatus: BusinessVerificationStatus | null;
      newStatus: BusinessVerificationStatus;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.businessApplicationStatusHistory.create({
      data: {
        businessProfileId: params.businessProfileId,
        previousStatus: params.previousStatus,
        newStatus: params.newStatus,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
      },
    });
  }

  async recordPriceHistory(
    params: {
      variantPriceTierId: string;
      pricingTierId: string;
      productVariantId: string;
      previousPricePaise?: number | null;
      newPricePaise: number;
      previousMinQuantity?: number | null;
      previousMaxQuantity?: number | null;
      minQuantity: number;
      maxQuantity?: number | null;
      effectiveFrom: Date;
      action: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'DEACTIVATED' | 'UPDATED';
      changeReason: string;
      proposedByUserId: string;
      approvedByUserId?: string | null;
      approvedAt?: Date | null;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.businessPriceHistory.create({
      data: {
        variantPriceTierId: params.variantPriceTierId,
        pricingTierId: params.pricingTierId,
        productVariantId: params.productVariantId,
        previousPricePaise: params.previousPricePaise ?? null,
        newPricePaise: params.newPricePaise,
        previousMinQuantity: params.previousMinQuantity ?? null,
        previousMaxQuantity: params.previousMaxQuantity ?? null,
        minQuantity: params.minQuantity,
        maxQuantity: params.maxQuantity ?? null,
        effectiveFrom: params.effectiveFrom,
        action: params.action,
        changeReason: params.changeReason,
        proposedByUserId: params.proposedByUserId,
        approvedByUserId: params.approvedByUserId ?? null,
        approvedAt: params.approvedAt ?? null,
      },
    });
  }

  async recordAuditEvent(
    params: {
      businessProfileId?: string | null;
      orderId?: string | null;
      pricingTierId?: string | null;
      variantPriceTierId?: string | null;
      documentId?: string | null;
      eventType: BusinessAuditEventType;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
      correlationId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.businessAuditEvent.create({
      data: {
        businessProfileId: params.businessProfileId ?? null,
        orderId: params.orderId ?? null,
        pricingTierId: params.pricingTierId ?? null,
        variantPriceTierId: params.variantPriceTierId ?? null,
        documentId: params.documentId ?? null,
        eventType: params.eventType,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
        correlationId: params.correlationId ?? null,
        metadata: params.metadata ?? undefined,
      },
    });
  }
}
