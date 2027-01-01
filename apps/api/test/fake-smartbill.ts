import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Câmpurile cererilor pe care le folosește simulatorul. */
interface FakeBody {
  seriesName: string;
  number: string;
  value: number;
  products: { quantity: number; price: number }[];
  invoicesList: [{ seriesName: string; number: string }];
}

interface FakeInvoice {
  total: number;
  paid: number;
}

/**
 * Un SmartBill de probă, local: aceleași rute și aceleași forme de răspuns ca API-ul real.
 * Testele nu trimit niciodată nimic către SmartBill.
 */
export class FakeSmartbill {
  readonly requests: { method: string; path: string; query: URLSearchParams; body: unknown }[] = [];
  readonly invoices = new Map<string, FakeInvoice>();
  authorization = '';
  /** Răspunsul următoarei cereri de scriere, în locul celui obișnuit. */
  next: { status: number; body: string; apply?: boolean } | null = null;
  private server!: Server;
  private number = 100;

  reset(): void {
    this.requests.length = 0;
    this.invoices.clear();
    this.next = null;
    this.number = 100;
  }

  calls(path: string) {
    return this.requests.filter((request) => request.path === path);
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const url = new URL(req.url ?? '', 'http://fake');
        const text = Buffer.concat(chunks).toString();
        const body = text ? (JSON.parse(text) as FakeBody) : ({} as FakeBody);
        this.authorization = req.headers.authorization ?? '';
        this.requests.push({
          method: req.method ?? '',
          path: url.pathname,
          query: url.searchParams,
          body,
        });
        const override = req.method === 'GET' ? null : this.next;
        if (override) this.next = null;
        const result =
          !override || override.apply ? this.handle(url.pathname, url.searchParams, body) : null;
        if (override) {
          res.writeHead(override.status).end(override.body);
        } else if (Buffer.isBuffer(result)) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(result);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        }
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<unknown> {
    return new Promise((resolve) => this.server.close(resolve));
  }

  private handle(path: string, query: URLSearchParams, body: FakeBody): object | Buffer {
    const ok = { errorText: '', message: '', number: '', series: '', url: '' };
    switch (path) {
      case '/series':
        return {
          ...ok,
          list: [
            { name: 'ALC', nextNumber: 101, type: 'f' },
            { name: 'CH', nextNumber: 1, type: 'c' },
          ],
        };
      case '/tax':
        return { ...ok, taxes: [{ name: 'Normala', percentage: 21 }] };
      case '/invoice/v2': {
        const net = body.products.reduce((sum, line) => sum + line.quantity * line.price, 0);
        return this.issue(body.seriesName, Math.round(net * 121) / 100);
      }
      case '/invoice/reverse': {
        const original = this.invoices.get(`${body.seriesName} ${body.number}`);
        return this.issue(body.seriesName, -(original?.total ?? 0));
      }
      case '/invoice/paymentstatus': {
        const invoice = this.invoices.get(`${query.get('seriesname')} ${query.get('number')}`);
        if (!invoice) return { ...ok, errorText: 'Factura nu a fost gasita.<br/><b>Ajutor</b>' };
        return {
          ...ok,
          invoiceTotalAmount: invoice.total,
          paidAmount: invoice.paid,
          unpaidAmount: invoice.total - invoice.paid,
          paid: invoice.paid >= invoice.total,
        };
      }
      case '/payment': {
        const [ref] = body.invoicesList;
        this.invoices.get(`${ref.seriesName} ${ref.number}`)!.paid += body.value;
        return ok;
      }
      case '/invoice/pdf':
        return Buffer.from('%PDF-1.4 test');
      case '/document/send':
        return { status: { code: 0, message: 'ok' } };
      default:
        return { ...ok, errorText: `Ruta ${path} nu exista` };
    }
  }

  private issue(series: string, total: number): object {
    const number = String(++this.number).padStart(4, '0');
    this.invoices.set(`${series} ${number}`, { total, paid: 0 });
    return {
      errorText: '',
      message: '',
      number,
      series,
      url: '',
      documentId: this.number,
      documentUrl: `https://cloud.smartbill.ro/documente/editare/factura/${this.number}/`,
      documentViewUrl: 'https://cloud.smartbill.ro/documente/extern/pf/factura/abc',
    };
  }
}
