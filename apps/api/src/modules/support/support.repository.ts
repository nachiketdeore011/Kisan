import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  type OrderStatusActorType,
  type Prisma,
  type SupportAuditEventType,
  SupportMessageVisibility,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../../generated/prisma/client';
import { DEFAULT_SLA_TARGETS, INITIAL_SUPPORT_CATEGORIES } from './support-lifecycle.service';
import { DEFAULT_ALLOWED_ATTACHMENT_MIMES } from './support-sanitizer';

export const ADMIN_TICKET_DETAIL_INCLUDE = {
  messages: {
    orderBy: { createdAt: 'asc' },
    include: {
      senderUser: {
        select: {
          id: true,
          staffProfile: { select: { fullName: true } },
          customerProfile: { select: { fullName: true } },
        },
      },
      attachments: { orderBy: { uploadedAt: 'asc' } },
    },
  },
  statusHistory: { orderBy: { recordedAt: 'asc' } },
  assignmentHistory: { orderBy: { recordedAt: 'asc' } },
} satisfies Prisma.SupportTicketInclude;

export type AdminTicketWithDetails = Prisma.SupportTicketGetPayload<{
  include: typeof ADMIN_TICKET_DETAIL_INCLUDE;
}>;

@Injectable()
export class SupportRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  async lockTicketRowForUpdate(ticketId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "support_tickets" WHERE "id" = ${ticketId}::uuid FOR UPDATE`;
  }

  async getOrCreateActiveConfiguration(
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const existing = await client.supportConfiguration.findFirst({
      where: { isActive: true },
    });

    if (existing) {
      return existing;
    }

    return client.supportConfiguration.create({
      data: {
        isActive: true,
        enabledCategories: [...INITIAL_SUPPORT_CATEGORIES],
        defaultPriority: SupportTicketPriority.NORMAL,
        allowCustomerPrioritySuggestion: true,
        allowReopenResolved: true,
        allowReopenClosed: false,
        reopenWindowDays: 7,
        maxAttachmentSizeBytes: 5 * 1024 * 1024,
        maxAttachmentsPerMessage: 5,
        allowedAttachmentMimeTypes: [...DEFAULT_ALLOWED_ATTACHMENT_MIMES],
        slaTargets: DEFAULT_SLA_TARGETS as unknown as Prisma.InputJsonValue,
      },
    });
  }

  findTicketById(ticketId: string, client: Prisma.TransactionClient | PrismaService = this.prisma) {
    return client.supportTicket.findUnique({
      where: { id: ticketId },
    });
  }

  findCustomerTicketDetail(
    ticketId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        messages: {
          where: { visibility: SupportMessageVisibility.PUBLIC },
          orderBy: { createdAt: 'asc' },
          include: {
            senderUser: {
              select: {
                id: true,
                staffProfile: { select: { fullName: true } },
                customerProfile: { select: { fullName: true } },
              },
            },
            attachments: { orderBy: { uploadedAt: 'asc' } },
          },
        },
      },
    });
  }

  findAdminTicketDetail(
    ticketId: string,
    includeInternal: boolean,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<AdminTicketWithDetails | null> {
    return client.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        ...ADMIN_TICKET_DETAIL_INCLUDE,
        messages: {
          ...ADMIN_TICKET_DETAIL_INCLUDE.messages,
          ...(includeInternal ? {} : { where: { visibility: SupportMessageVisibility.PUBLIC } }),
        },
      },
    });
  }

  async listCustomerTickets(params: {
    customerId?: string;
    guestOrderId?: string;
    page: number;
    limit: number;
    status?: SupportTicketStatus;
    category?: string;
  }) {
    const where: Prisma.SupportTicketWhereInput = {
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.guestOrderId ? { guestOrderId: params.guestOrderId } : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(params.category ? { category: params.category } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: { lastActivityAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);

    return { items, total };
  }

  async listAdminTickets(params: {
    page: number;
    limit: number;
    status?: SupportTicketStatus;
    priority?: SupportTicketPriority;
    category?: string;
    assigneeId?: string;
    orderId?: string;
    customerId?: string;
    createdFrom?: Date;
    createdTo?: Date;
    overdue?: boolean;
    scopedStaffUserId?: string;
    now: Date;
  }) {
    const scopeAnd: Prisma.SupportTicketWhereInput[] = [];
    if (params.scopedStaffUserId) {
      scopeAnd.push({
        OR: [{ assignedStaffUserId: null }, { assignedStaffUserId: params.scopedStaffUserId }],
      });
    }
    if (params.overdue === true) {
      scopeAnd.push({
        status: { notIn: [SupportTicketStatus.RESOLVED, SupportTicketStatus.CLOSED] },
        OR: [
          { firstResponseAt: null, slaFirstResponseTargetAt: { lt: params.now } },
          { slaResolutionTargetAt: { lt: params.now } },
        ],
      });
    }

    const where: Prisma.SupportTicketWhereInput = {
      ...(params.status ? { status: params.status } : {}),
      ...(params.priority ? { priority: params.priority } : {}),
      ...(params.category ? { category: params.category } : {}),
      ...(params.assigneeId ? { assignedStaffUserId: params.assigneeId } : {}),
      ...(params.orderId ? { orderId: params.orderId } : {}),
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.createdFrom || params.createdTo
        ? {
            createdAt: {
              ...(params.createdFrom ? { gte: params.createdFrom } : {}),
              ...(params.createdTo ? { lte: params.createdTo } : {}),
            },
          }
        : {}),
      ...(scopeAnd.length > 0 ? { AND: scopeAnd } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);

    return { items, total };
  }

  recordAuditEvent(
    params: {
      ticketId?: string | null;
      customerId?: string | null;
      eventType: SupportAuditEventType;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
      correlationId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.supportAuditEvent.create({
      data: {
        ticketId: params.ticketId ?? null,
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
