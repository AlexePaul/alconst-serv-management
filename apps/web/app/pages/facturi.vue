<script setup lang="ts">
useHead({ title: 'Facturi' })

const route = useRoute()
const router = useRouter()
const { isAdmin } = useAuth()
const { enabled, settings, status, error, refresh } = useBillingStatus()

const tab = computed<string>({
  get: () => (route.query.fila === 'emise' ? 'emise' : 'de-facturat'),
  set: (value) => {
    router.replace({ query: { ...route.query, fila: value === 'emise' ? 'emise' : undefined } })
  }
})
const tabs = [
  { label: 'De facturat', value: 'de-facturat' },
  { label: 'Emise', value: 'emise' }
]

const settingsOpen = ref(false)
const formOpen = ref(false)
const dueList = useTemplateRef('dueList')
const invoicesList = useTemplateRef('invoicesList')

// Acțiunea rapidă „Factură” din butonul „+”.
watch([() => route.query.nou, settings], ([nou, ready]) => {
  if (nou === undefined || !ready || route.path !== '/facturi') return
  formOpen.value = true
  router.replace({ query: { ...route.query, nou: undefined } })
}, { immediate: true })

async function onIssued() {
  await Promise.all([dueList.value?.refresh(), invoicesList.value?.refresh()])
}
</script>

<template>
  <UDashboardPanel id="invoices">
    <template #header>
      <UDashboardNavbar title="Facturi">
        <template #right>
          <UButton
            v-if="isAdmin && enabled"
            color="neutral"
            variant="ghost"
            icon="i-lucide-settings"
            aria-label="Setări de facturare"
            @click="settingsOpen = true"
          />
          <UButton
            v-if="settings"
            icon="i-lucide-plus"
            label="Factură"
            @click="formOpen = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-4xl space-y-4">
        <UEmpty
          v-if="error"
          icon="i-lucide-cloud-off"
          title="Facturile nu au putut fi încărcate"
          :description="apiErrorMessage(error.cause ?? error)"
          :actions="[{ label: 'Încearcă din nou', icon: 'i-lucide-refresh-cw', onClick: () => { refresh() } }]"
          variant="naked"
        />
        <USkeleton v-else-if="status === 'pending' && !enabled" class="h-40 w-full" />

        <UEmpty
          v-else-if="!enabled"
          icon="i-lucide-plug"
          title="Aplicația nu este legată de SmartBill"
          :description="isAdmin
            ? 'Se pornește pe server, cu emailul și tokenul contului SmartBill. Până atunci, facturile se emit direct în SmartBill.'
            : 'Până o leagă un administrator, facturile se emit direct în SmartBill.'"
          variant="naked"
        />

        <template v-else>
          <BillingDemoBanner />
          <UEmpty
            v-if="!settings"
            icon="i-lucide-settings"
            title="Mai e un pas"
            :description="isAdmin
              ? 'Alege seria facturilor, TVA-ul și scadența. Se face o singură dată.'
              : 'Un administrator trebuie să aleagă seria facturilor și TVA-ul.'"
            :actions="isAdmin ? [{ label: 'Alege setările', onClick: () => { settingsOpen = true } }] : []"
            variant="naked"
          />
          <template v-else>
            <UTabs
              v-model="tab"
              :items="tabs"
              :content="false"
              size="lg"
            />
            <BillingDueList v-if="tab === 'de-facturat'" ref="dueList" />
            <BillingInvoicesList v-else ref="invoicesList" />
          </template>
        </template>
      </div>

      <BillingSettingsModal v-if="isAdmin" v-model:open="settingsOpen" />
      <BillingInvoiceFormModal v-model:open="formOpen" @issued="onIssued" />
    </template>
  </UDashboardPanel>
</template>
