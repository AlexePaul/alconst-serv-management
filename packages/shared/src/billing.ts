import type { ContractStatus, FeeFrequencyUnit } from './clients.js';
import { addDays, diffDays, endOfMonth, startOfMonth } from './dates.js';

/**
 * Facturarea prin SmartBill:
 *  - `off`: neconfigurată;
 *  - `demo`: mod de probă – totul funcționează, dar nicio factură nu ajunge în SmartBill;
 *  - `live`: facturi reale.
 */
export type BillingMode = 'off' | 'demo' | 'live';

export interface TaxRate {
  /** Denumirea cotei, exact ca în SmartBill (ex. „Normala”). */
  name: string;
  percentage: number;
}

export interface BillingSettingsDto {
  invoiceSeries: string;
  /** Seria chitanțelor; null = firma nu încasează cu chitanță din aplicație. */
  receiptSeries: string | null;
  /** Cota de TVA a facturilor; null = firma nu este plătitoare de TVA. */
  tax: TaxRate | null;
  /** Tarifele din contracte includ deja TVA. */
  pricesIncludeTax: boolean;
  /** La câte zile de la emitere este scadentă factura. */
  dueDays: number;
  /** Unitatea de măsură, exact ca în SmartBill. */
  unitName: string;
  /** Bifa „trimite pe email” este pusă din start. */
  emailByDefault: boolean;
}

export interface BillingStatusDto {
  mode: BillingMode;
  /** Null până când un administrator alege seria, TVA-ul și scadența. */
  settings: BillingSettingsDto | null;
}

/** Ce există în contul SmartBill și se poate alege în setări. */
export interface BillingOptionsDto {
  invoiceSeries: string[];
  receiptSeries: string[];
  taxes: TaxRate[];
}

export const MAX_INVOICE_LINES = 50;

export interface InvoiceLineDto {
  name: string;
  quantity: number;
  /** Prețul unitar în lei, cu sau fără TVA după `pricesIncludeTax`. */
  unitPrice: number;
}

export interface InvoiceTotals {
  net: number;
  tax: number;
  total: number;
}

/** Rotunjire la bani, fără erorile virgulei mobile (1,005 → 1,01). */
export function roundMoney(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100 + 1e-7)) / 100;
}

/** Totalurile facturii. TVA-ul se rotunjește pe fiecare linie, ca în SmartBill. */
export function invoiceTotals(
  lines: Pick<InvoiceLineDto, 'quantity' | 'unitPrice'>[],
  settings: Pick<BillingSettingsDto, 'tax' | 'pricesIncludeTax'>,
): InvoiceTotals {
  const rate = (settings.tax?.percentage ?? 0) / 100;
  let net = 0;
  let tax = 0;
  for (const line of lines) {
    const value = roundMoney(line.quantity * line.unitPrice);
    const lineNet = settings.pricesIncludeTax ? roundMoney(value / (1 + rate)) : value;
    net += lineNet;
    tax += settings.pricesIncludeTax ? value - lineNet : roundMoney(value * rate);
  }
  return { net: roundMoney(net), tax: roundMoney(tax), total: roundMoney(net + tax) };
}

// --- Ce este de facturat într-o lună -----------------------------------------------------------

export interface BillableFee {
  amount: number;
  frequencyUnit: FeeFrequencyUnit;
  frequencyInterval: number;
}

export interface BillableContract {
  status: ContractStatus;
  startDate: string;
  endDate: string | null;
}

/** Contractul a fost în vigoare măcar o zi în luna care începe la `month`. */
export function isContractBillable(contract: BillableContract, month: string): boolean {
  if (contract.status === 'DRAFT') return false;
  // Un contract încheiat fără dată de sfârșit nu a intrat niciodată în vigoare.
  if (contract.status === 'ENDED' && !contract.endDate) return false;
  return (
    contract.startDate <= endOfMonth(month) && (!contract.endDate || contract.endDate >= month)
  );
}

function monthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

/**
 * De câte ori se facturează un tarif într-o lună. Ritmul pornește de la începutul contractului:
 * „la 3 luni” pentru un contract din februarie înseamnă feb., mai, aug., nov.
 */
export function feeQuantity(
  fee: Pick<BillableFee, 'frequencyUnit' | 'frequencyInterval'>,
  contract: BillableContract,
  month: string,
  completedVisits: number,
): number {
  if (!isContractBillable(contract, month)) return 0;
  const interval = Math.max(1, fee.frequencyInterval);
  const elapsed = monthIndex(month) - monthIndex(contract.startDate);
  switch (fee.frequencyUnit) {
    case 'MONTH':
      return elapsed % interval === 0 ? 1 : 0;
    case 'YEAR':
      return elapsed % (12 * interval) === 0 ? 1 : 0;
    case 'ONCE':
      return elapsed === 0 ? 1 : 0;
    case 'VISIT':
      return completedVisits;
    case 'WEEK': {
      const last = endOfMonth(month);
      const end = contract.endDate && contract.endDate < last ? contract.endDate : last;
      const step = 7 * interval;
      const count = (until: string): number =>
        until < contract.startDate ? 0 : Math.floor(diffDays(contract.startDate, until) / step) + 1;
      return count(end) - count(addDays(startOfMonth(month), -1));
    }
  }
}

export interface DueInvoiceDto {
  client: { id: string; name: string; email: string | null };
  contractIds: string[];
  lines: InvoiceLineDto[];
  mentions: string | null;
  total: number;
}

export interface DueMonthDto {
  /** Prima zi a lunii, `YYYY-MM-DD`. */
  month: string;
  items: DueInvoiceDto[];
  /** Sărite cu „Nu facturez luna aceasta”; pot fi readuse. */
  skipped: DueInvoiceDto[];
  /** Câți clienți au rămas nefacturați în luna anterioară (0 dacă atunci nu se factura de aici). */
  previousMonthCount: number;
}

// --- Facturi -----------------------------------------------------------------------------------

export type InvoiceKind = 'INVOICE' | 'STORNO';
export type InvoiceState = 'PENDING' | 'ISSUED' | 'UNKNOWN' | 'VOID';

/** Ce vede omul: o singură stare, calculată din evidența facturii. */
export type InvoiceStatus =
  'PENDING' | 'UNKNOWN' | 'VOID' | 'STORNO' | 'REVERSED' | 'PAID' | 'OVERDUE' | 'UNPAID';

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  PENDING: 'Se emite…',
  UNKNOWN: 'De verificat',
  VOID: 'Anulată',
  STORNO: 'Factură storno',
  REVERSED: 'Stornată',
  PAID: 'Încasată',
  OVERDUE: 'Restantă',
  UNPAID: 'Neîncasată',
};

export interface InvoiceDto {
  id: string;
  client: { id: string; name: string; email: string | null };
  kind: InvoiceKind;
  status: InvoiceStatus;
  series: string;
  number: string | null;
  issueDate: string;
  dueDate: string;
  period: string | null;
  lines: InvoiceLineDto[];
  mentions: string | null;
  total: number;
  paidAmount: number;
  paymentsCheckedAt: string | null;
  documentUrl: string | null;
  emailedTo: string | null;
  emailedAt: string | null;
  /** Pentru o factură storno: „serie număr” al facturii stornate. Pentru una stornată: invers. */
  relatedLabel: string | null;
  createdBy: string | null;
  createdAt: string;
}

export const INVOICE_FILTERS = ['all', 'unpaid', 'overdue', 'check'] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];

export interface InvoiceListDto {
  items: InvoiceDto[];
  total: number;
  /** Sumele de mai jos privesc toți clienții vizibili (sau clientul ales), nu doar pagina. */
  unpaidAmount: number;
  overdueAmount: number;
  overdueCount: number;
  checkCount: number;
}

/** Factura emisă. `warning` spune ce nu a mers după emitere (ex. emailul). */
export interface IssueInvoiceResultDto {
  invoice: InvoiceDto;
  warning: string | null;
}

export const PAYMENT_METHODS = ['TRANSFER', 'RECEIPT', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  TRANSFER: 'Transfer bancar',
  RECEIPT: 'Numerar, cu chitanță',
  CARD: 'Card',
};
