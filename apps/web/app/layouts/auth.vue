<template>
  <!-- Pe telefon: logo-ul sus, pe bleumarin, iar formularul urcă de jos, sub degetul mare. -->
  <div class="flex min-h-dvh flex-col bg-brand-600 pt-[env(safe-area-inset-top)] sm:items-center sm:justify-center sm:px-4 sm:py-10">
    <div class="flex flex-1 items-center gap-4 px-6 py-10 text-white sm:w-full sm:max-w-md sm:flex-none sm:px-0 sm:py-8">
      <img
        src="/logo-mark.png"
        alt=""
        width="96"
        height="96"
        class="size-16 shrink-0 rounded-2xl"
      >
      <div>
        <p class="font-display text-3xl font-extrabold leading-none">
          Alconst Serv
        </p>
        <p class="mt-1.5 text-brand-100">
          Aplicația echipei SSM și PSI
        </p>
      </div>
    </div>

    <div class="w-full rounded-t-[1.25rem] bg-default px-6 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-7 sm:max-w-md sm:rounded-2xl sm:p-8">
      <slot />
      <p class="mt-6 text-sm text-muted">
        Nu ai cont? Îl primești de la administratorul firmei.
      </p>
    </div>
  </div>
</template>
