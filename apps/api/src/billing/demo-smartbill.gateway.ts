import type { BillingOptionsDto } from '@alconst/shared';
import { AppException } from '../common/app.exception.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  type DocumentRef,
  type IssuedDocument,
  type NewInvoice,
  type NewPayment,
  type PaymentStatus,
  SmartbillGateway,
} from './smartbill.gateway.js';

/** Un PDF de o pagină, cu text simplu (fonturile standard PDF nu au diacritice românești). */
function simplePdf(lines: string[]): Buffer {
  const ascii = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/[\\()]/g, '\\$&');
  const content = `BT /F1 14 Tf 60 780 Td 22 TL ${lines.map((line) => `(${ascii(line)}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/**
 * Modul de probă: aceleași ecrane și aceleași reguli, fără nicio cerere către SmartBill.
 * Facturile lui sunt marcate `isDemo` și nu apar niciodată în modul real.
 */
export class DemoSmartbillGateway extends SmartbillGateway {
  private lastNumber = 0;

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  options(): Promise<BillingOptionsDto> {
    return Promise.resolve({
      invoiceSeries: ['PROBA'],
      receiptSeries: ['CHPROBA'],
      taxes: [
        { name: 'Normala', percentage: 21 },
        { name: 'Redusa', percentage: 11 },
      ],
    });
  }

  async createInvoice(invoice: NewInvoice): Promise<IssuedDocument> {
    return this.next(invoice.series);
  }

  async reverseInvoice(invoice: DocumentRef): Promise<IssuedDocument> {
    return this.next(invoice.series);
  }

  async paymentStatus(invoice: DocumentRef): Promise<PaymentStatus> {
    const row = await this.find(invoice);
    return { total: row.total.toNumber(), paid: row.paidAmount.toNumber() };
  }

  async addPayment(payment: NewPayment): Promise<void> {
    const row = await this.find(payment.invoice);
    await this.prisma.db.invoice.update({
      where: { id: row.id },
      data: { paidAmount: { increment: payment.value } },
    });
  }

  async pdf(invoice: DocumentRef): Promise<Buffer> {
    const row = await this.find(invoice);
    return simplePdf([
      'FACTURA DE PROBA - FARA VALOARE FISCALA',
      '',
      `${invoice.series} ${invoice.number}`,
      `Client: ${row.clientName}`,
      `Total: ${row.total.toFixed(2)} lei`,
    ]);
  }

  /** În modul de probă nu pleacă niciun email către clienți. */
  sendEmail(): Promise<void> {
    return Promise.resolve();
  }

  private async next(series: string): Promise<IssuedDocument> {
    const existing = await this.prisma.db.invoice.count({
      where: { isDemo: true, number: { not: null } },
    });
    this.lastNumber = Math.max(this.lastNumber, existing) + 1;
    return { series, number: String(this.lastNumber).padStart(4, '0'), documentUrl: null };
  }

  private async find(invoice: DocumentRef) {
    const row = await this.prisma.db.invoice.findFirst({
      where: { isDemo: true, series: invoice.series, number: invoice.number },
    });
    if (!row) throw AppException.notFound('Factura de probă nu există.');
    return row;
  }
}
