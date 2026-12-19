import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  OrderStatus,
  ProductStatus,
  PublicationStatus,
  RoleCode,
} from '../../generated/prisma/client';
import { InventoryStockService } from '../inventory/inventory-stock.service';

const CONFIRMED_DEMAND_STATUSES: OrderStatus[] = [
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
  OrderStatus.PACKED,
  OrderStatus.READY_FOR_PICKUP,
  OrderStatus.DISPATCHED,
  OrderStatus.DELIVERED,
  OrderStatus.COMPLETED,
];

export function computeForecastMetrics(actual: number[], predicted: number[]) {
  if (actual.length === 0 || actual.length !== predicted.length) {
    return { mae: null, rmse: null, wape: null };
  }
  let absErrSum = 0;
  let sqErrSum = 0;
  let actualSum = 0;
  for (let i = 0; i < actual.length; i++) {
    const a = actual[i] ?? 0;
    const p = predicted[i] ?? 0;
    const err = a - p;
    absErrSum += Math.abs(err);
    sqErrSum += err * err;
    actualSum += a;
  }
  const mae = Math.round((absErrSum / actual.length) * 10000) / 10000;
  const rmse = Math.round(Math.sqrt(sqErrSum / actual.length) * 10000) / 10000;
  const wape = actualSum > 0 ? Math.round((absErrSum / actualSum) * 10000) / 100 : null;
  return { mae, rmse, wape };
}

export function forecastWeightedMovingAverage(dailyCounts: number[], horizonDays: number) {
  if (dailyCounts.length === 0) {
    return { forecastedQty: 0, lowerBoundQty: 0, upperBoundQty: 0, dailyMean: 0 };
  }
  const recent = dailyCounts.slice(-14);
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < recent.length; i++) {
    const w = i + 1;
    weightedSum += (recent[i] ?? 0) * w;
    weightTotal += w;
  }
  const dailyMean = weightTotal > 0 ? weightedSum / weightTotal : 0;
  const variance =
    recent.reduce((acc, v) => acc + (v - dailyMean) ** 2, 0) / Math.max(1, recent.length);
  const stdDev = Math.sqrt(variance);
  const forecastedQty = Math.max(0, Math.round(dailyMean * horizonDays * 100) / 100);
  const margin = stdDev * Math.sqrt(horizonDays);
  return {
    dailyMean,
    forecastedQty,
    lowerBoundQty: Math.max(0, Math.round((forecastedQty - margin) * 100) / 100),
    upperBoundQty: Math.round((forecastedQty + margin) * 100) / 100,
  };
}

@Injectable()
export class RecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryStock: InventoryStockService,
  ) {}

  private async mapPublishedProducts(productIds: string[]) {
    if (productIds.length === 0) return [];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        category: { isActive: true, isVisible: true },
      },
      include: {
        category: { select: { name: true, slug: true } },
        variants: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { sellingPricePaise: 'asc' },
        },
      },
    });
    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(
      products.flatMap((p) => p.variants.map((v) => v.id)),
    );
    return products.map((p) => {
      const inStock = p.variants.some((v) => (stockMap.get(v.id) ?? 0) > 0);
      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        shortDescription: p.shortDescription,
        category: p.category,
        minPricePaise: p.variants[0]?.sellingPricePaise ?? null,
        inStock,
      };
    });
  }

  async getHomeRecommendations() {
    const featured = await this.prisma.product.findMany({
      where: {
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        isFeatured: true,
      },
      select: { id: true },
      take: 4,
    });
    const items = await this.mapPublishedProducts(featured.map((p) => p.id));
    if (items.length > 0) {
      return { strategy: 'FEATURED_CATALOGUE', items };
    }
    const latest = await this.prisma.product.findMany({
      where: { productStatus: ProductStatus.ACTIVE, publicationStatus: PublicationStatus.PUBLISHED },
      orderBy: { publishedAt: 'desc' },
      select: { id: true },
      take: 4,
    });
    return { strategy: 'NEWEST_FALLBACK', items: await this.mapPublishedProducts(latest.map((p) => p.id)) };
  }

  async getRelatedProducts(productId: string) {
    const base = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { categoryId: true },
    });
    if (!base) return { strategy: 'CATEGORY_AFFINITY', items: [] };
    const peers = await this.prisma.product.findMany({
      where: {
        id: { not: productId },
        categoryId: base.categoryId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
      select: { id: true },
      take: 6,
    });
    return { strategy: 'CATEGORY_AFFINITY', items: await this.mapPublishedProducts(peers.map((p) => p.id)) };
  }

  async getFrequentlyBoughtTogether(productId: string) {
    const orders = await this.prisma.orderItem.findMany({
      where: {
        productVariant: { productId },
        order: { orderStatus: { in: CONFIRMED_DEMAND_STATUSES } },
      },
      select: { orderId: true },
      take: 100,
    });
    const orderIds = Array.from(new Set(orders.map((o) => o.orderId)));
    if (orderIds.length === 0) {
      return this.getRelatedProducts(productId);
    }

    const coItems = await this.prisma.orderItem.findMany({
      where: {
        orderId: { in: orderIds },
        productVariant: { productId: { not: productId } },
      },
      include: { productVariant: { select: { productId: true } } },
    });
    const counts = new Map<string, number>();
    for (const item of coItems) {
      const pid = item.productVariant?.productId;
      if (pid) counts.set(pid, (counts.get(pid) ?? 0) + item.quantity);
    }
    const topIds = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([id]) => id);
    return {
      strategy: topIds.length > 0 ? 'CO_PURCHASE' : 'CATEGORY_FALLBACK',
      items: await this.mapPublishedProducts(topIds),
    };
  }

  async getPersonalized(actor: AuthenticatedActor) {
    if (actor.kind !== 'CUSTOMER') {
      return this.getHomeRecommendations();
    }
    const viewed = await this.prisma.recentlyViewedProduct.findMany({
      where: { customerId: actor.customerId },
      orderBy: { viewedAt: 'desc' },
      take: 4,
      select: { productId: true },
    });
    if (viewed.length === 0) {
      return this.getHomeRecommendations();
    }
    return {
      strategy: 'RECENTLY_VIEWED',
      items: await this.mapPublishedProducts(viewed.map((v) => v.productId)),
    };
  }

  // Advisory Demand Forecasting
  private assertForecastPermission(actor: AuthenticatedActor, permission: string): void {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        'FORECASTING_PERMISSION_DENIED',
      );
    }
  }

  async runForecast(actor: AuthenticatedActor, horizonDays = 14, lookbackDays = 60) {
    this.assertForecastPermission(actor, 'ai.forecasting.manage');
    const safeHorizon = Math.max(7, Math.min(90, horizonDays));
    const safeLookback = Math.max(14, Math.min(365, lookbackDays));
    const since = new Date(Date.now() - safeLookback * 86_400_000);

    const variants = await this.prisma.productVariant.findMany({
      where: { isActive: true },
      select: { id: true, productId: true, sku: true },
    });
    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(
      variants.map((v) => v.id),
    );

    const salesRows = await this.prisma.orderItem.findMany({
      where: {
        order: {
          createdAt: { gte: since },
          orderStatus: { in: CONFIRMED_DEMAND_STATUSES },
        },
      },
      select: {
        productVariantId: true,
        quantity: true,
        order: { select: { createdAt: true } },
      },
    });

    const dailyByVariant = new Map<string, Map<string, number>>();
    for (const row of salesRows) {
      if (!row.productVariantId) continue;
      const dayKey = row.order.createdAt.toISOString().slice(0, 10);
      const vMap = dailyByVariant.get(row.productVariantId) ?? new Map<string, number>();
      vMap.set(dayKey, (vMap.get(dayKey) ?? 0) + row.quantity);
      dailyByVariant.set(row.productVariantId, vMap);
    }

    const totalObs = salesRows.length;
    const dataQuality = totalObs >= 30 ? 'SUFFICIENT' : totalObs >= 5 ? 'MODERATE' : 'LOW_DATA';
    const actualAll: number[] = [];
    const predAll: number[] = [];

    const results = variants.map((v) => {
      const dayMap = dailyByVariant.get(v.id) ?? new Map<string, number>();
      const series = Array.from(dayMap.values());
      const historicalUnits = series.reduce((s, n) => s + n, 0);
      const fc = forecastWeightedMovingAverage(series, safeHorizon);

      // Simple 1-step holdout backtest where at least 2 observations exist
      if (series.length >= 2) {
        const train = series.slice(0, -1);
        const holdout = series[series.length - 1] ?? 0;
        const bt = forecastWeightedMovingAverage(train, 1);
        actualAll.push(holdout);
        predAll.push(bt.dailyMean);
      }

      const currentAvailable = stockMap.get(v.id) ?? 0;
      const stockoutRisk = fc.forecastedQty > currentAvailable;
      const deficit = Math.max(0, Math.ceil(fc.forecastedQty - currentAvailable));

      return {
        productId: v.productId,
        productVariantId: v.id,
        sku: v.sku,
        forecastedQty: fc.forecastedQty,
        lowerBoundQty: fc.lowerBoundQty,
        upperBoundQty: fc.upperBoundQty,
        historicalUnits,
        currentAvailable,
        stockoutRisk,
        suggestedReorderMin: deficit,
        suggestedReorderMax: Math.ceil(Math.max(deficit, fc.upperBoundQty - currentAvailable)),
      };
    });

    const metrics = computeForecastMetrics(actualAll, predAll);
    const run = await this.prisma.demandForecastRun.create({
      data: {
        modelMethod: 'WEIGHTED_MOVING_AVERAGE_14D',
        horizonDays: safeHorizon,
        lookbackDays: safeLookback,
        observationCount: totalObs,
        mae: metrics.mae,
        rmse: metrics.rmse,
        wape: metrics.wape,
        dataQuality,
        results: { create: results },
      },
      include: { results: true },
    });

    return run;
  }

  async getForecastOverview(actor: AuthenticatedActor) {
    this.assertForecastPermission(actor, 'ai.forecasting.read');
    const latest = await this.prisma.demandForecastRun.findFirst({
      orderBy: { executedAt: 'desc' },
      include: { results: { orderBy: { forecastedQty: 'desc' }, take: 50 } },
    });
    return {
      advisoryOnly: true,
      latestRun: latest,
    };
  }

  async listForecastRuns(actor: AuthenticatedActor) {
    this.assertForecastPermission(actor, 'ai.forecasting.read');
    return this.prisma.demandForecastRun.findMany({
      orderBy: { executedAt: 'desc' },
      take: 20,
    });
  }

  async getProductForecast(actor: AuthenticatedActor, productId: string) {
    this.assertForecastPermission(actor, 'ai.forecasting.read');
    const latest = await this.prisma.demandForecastRun.findFirst({
      orderBy: { executedAt: 'desc' },
    });
    if (!latest) return { run: null, results: [] };
    const results = await this.prisma.demandForecastResult.findMany({
      where: { runId: latest.id, productId },
    });
    return { run: latest, results };
  }

  async getVariantForecast(actor: AuthenticatedActor, variantId: string) {
    this.assertForecastPermission(actor, 'ai.forecasting.read');
    const latest = await this.prisma.demandForecastRun.findFirst({
      orderBy: { executedAt: 'desc' },
    });
    if (!latest) return { run: null, result: null };
    const result = await this.prisma.demandForecastResult.findFirst({
      where: { runId: latest.id, productVariantId: variantId },
    });
    return { run: latest, result };
  }

  async approveForecastRun(actor: AuthenticatedActor, runId: string) {
    if (
      actor.kind !== 'STAFF' ||
      !actor.roles.includes(RoleCode.MAIN_ADMIN) ||
      !actor.permissions.includes('ai.models.approve')
    ) {
      throw new AppException(
        'MAIN_ADMIN with ai.models.approve permission is required',
        HttpStatus.FORBIDDEN,
        'FORECASTING_PERMISSION_DENIED',
      );
    }
    return this.prisma.demandForecastRun.update({
      where: { id: runId },
      data: {
        isApproved: true,
        approvedByUserId: actor.userId,
        approvedAt: new Date(),
      },
    });
  }
}
