<script setup lang="ts">
import type { InvoiceDto, InvoiceFilter, InvoiceListDto } from '@alconst/shared'

/** Facturile emise, ale tuturor clienților sau ale unuia singur. */
const props = defineProps<{ clientId?: string }>()
const emit = defineEmits<{ changed: [] }>()

const api = useApi()
const PAGE_SIZE = 25

const search = ref('')
const debouncedSearch = useDebounced(search)
const filter = ref<InvoiceFilter>('all')
const page = ref(1)
watch([debouncedSearch, filter], () => {
  page.value = 1
})

const { data, status, error, refresh } = useLazyAsyncData(
  `invoices:${props.clientId ?? 'all'}`,
  () => api<InvoiceListDto>('/invoices', {
    query: {
      search: debouncedSearch.value.trim() || undefined,
      filter: filter.value,
      clientId: props.clientId,
      page: page.value,
      pageSize: PAGE_SIZE
    }
  }),
  { watch: [debouncedSearch, filter, page] }
)
const invoices = computed(() => data.value?.items ?? [])
const hasFilters = computed(() => search.value.trim() !== '' || filter.value !== 'all')

const filterItems = computed(() => [
  { label: 'Toate facturile', value: 'all' },
  { label: 'De încasat', value: 'unpaid' },
  { label: 'Restante', value: 'overdue' },
  ...(data.value?.checkCount || filter.value === 'check' ? [{ label: 'De verificat', value: 'check' }] : [])
])

// Încasările înregistrate de contabilitate direct în SmartBill se văd și aici.
const syncing = ref(false)
onMounted(async () => {
  syncing.value = true
  try {
    const { changed } = await api<{ changed: number }>('/invoices/sync', { method: 'POST' })
    if (changed > 0) await refresh()
  } catch {
    // Lista rămâne cu ultima situație cunoscută; data verificării se vede pe factură.
  } finally {
    syncing.value = false
  }
})

const sheetOpen = ref(false)
const selected = ref<InvoiceDto | null>(null)

function show(invoice: InvoiceDto) {
  selected.value = invoice
  sheetOpen.value = true
}

async function onChanged(invoice: InvoiceDto | null) {
  if (invoice) selected.value = invoice
  else sheetOpen.value = false
  await refresh()
  emit('changed')
}

defineExpose({ refresh, show })
</script>

<template>
  <div>
    <dl v-if="data && (data.unpaidAmount > 0 || data.overdueAmount > 0)" class="mb-4 grid grid-cols-2 divide-x divide-default overflow-hidden rounded-xl bg-default">
      <div class="px-4 py-3">
        <dt class="text-muted">
          De încasat
        </dt>
        <dd class="font-display text-xl font-bold tabular-nums text-highlighted sm:text-2xl">
          {{ formatInvoiceMoney(data.unpaidAmount) }}
        </dd>
      </div>
      <div class="px-4 py-3">
        <dt class="text-muted">
          Din care restante
        </dt>
        <dd class="font-display text-xl font-bold tabular-nums sm:text-2xl" :class="data.overdueAmount > 0 ? 'text-error' : 'text-highlighted'">
          {{ formatInvoiceMoney(data.overdueAmount) }}
        </dd>
      </div>
    </dl>

    <UAlert
      v-if="data?.checkCount && filter !== 'check'"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      class="mb-4"
      :title="`${countLabel(data.checkCount, 'factură', 'facturi')} de verificat în SmartBill`"
      :actions="[{ label: 'Vezi', color: 'warning', variant: 'outline', onClick: () => { filter = 'check' } }]"
    />

    <div v-if="!clientId || data?.total || hasFilters" class="mb-4 flex flex-wrap items-center gap-2">
      <UInput
        v-if="!clientId"
        v-model="search"
        icon="i-lucide-search"
        placeholder="Caută client sau număr"
        aria-label="Caută facturi"
        class="w-full sm:w-72"
      />
      <USelect
        v-model="filter"
        :items="filterItems"
        aria-label="Filtrează facturile"
        class="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <span v-if="syncing" class="flex items-center gap-1.5 text-sm text-muted">
        <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" /> Se verifică încasările
      </span>
    </div>

    <UEmpty
      v-if="error"
      icon="i-lucide-cloud-off"
      title="Facturile nu au putut fi încărcate"
      :description="apiErrorMessage(error.cause ?? error)"
      :actions="[{ label: 'Încearcă din nou', icon: 'i-lucide-refresh-cw', onClick: () => { refresh() } }]"
      variant="naked"
    />

    <div v-else-if="status === 'pending' && !data" class="space-y-3">
      <USkeleton v-for="index in clientId ? 2 : 5" :key="index" class="h-16 w-full" />
    </div>

    <p v-else-if="invoices.length === 0 && clientId" class="rounded-xl bg-default px-4 py-5 text-muted">
      {{ hasFilters ? 'Nicio factură de felul acesta.' : 'Nicio factură emisă din aplicație.' }}
    </p>
    <UEmpty
      v-else-if="invoices.length === 0"
      :icon="hasFilters ? 'i-lucide-search-x' : 'i-lucide-receipt-text'"
      :title="hasFilters ? 'Nicio factură găsită' : 'Nicio factură încă'"
      :description="hasFilters ? 'Nicio factură nu corespunde căutării sau filtrului.' : 'Facturile emise de la „De facturat” apar aici, cu situația încasărilor.'"
      variant="naked"
    />

    <template v-else>
      <ul class="divide-y divide-default overflow-hidden rounded-xl bg-default">
        <li v-for="invoice in invoices" :key="invoice.id">
          <button type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-elevated" @click="show(invoice)">
            <span class="min-w-0 flex-1">
              <span class="line-clamp-2 font-display text-lg font-bold leading-snug text-highlighted">
                {{ clientId ? invoiceLabel(invoice) : invoice.client.name }}
              </span>
              <span class="block truncate text-sm text-muted">
                {{ clientId ? '' : `${invoiceLabel(invoice)}, ` }}{{ formatDate(invoice.issueDate) }}
              </span>
            </span>
            <span class="shrink-0 text-right">
              <span class="block font-semibold tabular-nums text-highlighted">{{ formatInvoiceMoney(invoice.total) }}</span>
              <UBadge :label="INVOICE_STATUS_LABELS[invoice.status]" :color="INVOICE_STATUS_COLORS[invoice.status]" variant="subtle" />
            </span>
          </button>
        </li>
      </ul>
      <div v-if="(data?.total ?? 0) > PAGE_SIZE" class="mt-4 flex justify-end">
        <UPagination
          v-model:page="page"
          :total="data?.total"
          :items-per-page="PAGE_SIZE"
          :sibling-count="1"
        />
      </div>
    </template>

    <BillingInvoiceSheet v-model:open="sheetOpen" :invoice="selected" @changed="onChanged" />
  </div>
</template>
