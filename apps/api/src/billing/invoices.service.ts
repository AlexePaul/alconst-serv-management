import { Injectable, Logger } from '@nestjs/common';
import type { Client as ClientRow, Prisma } from '@alconst/database';
import {
  type ActivityAction,
  type BillingSettingsDto,
  type InvoiceDto,
  type InvoiceLineDto,
  type InvoiceListDto,
  type InvoiceStatus,
  invoiceTotals,
  type IssueInvoiceResultDto,
  type PaymentMethod,
  roundMoney,
  searchWords,
} from '@alconst/shared';
import { ActivityService } from '../activity/activity.service.js';
import { ClientAccessService } from '../clients/client-access.service.js';
import { CompanyLookupService } from '../clients/company-lookup.service.js';
import { AppException } from '../common/app.exception.js';
import { formatDateOnly, parseDateOnly } from '../common/dates.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingSettingsService } from './billing-settings.service.js';
import type {
  IssueInvoiceDto,
  ListInvoicesQuery,
  RecordPaymentDto,
  ResolveInvoiceDto,
} from './dto/billing.dto.js';
import { COVERING_INVOICE } from './due.service.js';
import {
  type InvoiceClient,
  type IssuedDocument,
  type NewPayment,
  SmartbillError,
  SmartbillGateway,
} from './smartbill.gateway.js';

const invoiceInclude = {
  client: { select: { id: true, email: true } },
  createdBy: { select: { firstName: true, lastName: true } },
  reverses: { select: { series: true, number: true } },
  reversedBy: { select: { series: true, number: true, state: true } },
} satisfies Prisma.InvoiceInclude;
type Row = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

/** După atâta timp, o emitere rămasă „în curs” (ex. serverul a fost oprit) cere verificare. */
const STALE_PENDING_MS = 2 * 60_000;
/** Încasările unei facturi se recitesc din SmartBill cel mult o dată pe oră. */
const PAYMENTS_STALE_MS = 60 * 60_000;
const SYNC_BATCH = 40;

const PAYMENT_TYPES: Record<PaymentMethod, NewPayment['type']> = {
  TRANSFER: 'Ordin plata',
  RECEIPT: 'Chitanta',
  CARD: 'Card',
};

const UNKNOWN_MESSAGE =
  'SmartBill nu a răspuns clar, deci nu știm dacă factura a fost emisă. Nu o emite din nou: o găsești la „Emise”, cu „De verificat”.';

function label(row: { series: string; number: string | null }): string {
  return row.number ? `${row.series} ${row.number}` : row.series;
}

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);
  private syncing: Promise<number> = Promise.resolve(0);
  /** Documentele a căror cerere către SmartBill este încă în curs, în acest proces. */
  private readonly inFlight = new Set<string>();
  /** Facturile pentru care se înregistrează chiar acum o încasare. */
  private readonly paying = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly access: ClientAccessService,
    private readonly companies: CompanyLookupService,
    private readonly settings: BillingSettingsService,
    private readonly gateway: SmartbillGateway,
    private readonly activity: ActivityService,
  ) {}

  private get isDemo(): boolean {
    return this.config.smartbill.mode === 'demo';
  }

  /** Facturile vizibile: ale clienților utilizatorului, separat pentru modul de probă și cel real. */
  private scope(auth: AuthContext): Prisma.InvoiceWhereInput {
    return { isDemo: this.isDemo, client: this.access.scope(auth.user) };
  }

  // --- Citire ----------------------------------------------------------------------------------

  async list(query: ListInvoicesQuery, auth: AuthContext): Promise<InvoiceListDto> {
    this.settings.assertEnabled();
    const base: Prisma.InvoiceWhereInput = {
      AND: [this.scope(auth), query.clientId ? { clientId: query.clientId } : {}],
    };
    const unpaid: Prisma.InvoiceWhereInput = {
      kind: 'INVOICE',
      state: 'ISSUED',
      isPaid: false,
      NOT: { reversedBy: { is: { state: 'ISSUED' } } },
    };
    const overdue: Prisma.InvoiceWhereInput = {
      ...unpaid,
      dueDate: { lt: parseDateOnly(this.config.today()) },
    };
    const check: Prisma.InvoiceWhereInput = {
      OR: [
        { state: 'UNKNOWN' },
        { state: 'PENDING', createdAt: { lt: new Date(Date.now() - STALE_PENDING_MS) } },
      ],
    };
    const filters = { all: {}, unpaid, overdue, check };
    const words = searchWords(query.search);
    const where: Prisma.InvoiceWhereInput = {
      AND: [
        base,
        filters[query.filter ?? 'all'],
        ...words.map((word) => ({
          OR: [
            { client: { searchText: { contains: word } } },
            { number: { contains: word } },
            { series: { contains: word, mode: 'insensitive' as const } },
          ],
        })),
      ],
    };
    const sum = { total: true, paidAmount: true } as const;
    const [rows, total, unpaidSum, overdueSum, checkCount] = await Promise.all([
      this.prisma.db.invoice.findMany({
        where,
        include: invoiceInclude,
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.take,
      }),
      this.prisma.db.invoice.count({ where }),
      this.prisma.db.invoice.aggregate({ where: { AND: [base, unpaid] }, _sum: sum }),
      this.prisma.db.invoice.aggregate({
        where: { AND: [base, overdue] },
        _sum: sum,
        _count: true,
      }),
      this.prisma.db.invoice.count({ where: { AND: [base, check] } }),
    ]);
    const rest = (value: { total: Prisma.Decimal | null; paidAmount: Prisma.Decimal | null }) =>
      roundMoney((value.total?.toNumber() ?? 0) - (value.paidAmount?.toNumber() ?? 0));
    return {
      items: rows.map((row) => this.toDto(row)),
      total,
      unpaidAmount: rest(unpaidSum._sum),
      overdueAmount: rest(overdueSum._sum),
      overdueCount: overdueSum._count,
      checkCount,
    };
  }

  async get(id: string, auth: AuthContext): Promise<InvoiceDto> {
    return this.toDto(await this.find(id, auth));
  }

  async pdf(id: string, auth: AuthContext): Promise<{ name: string; content: Buffer }> {
    const row = await this.findIssued(id, auth);
    const content = await this.call(() => this.gateway.pdf(row));
    return { name: `Factura ${label(row)}.pdf`, content };
  }

  // --- Emitere ---------------------------------------------------------------------------------

  async issue(
    dto: IssueInvoiceDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<IssueInvoiceResultDto> {
    const settings = await this.settings.require();
    await this.access.assertAccess(dto.clientId, auth.user);

    const repeated = await this.prisma.db.invoice.findUnique({
      where: { id: dto.id },
      include: invoiceInclude,
    });
    if (repeated) return this.repeatedRequest(repeated, dto, auth);

    this.validateIssue(dto, settings);
    const { total } = invoiceTotals(dto.lines, settings);
    const customer = await this.withFiscalData(dto.clientId);
    if (dto.sendEmail && !customer.email) {
      throw AppException.validation(
        'Clientul nu are adresă de email. Adaug-o la client sau debifează trimiterea.',
      );
    }

    await this.reserve(dto, customer, settings, total, auth);

    let document: IssuedDocument;
    this.inFlight.add(dto.id);
    try {
      document = await this.gateway.createInvoice({
        client: this.toInvoiceClient(customer),
        series: settings.invoiceSeries,
        issueDate: dto.issueDate,
        dueDate: dto.dueDate,
        mentions: dto.mentions ?? null,
        lines: this.plainLines(dto.lines),
        unitName: settings.unitName,
        tax: settings.tax,
        pricesIncludeTax: settings.pricesIncludeTax,
      });
    } catch (error) {
      throw await this.failedDocument(dto.id, error);
    } finally {
      this.inFlight.delete(dto.id);
    }
    const row = await this.markIssued(dto.id, document);
    await this.log('invoice.issued', row, auth, client, { total });

    let warning: string | null = null;
    if (dto.sendEmail && customer.email) {
      try {
        await this.deliver(row, customer.email, auth, client);
      } catch (error) {
        warning =
          `Factura este emisă, dar emailul nu a plecat. ${error instanceof Error ? error.message : ''}`.trim();
      }
    }
    return { invoice: await this.get(row.id, auth), warning };
  }

  /** A doua apăsare pe „Emite” sau o cerere repetată de telefon după o pierdere de semnal. */
  private repeatedRequest(
    row: Row,
    dto: IssueInvoiceDto,
    auth: AuthContext,
  ): IssueInvoiceResultDto {
    if (row.createdById !== auth.user.id || row.clientId !== dto.clientId) {
      throw AppException.conflict('Cererea nu este validă. Reîncarcă pagina.');
    }
    if (row.state === 'ISSUED') return { invoice: this.toDto(row), warning: null };
    throw AppException.conflict(
      this.toDto(row).status === 'PENDING'
        ? 'Factura se emite chiar acum. Așteaptă câteva secunde.'
        : UNKNOWN_MESSAGE,
    );
  }

  private validateIssue(dto: IssueInvoiceDto, settings: BillingSettingsDto): void {
    if (dto.issueDate > this.config.today()) {
      throw AppException.validation('Data facturii nu poate fi în viitor.', {
        issueDate: ['Data facturii nu poate fi în viitor.'],
      });
    }
    if (dto.dueDate < dto.issueDate) {
      throw AppException.validation('Scadența nu poate fi înaintea datei facturii.', {
        dueDate: ['Scadența nu poate fi înaintea datei facturii.'],
      });
    }
    if (dto.contractIds.length > 0 && !dto.period) {
      throw AppException.validation('Lipsește luna facturată.');
    }
    if (roundMoney(dto.expectedTotal) !== invoiceTotals(dto.lines, settings).total) {
      throw AppException.conflict(
        'Setările de facturare s-au schimbat între timp. Reîncarcă pagina și verifică totalul.',
      );
    }
  }

  /**
   * Notează factura înainte de a o cere în SmartBill. Blocajul pe client face ca doi colegi (sau
   * două apăsări) să nu factureze aceeași lună de două ori.
   */
  private async reserve(
    dto: IssueInvoiceDto,
    customer: ClientRow,
    settings: BillingSettingsDto,
    total: number,
    auth: AuthContext,
  ): Promise<void> {
    try {
      await this.prisma.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${dto.clientId}`}))`;
        if (dto.contractIds.length > 0 && dto.period) {
          const owned = await tx.contract.count({
            where: { id: { in: dto.contractIds }, clientId: dto.clientId },
          });
          if (owned !== dto.contractIds.length) {
            throw AppException.notFound('Contractul nu există.');
          }
          const existing = await tx.invoice.findFirst({
            where: {
              ...COVERING_INVOICE,
              isDemo: this.isDemo,
              period: parseDateOnly(dto.period),
              contractIds: { hasSome: dto.contractIds },
            },
          });
          if (existing) {
            throw AppException.conflict(
              existing.number
                ? `Luna aceasta este deja facturată: ${label(existing)}.`
                : 'Luna aceasta are deja o factură în lucru sau de verificat. Vezi la „Emise”.',
            );
          }
        }
        await tx.invoice.create({
          data: {
            id: dto.id,
            clientId: dto.clientId,
            clientName: customer.name,
            isDemo: this.isDemo,
            series: settings.invoiceSeries,
            issueDate: parseDateOnly(dto.issueDate),
            dueDate: parseDateOnly(dto.dueDate),
            period: dto.period ? parseDateOnly(dto.period) : null,
            contractIds: dto.contractIds,
            lines: this.plainLines(dto.lines) as unknown as Prisma.InputJsonArray,
            mentions: dto.mentions ?? null,
            total,
            createdById: auth.user.id,
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict('Factura se emite chiar acum. Așteaptă câteva secunde.');
      }
      throw error;
    }
  }

  private async markIssued(id: string, document: IssuedDocument): Promise<Row> {
    try {
      return await this.prisma.db.invoice.update({
        where: { id },
        data: {
          state: 'ISSUED',
          series: document.series,
          number: document.number,
          documentUrl: document.documentUrl,
        },
        include: invoiceInclude,
      });
    } catch (error) {
      // Factura există în SmartBill; rândul rămâne „în curs” și cere verificare după două minute.
      this.logger.error(`Factura ${label(document)} a fost emisă, dar nu a putut fi notată.`);
      throw error;
    }
  }

  /** Un refuz clar șterge încercarea; un răspuns neclar o păstrează, ca omul să verifice. */
  private async failedDocument(id: string, error: unknown): Promise<Error> {
    if (error instanceof SmartbillError && error.outcome === 'rejected') {
      await this.prisma.db.invoice.delete({ where: { id } });
      return AppException.conflict(error.message);
    }
    this.logger.error(
      `Factura ${id}: rezultat neclar`,
      error instanceof Error ? error.stack : String(error),
    );
    await this.prisma.db.invoice.update({ where: { id }, data: { state: 'UNKNOWN' } });
    return AppException.conflict(UNKNOWN_MESSAGE);
  }

  // --- Stornare --------------------------------------------------------------------------------

  async reverse(id: string, auth: AuthContext, client: ClientInfo): Promise<InvoiceDto> {
    const original = await this.findIssued(id, auth);
    if (original.kind !== 'INVOICE') {
      throw AppException.conflict('O factură storno nu se poate storna.');
    }
    const issueDate = this.config.today();
    let stornoId: string;
    try {
      const storno = await this.prisma.db.invoice.create({
        data: {
          id: crypto.randomUUID(),
          clientId: original.clientId,
          clientName: original.clientName,
          kind: 'STORNO',
          isDemo: original.isDemo,
          series: original.series,
          issueDate: parseDateOnly(issueDate),
          dueDate: parseDateOnly(issueDate),
          lines: (original.lines as unknown as InvoiceLineDto[]).map((line) => ({
            name: line.name,
            quantity: -line.quantity,
            unitPrice: line.unitPrice,
          })),
          total: original.total.negated(),
          isPaid: true,
          reversesId: original.id,
          createdById: auth.user.id,
        },
      });
      stornoId = storno.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict('Factura este deja stornată sau stornarea este în curs.');
      }
      throw error;
    }

    let document: IssuedDocument;
    this.inFlight.add(stornoId);
    try {
      document = await this.gateway.reverseInvoice(
        { series: original.series, number: original.number },
        issueDate,
      );
    } catch (error) {
      throw await this.failedDocument(stornoId, error);
    } finally {
      this.inFlight.delete(stornoId);
    }
    const row = await this.markIssued(stornoId, document);
    await this.log('invoice.reversed', row, auth, client, { reverses: label(original) });
    return this.get(row.id, auth);
  }

  // --- Încasări --------------------------------------------------------------------------------

  async recordPayment(
    id: string,
    dto: RecordPaymentDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<InvoiceDto> {
    const settings = await this.settings.require();
    const found = await this.findIssued(id, auth);
    const status = this.toDto(found).status;
    if (status !== 'UNPAID' && status !== 'OVERDUE') {
      throw AppException.conflict('Factura nu mai este de încasat.');
    }
    if (dto.date > this.config.today()) {
      throw AppException.validation('Data încasării nu poate fi în viitor.', {
        date: ['Data încasării nu poate fi în viitor.'],
      });
    }
    if (dto.method === 'RECEIPT' && !settings.receiptSeries) {
      throw AppException.conflict(
        'Nu este aleasă o serie de chitanțe. Un administrator o alege la „Setări”.',
      );
    }

    // Situația la zi: poate contabila a înregistrat deja încasarea direct în SmartBill.
    if (this.paying.has(id)) {
      throw AppException.conflict('O încasare pentru această factură se înregistrează chiar acum.');
    }
    this.paying.add(id);
    try {
      return await this.pay(found, dto, settings, auth, client);
    } finally {
      this.paying.delete(id);
    }
  }

  private async pay(
    found: Row & { number: string },
    dto: RecordPaymentDto,
    settings: BillingSettingsDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<InvoiceDto> {
    const id = found.id;
    const before = await this.call(() => this.refreshPayments(found));
    if (roundMoney(before.paid) !== roundMoney(dto.expectedPaid)) {
      throw AppException.conflict(
        `Între timp, pe factură s-au încasat ${before.paid.toFixed(2)} lei. Verifică suma rămasă înainte să înregistrezi.`,
      );
    }
    const left = roundMoney(before.total - before.paid);
    if (dto.amount > left) {
      const message =
        left <= 0
          ? 'Factura este deja încasată în SmartBill.'
          : `Mai sunt de încasat doar ${left.toFixed(2)} lei.`;
      throw AppException.conflict(message, { amount: [message] });
    }

    const customer = await this.withFiscalData(found.clientId);
    let failure: unknown = null;
    try {
      await this.gateway.addPayment({
        invoice: { series: found.series, number: found.number },
        client: this.toInvoiceClient(customer),
        value: dto.amount,
        date: dto.date,
        type: PAYMENT_TYPES[dto.method],
        receiptSeries: dto.method === 'RECEIPT' ? settings.receiptSeries : null,
      });
    } catch (error) {
      if (!(error instanceof SmartbillError) || error.outcome === 'rejected') {
        throw this.toAppError(error);
      }
      failure = error;
    }

    // După un răspuns neclar, situația din SmartBill spune dacă încasarea s-a înregistrat.
    let recorded = failure === null;
    try {
      const after = await this.refreshPayments(found);
      if (failure) recorded = after.paid > before.paid;
    } catch (error) {
      this.logger.warn(
        `Încasările facturii ${label(found)} nu au putut fi recitite: ${String(error)}`,
      );
    }
    if (!recorded) {
      throw AppException.conflict(
        'SmartBill nu a confirmat încasarea. Verifică factura în SmartBill înainte să încerci din nou.',
      );
    }
    const row = await this.find(id, auth);
    await this.log('invoice.payment_recorded', row, auth, client, {
      amount: dto.amount,
      method: dto.method,
      date: dto.date,
    });
    return this.toDto(row);
  }

  /** Recitește încasările facturilor neplătite. Întoarce câte s-au schimbat. */
  async sync(auth: AuthContext): Promise<number> {
    this.settings.assertEnabled();
    // O singură recitire la un moment dat, oricâți utilizatori deschid pagina.
    const run = this.syncing.catch(() => 0).then(() => this.runSync(auth));
    this.syncing = run;
    return run;
  }

  private async runSync(auth: AuthContext): Promise<number> {
    const rows = await this.prisma.db.invoice.findMany({
      where: {
        ...this.scope(auth),
        kind: 'INVOICE',
        state: 'ISSUED',
        isPaid: false,
        NOT: { reversedBy: { is: { state: 'ISSUED' } } },
        OR: [
          { paymentsCheckedAt: null },
          { paymentsCheckedAt: { lt: new Date(Date.now() - PAYMENTS_STALE_MS) } },
        ],
      },
      orderBy: { paymentsCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: SYNC_BATCH,
    });
    let changed = 0;
    for (const row of rows) {
      if (!row.number) continue;
      try {
        const status = await this.refreshPayments({ ...row, number: row.number });
        if (status.paid !== row.paidAmount.toNumber()) changed++;
      } catch (error) {
        if (!(error instanceof SmartbillError)) throw error;
        // SmartBill nu răspunde sau a blocat contul: nu insistăm.
        if (error.outcome === 'unknown' || error.blocked) break;
        // O factură ștearsă direct în SmartBill nu trebuie să blocheze restul.
        await this.prisma.db.invoice.update({
          where: { id: row.id },
          data: { paymentsCheckedAt: new Date() },
        });
      }
    }
    return changed;
  }

  private async refreshPayments(row: { id: string; series: string; number: string }) {
    const status = await this.gateway.paymentStatus(row);
    await this.prisma.db.invoice.update({
      where: { id: row.id },
      data: {
        total: status.total,
        paidAmount: status.paid,
        isPaid: status.paid >= status.total,
        paymentsCheckedAt: new Date(),
      },
    });
    return status;
  }

  // --- Email, verificare, scoatere din evidență ------------------------------------------------

  async sendEmail(
    id: string,
    to: string,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<InvoiceDto> {
    const row = await this.findIssued(id, auth);
    await this.deliver(row, to, auth, client);
    return this.get(id, auth);
  }

  private async deliver(row: Row, to: string, auth: AuthContext, client: ClientInfo) {
    await this.call(() => this.gateway.sendEmail({ series: row.series, number: row.number! }, to));
    await this.prisma.db.invoice.update({
      where: { id: row.id },
      data: { emailedTo: to, emailedAt: new Date() },
    });
    await this.log('invoice.emailed', row, auth, client, {});
  }

  /** Omul a verificat în SmartBill o factură cu răspuns neclar. */
  async resolve(
    id: string,
    dto: ResolveInvoiceDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<InvoiceDto | null> {
    const row = await this.find(id, auth);
    if (this.toDto(row).status !== 'UNKNOWN') {
      throw AppException.conflict('Factura nu mai este de verificat.');
    }
    if (!dto.exists) {
      await this.prisma.db.invoice.delete({ where: { id } });
      await this.log('invoice.resolved', row, auth, client, { exists: false });
      return null;
    }
    if (!dto.number) {
      throw AppException.validation('Scrie numărul facturii din SmartBill.', {
        number: ['Scrie numărul facturii din SmartBill.'],
      });
    }
    // Numărul trebuie să existe în SmartBill și să aibă același total.
    const document = { series: row.series, number: dto.number };
    const status = await this.call(() => this.gateway.paymentStatus(document));
    if (roundMoney(status.total) !== roundMoney(row.total.toNumber())) {
      const message = `În SmartBill, ${label(document)} are alt total (${status.total.toFixed(2)} lei). Verifică numărul.`;
      throw AppException.conflict(message, { number: [message] });
    }
    try {
      await this.prisma.db.invoice.update({
        where: { id },
        data: { state: 'ISSUED', number: dto.number },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict(`${label(document)} este deja în evidență, la altă factură.`);
      }
      throw error;
    }
    await this.log('invoice.resolved', { ...row, ...document }, auth, client, { exists: true });
    return this.get(id, auth);
  }

  /** Pentru facturile anulate sau șterse direct în SmartBill. Nu modifică nimic acolo. */
  async markVoid(id: string, auth: AuthContext, client: ClientInfo): Promise<InvoiceDto> {
    const row = await this.findIssued(id, auth);
    if (row.reversedBy) {
      throw AppException.conflict('Factura este stornată; nu mai este nevoie de altceva.');
    }
    await this.prisma.db.invoice.update({
      where: { id },
      // Un storno anulat eliberează factura inițială, care poate fi stornată din nou.
      data: { state: 'VOID', reversesId: null },
    });
    await this.log('invoice.voided', row, auth, client, {});
    return this.get(id, auth);
  }

  // --- Ajutoare --------------------------------------------------------------------------------

  private async find(id: string, auth: AuthContext): Promise<Row> {
    this.settings.assertEnabled();
    const row = await this.prisma.db.invoice.findFirst({
      where: { AND: [{ id }, this.scope(auth)] },
      include: invoiceInclude,
    });
    if (!row) throw AppException.notFound('Factura nu există.');
    return row;
  }

  private async findIssued(id: string, auth: AuthContext): Promise<Row & { number: string }> {
    const row = await this.find(id, auth);
    if (row.state !== 'ISSUED' || !row.number) {
      throw AppException.conflict('Factura nu este emisă.');
    }
    return { ...row, number: row.number };
  }

  /**
   * e-Factura cere localitatea și județul, iar CUI-ul trebuie să aibă „RO” doar la plătitorii de
   * TVA. Ce lipsește se completează o singură dată, de la ANAF, și rămâne la client.
   */
  private async withFiscalData(clientId: string): Promise<ClientRow> {
    const row = await this.prisma.db.client.findUniqueOrThrow({ where: { id: clientId } });
    if (row.city && row.county && row.isVatPayer !== null) return row;
    try {
      const company = await this.companies.find(row.cui, this.config.today());
      return await this.prisma.db.client.update({
        where: { id: clientId },
        data: {
          // Localitatea și județul merg împreună: nu amestecăm o adresă veche cu sediul de la ANAF.
          ...(row.city && row.county ? {} : { city: company.city, county: company.county }),
          address: row.address ?? company.address,
          tradeRegisterNumber: row.tradeRegisterNumber ?? company.tradeRegisterNumber,
          isVatPayer: row.isVatPayer ?? company.isVatPayer,
        },
      });
    } catch (error) {
      if (row.city && row.county) return row;
      this.logger.warn(`Datele fiscale ale clientului ${clientId} nu au putut fi completate.`);
      const reason = error instanceof AppException ? `${error.message} ` : '';
      throw AppException.conflict(
        `${reason}Pentru factură sunt necesare localitatea și județul: completează-le la client, la „Modifică”.`,
      );
    }
  }

  private toInvoiceClient(row: ClientRow): InvoiceClient {
    if (!row.city || !row.county) {
      throw AppException.conflict(
        'Pentru factură sunt necesare localitatea și județul: completează-le la client, la „Modifică”.',
      );
    }
    const isTaxPayer = row.isVatPayer ?? row.cui.startsWith('RO');
    const digits = row.cui.replace(/\D/g, '');
    return {
      name: row.name,
      vatCode: isTaxPayer ? `RO${digits}` : digits,
      isTaxPayer,
      ...(row.tradeRegisterNumber ? { regCom: row.tradeRegisterNumber } : {}),
      ...(row.address ? { address: row.address } : {}),
      city: row.city,
      county: row.county,
      country: 'Romania',
      ...(row.email ? { email: row.email } : {}),
    };
  }

  private plainLines(lines: InvoiceLineDto[]): InvoiceLineDto[] {
    return lines.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice }));
  }

  private toAppError(error: unknown): unknown {
    return error instanceof SmartbillError ? AppException.conflict(error.message) : error;
  }

  /** Rulează o cerere către SmartBill și îi transformă erorile în mesaje pentru utilizator. */
  private async call<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      throw this.toAppError(error);
    }
  }

  private statusOf(row: Row): InvoiceStatus {
    if (row.state === 'PENDING') {
      // Cât timp cererea așteaptă încă la SmartBill, nimeni nu o poate declara „inexistentă”.
      if (this.inFlight.has(row.id)) return 'PENDING';
      return Date.now() - row.createdAt.getTime() > STALE_PENDING_MS ? 'UNKNOWN' : 'PENDING';
    }
    if (row.state !== 'ISSUED') return row.state;
    if (row.kind === 'STORNO') return 'STORNO';
    if (row.reversedBy?.state === 'ISSUED') return 'REVERSED';
    if (row.isPaid) return 'PAID';
    return formatDateOnly(row.dueDate) < this.config.today() ? 'OVERDUE' : 'UNPAID';
  }

  private toDto(row: Row): InvoiceDto {
    const related = row.reverses ?? (row.reversedBy?.state === 'ISSUED' ? row.reversedBy : null);
    return {
      id: row.id,
      client: { id: row.client.id, name: row.clientName, email: row.client.email },
      kind: row.kind,
      status: this.statusOf(row),
      series: row.series,
      number: row.number,
      issueDate: formatDateOnly(row.issueDate),
      dueDate: formatDateOnly(row.dueDate),
      period: row.period ? formatDateOnly(row.period) : null,
      lines: row.lines as unknown as InvoiceLineDto[],
      mentions: row.mentions,
      total: row.total.toNumber(),
      paidAmount: row.paidAmount.toNumber(),
      paymentsCheckedAt: row.paymentsCheckedAt?.toISOString() ?? null,
      documentUrl: row.documentUrl,
      emailedTo: row.emailedTo,
      emailedAt: row.emailedAt?.toISOString() ?? null,
      relatedLabel: related ? label(related) : null,
      createdBy: row.createdBy ? `${row.createdBy.firstName} ${row.createdBy.lastName}` : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private log(
    action: ActivityAction,
    row: {
      id: string;
      series: string;
      number: string | null;
      clientId: string;
      clientName: string;
    },
    auth: AuthContext,
    client: ClientInfo,
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    return this.activity.log({
      action,
      userId: auth.user.id,
      entityType: 'invoice',
      entityId: row.id,
      entityLabel: `${label(row)} · ${row.clientName}`,
      metadata: { ...metadata, clientId: row.clientId, isDemo: this.isDemo },
      ip: client.ip,
    });
  }
}
