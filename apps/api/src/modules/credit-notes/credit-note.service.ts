import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { CREDIT_NOTE_PDF_BACKOFF_DELAY_MS, CREDIT_NOTE_PDF_MAX_RETRIES } from '@kisan/contracts';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import {
  CreditNoteAuditEventType,
  CreditNoteDocumentStatus,
  CreditNoteStatus,
  InvoiceDocumentFormat,
  InvoiceStatus,
  OrderStatusActorType,
  PaymentStatusChangeSource,
  RefundStatus,
} from '../../generated/prisma/client';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import { CreditNoteAccessPolicy } from './credit-note-access.policy';
import { CreditNoteCalculatorService } from './credit-note-calculator.service';
import { CREDIT_NOTE_ERROR_CODES, CreditNoteException } from './credit-note-errors';
import { CreditNoteNumberingService } from './credit-note-numbering.service';
import { CreditNotePdfService } from './credit-note-pdf.service';
import { CreditNoteQueueService } from './credit-note.queue';
import { CreditNoteRepository, type CreditNoteWithDetails } from './credit-note.repository';
import type {
  AdminCreditNoteListResponseDto,
  AdminCreditNoteResponseDto,
  ApproveCreditNoteDto,
  ApproveCreditNoteResponseDto,
  CustomerCreditNoteItemDto,
  CustomerOrderCreditNotesResponseDto,
  IssueCreditNoteResponseDto,
  ListCreditNotesQueryDto,
  PrepareCreditNoteDto,
  PrepareCreditNoteResponseDto,
  RejectCreditNoteDto,
  RejectCreditNoteResponseDto,
} from './dto/credit-note.dto';

const STALE_DOCUMENT_LOCK_MS = 5 * 60 * 1000;

@Injectable()
export class CreditNoteService {
  constructor(
    private readonly repository: CreditNoteRepository,
    private readonly accessPolicy: CreditNoteAccessPolicy,
    private readonly calculator: CreditNoteCalculatorService,
    private readonly numberingService: CreditNoteNumberingService,
    private readonly pdfService: CreditNotePdfService,
    private readonly storageService: MinioObjectStorageService,
    private readonly queueService: CreditNoteQueueService,
    private readonly logger: StructuredLoggerService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  async prepareCreditNote(
    actor: AuthenticatedActor,
    refundId: string,
    dto: PrepareCreditNoteDto,
    correlationId?: string,
  ): Promise<PrepareCreditNoteResponseDto> {
    this.accessPolicy.assertCanPrepareCreditNote(actor);
    const actorUserId = actor.kind === 'STAFF' ? actor.userId : null;
    const reason = dto.reason.trim();

    const prepared = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockRefundRowForUpdate(refundId, tx);

      const refund = await this.repository.findRefundWithOrderAndInvoice(refundId, tx);
      if (!refund) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REFUND_NOT_FOUND,
          'Refund record was not found',
        );
      }

      if (refund.status !== RefundStatus.PROCESSED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REFUND_NOT_SUCCEEDED,
          'Credit note can only be prepared after the refund has succeeded',
        );
      }

      const originalInvoice = refund.originalInvoice ?? refund.order.invoices[0] ?? null;
      if (!originalInvoice) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVOICE_NOT_FOUND,
          'Original invoice for the refunded order could not be found',
        );
      }

      if (originalInvoice.status !== InvoiceStatus.ISSUED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVOICE_NOT_ISSUED,
          'Original invoice is not in ISSUED state',
        );
      }

      await this.repository.lockInvoiceRowForUpdate(originalInvoice.id, tx);

      const activeCreditNotes = await this.repository.findActiveCreditNotesForInvoice(
        originalInvoice.id,
        undefined,
        tx,
      );
      const usage = this.repository.summarizeExistingInvoiceUsage(activeCreditNotes, refund.id);

      const taxConfigSnap = originalInvoice.taxConfigurationSnapshot as {
        roundingPolicy?: 'NONE' | 'NEAREST_RUPEE';
        invoiceTerms?: string | null;
      } | null;

      const calc = this.calculator.calculate({
        creditNoteType: dto.creditNoteType,
        supplyType: originalInvoice.supplyType,
        roundingPolicy: taxConfigSnap?.roundingPolicy ?? 'NONE',
        originalInvoiceGrandTotalPaise: originalInvoice.grandTotalPaise,
        originalInvoiceTaxableValuePaise: originalInvoice.taxableValuePaise,
        originalInvoiceDeliveryChargePaise: originalInvoice.deliveryChargePaise,
        originalInvoiceDeliveryTaxablePaise: originalInvoice.deliveryTaxableValuePaise,
        originalInvoiceDeliveryTaxRateBps: originalInvoice.deliveryTaxRateBps,
        originalInvoiceDeliveryCgstPaise: originalInvoice.deliveryCgstPaise,
        originalInvoiceDeliverySgstPaise: originalInvoice.deliverySgstPaise,
        originalInvoiceDeliveryIgstPaise: originalInvoice.deliveryIgstPaise,
        refundAmountPaise: refund.amountPaise,
        alreadyAllocatedRefundPaise: usage.alreadyAllocatedRefundPaise,
        alreadyCreditedInvoiceTotalPaise: usage.alreadyCreditedInvoiceTotalPaise,
        alreadyCreditedDeliveryPaise: usage.alreadyCreditedDeliveryPaise,
        invoiceLines: originalInvoice.lines,
        existingLineUsageByLineId: usage.usageByLineId,
        allocations: dto.allocations ?? [],
        deliveryAdjustmentPaise: dto.deliveryAdjustmentPaise,
        otherAdjustmentsPaise: dto.otherAdjustmentsPaise,
      });

      const created = await tx.creditNote.create({
        data: {
          invoiceId: originalInvoice.id,
          refundId: refund.id,
          orderId: refund.orderId,
          companyTaxProfileId: originalInvoice.companyTaxProfileId,
          creditNoteType: dto.creditNoteType,
          status: CreditNoteStatus.PENDING_APPROVAL,
          currency: 'INR',
          reason,
          supplyType: originalInvoice.supplyType,
          placeOfSupplyStateName: originalInvoice.placeOfSupplyStateName,
          placeOfSupplyStateCode: originalInvoice.placeOfSupplyStateCode,
          sellerLegalName: originalInvoice.sellerLegalName,
          sellerGstin: originalInvoice.sellerGstin,
          sellerAddressSnapshot: originalInvoice.sellerAddressSnapshot as object,
          sellerStateName: originalInvoice.sellerStateName,
          sellerStateCode: originalInvoice.sellerStateCode,
          sellerContactSnapshot: (originalInvoice.sellerContactSnapshot as object) ?? undefined,
          buyerName: originalInvoice.buyerName,
          buyerGstin: originalInvoice.buyerGstin,
          buyerGstinVerified: originalInvoice.buyerGstinVerified,
          buyerBillingAddressSnapshot: originalInvoice.buyerBillingAddressSnapshot as object,
          originalInvoiceNumber: originalInvoice.invoiceNumber,
          originalInvoiceIssuedAt: originalInvoice.issuedAt,
          originalTaxableValuePaise: calc.originalTaxableValuePaise,
          creditedTaxableValuePaise: calc.creditedTaxableValuePaise,
          cgstAdjustmentPaise: calc.cgstAdjustmentPaise,
          sgstAdjustmentPaise: calc.sgstAdjustmentPaise,
          igstAdjustmentPaise: calc.igstAdjustmentPaise,
          totalTaxAdjustmentPaise: calc.totalTaxAdjustmentPaise,
          deliveryAdjustmentPaise: calc.deliveryAdjustmentPaise,
          deliveryTaxableAdjustmentPaise: calc.deliveryTaxableAdjustmentPaise,
          deliveryCgstAdjustmentPaise: calc.deliveryCgstAdjustmentPaise,
          deliverySgstAdjustmentPaise: calc.deliverySgstAdjustmentPaise,
          deliveryIgstAdjustmentPaise: calc.deliveryIgstAdjustmentPaise,
          otherAdjustmentsPaise: calc.otherAdjustmentsPaise,
          roundingAdjustmentPaise: calc.roundingAdjustmentPaise,
          totalCreditNoteAmountPaise: calc.totalCreditNoteAmountPaise,
          taxConfigurationSnapshot: {
            originalInvoiceTaxSnapshot: originalInvoice.taxConfigurationSnapshot,
            creditNoteSeries: originalInvoice.companyTaxProfile.creditNoteSeries,
            autoIssueCreditNotesOnApproved:
              originalInvoice.companyTaxProfile.autoIssueCreditNotesOnApproved,
          },
          requestedByUserId: actorUserId,
          lines: {
            create: calc.lines.map((l) => ({
              invoiceLineId: l.invoiceLineId,
              lineNumber: l.lineNumber,
              isDeliveryAdjustment: l.isDeliveryAdjustment,
              productNameSnapshot: l.productNameSnapshot,
              skuSnapshot: l.skuSnapshot,
              hsnSacSnapshot: l.hsnSacSnapshot,
              originalQuantity: l.originalQuantity,
              creditedQuantity: l.creditedQuantity,
              originalTaxableValuePaise: l.originalTaxableValuePaise,
              creditedTaxableValuePaise: l.creditedTaxableValuePaise,
              originalGstRateBps: l.originalGstRateBps,
              cgstAdjustmentPaise: l.cgstAdjustmentPaise,
              sgstAdjustmentPaise: l.sgstAdjustmentPaise,
              igstAdjustmentPaise: l.igstAdjustmentPaise,
              totalTaxAdjustmentPaise: l.totalTaxAdjustmentPaise,
              finalCreditedLineAmountPaise: l.finalCreditedLineAmountPaise,
            })),
          },
          statusHistory: {
            create: {
              previousStatus: null,
              newStatus: CreditNoteStatus.PENDING_APPROVAL,
              changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
              actorUserId,
              reason,
              referenceIdentifier: correlationId ?? null,
            },
          },
        },
      });

      await this.repository.recordAuditEvent(
        {
          creditNoteId: created.id,
          invoiceId: originalInvoice.id,
          refundId: refund.id,
          orderId: refund.orderId,
          eventType: CreditNoteAuditEventType.CREDIT_NOTE_PREPARED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId,
          reason,
          correlationId: correlationId ?? null,
          metadata: {
            creditNoteType: dto.creditNoteType,
            totalCreditNoteAmountPaise: calc.totalCreditNoteAmountPaise,
          },
        },
        tx,
      );

      return created;
    });

    return {
      creditNoteId: prepared.id,
      refundId: prepared.refundId,
      invoiceId: prepared.invoiceId,
      status: prepared.status,
      creditNoteType: prepared.creditNoteType,
      amountPaise: prepared.totalCreditNoteAmountPaise,
      currency: prepared.currency,
    };
  }

  async approveCreditNote(
    actor: AuthenticatedActor,
    creditNoteId: string,
    dto: ApproveCreditNoteDto,
    correlationId?: string,
  ): Promise<ApproveCreditNoteResponseDto> {
    this.accessPolicy.assertCanApproveCreditNote(actor);
    const actorUserId = actor.kind === 'STAFF' ? actor.userId : null;
    const approvalReason = dto.reason.trim();

    const outcome = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCreditNoteRowForUpdate(creditNoteId, tx);

      const cn = await tx.creditNote.findUnique({
        where: { id: creditNoteId },
        include: { companyTaxProfile: true },
      });
      if (!cn) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'Credit note was not found',
        );
      }

      if (cn.status === CreditNoteStatus.ISSUED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALREADY_ISSUED,
          'Credit note has already been issued',
        );
      }

      if (cn.status !== CreditNoteStatus.PENDING_APPROVAL && cn.status !== CreditNoteStatus.DRAFT) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVALID_STATUS_TRANSITION,
          `Credit note in status ${cn.status} cannot be approved`,
        );
      }

      const updated = await tx.creditNote.updateMany({
        where: {
          id: cn.id,
          status: cn.status,
        },
        data: {
          status: CreditNoteStatus.APPROVED,
          approvedByUserId: actorUserId,
          approvalReason,
          approvedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_CONCURRENT_MODIFICATION,
          'Concurrent update prevented safe approval',
        );
      }

      await tx.creditNoteStatusHistory.create({
        data: {
          creditNoteId: cn.id,
          previousStatus: cn.status,
          newStatus: CreditNoteStatus.APPROVED,
          changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
          actorUserId,
          reason: approvalReason,
          referenceIdentifier: correlationId ?? null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          creditNoteId: cn.id,
          invoiceId: cn.invoiceId,
          refundId: cn.refundId,
          orderId: cn.orderId,
          eventType: CreditNoteAuditEventType.CREDIT_NOTE_APPROVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId,
          reason: approvalReason,
          correlationId: correlationId ?? null,
        },
        tx,
      );

      return {
        creditNoteId: cn.id,
        autoIssue: cn.companyTaxProfile.autoIssueCreditNotesOnApproved,
      };
    });

    let issuanceQueued = false;
    if (outcome.autoIssue) {
      issuanceQueued = await this.queueService.enqueueIssueCreditNote({
        creditNoteId: outcome.creditNoteId,
        correlationId,
        actorUserId: actorUserId ?? undefined,
      });
    }

    return {
      creditNoteId: outcome.creditNoteId,
      status: CreditNoteStatus.APPROVED,
      issuanceQueued,
    };
  }

  async rejectCreditNote(
    actor: AuthenticatedActor,
    creditNoteId: string,
    dto: RejectCreditNoteDto,
    correlationId?: string,
  ): Promise<RejectCreditNoteResponseDto> {
    this.accessPolicy.assertCanRejectCreditNote(actor);
    const actorUserId = actor.kind === 'STAFF' ? actor.userId : null;
    const rejectionReason = dto.reason.trim();

    await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCreditNoteRowForUpdate(creditNoteId, tx);

      const cn = await tx.creditNote.findUnique({ where: { id: creditNoteId } });
      if (!cn) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'Credit note was not found',
        );
      }

      if (cn.status === CreditNoteStatus.ISSUED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALREADY_ISSUED,
          'Issued credit notes cannot be rejected',
        );
      }

      if (
        cn.status !== CreditNoteStatus.PENDING_APPROVAL &&
        cn.status !== CreditNoteStatus.DRAFT &&
        cn.status !== CreditNoteStatus.APPROVED
      ) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVALID_STATUS_TRANSITION,
          `Credit note in status ${cn.status} cannot be rejected`,
        );
      }

      const updated = await tx.creditNote.updateMany({
        where: { id: cn.id, status: cn.status },
        data: {
          status: CreditNoteStatus.REJECTED,
          rejectedByUserId: actorUserId,
          rejectionReason,
          rejectedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_CONCURRENT_MODIFICATION,
          'Concurrent update prevented safe rejection',
        );
      }

      await tx.creditNoteStatusHistory.create({
        data: {
          creditNoteId: cn.id,
          previousStatus: cn.status,
          newStatus: CreditNoteStatus.REJECTED,
          changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
          actorUserId,
          reason: rejectionReason,
          referenceIdentifier: correlationId ?? null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          creditNoteId: cn.id,
          invoiceId: cn.invoiceId,
          refundId: cn.refundId,
          orderId: cn.orderId,
          eventType: CreditNoteAuditEventType.CREDIT_NOTE_REJECTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId,
          reason: rejectionReason,
          correlationId: correlationId ?? null,
        },
        tx,
      );
    });

    return {
      creditNoteId,
      status: CreditNoteStatus.REJECTED,
    };
  }

  async issueCreditNote(
    actor: AuthenticatedActor,
    creditNoteId: string,
    correlationId?: string,
  ): Promise<{ response: IssueCreditNoteResponseDto; created: boolean }> {
    this.accessPolicy.assertCanIssueCreditNote(actor);
    const actorUserId = actor.kind === 'STAFF' ? actor.userId : undefined;

    const outcome = await this.issueCreditNoteInternal({
      creditNoteId,
      actorUserId,
      correlationId,
    });

    if (outcome.newlyIssued) {
      await this.processCreditNoteDocumentGeneration(outcome.creditNote.id, correlationId);
    }

    const latest =
      (await this.repository.findCreditNoteWithDetailsById(outcome.creditNote.id)) ??
      outcome.creditNote;

    return {
      response: this.toIssueResponseDto(latest),
      created: outcome.newlyIssued,
    };
  }

  async processBackgroundIssuance(
    creditNoteId: string,
    correlationId?: string,
    actorUserId?: string,
  ): Promise<{ issued: boolean; status: CreditNoteStatus }> {
    const outcome = await this.issueCreditNoteInternal({
      creditNoteId,
      actorUserId,
      correlationId,
    });

    if (outcome.newlyIssued) {
      await this.processCreditNoteDocumentGeneration(outcome.creditNote.id, correlationId);
    }

    return { issued: outcome.newlyIssued, status: outcome.creditNote.status };
  }

  async evaluateRefundCreditNoteEligibility(refundId: string, correlationId?: string) {
    const refund = await this.repository.findRefundWithOrderAndInvoice(refundId);
    if (!refund || refund.status !== RefundStatus.PROCESSED) {
      return { eligible: false, reason: 'REFUND_NOT_SUCCEEDED' };
    }

    const invoice = refund.originalInvoice ?? refund.order.invoices[0] ?? null;
    if (!invoice || invoice.status !== InvoiceStatus.ISSUED) {
      return { eligible: false, reason: 'ORIGINAL_INVOICE_UNAVAILABLE' };
    }

    await this.repository
      .recordAuditEvent({
        invoiceId: invoice.id,
        refundId: refund.id,
        orderId: refund.orderId,
        eventType: CreditNoteAuditEventType.ELIGIBILITY_EVALUATED,
        actorType: OrderStatusActorType.SYSTEM,
        reason: 'Processed refund evaluated as eligible for credit note preparation',
        correlationId: correlationId ?? null,
      })
      .catch(() => undefined);

    return {
      eligible: true,
      refundId: refund.id,
      invoiceId: invoice.id,
      orderId: refund.orderId,
      refundAmountPaise: refund.amountPaise,
    };
  }

  async processCreditNoteDocumentGeneration(
    creditNoteId: string,
    correlationId?: string,
  ): Promise<{ generated: boolean; status: CreditNoteDocumentStatus }> {
    const staleLockBefore = new Date(Date.now() - STALE_DOCUMENT_LOCK_MS);

    const claimed = await this.repository.runInTransaction(async (tx) => {
      const doc = await this.repository.findDocumentByCreditNoteId(creditNoteId, tx);
      if (!doc) {
        return null;
      }

      await this.repository.lockDocumentRowForUpdate(doc.id, tx);
      const lockedDoc = await this.repository.findDocumentByCreditNoteId(creditNoteId, tx);
      if (!lockedDoc || lockedDoc.generationStatus === CreditNoteDocumentStatus.GENERATED) {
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

      const cn = await this.repository.findCreditNoteWithDetailsById(creditNoteId, tx);
      if (!cn || cn.status !== CreditNoteStatus.ISSUED || !cn.creditNoteNumber || !cn.issuedAt) {
        return null;
      }

      return { doc: lockedDoc, cn };
    });

    if (!claimed) {
      const current = await this.repository.findDocumentByCreditNoteId(creditNoteId);
      return {
        generated: false,
        status: current?.generationStatus ?? CreditNoteDocumentStatus.PENDING,
      };
    }

    const { doc, cn } = claimed;

    try {
      const taxConfig = cn.taxConfigurationSnapshot as {
        originalInvoiceTaxSnapshot?: { invoiceTerms?: string | null };
      } | null;

      const pdfResult = await this.pdfService.generatePdf({
        creditNoteNumber: cn.creditNoteNumber!,
        creditNoteType: cn.creditNoteType,
        status: cn.status,
        financialYear: cn.financialYear!,
        issuedAt: cn.issuedAt!,
        originalInvoiceNumber: cn.originalInvoiceNumber,
        originalInvoiceIssuedAt: cn.originalInvoiceIssuedAt,
        reason: cn.reason,
        supplyType: cn.supplyType,
        placeOfSupplyStateName: cn.placeOfSupplyStateName,
        placeOfSupplyStateCode: cn.placeOfSupplyStateCode,
        sellerLegalName: cn.sellerLegalName,
        sellerGstin: cn.sellerGstin,
        sellerStateName: cn.sellerStateName,
        sellerStateCode: cn.sellerStateCode,
        sellerAddressLines: this.formatAddressSnapshotLines(cn.sellerAddressSnapshot),
        sellerContactText: this.formatContactSnapshot(cn.sellerContactSnapshot),
        buyerName: cn.buyerName,
        buyerGstin: cn.buyerGstin,
        buyerGstinVerified: cn.buyerGstinVerified,
        buyerBillingAddressLines: this.formatAddressSnapshotLines(cn.buyerBillingAddressSnapshot),
        creditedTaxableValuePaise: cn.creditedTaxableValuePaise,
        cgstAdjustmentPaise: cn.cgstAdjustmentPaise,
        sgstAdjustmentPaise: cn.sgstAdjustmentPaise,
        igstAdjustmentPaise: cn.igstAdjustmentPaise,
        totalTaxAdjustmentPaise: cn.totalTaxAdjustmentPaise,
        deliveryAdjustmentPaise: cn.deliveryAdjustmentPaise,
        otherAdjustmentsPaise: cn.otherAdjustmentsPaise,
        roundingAdjustmentPaise: cn.roundingAdjustmentPaise,
        totalCreditNoteAmountPaise: cn.totalCreditNoteAmountPaise,
        invoiceTerms: taxConfig?.originalInvoiceTaxSnapshot?.invoiceTerms ?? null,
        lines: cn.lines.map((l) => ({
          lineNumber: l.lineNumber,
          productNameSnapshot: l.productNameSnapshot,
          skuSnapshot: l.skuSnapshot,
          hsnSacSnapshot: l.hsnSacSnapshot,
          originalQuantity: l.originalQuantity,
          creditedQuantity: l.creditedQuantity,
          creditedTaxableValuePaise: l.creditedTaxableValuePaise,
          originalGstRateBps: l.originalGstRateBps,
          cgstAdjustmentPaise: l.cgstAdjustmentPaise,
          sgstAdjustmentPaise: l.sgstAdjustmentPaise,
          igstAdjustmentPaise: l.igstAdjustmentPaise,
          totalTaxAdjustmentPaise: l.totalTaxAdjustmentPaise,
          finalCreditedLineAmountPaise: l.finalCreditedLineAmountPaise,
        })),
      });

      await this.storageService.putPrivatePdfObject({
        bucketName: doc.bucketName,
        objectKey: doc.storageObjectKey,
        buffer: pdfResult.buffer,
        sha256Checksum: pdfResult.sha256Checksum,
      });

      const nextAttempt = doc.attemptCount + 1;
      await this.repository.runInTransaction(async (tx) => {
        await tx.creditNoteDocument.update({
          where: { id: doc.id },
          data: {
            generationStatus: CreditNoteDocumentStatus.GENERATED,
            attemptCount: nextAttempt,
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
            creditNoteId: cn.id,
            invoiceId: cn.invoiceId,
            refundId: cn.refundId,
            orderId: cn.orderId,
            eventType: CreditNoteAuditEventType.DOCUMENT_GENERATED,
            actorType: OrderStatusActorType.SYSTEM,
            reason: 'Credit note PDF generated and stored privately',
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

      return { generated: true, status: CreditNoteDocumentStatus.GENERATED };
    } catch (error) {
      const nextAttempt = doc.attemptCount + 1;
      const canRetry = nextAttempt < doc.maxRetries;
      const delayMs = CREDIT_NOTE_PDF_BACKOFF_DELAY_MS * Math.pow(2, Math.max(0, nextAttempt - 1));
      const nextRetryAt = canRetry ? new Date(Date.now() + delayMs) : null;
      const safeErrorCode =
        error instanceof AppException
          ? CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE
          : CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE;
      const safeErrorMessage = 'Credit note PDF generation or storage failed';

      await this.repository.runInTransaction(async (tx) => {
        await tx.creditNoteDocument.update({
          where: { id: doc.id },
          data: {
            generationStatus: CreditNoteDocumentStatus.FAILED,
            attemptCount: nextAttempt,
            lockedAt: null,
            nextRetryAt,
            safeErrorCode,
            safeErrorMessage,
          },
        });

        await this.repository.recordAuditEvent(
          {
            creditNoteId: cn.id,
            invoiceId: cn.invoiceId,
            refundId: cn.refundId,
            orderId: cn.orderId,
            eventType: CreditNoteAuditEventType.DOCUMENT_GENERATION_FAILED,
            actorType: OrderStatusActorType.SYSTEM,
            reason: `${safeErrorCode}: ${safeErrorMessage}`,
            correlationId: correlationId ?? null,
            metadata: { attemptCount: nextAttempt, retryScheduled: canRetry },
          },
          tx,
        );
      });

      if (canRetry) {
        await this.queueService.enqueuePdfGeneration(
          { creditNoteId: cn.id, correlationId, reason: 'retry_after_failure' },
          { delayMs, attemptSequence: nextAttempt },
        );
      }

      this.logger.logStructured('warn', {
        context: 'CreditNoteService',
        requestId: correlationId ?? 'unknown',
        action: 'credit_note_document_generation_failed',
        creditNoteId: cn.id,
        attemptCount: nextAttempt,
      });

      return { generated: false, status: CreditNoteDocumentStatus.FAILED };
    }
  }

  async retryCreditNoteDocumentGeneration(
    actor: AuthenticatedActor,
    creditNoteId: string,
    correlationId?: string,
  ): Promise<IssueCreditNoteResponseDto> {
    this.accessPolicy.assertCanIssueCreditNote(actor);

    const existing = await this.repository.findCreditNoteWithDetailsById(creditNoteId);
    if (!existing) {
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
        'Credit note was not found',
      );
    }

    if (existing.status !== CreditNoteStatus.ISSUED) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVALID_STATUS_TRANSITION,
        'PDF generation can only be retried for an ISSUED credit note',
      );
    }

    if (existing.document?.generationStatus === CreditNoteDocumentStatus.GENERATED) {
      return this.toIssueResponseDto(existing);
    }

    await this.repository.recordAuditEvent({
      creditNoteId: existing.id,
      invoiceId: existing.invoiceId,
      refundId: existing.refundId,
      orderId: existing.orderId,
      eventType: CreditNoteAuditEventType.DOCUMENT_REGENERATION_REQUESTED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.kind === 'STAFF' ? actor.userId : null,
      reason: 'Manual credit note PDF regeneration requested by MAIN_ADMIN',
      correlationId: correlationId ?? null,
    });

    const result = await this.processCreditNoteDocumentGeneration(existing.id, correlationId);
    if (result.status !== CreditNoteDocumentStatus.GENERATED) {
      throw new CreditNoteException(
        HttpStatus.SERVICE_UNAVAILABLE,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE,
        'Credit note PDF generation or storage is currently unavailable',
      );
    }

    const updated = (await this.repository.findCreditNoteWithDetailsById(existing.id)) ?? existing;
    return this.toIssueResponseDto(updated);
  }

  async recoverDueCreditNoteDocuments(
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
        { creditNoteId: doc.creditNoteId, reason: 'durable_recovery' },
        { attemptSequence: doc.attemptCount + 1 },
      );
      if (ok) {
        queued += 1;
      } else if (processInlineWhenQueueUnavailable) {
        const res = await this.processCreditNoteDocumentGeneration(
          doc.creditNoteId,
          `recovery-${doc.creditNoteId}`,
        );
        if (res.generated) {
          processedInline += 1;
        }
      }
    }

    return { scanned: due.length, queued, processedInline };
  }

  async getAdminCreditNoteById(
    actor: AuthenticatedActor,
    creditNoteId: string,
  ): Promise<AdminCreditNoteResponseDto> {
    this.accessPolicy.assertCanReadCreditNoteDetails(actor);

    const cn = await this.repository.findCreditNoteWithDetailsById(creditNoteId);
    if (!cn) {
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
        'Credit note was not found',
      );
    }

    return this.toAdminResponseDto(cn);
  }

  async listAdminCreditNotes(
    actor: AuthenticatedActor,
    query: ListCreditNotesQueryDto,
  ): Promise<AdminCreditNoteListResponseDto> {
    this.accessPolicy.assertCanListAdminCreditNotes(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined;
    const toDate = query.toDate ? new Date(query.toDate) : undefined;

    if (fromDate && Number.isNaN(fromDate.getTime())) {
      throw new CreditNoteException(
        HttpStatus.BAD_REQUEST,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
        'fromDate is invalid',
      );
    }
    if (toDate && Number.isNaN(toDate.getTime())) {
      throw new CreditNoteException(
        HttpStatus.BAD_REQUEST,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
        'toDate is invalid',
      );
    }
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new CreditNoteException(
        HttpStatus.BAD_REQUEST,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
        'fromDate must not be later than toDate',
      );
    }

    const { items, total } = await this.repository.listAdminCreditNotes({
      page,
      limit,
      creditNoteNumber: query.creditNoteNumber,
      refundId: query.refundId,
      invoiceId: query.invoiceId,
      orderId: query.orderId,
      status: query.status,
      creditNoteType: query.creditNoteType,
      financialYear: query.financialYear,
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

  async downloadAdminCreditNotePdf(
    actor: AuthenticatedActor,
    creditNoteId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    this.accessPolicy.assertCanDownloadAdminCreditNote(actor);

    const cn = await this.repository.findCreditNoteWithDetailsById(creditNoteId);
    if (!cn) {
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
        'Credit note was not found',
      );
    }

    return this.fetchVerifiedCreditNotePdf(
      cn,
      OrderStatusActorType.STAFF,
      actor.kind === 'STAFF' ? actor.userId : null,
      correlationId,
    );
  }

  async getCustomerOrderCreditNotes(
    actor: AuthenticatedActor,
    orderId: string,
  ): Promise<CustomerOrderCreditNotesResponseDto> {
    if (actor.kind === 'STAFF') {
      this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, null, false);
    }
    const order = await this.repository.findOrderOwnership(orderId);
    this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, order, false);

    const items = await this.repository.listIssuedCreditNotesForOrder(order.id);
    return {
      orderId: order.id,
      creditNotes: items.map((item) => this.toCustomerItemDto(item)),
    };
  }

  async downloadCustomerCreditNotePdf(
    actor: AuthenticatedActor,
    orderId: string,
    creditNoteId: string,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    if (actor.kind === 'STAFF') {
      this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, null, true);
    }
    const order = await this.repository.findOrderOwnership(orderId);
    this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, order, true);

    const cn = await this.repository.findIssuedCreditNoteForOrderById(order.id, creditNoteId);
    if (!cn) {
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
        'The requested credit note could not be found',
      );
    }

    const actorType =
      actor.kind === 'GUEST' ? OrderStatusActorType.GUEST : OrderStatusActorType.CUSTOMER;
    const actorUserId = actor.kind === 'CUSTOMER' ? actor.userId : null;

    return this.fetchVerifiedCreditNotePdf(cn, actorType, actorUserId, correlationId);
  }

  private async issueCreditNoteInternal(params: {
    creditNoteId: string;
    actorUserId?: string;
    correlationId?: string;
  }): Promise<{ creditNote: CreditNoteWithDetails; newlyIssued: boolean }> {
    const issuedAt = new Date();
    const bucketName = this.storageService.getDefaultInvoicesBucket();

    const issued = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCreditNoteRowForUpdate(params.creditNoteId, tx);

      const cn = await this.repository.findCreditNoteWithDetailsById(params.creditNoteId, tx);
      if (!cn) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'Credit note was not found',
        );
      }

      if (cn.status === CreditNoteStatus.ISSUED) {
        return { creditNote: cn, newlyIssued: false };
      }

      if (cn.status !== CreditNoteStatus.APPROVED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVALID_STATUS_TRANSITION,
          `Credit note must be APPROVED before issuance (current status: ${cn.status})`,
        );
      }

      await this.repository.lockRefundRowForUpdate(cn.refundId, tx);
      await this.repository.lockInvoiceRowForUpdate(cn.invoiceId, tx);

      const refund = await this.repository.findRefundWithOrderAndInvoice(cn.refundId, tx);
      if (!refund || refund.status !== RefundStatus.PROCESSED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REFUND_NOT_SUCCEEDED,
          'Refund has not succeeded',
        );
      }

      const invoice = await this.repository.findInvoiceWithLinesAndProfile(cn.invoiceId, tx);
      if (!invoice || invoice.status !== InvoiceStatus.ISSUED) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVOICE_NOT_ISSUED,
          'Original invoice is not issued',
        );
      }

      // Re-verify cumulative limits against other active credit notes
      const otherActive = await this.repository.findActiveCreditNotesForInvoice(
        invoice.id,
        cn.id,
        tx,
      );
      const usage = this.repository.summarizeExistingInvoiceUsage(otherActive, refund.id);

      if (usage.alreadyAllocatedRefundPaise + cn.totalCreditNoteAmountPaise > refund.amountPaise) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_AMOUNT_EXCEEDS_REFUND,
          'Credit note exceeds remaining eligible refund amount',
        );
      }

      if (
        usage.alreadyCreditedInvoiceTotalPaise + cn.totalCreditNoteAmountPaise >
        invoice.grandTotalPaise
      ) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
          'Credit note exceeds remaining eligible original invoice value',
        );
      }

      const allocated = await this.numberingService.allocateNextCreditNoteNumber(tx, {
        creditNoteSeries: invoice.companyTaxProfile.creditNoteSeries,
        financialYearStartMonth: invoice.companyTaxProfile.financialYearStartMonth,
        issuedAt,
      });

      const docId = randomUUID();
      const safeFileBase = allocated.creditNoteNumber.replace(/[^A-Za-z0-9._-]/g, '-');
      const fileName = `${safeFileBase}.pdf`;
      const storageObjectKey = `credit-notes/${allocated.financialYear}/${cn.id}/${docId}.pdf`;

      const updateRes = await tx.creditNote.updateMany({
        where: { id: cn.id, status: CreditNoteStatus.APPROVED },
        data: {
          status: CreditNoteStatus.ISSUED,
          creditNoteNumber: allocated.creditNoteNumber,
          financialYear: allocated.financialYear,
          creditNoteSeries: allocated.creditNoteSeries,
          sequenceNumber: allocated.sequenceNumber,
          issuedByUserId: params.actorUserId ?? null,
          issuedAt,
        },
      });
      if (updateRes.count !== 1) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_CONCURRENT_MODIFICATION,
          'Concurrent operation prevented issuing credit note',
        );
      }

      await tx.creditNoteDocument.create({
        data: {
          id: docId,
          creditNoteId: cn.id,
          documentFormat: InvoiceDocumentFormat.PDF,
          bucketName,
          storageObjectKey,
          fileName,
          mimeType: 'application/pdf',
          generationStatus: CreditNoteDocumentStatus.PENDING,
          maxRetries: CREDIT_NOTE_PDF_MAX_RETRIES,
        },
      });

      await tx.creditNoteStatusHistory.create({
        data: {
          creditNoteId: cn.id,
          previousStatus: CreditNoteStatus.APPROVED,
          newStatus: CreditNoteStatus.ISSUED,
          changeSource: params.actorUserId
            ? PaymentStatusChangeSource.ADMINISTRATOR
            : PaymentStatusChangeSource.SYSTEM,
          actorUserId: params.actorUserId ?? null,
          reason: `Credit note issued (${allocated.creditNoteNumber})`,
          referenceIdentifier: params.correlationId ?? null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          creditNoteId: cn.id,
          invoiceId: cn.invoiceId,
          refundId: cn.refundId,
          orderId: cn.orderId,
          eventType: CreditNoteAuditEventType.CREDIT_NOTE_ISSUED,
          actorType: params.actorUserId ? OrderStatusActorType.STAFF : OrderStatusActorType.SYSTEM,
          actorUserId: params.actorUserId ?? null,
          reason: `Credit note ${allocated.creditNoteNumber} issued`,
          correlationId: params.correlationId ?? null,
          metadata: {
            creditNoteNumber: allocated.creditNoteNumber,
            totalCreditNoteAmountPaise: cn.totalCreditNoteAmountPaise,
          },
        },
        tx,
      );

      const loaded = await this.repository.findCreditNoteWithDetailsById(cn.id, tx);
      if (!loaded) {
        throw new CreditNoteException(
          HttpStatus.INTERNAL_SERVER_ERROR,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_GENERATION_FAILED,
          'Failed to reload issued credit note',
        );
      }

      return { creditNote: loaded, newlyIssued: true };
    });

    if (issued.newlyIssued && this.domainEvents && issued.creditNote.creditNoteNumber) {
      void this.domainEvents.emitCreditNoteIssuedEvent({
        creditNoteId: issued.creditNote.id,
        creditNoteNumber: issued.creditNote.creditNoteNumber,
        orderId: issued.creditNote.orderId,
        correlationId: params.correlationId,
      });
    }

    return issued;
  }

  private async fetchVerifiedCreditNotePdf(
    cn: CreditNoteWithDetails,
    actorType: OrderStatusActorType,
    actorUserId: string | null,
    correlationId?: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    const doc = cn.document;
    if (
      !doc ||
      doc.generationStatus !== CreditNoteDocumentStatus.GENERATED ||
      !doc.sha256Checksum
    ) {
      throw new CreditNoteException(
        HttpStatus.SERVICE_UNAVAILABLE,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE,
        'Credit note PDF document is not yet available for download',
      );
    }

    try {
      const fetched = await this.storageService.getPrivatePdfObject({
        bucketName: doc.bucketName,
        objectKey: doc.storageObjectKey,
        expectedSha256: doc.sha256Checksum,
      });

      await this.repository.recordAuditEvent({
        creditNoteId: cn.id,
        invoiceId: cn.invoiceId,
        refundId: cn.refundId,
        orderId: cn.orderId,
        eventType: CreditNoteAuditEventType.DOCUMENT_DOWNLOADED,
        actorType,
        actorUserId,
        reason: 'Authorized credit note PDF download served',
        correlationId: correlationId ?? null,
      });

      return {
        buffer: fetched.buffer,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
      };
    } catch (error) {
      if (error instanceof CreditNoteException) {
        throw error;
      }
      throw new CreditNoteException(
        HttpStatus.SERVICE_UNAVAILABLE,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE,
        'Credit note document storage is temporarily unavailable',
      );
    }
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

  private toIssueResponseDto(cn: CreditNoteWithDetails): IssueCreditNoteResponseDto {
    return {
      creditNoteId: cn.id,
      creditNoteNumber: cn.creditNoteNumber!,
      status: cn.status,
      amountPaise: cn.totalCreditNoteAmountPaise,
      issuedAt: cn.issuedAt!.toISOString(),
      documentStatus: cn.document?.generationStatus ?? CreditNoteDocumentStatus.PENDING,
    };
  }

  private toAdminResponseDto(cn: CreditNoteWithDetails): AdminCreditNoteResponseDto {
    return {
      id: cn.id,
      creditNoteNumber: cn.creditNoteNumber,
      invoiceId: cn.invoiceId,
      refundId: cn.refundId,
      orderId: cn.orderId,
      creditNoteType: cn.creditNoteType,
      status: cn.status,
      financialYear: cn.financialYear,
      currency: cn.currency,
      reason: cn.reason,
      supplyType: cn.supplyType,
      placeOfSupplyStateName: cn.placeOfSupplyStateName,
      placeOfSupplyStateCode: cn.placeOfSupplyStateCode,
      originalInvoiceNumber: cn.originalInvoiceNumber,
      originalInvoiceIssuedAt: cn.originalInvoiceIssuedAt.toISOString(),
      sellerLegalName: cn.sellerLegalName,
      sellerGstin: cn.sellerGstin,
      buyerName: cn.buyerName,
      buyerGstin: cn.buyerGstin,
      buyerGstinVerified: cn.buyerGstinVerified,
      originalTaxableValuePaise: cn.originalTaxableValuePaise,
      creditedTaxableValuePaise: cn.creditedTaxableValuePaise,
      cgstAdjustmentPaise: cn.cgstAdjustmentPaise,
      sgstAdjustmentPaise: cn.sgstAdjustmentPaise,
      igstAdjustmentPaise: cn.igstAdjustmentPaise,
      totalTaxAdjustmentPaise: cn.totalTaxAdjustmentPaise,
      deliveryAdjustmentPaise: cn.deliveryAdjustmentPaise,
      otherAdjustmentsPaise: cn.otherAdjustmentsPaise,
      roundingAdjustmentPaise: cn.roundingAdjustmentPaise,
      totalCreditNoteAmountPaise: cn.totalCreditNoteAmountPaise,
      approvalReason: cn.approvalReason,
      approvedAt: cn.approvedAt ? cn.approvedAt.toISOString() : null,
      rejectionReason: cn.rejectionReason,
      rejectedAt: cn.rejectedAt ? cn.rejectedAt.toISOString() : null,
      issuedAt: cn.issuedAt ? cn.issuedAt.toISOString() : null,
      createdAt: cn.createdAt.toISOString(),
      lines: cn.lines.map((l) => ({
        lineNumber: l.lineNumber,
        invoiceLineId: l.invoiceLineId,
        productName: l.productNameSnapshot,
        sku: l.skuSnapshot,
        hsnSacCode: l.hsnSacSnapshot,
        originalQuantity: l.originalQuantity,
        creditedQuantity: l.creditedQuantity,
        originalTaxableValuePaise: l.originalTaxableValuePaise,
        creditedTaxableValuePaise: l.creditedTaxableValuePaise,
        originalGstRateBps: l.originalGstRateBps,
        cgstAdjustmentPaise: l.cgstAdjustmentPaise,
        sgstAdjustmentPaise: l.sgstAdjustmentPaise,
        igstAdjustmentPaise: l.igstAdjustmentPaise,
        totalTaxAdjustmentPaise: l.totalTaxAdjustmentPaise,
        finalCreditedLineAmountPaise: l.finalCreditedLineAmountPaise,
      })),
      statusHistory: cn.statusHistory.map((h) => ({
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        changeSource: h.changeSource,
        reason: h.reason,
        recordedAt: h.recordedAt.toISOString(),
      })),
      document: cn.document
        ? {
            format: cn.document.documentFormat,
            fileName: cn.document.fileName,
            mimeType: cn.document.mimeType,
            fileSizeBytes: cn.document.fileSizeBytes,
            sha256Checksum: cn.document.sha256Checksum,
            status: cn.document.generationStatus,
            attemptCount: cn.document.attemptCount,
            generatedAt: cn.document.generatedAt ? cn.document.generatedAt.toISOString() : null,
          }
        : null,
    };
  }

  private toCustomerItemDto(cn: CreditNoteWithDetails): CustomerCreditNoteItemDto {
    return {
      creditNoteId: cn.id,
      creditNoteNumber: cn.creditNoteNumber!,
      invoiceId: cn.invoiceId,
      originalInvoiceNumber: cn.originalInvoiceNumber,
      creditNoteType: cn.creditNoteType,
      status: cn.status,
      currency: cn.currency,
      reason: cn.reason,
      creditedTaxableValuePaise: cn.creditedTaxableValuePaise,
      cgstAdjustmentPaise: cn.cgstAdjustmentPaise,
      sgstAdjustmentPaise: cn.sgstAdjustmentPaise,
      igstAdjustmentPaise: cn.igstAdjustmentPaise,
      totalTaxAdjustmentPaise: cn.totalTaxAdjustmentPaise,
      totalCreditNoteAmountPaise: cn.totalCreditNoteAmountPaise,
      issuedAt: cn.issuedAt!.toISOString(),
      documentStatus: cn.document?.generationStatus ?? CreditNoteDocumentStatus.PENDING,
      lines: cn.lines.map((l) => ({
        lineNumber: l.lineNumber,
        invoiceLineId: l.invoiceLineId,
        productName: l.productNameSnapshot,
        sku: l.skuSnapshot,
        hsnSacCode: l.hsnSacSnapshot,
        originalQuantity: l.originalQuantity,
        creditedQuantity: l.creditedQuantity,
        originalTaxableValuePaise: l.originalTaxableValuePaise,
        creditedTaxableValuePaise: l.creditedTaxableValuePaise,
        originalGstRateBps: l.originalGstRateBps,
        cgstAdjustmentPaise: l.cgstAdjustmentPaise,
        sgstAdjustmentPaise: l.sgstAdjustmentPaise,
        igstAdjustmentPaise: l.igstAdjustmentPaise,
        totalTaxAdjustmentPaise: l.totalTaxAdjustmentPaise,
        finalCreditedLineAmountPaise: l.finalCreditedLineAmountPaise,
      })),
    };
  }
}
