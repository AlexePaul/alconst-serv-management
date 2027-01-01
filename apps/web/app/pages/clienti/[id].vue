<script setup lang="ts">
import type { DropdownMenuItem, TabsItem } from '@nuxt/ui'
import type { ClientDto } from '@alconst/shared'
import { FetchError } from 'ofetch'

const route = useRoute()
const api = useApi()
const toast = useToast()
const { user: currentUser, isAdmin } = useAuth()

const clientId = computed(() => String(route.params.id))

const { data: client, error, refresh } = useLazyAsyncData(
  () => `client:${clientId.value}`,
  () => api<ClientDto>(`/clients/${clientId.value}`)
)

useHead({ title: computed(() => client.value?.name ?? 'Client') })

const notFound = computed(() => {
  const cause = error.value?.cause ?? error.value
  return cause instanceof FetchError && (cause.status === 404 || cause.status === 400)
})

// --- File -------------------------------------------------------------------------------------

// Fila aleasă rămâne în adresă: la reîncărcare sau la „Înapoi” se revine pe aceeași filă.
const TAB_VALUES = ['details', 'activities', 'documents', 'locations', 'contracts']
const router = useRouter()
const tab = computed<string>({
  get: () => (typeof route.query.fila === 'string' && TAB_VALUES.includes(route.query.fila) ? route.query.fila : 'details'),
  set: (value) => {
    router.replace({ query: { ...route.query, fila: value === 'details' ? undefined : value } })
  }
})
/** Lista de task-uri se reîncarcă atunci când o obligație generează sau șterge task-uri. */
const tasksList = useTemplateRef('tasksList')
const obligationsList = useTemplateRef('obligationsList')
const dialogs = useTemplateRef('dialogs')
const { settings: billing } = useBillingStatus()
const invoicesList = useTemplateRef('invoicesList')
const invoiceOpen = ref(false)
const { isAndroid } = useDeviceInfo()

/** Butoanele de sub nume: iconița deasupra, ca într-o agendă telefonică. */
const quickUi = { base: 'flex-col gap-1 px-1 py-2.5 justify-center bg-primary text-inverted', label: 'text-sm' }

/** Ce știm despre client, într-un singur rând. */
const summary = computed(() => {
  if (!client.value) return ''
  const { employeeCount, locationCount, monthlyEstimate } = client.value
  return [
    employeeCount === null ? null : countLabel(employeeCount, 'angajat', 'angajați'),
    locationCount > 0 ? countLabel(locationCount, 'punct de lucru', 'puncte de lucru') : null,
    monthlyEstimate > 0 ? `${formatMoney(monthlyEstimate)} pe lună` : null
  ].filter(Boolean).join(', ')
})
const tabs = computed<TabsItem[]>(() => [
  // Cele folosite cel mai des pe teren sunt primele; pe telefon încap toate cinci.
  { label: 'Detalii', value: 'details', icon: 'i-lucide-info', slot: 'details' },
  { label: 'Activități', value: 'activities', icon: 'i-lucide-list-checks', slot: 'activities' },
  { label: 'Documente', value: 'documents', icon: 'i-lucide-folder-open', slot: 'documents' },
  { label: 'Locații', value: 'locations', icon: 'i-lucide-map-pin', slot: 'locations' },
  { label: billing.value ? 'Facturi' : 'Contracte', value: 'contracts', icon: 'i-lucide-file-signature', slot: 'contracts' }
])

// --- Acțiuni ---------------------------------------------------------------------------------

const editOpen = ref(false)
const servicesOpen = ref(false)
const responsiblesOpen = ref(false)
const statusOpen = ref(false)
const busy = ref(false)

// La finalizarea unei deplasări se poate schimba numărul de angajați: fișa clientului se
// reîncarcă, altfel formularul „Modifică” ar salva înapoi numărul vechi.
function onTasksChanged() {
  tasksList.value?.refresh()
  refresh()
}

function onSaved(saved: ClientDto) {
  client.value = saved
}

async function toggleStatus() {
  if (!client.value) return
  busy.value = true
  try {
    const saved = await api<ClientDto>(`/clients/${client.value.id}`, {
      method: 'PATCH',
      body: { isActive: !client.value.isActive }
    })
    client.value = saved
    toast.add({ title: saved.isActive ? 'Clientul a fost reactivat' : 'Clientul a fost arhivat', color: 'success', icon: 'i-lucide-check' })
    statusOpen.value = false
    // Arhivarea retrage task-urile viitoare ale obligațiilor, iar reactivarea le generează din nou.
    await tasksList.value?.refresh()
  } catch (error) {
    toast.add({ title: 'Operațiunea nu a reușit', description: apiErrorMessage(error), color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    busy.value = false
  }
}

function askStatusChange() {
  statusOpen.value = true
}

// --- Predare către alt responsabil ------------------------------------------------------------

const transferOpen = ref(false)
/** Administratorii pot transfera orice client care are un responsabil; angajații, doar pe ai lor. */
const canTransfer = computed(() => {
  const responsibles = client.value?.responsibles ?? []
  return isAdmin.value ? responsibles.length > 0 : responsibles.some(user => user.id === currentUser.value?.id)
})

function askTransfer() {
  transferOpen.value = true
}

/** Cererile de predare în așteptare pentru acest client. */
const { data: transferRequests, refresh: refreshTransfers } = useClientTransfers()
const pendingTransfers = computed(() => transferRequests.value.filter(request => request.client.id === clientId.value))

async function onTransferred() {
  await Promise.all([refresh(), refreshTransfers()])
}

const moreActions = computed<DropdownMenuItem[][]>(() => {
  // Clienții nu se șterg: cei cu care colaborarea a încetat se arhivează și rămân în evidență.
  const items: DropdownMenuItem[][] = [[
    ...(canTransfer.value ? [{ label: 'Predă clientul altui coleg', icon: 'i-lucide-arrow-left-right', onSelect: askTransfer }] : []),
    client.value?.isActive
      ? { label: 'Arhivează clientul', icon: 'i-lucide-archive', onSelect: askStatusChange }
      : { label: 'Reactivează clientul', icon: 'i-lucide-archive-restore', onSelect: askStatusChange }
  ]]
  return items
})
</script>

<template>
  <UDashboardPanel id="client">
    <template #header>
      <UDashboardNavbar title="Client" :toggle="false">
        <template #leading>
          <UButton
            to="/clienti"
            color="neutral"
            variant="ghost"
            icon="i-lucide-arrow-left"
            class="-ml-2"
            aria-label="Înapoi la lista de clienți"
          />
        </template>
        <template v-if="client" #right>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-pencil"
            label="Modifică"
            class="hidden sm:inline-flex"
            @click="editOpen = true"
          />
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-pencil"
            aria-label="Modifică clientul"
            class="sm:hidden"
            @click="editOpen = true"
          />
          <UDropdownMenu :items="moreActions" :content="{ align: 'end' }">
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-lucide-ellipsis-vertical"
              aria-label="Mai multe acțiuni"
            />
          </UDropdownMenu>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UEmpty
        v-if="error"
        :icon="notFound ? 'i-lucide-building-2' : 'i-lucide-cloud-off'"
        :title="notFound ? 'Clientul nu a fost găsit' : 'Clientul nu a putut fi încărcat'"
        :description="notFound
          ? 'Clientul nu există sau nu ești responsabil pentru el.'
          : apiErrorMessage(error.cause ?? error)"
        :actions="notFound
          ? [{ label: 'Înapoi la clienți', to: '/clienti', icon: 'i-lucide-arrow-left' }]
          : [{ label: 'Încearcă din nou', icon: 'i-lucide-refresh-cw', onClick: () => { refresh() } }]"
        variant="naked"
      />

      <div v-else-if="!client" class="mx-auto w-full max-w-6xl space-y-4">
        <USkeleton class="h-20 w-full" />
        <USkeleton class="h-10 w-80" />
        <USkeleton class="h-64 w-full" />
      </div>

      <div v-else class="mx-auto w-full max-w-6xl space-y-6">
        <!-- Cine este și cum ajungi la el -->
        <div>
          <h1 class="text-3xl font-extrabold leading-tight text-highlighted">
            {{ client.name }}
          </h1>
          <p v-if="!client.isActive" class="mt-1 font-semibold text-warning">
            Client arhivat
          </p>
          <p class="mt-1 text-default">
            {{ summary }}
          </p>

          <div class="mt-4 grid auto-cols-fr grid-flow-col gap-2 sm:max-w-xl">
            <UButton
              v-if="phoneHref(client.phone)"
              :to="phoneHref(client.phone)!"
              icon="i-lucide-phone"
              label="Sună"
              :ui="quickUi"
            />
            <UButton
              v-if="directionsHref(client.address)"
              :to="directionsHref(client.address, isAndroid)!"
              target="_blank"
              icon="i-lucide-navigation"
              label="Navighează"
              :ui="quickUi"
            />
            <UButton
              v-if="client.email"
              :to="`mailto:${client.email}`"
              icon="i-lucide-mail"
              label="Scrie"
              :ui="quickUi"
            />
            <UButton
              v-if="client.isActive"
              icon="i-lucide-car"
              label="Deplasare"
              aria-label="Adaugă o deplasare"
              :ui="quickUi"
              @click="dialogs?.create({ kind: 'VISIT' })"
            />
          </div>
        </div>

        <UAlert
          v-for="request in pendingTransfers"
          :key="request.id"
          color="info"
          variant="subtle"
          icon="i-lucide-arrow-left-right"
          title="Cerere de predare în așteptare"
          :description="`${request.from.firstName} ${request.from.lastName} → ${request.to.firstName} ${request.to.lastName}. Predarea are loc după acordul amândurora.`"
          :actions="[{ label: 'Vezi cererile', to: '/', color: 'info', variant: 'outline' }]"
        />

        <UTabs
          v-model="tab"
          :items="tabs"
          variant="link"
          :unmount-on-hide="false"
          :ui="{ list: 'overflow-x-auto', trigger: 'shrink-0 max-sm:px-2', leadingIcon: 'max-sm:hidden', label: 'overflow-visible whitespace-nowrap', content: 'pt-4' }"
        >
          <template #details>
            <div class="grid gap-6 lg:grid-cols-2">
              <UCard>
                <template #header>
                  <h2 class="font-semibold text-highlighted">
                    Date companie
                  </h2>
                </template>
                <dl class="space-y-3 text-sm">
                  <div>
                    <dt class="text-muted">
                      CUI
                    </dt>
                    <dd class="text-highlighted">
                      {{ client.cui }}
                    </dd>
                  </div>
                  <div v-if="client.tradeRegisterNumber">
                    <dt class="text-muted">
                      Nr. Registrul Comerțului
                    </dt>
                    <dd class="text-highlighted">
                      {{ client.tradeRegisterNumber }}
                    </dd>
                  </div>
                  <div v-if="client.address">
                    <dt class="text-muted">
                      Adresă
                    </dt>
                    <dd class="text-highlighted">
                      {{ client.address }}
                    </dd>
                  </div>
                  <div v-if="client.city || client.county">
                    <dt class="text-muted">
                      Localitate și județ
                    </dt>
                    <dd class="text-highlighted">
                      {{ [client.city, client.county].filter(Boolean).join(', ') }}
                    </dd>
                  </div>
                  <div v-if="client.legalRepresentative">
                    <dt class="text-muted">
                      Reprezentant legal
                    </dt>
                    <dd class="text-highlighted">
                      {{ client.legalRepresentative }}
                    </dd>
                  </div>
                </dl>
              </UCard>

              <ClientsContactsCard :client="client" @edit-client="editOpen = true" />

              <UCard>
                <template #header>
                  <div class="flex items-center justify-between gap-3">
                    <h2 class="font-semibold text-highlighted">
                      Servicii prestate
                    </h2>
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-lucide-pencil"
                      label="Modifică"
                      @click="servicesOpen = true"
                    />
                  </div>
                </template>
                <div v-if="client.services.length > 0" class="flex flex-wrap gap-2">
                  <UBadge
                    v-for="service in client.services"
                    :key="service.id"
                    :label="service.name"
                    color="primary"
                    variant="subtle"
                    size="lg"
                  />
                </div>
                <p v-else class="text-sm text-muted">
                  Niciun serviciu asociat încă.
                </p>
              </UCard>

              <UCard>
                <template #header>
                  <div class="flex items-center justify-between gap-3">
                    <h2 class="font-semibold text-highlighted">
                      Responsabili
                    </h2>
                    <UButton
                      v-if="isAdmin"
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-lucide-pencil"
                      label="Modifică"
                      @click="responsiblesOpen = true"
                    />
                  </div>
                </template>
                <ul v-if="client.responsibles.length > 0" class="space-y-2">
                  <li v-for="user in client.responsibles" :key="user.id" class="flex items-center gap-2 text-sm">
                    <UAvatar :text="initials(user.firstName, user.lastName)" size="sm" />
                    <span class="text-highlighted">{{ user.firstName }} {{ user.lastName }}</span>
                  </li>
                </ul>
                <p v-else class="text-sm text-muted">
                  Niciun responsabil. Clientul este vizibil doar administratorilor.
                </p>
              </UCard>

              <UCard v-if="client.notes" class="lg:col-span-2">
                <template #header>
                  <h2 class="font-semibold text-highlighted">
                    Observații
                  </h2>
                </template>
                <p class="text-sm whitespace-pre-line text-default">
                  {{ client.notes }}
                </p>
              </UCard>
            </div>
          </template>

          <template #locations>
            <ClientsLocationsTab :client-id="client.id" @changed="refresh()" />
          </template>

          <template #contracts>
            <div class="space-y-8">
              <section v-if="billing">
                <div class="mb-3 flex items-center justify-between gap-3">
                  <h2 class="text-xl font-bold text-highlighted">
                    Facturi
                  </h2>
                  <UButton icon="i-lucide-plus" label="Factură" @click="invoiceOpen = true" />
                </div>
                <BillingDemoBanner class="mb-3" />
                <BillingInvoicesList ref="invoicesList" :client-id="client.id" />
              </section>
              <section>
                <h2 v-if="billing" class="mb-3 text-xl font-bold text-highlighted">
                  Contracte
                </h2>
                <ClientsContractsTab :client-id="client.id" @changed="refresh()" />
              </section>
            </div>
          </template>

          <template #documents>
            <DocumentsDocumentBrowser :client-id="client.id" />
          </template>

          <template #activities>
            <div class="space-y-8">
              <section>
                <div class="mb-3 flex items-center justify-between gap-3">
                  <h2 class="text-xl font-bold text-highlighted">
                    De făcut
                  </h2>
                  <UButton
                    variant="soft"
                    icon="i-lucide-plus"
                    label="Adaugă"
                    aria-label="Adaugă activitate"
                    @click="tasksList?.openCreate()"
                  />
                </div>
                <TasksList
                  ref="tasksList"
                  :client-id="client.id"
                  :client-name="client.name"
                  @changed="refresh()"
                />
              </section>
              <section>
                <div class="mb-3 flex items-center justify-between gap-3">
                  <h2 class="text-xl font-bold text-highlighted">
                    Ce se repetă
                  </h2>
                  <UButton
                    variant="soft"
                    icon="i-lucide-plus"
                    label="Adaugă"
                    aria-label="Adaugă activitate recurentă"
                    @click="obligationsList?.openCreate()"
                  />
                </div>
                <TasksObligationsList
                  ref="obligationsList"
                  :client-id="client.id"
                  :client-name="client.name"
                  @changed="tasksList?.refresh()"
                />
              </section>
            </div>
          </template>
        </UTabs>

        <TasksTaskDialogs
          ref="dialogs"
          :client-id="client.id"
          :client-name="client.name"
          @changed="onTasksChanged"
        />
        <BillingInvoiceFormModal
          v-model:open="invoiceOpen"
          :client-id="client.id"
          :client-name="client.name"
          @issued="invoicesList?.refresh()"
        />
        <ClientsClientFormModal v-model:open="editOpen" :client="client" @saved="onSaved" />
        <ClientsClientServicesModal v-model:open="servicesOpen" :client="client" @saved="onSaved" />
        <ClientsResponsiblesModal
          v-if="isAdmin"
          v-model:open="responsiblesOpen"
          :client="client"
          @saved="onSaved"
        />
        <ClientsTransferClientModal
          v-model:open="transferOpen"
          :client="client"
          @transferred="onTransferred"
          @requested="refreshTransfers()"
        />
        <ConfirmDialog
          v-model:open="statusOpen"
          :title="client.isActive ? 'Arhivezi clientul?' : 'Reactivezi clientul?'"
          :description="client.isActive
            ? `${client.name} nu va mai apărea printre clienții activi, iar activitățile lui recurente se opresc și nu mai apar în lista „De făcut”. Punctele de lucru, contractele și tot istoricul rămân în evidență. Clientul poate fi reactivat oricând.`
            : `${client.name} va apărea din nou printre clienții activi, iar activitățile lui recurente reapar în lista „De făcut”, de azi încolo.`"
          :confirm-label="client.isActive ? 'Arhivează' : 'Reactivează'"
          :color="client.isActive ? 'warning' : 'primary'"
          :loading="busy"
          @confirm="toggleStatus"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
