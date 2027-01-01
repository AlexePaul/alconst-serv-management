<script setup lang="ts">
import type { InvoiceDto, PaymentMethod } from '@alconst/shared'
import { roundMoney } from '@alconst/shared'

/** „S-a încasat”: suma rămasă este deja completată; de obicei se schimbă doar felul plății. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ invoice: InvoiceDto | null }>()
const emit = defineEmits<{ saved: [invoice: InvoiceDto] }>()

const api = useApi()
const toast = useToast()
const { settings } = useBillingStatus()

const amount = ref<number | undefined>()
const method = ref<PaymentMethod>('TRANSFER')
const date = ref('')
const loading = ref(false)
const errorMessage = ref<string | null>(null)

const methodItems = computed(() =>
  PAYMENT_METHODS
    // Fără o serie de chitanțe aleasă în setări, chitanța nu se poate emite.
    .filter(value => value !== 'RECEIPT' || settings.value?.receiptSeries)
    .map(value => ({ label: PAYMENT_METHOD_LABELS[value], value }))
)

watch(open, (isOpen) => {
  if (!isOpen || !props.invoice) return
  amount.value = roundMoney(props.invoice.total - props.invoice.paidAmount)
  method.value = 'TRANSFER'
  date.value = todayLocal()
  errorMessage.value = null
})

async function save() {
  if (!props.invoice) return
  if (!amount.value || amount.value <= 0) {
    errorMessage.value = 'Scrie suma încasată.'
    return
  }
  loading.value = true
  errorMessage.value = null
  try {
    const saved = await api<InvoiceDto>(`/invoices/${props.invoice.id}/payments`, {
      method: 'POST',
      body: { amount: amount.value, method: method.value, date: date.value, expectedPaid: props.invoice.paidAmount }
    })
    toast.add({ title: 'Încasarea a fost înregistrată', description: saved.client.name, color: 'success', icon: 'i-lucide-check' })
    emit('saved', saved)
    open.value = false
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
    // Poate încasarea a ajuns totuși sau a notat-o altcineva: se arată situația la zi.
    try {
      const fresh = await api<InvoiceDto>(`/invoices/${props.invoice.id}`)
      emit('saved', fresh)
      if (fresh.status !== 'UNPAID' && fresh.status !== 'OVERDUE') open.value = false
      else amount.value = roundMoney(fresh.total - fresh.paidAmount)
    } catch {
      // Rămâne mesajul de mai sus.
    }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="S-a încasat"
    :description="invoice ? `Factura ${invoiceLabel(invoice)}, ${invoice.client.name}` : undefined"
    :dismissible="!loading"
  >
    <template #body>
      <form class="space-y-5" novalidate @submit.prevent="save">
        <FormError :message="errorMessage" />
        <URadioGroup
          v-model="method"
          :items="methodItems"
          legend="Cum s-a plătit?"
          size="xl"
        />
        <div class="grid grid-cols-2 gap-3">
          <UFormField label="Suma (lei)" required>
            <UInput
              v-model.number="amount"
              type="number"
              inputmode="decimal"
              min="0"
              step="0.01"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Data" required>
            <UInput
              v-model="date"
              type="date"
              :max="todayLocal()"
              class="w-full"
            />
          </UFormField>
        </div>
        <p v-if="method === 'RECEIPT'" class="text-sm text-muted">
          SmartBill emite chitanța pe seria {{ settings?.receiptSeries }}.
        </p>
        <FormActions submit-label="Înregistrează încasarea" :loading="loading" @cancel="open = false" />
      </form>
    </template>
  </UModal>
</template>
