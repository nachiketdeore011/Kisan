import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  InventoryAlertStatus,
  InventoryBatchStatus,
  OrderChannel,
  OrderFulfilmentStatus,
  OrderStatus,
  PromotionUsageStatus,
  RefundStatus,
} from '../../generated/prisma/client';

const CONFIRMED_SALES_STATUSES: OrderStatus[] = [
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
  OrderStatus.PACKED,
  OrderStatus.READY_FOR_PICKUP,
  OrderStatus.DISPATCHED,
  OrderStatus.DELIVERED,
  OrderStatus.COMPLETED,
];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function resolveIstDateRange(
  preset = '30d',
  customFrom?: string,
  customTo?: string,
  now = new Date(),
): { from: Date; to: Date; periodKey: string } {
  if (customFrom && customTo) {
    return {
      from: new Date(customFrom),
      to: new Date(customTo),
      periodKey: `custom:${customFrom.slice(0, 10)}_${customTo.slice(0, 10)}`,
    };
  }

  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const startOfIstTodayUtc = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS,
  );

  switch (preset) {
    case 'today':
      return { from: startOfIstTodayUtc, to: now, periodKey: 'today' };
    case 'yesterday':
      return {
        from: new Date(startOfIstTodayUtc.getTime() - 86_400_000),
        to: startOfIstTodayUtc,
        periodKey: 'yesterday',
      };
    case '7d':
      return {
        from: new Date(startOfIstTodayUtc.getTime() - 7 * 86_400_000),
        to: now,
        periodKey: '7d',
      };
    case '90d':
      return {
        from: new Date(startOfIstTodayUtc.getTime() - 90 * 86_400_000),
        to: now,
        periodKey: '90d',
      };
    case 'this_month': {
      const mStart = new Date(
        Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1) - IST_OFFSET_MS,
      );
      return { from: mStart, to: now, periodKey: 'this_month' };
    }
    case 'prev_month': {
      const thisMonthStart = new Date(
        Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1) - IST_OFFSET_MS,
      );
      const prevMonthStart = new Date(
        Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - 1, 1) - IST_OFFSET_MS,
      );
      return { from: prevMonthStart, to: thisMonthStart, periodKey: 'prev_month' };
    }
    case 'fy': {
      // Indian Financial Year: April 1 (IST) to March 31
      const fyYear =
        istNow.getUTCMonth() >= 3 ? istNow.getUTCFullYear() : istNow.getUTCFullYear() - 1;
      const fyStart = new Date(Date.UTC(fyYear, 3, 1) - IST_OFFSET_MS);
      return { from: fyStart, to: now, periodKey: `FY${fyYear}-${String(fyYear + 1).slice(-2)}` };
    }
    default:
      return {
        from: new Date(startOfIstTodayUtc.getTime() - 30 * 86_400_000),
        to: now,
        periodKey: '30d',
      };
  }
}

export function calculateNetSalesPaise(confirmedGrossPaise: number, processedRefundsPaise: number): number {
  return Math.max(0, confirmedGrossPaise - processedRefundsPaise);
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private assertPermission(actor: AuthenticatedActor, permission: string): void {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        'ANALYTICS_PERMISSION_DENIED',
      );
    }
  }

  async getOverview(
    actor: AuthenticatedActor,
    params: { period?: string; from?: string; to?: string; channel?: 'B2C' | 'B2B' },
  ) {
    this.assertPermission(actor, 'analytics.read');
    const range = resolveIstDateRange(params.period, params.from, params.to);
    const channelFilter =
      params.channel === 'B2B'
        ? OrderChannel.B2B
        : params.channel === 'B2C'
          ? OrderChannel.B2C
          : undefined;

    const baseOrderWhere = {
      createdAt: { gte: range.from, lte: range.to },
      ...(channelFilter ? { orderChannel: channelFilter } : {}),
    };

    const [allOrders, confirmedAgg, refundAgg, statusGroups, channelGroups] = await Promise.all([
      this.prisma.customerOrder.count({ where: baseOrderWhere }),
      this.prisma.customerOrder.aggregate({
        where: { ...baseOrderWhere, orderStatus: { in: CONFIRMED_SALES_STATUSES } },
        _count: { _all: true },
        _sum: {
          productSubtotalPaise: true,
          discountAmountPaise: true,
          taxAmountPaise: true,
          deliveryFeePaise: true,
          totalPayablePaise: true,
        },
      }),
      this.prisma.refund.aggregate({
        where: {
          status: RefundStatus.PROCESSED,
          completedAt: { gte: range.from, lte: range.to },
        },
        _sum: { amountPaise: true },
        _count: { _all: true },
      }),
      this.prisma.customerOrder.groupBy({
        by: ['orderStatus'],
        where: baseOrderWhere,
        _count: { _all: true },
      }),
      this.prisma.customerOrder.groupBy({
        by: ['orderChannel'],
        where: { ...baseOrderWhere, orderStatus: { in: CONFIRMED_SALES_STATUSES } },
        _count: { _all: true },
        _sum: { totalPayablePaise: true },
      }),
    ]);

    const confirmedCount = confirmedAgg._count._all;
    const confirmedSalesPaise = confirmedAgg._sum.totalPayablePaise ?? 0;
    const processedRefundsPaise = refundAgg._sum.amountPaise ?? 0;
    const netSalesPaise = calculateNetSalesPaise(confirmedSalesPaise, processedRefundsPaise);

    return {
      periodKey: range.periodKey,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      timezone: 'Asia/Kolkata',
      calculatedAt: new Date().toISOString(),
      sales: {
        totalOrders: allOrders,
        confirmedOrders: confirmedCount,
        confirmedSalesPaise,
        grossSubtotalPaise: confirmedAgg._sum.productSubtotalPaise ?? 0,
        discountsGrantedPaise: confirmedAgg._sum.discountAmountPaise ?? 0,
        taxCollectedPaise: confirmedAgg._sum.taxAmountPaise ?? 0,
        deliveryChargesPaise: confirmedAgg._sum.deliveryFeePaise ?? 0,
        processedRefundsPaise,
        processedRefundCount: refundAgg._count._all,
        netSalesPaise,
        averageOrderValuePaise:
          confirmedCount > 0 ? Math.round(confirmedSalesPaise / confirmedCount) : 0,
      },
      ordersByStatus: statusGroups.map((g) => ({ status: g.orderStatus, count: g._count._all })),
      businessSegments: channelGroups.map((g) => ({
        channel: g.orderChannel,
        confirmedOrders: g._count._all,
        confirmedSalesPaise: g._sum.totalPayablePaise ?? 0,
      })),
    };
  }

  async getProductsReport(actor: AuthenticatedActor, params: { period?: string; from?: string; to?: string }) {
    this.assertPermission(actor, 'analytics.sales.read');
    const range = resolveIstDateRange(params.period, params.from, params.to);

    const rows = await this.prisma.orderItem.groupBy({
      by: ['skuSnapshot', 'productNameSnapshot', 'variantNameSnapshot'],
      where: {
        order: {
          createdAt: { gte: range.from, lte: range.to },
          orderStatus: { in: CONFIRMED_SALES_STATUSES },
        },
      },
      _sum: { quantity: true, finalLineTotalPaise: true },
      orderBy: { _sum: { finalLineTotalPaise: 'desc' } },
      take: 50,
    });

    return {
      periodKey: range.periodKey,
      items: rows.map((r) => ({
        sku: r.skuSnapshot,
        productName: r.productNameSnapshot,
        variantName: r.variantNameSnapshot,
        unitsSold: r._sum.quantity ?? 0,
        revenuePaise: r._sum.finalLineTotalPaise ?? 0,
      })),
    };
  }

  async getCustomersReport(actor: AuthenticatedActor, params: { period?: string; from?: string; to?: string }) {
    this.assertPermission(actor, 'analytics.customers.read');
    const range = resolveIstDateRange(params.period, params.from, params.to);

    const [newCustomers, orderGroups] = await Promise.all([
      this.prisma.customerProfile.count({
        where: { createdAt: { gte: range.from, lte: range.to } },
      }),
      this.prisma.customerOrder.groupBy({
        by: ['customerId'],
        where: {
          customerId: { not: null },
          orderStatus: { in: CONFIRMED_SALES_STATUSES },
          createdAt: { gte: range.from, lte: range.to },
        },
        _count: { _all: true },
      }),
    ]);

    const activeCustomers = orderGroups.length;
    const repeatCustomers = orderGroups.filter((g) => g._count._all >= 2).length;
    return {
      periodKey: range.periodKey,
      newCustomers,
      activeOrderingCustomers: activeCustomers,
      repeatCustomers,
      repeatPurchaseRatePct:
        activeCustomers > 0 ? Math.round((repeatCustomers / activeCustomers) * 1000) / 10 : 0,
    };
  }

  async getInventoryReport(actor: AuthenticatedActor) {
    this.assertPermission(actor, 'analytics.inventory.read');
    const [balanceAgg, openAlerts, batchGroups] = await Promise.all([
      this.prisma.inventoryBalance.aggregate({
        _sum: { onHandQuantity: true, reservedQuantity: true },
      }),
      this.prisma.inventoryAlert.count({ where: { alertStatus: InventoryAlertStatus.OPEN } }),
      this.prisma.inventoryBatch.groupBy({
        by: ['batchStatus'],
        _sum: { currentBatchQuantity: true },
        _count: { _all: true },
      }),
    ]);
    const onHand = balanceAgg._sum.onHandQuantity ?? 0;
    const reserved = balanceAgg._sum.reservedQuantity ?? 0;
    return {
      onHandUnits: onHand,
      reservedUnits: reserved,
      availableUnits: Math.max(0, onHand - reserved),
      quarantinedBatches:
        batchGroups.find((b) => b.batchStatus === InventoryBatchStatus.QUARANTINED)?._count._all ?? 0,
      openAlerts,
      byBatchStatus: batchGroups.map((b) => ({
        status: b.batchStatus,
        batchCount: b._count._all,
        units: b._sum.currentBatchQuantity ?? 0,
      })),
    };
  }

  async getPromotionsReport(actor: AuthenticatedActor, params: { period?: string; from?: string; to?: string }) {
    this.assertPermission(actor, 'analytics.read');
    const range = resolveIstDateRange(params.period, params.from, params.to);
    const agg = await this.prisma.promotionUsage.aggregate({
      where: {
        usageStatus: PromotionUsageStatus.CONSUMED,
        consumedAt: { gte: range.from, lte: range.to },
      },
      _count: { _all: true },
      _sum: { discountAmountPaise: true },
    });
    return {
      periodKey: range.periodKey,
      consumedRedemptions: agg._count._all,
      totalDiscountGrantedPaise: agg._sum.discountAmountPaise ?? 0,
    };
  }

  async getFulfilmentReport(actor: AuthenticatedActor, params: { period?: string; from?: string; to?: string }) {
    this.assertPermission(actor, 'analytics.read');
    const range = resolveIstDateRange(params.period, params.from, params.to);
    const groups = await this.prisma.orderFulfilment.groupBy({
      by: ['fulfilmentType', 'fulfilmentStatus'],
      where: { createdAt: { gte: range.from, lte: range.to } },
      _count: { _all: true },
    });
    return {
      periodKey: range.periodKey,
      deliveredCount: groups
        .filter((g) => g.fulfilmentStatus === OrderFulfilmentStatus.DELIVERED)
        .reduce((s, g) => s + g._count._all, 0),
      pickedUpCount: groups
        .filter((g) => g.fulfilmentStatus === OrderFulfilmentStatus.PICKED_UP)
        .reduce((s, g) => s + g._count._all, 0),
      breakdown: groups.map((g) => ({
        type: g.fulfilmentType,
        status: g.fulfilmentStatus,
        count: g._count._all,
      })),
    };
  }

  async exportSummaryCsv(actor: AuthenticatedActor, params: { period?: string; from?: string; to?: string }) {
    this.assertPermission(actor, 'analytics.export');
    const overview = await this.getOverview(actor, params);
    const lines = [
      'Metric,Value',
      `Period,${overview.periodKey}`,
      `From,${overview.from}`,
      `To,${overview.to}`,
      `GeneratedAt,${overview.calculatedAt}`,
      `TotalOrders,${overview.sales.totalOrders}`,
      `ConfirmedOrders,${overview.sales.confirmedOrders}`,
      `ConfirmedSalesPaise,${overview.sales.confirmedSalesPaise}`,
      `DiscountsGrantedPaise,${overview.sales.discountsGrantedPaise}`,
      `ProcessedRefundsPaise,${overview.sales.processedRefundsPaise}`,
      `NetSalesPaise,${overview.sales.netSalesPaise}`,
      `AverageOrderValuePaise,${overview.sales.averageOrderValuePaise}`,
    ];
    return {
      filename: `analytics-${overview.periodKey}.csv`,
      mimeType: 'text/csv',
      content: lines.join('\n'),
    };
  }
}
