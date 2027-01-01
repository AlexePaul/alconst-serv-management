<script setup lang="ts">
import type { TaskDto } from '@alconst/shared'
import { isOpenTask } from '@alconst/shared'

/**
 * O oprire de pe traseul zilei. Cea la care se ajunge acum este desfășurată, cu tot ce trebuie
 * pentru a pleca: sună, navighează, am terminat.
 */
const props = defineProps<{
  task: TaskDto
  current: boolean
  first: boolean
  last: boolean
  showAssignee?: boolean
  busy?: boolean
}>()
const emit = defineEmits<{ open: [], toggle: [], changed: [] }>()

const { isAndroid } = useDeviceInfo()
const { pending, setConfirmed } = useTaskActions(() => emit('changed'))

const done = computed(() => !isOpenTask(props.task.status))
const heading = computed(() => taskHeading(props.task))
const address = computed(() => props.task.location?.address ?? props.task.client?.address ?? null)
const call = computed(() => phoneHref(props.task.client?.phone))
const directions = computed(() => directionsHref(address.value, isAndroid))
const subtitle = computed(() => [
  isPlainVisit(props.task) ? null : heading.value === props.task.title ? props.task.client?.name : props.task.title,
  props.current ? null : props.task.location?.name ?? address.value,
  props.showAssignee ? (props.task.assignee ? `${props.task.assignee.firstName} ${props.task.assignee.lastName}` : 'Fără responsabil') : null
].filter(Boolean).join(', '))
</script>

<template>
  <div class="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3.5">
    <!-- Linia traseului: plină până unde ai ajuns. -->
    <div class="relative flex justify-center" :class="current ? 'pt-5' : 'pt-3.5'">
      <span v-if="!first" class="absolute top-0 w-1 bg-primary/25" :class="[current ? 'h-5' : 'h-3.5', done || current ? 'bg-success!' : '']" />
      <span v-if="!last" class="absolute bottom-0 w-1 bg-primary/25" :class="[current ? 'top-13' : 'top-11', done ? 'bg-success!' : '']" />
      <TasksTaskCheck
        class="relative self-start"
        :task="task"
        :busy="busy"
        @toggle="emit('toggle')"
      />
    </div>

    <div v-if="current" class="my-1.5 overflow-hidden rounded-2xl bg-brand-600 text-white dark:bg-brand-700">
      <button type="button" class="block w-full px-4 pb-3 pt-3.5 text-left active:bg-black/10" @click="emit('open')">
        <span v-if="task.startTime" class="block font-display text-lg font-semibold text-sign-yellow-300 tabular-nums">{{ formatTimeRange(task.startTime, task.endTime) }}</span>
        <span class="block break-words font-display text-[1.75rem] font-extrabold leading-tight">{{ heading }}</span>
        <span v-if="subtitle" class="mt-0.5 block text-brand-100">{{ subtitle }}</span>
        <span v-if="address" class="mt-1 block leading-snug text-brand-100">{{ task.location ? `${task.location.name}, ${address}` : address }}</span>
      </button>

      <div v-if="call || directions" class="grid gap-px bg-white/15" :class="call && directions ? 'grid-cols-2' : ''">
        <a v-if="call" :href="call" class="flex min-h-13 items-center justify-center gap-2 bg-brand-600 font-semibold active:bg-brand-800 dark:bg-brand-700">
          <UIcon name="i-lucide-phone" class="size-5" />Sună
        </a>
        <a
          v-if="directions"
          :href="directions"
          target="_blank"
          rel="noopener"
          class="flex min-h-13 items-center justify-center gap-2 bg-brand-600 font-semibold active:bg-brand-800 dark:bg-brand-700"
        >
          <UIcon name="i-lucide-navigation" class="size-5" />Navighează
        </a>
      </div>

      <div class="space-y-2 p-3" :class="call || directions ? 'border-t border-white/15' : ''">
        <button
          type="button"
          class="flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-white text-lg font-bold text-brand-700 active:bg-brand-100"
          :disabled="busy"
          @click="emit('toggle')"
        >
          <UIcon name="i-lucide-check" class="size-6 text-sign-green-500" />
          {{ task.kind === 'VISIT' ? 'Am făcut deplasarea' : 'Am făcut activitatea' }}
        </button>
        <template v-if="task.kind === 'VISIT' && task.client">
          <p v-if="task.clientConfirmed" class="flex items-center justify-center gap-1.5 py-1 font-medium text-sign-green-200">
            <UIcon name="i-lucide-phone-call" class="size-4" />Confirmat cu clientul
          </p>
          <button
            v-else
            type="button"
            class="min-h-11 w-full rounded-xl font-medium text-brand-100 active:bg-black/10"
            :disabled="pending !== null"
            @click="setConfirmed(task, true)"
          >
            Am confirmat cu clientul
          </button>
        </template>
      </div>
    </div>

    <button
      v-else
      type="button"
      class="min-h-15 w-full rounded-xl py-3 text-left active:bg-default/60"
      @click="emit('open')"
    >
      <span class="flex items-baseline justify-between gap-3">
        <span class="min-w-0 break-words font-display text-xl font-bold leading-snug" :class="done ? 'text-muted' : 'text-highlighted'">{{ heading }}</span>
        <span v-if="done" class="shrink-0 font-medium text-success">Făcut</span>
        <span v-else-if="task.startTime" class="shrink-0 font-display text-lg font-semibold text-primary tabular-nums">{{ task.startTime }}</span>
      </span>
      <span v-if="subtitle && !done" class="block truncate text-muted">{{ subtitle }}</span>
      <span v-if="task.priority === 'HIGH' && !done" class="block font-medium text-error">Prioritate ridicată</span>
    </button>
  </div>
</template>
