import type { InvoiceDto, InvoiceStatus } from '@alconst/shared'

const monthFormat = new Intl.DateTimeFormat('ro-RO', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const invoiceMoneyFormat = new Intl.NumberFormat('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Ex.: „ianuarie 2027”. */
export function formatMonth(month: string): string {
  return monthFormat.format(new Date(`${month}T00:00:00Z`))
}

/** Pe facturi, sumele au mereu două zecimale. Ex.: „1.250,50 lei”. */
export function formatInvoiceMoney(amount: number): string {
  return `${invoiceMoneyFormat.format(amount)} lei`
}

/** Ex.: „ALC 0101”; fără număr cât timp factura nu este confirmată. */
export function invoiceLabel(invoice: Pick<InvoiceDto, 'series' | 'number'>): string {
  return invoice.number ? `${invoice.series} ${invoice.number}` : 'Fără număr'
}

/** Culorile semnalizării: roșu restant, galben atenție, bleumarin de făcut, verde făcut. */
export const INVOICE_STATUS_COLORS: Record<InvoiceStatus, 'error' | 'warning' | 'primary' | 'success' | 'neutral'> = {
  OVERDUE: 'error',
  UNKNOWN: 'warning',
  PENDING: 'primary',
  UNPAID: 'primary',
  PAID: 'success',
  STORNO: 'neutral',
  REVERSED: 'neutral',
  VOID: 'neutral'
}

/** Adresa PDF-ului. Trece prin API, deci cere autentificare. */
export function invoicePdfUrl(invoiceId: string): string {
  return `${useRuntimeConfig().public.apiBase}/invoices/${invoiceId}/pdf`
}
