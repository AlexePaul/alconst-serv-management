<script setup lang="ts">
/** În modul de probă se vede mereu că facturile nu sunt reale. */
const { isDemo } = useBillingStatus()
</script>

<template>
  <UAlert
    v-if="isDemo"
    color="warning"
    variant="subtle"
    icon="i-lucide-flask-conical"
    title="Mod de probă"
    description="Poți încerca orice: facturile de aici nu ajung în SmartBill, la client sau la ANAF."
  />
</template>
