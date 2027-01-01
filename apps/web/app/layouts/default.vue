<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const { user, isAdmin } = useAuth()
const route = useRoute()
const { enabled: billingEnabled } = useBillingStatus()
const { count: unread, startPolling } = useUnreadNotifications()

/** Cu o parolă temporară, singura pagină disponibilă este „Contul meu”: meniul nu se afișează. */
const locked = computed(() => user.value?.mustChangePassword === true)

startPolling(() => !locked.value)

const open = ref(false)

function close() {
  open.value = false
}

const unreadBadge = computed(() =>
  unread.value > 0 ? { label: unread.value > 99 ? '99+' : String(unread.value), color: 'error', variant: 'solid', size: 'sm' } as const : undefined
)

const mainItems = computed<NavigationMenuItem[]>(() => [
  { label: 'Azi', icon: 'i-lucide-route', to: '/', exact: true, onSelect: close },
  { label: 'De făcut', icon: 'i-lucide-list-checks', to: '/task-uri', onSelect: close },
  { label: 'Calendar', icon: 'i-lucide-calendar-days', to: '/calendar', onSelect: close },
  { label: 'Recurente', icon: 'i-lucide-repeat', to: '/obligatii', onSelect: close },
  { label: 'Clienți', icon: 'i-lucide-building-2', to: '/clienti', onSelect: close },
  // Cât timp SmartBill nu este legat, doar administratorii văd pagina: ei o pot porni.
  ...(billingEnabled.value || isAdmin.value ? [{ label: 'Facturi', icon: 'i-lucide-receipt-text', to: '/facturi', onSelect: close }] : []),
  { label: 'Documente', icon: 'i-lucide-folder-open', to: '/documente', onSelect: close },
  { label: 'Notificări', icon: 'i-lucide-bell', to: '/notificari', badge: unreadBadge.value, onSelect: close },
  { label: 'Ajutor', icon: 'i-lucide-circle-help', to: '/ajutor', onSelect: close }
])

const adminItems = computed<NavigationMenuItem[]>(() => [
  { label: 'Administrare', type: 'label' },
  { label: 'Servicii', icon: 'i-lucide-briefcase', to: '/servicii', onSelect: close },
  { label: 'Utilizatori', icon: 'i-lucide-user-cog', to: '/utilizatori', onSelect: close }
])

/** Pe telefon, cele mai folosite pagini sunt la un singur gest distanță, câte două în jurul lui „+”. */
const bottomItems = [
  { label: 'Azi', icon: 'i-lucide-route', to: '/', exact: true },
  { label: 'De făcut', icon: 'i-lucide-list-checks', to: '/task-uri' },
  { label: 'Calendar', icon: 'i-lucide-calendar-days', to: '/calendar' },
  { label: 'Clienți', icon: 'i-lucide-building-2', to: '/clienti' }
]
const addOpen = ref(false)

function isActive(item: { to: string, exact?: boolean }): boolean {
  return item.exact ? route.path === item.to : route.path === item.to || route.path.startsWith(`${item.to}/`)
}
</script>

<template>
  <UDashboardGroup unit="rem" :class="locked ? '' : 'max-lg:bottom-[calc(var(--app-tabbar)+env(safe-area-inset-bottom))]'">
    <UDashboardSidebar
      id="main"
      v-model:open="open"
      collapsible
      class="bg-default"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/"
          class="rounded-md"
          aria-label="Alconst Serv – pagina principală"
          @click="close"
        >
          <AppLogo :compact="collapsed" />
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          v-if="!locked"
          :collapsed="collapsed"
          :items="mainItems"
          orientation="vertical"
          tooltip
        />

        <UNavigationMenu
          v-if="isAdmin && !locked"
          :collapsed="collapsed"
          :items="adminItems"
          orientation="vertical"
          tooltip
          class="mt-4"
        />
      </template>

      <template #footer="{ collapsed }">
        <UserMenu :collapsed="collapsed" />
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>

  <nav
    v-if="!locked"
    class="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 bg-default px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
    aria-label="Navigare rapidă"
  >
    <template v-for="(item, index) in bottomItems" :key="item.to">
      <div v-if="index === 2" class="flex items-center justify-center">
        <button
          type="button"
          class="flex size-13 items-center justify-center rounded-full bg-primary text-inverted transition-transform active:scale-95"
          aria-label="Adaugă"
          aria-haspopup="dialog"
          @click="addOpen = true"
        >
          <UIcon name="i-lucide-plus" class="size-7" />
        </button>
      </div>
      <NuxtLink
        :to="item.to"
        class="flex h-(--app-tabbar) flex-col items-center justify-center gap-0.5 text-sm leading-none"
        :class="isActive(item) ? 'font-bold text-primary' : 'text-muted'"
        :aria-current="isActive(item) ? 'page' : undefined"
      >
        <span class="flex h-7 w-14 items-center justify-center rounded-full transition-colors" :class="isActive(item) ? 'bg-primary/12' : ''">
          <UIcon :name="item.icon" class="size-5.5" />
        </span>
        {{ item.label }}
      </NuxtLink>
    </template>
  </nav>

  <AddSheet v-if="!locked" v-model:open="addOpen" />
</template>
