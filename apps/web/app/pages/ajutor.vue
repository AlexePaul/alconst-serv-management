<script setup lang="ts">
useHead({ title: 'Ajutor' })

/** Pașii de bază, în ordinea în care se folosesc. Fără termeni tehnici. */
const steps = [
  {
    icon: 'i-lucide-building-2',
    title: '1. Adaugă clienții',
    text: 'Apeși „+”, apoi „Client nou”. Scrii CUI-ul și apeși „Completează”: denumirea și adresa vin singure. Tot acolo spui cât de des mergi la el – lunar, la 3 luni – și în ce luni.',
    to: '/clienti?nou=1',
    action: 'Adaugă un client'
  },
  {
    icon: 'i-lucide-list-checks',
    title: '2. Vezi ce ai de făcut',
    text: 'Aplicația pune singură deplasările în lista „De făcut”, când le vine rândul. O deplasare lunară poate fi făcută în orice zi din luna ei; devine restanță doar dacă luna se încheie fără ea.',
    to: '/task-uri',
    action: 'Deschide „De făcut”'
  },
  {
    icon: 'i-lucide-circle-check-big',
    title: '3. Bifează când ai fost',
    text: 'Pe pagina „Azi” apeși „Am făcut deplasarea” sau cerculețul din stânga, în orice listă. Aplicația te întreabă câți angajați are acum clientul și dacă ai completat fișele. Dacă luna trecută a rămas nebifată, o poți bifa odată cu aceasta.'
  },
  {
    icon: 'i-lucide-calendar-days',
    title: '4. Mută ce nu se potrivește',
    text: 'Dacă într-o zi nu poți ajunge, deschizi activitatea și îi schimbi data. Tot acolo o poți da unui coleg, doar pentru acea dată. La „Calendar” vezi toată luna.',
    to: '/calendar',
    action: 'Deschide calendarul'
  },
  {
    icon: 'i-lucide-folder-open',
    title: '5. Păstrează documentele',
    text: 'La „Documente”, fiecare client are locul lui. Faci dosare și încarci fișiere – contracte, poze, PDF-uri. Nimic nu se șterge: ce nu mai trebuie se arhivează.',
    to: '/documente',
    action: 'Deschide documentele'
  }
]

const questions = [
  {
    q: 'Cum emit facturile lunii?',
    a: 'La „Facturi”, în „De facturat”, fiecare client apare cu factura gata completată din contract. Bifezi clienții și apeși „Emite”, sau atingi un client ca să vezi și să schimbi factura înainte. Dacă pe un client nu îl facturezi luna aceasta, apasă cele trei puncte și alege „Nu facturez luna aceasta”.'
  },
  {
    q: 'Am greșit o factură.',
    a: 'O factură emisă nu se mai modifică. Deschide-o din „Emise”, apasă „Altele” și alege „Stornează factura”. Clientul reapare la „De facturat” și îi emiți una corectă.'
  },
  {
    q: 'Clientul a plătit. Unde notez?',
    a: 'Deschide factura din „Emise” și apasă „S-a încasat”. Dacă plata a fost notată direct în SmartBill, apare singură și aici.'
  },
  {
    q: 'Ce înseamnă o factură „De verificat”?',
    a: 'SmartBill nu a răspuns clar, deci nu se știe dacă factura s-a emis. Intră în SmartBill, caută factura și spune în aplicație dacă există (cu numărul ei) sau nu. Așa nu ajunge nimeni cu două facturi.'
  },
  {
    q: 'Am vorbit cu clientul și am stabilit ziua. Unde notez?',
    a: 'Atinge deplasarea și pornește „Confirmat cu clientul” după ce ați stabilit ziua; dacă muți apoi data sau ora, confirmarea se șterge și o notezi din nou. Din același loc poți suna clientul, porni navigarea sau muta ziua.'
  },
  {
    q: 'Am greșit ceva. Pot strica datele?',
    a: 'Nu. Clienții și documentele nu se șterg, se arhivează și pot fi readuse. Orice modificare poate fi corectată.'
  },
  {
    q: 'Am bifat din greșeală o deplasare.',
    a: 'Apasă din nou pe bifă (o găsești la „De făcut”, cu filtrul „Finalizate”) și redevine de făcut.'
  },
  {
    q: 'Un client nu mai colaborează cu noi.',
    a: 'Deschide clientul, apasă cele trei puncte din dreapta sus și alege „Arhivează clientul”. Deplasările lui nu mai apar în listă.'
  },
  {
    q: 'Mi-am uitat parola.',
    a: 'Pe pagina de autentificare apasă „Ai uitat parola?” și primești un link pe email. Un administrator îți poate da și el o parolă nouă.'
  },
  {
    q: 'Cum pun aplicația pe telefon?',
    a: 'Pe iPhone: deschide adresa în Safari, apasă butonul de partajare (pătratul cu săgeata în sus) și alege „Adaugă pe ecranul principal”. Pe Android: în Chrome, apasă cele trei puncte din dreapta sus și alege „Adaugă pe ecranul de pornire” sau „Instalează aplicația”. Apare apoi ca o aplicație obișnuită.'
  },
  {
    q: 'Cum primesc notificări pe telefon?',
    a: 'Deschide aplicația de pe ecranul telefonului, intră la „Contul meu” și pornește „Notificări pe acest telefon”. Când telefonul întreabă, alege „Permite”. Primești imediat ce îți dau colegii de făcut, iar dimineața termenele zilei; noaptea nu ești deranjat.'
  },
  {
    q: 'Văd informații vechi în aplicație.',
    a: 'Aplicația se actualizează singură când revii în ea. Dacă tot vezi ceva vechi, închide aplicația și deschide-o din nou. Când nu ai internet, sus apare o bandă galbenă: ce modifici atunci nu se salvează.'
  }
]
</script>

<template>
  <UDashboardPanel id="help">
    <template #header>
      <UDashboardNavbar title="Ajutor">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-8">
        <header>
          <h1 class="text-2xl font-semibold text-highlighted">
            Cum se folosește aplicația
          </h1>
          <p class="mt-1 text-muted">
            Pe scurt: adaugi clienții o singură dată, iar aplicația îți amintește când trebuie să mergi la fiecare.
          </p>
        </header>

        <ol class="space-y-3">
          <li
            v-for="step in steps"
            :key="step.title"
            class="flex gap-4 rounded-lg border border-default bg-default p-4"
          >
            <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <UIcon :name="step.icon" class="size-5" />
            </span>
            <div class="min-w-0">
              <h2 class="font-semibold text-highlighted">
                {{ step.title }}
              </h2>
              <p class="mt-1 text-sm text-default">
                {{ step.text }}
              </p>
              <UButton
                v-if="step.to"
                :to="step.to"
                class="mt-2 -ml-2.5"
                variant="ghost"
                size="sm"
                trailing-icon="i-lucide-arrow-right"
                :label="step.action"
              />
            </div>
          </li>
        </ol>

        <section>
          <h2 class="mb-3 text-lg font-semibold text-highlighted">
            Întrebări frecvente
          </h2>
          <dl class="divide-y divide-default rounded-lg border border-default bg-default">
            <div v-for="item in questions" :key="item.q" class="p-4">
              <dt class="font-medium text-highlighted">
                {{ item.q }}
              </dt>
              <dd class="mt-1 text-sm text-default">
                {{ item.a }}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
