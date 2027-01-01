<script setup lang="ts">
import { ro } from '@nuxt/ui/locale'

const colorMode = useColorMode()

/** Ecran de telefon (bara de navigare de jos este vizibilă). */
const compact = useCompact()
onMounted(() => {
  const query = window.matchMedia('(max-width: 1023px)')
  compact.value = query.matches
  query.addEventListener('change', (event) => {
    compact.value = event.matches
  })
})

useHead({
  titleTemplate: title => (title && title !== 'Alconst Serv' ? `${title} · Alconst Serv` : 'Alconst Serv'),
  meta: [
    {
      key: 'theme-color',
      name: 'theme-color',
      content: computed(() => (colorMode.value === 'dark' ? '#0d1322' : '#e9edf5'))
    }
  ]
})
</script>

<template>
  <!-- Pe telefon, mesajele apar jos, deasupra barei de navigare, ca să nu acopere titlul paginii. -->
  <UApp
    :locale="ro"
    :toaster="{
      position: compact ? 'bottom-center' : 'top-right',
      // Un mesaj nou îl înlocuiește pe cel vechi: pe telefon, două ar acoperi formularul deschis.
      max: compact ? 1 : 3,
      duration: 3500,
      ui: { viewport: 'max-lg:bottom-[calc(5rem+env(safe-area-inset-bottom))]' }
    }"
  >
    <NuxtPwaManifest />
    <NuxtLoadingIndicator />
    <OfflineBanner />

    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
