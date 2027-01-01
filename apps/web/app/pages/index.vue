<script setup lang="ts">
useHead({ title: 'Azi' })

const { isAdmin } = useAuth()

const scope = ref<'mine' | 'all'>('mine')
const scopeItems = [
  { label: 'Ale mele', value: 'mine' },
  { label: 'Ale tuturor', value: 'all' }
]
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar title="Alconst Serv">
        <template #right>
          <USelect
            v-model="scope"
            :items="scopeItems"
            aria-label="Ale cui activități"
            variant="ghost"
            class="w-34"
          />
          <NotificationBell />
          <UButton
            to="/task-uri?nou=1"
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            label="Adaugă activitate"
            class="hidden lg:inline-flex"
          />
          <UButton
            to="/clienti?nou=1"
            icon="i-lucide-plus"
            label="Adaugă client"
            class="hidden lg:inline-flex"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-6xl space-y-8">
        <DashboardTransferRequests @changed="refreshNuxtData(['dashboard:clients-summary', 'dashboard:tasks-overview'])" />

        <DashboardToday :scope="scope" />

        <PhoneSetupCard />

        <DashboardSystemStatus v-if="isAdmin" />

        <DashboardClientsSummary />

        <DashboardRecentActivity v-if="isAdmin" />

        <p class="text-center text-muted">
          Nu știi de unde să începi?
          <NuxtLink to="/ajutor" class="font-semibold text-primary hover:underline">Vezi cum se folosește aplicația</NuxtLink>
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>
