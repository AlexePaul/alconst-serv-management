import { Logger } from '@nestjs/common';
import type { BillingOptionsDto } from '@alconst/shared';
import type { SmartbillConfig } from '../config/app-config.js';
import {
  type DocumentRef,
  type IssuedDocument,
  type NewInvoice,
  type NewPayment,
  type PaymentStatus,
  SmartbillError,
  SmartbillGateway,
} from './smartbill.gateway.js';

const TIMEOUT_MS = 30_000;
/**
 * SmartBill acceptă 30 de cereri la 10 secunde, iar depășirea blochează tokenul 10 minute.
 * Cererile pleacă pe rând, la cel puțin atâtea milisecunde una de alta.
 */
const MIN_INTERVAL_MS = 400;

/** Erori de rețea apărute înainte ca cererea să ajungă la SmartBill. */
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

interface RequestOptions {
  query?: Record<string, string>;
  body?: object;
}

/** `errorText` poate conține HTML cu explicații pentru interfața SmartBill; cauza este la început. */
export function plainErrorText(text: string): string {
  const head = text.split('<')[0]?.replace(/\s+/g, ' ').trim();
  return (
    head ||
    text
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function errorTextOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { errorText, errors, status } = body as {
    errorText?: unknown;
    errors?: { message?: string; param?: string }[];
    status?: { code?: number; message?: string };
  };
  if (typeof errorText === 'string' && errorText.trim()) return plainErrorText(errorText);
  if (Array.isArray(errors) && errors[0]) {
    return [errors[0].message, errors[0].param && `(${errors[0].param})`].filter(Boolean).join(' ');
  }
  // Trimiterea pe email răspunde cu `status.code`; 0 înseamnă reușită.
  if (status && typeof status === 'object' && status.code) return status.message ?? 'Eroare';
  return null;
}

/** Clientul API-ului SmartBill Cloud (v1, autentificare cu emailul contului și token). */
export class LiveSmartbillGateway extends SmartbillGateway {
  private readonly logger = new Logger('SmartBill');
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  /** Modificat doar de teste. */
  minIntervalMs = MIN_INTERVAL_MS;

  constructor(private readonly config: SmartbillConfig) {
    super();
  }

  async options(): Promise<BillingOptionsDto> {
    const cif = this.config.cif;
    const series = await this.json('GET', '/series', { query: { cif } });
    const taxes = await this.json('GET', '/tax', { query: { cif } });
    const list = (series.list ?? []) as { name: string; type: string }[];
    // Tipul vine ca literă („f”, „c”) sau ca denumire întreagă („factura”, „chitanta”).
    const ofType = (letter: string) =>
      list.filter((item) => item.type?.toLowerCase().startsWith(letter)).map((item) => item.name);
    return {
      invoiceSeries: ofType('f'),
      receiptSeries: ofType('c'),
      taxes: ((taxes.taxes ?? []) as { name: string; percentage: number }[]).map((tax) => ({
        name: tax.name,
        percentage: Number(tax.percentage),
      })),
    };
  }

  async createInvoice(invoice: NewInvoice): Promise<IssuedDocument> {
    const body = await this.json('POST', '/invoice/v2', {
      body: {
        companyVatCode: this.config.cif,
        client: { ...invoice.client, saveToDb: false },
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        seriesName: invoice.series,
        isDraft: false,
        currency: 'RON',
        language: 'RO',
        precision: 2,
        ...(invoice.mentions ? { mentions: invoice.mentions } : {}),
        products: invoice.lines.map((line) => ({
          name: line.name,
          measuringUnitName: invoice.unitName,
          currency: 'RON',
          quantity: line.quantity,
          price: line.unitPrice,
          isDiscount: false,
          isService: true,
          saveToDb: false,
          isTaxIncluded: invoice.tax !== null && invoice.pricesIncludeTax,
          // Firmele neplătitoare de TVA nu trimit nicio cotă.
          ...(invoice.tax
            ? { taxName: invoice.tax.name, taxPercentage: invoice.tax.percentage }
            : {}),
        })),
      },
    });
    return this.issued(body);
  }

  async reverseInvoice(invoice: DocumentRef, issueDate: string): Promise<IssuedDocument> {
    const body = await this.json('POST', '/invoice/reverse', {
      body: {
        companyVatCode: this.config.cif,
        seriesName: invoice.series,
        number: invoice.number,
        issueDate,
      },
    });
    return this.issued(body);
  }

  async paymentStatus(invoice: DocumentRef): Promise<PaymentStatus> {
    const body = await this.json('GET', '/invoice/paymentstatus', { query: this.ref(invoice) });
    const total = Number(body.invoiceTotalAmount);
    const paid = Number(body.paidAmount);
    if (!Number.isFinite(total) || !Number.isFinite(paid)) {
      throw new SmartbillError('unknown', 'SmartBill nu a trimis situația încasărilor.');
    }
    return { total, paid };
  }

  async addPayment(payment: NewPayment): Promise<void> {
    await this.json('POST', '/payment', {
      body: {
        companyVatCode: this.config.cif,
        client: payment.client,
        issueDate: payment.date,
        currency: 'RON',
        precision: 2,
        value: payment.value,
        type: payment.type,
        isCash: payment.type === 'Chitanta',
        ...(payment.receiptSeries ? { seriesName: payment.receiptSeries } : {}),
        useInvoiceDetails: false,
        invoicesList: [{ seriesName: payment.invoice.series, number: payment.invoice.number }],
      },
    });
  }

  async pdf(invoice: DocumentRef): Promise<Buffer> {
    const response = await this.send('GET', '/invoice/pdf', { query: this.ref(invoice) });
    const content = Buffer.from(await response.arrayBuffer());
    if (!response.ok || !content.subarray(0, 1024).includes('%PDF-')) {
      throw new SmartbillError(
        'rejected',
        'SmartBill nu a putut da PDF-ul. Dacă factura a fost ștearsă acolo, nu mai există PDF.',
      );
    }
    return content;
  }

  async sendEmail(invoice: DocumentRef, to: string): Promise<void> {
    // Fără subiect și text: se folosește șablonul configurat în contul SmartBill.
    await this.json('POST', '/document/send', {
      body: {
        companyVatCode: this.config.cif,
        seriesName: invoice.series,
        number: invoice.number,
        type: 'factura',
        to,
      },
    });
  }

  private ref(invoice: DocumentRef): Record<string, string> {
    return { cif: this.config.cif, seriesname: invoice.series, number: invoice.number };
  }

  private issued(body: Record<string, unknown>): IssuedDocument {
    const { series, number } = body;
    const documentUrl = body.documentUrl ?? body.url;
    if (typeof series !== 'string' || typeof number !== 'string' || !series || !number) {
      throw new SmartbillError('unknown', 'SmartBill nu a trimis numărul facturii.');
    }
    // Adresa este afișată ca link: se acceptă doar paginile SmartBill.
    const isSmartbillUrl =
      typeof documentUrl === 'string' &&
      /^https:\/\/([a-z0-9-]+\.)*smartbill\.ro\//i.test(documentUrl);
    return { series, number, documentUrl: isSmartbillUrl ? documentUrl : null };
  }

  private async json(
    method: string,
    path: string,
    options: RequestOptions,
  ): Promise<Record<string, unknown>> {
    const response = await this.send(method, path, options);
    let body: unknown = null;
    try {
      body = JSON.parse(await response.text());
    } catch {
      // Corp gol, trunchiat sau HTML: hotărăște codul HTTP, mai jos.
    }
    const errorText = errorTextOf(body);
    if (response.ok && !errorText && body && typeof body === 'object') {
      return body as Record<string, unknown>;
    }

    // Corpul răspunsului nu se scrie în loguri: poate conține date ale clienților.
    this.logger.warn(`${method} ${path} → HTTP ${response.status}`);
    if (response.status === 401) {
      throw new SmartbillError(
        'rejected',
        'SmartBill nu recunoaște contul aplicației. Un administrator trebuie să verifice emailul, tokenul și CIF-ul.',
        true,
      );
    }
    if (response.status === 403 || response.status === 429) {
      throw new SmartbillError(
        'rejected',
        errorText ??
          'SmartBill a blocat temporar cererile aplicației. Încearcă din nou peste 10 minute.',
        true,
      );
    }
    // Refuz clar doar când îl spune SmartBill (mesajul lui) sau codul nu lasă loc de îndoială.
    // Orice altceva (408 sau 409 de la un proxy, HTML) poate însemna că cererea a ajuns totuși.
    const clearRefusal = errorText !== null || [400, 404, 405, 415, 422].includes(response.status);
    if (!clearRefusal) {
      throw new SmartbillError('unknown', 'SmartBill nu a răspuns clar.');
    }
    throw new SmartbillError('rejected', `SmartBill: ${errorText ?? 'cererea a fost refuzată.'}`);
  }

  private send(method: string, path: string, options: RequestOptions): Promise<Response> {
    const run = async (): Promise<Response> => {
      const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastRequestAt = Date.now();

      const url = new URL(this.config.baseUrl + path);
      for (const [key, value] of Object.entries(options.query ?? {})) {
        url.searchParams.set(key, value);
      }
      const credentials = Buffer.from(`${this.config.email}:${this.config.token}`);
      try {
        return await fetch(url, {
          method,
          headers: {
            Authorization: `Basic ${credentials.toString('base64')}`,
            Accept: path.endsWith('/pdf') ? 'application/octet-stream' : 'application/json',
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: 'error',
        });
      } catch (error) {
        const cause = (error as { cause?: { code?: string } }).cause?.code;
        this.logger.warn(`${method} ${path} → ${cause ?? (error as Error).name}`);
        throw cause && NOT_SENT.has(cause)
          ? new SmartbillError(
              'rejected',
              'SmartBill nu poate fi contactat acum. Încearcă mai târziu.',
            )
          : new SmartbillError('unknown', 'SmartBill nu a răspuns la timp.');
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
