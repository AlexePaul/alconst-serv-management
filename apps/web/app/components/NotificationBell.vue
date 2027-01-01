<script setup lang="ts">
/** Clopoțelul din bara de sus, pe telefon (pe calculator, notificările sunt în meniul lateral). */
const { count } = useUnreadNotifications()
</script>

<template>
  <NuxtLink
    to="/notificari"
    class="relative flex size-11 items-center justify-center rounded-full text-highlighted active:bg-elevated lg:hidden"
    :aria-label="count > 0 ? `Notificări, ${count} necitite` : 'Notificări'"
  >
    <UIcon name="i-lucide-bell" class="size-6" />
    <span
      v-if="count > 0"
      class="absolute right-0.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-error px-1 text-xs font-bold text-white"
      aria-hidden="true"
    >{{ count > 9 ? '9+' : count }}</span>
  </NuxtLink>
</template>
