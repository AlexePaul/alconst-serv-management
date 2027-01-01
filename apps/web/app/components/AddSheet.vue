<script setup lang="ts">
/** Butonul „+” din bara de jos: tot ce se poate adăuga, din orice pagină. */
const open = defineModel<boolean>('open', { default: false })
const { isAdmin } = useAuth()
const { settings: billing } = useBillingStatus()

const items = computed(() => [
  { label: 'Deplasare', hint: 'Mergi la un client, într-o zi anume', icon: 'i-lucide-car', to: '/task-uri?nou=deplasare' },
  { label: 'Altă activitate', hint: 'Un document de trimis, un telefon de dat', icon: 'i-lucide-clipboard-list', to: '/task-uri?nou=1' },
  { label: 'Ceva care se repetă', hint: 'O deplasare lunară, o instruire la 3 luni', icon: 'i-lucide-repeat', to: '/obligatii?nou=1' },
  ...(billing.value ? [{ label: 'Factură', hint: 'Completată din contract, emisă în SmartBill', icon: 'i-lucide-receipt-text', to: '/facturi?nou=1' }] : []),
  { label: 'Client nou', hint: 'Datele vin singure, după CUI', icon: 'i-lucide-building-2', to: '/clienti?nou=1' },
  ...(isAdmin.value ? [{ label: 'Utilizator nou', hint: 'Un cont pentru un coleg', icon: 'i-lucide-user-round-plus', to: '/utilizatori?nou=1' }] : [])
])
</script>

<template>
  <UDrawer
    v-model:open="open"
    title="Ce adaugi?"
    :ui="{ title: 'font-display text-2xl font-bold', description: 'sr-only' }"
    description="Alege ce vrei să adaugi"
  >
    <template #body>
      <ul class="-mx-2">
        <li v-for="item in items" :key="item.to">
          <NuxtLink
            :to="item.to"
            class="flex items-center gap-4 rounded-xl px-2 py-3 active:bg-elevated"
            @click="open = false"
          >
            <span class="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-inverted">
              <UIcon :name="item.icon" class="size-6" />
            </span>
            <span class="min-w-0">
              <span class="block text-lg font-semibold leading-snug text-highlighted">{{ item.label }}</span>
              <span class="block text-muted">{{ item.hint }}</span>
            </span>
          </NuxtLink>
        </li>
      </ul>
    </template>
  </UDrawer>
</template>
