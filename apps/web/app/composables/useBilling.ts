import type { BillingStatusDto, DueInvoiceDto, InvoiceLineDto, IssueInvoiceResultDto } from '@alconst/shared'
import { addDays } from '@alconst/shared'

/** Dacă facturarea este pornită (și în ce mod) și setările ei. O singură cerere pentru toată aplicația. */
export function useBillingStatus() {
  const api = useApi()
  const { user } = useAuth()
  const result = useLazyAsyncData<BillingStatusDto>(
    'billing:status',
    () => (user.value && !user.value.mustChangePassword
      ? api<BillingStatusDto>('/billing/status')
      : Promise.resolve({ mode: 'off' as const, settings: null })),
    { default: () => ({ mode: 'off' as const, settings: null }), watch: [() => user.value?.id, () => user.value?.mustChangePassword], dedupe: 'defer' }
  )
  const enabled = computed(() => result.data.value.mode !== 'off')
  const isDemo = computed(() => result.data.value.mode === 'demo')
  const settings = computed(() => result.data.value.settings)
  return { ...result, enabled, isDemo, settings }
}

export interface IssueInput {
  id: string
  clientId: string
  period: string | null
  contractIds: string[]
  issueDate: string
  dueDate: string
  mentions: string
  lines: InvoiceLineDto[]
  expectedTotal: number
  sendEmail: boolean
}

export function useIssueInvoice() {
  const api = useApi()
  const { settings } = useBillingStatus()

  const issue = (body: IssueInput) => api<IssueInvoiceResultDto>('/invoices', { method: 'POST', body })

  /** Cererea pentru o propunere din „De facturat”, fără nicio modificare. */
  function fromDue(id: string, month: string, item: DueInvoiceDto): IssueInput {
    const today = todayLocal()
    return {
      id,
      clientId: item.client.id,
      period: month,
      contractIds: item.contractIds,
      issueDate: today,
      dueDate: addDays(today, settings.value?.dueDays ?? 0),
      mentions: item.mentions ?? '',
      lines: item.lines,
      expectedTotal: item.total,
      sendEmail: Boolean(settings.value?.emailByDefault && item.client.email)
    }
  }

  return { issue, fromDue }
}
