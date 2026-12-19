import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { TaxSupplyType } from '../../generated/prisma/client';

export interface InvoicePdfLineInput {
  lineNumber: number;
  productNameSnapshot: string;
  variantNameSnapshot: string | null;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  discountAllocationPaise: number;
  taxableValuePaise: number;
  gstRateBps: number;
  cgstAmountPaise: number;
  sgstAmountPaise: number;
  igstAmountPaise: number;
  totalTaxAmountPaise: number;
  finalLineAmountPaise: number;
}

export interface InvoicePdfSnapshotInput {
  invoiceNumber: string;
  invoiceType: 'B2C' | 'B2B';
  status: 'ISSUED' | 'VOIDED';
  financialYear: string;
  issuedAt: Date;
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
  buyerShippingAddressLines: string[] | null;
  totalItemValuePaise: number;
  discountAmountPaise: number;
  taxableValuePaise: number;
  cgstAmountPaise: number;
  sgstAmountPaise: number;
  igstAmountPaise: number;
  totalTaxAmountPaise: number;
  deliveryChargePaise: number;
  deliveryTaxRateBps: number;
  packagingFeePaise: number;
  roundingAdjustmentPaise: number;
  grandTotalPaise: number;
  invoiceTerms: string | null;
  logoBuffer?: Buffer | null;
  lines: InvoicePdfLineInput[];
}

export interface GeneratedInvoicePdf {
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
  if (frac === 0) {
    return `${whole}%`;
  }
  return `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}%`;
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
export class InvoicePdfService {
  async generatePdf(snapshot: InvoicePdfSnapshotInput): Promise<GeneratedInvoicePdf> {
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 36,
        compress: false,
        info: {
          Title: `Tax Invoice ${snapshot.invoiceNumber}`,
          Author: snapshot.sellerLegalName,
          Subject: `GST Tax Invoice ${snapshot.invoiceNumber} (${snapshot.financialYear})`,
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

  private renderDocument(doc: PDFKit.PDFDocument, snapshot: InvoicePdfSnapshotInput): void {
    const pageWidth = doc.page.width - 72; // 595.28 - 72 = 523.28
    const leftX = 36;
    let y = 36;

    // Optional Logo
    if (snapshot.logoBuffer && snapshot.logoBuffer.length > 0) {
      try {
        doc.image(snapshot.logoBuffer, leftX, y, { fit: [64, 40] });
      } catch {
        // Ignore unrenderable optional logo rather than blocking invoice PDF
      }
    }

    // Header Title & Seller Info
    doc
      .font('Helvetica-Bold')
      .fontSize(15)
      .text(snapshot.status === 'VOIDED' ? 'TAX INVOICE (VOIDED)' : 'TAX INVOICE', leftX, y, {
        align: 'right',
        width: pageWidth,
      });

    doc.font('Helvetica-Bold').fontSize(12).text(snapshot.sellerLegalName, leftX, y);
    y += 18;

    doc.font('Helvetica').fontSize(8.5);
    for (const line of snapshot.sellerAddressLines) {
      doc.text(line, leftX, y, { width: 290 });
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

    // Right-hand Invoice Metadata Box
    const metaX = leftX + 315;
    let metaY = 56;
    doc.font('Helvetica-Bold').fontSize(8.5);
    doc.text(`Invoice Number: ${snapshot.invoiceNumber}`, metaX, metaY, { width: pageWidth - 315 });
    metaY += 12;
    doc.font('Helvetica').fontSize(8.5);
    doc.text(`Invoice Date: ${formatIstDateTime(snapshot.issuedAt)}`, metaX, metaY, {
      width: pageWidth - 315,
    });
    metaY += 12;
    doc.text(`Financial Year: ${snapshot.financialYear}`, metaX, metaY, {
      width: pageWidth - 315,
    });
    metaY += 12;
    doc.text(`Invoice Type: ${snapshot.invoiceType}`, metaX, metaY, { width: pageWidth - 315 });
    metaY += 12;
    doc.text(
      `Supply Type: ${snapshot.supplyType === TaxSupplyType.INTRA_STATE ? 'Intra-State (CGST+SGST)' : 'Inter-State (IGST)'}`,
      metaX,
      metaY,
      { width: pageWidth - 315 },
    );

    y = Math.max(y, metaY) + 12;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 10;

    // Buyer Details Section
    doc.font('Helvetica-Bold').fontSize(9.5).text('Buyer & Place of Supply Details', leftX, y);
    y += 14;

    doc.font('Helvetica-Bold').fontSize(8.5).text(snapshot.buyerName, leftX, y);
    y += 12;

    doc.font('Helvetica').fontSize(8.5);
    for (const addrLine of snapshot.buyerBillingAddressLines) {
      doc.text(addrLine, leftX, y, { width: 255 });
      y += 11;
    }
    if (snapshot.buyerGstin) {
      const gstStatusLabel = snapshot.buyerGstinVerified
        ? 'Verified'
        : 'Unverified (format validated only)';
      doc.text(`Buyer GSTIN: ${snapshot.buyerGstin} [${gstStatusLabel}]`, leftX, y);
      y += 11;
    }
    doc.text(
      `Place of Supply: ${snapshot.placeOfSupplyStateName} (${snapshot.placeOfSupplyStateCode})`,
      leftX,
      y,
    );
    y += 11;

    if (snapshot.buyerShippingAddressLines && snapshot.buyerShippingAddressLines.length > 0) {
      doc.font('Helvetica-Bold').fontSize(8.5).text('Shipping Address:', leftX, y);
      y += 11;
      doc.font('Helvetica').fontSize(8.5);
      for (const shipLine of snapshot.buyerShippingAddressLines) {
        doc.text(shipLine, leftX, y, { width: 320 });
        y += 11;
      }
    }

    y += 8;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 8;

    // Items Table Header
    const cols = [
      { label: 'Sr.', x: leftX, w: 22, align: 'left' as const },
      { label: 'Product / SKU', x: leftX + 22, w: 120, align: 'left' as const },
      { label: 'HSN/SAC', x: leftX + 142, w: 46, align: 'left' as const },
      { label: 'Qty', x: leftX + 188, w: 24, align: 'right' as const },
      { label: 'Unit Price', x: leftX + 214, w: 56, align: 'right' as const },
      { label: 'Disc.', x: leftX + 272, w: 44, align: 'right' as const },
      { label: 'Taxable', x: leftX + 318, w: 56, align: 'right' as const },
      { label: 'GST', x: leftX + 376, w: 32, align: 'right' as const },
      { label: 'Tax Amt', x: leftX + 410, w: 52, align: 'right' as const },
      { label: 'Total', x: leftX + 464, w: 59, align: 'right' as const },
    ];

    const renderTableHeader = () => {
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
    };

    renderTableHeader();

    for (const line of snapshot.lines) {
      if (y > doc.page.height - 150) {
        doc.addPage();
        y = 36;
        renderTableHeader();
      }

      const productLabel = line.variantNameSnapshot
        ? `${line.productNameSnapshot} (${line.variantNameSnapshot}) [${line.skuSnapshot}]`
        : `${line.productNameSnapshot} [${line.skuSnapshot}]`;

      doc.font('Helvetica').fontSize(7.5);
      doc.text(String(line.lineNumber), cols[0]!.x, y, { width: cols[0]!.w, align: 'left' });
      doc.text(productLabel, cols[1]!.x, y, { width: cols[1]!.w, align: 'left' });
      const textHeight = doc.heightOfString(productLabel, { width: cols[1]!.w });

      doc.text(line.hsnSacSnapshot, cols[2]!.x, y, { width: cols[2]!.w, align: 'left' });
      doc.text(String(line.quantity), cols[3]!.x, y, { width: cols[3]!.w, align: 'right' });
      doc.text(formatInrPlain(line.unitPricePaise), cols[4]!.x, y, {
        width: cols[4]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.discountAllocationPaise), cols[5]!.x, y, {
        width: cols[5]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.taxableValuePaise), cols[6]!.x, y, {
        width: cols[6]!.w,
        align: 'right',
      });
      doc.text(formatBpsPercent(line.gstRateBps), cols[7]!.x, y, {
        width: cols[7]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.totalTaxAmountPaise), cols[8]!.x, y, {
        width: cols[8]!.w,
        align: 'right',
      });
      doc.text(formatInrPlain(line.finalLineAmountPaise), cols[9]!.x, y, {
        width: cols[9]!.w,
        align: 'right',
      });

      y += Math.max(13, textHeight + 4);
    }

    y += 4;
    doc
      .moveTo(leftX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 10;

    if (y > doc.page.height - 170) {
      doc.addPage();
      y = 36;
    }

    // Summary Section
    const summaryLabelX = leftX + 280;
    const summaryValX = leftX + 410;
    const summaryValW = pageWidth - 410;

    const addSummaryRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
      doc.text(label, summaryLabelX, y, { width: 125, align: 'left' });
      doc.text(value, summaryValX, y, { width: summaryValW, align: 'right' });
      y += 13;
    };

    addSummaryRow('Item Subtotal', formatInrPlain(snapshot.totalItemValuePaise));
    addSummaryRow('Discounts', formatInrPlain(snapshot.discountAmountPaise));
    addSummaryRow('Taxable Value', formatInrPlain(snapshot.taxableValuePaise));
    addSummaryRow('CGST', formatInrPlain(snapshot.cgstAmountPaise));
    addSummaryRow('SGST', formatInrPlain(snapshot.sgstAmountPaise));
    addSummaryRow('IGST', formatInrPlain(snapshot.igstAmountPaise));
    if (snapshot.deliveryChargePaise > 0) {
      const delLabel =
        snapshot.deliveryTaxRateBps > 0
          ? `Delivery Charges (incl. ${formatBpsPercent(snapshot.deliveryTaxRateBps)} GST)`
          : 'Delivery Charges';
      addSummaryRow(delLabel, formatInrPlain(snapshot.deliveryChargePaise));
    }
    if (snapshot.packagingFeePaise > 0) {
      addSummaryRow('Packaging Fee', formatInrPlain(snapshot.packagingFeePaise));
    }
    if (snapshot.roundingAdjustmentPaise !== 0) {
      addSummaryRow('Rounding Adjustment', formatInrPlain(snapshot.roundingAdjustmentPaise));
    }
    doc
      .moveTo(summaryLabelX, y)
      .lineTo(leftX + pageWidth, y)
      .stroke();
    y += 5;
    addSummaryRow('Grand Total (INR)', formatInrPlain(snapshot.grandTotalPaise), true);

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
