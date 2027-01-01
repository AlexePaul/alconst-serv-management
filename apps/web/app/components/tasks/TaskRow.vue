<script setup lang="ts">
import type { TaskDto } from '@alconst/shared'
import { isOpenTask } from '@alconst/shared'

/** O activitate într-o listă: bifă, denumire, un rând de detalii și termenul. */
const props = defineProps<{
  task: TaskDto
  today: string
  /** Ascunde numele clientului (în pagina unui client este redundant). */
  hideClient?: boolean
  /** Ascunde termenul când este deja spus de titlul grupului sau de ziua aleasă. */
  hideDue?: boolean
  busy?: boolean
}>()

defineEmits<{ open: [], toggle: [] }>()

const { user } = useAuth()

const open = computed(() => isOpenTask(props.task.status))
const due = computed(() => taskDueInfo(props.task, props.today))
const clientFirst = computed(() => props.task.kind === 'VISIT' && props.task.client !== null && !props.hideClient)
const heading = computed(() => (clientFirst.value ? props.task.client!.name : props.task.title))

/** Un singur rând, doar cu ce nu se știe deja: responsabilul apare numai dacă este altcineva. */
const details = computed(() => {
  const { task } = props
  return [
    formatTimeRange(task.startTime, task.endTime),
    clientFirst.value && !isPlainVisit(task) ? task.title : null,
    !clientFirst.value && !props.hideClient ? task.client?.name : null,
    task.location?.name,
    task.assignee?.id === user.value?.id ? null : task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : 'Fără responsabil',
    open.value && task.obligation && props.hideClient ? taskPeriodLabel(task) : null
  ].filter(Boolean).join(', ')
})

const note = computed(() => {
  const { task } = props
  if (task.status === 'CANCELLED') return { text: 'Anulată', tone: 'text-muted', icon: 'i-lucide-ban' }
  if (task.status === 'DONE') {
    return task.kind === 'VISIT' && !task.sheetsCompleted
      ? { text: 'Fișe de confirmat', tone: 'text-warning', icon: 'i-lucide-clipboard-x' }
      : null
  }
  if (task.priority === 'HIGH') return { text: 'Prioritate ridicată', tone: 'text-error', icon: 'i-lucide-chevrons-up' }
  if (task.isCover) return { text: 'În locul unui coleg', tone: 'text-warning', icon: 'i-lucide-arrow-left-right' }
  if (task.kind === 'VISIT' && task.clientConfirmed) return { text: 'Confirmat cu clientul', tone: 'text-success', icon: 'i-lucide-phone-call' }
  if (task.status === 'IN_PROGRESS') return { text: 'În lucru', tone: 'text-primary', icon: 'i-lucide-loader' }
  return null
})
</script>

<template>
  <div class="flex items-center gap-3.5 px-4 transition-colors active:bg-elevated/60">
    <TasksTaskCheck
      :task="task"
      :overdue="due.overdue"
      :busy="busy"
      @toggle="$emit('toggle')"
    />

    <button type="button" class="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 text-left" @click="$emit('open')">
      <span class="min-w-0 flex-1">
        <span class="block break-words font-display text-lg font-semibold leading-snug" :class="open ? 'text-highlighted' : 'text-muted'">{{ heading }}</span>
        <span v-if="details" class="block truncate text-muted tabular-nums">{{ details }}</span>
        <span v-if="note" class="mt-0.5 flex items-center gap-1.5 text-sm font-medium" :class="note.tone">
          <UIcon :name="note.icon" class="size-4 shrink-0" />{{ note.text }}
        </span>
      </span>
      <span
        v-if="!hideDue"
        class="shrink-0 text-right text-sm"
        :class="due.overdue ? 'font-semibold text-error' : due.color === 'warning' ? 'font-semibold text-warning' : 'text-muted'"
      >{{ due.label }}</span>
    </button>
  </div>
</template>
