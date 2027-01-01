<script setup lang="ts">
import type { BillingOptionsDto, BillingStatusDto } from '@alconst/shared'

/** Setările de facturare (doar administratori). Seriile și cotele vin din contul SmartBill. */
const open = defineModel<boolean>('open', { default: false })

const api = useApi()
const toast = useToast()
const { data: status } = useBillingStatus()

const NONE = 'none'
const options = ref<BillingOptionsDto | null>(null)
const loadError = ref<string | null>(null)
const errorMessage = ref<string | null>(null)
const loading = ref(false)

const state = reactive({
  invoiceSeries: undefined as string | undefined,
  receiptSeries: NONE,
  tax: undefined as string | undefined,
  pricesIncludeTax: undefined as 'no' | 'yes' | undefined,
  dueDays: 15 as number | undefined,
  unitName: 'buc',
  emailByDefault: true
})

const taxKey = (tax: { name: string, percentage: number }) => `${tax.percentage}|${tax.name}`
const taxItems = computed(() => [
  ...(options.value?.taxes ?? []).map(tax => ({ label: `${tax.percentage}% (${tax.name})`, value: taxKey(tax) })),
  { label: 'Firma nu este plătitoare de TVA', value: NONE }
])
const receiptItems = computed(() => [
  { label: 'Nu emitem chitanțe de aici', value: NONE },
  ...(options.value?.receiptSeries ?? []).map(name => ({ label: name, value: name }))
])

async function load() {
  loadError.value = null
  options.value = null
  try {
    options.value = await api<BillingOptionsDto>('/billing/options')
    if (!status.value.settings) {
      // La prima configurare, ce are o singură variantă se alege singur.
      if (options.value.invoiceSeries.length === 1) state.invoiceSeries = options.value.invoiceSeries[0]
      if (options.value.receiptSeries.length === 1) state.receiptSeries = options.value.receiptSeries[0]!
    }
  } catch (error) {
    loadError.value = apiErrorMessage(error)
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  errorMessage.value = null
  const saved = status.value.settings
  Object.assign(state, {
    invoiceSeries: saved?.invoiceSeries,
    receiptSeries: saved?.receiptSeries ?? NONE,
    tax: saved ? (saved.tax ? taxKey(saved.tax) : NONE) : undefined,
    pricesIncludeTax: saved ? (saved.pricesIncludeTax ? 'yes' : 'no') : undefined,
    dueDays: saved?.dueDays ?? 15,
    unitName: saved?.unitName ?? 'buc',
    emailByDefault: saved?.emailByDefault ?? true
  })
  load()
})

async function save() {
  const needsPrices = state.tax !== NONE
  if (!state.invoiceSeries || !state.tax || (needsPrices && !state.pricesIncludeTax) || typeof state.dueDays !== 'number' || !state.unitName.trim()) {
    errorMessage.value = 'Mai sunt câmpuri de completat.'
    scrollToFirstError()
    return
  }
  const tax = options.value?.taxes.find(item => taxKey(item) === state.tax) ?? null
  loading.value = true
  errorMessage.value = null
  try {
    status.value = await api<BillingStatusDto>('/billing/settings', {
      method: 'PUT',
      body: {
        invoiceSeries: state.invoiceSeries,
        receiptSeries: state.receiptSeries === NONE ? null : state.receiptSeries,
        tax,
        pricesIncludeTax: tax !== null && state.pricesIncludeTax === 'yes',
        dueDays: state.dueDays,
        unitName: state.unitName,
        emailByDefault: state.emailByDefault
      }
    })
    toast.add({ title: 'Setările au fost salvate', color: 'success', icon: 'i-lucide-check' })
    open.value = false
    await refreshNuxtData('billing:due')
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
    scrollToFirstError()
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Setări de facturare"
    description="Se aplică facturilor emise de acum înainte."
    :dismissible="!loading"
  >
    <template #body>
      <UEmpty
        v-if="loadError"
        icon="i-lucide-cloud-off"
        title="Nu am putut citi contul SmartBill"
        :description="loadError"
        :actions="[{ label: 'Încearcă din nou', icon: 'i-lucide-refresh-cw', onClick: () => { load() } }]"
        variant="naked"
      />
      <div v-else-if="!options" class="space-y-4">
        <USkeleton v-for="index in 5" :key="index" class="h-12 w-full" />
      </div>
      <form
        v-else
        class="space-y-5"
        novalidate
        @submit.prevent="save"
      >
        <FormError :message="errorMessage" />
        <UFormField label="Seria facturilor" required>
          <USelect
            v-model="state.invoiceSeries"
            :items="options.invoiceSeries"
            placeholder="Alege seria din SmartBill"
            class="w-full"
          />
        </UFormField>
        <UFormField label="TVA" required>
          <USelect
            v-model="state.tax"
            :items="taxItems"
            placeholder="Alege cota"
            class="w-full"
          />
        </UFormField>
        <URadioGroup
          v-if="state.tax !== NONE"
          v-model="state.pricesIncludeTax"
          legend="Tarifele scrise în contracte sunt"
          required
          :items="[
            { label: 'fără TVA (se adaugă pe factură)', value: 'no' },
            { label: 'cu TVA inclus', value: 'yes' }
          ]"
        />
        <UFormField label="Seria chitanțelor">
          <USelect v-model="state.receiptSeries" :items="receiptItems" class="w-full" />
        </UFormField>
        <div class="grid grid-cols-2 gap-3">
          <UFormField label="Scadența (zile)" required>
            <UInput
              v-model.number="state.dueDays"
              type="number"
              inputmode="numeric"
              min="0"
              max="365"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Unitate de măsură" required>
            <UInput v-model="state.unitName" maxlength="20" class="w-full" />
          </UFormField>
        </div>
        <label class="flex items-center justify-between gap-4 rounded-xl bg-elevated px-4 py-3">
          <span>
            <span class="block font-semibold text-highlighted">Trimite facturile pe email</span>
            <span class="block text-sm text-muted">La clienții care au adresă; se poate opri la fiecare factură</span>
          </span>
          <USwitch v-model="state.emailByDefault" size="xl" />
        </label>
        <FormActions submit-label="Salvează" :loading="loading" @cancel="open = false" />
      </form>
    </template>
  </UModal>
</template>
