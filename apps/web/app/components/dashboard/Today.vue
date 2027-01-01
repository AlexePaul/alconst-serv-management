<script setup lang="ts">
import type { Paginated, TaskDto, TasksOverviewDto } from '@alconst/shared'
import { isOpenTask } from '@alconst/shared'

/** Ziua de lucru: întâi restanțele, apoi traseul de azi, apoi ce urmează. */
const api = useApi()
const { user } = useAuth()

/** Ales din bara de sus a paginii. */
const props = defineProps<{ scope: 'mine' | 'all' }>()
const scope = toRef(props, 'scope')

const { data, status, error, refresh } = useLazyAsyncData(
  'dashboard:tasks-overview',
  async () => {
    const overview = await api<TasksOverviewDto>('/tasks/overview', { query: { scope: scope.value } })
    // Și cele făcute deja: traseul zilei rămâne întreg, cu opririle bifate.
    const day = await api<Paginated<TaskDto>>('/tasks', {
      query: {
        status: 'all',
        from: overview.today,
        to: overview.today,
        assignee: scope.value === 'mine' ? 'me' : undefined,
        pageSize: 200
      }
    })
    return { overview, day: day.items.filter(task => task.status !== 'CANCELLED') }
  },
  { watch: [scope] }
)

const today = computed(() => data.value?.overview.today ?? todayLocal())
const stops = computed(() => sortByTime(data.value?.day ?? []))
/** Oprirea la care se ajunge acum: prima nefăcută. În lista tuturor nu există una singură. */
const nextId = computed(() => (scope.value === 'mine' ? stops.value.find(task => isOpenTask(task.status))?.id : undefined))

const title = computed(() => {
  const text = formatDayLabel(today.value, '')
  return text.charAt(0).toUpperCase() + text.slice(1)
})
const summary = computed(() => {
  if (!data.value) return ''
  return scope.value === 'mine' ? `${user.value?.firstName}, ${daySummary(stops.value).replace(/^./, letter => letter.toLowerCase())}` : daySummary(stops.value).replace(/^Ai /, 'Firma are ').replace(/^Mai ai /, 'Mai sunt ')
})

const later = computed(() => {
  const overview = data.value?.overview
  if (!overview) return []
  return [
    { key: 'pending', title: 'Încă în termen', hint: 'Ziua planificată a trecut, dar mai ai timp', tasks: overview.inPeriod, count: overview.counts.inPeriod },
    { key: 'upcoming', title: 'Următoarele 7 zile', hint: null, tasks: overview.upcoming, count: overview.counts.upcoming }
  ].filter(section => section.tasks.length > 0)
})
const overdue = computed(() => data.value?.overview.overdue ?? [])

const dialogs = useTemplateRef('dialogs')
</script>

<template>
  <section aria-labelledby="today-title">
    <header>
      <h1 id="today-title" class="text-4xl font-extrabold leading-none text-highlighted">
        {{ title }}
      </h1>
      <p class="mt-2 min-h-7 text-pretty text-lg leading-snug text-default">
        {{ summary }}
      </p>
    </header>

    <UAlert
      v-if="error"
      class="mt-5"
      color="error"
      variant="subtle"
      icon="i-lucide-cloud-off"
      title="Lista nu a putut fi încărcată"
      :description="apiErrorMessage(error.cause ?? error)"
      :actions="[{ label: 'Încearcă din nou', color: 'error', variant: 'outline', onClick: () => { refresh() } }]"
    />

    <div v-else-if="status === 'pending' && !data" class="mt-5 space-y-3">
      <USkeleton class="h-52 w-full rounded-2xl" />
      <USkeleton class="h-16 w-full rounded-xl" />
    </div>

    <div v-else class="mt-5 grid items-start gap-6" :class="later.length > 0 ? 'lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]' : ''">
      <div class="min-w-0 space-y-6">
        <section v-if="overdue.length > 0" aria-labelledby="overdue-title" class="overflow-hidden rounded-xl bg-default">
          <h2 id="overdue-title" class="flex items-center gap-2 bg-error px-4 py-2.5 text-lg font-bold text-white dark:text-sign-red-950">
            <UIcon name="i-lucide-triangle-alert" class="size-5" />
            {{ data?.overview.counts.overdue === 1 ? 'O restanță' : countLabel(data?.overview.counts.overdue ?? 0, 'restanță', 'restanțe') }}
          </h2>
          <ul class="divide-y divide-default">
            <li v-for="task in overdue.slice(0, 5)" :key="task.id">
              <TasksTaskRow
                :task="task"
                :today="today"
                :busy="dialogs?.busyId === task.id"
                @open="dialogs?.show(task)"
                @toggle="dialogs?.toggle(task)"
              />
            </li>
          </ul>
          <NuxtLink v-if="overdue.length > 5" to="/task-uri" class="block border-t border-default px-4 py-3 font-semibold text-primary">
            Vezi toate restanțele
          </NuxtLink>
        </section>

        <ol v-if="stops.length > 0" aria-label="Traseul de azi">
          <li v-for="(task, index) in stops" :key="task.id">
            <TasksRouteStop
              :task="task"
              :current="task.id === nextId"
              :first="index === 0"
              :last="index === stops.length - 1"
              :show-assignee="scope === 'all'"
              :busy="dialogs?.busyId === task.id"
              @open="dialogs?.show(task)"
              @toggle="dialogs?.toggle(task)"
              @changed="refresh()"
            />
          </li>
        </ol>
        <div v-else class="rounded-xl bg-default px-5 py-6">
          <p class="font-display text-xl font-bold text-highlighted">
            Azi nu ai nicio oprire
          </p>
          <p class="mt-1 text-muted">
            {{ later.length > 0 || overdue.length > 0
              ? 'Poți lua ceva din listă mai devreme: deschide activitatea și mută-i ziua pe azi.'
              : 'Deplasările apar aici singure, când le vine rândul. Adaugă un client și spune cât de des mergi la el.' }}
          </p>
          <UButton
            v-if="later.length === 0 && overdue.length === 0"
            to="/clienti?nou=1"
            icon="i-lucide-plus"
            label="Adaugă client"
            size="lg"
            class="mt-4"
          />
        </div>

        <UAlert
          v-if="data && data.overview.visitsMissingSheets > 0"
          color="warning"
          variant="subtle"
          icon="i-lucide-clipboard-x"
          :title="countLabel(data.overview.visitsMissingSheets, 'deplasare finalizată fără fișe confirmate', 'deplasări finalizate fără fișe confirmate')"
          :actions="[{ label: 'Vezi lista', to: '/task-uri?filtru=fise', color: 'warning', variant: 'outline' }]"
        />
      </div>

      <div v-if="later.length > 0" class="min-w-0 space-y-6">
        <section v-for="section in later" :key="section.key">
          <h2 class="px-1 text-xl font-bold text-highlighted">
            {{ section.title }}
          </h2>
          <p v-if="section.hint" class="px-1 text-sm text-muted">
            {{ section.hint }}
          </p>
          <ul class="mt-2 divide-y divide-default overflow-hidden rounded-xl bg-default">
            <li v-for="task in section.tasks.slice(0, 6)" :key="task.id">
              <TasksTaskRow
                :task="task"
                :today="today"
                :busy="dialogs?.busyId === task.id"
                @open="dialogs?.show(task)"
                @toggle="dialogs?.toggle(task)"
              />
            </li>
            <li v-if="section.count > 6">
              <NuxtLink to="/task-uri" class="block px-4 py-3 font-semibold text-primary">
                Încă {{ section.count - 6 }} în lista completă
              </NuxtLink>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <TasksTaskDialogs ref="dialogs" @changed="refresh()" />
  </section>
</template>
