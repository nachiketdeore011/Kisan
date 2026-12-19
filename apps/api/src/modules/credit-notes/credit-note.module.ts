import { Module } from '@nestjs/common';
import { InvoiceModule } from '../invoices/invoice.module';
import { NotificationModule } from '../notifications/notification.module';
import { CreditNoteAccessPolicy } from './credit-note-access.policy';
import { CreditNoteAdminController } from './credit-note-admin.controller';
import { CreditNoteCalculatorService } from './credit-note-calculator.service';
import { CreditNoteCustomerController } from './credit-note-customer.controller';
import { CreditNoteExceptionFilter } from './credit-note-exception.filter';
import { CreditNoteNumberingService } from './credit-note-numbering.service';
import { CreditNotePdfService } from './credit-note-pdf.service';
import { CreditNoteQueueService } from './credit-note.queue';
import { CreditNoteRepository } from './credit-note.repository';
import { CreditNoteService } from './credit-note.service';

@Module({
  imports: [InvoiceModule, NotificationModule],
  controllers: [CreditNoteAdminController, CreditNoteCustomerController],
  providers: [
    CreditNoteRepository,
    CreditNoteAccessPolicy,
    CreditNoteCalculatorService,
    CreditNoteNumberingService,
    CreditNotePdfService,
    CreditNoteQueueService,
    CreditNoteExceptionFilter,
    CreditNoteService,
  ],
  exports: [
    CreditNoteService,
    CreditNoteRepository,
    CreditNoteCalculatorService,
    CreditNoteNumberingService,
    CreditNotePdfService,
    CreditNoteQueueService,
  ],
})
export class CreditNoteModule {}
