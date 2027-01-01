<script setup lang="ts">
import type { TaskDto } from '@alconst/shared'
import { isOpenTask } from '@alconst/shared'

/** Bifa unei activități. Zona de atins este mai mare decât cercul desenat. */
const props = defineProps<{ task: TaskDto, overdue?: boolean, busy?: boolean }>()
defineEmits<{ toggle: [] }>()

const open = computed(() => isOpenTask(props.task.status))
const name = computed(() => taskHeading(props.task))
</script>

<template>
  <button
    type="button"
    class="relative flex size-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors before:absolute before:-inset-2 before:content-['']"
    :class="[
      task.status === 'DONE'
        ? 'stamp border-success bg-success text-white'
        : task.status === 'CANCELLED'
          ? 'border-accented bg-elevated text-muted'
          : overdue
            ? 'border-error bg-default text-transparent hover:text-error'
            : 'border-primary bg-default text-transparent hover:text-primary',
      busy ? 'animate-pulse' : ''
    ]"
    :disabled="busy || task.status === 'CANCELLED'"
    :aria-label="open ? `Marchează „${name}” ca făcut` : `Redeschide „${name}”`"
    @click="$emit('toggle')"
  >
    <UIcon :name="task.status === 'CANCELLED' ? 'i-lucide-x' : 'i-lucide-check'" class="size-5" />
  </button>
</template>
