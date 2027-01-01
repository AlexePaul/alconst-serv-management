<script setup lang="ts">
import type { DueInvoiceDto, DueMonthDto } from '@alconst/shared'
import { addMonths, startOfMonth } from '@alconst/shared'

/** „De facturat”: câte o factură gata completată pentru fiecare client, după contract. */
const emit = defineEmits<{ issued: [] }>()

const api = useApi()
const toast = useToast()
const { isDemo, settings } = useBillingStatus()
const { issue, fromDue } = useIssueInvoice()

const currentMonth = startOfMonth(todayLocal())
const month = ref(currentMonth)

const { data, status, error, refresh } = useLazyAsyncData(
  'billing:due',
  () => api<DueMonthDto>('/billing/due', { query: { month: month.value } }),
  { watch: [month] }
)
const items = computed(() => data.value?.items ?? [])
const loadingMonth = computed(() => status.value === 'pending' && data.value?.month !== month.value)

// --- Selecția ---------------------------------------------------------------------------------

const selected = ref(new Set<string>())
watch(month, () => selected.value.clear())
const selectedItems = computed(() => items.value.filter(item => selected.value.has(item.client.id)))
const selectedTotal = computed(() => selectedItems.value.reduce((sum, item) => sum + item.total, 0))
const allSelected = computed(() => items.value.length > 0 && selectedItems.value.length === items.value.length)

function toggle(id: string, value: unknown) {
  if (value) selected.value.add(id)
  else selected.value.delete(id)
}

function toggleAll(value: unknown) {
  selected.value = new Set(value ? items.value.map(item => item.client.id) : [])
}

// --- Emiterea mai multor facturi deodată ------------------------------------------------------

const bulkOpen = ref(false)
const progress = ref<{ done: number, total: number } | null>(null)
const failures = ref<{ name: string, message: string }[]>([])
/** Aceeași propunere păstrează același identificator, ca o reîncercare să nu emită de două ori. */
const requestIds = new Map<string, string>()

const emailCount = computed(() => settings.value?.emailByDefault ? selectedItems.value.filter(item => item.client.email).length : 0)

async function issueSelected() {
  const batch = [...selectedItems.value]
  const batchMonth = month.value
  failures.value = []
  progress.value = { done: 0, total: batch.length }
  let issued = 0
  // Pe rând: SmartBill numerotează facturile în ordine și limitează numărul de cereri.
  for (const item of batch) {
    const key = `${batchMonth}:${item.contractIds.join()}`
    const id = requestIds.get(key) ?? crypto.randomUUID()
    requestIds.set(key, id)
    try {
      const { warning } = await issue(fromDue(id, batchMonth, item))
      requestIds.delete(key)
      selected.value.delete(item.client.id)
      issued++
      if (warning) failures.value.push({ name: item.client.name, message: warning })
    } catch (cause) {
      failures.value.push({ name: item.client.name, message: apiErrorMessage(cause) })
    }
    progress.value = { done: progress.value.done + 1, total: batch.length }
  }
  progress.value = null
  bulkOpen.value = false
  if (issued > 0) {
    toast.add({
      title: issued === 1 ? 'Factura a fost emisă' : `Au fost emise ${countLabel(issued, 'factură', 'facturi')}`,
      color: 'success',
      icon: 'i-lucide-check'
    })
    emit('issued')
  }
  await refresh()
}

// --- O singură factură ------------------------------------------------------------------------

const formOpen = ref(false)
const formItem = ref<DueInvoiceDto | null>(null)

function openForm(item: DueInvoiceDto) {
  formItem.value = item
  formOpen.value = true
}

async function onIssued() {
  emit('issued')
  await refresh()
}

// --- „Nu facturez luna aceasta” ---------------------------------------------------------------

const showSkipped = ref(false)

async function setSkipped(item: DueInvoiceDto, skipped: boolean) {
  const body = { month: month.value, contractIds: item.contractIds, skipped }
  try {
    await api('/billing/skip', { method: 'POST', body })
    selected.value.delete(item.client.id)
    await refresh()
    if (skipped) {
      toast.add({
        title: `${item.client.name} nu se facturează în ${formatMonth(body.month)}`,
        icon: 'i-lucide-check',
        actions: [{ label: 'Anulează', onClick: () => { setSkipped(item, false) } }]
      })
    }
  } catch (cause) {
    toast.add({ title: 'Nu s-a putut salva', description: apiErrorMessage(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

defineExpose({ refresh })
</script>

<template>
  <div>
    <div class="mb-4 flex items-center justify-between gap-2 rounded-xl bg-default p-1.5">
      <UButton
        color="neutral"
        variant="ghost"
        size="lg"
        icon="i-lucide-chevron-left"
        aria-label="Luna anterioară"
        :disabled="progress !== null"
        @click="month = addMonths(month, -1)"
      />
      <h2 class="font-display text-xl font-bold text-highlighted first-letter:uppercase" aria-live="polite">
        {{ formatMonth(month) }}
      </h2>
      <UButton
        color="neutral"
        variant="ghost"
        size="lg"
        icon="i-lucide-chevron-right"
        aria-label="Luna următoare"
        :disabled="progress !== null || month >= addMonths(currentMonth, 1)"
        @click="month = addMonths(month, 1)"
      />
    </div>

    <UAlert
      v-if="data?.previousMonthCount && !loadingMonth"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      class="mb-4"
      :title="`Din ${formatMonth(addMonths(month, -1))} ${data.previousMonthCount === 1 ? 'a rămas' : 'au rămas'} ${countLabel(data.previousMonthCount, 'client nefacturat', 'clienți nefacturați')}`"
      :actions="[{ label: 'Vezi', color: 'warning', variant: 'outline', onClick: () => { month = addMonths(month, -1) } }]"
    />

    <UAlert
      v-if="failures.length > 0"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      class="mb-4"
      title="Nu toate facturile au mers"
      close
      @update:open="failures = []"
    >
      <template #description>
        <ul class="space-y-1">
          <li v-for="failure in failures" :key="failure.name">
            <strong class="font-semibold">{{ failure.name }}:</strong> {{ failure.message }}
          </li>
        </ul>
      </template>
    </UAlert>

    <UEmpty
      v-if="error"
      icon="i-lucide-cloud-off"
      title="Lista nu a putut fi încărcată"
      :description="apiErrorMessage(error.cause ?? error)"
      :actions="[{ label: 'Încearcă din nou', icon: 'i-lucide-refresh-cw', onClick: () => { refresh() } }]"
      variant="naked"
    />

    <div v-else-if="!data || loadingMonth" class="space-y-3">
      <USkeleton v-for="index in 5" :key="index" class="h-16 w-full" />
    </div>

    <UEmpty
      v-else-if="items.length === 0"
      icon="i-lucide-circle-check-big"
      title="Nimic de facturat"
      description="Aici apar clienții care au în contract un tarif pentru luna aceasta și nu au încă factură."
      variant="naked"
    />

    <template v-else>
      <label class="mb-2 flex items-center gap-3 px-4 py-1">
        <UCheckbox
          :model-value="allSelected ? true : selectedItems.length > 0 ? 'indeterminate' : false"
          size="xl"
          :disabled="progress !== null"
          @update:model-value="toggleAll"
        />
        <span class="font-semibold text-highlighted">Alege toți ({{ items.length }})</span>
      </label>
      <ul class="divide-y divide-default overflow-hidden rounded-xl bg-default">
        <li v-for="item in items" :key="item.client.id" class="flex items-center">
          <label class="flex self-stretch py-3 pl-4 pr-2">
            <UCheckbox
              :model-value="selected.has(item.client.id)"
              size="xl"
              class="self-center"
              :aria-label="`Alege ${item.client.name}`"
              :disabled="progress !== null"
              @update:model-value="toggle(item.client.id, $event)"
            />
          </label>
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-3 py-3 pl-1 text-left"
            :disabled="progress !== null"
            @click="openForm(item)"
          >
            <span class="min-w-0 flex-1">
              <span class="line-clamp-2 font-display text-lg font-bold leading-snug text-highlighted">{{ item.client.name }}</span>
              <span class="block truncate text-sm text-muted">
                {{ item.lines.length === 1 ? item.lines[0]?.name : `${countLabel(item.lines.length, 'linie', 'linii')} pe factură` }}
              </span>
            </span>
            <span class="shrink-0 font-semibold tabular-nums text-highlighted">{{ formatInvoiceMoney(item.total) }}</span>
          </button>
          <UDropdownMenu
            :items="[[
              { label: 'Vezi și emite', icon: 'i-lucide-receipt-text', onSelect: () => openForm(item) },
              { label: 'Nu facturez luna aceasta', icon: 'i-lucide-calendar-x-2', onSelect: () => { setSkipped(item, true) } }
            ]]"
            :content="{ align: 'end' }"
          >
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-lucide-ellipsis-vertical"
              class="mx-1"
              :aria-label="`Acțiuni pentru ${item.client.name}`"
            />
          </UDropdownMenu>
        </li>
      </ul>

      <div v-if="selectedItems.length > 0" class="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-default bg-default px-4 py-3 sm:mx-0 sm:rounded-xl sm:border">
        <UButton
          icon="i-lucide-send"
          size="xl"
          block
          :loading="progress !== null"
          :label="progress
            ? `Se emit… ${progress.done} din ${progress.total}`
            : `Emite ${countLabel(selectedItems.length, 'factură', 'facturi')}, ${formatInvoiceMoney(selectedTotal)}`"
          @click="bulkOpen = true"
        />
      </div>
    </template>

    <template v-if="data?.skipped.length && !loadingMonth">
      <UButton
        class="mt-3"
        color="neutral"
        variant="link"
        :icon="showSkipped ? 'i-lucide-eye-off' : 'i-lucide-calendar-x-2'"
        :label="showSkipped ? 'Ascunde clienții săriți' : `Săriți luna aceasta (${data.skipped.length})`"
        @click="showSkipped = !showSkipped"
      />
      <ul v-if="showSkipped" class="mt-2 divide-y divide-default overflow-hidden rounded-xl bg-default">
        <li v-for="item in data.skipped" :key="item.client.id" class="flex items-center justify-between gap-3 py-2 pl-4 pr-2">
          <span class="min-w-0 truncate text-muted">{{ item.client.name }}</span>
          <UButton
            color="neutral"
            variant="ghost"
            label="Readu în listă"
            @click="setSkipped(item, false)"
          />
        </li>
      </ul>
    </template>

    <BillingInvoiceFormModal
      v-model:open="formOpen"
      :due="formItem"
      :month="month"
      @issued="onIssued"
    />
    <ConfirmDialog
      v-model:open="bulkOpen"
      :title="`Emiți ${countLabel(selectedItems.length, 'factură', 'facturi')}?`"
      :description="isDemo
        ? 'Mod de probă: facturile nu ajung în SmartBill și nu au valoare fiscală.'
        : `În total ${formatInvoiceMoney(selectedTotal)}, cu data de azi. Facturile emise nu se mai pot modifica, doar storna.${emailCount > 0 ? ` ${emailCount === 1 ? 'Una pleacă' : `${emailCount} pleacă`} și pe email.` : ''}`"
      :confirm-label="progress ? `${progress.done} din ${progress.total}` : 'Emite'"
      :loading="progress !== null"
      @confirm="issueSelected"
    />
  </div>
</template>
