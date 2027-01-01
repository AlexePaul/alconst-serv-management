<script setup lang="ts">
useHead({ title: 'De făcut' })

const route = useRoute()
const router = useRouter()
const list = useTemplateRef('list')

// Linkurile din notificări (`?task=<id>`), acțiunile rapide (`?nou=1`, `?nou=deplasare`)
// și avertizarea de pe pagina principală (`?filtru=fise`).
// Butonul „+” poate fi apăsat și când pagina este deja deschisă, de aceea adresa este urmărită.
function handleQuery() {
  const { task, nou, filtru } = route.query
  if (typeof task === 'string') list.value?.openById(task)
  else if (nou !== undefined) list.value?.openCreate(nou === 'deplasare' ? 'VISIT' : 'GENERAL')
  if (filtru === 'fise') list.value?.showMissingSheets()
  if (task !== undefined || nou !== undefined || filtru !== undefined) router.replace({ query: {} })
}
onMounted(handleQuery)
watch(() => route.query, () => {
  if (route.path === '/task-uri') handleQuery()
})
</script>

<template>
  <UDashboardPanel id="tasks">
    <template #header>
      <UDashboardNavbar title="De făcut">
        <template #right>
          <UButton
            to="/calendar"
            color="neutral"
            variant="outline"
            icon="i-lucide-calendar-days"
            label="Calendar"
            class="hidden lg:inline-flex"
          />
          <UButton
            icon="i-lucide-plus"
            label="Adaugă activitate"
            class="hidden lg:inline-flex"
            @click="list?.openCreate()"
          />
          <NotificationBell />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-5xl">
        <TasksList ref="list" />
      </div>
    </template>
  </UDashboardPanel>
</template>
