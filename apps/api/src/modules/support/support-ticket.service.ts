import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  AccountStatus,
  OrderStatusActorType,
  StaffStatus,
  SupportAuditEventType,
  SupportChannel,
  SupportMessageSenderType,
  SupportMessageVisibility,
  SupportTicketStatus,
  UserType,
  type Prisma,
  type SupportTicket,
} from '../../generated/prisma/client';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import {
  SUPPORT_TICKETS_ASSIGN_PERMISSION,
  SUPPORT_TICKETS_INTERNAL_NOTES_PERMISSION,
  SUPPORT_TICKETS_MANAGE_PERMISSION,
  SUPPORT_TICKETS_READ_PERMISSION,
  SUPPORT_TICKETS_REPLY_PERMISSION,
  SupportAccessPolicy,
} from './support-access.policy';
import { SUPPORT_ERROR_CODES, SupportException } from './support-errors';
import {
  DEFAULT_SLA_TARGETS,
  INITIAL_SUPPORT_CATEGORIES,
  SupportLifecycleService,
  type SupportSlaConfigMap,
} from './support-lifecycle.service';
import { SupportNotificationService } from './support-notification.service';
import { SupportNumberingService } from './support-numbering.service';
import { SupportRateLimitService } from './support-rate-limit.service';
import { SupportRepository, type AdminTicketWithDetails } from './support.repository';
import {
  DEFAULT_ALLOWED_ATTACHMENT_MIMES,
  sanitizeSupportText,
  validateAndInspectAttachment,
} from './support-sanitizer';
import type {
  AddInternalNoteDto,
  AdminGetTicketQueryDto,
  AdminReplySupportTicketDto,
  AdminSupportTicketDetailDto,
  AdminSupportTicketListResponseDto,
  AdminSupportTicketSummaryDto,
  AssignSupportTicketDto,
  CreateSupportTicketDto,
  CreateSupportTicketResponseDto,
  CustomerSupportTicketDetailDto,
  CustomerSupportTicketListResponseDto,
  CustomerSupportTicketSummaryDto,
  ListAdminTicketsQueryDto,
  ListCustomerTicketsQueryDto,
  ReopenSupportTicketDto,
  ReplySupportTicketDto,
  ResolveSupportTicketDto,
  SupportAttachmentResponseDto,
  SupportMessageResponseDto,
  SupportSlaDashboardResponseDto,
  UpdateSupportConfigurationDto,
  UpdateSupportTicketAdminDto,
} from './dto/support.dto';

@Injectable()
export class SupportTicketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: SupportRepository,
    private readonly accessPolicy: SupportAccessPolicy,
    private readonly lifecycle: SupportLifecycleService,
    private readonly numberingService: SupportNumberingService,
    private readonly storageService: MinioObjectStorageService,
    private readonly rateLimiter: SupportRateLimitService,
    private readonly supportNotifications: SupportNotificationService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async createCustomerOrGuestTicket(
    actor: AuthenticatedActor,
    dto: CreateSupportTicketDto,
    correlationId?: string,
  ): Promise<CreateSupportTicketResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      'This endpoint is available to customers or verified guests',
    );

    const rateKey =
      actor.kind === 'CUSTOMER'
        ? `cust:${actor.customerId}:create`
        : `guest:${actor.orderId}:create`;
    this.rateLimiter.consumeOrThrow(rateKey);

    const subject = sanitizeSupportText(dto.subject);
    const description = sanitizeSupportText(dto.description);
    if (!subject || !description) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_REQUIRED,
        'Ticket subject and description cannot be empty',
      );
    }

    const config = await this.repository.getOrCreateActiveConfiguration();
    const enabledCategories = Array.isArray(config.enabledCategories)
      ? (config.enabledCategories as string[])
      : [...INITIAL_SUPPORT_CATEGORIES];
    const normalizedCategory = this.lifecycle.assertCategoryEnabled(
      dto.category,
      enabledCategories,
    );

    const allowedMimes = Array.isArray(config.allowedAttachmentMimeTypes)
      ? (config.allowedAttachmentMimeTypes as string[])
      : [...DEFAULT_ALLOWED_ATTACHMENT_MIMES];

    const inlineFilesInput = dto.attachments ?? [];
    if (inlineFilesInput.length > config.maxAttachmentsPerMessage) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
        `Cannot attach more than ${config.maxAttachmentsPerMessage} files per message`,
      );
    }

    const inspectedAttachments = inlineFilesInput.map((item) => {
      const buffer = Buffer.from(item.base64Content, 'base64');
      const inspected = validateAndInspectAttachment({
        buffer,
        declaredMimeType: item.mimeType,
        originalFileName: item.fileName,
        maxSizeBytes: config.maxAttachmentSizeBytes,
        allowedMimeTypes: allowedMimes,
      });
      return { ...inspected, buffer };
    });

    const verifiedRefs = await this.validateOrderAndRelatedReferences(actor, dto);

    const bucketName = this.storageService.getDefaultSupportBucket();
    const uploadedObjects: Array<{
      bucketName: string;
      storageObjectKey: string;
      safeFileName: string;
      verifiedMimeType: string;
      fileSizeBytes: number;
      sha256Checksum: string;
      malwareScanStatus: string;
    }> = [];

    for (const att of inspectedAttachments) {
      const objectKey = `support/pending/${randomUUID()}/${att.safeFileName}`;
      await this.putBinarySafe({
        bucketName,
        objectKey,
        buffer: att.buffer,
        contentType: att.verifiedMimeType,
        sha256Checksum: att.sha256Checksum,
      });
      uploadedObjects.push({
        bucketName,
        storageObjectKey: objectKey,
        safeFileName: att.safeFileName,
        verifiedMimeType: att.verifiedMimeType,
        fileSizeBytes: att.fileSizeBytes,
        sha256Checksum: att.sha256Checksum,
        malwareScanStatus: att.malwareScanStatus,
      });
    }

    const createdAt = new Date();
    const finalPriority = config.defaultPriority;
    const customerSuggestedPriority =
      config.allowCustomerPrioritySuggestion && dto.prioritySuggestion
        ? dto.prioritySuggestion
        : null;

    const slaConfig = (config.slaTargets as unknown as SupportSlaConfigMap) ?? DEFAULT_SLA_TARGETS;
    const slaTargets = this.lifecycle.computeSlaTargetsUtc({
      createdAt,
      priority: finalPriority,
      category: normalizedCategory,
      slaConfig,
    });

    const originChannel =
      dto.channel && dto.channel !== SupportChannel.ADMIN_CREATED
        ? dto.channel
        : SupportChannel.WEBSITE;

    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;
    const actorType =
      actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST;

    const ticket = await this.repository.runInTransaction(async (tx) => {
      const ticketNumber = await this.numberingService.allocateTicketNumber(tx, createdAt);

      const createdTicket = await tx.supportTicket.create({
        data: {
          ticketNumber,
          customerId: actor.kind === 'CUSTOMER' ? actor.customerId : null,
          businessProfileId: verifiedRefs.businessProfileId,
          guestOrderId: actor.kind === 'GUEST' ? actor.orderId : null,
          guestMobileNumber: actor.kind === 'GUEST' ? actor.guestMobileNumber : null,
          guestOtpVerificationRef: actor.kind === 'GUEST' ? actor.otpVerificationRef : null,
          subject,
          category: normalizedCategory,
          priority: finalPriority,
          customerSuggestedPriority,
          status: SupportTicketStatus.OPEN,
          channel: originChannel,
          orderId: verifiedRefs.orderId,
          paymentId: verifiedRefs.paymentId,
          refundId: verifiedRefs.refundId,
          invoiceId: verifiedRefs.invoiceId,
          slaFirstResponseTargetAt: slaTargets.firstResponseTargetAt,
          slaResolutionTargetAt: slaTargets.resolutionTargetAt,
          lastActivityAt: createdAt,
          createdAt,
          messages: {
            create: {
              senderUserId: actorUserId,
              senderType: SupportMessageSenderType.CUSTOMER,
              visibility: SupportMessageVisibility.PUBLIC,
              content: description,
              createdAt,
            },
          },
          statusHistory: {
            create: {
              previousStatus: null,
              newStatus: SupportTicketStatus.OPEN,
              actorType,
              actorUserId,
              reason: 'Support ticket submitted',
              recordedAt: createdAt,
            },
          },
        },
        include: {
          messages: { orderBy: { createdAt: 'asc' }, take: 1 },
        },
      });

      const initialMessageId = createdTicket.messages[0]!.id;
      if (uploadedObjects.length > 0) {
        await tx.supportAttachment.createMany({
          data: uploadedObjects.map((u) => ({
            ticketId: createdTicket.id,
            messageId: initialMessageId,
            bucketName: u.bucketName,
            storageObjectKey: u.storageObjectKey,
            originalFileName: u.safeFileName,
            mimeType: u.verifiedMimeType,
            fileSizeBytes: u.fileSizeBytes,
            sha256Checksum: u.sha256Checksum,
            malwareScanStatus: u.malwareScanStatus,
            uploadedByUserId: actorUserId,
            uploadedAt: createdAt,
          })),
        });
      }

      await this.repository.recordAuditEvent(
        {
          ticketId: createdTicket.id,
          customerId: createdTicket.customerId,
          eventType: SupportAuditEventType.TICKET_CREATED,
          actorType,
          actorUserId,
          correlationId: correlationId ?? null,
          metadata: {
            ticketNumber: createdTicket.ticketNumber,
            category: createdTicket.category,
            channel: createdTicket.channel,
            orderId: createdTicket.orderId,
          },
        },
        tx,
      );

      return createdTicket;
    });

    await this.supportNotifications.notifyCustomerVisibleEvent({
      trigger: 'TICKET_CREATED',
      dedupKey: `created_${ticket.id}`,
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      customerId: ticket.customerId,
      orderId: ticket.orderId,
      correlationId,
    });

    this.logger.logStructured('info', {
      context: 'SupportTicketService',
      requestId: correlationId ?? 'unknown',
      action: 'support_ticket_created',
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
    });

    return {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt.toISOString(),
    };
  }

  async listCustomerTickets(
    actor: AuthenticatedActor,
    query: ListCustomerTicketsQueryDto,
  ): Promise<CustomerSupportTicketListResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      'This endpoint is available only to authenticated customers',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const { items, total } = await this.repository.listCustomerTickets({
      ...(actor.kind === 'CUSTOMER'
        ? { customerId: actor.customerId }
        : { guestOrderId: actor.orderId }),
      page,
      limit,
      status: query.status,
      category: query.category,
    });

    return {
      items: items.map((t) => this.toCustomerSummaryDto(t)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getCustomerTicketDetails(
    actor: AuthenticatedActor,
    ticketId: string,
  ): Promise<CustomerSupportTicketDetailDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      'This endpoint is available to customers or verified guests',
    );

    const ticket = await this.repository.findCustomerTicketDetail(ticketId);
    this.accessPolicy.assertActorOwnsTicketOrNotFound(
      actor,
      ticket,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );

    return {
      ...this.toCustomerSummaryDto(ticket!),
      resolutionSummary: ticket!.resolutionSummary,
      resolvedAt: ticket!.resolvedAt?.toISOString() ?? null,
      messages: ticket!.messages.map((m) => this.toMessageDto(m)),
    };
  }

  async replyAsCustomer(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: ReplySupportTicketDto,
    correlationId?: string,
  ): Promise<SupportMessageResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      "This endpoint is available to the ticket's owning customer",
    );

    if (dto.visibility !== undefined) {
      const normalizedVis = dto.visibility.trim().toUpperCase();
      if (normalizedVis === SupportMessageVisibility.INTERNAL) {
        throw new SupportException(
          HttpStatus.FORBIDDEN,
          SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_FORBIDDEN,
          'Customers cannot create internal support notes',
        );
      }
      if (normalizedVis !== SupportMessageVisibility.PUBLIC) {
        throw new SupportException(
          HttpStatus.BAD_REQUEST,
          SUPPORT_ERROR_CODES.SUPPORT_REQUEST_INVALID,
          'Invalid message visibility',
        );
      }
    }

    const rateKey =
      actor.kind === 'CUSTOMER' ? `cust:${actor.customerId}:reply` : `guest:${actor.orderId}:reply`;
    this.rateLimiter.consumeOrThrow(rateKey);

    const sanitized = sanitizeSupportText(dto.content);
    if (!sanitized) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_REQUIRED,
        'Reply message content cannot be empty',
      );
    }

    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;
    const actorType =
      actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST;

    const result = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(ticketId, tx);
      this.accessPolicy.assertActorOwnsTicketOrNotFound(actor, existing);
      await this.repository.lockTicketRowForUpdate(existing.id, tx);

      const locked = await this.repository.findTicketById(existing.id, tx);
      this.accessPolicy.assertActorOwnsTicketOrNotFound(actor, locked);

      if (locked.status === SupportTicketStatus.CLOSED) {
        throw new SupportException(
          HttpStatus.CONFLICT,
          SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_NOT_ALLOWED,
          'Cannot reply to a closed ticket. Reopen the ticket if permitted.',
        );
      }

      const now = new Date();
      const message = await tx.supportMessage.create({
        data: {
          ticketId: locked.id,
          senderUserId: actorUserId,
          senderType: SupportMessageSenderType.CUSTOMER,
          visibility: SupportMessageVisibility.PUBLIC,
          content: sanitized,
          createdAt: now,
        },
        include: {
          attachments: true,
          senderUser: {
            select: {
              id: true,
              staffProfile: { select: { fullName: true } },
              customerProfile: { select: { fullName: true } },
            },
          },
        },
      });

      const nextStatus =
        locked.status === SupportTicketStatus.WAITING_FOR_CUSTOMER
          ? SupportTicketStatus.IN_PROGRESS
          : locked.status;

      await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          status: nextStatus,
          lastActivityAt: now,
        },
      });

      if (nextStatus !== locked.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: locked.id,
            previousStatus: locked.status,
            newStatus: nextStatus,
            actorType,
            actorUserId,
            reason: 'Customer posted reply',
            recordedAt: now,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          ticketId: locked.id,
          customerId: locked.customerId,
          eventType: SupportAuditEventType.MESSAGE_POSTED,
          actorType,
          actorUserId,
          correlationId: correlationId ?? null,
          metadata: { messageId: message.id, visibility: SupportMessageVisibility.PUBLIC },
        },
        tx,
      );

      return { ticket: locked, message };
    });

    await this.supportNotifications.notifyStaffEvent({
      trigger: 'CUSTOMER_REPLIED',
      dedupKey: `cust_reply_${result.message.id}`,
      ticketId: result.ticket.id,
      ticketNumber: result.ticket.ticketNumber,
      staffUserId: result.ticket.assignedStaffUserId,
      orderId: result.ticket.orderId,
      correlationId,
    });

    return this.toMessageDto(result.message);
  }

  async uploadCustomerAttachment(
    actor: AuthenticatedActor,
    ticketId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer } | undefined,
    messageId?: string,
    correlationId?: string,
  ): Promise<SupportAttachmentResponseDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      "This endpoint is available to the ticket's owning customer",
    );

    const rateKey =
      actor.kind === 'CUSTOMER'
        ? `cust:${actor.customerId}:upload`
        : `guest:${actor.orderId}:upload`;
    this.rateLimiter.consumeOrThrow(rateKey);

    const existingTicket = await this.repository.findTicketById(ticketId);
    this.accessPolicy.assertActorOwnsTicketOrNotFound(actor, existingTicket);

    if (!file) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
        'An attachment file is required in multipart field "file"',
      );
    }

    if (existingTicket.status === SupportTicketStatus.CLOSED) {
      throw new SupportException(
        HttpStatus.CONFLICT,
        SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_NOT_ALLOWED,
        'Cannot attach files to a closed ticket',
      );
    }

    const config = await this.repository.getOrCreateActiveConfiguration();
    const allowedMimes = Array.isArray(config.allowedAttachmentMimeTypes)
      ? (config.allowedAttachmentMimeTypes as string[])
      : [...DEFAULT_ALLOWED_ATTACHMENT_MIMES];

    const inspected = validateAndInspectAttachment({
      buffer: file.buffer,
      declaredMimeType: file.mimetype,
      originalFileName: file.originalname,
      maxSizeBytes: config.maxAttachmentSizeBytes,
      allowedMimeTypes: allowedMimes,
    });

    if (messageId) {
      const targetMsg = await this.prisma.supportMessage.findUnique({
        where: { id: messageId },
        include: { attachments: { select: { id: true } } },
      });
      if (!targetMsg || targetMsg.ticketId !== existingTicket.id) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Target support message was not found on this ticket',
        );
      }
      if (targetMsg.attachments.length >= config.maxAttachmentsPerMessage) {
        throw new SupportException(
          HttpStatus.BAD_REQUEST,
          SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
          `Maximum ${config.maxAttachmentsPerMessage} attachments per message reached`,
        );
      }
    }

    const bucketName = this.storageService.getDefaultSupportBucket();
    const objectKey = `support/${existingTicket.id}/${randomUUID()}/${inspected.safeFileName}`;

    // Store in private MinIO BEFORE creating DB record so DB never points to a missing file
    await this.putBinarySafe({
      bucketName,
      objectKey,
      buffer: file.buffer,
      contentType: inspected.verifiedMimeType,
      sha256Checksum: inspected.sha256Checksum,
    });

    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;
    const actorType =
      actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST;

    const attachment = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockTicketRowForUpdate(existingTicket.id, tx);

      let targetMessageId = messageId;
      if (!targetMessageId) {
        const msg = await tx.supportMessage.create({
          data: {
            ticketId: existingTicket.id,
            senderUserId: actorUserId,
            senderType: SupportMessageSenderType.CUSTOMER,
            visibility: SupportMessageVisibility.PUBLIC,
            content: `[Attachment uploaded: ${inspected.safeFileName}]`,
          },
        });
        targetMessageId = msg.id;
      }

      const createdAtt = await tx.supportAttachment.create({
        data: {
          ticketId: existingTicket.id,
          messageId: targetMessageId,
          bucketName,
          storageObjectKey: objectKey,
          originalFileName: inspected.safeFileName,
          mimeType: inspected.verifiedMimeType,
          fileSizeBytes: inspected.fileSizeBytes,
          sha256Checksum: inspected.sha256Checksum,
          malwareScanStatus: inspected.malwareScanStatus,
          uploadedByUserId: actorUserId,
        },
      });

      await tx.supportTicket.update({
        where: { id: existingTicket.id },
        data: { lastActivityAt: new Date() },
      });

      await this.repository.recordAuditEvent(
        {
          ticketId: existingTicket.id,
          customerId: existingTicket.customerId,
          eventType: SupportAuditEventType.ATTACHMENT_UPLOADED,
          actorType,
          actorUserId,
          correlationId: correlationId ?? null,
          metadata: {
            attachmentId: createdAtt.id,
            mimeType: createdAtt.mimeType,
            fileSizeBytes: createdAtt.fileSizeBytes,
            sha256Checksum: createdAtt.sha256Checksum,
          },
        },
        tx,
      );

      return createdAtt;
    });

    return {
      attachmentId: attachment.id,
      messageId: attachment.messageId,
      originalFileName: attachment.originalFileName,
      mimeType: attachment.mimeType,
      fileSizeBytes: attachment.fileSizeBytes,
      sha256Checksum: attachment.sha256Checksum,
      uploadedAt: attachment.uploadedAt.toISOString(),
    };
  }

  async downloadCustomerAttachment(
    actor: AuthenticatedActor,
    ticketId: string,
    attachmentId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      "This endpoint is available to the ticket's owning customer",
    );

    const ticket = await this.repository.findTicketById(ticketId);
    this.accessPolicy.assertActorOwnsTicketOrNotFound(
      actor,
      ticket,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_NOT_FOUND,
      'The requested attachment could not be found',
    );

    const attachment = await this.prisma.supportAttachment.findUnique({
      where: { id: attachmentId },
      include: { message: { select: { visibility: true } } },
    });

    if (
      !attachment ||
      attachment.ticketId !== ticket.id ||
      attachment.message.visibility !== SupportMessageVisibility.PUBLIC
    ) {
      throw new SupportException(
        HttpStatus.NOT_FOUND,
        SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_NOT_FOUND,
        'The requested attachment could not be found',
      );
    }

    const fetched = await this.getBinarySafe({
      bucketName: attachment.bucketName,
      objectKey: attachment.storageObjectKey,
      expectedSha256: attachment.sha256Checksum,
    });

    await this.repository.recordAuditEvent({
      ticketId: ticket.id,
      customerId: ticket.customerId,
      eventType: SupportAuditEventType.ATTACHMENT_DOWNLOADED,
      actorType:
        actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST,
      actorUserId: actor.kind === 'CUSTOMER' ? actor.userId : null,
      correlationId: correlationId ?? null,
      metadata: { attachmentId: attachment.id },
    });

    return {
      buffer: fetched.buffer,
      mimeType: attachment.mimeType,
      fileName: attachment.originalFileName,
    };
  }

  async reopenCustomerTicket(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: ReopenSupportTicketDto,
    correlationId?: string,
  ): Promise<CustomerSupportTicketDetailDto> {
    this.accessPolicy.assertCustomerOrVerifiedGuest(
      actor,
      "This endpoint is available to the ticket's owning customer",
    );

    const config = await this.repository.getOrCreateActiveConfiguration();
    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;
    const actorType =
      actor.kind === 'CUSTOMER' ? OrderStatusActorType.CUSTOMER : OrderStatusActorType.GUEST;
    const reason = dto.reason ? sanitizeSupportText(dto.reason) : 'Reopened by customer';

    const reopened = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(ticketId, tx);
      this.accessPolicy.assertActorOwnsTicketOrNotFound(actor, existing);
      await this.repository.lockTicketRowForUpdate(existing.id, tx);

      const locked = await this.repository.findTicketById(existing.id, tx);
      this.accessPolicy.assertActorOwnsTicketOrNotFound(actor, locked);

      const now = new Date();
      this.lifecycle.assertCustomerCanReopen({
        status: locked.status,
        resolvedAt: locked.resolvedAt,
        closedAt: locked.closedAt,
        allowReopenResolved: config.allowReopenResolved,
        allowReopenClosed: config.allowReopenClosed,
        reopenWindowDays: config.reopenWindowDays,
        now,
      });

      await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          status: SupportTicketStatus.REOPENED,
          reopenedAt: now,
          lastActivityAt: now,
        },
      });

      await tx.supportTicketStatusHistory.create({
        data: {
          ticketId: locked.id,
          previousStatus: locked.status,
          newStatus: SupportTicketStatus.REOPENED,
          actorType,
          actorUserId,
          reason,
          recordedAt: now,
        },
      });

      await this.repository.recordAuditEvent(
        {
          ticketId: locked.id,
          customerId: locked.customerId,
          eventType: SupportAuditEventType.TICKET_REOPENED,
          actorType,
          actorUserId,
          reason,
          correlationId: correlationId ?? null,
        },
        tx,
      );

      return locked;
    });

    await this.supportNotifications.notifyCustomerVisibleEvent({
      trigger: 'TICKET_REOPENED',
      dedupKey: `reopen_cust_${reopened.id}_${reopened.reopenedAt?.getTime() ?? Date.now()}`,
      ticketId: reopened.id,
      ticketNumber: reopened.ticketNumber,
      customerId: reopened.customerId,
      orderId: reopened.orderId,
      correlationId,
    });

    await this.supportNotifications.notifyStaffEvent({
      trigger: 'TICKET_REOPENED',
      dedupKey: `reopen_staff_${reopened.id}_${Date.now()}`,
      ticketId: reopened.id,
      ticketNumber: reopened.ticketNumber,
      staffUserId: reopened.assignedStaffUserId,
      orderId: reopened.orderId,
      correlationId,
    });

    return this.getCustomerTicketDetails(actor, ticketId);
  }

  async listAdminTickets(
    actor: AuthenticatedActor,
    query: ListAdminTicketsQueryDto,
  ): Promise<AdminSupportTicketListResponseDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_READ_PERMISSION,
      'You do not have permission to list support tickets',
      {
        nonStaffMessage: 'Customers cannot access administrative support ticket records',
      },
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const now = new Date();
    const scopedStaffUserId = this.accessPolicy.hasCrossQueueScope(actor)
      ? undefined
      : actor.userId;

    const { items, total } = await this.repository.listAdminTickets({
      page,
      limit,
      status: query.status,
      priority: query.priority,
      category: query.category,
      assigneeId: query.assigneeId,
      orderId: query.orderId,
      customerId: query.customerId,
      createdFrom: query.createdFrom ? new Date(query.createdFrom) : undefined,
      createdTo: query.createdTo ? new Date(query.createdTo) : undefined,
      overdue: query.overdue,
      scopedStaffUserId,
      now,
    });

    return {
      items: items.map((t) => this.toAdminSummaryDto(t, now)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getAdminTicketById(
    actor: AuthenticatedActor,
    ticketId: string,
    query?: AdminGetTicketQueryDto,
  ): Promise<AdminSupportTicketDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_READ_PERMISSION,
      'You do not have permission to view administrative ticket details',
      {
        nonStaffMessage: 'Customers cannot access administrative support ticket records',
      },
    );

    const canViewInternal = this.accessPolicy.canStaffViewInternalNotes(actor);
    if (query?.includeInternalNotes === true && !canViewInternal) {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
        'You do not have permission to view internal support notes',
      );
    }

    const ticket = await this.repository.findAdminTicketDetail(ticketId, canViewInternal);
    if (!ticket) {
      throw new SupportException(
        HttpStatus.NOT_FOUND,
        SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
        'Support ticket could not be found',
      );
    }

    this.accessPolicy.assertStaffTicketQueueScope(actor, ticket);
    return this.toAdminDetailDto(ticket);
  }

  async assignTicket(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: AssignSupportTicketDto,
    correlationId?: string,
  ): Promise<AdminSupportTicketDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_ASSIGN_PERMISSION,
      'You do not have permission to assign support tickets',
      {
        nonStaffMessage: 'Customers cannot assign support tickets to staff',
      },
    );

    const reason = dto.reason ? sanitizeSupportText(dto.reason) : 'Ticket assigned';

    const result = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(ticketId, tx);
      if (!existing) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      this.accessPolicy.assertStaffTicketQueueScope(
        actor,
        existing,
        'Only authorized managers may assign support tickets outside their own queue',
      );

      const assignee = await tx.user.findUnique({
        where: { id: dto.assigneeId },
        include: { staffProfile: true },
      });

      if (
        !assignee ||
        assignee.userType !== UserType.STAFF ||
        assignee.accountStatus !== AccountStatus.ACTIVE ||
        !assignee.staffProfile ||
        assignee.staffProfile.staffStatus !== StaffStatus.ACTIVE
      ) {
        throw new SupportException(
          HttpStatus.CONFLICT,
          SUPPORT_ERROR_CODES.SUPPORT_ASSIGNMENT_INVALID,
          'Assignee must be an active staff account',
        );
      }

      await this.repository.lockTicketRowForUpdate(existing.id, tx);
      const locked = await this.repository.findTicketById(existing.id, tx);
      if (!locked) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      const now = new Date();
      const nextStatus =
        locked.status === SupportTicketStatus.OPEN || locked.status === SupportTicketStatus.REOPENED
          ? SupportTicketStatus.ASSIGNED
          : locked.status;

      await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          assignedStaffUserId: assignee.id,
          status: nextStatus,
          lastActivityAt: now,
        },
      });

      await tx.supportTicketAssignmentHistory.create({
        data: {
          ticketId: locked.id,
          previousAssigneeUserId: locked.assignedStaffUserId,
          newAssigneeUserId: assignee.id,
          assignedByUserId: actor.userId,
          reason,
          recordedAt: now,
        },
      });

      if (nextStatus !== locked.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: locked.id,
            previousStatus: locked.status,
            newStatus: nextStatus,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason,
            recordedAt: now,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          ticketId: locked.id,
          customerId: locked.customerId,
          eventType: SupportAuditEventType.TICKET_ASSIGNED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason,
          correlationId: correlationId ?? null,
          metadata: {
            previousAssigneeUserId: locked.assignedStaffUserId,
            newAssigneeUserId: assignee.id,
          },
        },
        tx,
      );

      return locked;
    });

    await this.supportNotifications.notifyStaffEvent({
      trigger: 'TICKET_ASSIGNED',
      dedupKey: `assign_${result.id}_${dto.assigneeId}_${Date.now()}`,
      ticketId: result.id,
      ticketNumber: result.ticketNumber,
      staffUserId: dto.assigneeId,
      orderId: result.orderId,
      correlationId,
    });

    return this.getAdminTicketById(actor, ticketId);
  }

  async updateTicketStatusOrPriority(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: UpdateSupportTicketAdminDto,
    correlationId?: string,
  ): Promise<AdminSupportTicketDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_MANAGE_PERMISSION,
      'You do not have permission to update support ticket status or priority',
      {
        nonStaffCode: SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_OPERATION_FORBIDDEN,
        nonStaffMessage:
          'Customers cannot directly modify administrative ticket status or priority',
      },
    );

    if (!dto.status && !dto.priority) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_REQUEST_INVALID,
        'At least one of status or priority must be specified',
      );
    }

    const config = await this.repository.getOrCreateActiveConfiguration();
    const slaConfig = (config.slaTargets as unknown as SupportSlaConfigMap) ?? DEFAULT_SLA_TARGETS;
    const reason = dto.reason ? sanitizeSupportText(dto.reason) : 'Administrative update';

    const outcome = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(ticketId, tx);
      if (!existing) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      this.accessPolicy.assertStaffTicketQueueScope(actor, existing);

      await this.repository.lockTicketRowForUpdate(existing.id, tx);
      const locked = await this.repository.findTicketById(existing.id, tx);
      if (!locked) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      if (dto.status) {
        this.lifecycle.assertValidTransition(locked.status, dto.status, {
          allowReopenClosed: config.allowReopenClosed,
        });
      }

      const now = new Date();
      const nextStatus = dto.status ?? locked.status;
      const nextPriority = dto.priority ?? locked.priority;

      const slaUpdate =
        dto.priority && dto.priority !== locked.priority
          ? this.lifecycle.computeSlaTargetsUtc({
              createdAt: locked.createdAt,
              priority: nextPriority,
              category: locked.category,
              slaConfig,
            })
          : null;

      await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          status: nextStatus,
          priority: nextPriority,
          ...(slaUpdate
            ? {
                slaFirstResponseTargetAt: slaUpdate.firstResponseTargetAt,
                slaResolutionTargetAt: slaUpdate.resolutionTargetAt,
              }
            : {}),
          ...(nextStatus === SupportTicketStatus.RESOLVED && !locked.resolvedAt
            ? { resolvedAt: now, resolvedByUserId: actor.userId }
            : {}),
          ...(nextStatus === SupportTicketStatus.CLOSED && !locked.closedAt
            ? { closedAt: now }
            : {}),
          ...(nextStatus === SupportTicketStatus.REOPENED ? { reopenedAt: now } : {}),
          lastActivityAt: now,
        },
      });

      if (dto.status && dto.status !== locked.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: locked.id,
            previousStatus: locked.status,
            newStatus: dto.status,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason,
            recordedAt: now,
          },
        });

        await this.repository.recordAuditEvent(
          {
            ticketId: locked.id,
            customerId: locked.customerId,
            eventType: SupportAuditEventType.TICKET_STATUS_CHANGED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason,
            correlationId: correlationId ?? null,
            metadata: { previousStatus: locked.status, newStatus: dto.status },
          },
          tx,
        );
      }

      if (dto.priority && dto.priority !== locked.priority) {
        await this.repository.recordAuditEvent(
          {
            ticketId: locked.id,
            customerId: locked.customerId,
            eventType: SupportAuditEventType.TICKET_PRIORITY_CHANGED,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: actor.userId,
            reason,
            correlationId: correlationId ?? null,
            metadata: { previousPriority: locked.priority, newPriority: dto.priority },
          },
          tx,
        );
      }

      return {
        ticket: locked,
        nextStatus,
        statusChanged: Boolean(dto.status && dto.status !== locked.status),
      };
    });

    if (outcome.statusChanged) {
      const trigger =
        outcome.nextStatus === SupportTicketStatus.WAITING_FOR_CUSTOMER
          ? 'WAITING_FOR_CUSTOMER'
          : outcome.nextStatus === SupportTicketStatus.RESOLVED
            ? 'TICKET_RESOLVED'
            : outcome.nextStatus === SupportTicketStatus.REOPENED
              ? 'TICKET_REOPENED'
              : 'STATUS_CHANGED';

      await this.supportNotifications.notifyCustomerVisibleEvent({
        trigger,
        dedupKey: `status_${outcome.ticket.id}_${outcome.nextStatus}_${Date.now()}`,
        ticketId: outcome.ticket.id,
        ticketNumber: outcome.ticket.ticketNumber,
        customerId: outcome.ticket.customerId,
        orderId: outcome.ticket.orderId,
        correlationId,
      });
    }

    return this.getAdminTicketById(actor, ticketId);
  }

  async replyAsStaff(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: AdminReplySupportTicketDto,
    correlationId?: string,
  ): Promise<SupportMessageResponseDto> {
    if (actor.kind !== 'STAFF') {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
        'Customers must use the customer ticket reply endpoint',
      );
    }

    const visibility = dto.visibility ?? SupportMessageVisibility.PUBLIC;
    if (visibility === SupportMessageVisibility.INTERNAL) {
      this.accessPolicy.assertStaffPermission(
        actor,
        SUPPORT_TICKETS_INTERNAL_NOTES_PERMISSION,
        'You do not have permission to create internal support notes',
        {
          missingPermCode: SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
        },
      );
    } else {
      this.accessPolicy.assertStaffPermission(
        actor,
        SUPPORT_TICKETS_REPLY_PERMISSION,
        'You do not have permission to send staff replies',
      );
    }

    return this.createStaffMessageInternal({
      actor,
      actorUserId: actor.userId,
      ticketId,
      content: dto.content,
      visibility,
      correlationId,
    });
  }

  async addInternalNote(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: AddInternalNoteDto,
    correlationId?: string,
  ): Promise<SupportMessageResponseDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_INTERNAL_NOTES_PERMISSION,
      'You do not have permission to create internal support notes',
      {
        nonStaffCode: SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_FORBIDDEN,
        nonStaffMessage: 'Customers cannot create internal support notes',
        missingPermCode: SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
      },
    );

    return this.createStaffMessageInternal({
      actor,
      actorUserId: actor.userId,
      ticketId,
      content: dto.content,
      visibility: SupportMessageVisibility.INTERNAL,
      correlationId,
    });
  }

  async resolveTicket(
    actor: AuthenticatedActor,
    ticketId: string,
    dto: ResolveSupportTicketDto,
    correlationId?: string,
  ): Promise<AdminSupportTicketDetailDto> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_MANAGE_PERMISSION,
      'You do not have permission to resolve support tickets',
      {
        nonStaffCode: SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_OPERATION_FORBIDDEN,
        nonStaffMessage: 'Customers cannot directly resolve support tickets',
      },
    );

    const summary = sanitizeSupportText(dto.resolutionSummary);
    if (!summary) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_REQUEST_INVALID,
        'Resolution summary is required',
      );
    }

    const resolvedTicket = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(ticketId, tx);
      if (!existing) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      this.accessPolicy.assertStaffTicketQueueScope(actor, existing);

      await this.repository.lockTicketRowForUpdate(existing.id, tx);
      const locked = await this.repository.findTicketById(existing.id, tx);
      if (!locked) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      this.lifecycle.assertValidTransition(locked.status, SupportTicketStatus.RESOLVED);

      const now = new Date();
      const updated = await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          status: SupportTicketStatus.RESOLVED,
          resolvedAt: now,
          resolvedByUserId: actor.userId,
          resolutionSummary: summary,
          firstResponseAt: locked.firstResponseAt ?? now,
          lastActivityAt: now,
        },
      });

      await tx.supportTicketStatusHistory.create({
        data: {
          ticketId: locked.id,
          previousStatus: locked.status,
          newStatus: SupportTicketStatus.RESOLVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: summary,
          recordedAt: now,
        },
      });

      await this.repository.recordAuditEvent(
        {
          ticketId: locked.id,
          customerId: locked.customerId,
          eventType: SupportAuditEventType.TICKET_RESOLVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: summary,
          correlationId: correlationId ?? null,
        },
        tx,
      );

      return updated;
    });

    await this.supportNotifications.notifyCustomerVisibleEvent({
      trigger: 'TICKET_RESOLVED',
      dedupKey: `resolved_${resolvedTicket.id}_${resolvedTicket.resolvedAt?.getTime() ?? Date.now()}`,
      ticketId: resolvedTicket.id,
      ticketNumber: resolvedTicket.ticketNumber,
      customerId: resolvedTicket.customerId,
      orderId: resolvedTicket.orderId,
      correlationId,
    });

    return this.getAdminTicketById(actor, ticketId);
  }

  async getSlaDashboard(actor: AuthenticatedActor): Promise<SupportSlaDashboardResponseDto> {
    this.accessPolicy.assertCanReadSlaDashboard(actor);

    const now = new Date();
    const tickets = await this.prisma.supportTicket.findMany({
      select: {
        id: true,
        ticketNumber: true,
        priority: true,
        status: true,
        category: true,
        assignedStaffUserId: true,
        slaFirstResponseTargetAt: true,
        slaResolutionTargetAt: true,
        firstResponseAt: true,
        resolvedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    let openCount = 0;
    let firstResponseOverdueCount = 0;
    let resolutionOverdueCount = 0;
    let firstRespSumMinutes = 0;
    let firstRespCount = 0;
    let resolutionSumMinutes = 0;
    let resolutionCount = 0;

    const overdueTickets: SupportSlaDashboardResponseDto['overdueTickets'] = [];

    for (const t of tickets) {
      if (t.status !== SupportTicketStatus.RESOLVED && t.status !== SupportTicketStatus.CLOSED) {
        openCount += 1;
      }
      if (t.firstResponseAt) {
        firstRespSumMinutes += (t.firstResponseAt.getTime() - t.createdAt.getTime()) / 60_000;
        firstRespCount += 1;
      }
      if (t.resolvedAt) {
        resolutionSumMinutes += (t.resolvedAt.getTime() - t.createdAt.getTime()) / 60_000;
        resolutionCount += 1;
      }

      const overdue = this.lifecycle.isTicketOverdue({
        status: t.status,
        firstResponseAt: t.firstResponseAt,
        slaFirstResponseTargetAt: t.slaFirstResponseTargetAt,
        slaResolutionTargetAt: t.slaResolutionTargetAt,
        now,
      });

      if (overdue.firstResponseOverdue) firstResponseOverdueCount += 1;
      if (overdue.resolutionOverdue) resolutionOverdueCount += 1;
      if (overdue.isOverdue) {
        overdueTickets.push({
          ticketId: t.id,
          ticketNumber: t.ticketNumber,
          priority: t.priority,
          status: t.status,
          category: t.category,
          assignedStaffUserId: t.assignedStaffUserId,
          firstResponseOverdue: overdue.firstResponseOverdue,
          resolutionOverdue: overdue.resolutionOverdue,
          slaFirstResponseTargetAt: t.slaFirstResponseTargetAt?.toISOString() ?? null,
          slaResolutionTargetAt: t.slaResolutionTargetAt?.toISOString() ?? null,
        });
      }
    }

    const istRaw = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(now);
    const generatedAtIst = `${istRaw.replace(', ', 'T')}+05:30`;

    return {
      timezone: 'Asia/Kolkata',
      generatedAtUtc: now.toISOString(),
      generatedAtIst,
      totalTickets: tickets.length,
      openCount,
      overdueCount: overdueTickets.length,
      firstResponseOverdueCount,
      resolutionOverdueCount,
      averageFirstResponseMinutes:
        firstRespCount > 0 ? Math.round((firstRespSumMinutes / firstRespCount) * 100) / 100 : null,
      averageResolutionMinutes:
        resolutionCount > 0
          ? Math.round((resolutionSumMinutes / resolutionCount) * 100) / 100
          : null,
      overdueTickets,
    };
  }

  async downloadAdminAttachment(
    actor: AuthenticatedActor,
    ticketId: string,
    attachmentId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_READ_PERMISSION,
      'You do not have permission to download support attachments',
      {
        nonStaffMessage: 'Customers cannot access administrative support ticket records',
      },
    );

    const attachment = await this.prisma.supportAttachment.findUnique({
      where: { id: attachmentId },
      include: {
        ticket: { select: { id: true, customerId: true, assignedStaffUserId: true } },
        message: { select: { visibility: true } },
      },
    });

    if (!attachment || attachment.ticketId !== ticketId) {
      throw new SupportException(
        HttpStatus.NOT_FOUND,
        SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_NOT_FOUND,
        'The requested attachment could not be found',
      );
    }

    this.accessPolicy.assertStaffTicketQueueScope(actor, attachment.ticket);

    if (
      attachment.message.visibility === SupportMessageVisibility.INTERNAL &&
      !this.accessPolicy.canStaffViewInternalNotes(actor)
    ) {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
        'You do not have permission to view internal support notes',
      );
    }

    const fetched = await this.getBinarySafe({
      bucketName: attachment.bucketName,
      objectKey: attachment.storageObjectKey,
      expectedSha256: attachment.sha256Checksum,
    });

    await this.repository.recordAuditEvent({
      ticketId: attachment.ticket.id,
      customerId: attachment.ticket.customerId,
      eventType: SupportAuditEventType.ATTACHMENT_DOWNLOADED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId: correlationId ?? null,
      metadata: { attachmentId: attachment.id },
    });

    return {
      buffer: fetched.buffer,
      mimeType: attachment.mimeType,
      fileName: attachment.originalFileName,
    };
  }

  async getSupportConfiguration(actor: AuthenticatedActor) {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_READ_PERMISSION,
      'You do not have permission to view support configuration',
    );
    return this.repository.getOrCreateActiveConfiguration();
  }

  async updateSupportConfiguration(
    actor: AuthenticatedActor,
    dto: UpdateSupportConfigurationDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      SUPPORT_TICKETS_MANAGE_PERMISSION,
      'You do not have permission to update support configuration',
    );

    const existing = await this.repository.getOrCreateActiveConfiguration();
    const updated = await this.prisma.supportConfiguration.update({
      where: { id: existing.id },
      data: {
        ...(dto.enabledCategories
          ? { enabledCategories: dto.enabledCategories.map((c) => c.trim().toUpperCase()) }
          : {}),
        ...(dto.defaultPriority !== undefined ? { defaultPriority: dto.defaultPriority } : {}),
        ...(dto.allowCustomerPrioritySuggestion !== undefined
          ? { allowCustomerPrioritySuggestion: dto.allowCustomerPrioritySuggestion }
          : {}),
        ...(dto.allowReopenResolved !== undefined
          ? { allowReopenResolved: dto.allowReopenResolved }
          : {}),
        ...(dto.allowReopenClosed !== undefined
          ? { allowReopenClosed: dto.allowReopenClosed }
          : {}),
        ...(dto.reopenWindowDays !== undefined ? { reopenWindowDays: dto.reopenWindowDays } : {}),
        ...(dto.maxAttachmentSizeBytes !== undefined
          ? { maxAttachmentSizeBytes: dto.maxAttachmentSizeBytes }
          : {}),
        ...(dto.maxAttachmentsPerMessage !== undefined
          ? { maxAttachmentsPerMessage: dto.maxAttachmentsPerMessage }
          : {}),
        ...(dto.allowedAttachmentMimeTypes
          ? {
              allowedAttachmentMimeTypes: dto.allowedAttachmentMimeTypes.map((m) =>
                m.trim().toLowerCase(),
              ),
            }
          : {}),
        ...(dto.slaTargets !== undefined
          ? { slaTargets: dto.slaTargets as unknown as Prisma.InputJsonValue }
          : {}),
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: SupportAuditEventType.CONFIGURATION_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId: correlationId ?? null,
    });

    return updated;
  }

  private async createStaffMessageInternal(params: {
    actor: Extract<AuthenticatedActor, { kind: 'STAFF' }>;
    actorUserId: string;
    ticketId: string;
    content: string;
    visibility: SupportMessageVisibility;
    correlationId?: string;
  }): Promise<SupportMessageResponseDto> {
    const sanitized = sanitizeSupportText(params.content);
    if (!sanitized) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_REQUIRED,
        'Message content cannot be empty',
      );
    }

    const result = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findTicketById(params.ticketId, tx);
      if (!existing) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      this.accessPolicy.assertStaffTicketQueueScope(params.actor, existing);

      await this.repository.lockTicketRowForUpdate(existing.id, tx);
      const locked = await this.repository.findTicketById(existing.id, tx);
      if (!locked) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Support ticket could not be found',
        );
      }

      const now = new Date();
      const message = await tx.supportMessage.create({
        data: {
          ticketId: locked.id,
          senderUserId: params.actorUserId,
          senderType: SupportMessageSenderType.STAFF,
          visibility: params.visibility,
          content: sanitized,
          createdAt: now,
        },
        include: {
          attachments: true,
          senderUser: {
            select: {
              id: true,
              staffProfile: { select: { fullName: true } },
              customerProfile: { select: { fullName: true } },
            },
          },
        },
      });

      const isPublic = params.visibility === SupportMessageVisibility.PUBLIC;
      const nextStatus =
        isPublic &&
        (locked.status === SupportTicketStatus.OPEN ||
          locked.status === SupportTicketStatus.ASSIGNED)
          ? SupportTicketStatus.IN_PROGRESS
          : locked.status;

      await tx.supportTicket.update({
        where: { id: locked.id },
        data: {
          status: nextStatus,
          ...(isPublic && !locked.firstResponseAt ? { firstResponseAt: now } : {}),
          lastActivityAt: now,
        },
      });

      if (nextStatus !== locked.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: locked.id,
            previousStatus: locked.status,
            newStatus: nextStatus,
            actorType: OrderStatusActorType.STAFF,
            actorUserId: params.actorUserId,
            reason: 'Staff posted initial public response',
            recordedAt: now,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          ticketId: locked.id,
          customerId: locked.customerId,
          eventType: isPublic
            ? SupportAuditEventType.MESSAGE_POSTED
            : SupportAuditEventType.INTERNAL_NOTE_ADDED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: params.actorUserId,
          correlationId: params.correlationId ?? null,
          metadata: { messageId: message.id, visibility: params.visibility },
        },
        tx,
      );

      return { ticket: locked, message, isPublic };
    });

    // Strict privacy rule: NEVER trigger customer notifications for INTERNAL notes
    if (result.isPublic) {
      await this.supportNotifications.notifyCustomerVisibleEvent({
        trigger: 'STAFF_REPLIED',
        dedupKey: `staff_reply_${result.message.id}`,
        ticketId: result.ticket.id,
        ticketNumber: result.ticket.ticketNumber,
        customerId: result.ticket.customerId,
        orderId: result.ticket.orderId,
        correlationId: params.correlationId,
      });
    }

    return this.toMessageDto(result.message);
  }

  private async validateOrderAndRelatedReferences(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' | 'GUEST' }>,
    dto: CreateSupportTicketDto,
  ): Promise<{
    orderId: string | null;
    paymentId: string | null;
    refundId: string | null;
    invoiceId: string | null;
    businessProfileId: string | null;
  }> {
    let resolvedOrderId = dto.orderId ?? null;
    let businessProfileId: string | null = null;

    if (actor.kind === 'GUEST') {
      const targetOrderId = resolvedOrderId ?? actor.orderId;
      if (targetOrderId !== actor.orderId) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Verified guest order could not be found',
        );
      }

      const guestOrder = await this.prisma.customerOrder.findUnique({
        where: { id: targetOrderId },
        select: {
          id: true,
          customerId: true,
          guestOtpVerificationStatus: true,
          guestOtpVerificationRef: true,
        },
      });
      this.accessPolicy.assertGuestOrderVerifiedForTicket(actor, guestOrder);
      resolvedOrderId = guestOrder!.id;
    } else if (resolvedOrderId) {
      const order = await this.prisma.customerOrder.findUnique({
        where: { id: resolvedOrderId },
        select: {
          id: true,
          customerId: true,
          customer: {
            select: {
              businessProfile: { select: { id: true } },
            },
          },
        },
      });
      if (!order || order.customerId !== actor.customerId) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Referenced order could not be found',
        );
      }
      businessProfileId = order.customer?.businessProfile?.id ?? null;
    } else {
      const bp = await this.prisma.businessProfile.findUnique({
        where: { customerId: actor.customerId },
        select: { id: true },
      });
      businessProfileId = bp?.id ?? null;
    }

    if (dto.paymentId) {
      const payment = await this.prisma.payment.findUnique({
        where: { id: dto.paymentId },
        select: {
          id: true,
          orderId: true,
          order: { select: { customerId: true } },
        },
      });
      const belongs =
        payment &&
        (actor.kind === 'CUSTOMER'
          ? payment.order.customerId === actor.customerId
          : payment.orderId === actor.orderId);
      if (!belongs || (resolvedOrderId && payment.orderId !== resolvedOrderId)) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Referenced payment could not be found',
        );
      }
      resolvedOrderId = resolvedOrderId ?? payment.orderId;
    }

    if (dto.refundId) {
      const refund = await this.prisma.refund.findUnique({
        where: { id: dto.refundId },
        select: {
          id: true,
          orderId: true,
          order: { select: { customerId: true } },
        },
      });
      const belongs =
        refund &&
        (actor.kind === 'CUSTOMER'
          ? refund.order.customerId === actor.customerId
          : refund.orderId === actor.orderId);
      if (!belongs || (resolvedOrderId && refund.orderId !== resolvedOrderId)) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Referenced refund could not be found',
        );
      }
      resolvedOrderId = resolvedOrderId ?? refund.orderId;
    }

    if (dto.invoiceId) {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: dto.invoiceId },
        select: {
          id: true,
          orderId: true,
          order: { select: { customerId: true } },
        },
      });
      const belongs =
        invoice &&
        (actor.kind === 'CUSTOMER'
          ? invoice.order.customerId === actor.customerId
          : invoice.orderId === actor.orderId);
      if (!belongs || (resolvedOrderId && invoice.orderId !== resolvedOrderId)) {
        throw new SupportException(
          HttpStatus.NOT_FOUND,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          'Referenced invoice could not be found',
        );
      }
      resolvedOrderId = resolvedOrderId ?? invoice.orderId;
    }

    return {
      orderId: resolvedOrderId,
      paymentId: dto.paymentId ?? null,
      refundId: dto.refundId ?? null,
      invoiceId: dto.invoiceId ?? null,
      businessProfileId,
    };
  }

  private toCustomerSummaryDto(ticket: SupportTicket): CustomerSupportTicketSummaryDto {
    return {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      subject: ticket.subject,
      category: ticket.category,
      priority: ticket.priority,
      status: ticket.status,
      channel: ticket.channel,
      orderId: ticket.orderId,
      lastActivityAt: ticket.lastActivityAt.toISOString(),
      createdAt: ticket.createdAt.toISOString(),
    };
  }

  private toAdminSummaryDto(ticket: SupportTicket, now = new Date()): AdminSupportTicketSummaryDto {
    const overdue = this.lifecycle.isTicketOverdue({
      status: ticket.status,
      firstResponseAt: ticket.firstResponseAt,
      slaFirstResponseTargetAt: ticket.slaFirstResponseTargetAt,
      slaResolutionTargetAt: ticket.slaResolutionTargetAt,
      now,
    });

    return {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      customerId: ticket.customerId,
      guestOrderId: ticket.guestOrderId,
      subject: ticket.subject,
      category: ticket.category,
      priority: ticket.priority,
      status: ticket.status,
      channel: ticket.channel,
      orderId: ticket.orderId,
      assignedStaffUserId: ticket.assignedStaffUserId,
      isOverdue: overdue.isOverdue,
      firstResponseOverdue: overdue.firstResponseOverdue,
      resolutionOverdue: overdue.resolutionOverdue,
      isEscalated: ticket.isEscalated,
      slaFirstResponseTargetAt: ticket.slaFirstResponseTargetAt?.toISOString() ?? null,
      slaResolutionTargetAt: ticket.slaResolutionTargetAt?.toISOString() ?? null,
      firstResponseAt: ticket.firstResponseAt?.toISOString() ?? null,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      lastActivityAt: ticket.lastActivityAt.toISOString(),
      createdAt: ticket.createdAt.toISOString(),
    };
  }

  private toAdminDetailDto(ticket: AdminTicketWithDetails): AdminSupportTicketDetailDto {
    return {
      ...this.toAdminSummaryDto(ticket),
      paymentId: ticket.paymentId,
      refundId: ticket.refundId,
      invoiceId: ticket.invoiceId,
      resolutionSummary: ticket.resolutionSummary,
      messages: ticket.messages.map((m) => this.toMessageDto(m)),
      statusHistory: ticket.statusHistory.map((h) => ({
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        actorUserId: h.actorUserId,
        reason: h.reason,
        recordedAt: h.recordedAt.toISOString(),
      })),
      assignmentHistory: ticket.assignmentHistory.map((a) => ({
        previousAssigneeUserId: a.previousAssigneeUserId,
        newAssigneeUserId: a.newAssigneeUserId,
        assignedByUserId: a.assignedByUserId,
        reason: a.reason,
        recordedAt: a.recordedAt.toISOString(),
      })),
    };
  }

  private toMessageDto(message: {
    id: string;
    senderType: SupportMessageSenderType;
    senderUserId: string | null;
    visibility: SupportMessageVisibility;
    content: string;
    createdAt: Date;
    senderUser?: {
      id: string;
      staffProfile: { fullName: string } | null;
      customerProfile: { fullName: string } | null;
    } | null;
    attachments: Array<{
      id: string;
      messageId: string;
      originalFileName: string;
      mimeType: string;
      fileSizeBytes: number;
      sha256Checksum: string;
      uploadedAt: Date;
    }>;
  }): SupportMessageResponseDto {
    const displayName =
      message.senderType === SupportMessageSenderType.STAFF
        ? (message.senderUser?.staffProfile?.fullName ?? 'Support Staff')
        : message.senderType === SupportMessageSenderType.CUSTOMER
          ? (message.senderUser?.customerProfile?.fullName ?? 'Customer')
          : 'System';

    return {
      messageId: message.id,
      senderType: message.senderType,
      senderUserId: message.senderUserId,
      senderDisplayName: displayName,
      visibility: message.visibility,
      content: message.content,
      createdAt: message.createdAt.toISOString(),
      attachments: message.attachments.map((a) => ({
        attachmentId: a.id,
        messageId: a.messageId,
        originalFileName: a.originalFileName,
        mimeType: a.mimeType,
        fileSizeBytes: a.fileSizeBytes,
        sha256Checksum: a.sha256Checksum,
        uploadedAt: a.uploadedAt.toISOString(),
      })),
    };
  }

  private async putBinarySafe(params: {
    bucketName: string;
    objectKey: string;
    buffer: Buffer;
    contentType: string;
    sha256Checksum: string;
  }): Promise<void> {
    try {
      await this.storageService.putPrivateBinaryObject({
        bucketName: params.bucketName,
        objectKey: params.objectKey,
        buffer: params.buffer,
        contentType: params.contentType,
        sha256Checksum: params.sha256Checksum,
        errorCode: SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE,
      });
    } catch (error) {
      if (error instanceof SupportException || error instanceof AppException) {
        throw error;
      }
      throw new SupportException(
        HttpStatus.SERVICE_UNAVAILABLE,
        SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE,
        'Support attachment storage is temporarily unavailable',
      );
    }
  }

  private async getBinarySafe(params: {
    bucketName: string;
    objectKey: string;
    expectedSha256?: string;
  }): Promise<{ buffer: Buffer }> {
    try {
      return await this.storageService.getPrivateBinaryObject({
        bucketName: params.bucketName,
        objectKey: params.objectKey,
        expectedSha256: params.expectedSha256,
        errorCode: SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE,
      });
    } catch (error) {
      if (error instanceof SupportException || error instanceof AppException) {
        throw error;
      }
      throw new SupportException(
        HttpStatus.SERVICE_UNAVAILABLE,
        SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE,
        'Support attachment storage is temporarily unavailable',
      );
    }
  }
}
