import type { TaskDto } from '@alconst/shared'

/** Modificări rapide ale unei activități, fără formular: confirmarea cu clientul, mutarea zilei. */
export function useTaskActions(onDone: (task: TaskDto) => unknown) {
  const api = useApi()
  const toast = useToast()
  const pending = ref<'confirm' | 'move' | null>(null)

  async function patch(task: TaskDto, kind: 'confirm' | 'move', body: Record<string, unknown>, title?: string) {
    pending.value = kind
    try {
      const saved = await api<TaskDto>(`/tasks/${task.id}`, { method: 'PATCH', body })
      // Confirmarea se vede pe loc, în comutator; doar mutarea are nevoie de un mesaj.
      if (title) toast.add({ title, description: saved.client?.name ?? saved.title, color: 'success', icon: 'i-lucide-check' })
      await onDone(saved)
    } catch (error) {
      toast.add({ title: 'Nu s-a putut salva', description: apiErrorMessage(error), color: 'error', icon: 'i-lucide-circle-alert' })
    } finally {
      pending.value = null
    }
  }

  const setConfirmed = (task: TaskDto, clientConfirmed: boolean) =>
    patch(task, 'confirm', { clientConfirmed })

  const moveTo = (task: TaskDto, dueDate: string) =>
    patch(task, 'move', { dueDate }, `Mutată pe ${formatDayLabel(dueDate, todayLocal())}`)

  return { pending, setConfirmed, moveTo }
}
