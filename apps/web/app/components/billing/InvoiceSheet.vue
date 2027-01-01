<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { InvoiceDto } from '@alconst/shared'

/** Fișa unei facturi: cât, până când, dacă s-a încasat, și ce se poate face cu ea. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ invoice: InvoiceDto | null }>()
const emit = defineEmits<{ changed: [invoice: InvoiceDto | null] }>()

const api = useApi()
const toast = useToast()
const compact = useCompact()
const { isAdmin } = useAuth()

const busy = ref<'reverse' | 'void' | 'email' | 'resolve' | null>(null)
const paymentOpen = ref(false)
const reverseOpen = ref(false)
const voidOpen = ref(false)
const missingOpen = ref(false)
const emailing = ref(false)
const email = ref('')
const foundNumber = ref('')
const resolveError = ref<string | null>(null)

watch(open, () => {
  emailing.value = false
  foundNumber.value = ''
  resolveError.value = null
})

const isUnpaid = computed(() => props.invoice?.status === 'UNPAID' || props.invoice?.status === 'OVERDUE')
const isIssued = computed(() => Boolean(props.invoice?.number))
const left = computed(() => props.invoice ? props.invoice.total - props.invoice.paidAmount : 0)

async function run(kind: NonNullable<typeof busy.value>, action: () => Promise<InvoiceDto | null>, title: string): Promise<boolean> {
  busy.value = kind
  try {
    const result = await action()
    toast.add({ title, color: 'success', icon: 'i-lucide-check' })
    emit('changed', result)
    return true
  } catch (error) {
    if (kind === 'resolve') resolveError.value = apiErrorMessage(error)
    else toast.add({ title: 'Nu a mers', description: apiErrorMessage(error), color: 'error', icon: 'i-lucide-circle-alert' })
    return false
  } finally {
    busy.value = null
  }
}

async function reverse() {
  const id = props.invoice?.id
  if (!id) return
  await run('reverse', async () => {
    await api(`/invoices/${id}/reverse`, { method: 'POST' })
    return api<InvoiceDto>(`/invoices/${id}`)
  }, 'Factura a fost stornată')
  reverseOpen.value = false
}

async function markVoid() {
  const id = props.invoice?.id
  if (!id) return
  await run('void', () => api<InvoiceDto>(`/invoices/${id}/void`, { method: 'POST' }), 'Factura este marcată ca anulată')
  voidOpen.value = false
}

function startEmail() {
  email.value = props.invoice?.emailedTo ?? props.invoice?.client.email ?? ''
  emailing.value = true
}

async function sendEmail() {
  const id = props.invoice?.id
  if (!id || !email.value.trim()) return
  const sent = await run('email', () => api<InvoiceDto>(`/invoices/${id}/email`, { method: 'POST', body: { to: email.value } }), 'Factura a fost trimisă')
  if (sent) emailing.value = false
}

async function resolveMissing() {
  await resolve(false)
  missingOpen.value = false
}

async function resolve(exists: boolean) {
  const id = props.invoice?.id
  if (!id) return
  resolveError.value = null
  if (exists && !foundNumber.value.trim()) {
    resolveError.value = 'Scrie numărul facturii din SmartBill.'
    return
  }
  await run('resolve', async () => {
    const result = await api<{ invoice: InvoiceDto | null }>(`/invoices/${id}/resolve`, {
      method: 'POST',
      body: { exists, number: exists ? foundNumber.value : null }
    })
    return result.invoice
  }, exists ? 'Factura este în evidență' : 'Încercarea a fost ștearsă')
}

const more = computed<DropdownMenuItem[][]>(() => {
  const invoice = props.invoice
  if (!invoice || !isIssued.value) return []
  const canReverse = invoice.kind === 'INVOICE' && !['REVERSED', 'VOID'].includes(invoice.status)
  const canVoid = isAdmin.value && !['REVERSED', 'VOID'].includes(invoice.status)
  return [
    ...(invoice.documentUrl ? [[{ label: 'Deschide în SmartBill', icon: 'i-lucide-external-link', to: invoice.documentUrl, target: '_blank' }]] : []),
    [
      ...(canReverse ? [{ label: 'Stornează factura', icon: 'i-lucide-undo-2', color: 'error' as const, onSelect: () => { reverseOpen.value = true } }] : []),
      ...(canVoid ? [{ label: 'E anulată deja în SmartBill', icon: 'i-lucide-ban', onSelect: () => { voidOpen.value = true } }] : [])
    ]
  ].filter(group => group.length > 0)
})
</script>

<template>
  <UDrawer
    v-model:open="open"
    :direction="compact ? 'bottom' : 'right'"
    :handle="compact"
    :title="invoice ? `${invoice.kind === 'STORNO' ? 'Storno' : 'Factura'} ${invoice.number ? invoiceLabel(invoice) : ''}` : ''"
    :description="invoice?.client.name"
    :ui="{
      content: compact ? '' : 'w-[26rem]',
      container: compact ? '' : 'pt-6',
      title: 'font-display text-2xl font-bold leading-tight',
      description: 'text-base text-default'
    }"
  >
    <template v-if="invoice" #body>
      <div class="flex items-center justify-between gap-3">
        <p class="font-display text-3xl font-extrabold tabular-nums text-highlighted">
          {{ formatInvoiceMoney(invoice.total) }}
        </p>
        <UBadge
          :label="INVOICE_STATUS_LABELS[invoice.status]"
          :color="INVOICE_STATUS_COLORS[invoice.status]"
          variant="subtle"
          size="lg"
        />
      </div>
      <p v-if="isUnpaid && invoice.paidAmount > 0" class="mt-1 text-default">
        Încasați {{ formatInvoiceMoney(invoice.paidAmount) }}, mai sunt {{ formatInvoiceMoney(left) }}
      </p>

      <div v-if="invoice.status === 'UNKNOWN'" class="mt-4 rounded-xl bg-elevated p-4">
        <p class="font-semibold text-highlighted">
          SmartBill nu a răspuns clar
        </p>
        <p class="mt-1 text-default">
          Intră în SmartBill și caută {{ invoice.kind === 'STORNO' ? 'un storno' : 'o factură' }} pentru {{ invoice.client.name }}, de {{ formatInvoiceMoney(invoice.total) }}, pe seria {{ invoice.series }}.
        </p>
        <UFormField label="Dacă există, ce număr are?" class="mt-4" :error="resolveError ?? undefined">
          <div class="flex gap-2">
            <UInput
              v-model="foundNumber"
              inputmode="numeric"
              placeholder="ex. 0123"
              class="min-w-0 flex-1"
            />
            <UButton label="Există" :loading="busy === 'resolve'" @click="resolve(true)" />
          </div>
        </UFormField>
        <UButton
          label="Nu există în SmartBill"
          color="neutral"
          variant="outline"
          block
          class="mt-3"
          :disabled="busy === 'resolve'"
          @click="missingOpen = true"
        />
      </div>

      <dl class="mt-4 space-y-3">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <dt class="text-sm text-muted">
              Emisă
            </dt>
            <dd class="text-highlighted">
              {{ formatDate(invoice.issueDate) }}
            </dd>
          </div>
          <div v-if="invoice.kind === 'INVOICE'">
            <dt class="text-sm text-muted">
              Scadentă
            </dt>
            <dd :class="invoice.status === 'OVERDUE' ? 'font-semibold text-error' : 'text-highlighted'">
              {{ formatDate(invoice.dueDate) }}
            </dd>
          </div>
        </div>
        <div v-if="invoice.relatedLabel">
          <dt class="text-sm text-muted">
            {{ invoice.kind === 'STORNO' ? 'Stornează factura' : 'Stornată prin' }}
          </dt>
          <dd class="text-highlighted">
            {{ invoice.relatedLabel }}
          </dd>
        </div>
        <div>
          <dt class="text-sm text-muted">
            Pe factură
          </dt>
          <dd>
            <ul class="space-y-1">
              <li v-for="(line, index) in invoice.lines" :key="index" class="flex justify-between gap-4 text-highlighted">
                <span>{{ line.name }}</span>
                <span class="shrink-0 tabular-nums text-muted">{{ line.quantity }} × {{ formatInvoiceMoney(line.unitPrice) }}</span>
              </li>
            </ul>
          </dd>
        </div>
        <div v-if="invoice.mentions">
          <dt class="text-sm text-muted">
            Mențiuni
          </dt>
          <dd class="text-highlighted">
            {{ invoice.mentions }}
          </dd>
        </div>
        <div v-if="invoice.emailedAt">
          <dt class="text-sm text-muted">
            Trimisă pe email
          </dt>
          <dd class="break-words text-highlighted">
            {{ invoice.emailedTo }}, {{ formatDateTime(invoice.emailedAt) }}
          </dd>
        </div>
        <div v-if="invoice.createdBy">
          <dt class="text-sm text-muted">
            Emisă de
          </dt>
          <dd class="text-highlighted">
            {{ invoice.createdBy }}
          </dd>
        </div>
      </dl>
      <p v-if="isUnpaid && invoice.paymentsCheckedAt" class="mt-4 text-sm text-muted">
        Încasări verificate în SmartBill {{ formatRelative(invoice.paymentsCheckedAt) }}
      </p>

      <form v-if="emailing" class="mt-4 rounded-xl bg-elevated p-4" @submit.prevent="sendEmail">
        <UFormField label="Trimite factura la">
          <UInput
            v-model="email"
            type="email"
            inputmode="email"
            class="w-full"
          />
        </UFormField>
        <div class="mt-3 flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Renunță"
            @click="emailing = false"
          />
          <UButton
            type="submit"
            label="Trimite"
            :loading="busy === 'email'"
            :disabled="!email.trim()"
          />
        </div>
      </form>
    </template>

    <template v-if="invoice && isIssued" #footer>
      <UButton
        v-if="isUnpaid"
        icon="i-lucide-banknote"
        label="S-a încasat"
        color="success"
        size="xl"
        block
        class="py-3.5 text-lg"
        @click="paymentOpen = true"
      />
      <div class="flex gap-2">
        <UButton
          :to="invoicePdfUrl(invoice.id)"
          external
          :download="`Factura ${invoiceLabel(invoice)}.pdf`"
          icon="i-lucide-download"
          label="PDF"
          color="neutral"
          variant="ghost"
          size="lg"
          class="flex-1 justify-center"
        />
        <UButton
          v-if="invoice.status !== 'VOID'"
          icon="i-lucide-mail"
          label="Trimite"
          color="neutral"
          variant="ghost"
          size="lg"
          class="flex-1 justify-center"
          @click="startEmail"
        />
        <UDropdownMenu v-if="more.length > 0" :items="more" :content="{ align: 'end' }">
          <UButton
            icon="i-lucide-ellipsis"
            label="Altele"
            color="neutral"
            variant="ghost"
            size="lg"
            class="flex-1 justify-center"
          />
        </UDropdownMenu>
      </div>
    </template>
  </UDrawer>

  <BillingPaymentModal v-model:open="paymentOpen" :invoice="invoice" @saved="emit('changed', $event)" />
  <ConfirmDialog
    v-model:open="reverseOpen"
    title="Stornezi factura?"
    :description="`Se emite o factură de stornare pentru ${invoice ? invoiceLabel(invoice) : ''}, cu data de azi. Nu se poate anula. Dacă factura era pe o lună din contract, clientul reapare la „De facturat”.`"
    confirm-label="Stornează"
    color="error"
    :loading="busy === 'reverse'"
    @confirm="reverse"
  />
  <ConfirmDialog
    v-model:open="missingOpen"
    title="Ai căutat în SmartBill și nu există?"
    :description="`Încercarea se șterge de aici, iar ${invoice?.client.name ?? 'clientul'} poate fi facturat din nou. Dacă factura există totuși în SmartBill, clientul ajunge cu două facturi.`"
    confirm-label="Nu există, șterge încercarea"
    color="warning"
    :loading="busy === 'resolve'"
    @confirm="resolveMissing"
  />
  <ConfirmDialog
    v-model:open="voidOpen"
    title="Factura este anulată în SmartBill?"
    description="Folosește asta doar dacă ai anulat-o sau ai șters-o deja acolo. Aplicația nu schimbă nimic în SmartBill; doar nu o mai socotește la încasări."
    confirm-label="Da, e anulată"
    color="warning"
    :loading="busy === 'void'"
    @confirm="markVoid"
  />
</template>
