<script setup lang="ts">
import type { ClientDto, DueInvoiceDto, DueMonthDto, InvoiceDto } from '@alconst/shared'
import { addDays, invoiceTotals, MAX_INVOICE_LINES, startOfMonth } from '@alconst/shared'

/**
 * Factura, înainte de emitere. Pornește de la ce este de facturat din contract; când nu este nimic,
 * de la o linie goală.
 */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  /** Propunerea aleasă din „De facturat”, împreună cu luna ei. */
  due?: DueInvoiceDto | null
  month?: string
  /** Clientul din pagina căruia se emite. */
  clientId?: string
  clientName?: string
}>()
const emit = defineEmits<{ issued: [invoice: InvoiceDto] }>()

const api = useApi()
const toast = useToast()
const { settings, isDemo } = useBillingStatus()
const { issue } = useIssueInvoice()

interface LineState { key: number, name: string, quantity?: number, unitPrice?: number }

const state = reactive({
  clientId: undefined as string | undefined,
  clientEmail: null as string | null,
  period: null as string | null,
  contractIds: [] as string[],
  issueDate: '',
  dueDate: '',
  mentions: '',
  lines: [] as LineState[],
  sendEmail: false
})
/** Același pentru toate încercările de a emite factura din această fereastră. */
let requestId = ''
let nextKey = 0
const loading = ref(false)
const prefilling = ref(false)
const confirming = ref(false)
const showErrors = ref(false)
const errorMessage = ref<string | null>(null)

const fixedClient = computed(() => props.due?.client.name ?? props.clientName)

function addLine() {
  state.lines.push({ key: nextKey++, name: '', quantity: 1, unitPrice: undefined })
}

function applyDue(item: DueInvoiceDto, month: string) {
  state.period = month
  state.contractIds = item.contractIds
  state.mentions = item.mentions ?? ''
  state.lines = item.lines.map(line => ({ key: nextKey++, ...line }))
  state.clientEmail = item.client.email
}

/** Factură fără legătură cu luna din contract (ex. o lucrare în plus). */
function startBlank() {
  state.period = null
  state.contractIds = []
  state.mentions = ''
  state.lines = []
  addLine()
}

let prefillRun = 0
/** La alegerea clientului: ce are de facturat luna aceasta și adresa lui de email. */
async function prefill(clientId: string) {
  const run = ++prefillRun
  prefilling.value = true
  startBlank()
  const month = startOfMonth(todayLocal())
  const [due, client] = await Promise.allSettled([
    api<DueMonthDto>('/billing/due', { query: { month } }),
    api<ClientDto>(`/clients/${clientId}`)
  ])
  if (run !== prefillRun) return
  state.clientEmail = client.status === 'fulfilled' ? client.value.email : null
  const item = due.status === 'fulfilled' ? due.value.items.find(entry => entry.client.id === clientId) : undefined
  if (item) applyDue(item, month)
  state.sendEmail = Boolean(settings.value?.emailByDefault && state.clientEmail)
  prefilling.value = false
}

watch(open, (isOpen) => {
  if (!isOpen) return
  requestId = crypto.randomUUID()
  prefillRun++
  prefilling.value = false
  showErrors.value = false
  errorMessage.value = null
  state.issueDate = todayLocal()
  state.dueDate = addDays(state.issueDate, settings.value?.dueDays ?? 0)
  state.clientId = props.due?.client.id ?? props.clientId
  state.clientEmail = null
  startBlank()
  if (props.due && props.month) {
    applyDue(props.due, props.month)
    state.sendEmail = Boolean(settings.value?.emailByDefault && state.clientEmail)
  } else if (props.clientId) {
    prefill(props.clientId)
  }
})

function onClientPicked(id: string | undefined) {
  state.clientId = id
  if (id) prefill(id)
}

const validLines = computed(() => state.lines.map(line => ({
  name: line.name.trim(),
  quantity: Number(line.quantity) || 0,
  unitPrice: Number(line.unitPrice) || 0
})))
const totals = computed(() => settings.value ? invoiceTotals(validLines.value, settings.value) : null)
const priceLabel = computed(() => {
  if (!settings.value?.tax) return 'Preț (lei)'
  return settings.value.pricesIncludeTax ? 'Preț cu TVA (lei)' : 'Preț fără TVA (lei)'
})

const decimals = (value: number, max: number) => Number(value.toFixed(max)) === value
const errors = computed(() => ({
  client: state.clientId ? undefined : 'Alege clientul.',
  issueDate: !state.issueDate ? 'Alege data.' : state.issueDate > todayLocal() ? 'Nu poate fi în viitor.' : undefined,
  dueDate: !state.dueDate || state.dueDate < state.issueDate ? 'Nu poate fi înaintea facturii.' : undefined,
  lines: validLines.value.map(line => ({
    name: line.name ? undefined : 'Scrie ce facturezi.',
    quantity: line.quantity > 0 && decimals(line.quantity, 3) ? undefined : 'Nu e validă.',
    unitPrice: line.unitPrice > 0 && decimals(line.unitPrice, 2) ? undefined : 'Scrie prețul.'
  }))
}))
const hasErrors = computed(() =>
  Boolean(errors.value.client || errors.value.issueDate || errors.value.dueDate)
  || state.lines.length === 0
  || errors.value.lines.some(line => line.name || line.quantity || line.unitPrice)
)

function askConfirm() {
  errorMessage.value = null
  showErrors.value = true
  if (hasErrors.value) {
    scrollToFirstError()
    return
  }
  confirming.value = true
}

async function confirm() {
  if (!state.clientId || !totals.value) return
  loading.value = true
  try {
    const { invoice, warning } = await issue({
      id: requestId,
      clientId: state.clientId,
      period: state.period,
      contractIds: state.contractIds,
      issueDate: state.issueDate,
      dueDate: state.dueDate,
      mentions: state.mentions,
      lines: validLines.value,
      expectedTotal: totals.value.total,
      sendEmail: state.sendEmail
    })
    toast.add(warning
      ? { title: `Factura ${invoiceLabel(invoice)} este emisă`, description: warning, color: 'warning', icon: 'i-lucide-triangle-alert' }
      : { title: `Factura ${invoiceLabel(invoice)} este emisă`, description: isDemo.value ? 'Factură de probă, netrimisă clientului' : invoice.emailedTo ? `Trimisă la ${invoice.emailedTo}` : invoice.client.name, color: 'success', icon: 'i-lucide-check' })
    open.value = false
    emit('issued', invoice)
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
    scrollToFirstError()
  } finally {
    confirming.value = false
    loading.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Factură nouă"
    :description="fixedClient ?? 'Alegi clientul, iar aplicația completează ce este în contract.'"
    :dismissible="!loading"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <form class="space-y-5" novalidate @submit.prevent="askConfirm">
        <FormError :message="errorMessage" />

        <UFormField
          v-if="!fixedClient"
          label="Client"
          required
          :error="showErrors && errors.client"
        >
          <ClientsClientSelect :model-value="state.clientId" @update:model-value="onClientPicked" />
        </UFormField>

        <div v-if="state.period" class="flex items-center justify-between gap-3 rounded-xl bg-elevated px-4 py-3">
          <p class="text-default">
            Completată din contract, pentru <strong class="font-semibold text-highlighted">{{ formatMonth(state.period) }}</strong>
          </p>
          <UButton
            v-if="!due"
            color="neutral"
            variant="link"
            label="Altceva"
            aria-label="Facturez altceva decât ce este în contract"
            @click="startBlank"
          />
        </div>

        <USkeleton v-if="prefilling" class="h-32 w-full" />
        <ul v-else class="space-y-3">
          <li v-for="(line, index) in state.lines" :key="line.key" class="rounded-xl border border-default p-3">
            <UFormField :label="state.lines.length > 1 ? `Ce facturezi (${index + 1})` : 'Ce facturezi'" required :error="showErrors && errors.lines[index]?.name">
              <UInput
                v-model="line.name"
                maxlength="300"
                placeholder="ex. Servicii SSM"
                class="w-full"
              />
            </UFormField>
            <div class="mt-3 flex items-start gap-3">
              <UFormField
                label="Cantitate"
                required
                class="w-24 shrink-0"
                :error="showErrors && errors.lines[index]?.quantity"
              >
                <UInput
                  v-model.number="line.quantity"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="any"
                  class="w-full"
                />
              </UFormField>
              <UFormField
                :label="priceLabel"
                required
                class="min-w-0 flex-1"
                :error="showErrors && errors.lines[index]?.unitPrice"
              >
                <UInput
                  v-model.number="line.unitPrice"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.01"
                  class="w-full"
                />
              </UFormField>
              <UButton
                v-if="state.lines.length > 1"
                color="error"
                variant="ghost"
                icon="i-lucide-trash-2"
                class="mt-6"
                :aria-label="`Scoate linia ${index + 1}`"
                @click="state.lines.splice(index, 1)"
              />
            </div>
          </li>
        </ul>
        <UButton
          v-if="!prefilling && state.lines.length < MAX_INVOICE_LINES"
          color="neutral"
          variant="outline"
          icon="i-lucide-plus"
          label="Adaugă o linie"
          @click="addLine"
        />

        <div class="grid grid-cols-2 gap-3">
          <UFormField label="Data facturii" required :error="showErrors && errors.issueDate">
            <UInput
              v-model="state.issueDate"
              type="date"
              :max="todayLocal()"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Scadența" required :error="showErrors && errors.dueDate">
            <UInput
              v-model="state.dueDate"
              type="date"
              :min="state.issueDate"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField label="Mențiuni pe factură">
          <UInput
            v-model="state.mentions"
            maxlength="1000"
            placeholder="ex. Contract nr. 12/2026"
            class="w-full"
          />
        </UFormField>

        <label v-if="state.clientEmail" class="flex items-center justify-between gap-4 rounded-xl bg-elevated px-4 py-3">
          <span class="min-w-0">
            <span class="block font-semibold text-highlighted">Trimite factura pe email</span>
            <span class="block truncate text-sm text-muted">{{ state.clientEmail }}</span>
          </span>
          <USwitch v-model="state.sendEmail" size="xl" />
        </label>
        <p v-else-if="state.clientId && !prefilling" class="text-sm text-muted">
          Clientul nu are email, deci factura nu pleacă singură. O poți descărca după emitere.
        </p>

        <dl v-if="totals" class="space-y-1 rounded-xl bg-elevated px-4 py-3 tabular-nums">
          <template v-if="settings?.tax">
            <div class="flex justify-between gap-4 text-muted">
              <dt>Fără TVA</dt>
              <dd>{{ formatInvoiceMoney(totals.net) }}</dd>
            </div>
            <div class="flex justify-between gap-4 text-muted">
              <dt>TVA {{ settings.tax.percentage }}%</dt>
              <dd>{{ formatInvoiceMoney(totals.tax) }}</dd>
            </div>
          </template>
          <div class="flex items-baseline justify-between gap-4 font-display text-xl font-bold text-highlighted">
            <dt>Total</dt>
            <dd>{{ formatInvoiceMoney(totals.total) }}</dd>
          </div>
        </dl>

        <FormActions submit-label="Emite factura" :loading="loading || prefilling" @cancel="open = false" />
      </form>

      <ConfirmDialog
        v-model:open="confirming"
        :title="`Emiți factura de ${formatInvoiceMoney(totals?.total ?? 0)}?`"
        :description="isDemo
          ? 'Mod de probă: factura nu ajunge în SmartBill și nu are valoare fiscală.'
          : `Factura se emite în SmartBill, pe seria ${settings?.invoiceSeries}. După emitere nu se mai poate modifica, doar storna.${state.sendEmail ? ` Pleacă și pe email, la ${state.clientEmail}.` : ''}`"
        confirm-label="Emite factura"
        :loading="loading"
        @confirm="confirm"
      />
    </template>
  </UModal>
</template>
