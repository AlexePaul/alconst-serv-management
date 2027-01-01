import type { BillingOptionsDto, InvoiceLineDto, TaxRate } from '@alconst/shared';

export interface DocumentRef {
  series: string;
  number: string;
}

export interface InvoiceClient {
  name: string;
  vatCode: string;
  isTaxPayer: boolean;
  regCom?: string;
  address?: string;
  city: string;
  county: string;
  country: string;
  email?: string;
}

export interface NewInvoice {
  client: InvoiceClient;
  series: string;
  issueDate: string;
  dueDate: string;
  mentions: string | null;
  lines: InvoiceLineDto[];
  unitName: string;
  tax: TaxRate | null;
  pricesIncludeTax: boolean;
}

export interface NewPayment {
  invoice: DocumentRef;
  client: InvoiceClient;
  value: number;
  date: string;
  type: 'Ordin plata' | 'Chitanta' | 'Card';
  receiptSeries: string | null;
}

export interface IssuedDocument extends DocumentRef {
  documentUrl: string | null;
}

export interface PaymentStatus {
  total: number;
  paid: number;
}

/**
 * Ce îi cere aplicația programului de facturare. Două implementări: contul real SmartBill și
 * modul de probă, care nu trimite nimic în afară.
 */
export abstract class SmartbillGateway {
  abstract options(): Promise<BillingOptionsDto>;
  abstract createInvoice(invoice: NewInvoice): Promise<IssuedDocument>;
  abstract reverseInvoice(invoice: DocumentRef, issueDate: string): Promise<IssuedDocument>;
  abstract paymentStatus(invoice: DocumentRef): Promise<PaymentStatus>;
  abstract addPayment(payment: NewPayment): Promise<void>;
  abstract pdf(invoice: DocumentRef): Promise<Buffer>;
  abstract sendEmail(invoice: DocumentRef, to: string): Promise<void>;
}

/**
 * Ce știm despre o operațiune eșuată:
 *  - `rejected`: sigur nu s-a făcut (SmartBill a refuzat-o sau cererea nu a plecat);
 *  - `unknown`: cererea a plecat, dar răspunsul nu este clar – documentul poate exista.
 */
export class SmartbillError extends Error {
  constructor(
    readonly outcome: 'rejected' | 'unknown',
    message: string,
    /** SmartBill nu primește cererile aplicației (cont greșit sau blocat): nu se insistă. */
    readonly blocked = false,
  ) {
    super(message);
  }
}
