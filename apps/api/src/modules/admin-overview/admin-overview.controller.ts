import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { PrismaService } from '../../database/prisma.service';
import {
  BusinessVerificationStatus,
  InventoryAlertStatus,
  OrderStatus,
  PaymentStatus,
  ProductReviewStatus,
  RefundStatus,
  SupportTicketStatus,
} from '../../generated/prisma/client';

@ApiTags('Admin Overview')
@ApiBearerAuth('bearer')
@UseGuards(ActorContextGuard)
@Controller('admin/overview')
export class AdminOverviewController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Return permission-scoped real operational metrics for the admin dashboard' })
  @ApiOkResponse()
  async getSummary(@CurrentActor() actor: AuthenticatedActor) {
    if (actor.kind !== 'STAFF') {
      throw new ForbiddenException('Staff authorization is required.');
    }

    const perms = new Set(actor.permissions);
    const has = (p: string) => perms.has(p);

    const [
      orders,
      payments,
      refunds,
      inventory,
      business,
      support,
      reviews,
      promotions,
    ] = await Promise.all([
      has('orders.read')
        ? Promise.all([
            this.prisma.customerOrder.count(),
            this.prisma.customerOrder.count({ where: { orderStatus: OrderStatus.PENDING_PAYMENT } }),
            this.prisma.customerOrder.aggregate({
              where: {
                orderStatus: {
                  in: [
                    OrderStatus.CONFIRMED,
                    OrderStatus.PROCESSING,
                    OrderStatus.PACKED,
                    OrderStatus.READY_FOR_PICKUP,
                    OrderStatus.DISPATCHED,
                    OrderStatus.DELIVERED,
                    OrderStatus.COMPLETED,
                  ],
                },
              },
              _sum: { totalPayablePaise: true },
            }),
          ]).then(([totalOrders, pendingOrders, sales]) => ({
            totalOrders,
            pendingOrders,
            confirmedSalesPaise: sales._sum.totalPayablePaise ?? 0,
          }))
        : Promise.resolve(null),
      has('payments.read')
        ? this.prisma.payment
            .count({ where: { status: { in: [PaymentStatus.CREATED, PaymentStatus.PENDING] } } })
            .then((pendingPayments) => ({ pendingPayments }))
        : Promise.resolve(null),
      has('refunds.read')
        ? this.prisma.refund
            .count({ where: { status: RefundStatus.PENDING_APPROVAL } })
            .then((pendingRefundApprovals) => ({ pendingRefundApprovals }))
        : Promise.resolve(null),
      has('inventory.alerts.read')
        ? this.prisma.inventoryAlert
            .count({ where: { alertStatus: InventoryAlertStatus.OPEN } })
            .then((openInventoryAlerts) => ({ openInventoryAlerts }))
        : Promise.resolve(null),
      has('business.applications.read')
        ? this.prisma.businessProfile
            .count({
              where: {
                verificationStatus: {
                  in: [BusinessVerificationStatus.SUBMITTED, BusinessVerificationStatus.UNDER_REVIEW],
                },
              },
            })
            .then((pendingBusinessApplications) => ({ pendingBusinessApplications }))
        : Promise.resolve(null),
      has('support.tickets.read')
        ? this.prisma.supportTicket
            .count({
              where: {
                status: {
                  in: [
                    SupportTicketStatus.OPEN,
                    SupportTicketStatus.ASSIGNED,
                    SupportTicketStatus.IN_PROGRESS,
                    SupportTicketStatus.REOPENED,
                  ],
                },
              },
            })
            .then((openSupportTickets) => ({ openSupportTickets }))
        : Promise.resolve(null),
      has('reviews.moderate')
        ? this.prisma.productReview
            .count({ where: { moderationStatus: ProductReviewStatus.PENDING_MODERATION } })
            .then((pendingReviews) => ({ pendingReviews }))
        : Promise.resolve(null),
      has('promotions.read')
        ? this.prisma.promotionCampaign
            .count({ where: { status: 'ACTIVE' } })
            .then((activeCampaigns) => ({ activeCampaigns }))
        : Promise.resolve(null),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      roles: actor.roles,
      permissions: actor.permissions,
      metrics: {
        orders,
        payments,
        refunds,
        inventory,
        business,
        support,
        reviews,
        promotions,
      },
    };
  }
}
