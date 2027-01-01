<script setup lang="ts">
import type { ClientsSummaryDto } from '@alconst/shared'

/**
 * Cifrele-cheie despre clienți și contractele care au nevoie de atenție.
 * Sunt calculate pe server doar din clienții vizibili utilizatorului curent.
 */
const api = useApi()

const { data, status, error, refresh } = useLazyAsyncData(
  'dashboard:clients-summary',
  () => api<ClientsSummaryDto>('/clients/summary')
)

const stats = computed(() => [
  { label: 'Clienți activi', value: String(data.value?.activeClients ?? 0) },
  { label: 'Angajați la clienți', value: String(data.value?.totalEmployees ?? 0), hint: 'Suma angajaților declarați ai clienților activi' },
  {
    label: 'Venit lunar estimat',
    value: data.value ? formatMoney(data.value.monthlyEstimate) : '—',
    hint: 'Din tarifele recurente ale contractelor active'
  }
])
</script>

<template>
  <div class="space-y-6">
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-cloud-off"
      title="Datele despre clienți nu au putut fi încărcate"
      :description="apiErrorMessage(error.cause ?? error)"
      :actions="[{ label: 'Încearcă din nou', color: 'error', variant: 'outline', onClick: () => { refresh() } }]"
    />

    <dl v-else class="divide-y divide-default overflow-hidden rounded-xl bg-default sm:grid sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div
        v-for="stat in stats"
        :key="stat.label"
        class="flex items-baseline justify-between gap-4 px-4 py-3.5 sm:block sm:px-5 sm:py-4"
        :title="stat.hint"
      >
        <dt class="text-muted">
          {{ stat.label }}
        </dt>
        <dd class="font-display text-xl font-bold text-highlighted tabular-nums sm:text-3xl">
          <USkeleton v-if="status === 'pending' && !data" class="h-7 w-16" />
          <template v-else>
            {{ stat.value }}
          </template>
        </dd>
      </div>
    </dl>

    <UCard v-if="data?.expiringContracts.length" :ui="{ body: 'p-0 sm:p-0' }">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-triangle-alert" class="size-5 text-warning" />
          <div>
            <h2 class="font-semibold text-highlighted">
              Contracte care expiră
            </h2>
            <p class="text-sm text-muted">
              Contracte active expirate sau care expiră în următoarele 30 de zile
            </p>
          </div>
        </div>
      </template>

      <ul class="divide-y divide-default">
        <li v-for="contract in data.expiringContracts" :key="contract.id">
          <NuxtLink
            :to="`/clienti/${contract.clientId}`"
            class="flex items-center justify-between gap-4 px-4 py-3 hover:bg-elevated/40 sm:px-6"
          >
            <div class="min-w-0">
              <p class="truncate text-sm font-medium text-highlighted">
                {{ contract.clientName }}
              </p>
              <p class="text-sm text-muted">
                {{ contract.number ? `Contract nr. ${contract.number}` : 'Contract fără număr' }},
                {{ formatDate(contract.endDate) }}
              </p>
            </div>
            <UBadge
              :label="contractExpiryWarning({ status: 'ACTIVE', endDate: contract.endDate })?.label"
              :color="contractExpiryWarning({ status: 'ACTIVE', endDate: contract.endDate })?.color"
              variant="subtle"
              class="shrink-0"
            />
          </NuxtLink>
        </li>
      </ul>
    </UCard>
  </div>
</template>
