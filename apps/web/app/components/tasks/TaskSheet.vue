<script setup lang="ts">
import type { TaskDto } from '@alconst/shared'
import { addDays, isOpenTask } from '@alconst/shared'

/**
 * Fișa unei activități: tot ce trebuie pe teren, fără formular. Unde mergi, pe cine suni, ai
 * terminat. Modificarea completă rămâne la un buton distanță.
 */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ task: TaskDto | null, busy?: boolean }>()
const emit = defineEmits<{ toggle: [], edit: [], changed: [task: TaskDto] }>()

const compact = useCompact()
const { isAndroid } = useDeviceInfo()
const { user } = useAuth()
const { pending, setConfirmed, moveTo } = useTaskActions(task => emit('changed', task))

const today = todayLocal()
const moving = ref(false)
// Ziua aleasă de mână se mută abia la apăsarea pe „Mută”: la tastatură, câmpul se schimbă la
// fiecare cifră scrisă.
const otherDay = ref('')
watch([open, moving], () => {
  otherDay.value = props.task?.dueDate ?? ''
})
watch(open, () => {
  moving.value = false
})

const isVisit = computed(() => props.task?.kind === 'VISIT')
const isOpen = computed(() => Boolean(props.task && isOpenTask(props.task.status)))
const heading = computed(() => (props.task ? taskHeading(props.task) : ''))
const due = computed(() => (props.task ? taskDueInfo(props.task, today) : null))
const when = computed(() => {
  const task = props.task
  if (!task) return ''
  const time = formatTimeRange(task.startTime, task.endTime)
  const day = formatDayLabel(task.dueDate, today)
  return [day.charAt(0).toUpperCase() + day.slice(1), time].filter(Boolean).join(', ')
})
const address = computed(() => props.task?.location?.address ?? props.task?.client?.address ?? null)
const call = computed(() => phoneHref(props.task?.client?.phone))
const directions = computed(() => directionsHref(address.value, isAndroid))

const moveOptions = computed(() => [
  { label: 'Azi', day: today },
  { label: 'Mâine', day: addDays(today, 1) },
  { label: 'Peste o săptămână', day: addDays(today, 7) }
].filter(option => option.day !== props.task?.dueDate))

async function move(day: string) {
  if (!props.task || !day) return
  await moveTo(props.task, day)
  moving.value = false
}
</script>

<template>
  <UDrawer
    v-model:open="open"
    :direction="compact ? 'bottom' : 'right'"
    :handle="compact"
    :title="heading"
    :description="when"
    :ui="{
      content: compact ? '' : 'w-[26rem]',
      container: compact ? '' : 'pt-6',
      title: 'font-display text-2xl font-bold leading-tight',
      description: 'text-base text-default'
    }"
  >
    <template v-if="task" #body>
      <p v-if="due?.overdue || (due && due.color === 'warning' && due.label !== 'Azi')" class="mb-4 font-semibold" :class="due.overdue ? 'text-error' : 'text-warning'">
        {{ due.overdue ? due.label : `Încă în termen, ${due.label}` }}
      </p>

      <div v-if="call || directions" class="grid gap-2" :class="call && directions ? 'grid-cols-2' : ''">
        <UButton
          v-if="call"
          :to="call"
          icon="i-lucide-phone"
          label="Sună"
          color="primary"
          variant="soft"
          size="xl"
          block
        />
        <UButton
          v-if="directions"
          :to="directions"
          target="_blank"
          icon="i-lucide-navigation"
          label="Navighează"
          color="primary"
          variant="soft"
          size="xl"
          block
        />
      </div>

      <dl class="mt-4 space-y-3">
        <div v-if="heading !== task.title && !isPlainVisit(task)">
          <dt class="text-sm text-muted">
            Ce ai de făcut
          </dt>
          <dd class="text-highlighted">
            {{ task.title }}
          </dd>
        </div>
        <div v-if="heading !== task.client?.name && task.client">
          <dt class="text-sm text-muted">
            Client
          </dt>
          <dd class="text-highlighted">
            {{ task.client.name }}
          </dd>
        </div>
        <div v-if="address || task.location">
          <dt class="text-sm text-muted">
            {{ task.location ? `Punct de lucru: ${task.location.name}` : 'Adresă' }}
          </dt>
          <dd v-if="address" class="select-text text-highlighted">
            {{ address }}
          </dd>
        </div>
        <div v-if="task.client?.contactPerson || task.client?.phone">
          <dt class="text-sm text-muted">
            Contact
          </dt>
          <dd class="select-text text-highlighted">
            {{ [task.client.contactPerson, task.client.phone].filter(Boolean).join(', ') }}
          </dd>
        </div>
        <div v-if="task.assignee?.id !== user?.id">
          <dt class="text-sm text-muted">
            Se ocupă
          </dt>
          <dd class="text-highlighted">
            {{ task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : 'Nimeni încă' }}
          </dd>
        </div>
        <div v-if="task.description">
          <dt class="text-sm text-muted">
            Descriere
          </dt>
          <dd class="whitespace-pre-line text-highlighted">
            {{ task.description }}
          </dd>
        </div>
        <div v-if="task.notes">
          <dt class="text-sm text-muted">
            Observații
          </dt>
          <dd class="whitespace-pre-line text-highlighted">
            {{ task.notes }}
          </dd>
        </div>
        <div v-if="isVisit && task.status === 'DONE'">
          <dt class="text-sm text-muted">
            Fișe
          </dt>
          <dd :class="task.sheetsCompleted ? 'text-success' : 'text-warning'" class="font-semibold">
            {{ task.sheetsCompleted ? 'Completate' : 'De confirmat' }}
          </dd>
        </div>
      </dl>

      <label v-if="isVisit && isOpen && task.client" class="mt-5 flex items-center justify-between gap-4 rounded-xl bg-elevated px-4 py-3">
        <span>
          <span class="block font-semibold text-highlighted">Confirmat cu clientul</span>
          <span class="block text-sm text-muted">Pornește după ce ați stabilit ziua</span>
        </span>
        <USwitch
          :model-value="task.clientConfirmed"
          :loading="pending === 'confirm'"
          size="xl"
          color="success"
          @update:model-value="setConfirmed(task, $event)"
        />
      </label>

      <div v-if="moving" class="mt-4 rounded-xl bg-elevated p-4">
        <p class="font-semibold text-highlighted">
          Pe ce zi o muți?
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton
            v-for="option in moveOptions"
            :key="option.day"
            :label="option.label"
            color="neutral"
            variant="outline"
            :disabled="pending !== null"
            @click="move(option.day)"
          />
        </div>
        <UFormField label="Altă zi" class="mt-3">
          <div class="flex gap-2">
            <UInput
              v-model="otherDay"
              type="date"
              class="min-w-0 flex-1"
              :disabled="pending !== null"
            />
            <UButton
              label="Mută"
              :disabled="!otherDay || otherDay === task.dueDate || pending !== null"
              @click="move(otherDay)"
            />
          </div>
        </UFormField>
      </div>
    </template>

    <template v-if="task" #footer>
      <UButton
        v-if="isOpen"
        icon="i-lucide-check"
        :label="isVisit ? 'Am făcut deplasarea' : 'Am făcut activitatea'"
        color="success"
        size="xl"
        block
        class="py-3.5 text-lg"
        :loading="busy"
        @click="emit('toggle')"
      />
      <UButton
        v-else-if="task.status === 'DONE'"
        icon="i-lucide-undo-2"
        label="Nu e gata, redeschide"
        color="neutral"
        variant="outline"
        size="xl"
        block
        :loading="busy"
        @click="emit('toggle')"
      />
      <div class="grid gap-2" :class="isOpen ? 'grid-cols-2' : ''">
        <UButton
          v-if="isOpen"
          icon="i-lucide-calendar-days"
          label="Mută ziua"
          color="neutral"
          variant="ghost"
          size="lg"
          block
          :aria-expanded="moving"
          @click="moving = !moving"
        />
        <UButton
          icon="i-lucide-pencil"
          label="Modifică"
          color="neutral"
          variant="ghost"
          size="lg"
          block
          @click="emit('edit')"
        />
      </div>
    </template>
  </UDrawer>
</template>
