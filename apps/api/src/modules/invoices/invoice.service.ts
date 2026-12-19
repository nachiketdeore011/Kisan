import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { INVOICE_PDF_BACKOFF_DELAY_MS, INVOICE_PDF_MAX_RETRIES } from '@kisan/contracts';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import {
  BusinessVerificationStatus,
  DeliveryTaxPolicy,
  FulfilmentType,
  InvoiceAuditEventType,
  InvoiceDocumentFormat,
  InvoiceDocumentStatus,
  InvoiceStatus,
  InvoiceType,
  OrderStatus,
  OrderStatusActorType,
  PaymentStatus,
  type Prisma,
  TaxSupplyType,
} from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import type {
  AdminInvoiceListResponseDto,
  AdminInvoiceResponseDto,
  CustomerInvoiceResponseDto,
  GenerateInvoiceDto,
  GenerateInvoiceResponseDto,
  ListInvoicesQueryDto,
  UpsertCompanyTaxProfileDto,
  UpsertProductTaxClassificationDto,
  VoidInvoiceDto,
} from './dto/invoice.dto';
import { GstCalculatorService } from './gst-calculator.service';
import { isValidGstinFormat, resolveIndianGstState } from './gst-state-codes';
import { InvoiceAccessPolicy } from './invoice-access.policy';
import { INVOICE_ERROR_CODES, InvoiceException } from './invoice-errors';
import { InvoiceNumberingService } from './invoice-numbering.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { InvoiceQueueService } from './invoice.queue';
import { InvoiceRepository, type InvoiceWithDetails } from './invoice.repository';

const STALE_DOCUMENT_LOCK_MS = 5 * 60 * 1000;

const DELIVERY_STATUS_RANK: Partial<Record<OrderStatus, number>> = {
  [OrderStatus.PENDING_PAYMENT]: 0,
  [OrderStatus.CONFIRMED]: 1,
  [OrderStatus.PROCESSING]: 2,
  [OrderStatus.PACKED]: 3,
  [OrderStatus.DISPATCHED]: 4,
  [OrderStatus.DELIVERED]: 5,
  [OrderStatus.COMPLETED]: 6,
};

const PICKUP_STATUS_RANK: Partial<Record<OrderStatus, number>> = {
  [OrderStatus.PENDING_PAYMENT]: 0,
  [OrderStatus.CONFIRMED]: 1,
  [OrderStatus.PROCESSING]: 2,
  [OrderStatus.PACKED]: 3,
  [OrderStatus.READY_FOR_PICKUP]: 4,
  [OrderStatus.COMPLETED]: 6,
};

const ELIGIBLE_PAID_PAYMENT_STATUSES: ReadonlyArray<PaymentStatus> = [
  PaymentStatus.CAPTURED,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

@Injectable()
export class InvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: InvoiceRepository,
    private readonly accessPolicy: InvoiceAccessPolicy,
    private readonly gstCalculator: GstCalculatorService,
    private readonly numberingService: InvoiceNumberingService,
    private readonly pdfService: InvoicePdfService,
    private readonly storageService: MinioObjectStorageService,
    private readonly queueService: InvoiceQueueService,
    private readonly logger: StructuredLoggerService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  async generateInvoiceForOrder(
    actor: AuthenticatedActor,
    orderId: string,
    dto: GenerateInvoiceDto,
    correlationId?: string,
  ): Promise<{ response: GenerateInvoiceResponseDto; created: boolean }> {
    this.accessPolicy.assertMainAdminForGenerate(actor);

    const outcome = await this.issueInvoiceInternal({
      orderId,
      requestedInvoiceType: dto.invoiceType,
      isManual: true,
      actorUserId: actor.kind === 'STAFF' ? actor.userId : undefined,
      reason: dto.reason?.trim() || 'Manual MAIN_ADMIN invoice issuance',
      correlationId,
    });

    if (outcome.created) {
      await this.processInvoiceDocumentGeneration(outcome.invoice.id, correlationId);
    }

    const latest =
      (await this.repository.findInvoiceWithDetailsById(outcome.invoice.id)) ?? outcome.invoice;

    return {
      response: this.toGenerateResponseDto(latest),
      created: outcome.created,
    };
  }

  async processAutomaticOrderIssuance(
    orderId: string,
    correlationId?: string,
    triggerSource = 'order_fulfilment_worker',
  ): Promise<{ issued: boolean; invoiceId?: string; skippedReason?: string }> {
    try {
      const outcome = await this.issueInvoiceInternal({
        orderId,
        isManual: false,
        reason: `Automatic invoice issuance (${triggerSource})`,
        correlationId,
      });

      if (outcome.created) {
        await this.processInvoiceDocumentGeneration(outcome.invoice.id, correlationId);
      }

      return { issued: true, invoiceId: outcome.invoice.id };
    } catch (error) {
      if (error instanceof InvoiceException) {
        const blockingCodes = new Set<string>([
          INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
          INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          INVOICE_ERROR_CODES.INVOICE_PLACE_OF_SUPPLY_UNRESOLVED,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        ]);

        if (blockingCodes.has(error.errorCode)) {
          await this.repository
            .recordAuditEvent({
              orderId,
              eventType: InvoiceAuditEventType.ISSUANCE_BLOCKED_FOR_REVIEW,
              actorType: OrderStatusActorType.SYSTEM,
              reason: `${error.errorCode}: ${error.message}`.slice(0, 500),
              correlationId: correlationId ?? null,
              metadata: { details: error.details as unknown as Prisma.InputJsonValue },
            })
            .catch(() => undefined);
        }

        this.logger.logStructured('warn', {
          context: 'InvoiceService',
          requestId: correlationId ?? 'unknown',
          action: 'automatic_invoice_issuance_skipped',
          orderId,
          errorCode: error.errorCode,
        });

        return { issued: false, skippedReason: error.errorCode };
      }

      throw error;
    }
  }

  async processInvoiceDocumentGeneration(
    invoiceId: string,
    correlationId?: string,
  ): Promise<{ generated: boolean; status: InvoiceDocumentStatus }> {
    const staleLockBefore = new Date(Date.now() - STALE_DOCUMENT_LOCK_MS);

    const claimed = await this.repository.runInTransaction(async (tx) => {
      const doc = await this.repository.findDocumentByInvoiceId(invoiceId, tx);
      if (!doc) {
        return null;
      }

      await this.repository.lockInvoiceDocumentRowForUpdate(doc.id, tx);
      const lockedDoc = await this.repository.findDocumentByInvoiceId(invoiceId, tx);
      if (!lockedDoc || lockedDoc.generationStatus === InvoiceDocumentStatus.GENERATED) {
        return null;
      }

      const claimRes = await this.repository.claimDocumentForGeneration(
        lockedDoc.id,
        staleLockBefore,
        tx,
      );
      if (claimRes.count !== 1) {
        return null;
      }

      const invoice = await this.repository.findInvoiceWithDetailsById(invoiceId, tx);
      if (!invoice) {
        return null;
      }

      const taxProfile = await this.repository.findCompanyTaxProfileById(
        invoice.companyTaxProfileId,
        tx,
      );

      return { doc: lockedDoc, invoice, taxProfile };
    });

    if (!claimed) {
      const current = await this.repository.findDocumentByInvoiceId(invoiceId);
      return {
        generated: false,
        status: current?.generationStatus ?? InvoiceDocumentStatus.PENDING,
      };
    }

    const { doc, invoice, taxProfile } = claimed;

    try {
      let logoBuffer: Buffer | null = null;
      if (taxProfile?.logoStorageKey) {
        logoBuffer = await this.storageService.getOptionalObjectBuffer(
          doc.bucketName,
          taxProfile.logoStorageKey,
        );
      }

      const pdfResult = await this.pdfService.generatePdf({
        invoiceNumber: invoice.invoiceNumber,
        invoiceType: invoice.invoiceType,
        status: invoice.status,
        financialYear: invoice.financialYear,
        issuedAt: invoice.issuedAt,
        supplyType: invoice.supplyType,
        placeOfSupplyStateName: invoice.placeOfSupplyStateName,
        placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
        sellerLegalName: invoice.sellerLegalName,
        sellerGstin: invoice.sellerGstin,
        sellerStateName: invoice.sellerStateName,
        sellerStateCode: invoice.sellerStateCode,
        sellerAddressLines: this.formatAddressSnapshotLines(invoice.sellerAddressSnapshot),
        sellerContactText: this.formatContactSnapshot(invoice.sellerContactSnapshot),
        buyerName: invoice.buyerName,
        buyerGstin: invoice.buyerGstin,
        buyerGstinVerified: invoice.buyerGstinVerified,
        buyerBillingAddressLines: this.formatAddressSnapshotLines(
          invoice.buyerBillingAddressSnapshot,
        ),
        buyerShippingAddressLines: invoice.buyerShippingAddressSnapshot
          ? this.formatAddressSnapshotLines(invoice.buyerShippingAddressSnapshot)
          : null,
        totalItemValuePaise: invoice.totalItemValuePaise,
        discountAmountPaise: invoice.discountAmountPaise,
        taxableValuePaise: invoice.taxableValuePaise,
        cgstAmountPaise: invoice.cgstAmountPaise,
        sgstAmountPaise: invoice.sgstAmountPaise,
        igstAmountPaise: invoice.igstAmountPaise,
        totalTaxAmountPaise: invoice.totalTaxAmountPaise,
        deliveryChargePaise: invoice.deliveryChargePaise,
        deliveryTaxRateBps: invoice.deliveryTaxRateBps,
        packagingFeePaise: invoice.packagingFeePaise,
        roundingAdjustmentPaise: invoice.roundingAdjustmentPaise,
        grandTotalPaise: invoice.grandTotalPaise,
        invoiceTerms:
          (invoice.taxConfigurationSnapshot as { invoiceTerms?: string | null } | null)
            ?.invoiceTerms ?? null,
        logoBuffer,
        lines: invoice.lines.map((l) => ({
          lineNumber: l.lineNumber,
          productNameSnapshot: l.productNameSnapshot,
          variantNameSnapshot: l.variantNameSnapshot,
          skuSnapshot: l.skuSnapshot,
          hsnSacSnapshot: l.hsnSacSnapshot,
          quantity: l.quantity,
          unitPricePaise: l.unitPricePaise,
          discountAllocationPaise: l.discountAllocationPaise,
          taxableValuePaise: l.taxableValuePaise,
          gstRateBps: l.gstRateBps,
          cgstAmountPaise: l.cgstAmountPaise,
          sgstAmountPaise: l.sgstAmountPaise,
          igstAmountPaise: l.igstAmountPaise,
          totalTaxAmountPaise: l.totalTaxAmountPaise,
          finalLineAmountPaise: l.finalLineAmountPaise,
        })),
      });

      await this.storageService.putPrivatePdfObject({
        bucketName: doc.bucketName,
        objectKey: doc.storageObjectKey,
        buffer: pdfResult.buffer,
        sha256Checksum: pdfResult.sha256Checksum,
      });

      const nextAttemptCount = doc.attemptCount + 1;
      await this.repository.runInTransaction(async (tx) => {
        await tx.invoiceDocument.update({
          where: { id: doc.id },
          data: {
            generationStatus: InvoiceDocumentStatus.GENERATED,
            attemptCount: nextAttemptCount,
            fileSizeBytes: pdfResult.fileSizeBytes,
            sha256Checksum: pdfResult.sha256Checksum,
            generatedAt: new Date(),
            lockedAt: null,
            nextRetryAt: null,
            safeErrorCode: null,
            safeErrorMessage: null,
          },
        });

        await this.repository.recordAuditEvent(
          {
            invoiceId: invoice.id,
            orderId: invoice.orderId,
            eventType: InvoiceAuditEventType.DOCUMENT_GENERATED,
            actorType: OrderStatusActorType.SYSTEM,
            reason: 'Invoice PDF generated and stored privately',
            correlationId: correlationId ?? null,
            metadata: {
              fileName: doc.fileName,
              fileSizeBytes: pdfResult.fileSizeBytes,
              sha256Checksum: pdfResult.sha256Checksum,
            },
          },
          tx,
        );
      });

      this.logger.logStructured('info', {
        context: 'InvoiceService',
        requestId: correlationId ?? 'unknown',
        action: 'invoice_document_generated',
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        fileSizeBytes: pdfResult.fileSizeBytes,
      });

      return { generated: true, status: InvoiceDocumentStatus.GENERATED };
    } catch (error) {
      const nextAttemptCount = doc.attemptCount + 1;
      const canRetry = nextAttemptCount < doc.maxRetries;
      const delayMs = INVOICE_PDF_BACKOFF_DELAY_MS * Math.pow(2, Math.max(0, nextAttemptCount - 1));
      const nextRetryAt = canRetry ? new Date(Date.now() + delayMs) : null;
      const safeErrorCode =
        error instanceof AppException
          ? error.errorCode
          : INVOICE_ERROR_CODES.INVOICE_DOCUMENT_UNAVAILABLE;
      const safeErrorMessage =
        error instanceof AppException
          ? error.message.slice(0, 300)
          : 'Invoice PDF generation or storage failed';

      await this.repository.runInTransaction(async (tx) => {
        await tx.invoiceDocument.update({
          where: { id: doc.id },
          data: {
            generationStatus: InvoiceDocumentStatus.FAILED,
            attemptCount: nextAttemptCount,
            lockedAt: null,
            nextRetryAt,
            safeErrorCode,
            safeErrorMessage,
          },
        });

        await this.repository.recordAuditEvent(
          {
            invoiceId: invoice.id,
            orderId: invoice.orderId,
            eventType: InvoiceAuditEventType.DOCUMENT_GENERATION_FAILED,
            actorType: OrderStatusActorType.SYSTEM,
            reason: `${safeErrorCode}: ${safeErrorMessage}`.slice(0, 500),
            correlationId: correlationId ?? null,
            metadata: { attemptCount: nextAttemptCount, retryScheduled: canRetry },
          },
          tx,
        );
      });

      if (canRetry) {
        await this.queueService.enqueuePdfGeneration(
          { invoiceId: invoice.id, correlationId, reason: 'retry_after_failure' },
          { delayMs, attemptSequence: nextAttemptCount },
        );
      }

      this.logger.logStructured('warn', {
        context: 'InvoiceService',
        requestId: correlationId ?? 'unknown',
        action: 'invoice_document_generation_failed',
        invoiceId: invoice.id,
        attemptCount: nextAttemptCount,
        errorCode: safeErrorCode,
      });

      return { generated: false, status: InvoiceDocumentStatus.FAILED };
    }
  }

  async retryInvoiceDocumentGeneration(
    actor: AuthenticatedActor,
    invoiceId: string,
    correlationId?: string,
  ): Promise<GenerateInvoiceResponseDto> {
    this.accessPolicy.assertMainAdminForGenerate(actor);

    const existing = await this.repository.findInvoiceWithDetailsById(invoiceId);
    if (!existing) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
        'Invoice was not found',
      );
    }

    if (existing.document?.generationStatus === InvoiceDocumentStatus.GENERATED) {
      return this.toGenerateResponseDto(existing);
    }

    await this.repository.recordAuditEvent({
      invoiceId: existing.id,
      orderId: existing.orderId,
      eventType: InvoiceAuditEventType.DOCUMENT_REGENERATION_REQUESTED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.kind === 'STAFF' ? actor.userId : null,
      reason: 'Manual document regeneration requested by MAIN_ADMIN',
      correlationId: correlationId ?? null,
    });

    const result = await this.processInvoiceDocumentGeneration(existing.id, correlationId);
    if (result.status !== InvoiceDocumentStatus.GENERATED) {
      throw new InvoiceException(
        HttpStatus.SERVICE_UNAVAILABLE,
        INVOICE_ERROR_CODES.INVOICE_DOCUMENT_UNAVAILABLE,
        'Invoice PDF generation or storage is currently unavailable',
      );
    }

    const updated = (await this.repository.findInvoiceWithDetailsById(existing.id)) ?? existing;
    return this.toGenerateResponseDto(updated);
  }

  async recoverDueInvoiceDocuments(
    limit = 25,
    processInlineWhenQueueUnavailable = false,
  ): Promise<{ scanned: number; queued: number; processedInline: number }> {
    const now = new Date();
    const staleLockBefore = new Date(now.getTime() - STALE_DOCUMENT_LOCK_MS);
    const due = await this.repository.findDueDocumentsForRecovery(limit, staleLockBefore, now);

    let queued = 0;
    let processedInline = 0;

    for (const doc of due) {
      const ok = await this.queueService.enqueuePdfGeneration(
        { invoiceId: doc.invoiceId, reason: 'durable_recovery' },
        { attemptSequence: doc.attemptCount + 1 },
      );
      if (ok) {
        queued += 1;
      } else if (processInlineWhenQueueUnavailable) {
        const res = await this.processInvoiceDocumentGeneration(
          doc.invoiceId,
          `recovery-${doc.invoiceId}`,
        );
        if (res.generated) {
          processedInline += 1;
        }
      }
    }

    return { scanned: due.length, queued, processedInline };
  }

  async getAdminInvoiceById(
    actor: AuthenticatedActor,
    invoiceId: string,
  ): Promise<AdminInvoiceResponseDto> {
    this.accessPolicy.assertCanReadAdminInvoices(actor);

    const invoice = await this.repository.findInvoiceWithDetailsById(invoiceId);
    if (!invoice) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
        'Invoice was not found',
      );
    }

    return this.toAdminResponseDto(invoice);
  }

  async listAdminInvoices(
    actor: AuthenticatedActor,
    query: ListInvoicesQueryDto,
  ): Promise<AdminInvoiceListResponseDto> {
    this.accessPolicy.assertCanReadAdminInvoices(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined;
    const toDate = query.toDate ? new Date(query.toDate) : undefined;

    if (fromDate && Number.isNaN(fromDate.getTime())) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'fromDate is invalid',
        [{ field: 'fromDate', code: 'INVALID_DATE', message: 'Invalid ISO 8601 date' }],
      );
    }
    if (toDate && Number.isNaN(toDate.getTime())) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'toDate is invalid',
        [{ field: 'toDate', code: 'INVALID_DATE', message: 'Invalid ISO 8601 date' }],
      );
    }
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'fromDate must not be later than toDate',
        [{ field: 'fromDate', code: 'INVALID_DATE_RANGE', message: 'Start date exceeds end date' }],
      );
    }

    const { items, total } = await this.repository.listAdminInvoices({
      page,
      limit,
      invoiceNumber: query.invoiceNumber,
      orderId: query.orderId,
      invoiceType: query.invoiceType,
      financialYear: query.financialYear,
      status: query.status,
      fromDate,
      toDate,
    });

    return {
      items: items.map((item) => this.toAdminResponseDto(item)),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async downloadAdminInvoicePdf(
    actor: AuthenticatedActor,
    invoiceId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    this.accessPolicy.assertCanReadAdminInvoices(actor);

    const invoice = await this.repository.findInvoiceWithDetailsById(invoiceId);
    if (!invoice) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
        'Invoice was not found',
      );
    }

    return this.fetchVerifiedInvoicePdf(
      invoice,
      OrderStatusActorType.STAFF,
      actor.kind === 'STAFF' ? actor.userId : null,
      correlationId,
    );
  }

  async getCustomerOrderInvoice(
    actor: AuthenticatedActor,
    orderId: string,
  ): Promise<CustomerInvoiceResponseDto> {
    const order = await this.repository.findOrderOwnership(orderId);
    this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, order);

    const invoice = await this.repository.findIssuedInvoiceByOrderId(order.id);
    if (!invoice) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
        'No issued invoice exists for this order',
      );
    }

    return this.toCustomerResponseDto(invoice);
  }

  async downloadCustomerOrderInvoicePdf(
    actor: AuthenticatedActor,
    orderId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    const order = await this.repository.findOrderOwnership(orderId);
    this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, order);

    const invoice = await this.repository.findIssuedInvoiceByOrderId(order.id);
    if (!invoice) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
        'No issued invoice exists for this order',
      );
    }

    const actorType =
      actor.kind === 'GUEST' ? OrderStatusActorType.GUEST : OrderStatusActorType.CUSTOMER;
    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;

    return this.fetchVerifiedInvoicePdf(invoice, actorType, actorUserId, correlationId);
  }

  async voidInvoice(
    actor: AuthenticatedActor,
    invoiceId: string,
    dto: VoidInvoiceDto,
    correlationId?: string,
  ): Promise<AdminInvoiceResponseDto> {
    this.accessPolicy.assertMainAdminForGenerate(actor);

    const voided = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findInvoiceWithDetailsById(invoiceId, tx);
      if (!existing) {
        throw new InvoiceException(
          HttpStatus.NOT_FOUND,
          INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
          'Invoice was not found',
        );
      }

      if (existing.status === InvoiceStatus.VOIDED) {
        return existing;
      }

      const actorUserId = actor.kind === 'STAFF' ? actor.userId : null;
      await tx.invoice.update({
        where: { id: existing.id },
        data: {
          status: InvoiceStatus.VOIDED,
          voidedAt: new Date(),
          voidedByUserId: actorUserId,
          voidReason: dto.reason.trim(),
        },
      });

      await this.repository.recordAuditEvent(
        {
          invoiceId: existing.id,
          orderId: existing.orderId,
          eventType: InvoiceAuditEventType.INVOICE_VOIDED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId,
          reason: dto.reason.trim(),
          correlationId: correlationId ?? null,
        },
        tx,
      );

      return (await this.repository.findInvoiceWithDetailsById(existing.id, tx)) ?? existing;
    });

    return this.toAdminResponseDto(voided);
  }

  async upsertCompanyTaxProfile(actor: AuthenticatedActor, dto: UpsertCompanyTaxProfileDto) {
    this.accessPolicy.assertMainAdminForTaxConfiguration(actor);

    const resolvedState = resolveIndianGstState(dto.stateCode);
    if (!resolvedState) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'Invalid Indian GST state code',
        [{ field: 'stateCode', code: 'INVALID_STATE_CODE', message: 'Unknown GST state code' }],
      );
    }

    if (!isValidGstinFormat(dto.gstin) || dto.gstin.slice(0, 2) !== resolvedState.code) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'Seller GSTIN format or state code prefix is invalid',
        [
          {
            field: 'gstin',
            code: 'INVALID_GSTIN',
            message: 'GSTIN must be valid and begin with the seller state code',
          },
        ],
      );
    }

    if (
      dto.deliveryChargeTaxPolicy === DeliveryTaxPolicy.CONFIGURED_RATE &&
      (dto.deliveryChargeGstRateBps === undefined || !dto.deliveryChargeHsnSacCode?.trim())
    ) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'Delivery SAC code and GST rate are required for CONFIGURED_RATE policy',
      );
    }

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'effectiveTo must be after effectiveFrom',
      );
    }

    const actorUserId = actor.kind === 'STAFF' ? actor.userId : '';

    return this.repository.runInTransaction(async (tx) => {
      await tx.companyTaxProfile.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });

      const maxVersion = await this.repository.findMaxCompanyTaxProfileVersion(tx);
      return tx.companyTaxProfile.create({
        data: {
          version: maxVersion + 1,
          isActive: true,
          legalBusinessName: dto.legalBusinessName.trim(),
          tradeName: dto.tradeName?.trim() || null,
          gstin: dto.gstin.trim().toUpperCase(),
          registeredAddressLine1: dto.registeredAddressLine1.trim(),
          registeredAddressLine2: dto.registeredAddressLine2?.trim() || null,
          city: dto.city.trim(),
          stateName: dto.stateName.trim(),
          stateCode: resolvedState.code,
          pinCode: dto.pinCode.trim(),
          country: 'IN',
          contactPhone: dto.contactPhone?.trim() || null,
          contactEmail: dto.contactEmail?.trim() || null,
          logoStorageKey: dto.logoStorageKey?.trim() || null,
          invoiceSeries: (dto.invoiceSeries ?? 'INV').trim().toUpperCase(),
          creditNoteSeries: (dto.creditNoteSeries ?? 'CN').trim().toUpperCase(),
          autoIssueCreditNotesOnApproved: dto.autoIssueCreditNotesOnApproved ?? false,
          financialYearStartMonth: dto.financialYearStartMonth ?? 4,
          deliveryTriggerStatus: dto.deliveryTriggerStatus ?? OrderStatus.DISPATCHED,
          pickupTriggerStatus: dto.pickupTriggerStatus ?? OrderStatus.READY_FOR_PICKUP,
          discountAllocationPolicy: dto.discountAllocationPolicy,
          roundingPolicy: dto.roundingPolicy,
          deliveryChargeTaxPolicy: dto.deliveryChargeTaxPolicy,
          deliveryChargeHsnSacCode: dto.deliveryChargeHsnSacCode?.trim() || null,
          deliveryChargeGstRateBps: dto.deliveryChargeGstRateBps ?? null,
          invoiceTerms: dto.invoiceTerms?.trim() || null,
          caReviewerReference: dto.caReviewerReference?.trim() || null,
          caReviewedAt: dto.caReviewerReference ? new Date() : null,
          effectiveFrom,
          effectiveTo,
          createdByUserId: actorUserId,
          approvedByUserId: actorUserId,
          approvedAt: new Date(),
        },
      });
    });
  }

  async getActiveCompanyTaxProfile(actor: AuthenticatedActor) {
    this.accessPolicy.assertMainAdminForTaxConfiguration(actor);
    const profile = await this.repository.findActiveCompanyTaxProfile(new Date());
    if (!profile) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
        'No active company tax profile is configured',
      );
    }
    return profile;
  }

  async upsertProductTaxClassification(
    actor: AuthenticatedActor,
    productId: string,
    dto: UpsertProductTaxClassificationDto,
  ) {
    this.accessPolicy.assertMainAdminForTaxConfiguration(actor);

    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'Product was not found',
      );
    }

    if (dto.productVariantId) {
      const variant = await this.prisma.productVariant.findUnique({
        where: { id: dto.productVariantId },
        select: { id: true, productId: true },
      });
      if (!variant || variant.productId !== productId) {
        throw new InvoiceException(
          HttpStatus.BAD_REQUEST,
          INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
          'Product variant does not belong to the specified product',
        );
      }
    }

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new InvoiceException(
        HttpStatus.BAD_REQUEST,
        INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
        'effectiveTo must be after effectiveFrom',
      );
    }

    const actorUserId = actor.kind === 'STAFF' ? actor.userId : '';

    return this.repository.runInTransaction(async (tx) => {
      await tx.productTaxClassification.updateMany({
        where: {
          productId,
          productVariantId: dto.productVariantId ?? null,
          isActive: true,
        },
        data: { isActive: false },
      });

      return tx.productTaxClassification.create({
        data: {
          productId,
          productVariantId: dto.productVariantId ?? null,
          hsnSacCode: dto.hsnSacCode.trim(),
          taxRateBps: dto.taxRateBps,
          isTaxExempt: dto.isTaxExempt ?? dto.taxRateBps === 0,
          taxCategoryLabel: dto.taxCategoryLabel?.trim() || null,
          verifiedByCaReference: dto.verifiedByCaReference?.trim() || null,
          effectiveFrom,
          effectiveTo,
          isActive: true,
          configuredByUserId: actorUserId,
          approvedByUserId: actorUserId,
          approvedAt: new Date(),
        },
      });
    });
  }

  async getProductTaxClassifications(actor: AuthenticatedActor, productId: string) {
    this.accessPolicy.assertMainAdminForTaxConfiguration(actor);
    return this.prisma.productTaxClassification.findMany({
      where: { productId },
      orderBy: [{ isActive: 'desc' }, { effectiveFrom: 'desc' }],
    });
  }

  /**
   * Read-only helper for future credit-note workflows: provides immutable invoice & line tax snapshots
   * linked to a refunded order without ever mutating the issued invoice.
   */
  async getCreditNoteTaxBasisForOrder(orderId: string) {
    const invoice = await this.repository.findInvoiceForCreditNoteContext(orderId);
    if (!invoice) {
      return null;
    }

    return {
      originalInvoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceType: invoice.invoiceType,
      financialYear: invoice.financialYear,
      supplyType: invoice.supplyType,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      sellerGstin: invoice.sellerGstin,
      buyerGstin: invoice.buyerGstin,
      taxableValuePaise: invoice.taxableValuePaise,
      cgstAmountPaise: invoice.cgstAmountPaise,
      sgstAmountPaise: invoice.sgstAmountPaise,
      igstAmountPaise: invoice.igstAmountPaise,
      grandTotalPaise: invoice.grandTotalPaise,
      lines: invoice.lines.map((line) => ({
        invoiceLineId: line.id,
        orderItemId: line.orderItemId,
        hsnSacSnapshot: line.hsnSacSnapshot,
        quantity: line.quantity,
        taxableValuePaise: line.taxableValuePaise,
        gstRateBps: line.gstRateBps,
        cgstAmountPaise: line.cgstAmountPaise,
        sgstAmountPaise: line.sgstAmountPaise,
        igstAmountPaise: line.igstAmountPaise,
        finalLineAmountPaise: line.finalLineAmountPaise,
      })),
    };
  }

  private async issueInvoiceInternal(params: {
    orderId: string;
    requestedInvoiceType?: InvoiceType;
    isManual: boolean;
    actorUserId?: string;
    reason?: string;
    correlationId?: string;
  }): Promise<{ invoice: InvoiceWithDetails; created: boolean }> {
    const issuedAt = new Date();
    const bucketName = this.storageService.getDefaultInvoicesBucket();

    const outcome = await this.repository.runInTransaction(async (tx) => {
      const existingOrder = await this.repository.findOrderForInvoicing(params.orderId, tx);
      if (!existingOrder) {
        throw new InvoiceException(
          HttpStatus.NOT_FOUND,
          INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND,
          'Order was not found',
        );
      }

      await this.repository.lockOrderRowForUpdate(existingOrder.id, tx);

      const alreadyIssued = await this.repository.findIssuedInvoiceByOrderId(existingOrder.id, tx);
      if (alreadyIssued) {
        return { invoice: alreadyIssued, created: false };
      }

      if (
        existingOrder.orderStatus === OrderStatus.CANCELLED ||
        existingOrder.orderStatus === OrderStatus.FAILED
      ) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_READY,
          'Cancelled or failed orders cannot be invoiced',
        );
      }

      const paidPayment = existingOrder.payments.find(
        (p) =>
          ELIGIBLE_PAID_PAYMENT_STATUSES.includes(p.status) &&
          p.capturedAmountPaise >= existingOrder.totalPayablePaise,
      );

      if (!paidPayment) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_PAID,
          'Order payment has not been successfully captured in full',
        );
      }

      const taxProfile = await this.repository.findActiveCompanyTaxProfile(issuedAt, tx);
      if (
        !taxProfile ||
        !taxProfile.legalBusinessName.trim() ||
        !isValidGstinFormat(taxProfile.gstin)
      ) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
          'Active verified company tax profile is missing or incomplete',
        );
      }

      const sellerState = resolveIndianGstState(taxProfile.stateCode);
      if (!sellerState) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
          'Seller GST state code configuration is invalid',
        );
      }

      const fulfilmentType =
        existingOrder.fulfilment?.fulfilmentType ?? FulfilmentType.HOME_DELIVERY;
      this.assertOrderFulfilmentMilestoneReached(
        existingOrder.orderStatus,
        fulfilmentType,
        taxProfile.deliveryTriggerStatus,
        taxProfile.pickupTriggerStatus,
      );

      const buyerAndSupply = this.resolveBuyerAndPlaceOfSupply({
        order: existingOrder,
        requestedInvoiceType: params.requestedInvoiceType,
        fulfilmentType,
        sellerStateCode: sellerState.code,
      });

      const lineInputs = [];
      for (const item of existingOrder.items) {
        const snapshotJson = item.productSnapshot as { productId?: string } | null;
        const productId = item.productVariant?.productId ?? snapshotJson?.productId ?? null;
        const classification = await this.repository.findEffectiveProductTaxClassification(
          {
            productId,
            productVariantId: item.productVariantId,
            atTime: issuedAt,
          },
          tx,
        );

        if (!classification) {
          throw new InvoiceException(
            HttpStatus.CONFLICT,
            INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
            `Verified GST tax classification is missing or expired for SKU ${item.skuSnapshot}`,
            [
              {
                field: 'items',
                code: 'TAX_CLASSIFICATION_MISSING',
                message: `Missing active HSN/SAC and GST rate for SKU ${item.skuSnapshot}`,
              },
            ],
          );
        }

        lineInputs.push({
          orderItemId: item.id,
          productId,
          productVariantId: item.productVariantId,
          taxClassificationId: classification.id,
          productNameSnapshot: item.productNameSnapshot,
          variantNameSnapshot: item.variantNameSnapshot,
          skuSnapshot: item.skuSnapshot,
          hsnSacSnapshot: classification.hsnSacCode,
          quantity: item.quantity,
          unitPricePaise: item.unitSellingPricePaise,
          lineSubtotalPaise: item.lineSubtotalPaise,
          existingDiscountAllocationPaise: item.discountAllocationPaise,
          existingTaxAmountPaise: item.taxAmountPaise,
          gstRateBps: classification.taxRateBps,
        });
      }

      const calcResult = this.gstCalculator.calculate({
        orderSubtotalPaise: existingOrder.productSubtotalPaise,
        orderDiscountAmountPaise: existingOrder.discountAmountPaise,
        orderTaxAmountPaise: existingOrder.taxAmountPaise,
        orderDeliveryFeePaise: existingOrder.deliveryFeePaise,
        orderPackagingFeePaise: existingOrder.packagingFeePaise,
        orderTotalPayablePaise: existingOrder.totalPayablePaise,
        supplyType: buyerAndSupply.supplyType,
        discountAllocationPolicy: taxProfile.discountAllocationPolicy,
        roundingPolicy: taxProfile.roundingPolicy,
        deliveryChargeTaxPolicy: taxProfile.deliveryChargeTaxPolicy,
        deliveryChargeGstRateBps: taxProfile.deliveryChargeGstRateBps,
        deliveryChargeHsnSacCode: taxProfile.deliveryChargeHsnSacCode,
        lines: lineInputs,
      });

      const allocatedNumber = await this.numberingService.allocateNextInvoiceNumber(tx, {
        invoiceSeries: taxProfile.invoiceSeries,
        financialYearStartMonth: taxProfile.financialYearStartMonth,
        issuedAt,
      });

      const invoiceId = randomUUID();
      const documentId = randomUUID();
      const safeFileBase = allocatedNumber.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '-');
      const fileName = `${safeFileBase}.pdf`;
      const storageObjectKey = `invoices/${allocatedNumber.financialYear}/${invoiceId}/${documentId}.pdf`;

      await tx.invoice.create({
        data: {
          id: invoiceId,
          invoiceNumber: allocatedNumber.invoiceNumber,
          orderId: existingOrder.id,
          paymentId: paidPayment.id,
          companyTaxProfileId: taxProfile.id,
          invoiceType: buyerAndSupply.invoiceType,
          status: InvoiceStatus.ISSUED,
          financialYear: allocatedNumber.financialYear,
          invoiceSeries: allocatedNumber.invoiceSeries,
          sequenceNumber: allocatedNumber.sequenceNumber,
          currency: 'INR',
          supplyType: calcResult.supplyType,
          placeOfSupplyStateName: buyerAndSupply.placeOfSupplyStateName,
          placeOfSupplyStateCode: buyerAndSupply.placeOfSupplyStateCode,
          sellerLegalName: taxProfile.legalBusinessName,
          sellerGstin: taxProfile.gstin,
          sellerAddressSnapshot: {
            addressLine1: taxProfile.registeredAddressLine1,
            addressLine2: taxProfile.registeredAddressLine2,
            city: taxProfile.city,
            state: taxProfile.stateName,
            stateCode: taxProfile.stateCode,
            pinCode: taxProfile.pinCode,
            country: taxProfile.country,
          },
          sellerStateName: taxProfile.stateName,
          sellerStateCode: taxProfile.stateCode,
          sellerContactSnapshot: {
            phone: taxProfile.contactPhone,
            email: taxProfile.contactEmail,
          },
          buyerName: buyerAndSupply.buyerName,
          buyerGstin: buyerAndSupply.buyerGstin,
          buyerGstinVerified: buyerAndSupply.buyerGstinVerified,
          buyerBusinessProfileId: buyerAndSupply.buyerBusinessProfileId,
          buyerBillingAddressSnapshot: buyerAndSupply.buyerBillingAddressSnapshot,
          buyerShippingAddressSnapshot: buyerAndSupply.buyerShippingAddressSnapshot ?? undefined,
          buyerContactSnapshot: buyerAndSupply.buyerContactSnapshot,
          totalItemValuePaise: calcResult.totalItemValuePaise,
          discountAmountPaise: calcResult.discountAmountPaise,
          taxableValuePaise: calcResult.taxableValuePaise,
          cgstAmountPaise: calcResult.cgstAmountPaise,
          sgstAmountPaise: calcResult.sgstAmountPaise,
          igstAmountPaise: calcResult.igstAmountPaise,
          totalTaxAmountPaise: calcResult.totalTaxAmountPaise,
          deliveryChargePaise: calcResult.deliveryChargePaise,
          deliveryTaxableValuePaise: calcResult.deliveryTaxableValuePaise,
          deliveryTaxRateBps: calcResult.deliveryTaxRateBps,
          deliveryCgstPaise: calcResult.deliveryCgstPaise,
          deliverySgstPaise: calcResult.deliverySgstPaise,
          deliveryIgstPaise: calcResult.deliveryIgstPaise,
          packagingFeePaise: calcResult.packagingFeePaise,
          roundingAdjustmentPaise: calcResult.roundingAdjustmentPaise,
          grandTotalPaise: calcResult.grandTotalPaise,
          taxConfigurationSnapshot: {
            companyTaxProfileVersion: taxProfile.version,
            discountAllocationPolicy: taxProfile.discountAllocationPolicy,
            roundingPolicy: taxProfile.roundingPolicy,
            deliveryChargeTaxPolicy: taxProfile.deliveryChargeTaxPolicy,
            deliveryChargeHsnSacCode: taxProfile.deliveryChargeHsnSacCode,
            deliveryChargeGstRateBps: taxProfile.deliveryChargeGstRateBps,
            invoiceTerms: taxProfile.invoiceTerms,
            caReviewerReference: taxProfile.caReviewerReference,
          },
          isManualIssuance: params.isManual,
          issuedByUserId: params.actorUserId ?? null,
          issuedAt,
          lines: {
            create: calcResult.lines.map((line) => ({
              lineNumber: line.lineNumber,
              orderItemId: line.orderItemId,
              productId: line.productId,
              productVariantId: line.productVariantId,
              taxClassificationId: line.taxClassificationId,
              productNameSnapshot: line.productNameSnapshot,
              variantNameSnapshot: line.variantNameSnapshot,
              skuSnapshot: line.skuSnapshot,
              hsnSacSnapshot: line.hsnSacSnapshot,
              quantity: line.quantity,
              unitPricePaise: line.unitPricePaise,
              grossLineAmountPaise: line.grossLineAmountPaise,
              discountAllocationPaise: line.discountAllocationPaise,
              taxableValuePaise: line.taxableValuePaise,
              gstRateBps: line.gstRateBps,
              cgstRateBps: line.cgstRateBps,
              sgstRateBps: line.sgstRateBps,
              igstRateBps: line.igstRateBps,
              cgstAmountPaise: line.cgstAmountPaise,
              sgstAmountPaise: line.sgstAmountPaise,
              igstAmountPaise: line.igstAmountPaise,
              totalTaxAmountPaise: line.totalTaxAmountPaise,
              finalLineAmountPaise: line.finalLineAmountPaise,
            })),
          },
          document: {
            create: {
              id: documentId,
              documentFormat: InvoiceDocumentFormat.PDF,
              bucketName,
              storageObjectKey,
              fileName,
              mimeType: 'application/pdf',
              generationStatus: InvoiceDocumentStatus.PENDING,
              maxRetries: INVOICE_PDF_MAX_RETRIES,
            },
          },
        },
      });

      await this.repository.recordAuditEvent(
        {
          invoiceId,
          orderId: existingOrder.id,
          eventType: InvoiceAuditEventType.INVOICE_CREATED,
          actorType: params.isManual ? OrderStatusActorType.STAFF : OrderStatusActorType.SYSTEM,
          actorUserId: params.actorUserId ?? null,
          reason: params.reason ?? null,
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          invoiceId,
          orderId: existingOrder.id,
          eventType: params.isManual
            ? InvoiceAuditEventType.MANUAL_INVOICE_ISSUED
            : InvoiceAuditEventType.INVOICE_ISSUED,
          actorType: params.isManual ? OrderStatusActorType.STAFF : OrderStatusActorType.SYSTEM,
          actorUserId: params.actorUserId ?? null,
          reason: params.reason ?? null,
          correlationId: params.correlationId ?? null,
          metadata: {
            invoiceNumber: allocatedNumber.invoiceNumber,
            invoiceType: buyerAndSupply.invoiceType,
            grandTotalPaise: calcResult.grandTotalPaise,
          },
        },
        tx,
      );

      const loaded = await this.repository.findInvoiceWithDetailsById(invoiceId, tx);
      if (!loaded) {
        throw new InvoiceException(
          HttpStatus.INTERNAL_SERVER_ERROR,
          INVOICE_ERROR_CODES.INVOICE_GENERATION_FAILED,
          'Failed to load newly issued invoice',
        );
      }

      return { invoice: loaded, created: true };
    });

    if (outcome.created && this.domainEvents) {
      void this.domainEvents.emitInvoiceIssuedEvent({
        invoiceId: outcome.invoice.id,
        invoiceNumber: outcome.invoice.invoiceNumber,
        orderId: outcome.invoice.orderId,
        correlationId: params.correlationId,
      });
    }

    return outcome;
  }

  private assertOrderFulfilmentMilestoneReached(
    orderStatus: OrderStatus,
    fulfilmentType: FulfilmentType,
    deliveryTriggerStatus: OrderStatus,
    pickupTriggerStatus: OrderStatus,
  ): void {
    const ranks =
      fulfilmentType === FulfilmentType.COMPANY_PICKUP ? PICKUP_STATUS_RANK : DELIVERY_STATUS_RANK;
    const triggerStatus =
      fulfilmentType === FulfilmentType.COMPANY_PICKUP
        ? pickupTriggerStatus
        : deliveryTriggerStatus;

    const currentRank = ranks[orderStatus];
    const requiredRank = ranks[triggerStatus];

    if (currentRank === undefined || requiredRank === undefined || currentRank < requiredRank) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_READY,
        `Order has not reached required invoice issuance milestone (${triggerStatus})`,
      );
    }
  }

  private resolveBuyerAndPlaceOfSupply(params: {
    order: NonNullable<Awaited<ReturnType<InvoiceRepository['findOrderForInvoicing']>>>;
    requestedInvoiceType?: InvoiceType;
    fulfilmentType: FulfilmentType;
    sellerStateCode: string;
  }): {
    invoiceType: InvoiceType;
    buyerName: string;
    buyerGstin: string | null;
    buyerGstinVerified: boolean;
    buyerBusinessProfileId: string | null;
    buyerBillingAddressSnapshot: Prisma.InputJsonValue;
    buyerShippingAddressSnapshot: Prisma.InputJsonValue | null;
    buyerContactSnapshot: Prisma.InputJsonValue;
    placeOfSupplyStateName: string;
    placeOfSupplyStateCode: string;
    supplyType: TaxSupplyType;
  } {
    const { order, requestedInvoiceType, fulfilmentType, sellerStateCode } = params;
    const bp = order.businessProfile ?? order.customer?.businessProfile ?? null;

    const shouldBeB2B =
      requestedInvoiceType === InvoiceType.B2B ||
      (!requestedInvoiceType &&
        bp !== null &&
        bp.verificationStatus === BusinessVerificationStatus.APPROVED &&
        Boolean(bp.gstin));

    let invoiceType: InvoiceType = InvoiceType.B2C;
    let buyerName: string;
    let buyerGstin: string | null = null;
    let buyerGstinVerified = false;
    let buyerBusinessProfileId: string | null = null;
    let buyerBillingAddressSnapshot: Prisma.InputJsonValue;
    let buyerShippingAddressSnapshot: Prisma.InputJsonValue | null = null;

    if (shouldBeB2B) {
      if (
        !bp ||
        !bp.businessName.trim() ||
        !bp.businessAddressLine1.trim() ||
        !bp.city.trim() ||
        !bp.state.trim() ||
        !bp.pinCode.trim()
      ) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Mandatory B2B business profile details are incomplete',
        );
      }

      if (!bp.gstin || !bp.gstin.trim()) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Buyer GSTIN is required for B2B invoice issuance',
          [{ field: 'gstin', code: 'GSTIN_REQUIRED', message: 'Buyer GSTIN is missing' }],
        );
      }

      const normalizedGstin = bp.gstin.trim().toUpperCase();
      if (!isValidGstinFormat(normalizedGstin)) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Buyer GSTIN format is invalid',
          [{ field: 'gstin', code: 'INVALID_GSTIN_FORMAT', message: 'Invalid 15-character GSTIN' }],
        );
      }

      const billingStateRaw = bp.billingState?.trim() || bp.state;
      const bpState = resolveIndianGstState(billingStateRaw);
      if (!bpState) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_PLACE_OF_SUPPLY_UNRESOLVED,
          'Business profile state cannot be mapped to a GST state code',
        );
      }

      if (normalizedGstin.slice(0, 2) !== bpState.code) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Buyer GSTIN state prefix does not match business address state',
          [
            {
              field: 'gstin',
              code: 'GSTIN_STATE_MISMATCH',
              message: 'GSTIN first two digits must match the business state code',
            },
          ],
        );
      }

      invoiceType = InvoiceType.B2B;
      buyerName = bp.businessName.trim();
      buyerGstin = normalizedGstin;
      buyerGstinVerified =
        (bp.gstinVerified ?? true) &&
        bp.verificationStatus === BusinessVerificationStatus.APPROVED &&
        bp.verifiedAt !== null &&
        bp.verifiedByUserId !== null;
      buyerBusinessProfileId = bp.id;
      buyerBillingAddressSnapshot = {
        businessName: bp.businessName,
        addressLine1: bp.billingAddressLine1?.trim() || bp.businessAddressLine1,
        addressLine2: bp.billingAddressLine2 ?? bp.businessAddressLine2,
        city: bp.billingCity?.trim() || bp.city,
        state: bpState.name,
        stateCode: bpState.code,
        pinCode: bp.billingPinCode?.trim() || bp.pinCode,
        country: bp.billingCountry?.trim() || bp.country,
      };
      if (order.addressSnapshot) {
        buyerShippingAddressSnapshot = {
          recipientName: order.addressSnapshot.recipientName,
          addressLine1: order.addressSnapshot.addressLine1,
          addressLine2: order.addressSnapshot.addressLine2,
          landmark: order.addressSnapshot.landmark,
          city: order.addressSnapshot.city,
          state: order.addressSnapshot.state,
          pinCode: order.addressSnapshot.pinCode,
          country: order.addressSnapshot.country,
        };
      }
    } else {
      const addr = order.addressSnapshot;
      const defaultAddr = order.customer?.addresses[0];
      buyerName = (addr?.recipientName ?? order.customer?.fullName ?? order.guestName ?? '').trim();

      if (!buyerName) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Buyer name is missing on the order',
        );
      }

      if (addr) {
        buyerBillingAddressSnapshot = {
          recipientName: addr.recipientName,
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          landmark: addr.landmark,
          city: addr.city,
          state: addr.state,
          pinCode: addr.pinCode,
          country: addr.country,
        };
        buyerShippingAddressSnapshot = buyerBillingAddressSnapshot;
      } else if (fulfilmentType === FulfilmentType.COMPANY_PICKUP) {
        const pickupWh = order.fulfilment?.pickupWarehouse;
        const pickupSnap = order.fulfilment?.pickupLocationSnapshot as {
          city?: string;
          state?: string;
          pinCode?: string;
          name?: string;
        } | null;
        if (defaultAddr) {
          buyerBillingAddressSnapshot = {
            recipientName: buyerName,
            addressLine1: defaultAddr.addressLine1,
            addressLine2: defaultAddr.addressLine2,
            city: defaultAddr.city,
            state: defaultAddr.state,
            pinCode: defaultAddr.pinCode,
            country: defaultAddr.country,
          };
        } else {
          buyerBillingAddressSnapshot = {
            recipientName: buyerName,
            addressLine1: `Pickup Counter: ${pickupWh?.name ?? pickupSnap?.name ?? 'Company Warehouse'}`,
            city: pickupWh?.city ?? pickupSnap?.city ?? '',
            state: pickupWh?.state ?? pickupSnap?.state ?? '',
            pinCode: pickupWh?.pinCode ?? pickupSnap?.pinCode ?? '',
            country: 'IN',
          };
        }
      } else {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
          'Buyer billing/shipping address snapshot is missing on delivery order',
        );
      }
    }

    // Resolve Place of Supply without guessing
    let rawSupplyState: string | undefined;
    if (fulfilmentType === FulfilmentType.COMPANY_PICKUP) {
      const pickupSnap = order.fulfilment?.pickupLocationSnapshot as { state?: string } | null;
      rawSupplyState = order.fulfilment?.pickupWarehouse?.state ?? pickupSnap?.state;
    } else {
      rawSupplyState = order.addressSnapshot?.state;
    }

    const placeOfSupply = resolveIndianGstState(rawSupplyState);
    if (!placeOfSupply) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_PLACE_OF_SUPPLY_UNRESOLVED,
        'Place of supply GST state cannot be resolved reliably from order fulfilment details',
      );
    }

    const supplyType =
      placeOfSupply.code === sellerStateCode
        ? TaxSupplyType.INTRA_STATE
        : TaxSupplyType.INTER_STATE;

    const buyerContactSnapshot: Prisma.InputJsonValue = {
      mobileNumber:
        order.addressSnapshot?.mobileNumber ??
        order.customer?.user?.mobileNumber ??
        order.guestMobileNumber ??
        null,
      email: order.customer?.user?.email ?? order.guestEmail ?? null,
    };

    return {
      invoiceType,
      buyerName,
      buyerGstin,
      buyerGstinVerified,
      buyerBusinessProfileId,
      buyerBillingAddressSnapshot,
      buyerShippingAddressSnapshot,
      buyerContactSnapshot,
      placeOfSupplyStateName: placeOfSupply.name,
      placeOfSupplyStateCode: placeOfSupply.code,
      supplyType,
    };
  }

  private async fetchVerifiedInvoicePdf(
    invoice: InvoiceWithDetails,
    actorType: OrderStatusActorType,
    actorUserId: string | null,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    const doc = invoice.document;
    if (!doc || doc.generationStatus !== InvoiceDocumentStatus.GENERATED || !doc.sha256Checksum) {
      throw new InvoiceException(
        HttpStatus.SERVICE_UNAVAILABLE,
        INVOICE_ERROR_CODES.INVOICE_DOCUMENT_UNAVAILABLE,
        'Invoice PDF document is not yet available for download',
      );
    }

    const fetched = await this.storageService.getPrivatePdfObject({
      bucketName: doc.bucketName,
      objectKey: doc.storageObjectKey,
      expectedSha256: doc.sha256Checksum,
    });

    await this.repository.recordAuditEvent({
      invoiceId: invoice.id,
      orderId: invoice.orderId,
      eventType: InvoiceAuditEventType.DOCUMENT_DOWNLOADED,
      actorType,
      actorUserId,
      reason: 'Authorized PDF download served',
      correlationId: correlationId ?? null,
    });

    return {
      buffer: fetched.buffer,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
    };
  }

  private formatAddressSnapshotLines(raw: unknown): string[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const obj = raw as Record<string, unknown>;
    const lines: string[] = [];
    if (typeof obj.addressLine1 === 'string' && obj.addressLine1.trim()) {
      lines.push(obj.addressLine1.trim());
    }
    if (typeof obj.addressLine2 === 'string' && obj.addressLine2.trim()) {
      lines.push(obj.addressLine2.trim());
    }
    const city = typeof obj.city === 'string' ? obj.city.trim() : '';
    const state = typeof obj.state === 'string' ? obj.state.trim() : '';
    const pinCode = typeof obj.pinCode === 'string' ? obj.pinCode.trim() : '';
    const cityStatePin = [city, state, pinCode].filter(Boolean).join(', ');
    if (cityStatePin) {
      lines.push(cityStatePin);
    }
    return lines;
  }

  private formatContactSnapshot(raw: unknown): string | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const obj = raw as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof obj.phone === 'string' && obj.phone.trim()) {
      parts.push(`Tel: ${obj.phone.trim()}`);
    }
    if (typeof obj.email === 'string' && obj.email.trim()) {
      parts.push(`Email: ${obj.email.trim()}`);
    }
    return parts.length > 0 ? parts.join(' | ') : null;
  }

  private toGenerateResponseDto(invoice: InvoiceWithDetails): GenerateInvoiceResponseDto {
    return {
      invoiceId: invoice.id,
      orderId: invoice.orderId,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      amountPaise: invoice.grandTotalPaise,
      currency: invoice.currency,
      issuedAt: invoice.issuedAt.toISOString(),
      documentStatus: invoice.document?.generationStatus ?? InvoiceDocumentStatus.PENDING,
    };
  }

  private toAdminResponseDto(invoice: InvoiceWithDetails): AdminInvoiceResponseDto {
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      orderId: invoice.orderId,
      paymentId: invoice.paymentId,
      invoiceType: invoice.invoiceType,
      status: invoice.status,
      financialYear: invoice.financialYear,
      invoiceSeries: invoice.invoiceSeries,
      sequenceNumber: invoice.sequenceNumber,
      currency: invoice.currency,
      supplyType: invoice.supplyType,
      placeOfSupplyStateName: invoice.placeOfSupplyStateName,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      sellerLegalName: invoice.sellerLegalName,
      sellerGstin: invoice.sellerGstin,
      sellerStateName: invoice.sellerStateName,
      sellerStateCode: invoice.sellerStateCode,
      sellerAddressSnapshot: invoice.sellerAddressSnapshot,
      buyerName: invoice.buyerName,
      buyerGstin: invoice.buyerGstin,
      buyerGstinVerified: invoice.buyerGstinVerified,
      buyerBillingAddressSnapshot: invoice.buyerBillingAddressSnapshot,
      buyerShippingAddressSnapshot: invoice.buyerShippingAddressSnapshot,
      totalItemValuePaise: invoice.totalItemValuePaise,
      discountAmountPaise: invoice.discountAmountPaise,
      taxableValuePaise: invoice.taxableValuePaise,
      cgstAmountPaise: invoice.cgstAmountPaise,
      sgstAmountPaise: invoice.sgstAmountPaise,
      igstAmountPaise: invoice.igstAmountPaise,
      totalTaxAmountPaise: invoice.totalTaxAmountPaise,
      deliveryChargePaise: invoice.deliveryChargePaise,
      deliveryTaxableValuePaise: invoice.deliveryTaxableValuePaise,
      deliveryTaxRateBps: invoice.deliveryTaxRateBps,
      packagingFeePaise: invoice.packagingFeePaise,
      roundingAdjustmentPaise: invoice.roundingAdjustmentPaise,
      grandTotalPaise: invoice.grandTotalPaise,
      isManualIssuance: invoice.isManualIssuance,
      issuedAt: invoice.issuedAt.toISOString(),
      voidedAt: invoice.voidedAt ? invoice.voidedAt.toISOString() : null,
      voidReason: invoice.voidReason,
      lines: invoice.lines.map((line) => ({
        lineNumber: line.lineNumber,
        productId: line.productId,
        productVariantId: line.productVariantId,
        productName: line.productNameSnapshot,
        variantName: line.variantNameSnapshot,
        sku: line.skuSnapshot,
        hsnSacCode: line.hsnSacSnapshot,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
        grossLineAmountPaise: line.grossLineAmountPaise,
        discountAllocationPaise: line.discountAllocationPaise,
        taxableValuePaise: line.taxableValuePaise,
        gstRateBps: line.gstRateBps,
        cgstRateBps: line.cgstRateBps,
        sgstRateBps: line.sgstRateBps,
        igstRateBps: line.igstRateBps,
        cgstAmountPaise: line.cgstAmountPaise,
        sgstAmountPaise: line.sgstAmountPaise,
        igstAmountPaise: line.igstAmountPaise,
        totalTaxAmountPaise: line.totalTaxAmountPaise,
        finalLineAmountPaise: line.finalLineAmountPaise,
      })),
      document: invoice.document
        ? {
            format: invoice.document.documentFormat,
            fileName: invoice.document.fileName,
            mimeType: invoice.document.mimeType,
            fileSizeBytes: invoice.document.fileSizeBytes,
            sha256Checksum: invoice.document.sha256Checksum,
            status: invoice.document.generationStatus,
            attemptCount: invoice.document.attemptCount,
            generatedAt: invoice.document.generatedAt
              ? invoice.document.generatedAt.toISOString()
              : null,
          }
        : null,
    };
  }

  private toCustomerResponseDto(invoice: InvoiceWithDetails): CustomerInvoiceResponseDto {
    return {
      invoiceId: invoice.id,
      orderId: invoice.orderId,
      invoiceNumber: invoice.invoiceNumber,
      invoiceType: invoice.invoiceType,
      status: invoice.status,
      financialYear: invoice.financialYear,
      currency: invoice.currency,
      supplyType: invoice.supplyType,
      placeOfSupplyStateName: invoice.placeOfSupplyStateName,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      sellerLegalName: invoice.sellerLegalName,
      sellerGstin: invoice.sellerGstin,
      buyerName: invoice.buyerName,
      buyerGstin: invoice.buyerGstin,
      buyerGstinVerified: invoice.buyerGstinVerified,
      buyerBillingAddressSnapshot: invoice.buyerBillingAddressSnapshot,
      totalItemValuePaise: invoice.totalItemValuePaise,
      discountAmountPaise: invoice.discountAmountPaise,
      taxableValuePaise: invoice.taxableValuePaise,
      cgstAmountPaise: invoice.cgstAmountPaise,
      sgstAmountPaise: invoice.sgstAmountPaise,
      igstAmountPaise: invoice.igstAmountPaise,
      totalTaxAmountPaise: invoice.totalTaxAmountPaise,
      deliveryChargePaise: invoice.deliveryChargePaise,
      packagingFeePaise: invoice.packagingFeePaise,
      roundingAdjustmentPaise: invoice.roundingAdjustmentPaise,
      grandTotalPaise: invoice.grandTotalPaise,
      issuedAt: invoice.issuedAt.toISOString(),
      documentStatus: invoice.document?.generationStatus ?? InvoiceDocumentStatus.PENDING,
      lines: invoice.lines.map((line) => ({
        lineNumber: line.lineNumber,
        productId: line.productId,
        productVariantId: line.productVariantId,
        productName: line.productNameSnapshot,
        variantName: line.variantNameSnapshot,
        sku: line.skuSnapshot,
        hsnSacCode: line.hsnSacSnapshot,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
        grossLineAmountPaise: line.grossLineAmountPaise,
        discountAllocationPaise: line.discountAllocationPaise,
        taxableValuePaise: line.taxableValuePaise,
        gstRateBps: line.gstRateBps,
        cgstRateBps: line.cgstRateBps,
        sgstRateBps: line.sgstRateBps,
        igstRateBps: line.igstRateBps,
        cgstAmountPaise: line.cgstAmountPaise,
        sgstAmountPaise: line.sgstAmountPaise,
        igstAmountPaise: line.igstAmountPaise,
        totalTaxAmountPaise: line.totalTaxAmountPaise,
        finalLineAmountPaise: line.finalLineAmountPaise,
      })),
    };
  }
}
