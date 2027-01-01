import { Injectable } from '@nestjs/common';
import type { Prisma } from '@alconst/database';
import {
  addDays,
  addMonths,
  type BillingSettingsDto,
  type DueInvoiceDto,
  type DueMonthDto,
  endOfMonth,
  feeQuantity,
  invoiceTotals,
  type InvoiceLineDto,
  todayIn,
} from '@alconst/shared';
import { ActivityService } from '../activity/activity.service.js';
import { ClientAccessService } from '../clients/client-access.service.js';
import { AppException } from '../common/app.exception.js';
import { formatDateOnly, parseDateOnly } from '../common/dates.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingSettingsService } from './billing-settings.service.js';
import type { SkipMonthDto } from './dto/billing.dto.js';

/** Facturile care acoperă o lună: emise, în curs sau de verificat, dar nu stornate ori anulate. */
export const COVERING_INVOICE = {
  kind: 'INVOICE',
  state: { in: ['PENDING', 'ISSUED', 'UNKNOWN'] },
  NOT: { reversedBy: { is: { state: 'ISSUED' } } },
} satisfies Prisma.InvoiceWhereInput;

const monthName = new Intl.DateTimeFormat('ro-RO', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** „De facturat”: propunerile de facturi ale unei luni, calculate din contracte și deplasări. */
@Injectable()
export class DueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly access: ClientAccessService,
    private readonly settings: BillingSettingsService,
    private readonly activity: ActivityService,
  ) {}

  private get isDemo(): boolean {
    return this.config.smartbill.mode === 'demo';
  }

  async month(month: string, auth: AuthContext): Promise<DueMonthDto> {
    const settings = await this.settings.require();
    const current = await this.compute(month, auth, settings);

    // Luna anterioară contează doar dacă se factura deja din aplicație: altfel, la început,
    // toți clienții ar apărea ca rămași în urmă.
    const previous = addMonths(month, -1);
    const wasUsed = await this.prisma.db.invoice.count({
      where: { isDemo: this.isDemo, period: parseDateOnly(previous) },
      take: 1,
    });
    return {
      month,
      items: current.items,
      skipped: current.skipped,
      previousMonthCount:
        wasUsed > 0 ? (await this.compute(previous, auth, settings)).items.length : 0,
    };
  }

  private async compute(
    month: string,
    auth: AuthContext,
    settings: BillingSettingsDto,
  ): Promise<Pick<DueMonthDto, 'items' | 'skipped'>> {
    const period = parseDateOnly(month);
    const scope = this.access.scope(auth.user);
    const [clients, invoices, visits] = await Promise.all([
      this.prisma.db.client.findMany({
        where: { AND: [scope, { isActive: true, contracts: { some: {} } }] },
        select: {
          id: true,
          name: true,
          email: true,
          contracts: {
            where: {
              status: { not: 'DRAFT' },
              startDate: { lte: parseDateOnly(endOfMonth(month)) },
            },
            include: {
              fees: {
                include: { service: { select: { name: true } } },
                orderBy: { position: 'asc' },
              },
              billingSkips: { where: { period, isDemo: this.isDemo } },
            },
            orderBy: { startDate: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.db.invoice.findMany({
        where: { ...COVERING_INVOICE, isDemo: this.isDemo, period, client: scope },
        select: { contractIds: true },
      }),
      // O zi în plus la ambele capete; luna exactă se stabilește în fusul orar al firmei.
      this.prisma.db.task.findMany({
        where: {
          kind: 'VISIT',
          status: 'DONE',
          client: scope,
          completedAt: {
            gte: parseDateOnly(addDays(month, -1)),
            lt: parseDateOnly(addDays(endOfMonth(month), 2)),
          },
        },
        select: { clientId: true, completedAt: true },
      }),
    ]);

    const invoiced = new Set(invoices.flatMap((invoice) => invoice.contractIds));
    const visitCounts = new Map<string, number>();
    for (const { clientId, completedAt } of visits) {
      if (!clientId || !completedAt) continue;
      if (todayIn(this.config.timeZone, completedAt).slice(0, 7) !== month.slice(0, 7)) continue;
      visitCounts.set(clientId, (visitCounts.get(clientId) ?? 0) + 1);
    }

    const items: DueInvoiceDto[] = [];
    const skipped: DueInvoiceDto[] = [];
    const suffix = monthName.format(period);
    for (const client of clients) {
      const open: { id: string; number: string | null; lines: InvoiceLineDto[]; skip: boolean }[] =
        [];
      // Deplasările se facturează o singură dată, pe primul contract care are tarif „la deplasare”,
      // chiar dacă clientul are mai multe astfel de contracte.
      let visitsLeft = visitCounts.get(client.id) ?? 0;
      for (const contract of client.contracts) {
        const visits = visitsLeft;
        if (contract.fees.some((fee) => fee.frequencyUnit === 'VISIT')) visitsLeft = 0;
        if (invoiced.has(contract.id)) continue;
        const dates = {
          status: contract.status,
          startDate: formatDateOnly(contract.startDate),
          endDate: contract.endDate ? formatDateOnly(contract.endDate) : null,
        };
        const lines = contract.fees.flatMap((fee): InvoiceLineDto[] => {
          const quantity = feeQuantity(fee, dates, month, visits);
          const unitPrice = fee.amount.toNumber();
          if (quantity === 0 || unitPrice === 0) return [];
          const label = [fee.service?.name, fee.description].filter(Boolean).join(', ');
          return [{ name: `${label} – ${suffix}`, quantity, unitPrice }];
        });
        if (lines.length === 0) continue;
        open.push({
          id: contract.id,
          number: contract.number,
          lines,
          skip: contract.billingSkips.length > 0,
        });
      }
      for (const [target, contracts] of [
        [items, open.filter((contract) => !contract.skip)],
        [skipped, open.filter((contract) => contract.skip)],
      ] as const) {
        if (contracts.length === 0) continue;
        const lines = contracts.flatMap((contract) => contract.lines);
        const numbers = contracts.flatMap((contract) => contract.number ?? []);
        target.push({
          client: { id: client.id, name: client.name, email: client.email },
          contractIds: contracts.map((contract) => contract.id),
          lines,
          mentions:
            numbers.length > 0
              ? `${numbers.length === 1 ? 'Contract' : 'Contracte'} nr. ${numbers.join(', ')}`
              : null,
          total: invoiceTotals(lines, settings).total,
        });
      }
    }
    return { items, skipped };
  }

  async skip(dto: SkipMonthDto, auth: AuthContext, client: ClientInfo): Promise<void> {
    this.settings.assertEnabled();
    const contractIds = [...new Set(dto.contractIds)];
    const contracts = await this.prisma.db.contract.findMany({
      where: { id: { in: contractIds }, client: this.access.scope(auth.user) },
      select: { id: true, client: { select: { id: true, name: true } } },
    });
    if (contracts.length !== contractIds.length) {
      throw AppException.notFound('Contractul nu există.');
    }
    const period = parseDateOnly(dto.month);
    if (!dto.skipped) {
      await this.prisma.db.billingSkip.deleteMany({
        where: { contractId: { in: contractIds }, period, isDemo: this.isDemo },
      });
      return;
    }
    await this.prisma.db.billingSkip.createMany({
      data: contractIds.map((contractId) => ({
        contractId,
        period,
        isDemo: this.isDemo,
        userId: auth.user.id,
      })),
      skipDuplicates: true,
    });
    const owner = contracts[0]!.client;
    await this.activity.log({
      action: 'billing.skipped',
      userId: auth.user.id,
      entityType: 'client',
      entityId: owner.id,
      entityLabel: owner.name,
      metadata: { month: dto.month, contractIds },
      ip: client.ip,
    });
  }
}
