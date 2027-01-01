<script setup lang="ts">
import type { TaskDto, TaskKind } from '@alconst/shared'

/**
 * Tot ce se poate deschide pornind de la o activitate: fișa ei, formularul și întrebarea de la
 * finalizare. Folosit de pagina „Azi”, de listă și de calendar.
 */
const props = defineProps<{ clientId?: string, clientName?: string }>()
const emit = defineEmits<{ changed: [] }>()

const sheetOpen = ref(false)
const formOpen = ref(false)
const selected = ref<TaskDto | null>(null)
// Formularul își ține propria activitate: fișa altei activități, deschisă peste el dintr-o
// notificare, nu trebuie să schimbe ce se salvează.
const editing = ref<TaskDto | null>(null)
const defaults = ref<{ dueDate?: string, kind?: TaskKind }>({})

const { toggle: toggleTask, busyId, dialogOpen, dialogTask, skipped } = useTaskCompletion(() => emit('changed'))

function show(task: TaskDto) {
  selected.value = task
  sheetOpen.value = true
}

function create(values: { dueDate?: string, kind?: TaskKind } = {}) {
  // Un formular deja deschis rămâne cum este; altfel ar salva peste altceva decât arată.
  if (formOpen.value) return
  editing.value = null
  defaults.value = values
  formOpen.value = true
}

function edit() {
  if (formOpen.value) return
  editing.value = selected.value
  sheetOpen.value = false
  formOpen.value = true
}

async function toggle(task: TaskDto) {
  await toggleTask(task)
  sheetOpen.value = false
}

function onSheetChanged(task: TaskDto) {
  selected.value = task
  emit('changed')
}

defineExpose({ show, create, toggle, busyId })
</script>

<template>
  <div class="contents">
    <TasksTaskSheet
      v-model:open="sheetOpen"
      :task="selected"
      :busy="busyId !== null"
      @toggle="selected && toggle(selected)"
      @edit="edit"
      @changed="onSheetChanged"
    />
    <TasksCompleteDialog
      v-model:open="dialogOpen"
      :task="dialogTask"
      :skipped="skipped"
      @done="emit('changed')"
    />
    <TasksTaskFormModal
      v-model:open="formOpen"
      :task="editing"
      :defaults="{ clientId: props.clientId, clientName: props.clientName, ...defaults }"
      @saved="emit('changed')"
      @deleted="emit('changed')"
    />
  </div>
</template>
