import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { GstCalculatorService } from './gst-calculator.service';
import { InvoiceAccessPolicy } from './invoice-access.policy';
import { InvoiceAdminController } from './invoice-admin.controller';
import { InvoiceCustomerController } from './invoice-customer.controller';
import { InvoiceExceptionFilter } from './invoice-exception.filter';
import { InvoiceNumberingService } from './invoice-numbering.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { InvoiceQueueService } from './invoice.queue';
import { InvoiceRepository } from './invoice.repository';
import { InvoiceService } from './invoice.service';
import { TaxConfigurationAdminController } from './tax-configuration-admin.controller';

@Module({
  imports: [NotificationModule],
  controllers: [InvoiceAdminController, InvoiceCustomerController, TaxConfigurationAdminController],
  providers: [
    InvoiceRepository,
    InvoiceAccessPolicy,
    GstCalculatorService,
    InvoiceNumberingService,
    InvoicePdfService,
    InvoiceQueueService,
    InvoiceExceptionFilter,
    InvoiceService,
  ],
  exports: [
    InvoiceService,
    InvoiceRepository,
    GstCalculatorService,
    InvoiceNumberingService,
    InvoicePdfService,
    InvoiceQueueService,
  ],
})
export class InvoiceModule {}
