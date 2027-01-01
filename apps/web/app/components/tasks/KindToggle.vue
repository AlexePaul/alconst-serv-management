<script setup lang="ts">
import type { TaskKind } from '@alconst/shared'

/** Deplasare sau altă activitate: prima alegere din formulare, la vedere, nu într-o listă. */
const kind = defineModel<TaskKind | undefined>('kind', { required: true })
const title = defineModel<string | undefined>('title', { required: true })

const VISIT_TITLE = TASK_KIND_LABELS.VISIT
const items = (['VISIT', 'GENERAL'] as const).map(value => ({ label: TASK_KIND_LABELS[value], value }))

/** O deplasare nu are nevoie de titlu: îl primește singură și poate fi schimbat din detalii. */
function choose(value: TaskKind) {
  if (value === 'VISIT' && !title.value?.trim()) title.value = VISIT_TITLE
  if (value === 'GENERAL' && title.value === VISIT_TITLE) title.value = ''
  kind.value = value
}
</script>

<template>
  <div class="grid grid-cols-2 gap-1 rounded-xl bg-elevated p-1" role="group" aria-label="Tipul activității">
    <button
      v-for="item in items"
      :key="item.value"
      type="button"
      class="flex min-h-11 items-center justify-center gap-2 rounded-lg font-semibold"
      :class="kind === item.value ? 'bg-primary text-inverted' : 'text-muted'"
      :aria-pressed="kind === item.value"
      @click="choose(item.value)"
    >
      <UIcon :name="TASK_KIND_ICONS[item.value]" class="size-5" />{{ item.label }}
    </button>
  </div>
</template>
