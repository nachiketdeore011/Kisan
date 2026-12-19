import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type {
  NotificationAuditEventType,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  OrderStatusActorType,
  Prisma,
} from '../../generated/prisma/client';

export const NOTIFICATION_DETAIL_INCLUDE = {
  deliveryAttempts: {
    orderBy: { attemptNumber: 'asc' },
  },
} satisfies Prisma.NotificationInclude;

export type NotificationWithAttempts = Prisma.NotificationGetPayload<{
  include: typeof NOTIFICATION_DETAIL_INCLUDE;
}>;

@Injectable()
export class NotificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  async lockNotificationRowForUpdate(
    notificationId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "notifications" WHERE "id" = ${notificationId}::uuid FOR UPDATE`;
  }

  findCustomerWithPreferences(
    customerId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.customerProfile.findUnique({
      where: { id: customerId },
      include: {
        user: true,
        notificationPreference: true,
      },
    });
  }

  findNotificationById(
    notificationId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.notification.findUnique({
      where: { id: notificationId },
    });
  }

  findNotificationWithAttemptsById(
    notificationId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<NotificationWithAttempts | null> {
    return client.notification.findUnique({
      where: { id: notificationId },
      include: NOTIFICATION_DETAIL_INCLUDE,
    });
  }

  async listCustomerNotifications(params: {
    customerId: string;
    page: number;
    limit: number;
    channel?: NotificationChannel;
    category?: NotificationCategory;
    isRead?: boolean;
  }) {
    const where: Prisma.NotificationWhereInput = {
      customerId: params.customerId,
      ...(params.channel ? { channel: params.channel } : {}),
      ...(params.category ? { category: params.category } : {}),
      ...(params.isRead !== undefined ? { isRead: params.isRead } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return { items, total };
  }

  async listAdminNotifications(params: {
    page: number;
    limit: number;
    permittedCategories: NotificationCategory[];
    customerId?: string;
    orderId?: string;
    channel?: NotificationChannel;
    category?: NotificationCategory;
    deliveryStatus?: NotificationDeliveryStatus;
  }) {
    const where: Prisma.NotificationWhereInput = {
      category: params.category
        ? params.permittedCategories.includes(params.category)
          ? params.category
          : { in: [] }
        : { in: params.permittedCategories },
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.orderId ? { orderId: params.orderId } : {}),
      ...(params.channel ? { channel: params.channel } : {}),
      ...(params.deliveryStatus ? { deliveryStatus: params.deliveryStatus } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return { items, total };
  }

  recordAuditEvent(
    params: {
      notificationId?: string | null;
      preferenceId?: string | null;
      templateId?: string | null;
      customerId?: string | null;
      eventType: NotificationAuditEventType;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
      correlationId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.notificationAuditEvent.create({
      data: {
        notificationId: params.notificationId ?? null,
        preferenceId: params.preferenceId ?? null,
        templateId: params.templateId ?? null,
        customerId: params.customerId ?? null,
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
