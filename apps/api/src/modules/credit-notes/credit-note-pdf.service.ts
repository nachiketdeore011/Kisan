import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { CreditNoteStatus, CreditNoteType, TaxSupplyType } from '../../generated/prisma/client';

export interface CreditNotePdfLineInput {
  lineNumber: number;
  productNameSnapshot: string;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  originalQuantity: number;
  creditedQuantity: number | null;
  creditedTaxableValuePaise: number;
  originalGstRateBps: number;
  cgstAdjustmentPaise: number;
  sgstAdjustmentPaise: number;
  igstAdjustmentPaise: number;
  totalTaxAdjustmentPaise: number;
  finalCreditedLineAmountPaise: number;
}

export interface CreditNotePdfSnapshotInput {
  creditNoteNumber: string;
  creditNoteType: CreditNoteType;
  status: CreditNoteStatus;
  financialYear: string;
  issuedAt: Date;
  originalInvoiceNumber: string;
  originalInvoiceIssuedAt: Date;
  reason: string;
  supplyType: TaxSupplyType;
  placeOfSupplyStateName: string;
  placeOfSupplyStateCode: string;
  sellerLegalName: string;
  sellerGstin: string;
  sellerStateName: string;
  sellerStateCode: string;
  sellerAddressLines: string[];
  sellerContactText: string | null;
  buyerName: string;
  buyerGstin: string | null;
  buyerGstinVerified: boolean;
  buyerBillingAddressLines: string[];
  creditedTaxableValuePaise: number;
  cgstAdjustmentPaise: number;
  sgstAdjustmentPaise: number;
  igstAdjustmentPaise: number;
  totalTaxAdjustmentPaise: number;
  deliveryAdjustmentPaise: number;
  otherAdjustmentsPaise: number;
  roundingAdjustmentPaise: number;
  totalCreditNoteAmountPaise: number;
  invoiceTerms: string | null;
  lines: CreditNotePdfLineInput[];
}

export interface GeneratedCreditNotePdf {
  buffer: Buffer;
  sha256Checksum: string;
  fileSizeBytes: number;
  mimeType: 'application/pdf';
}

function formatInrPlain(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const formattedRupees = new Intl.NumberFormat('en-IN').format(rupees);
  return `${negative ? '-' : ''}INR ${formattedRupees}.${rem}`;
}

function formatBpsPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  return frac === 0 ? `${whole}%` : `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}%`;
}

function formatIstDateTime(date: Date): string {
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)} IST`;
}

@Injectable()
export class CreditNotePdfService {
  async generatePdf(snapshot: CreditNotePdfSnapshotInput): Promise<GeneratedCreditNotePdf> {
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 36,
        compress: false,
        info: {
          Title: `Credit Note ${snapshot.creditNoteNumber}`,
          Author: snapshot.sellerLegalName,
          Subject: `Credit Note ${snapshot.creditNoteNumber} against ${snapshot.originalInvoiceNumber}`,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      this.renderDocument(doc, snapshot);
      doc.end();
    });

    const sha256Checksum = createHash('sha256').update(buffer).digest('hex');

    return {
      buffer,
      sha256Checksum,
      fileSizeBytes: buffer.length,
      mimeType: 'application/pdf',
    };
  }

  private renderDocument(doc: PDFKit.PDFDocument, snapshot: CreditNotePdfSnapshotInput): void {
    const pageWidth = doc.page.width - 72;
    const leftX = 36;
    let y = 36;

    const title =
      snapshot.status === CreditNoteStatus.VOIDED
        ? 'CREDIT NOTE (VOIDED)'
        : snapshot.creditNoteType === CreditNoteType.GST
          ? 'GST CREDIT NOTE'
          : 'COMMERCIAL CREDIT NOTE';

    doc.font('Helvetica-Bold').fontSize(14).text(title, leftX, y, {
      align: 'right',
      width: pageWidth,
    });

    doc.font('Helvetica-Bold').fontSize(12).text(snapshot.sellerLegalName, leftX, y);
    y += 18;

    doc.font('Helvetica').fontSize(8.5);
    for (const line of snapshot.sellerAddressLines) {
      doc.text(line, leftX, y, { width: 280 });
      y += 11;
    }
    doc.text(`Seller GSTIN: ${snapshot.sellerGstin}`, leftX, y);
    y += 11;
    doc.text(`Seller State: ${snapshot.sellerStateName} (${snapshot.sellerStateCode})`, leftX, y);
    y += 11;
    if (snapshot.sellerContactText) {
      doc.text(snapshot.sellerContactText, leftX, y);
      y += 11;
    }

    const metaX = leftX + 295;
    let metaY = 56;
    doc.font('Helvetica-Bold').fontSize(8.5);
    doc.text(`Credit Note Number: ${snapshot.creditNoteNumber}`, metaX, metaY, {
      width: pageWidth - 295,
    });
    metaY += 12;
    doc.font('Helvetica').fontSize(8.5);
    doc.text(`Issue Date: ${formatIstDateTime(snapshot.issuedAt)}`, metaX, metaY, {
      width: pageWidth - 295,
    });
    metaY += 12;
    doc.text(`Financial Year: ${snapshot.financialYear}`, metaX, metaY, {
      width: pageWidth - 295,
    });
    metaY += 12;
    doc.text(`Original Invoice: ${snapshot.originalInvoiceNumber}`, metaX, metaY, {
      width: pageWidth - 295,
    });
    metaY += 12;
    doc.text(
      `Original Invoice Date: ${formatIstDateTime(snapshot.originalInvoiceIssuedAt)}`,
      metaX,
      metaY,
      {
        width: pageWidth - 295,
      },
    );
    metaY += 12;
    doc.text(`Document Type: ${snapshot.creditNoteType} CREDIT NOTE`, metaX, metaY, {
      width: pageWidth - 295,
    });

    y = Math.max(y, metaY) + 12;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 10;

    // Buyer & Reason Details
    doc.font('Helvetica-Bold').fontSize(9.5).text('Buyer & Adjustment Details', leftX, y);
    y += 14;
    doc.font('Helvetica-Bold').fontSize(8.5).text(snapshot.buyerName, leftX, y);
    y += 12;
    doc.font('Helvetica').fontSize(8.5);
    for (const addrLine of snapshot.buyerBillingAddressLines) {
      doc.text(addrLine, leftX, y, { width: 280 });
      y += 11;
    }
    if (snapshot.buyerGstin) {
      const statusLabel = snapshot.buyerGstinVerified
        ? 'Verified'
        : 'Unverified (format validated only)';
      doc.text(`Buyer GSTIN: ${snapshot.buyerGstin} [${statusLabel}]`, leftX, y);
      y += 11;
    }
    doc.text(
      `Place of Supply: ${snapshot.placeOfSupplyStateName} (${snapshot.placeOfSupplyStateCode}) | ${
        snapshot.supplyType === TaxSupplyType.INTRA_STATE ? 'Intra-State' : 'Inter-State'
      }`,
      leftX,
      y,
    );
    y += 11;
    doc.text(`Reason for Issuance: ${snapshot.reason}`, leftX, y, { width: pageWidth });
    y += doc.heightOfString(`Reason for Issuance: ${snapshot.reason}`, { width: pageWidth }) + 8;

    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 8;

    // Adjustment Table
    const cols = [
      { label: 'Sr.', x: leftX, w: 22, align: 'left' as const },
      { label: 'Product / SKU', x: leftX + 22, w: 128, align: 'left' as const },
      { label: 'HSN/SAC', x: leftX + 150, w: 48, align: 'left' as const },
      { label: 'Qty', x: leftX + 198, w: 28, align: 'right' as const },
      { label: 'Taxable Adj.', x: leftX + 228, w: 66, align: 'right' as const },
      { label: 'GST', x: leftX + 296, w: 32, align: 'right' as const },
      { label: 'CGST', x: leftX + 330, w: 44, align: 'right' as const },
      { label: 'SGST', x: leftX + 376, w: 44, align: 'right' as const },
      { label: 'IGST', x: leftX + 422, w: 44, align: 'right' as const },
      { label: 'Total', x: leftX + 468, w: 55, align: 'right' as const },
    ];

    doc.font('Helvetica-Bold').fontSize(7.5);
    for (const col of cols) {
      doc.text(col.label, col.x, y, { width: col.w, align: col.align });
    }
    y += 12;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 5;

    for (const line of snapshot.lines) {
      if (y > doc.page.height - 150) {
        doc.addPage();
        y = 36;
      }

      const label = `${line.productNameSnapshot} [${line.skuSnapshot}]`;
      doc.font('Helvetica').fontSize(7.5);
      doc.text(String(line.lineNumber), cols[0]!.x, y, { width: cols[0]!.w, align: 'left' });
      doc.text(label, cols[1]!.x, y, { width: cols[1]!.w, align: 'left' });
      const h = doc.heightOfString(label, { width: cols[1]!.w });
      doc.text(line.hsnSacSnapshot, cols[2]!.x, y, { width: cols[2]!.w, align: 'left' });
      doc.text(
        line.creditedQuantity !== null ? String(line.creditedQuantity) : '-',
        cols[3]!.x,
        y,
        {
          width: cols[3]!.w,
          align: 'right',
        },
      );
      doc.text(formatInrPlain(line.creditedTaxableValuePaise), cols[4]!.x, y, {
        width: cols[4]!.w,
        align: 'right',
      });
      doc.text(
        snapshot.creditNoteType === CreditNoteType.GST
          ? formatBpsPercent(line.originalGstRateBps)
          : 'N/A',
        cols[5]!.x,
        y,
        { width: cols[5]!.w, align: 'right' },
      );
      doc.text(formatInrPlain(line.cgstAdjustmentPaise), cols[6]!.x, y, {
        width: cols[6]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.sgstAdjustmentPaise), cols[7]!.x, y, {
        width: cols[7]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.igstAdjustmentPaise), cols[8]!.x, y, {
        width: cols[8]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.finalCreditedLineAmountPaise), cols[9]!.x, y, {
        width: cols[9]!.w,
        align: 'right',
      });

      y += Math.max(13, h + 4);
    }

    y += 4;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 10;

    const summaryLabelX = leftX + 270;
    const summaryValX = leftX + 405;
    const summaryValW = pageWidth - 405;

    const addSummaryRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      doc.text(label, summaryLabelX, y, { width: 130, align: 'left' });
      doc.text(value, summaryValX, y, { width: summaryValW, align: 'right' });
      y += 13;
    };

    addSummaryRow('Total Taxable Adjustment', formatInrPlain(snapshot.creditedTaxableValuePaise));
    addSummaryRow('CGST Adjustment', formatInrPlain(snapshot.cgstAdjustmentPaise));
    addSummaryRow('SGST Adjustment', formatInrPlain(snapshot.sgstAdjustmentPaise));
    addSummaryRow('IGST Adjustment', formatInrPlain(snapshot.igstAdjustmentPaise));
    addSummaryRow('Total Tax Adjustment', formatInrPlain(snapshot.totalTaxAdjustmentPaise));
    if (snapshot.deliveryAdjustmentPaise > 0) {
      addSummaryRow('Delivery Adjustment', formatInrPlain(snapshot.deliveryAdjustmentPaise));
    }
    if (snapshot.otherAdjustmentsPaise > 0) {
      addSummaryRow('Other Adjustments', formatInrPlain(snapshot.otherAdjustmentsPaise));
    }
    if (snapshot.roundingAdjustmentPaise !== 0) {
      addSummaryRow('Rounding Adjustment', formatInrPlain(snapshot.roundingAdjustmentPaise));
    }
    doc
      .moveTo(summaryLabelX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 5;
    addSummaryRow(
      'Final Credit Note Amount',
      formatInrPlain(snapshot.totalCreditNoteAmountPaise),
      true,
    );

    if (snapshot.invoiceTerms && snapshot.invoiceTerms.trim().length > 0) {
      y += 14;
      doc.font('Helvetica-Bold').fontSize(8.5).text('Terms & Particulars', leftX, y);
      y += 12;
      doc.font('Helvetica').fontSize(8).text(snapshot.invoiceTerms.trim(), leftX, y, {
        width: pageWidth,
      });
    }
  }
}
