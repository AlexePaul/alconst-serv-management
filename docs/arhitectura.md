# Arhitectură și decizii tehnice

Documentul explică structura aplicației și motivele din spatele alegerilor făcute în Etapa 1.

## Imagine de ansamblu

```
                    ┌──────────────────────────────────────────────┐
  Browser / PWA ──▶ │ Caddy (HTTPS, app.alconst-serv.ro)           │
                    │   /        → fișiere statice (SPA Nuxt)      │
                    │   /api/*   → API NestJS                      │
                    └───────────────┬──────────────────────────────┘
                                    │
                             ┌──────▼──────┐   job-uri    ┌───────────┐
                             │ API NestJS  │ ───────────▶ │  Worker   │
                             └──┬───────┬──┘   (BullMQ)   └─────┬─────┘
                                │       │                       │
                         ┌──────▼──┐ ┌──▼────┐            SMTP / (ulterior)
                         │Postgres │ │ Redis │            S3, LibreOffice
                         └─────────┘ └───────┘
```

Este un **modular monolith**: un singur API, un singur worker, o singură bază de date. Nu există
microservicii. Separarea este logică (module NestJS, pachete în monorepo), nu de infrastructură.

## Monorepo

| Pachet              | Rol                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/web`          | Interfața (Nuxt SPA). Nu accesează baza de date; vorbește doar cu `/api`.                            |
| `apps/api`          | REST API. Singurul loc în care se validează și se autorizează operațiunile.                          |
| `apps/worker`       | Procesează job-uri din Redis, în afara cererilor HTTP.                                               |
| `packages/database` | Schema Prisma, migrările, fabrica de client și generarea task-urilor – folosite de API și de worker. |
| `packages/shared`   | Contracte comune: DTO-uri, roluri, coduri de eroare, numele cozilor și payload-urile lor.            |

`packages/config` din propunerea inițială a fost omis: un singur `tsconfig.base.json` în rădăcină
este suficient deocamdată.

Gestionarul de pachete este **pnpm** (workspaces). Nu folosim Turborepo/Nx – la dimensiunea actuală
ar adăuga doar complexitate.

## Decizii

### Frontend: SPA, nu SSR

Aplicația este internă și complet în spatele autentificării, deci SEO și randarea pe server nu aduc
nimic. `ssr: false` + `nuxt generate` produce fișiere statice, servite direct de Caddy:

- nu există un proces Node pentru frontend în producție (mai puține lucruri care pot cădea);
- cookie-ul de sesiune nu trebuie retransmis între un server Nuxt și API;
- PWA-ul se configurează simplu.

### Interfața și API-ul: aceeași origine sau același domeniu

Adresa API-ului este o setare de build a interfeței (`NUXT_PUBLIC_API_BASE`):

- **aceeași origine** (`/api`): în dezvoltare, prin proxy-ul Nuxt, și la instalarea cu Docker
  Compose, prin Caddy;
- **origini diferite, același domeniu**: interfața pe Vercel, API-ul pe serverul propriu (de
  exemplu `stage.exemplu.ro` și `api-stage.exemplu.ro`). Vercel servește doar fișiere statice;
  cererile cu date merg din browser direct la API.

În ambele cazuri cookie-ul de sesiune rămâne `SameSite=Strict`, iar protecția CSRF este
verificarea antetului `Origin` față de `APP_URL`. În al doilea caz, API-ul permite prin CORS
exact originea interfeței și nimic altceva. Un domeniu complet diferit pentru interfață nu
funcționează: browserul nu ar trimite cookie-ul.

### Sesiuni în baza de date, nu JWT

Cookie-ul conține un token aleatoriu opac; baza de date păstrează doar hash-ul lui. Față de JWT:

- sesiunile se pot **revoca imediat** (logout, dezactivare cont, schimbare parolă);
- nu există secrete de semnare de gestionat și rotit;
- costul (o interogare pe cerere) este neglijabil pentru 3–5 utilizatori.

### Roluri: enum, nu tabel

Cerința actuală are două roluri fixe (Administrator, Angajat). Un enum `UserRole` este suficient și
se verifică printr-un decorator `@Roles(...)`. Dacă vor fi necesare permisiuni granulare, se poate
introduce un tabel `Role`/`Permission` fără a schimba modul în care rutele își declară cerințele.

### Prisma 7 (nu Prisma 8)

Pe npm, CLI-ul `prisma` are deja eticheta `latest` pe 8.0.0-rc, dar `@prisma/client` stabil este
7.x, iar Prisma 8 schimbă fundamental modelul de lucru (contract-first). Am fixat **7.10.1** –
versiunea stabilă, cu `schema.prisma` și migrări SQL clasice. Migrarea la 8 se poate evalua după
lansarea versiunii finale.

Clientul Prisma este generat în `packages/database/src/generated` (ignorat de Git) și compilat
împreună cu pachetul.

### NestJS 12 – ESM

NestJS 12 este exclusiv ESM, deci tot backend-ul folosește module ES (`"type": "module"`, importuri
relative cu extensia `.js`). Testele rulează pe Vitest, lint-ul pe oxlint – setările implicite ale
NestJS 12.

### Worker ca aplicație NestJS fără HTTP

Worker-ul folosește `NestFactory.createApplicationContext` și procesoare `@nestjs/bullmq`. Astfel
are aceeași structură (module, injecție de dependențe, configurare validată) ca API-ul, iar logica
viitoare – generarea documentelor, conversia PDF, notificările – se adaugă ca procesoare noi.

Contractul dintre API și worker (numele cozii și forma payload-ului) este definit o singură dată în
`packages/shared/src/queues.ts`.

### Erori API uniforme, în română

Toate erorile au forma `{ statusCode, code, message, fieldErrors? }`. `code` este stabil și folosit
de frontend pentru logică; `message` este în română și poate fi afișat direct utilizatorului.
Erorile de validare sunt returnate pe câmpuri și apar sub câmpul corespunzător din formular.

### Fără resurse externe în frontend

Fontul (Sofia Sans) și iconițele (Lucide) sunt incluse în build. Aplicația nu face nicio cerere către
servicii terțe (Google Fonts, API-ul Iconify etc.) – verificat automat în browser. Asta contează
pentru confidențialitate și permite o politică CSP strictă (`connect-src 'self'`).

## Modelul de date

| Tabel                      | Rol                                                                      |
| -------------------------- | ------------------------------------------------------------------------ |
| `users`                    | Utilizatori interni, rol, stare, hash-ul parolei                         |
| `sessions`                 | Sesiuni active (hash token, expirare, IP, user agent)                    |
| `password_reset_tokens`    | Token-uri de resetare, de unică folosință                                |
| `activity_logs`            | Jurnal de activitate (cine, ce, asupra cui, când)                        |
| `clients`                  | Companiile cliente, inclusiv numărul lor de angajați                     |
| `client_assignments`       | Responsabilii unui client (client ↔ utilizator intern)                   |
| `services`                 | Catalogul serviciilor oferite de firmă                                   |
| `client_services`          | Serviciile prestate unui client                                          |
| `locations`                | Punctele de lucru ale clienților                                         |
| `contracts`                | Contracte: perioadă, status                                              |
| `contract_fees`            | Tarifele unui contract: sumă + frecvență, opțional legate de un serviciu |
| `obligations`              | Activități recurente: frecvență, client, responsabil                     |
| `tasks`                    | Execuții concrete: termen, status, responsabil, observații               |
| `notifications`            | Notificările din aplicație, cu o cheie unică anti-duplicat               |
| `notification_settings`    | Preferințele de notificare ale fiecărui utilizator                       |
| `client_transfer_requests` | Cererile de predare a unui client între colegi și răspunsul la ele       |
| `document_folders`         | Dosarele din secțiunea de documente (pe client sau generale)             |
| `document_files`           | Fișierele încărcate: nume, tip, dimensiune, cheie de stocare, arhivare   |

Template-urile și documentele generate se adaugă odată cu partea a doua a Etapei 4.
Cheile primare sunt UUID v7 (ordonabile cronologic).

### Accesul la clienți

Regula este implementată într-un singur loc (`ClientAccessService`) și se aplică tuturor datelor
legate de un client – puncte de lucru, contracte:

- administratorii văd și modifică toți clienții și stabilesc responsabilii;
- un angajat vede și modifică doar clienții la care este responsabil; când adaugă un client,
  devine automat responsabilul lui;
- pentru clienții inaccesibili API-ul răspunde „nu există” (404), astfel încât un angajat să nu
  poată afla ce alți clienți are firma;
- un client arhivat rămâne vizibil responsabililor lui, cu toate datele (vezi mai jos).

### Arhivare în loc de ștergere

Clienții, punctele de lucru și contractele **nu se șterg**. API-ul nu are
rute de ștergere pentru ele, iar în baza de date relațiile către client sunt `ON DELETE RESTRICT`,
deci nicio intervenție directă nu poate șterge un client care are istoric.

| Entitate       | Cum iese din uz               | Ce se întâmplă                                                                                                                                                           |
| -------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Client         | Arhivare (`isActive = false`) | Dispare dintre clienții activi și din cifrele de pe pagina principală; rămâne accesibil responsabililor. Obligațiile lui sunt suspendate (vezi „Obligații și task-uri”). |
| Punct de lucru | Arhivare (`isActive = false`) | Nu mai poate fi ales pentru înregistrări noi; obligațiile și task-urile rămân legate de el.                                                                              |
| Contract       | Încheiere (`status = ENDED`)  | Rămâne cu tarifele lui; nu mai intră în venitul lunar estimat.                                                                                                           |
| Utilizator     | Dezactivare (din Etapa 1)     | Nu se mai poate autentifica; tot ce a făcut rămâne pe numele lui.                                                                                                        |

Arhivarea și reactivarea apar în jurnalul de activitate ca acțiuni distincte. Totul este
reversibil. Greșelile de introducere se corectează prin modificare, nu prin ștergere.

Ce se mai poate șterge, și de ce:

- un **serviciu** din catalog, doar dacă nu este folosit nicăieri;
- un **task creat manual și încă neînceput** (o greșeală de introducere); cele începute,
  finalizate sau anulate rămân ca istoric al activității;
- o **obligație**: definiția dispare, dar task-urile ei începute, finalizate sau anulate rămân.

Istoricul responsabilităților se păstrează în jurnalul de activitate (modificarea responsabililor
și predările de clienți, cu utilizatorii implicați) și pe task-uri (cine a fost responsabil, cine
a finalizat, cine a confirmat fișele).

### Persoane de contact

Fișa clientului are un contact principal (`contactPerson`, `phone`, `email`), folosit în liste și
pe activități. Celelalte persoane stau în `client_contacts`: un rol scris liber de utilizator
(„Administrator”, „Persoana care este mereu acolo”), nume, telefon, email și observații. Un contact
are nevoie de telefon sau de email. Spre deosebire de clienți și contracte, contactele se șterg
efectiv: nu poartă istoric.

### Confirmarea cu clientul

O deplasare cu client poate fi marcată „confirmat cu clientul” (`tasks.clientConfirmedAt`,
`clientConfirmedById`): cel care a stabilit ziua cu clientul o notează dintr-o apăsare. Confirmarea
privește o anumită programare, deci se șterge automat când se schimbă data, ora sau clientul.
Aplicația nu trimite nimic clientului; confirmarea prin link, pe email, este amânată (vezi
[roadmap.md](roadmap.md)).

### Numărul de angajați ai clienților

Aplicația **nu ține evidența persoanelor** angajate la clienți și nu stochează date personale
despre ele. Pentru fiecare client se păstrează doar numărul de angajați (`clients.employeeCount`)
și momentul ultimei confirmări (`employeeCountCheckedAt`).

- Numărul se completează în formularul clientului și se reconfirmă la finalizarea fiecărei
  deplasări: aplicația îl arată pe cel cunoscut, iar cel care a fost acolo îl schimbă dacă au
  fost angajări sau plecări.
- Un coleg care a preluat doar deplasarea poate raporta numărul fără a avea acces la restul
  datelor clientului.
- Fiecare schimbare apare în jurnalul de activitate, cu valoarea veche și cea nouă – acesta este
  istoricul numărului de angajați.

### Contracte și tarife

Clienții plătesc foarte diferit: lunar, săptămânal, la 3 luni, la deplasare sau combinat. De aceea
un contract nu are un singur „preț”, ci o listă de **tarife**, fiecare cu:

- o sumă (lei);
- o frecvență = unitate (`WEEK`, `MONTH`, `YEAR`, `VISIT`, `ONCE`) + interval
  (ex. `MONTH` + 3 = la 3 luni);
- opțional un serviciu din catalog și/sau o descriere liberă.

Exemplu: „400 lei lunar pentru SSM + 300 lei la 3 luni pentru verificare + 150 lei la fiecare
deplasare suplimentară” înseamnă trei tarife pe același contract.

Din tarifele recurente se calculează un **venit lunar estimat** (pe contract, pe client și total).
Tarifele „la deplasare” și cele unice nu intră în estimare, pentru că depind de câte deplasări au
loc. Din aceleași tarife se propun facturile lunii – vezi „Facturare prin SmartBill”.

### Facturare prin SmartBill

Facturile sunt emise de SmartBill; aplicația doar le cere și ține o copie a ceea ce a cerut
(`invoices`), ca să arate ce s-a facturat și ce s-a încasat. Numerotarea, PDF-ul, e-Factura și
emailul către client rămân ale SmartBill.

- **Moduri** (`SMARTBILL_MODE`): `off` (implicit; ecranele explică ce lipsește), `demo` (totul
  funcționează, dar nimic nu pleacă din aplicație – pentru încercat și arătat) și `live`. Facturile
  de probă sunt marcate (`isDemo`) și nu apar niciodată lângă cele reale; setările sunt separate.
- **„De facturat”**: pentru luna aleasă, câte o factură propusă de client, din tarifele
  contractelor active: cele recurente în lunile în care le vine rândul (numărate de la începutul
  contractului), cele „la deplasare” înmulțite cu deplasările finalizate în lună. Un contract
  dispare din listă când are o factură pe acea lună sau a fost sărit („Nu facturez luna aceasta”).
  Factura poate fi modificată înainte de emitere și se pot emite și facturi fără legătură cu
  contractul.
- **Fără facturi duble.** Interfața generează identificatorul facturii înainte de trimitere, deci
  o reîncercare nu emite a doua oară; emiterea ține un lacăt pe client; un contract nu poate avea
  două facturi pe aceeași lună. Un răspuns neclar de la SmartBill (timeout, eroare de rețea) nu
  este tratat nici ca reușită, nici ca eșec: factura rămâne „De verificat” până când un om se
  uită în SmartBill și spune dacă există. Doar un refuz clar șterge încercarea.
- **Corecții**: o factură emisă nu se modifică și nu se șterge din aplicație, se stornează.
  „E anulată deja în SmartBill” (doar administratori) scoate din socoteli o factură anulată acolo,
  fără să schimbe nimic în SmartBill.
- **Încasări**: se înregistrează din aplicație (transfer, card sau numerar cu chitanță emisă de
  SmartBill) și se citesc din SmartBill la deschiderea listei, ca să apară și ce a notat
  contabilitatea direct acolo.
- **Datele clientului**: localitatea, județul și calitatea de plătitor de TVA sunt cerute de
  e-Factura; se completează o singură dată din registrul ANAF, la prima factură.
- **Limita SmartBill** (30 de cereri la 10 secunde, cu blocare de 10 minute la depășire): cererile
  trec printr-o singură coadă, cu pauză între ele.
- **TVA**: administratorul alege cota din cele ale contului SmartBill și spune dacă tarifele din
  contracte o includ; totalul calculat de aplicație este verificat cu cel afișat înainte de emitere.

Frecvența deplasărilor (când mergem la client) nu ține de contract, ci de obligații și task-uri –
Etapa 3.

### Obligații și task-uri

O **obligație** descrie ce se repetă (ex. „deplasare la 2 săptămâni la clientul X”); un **task**
este o execuție concretă, cu termen și responsabil. Un task poate exista și fără obligație.

- **Frecvența** este unitate (`DAY`, `WEEK`, `MONTH`, `YEAR`) + interval, calculată mereu de la
  primul termen, deci fără derivă: o obligație lunară începută pe 31 cade pe 28/29 februarie și
  revine pe 31 în martie. Logica este pură, în `packages/shared`, și testată separat.
- **Termen flexibil** (implicit): o activitate recurentă ține de o **perioadă**, nu de o zi. Una
  lunară, la N luni sau anuală poate fi făcută oricând în luna calendaristică în care cade; una
  săptămânală sau la N săptămâni, oricând în săptămâna respectivă (luni–duminică). Data task-ului
  este doar ziua planificată – de regulă aceeași zi din lună – și poate fi mutată liber. Task-ul
  păstrează perioada (`periodStart`, `periodEnd`) și devine restant abia după ce au trecut atât
  data planificată, cât și sfârșitul perioadei. Opțiunea se poate dezactiva pe obligație, pentru
  termene exacte; frecvențele în zile nu au perioadă.
- **Lunile unei frecvențe** (la 2, 3, 4 sau 6 luni, anual) se aleg pe obligația fiecărui client:
  pentru „la 3 luni” – ianuarie/aprilie/iulie/octombrie, februarie/mai/august/noiembrie sau
  martie/iunie/septembrie/decembrie. Alegerea nu este un câmp separat: lunile sunt date de prima
  dată a obligației, iar formularul o mută în luna potrivită, începând cu luna curentă.
  Schimbarea lunilor mută deplasările viitoare; cele deja făcute rămân.
- O perioadă are cel mult un task al aceleiași obligații: dacă ziua din lună a obligației este
  mutată, luna deja făcută nu primește o a doua deplasare.
- **Generarea** creează task-urile cu termene în următoarele 60 de zile (`TASK_HORIZON_DAYS`).
  Rulează imediat la salvarea obligației (din API) și din oră în oră (din worker). Constrângerea
  de unicitate (obligație, apariție) din baza de date face imposibile duplicatele, chiar și la
  rulări simultane. Perioadele încheiate nu se generează retroactiv; perioada în curs da, chiar
  dacă data ei planificată a trecut.
- **Modificarea unei obligații** se propagă doar asupra task-urilor viitoare neîncepute. La
  schimbarea frecvenței sau a perioadei, task-urile ale căror termene nu mai fac parte din program
  sunt șterse, iar cele noi sunt generate; cele ale căror termene rămân în program sunt păstrate,
  cu reprogramările lor. Celelalte modificări se aplică pe loc, doar pentru câmpurile schimbate
  efectiv. Task-urile începute, finalizate sau anulate nu sunt atinse.
- **Dezactivarea** unei obligații și **arhivarea clientului** retrag task-urile viitoare
  neîncepute; reactivarea reia programul de azi încolo.
- Task-urile generate **nu se șterg, se anulează** – altfel următoarea generare le-ar recrea.
- Un task nu se finalizează niciodată automat. Generarea unui document (Etapa 4) și execuția
  activității sunt operațiuni distincte.
- **Deplasarea** este un tip de task (`VISIT`): mers la client și completarea fișelor. Nu conține
  nimic despre facturare – facturile se emit separat (vezi „Facturare prin SmartBill”) și nu
  corespund unu-la-unu cu deplasările.
- **Fișele**: aplicația ține doar evidența faptului că au fost completate (cine a confirmat și
  când), nu fișele propriu-zise. O deplasare poate fi finalizată și fără confirmare; rămâne atunci
  semnalată pe pagina principală și în filtrul „Deplasări fără fișe”.
- **Apariții sărite**: dacă un client este ratat într-o lună, apariția rămâne ca restanță. Când
  cineva bifează apariția următoare a aceleiași obligații, aplicația întreabă dacă și cea rămasă
  din urmă este făcută; un singur clic le finalizează pe amândouă. Nu se face nicio distincție
  între „a fost făcută atunci, dar nu a fost bifată” și „a fost recuperată acum”. Fiecare task
  își păstrează propria intrare în istoric.
- **Intervalul orar** (`startTime`–`endTime`, opțional) este o estimare a responsabilului, nu o
  programare fixă. Fiecare își organizează singur calendarul: mută deplasările pe altă zi sau la
  alte ore, iar aceste ajustări se păstrează când obligația este modificată fără legătură cu ele.

#### Cazuri-limită verificate prin teste

| Situație                                   | Comportament                                                                                                                                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker-ul este oprit câteva zile           | Nu se pierde nimic: task-urile sunt create cu 60 de zile în avans, deci termenele din perioada opririi există deja și apar ca restanțe. La repornire se completează orizontul, iar reamintirile ratate sunt create o singură dată. |
| Se schimbă frecvența unei obligații active | Rămân task-urile ale căror termene coincid cu noul program (cu ora, reprogramarea sau preluarea de pe ele); celelalte task-uri viitoare neîncepute sunt înlocuite.                                                                 |
| Obligația este dezactivată                 | Task-urile viitoare neîncepute dispar; restanțele și cele începute, finalizate sau anulate rămân. Worker-ul nu le recreează.                                                                                                       |
| Se schimbă responsabilul                   | Noul responsabil primește task-urile neîncepute ale celui vechi. Un task preluat de un coleg pentru o singură deplasare rămâne la acel coleg; cele începute rămân la cine le-a început.                                            |
| Schimbarea orei de vară/iarnă              | Termenele sunt date calendaristice, fără oră, calculate în UTC; „azi” se stabilește în fusul orar al firmei. Ziua de 23 și cea de 25 de ore au fiecare exact un termen, o reamintire și un rezumat.                                |
| Un task generat este anulat manual         | Apariția rămâne ocupată de task-ul anulat, deci nu este regenerată de nicio operațiune ulterioară.                                                                                                                                 |
| Rulări simultane (API + worker)            | Constrângerea de unicitate împiedică duplicatele; în plus, generarea și modificările iau același blocaj pe rândul obligației, deci o generare nu poate folosi date depășite.                                                       |

Limite cunoscute, acceptate deocamdată:

- Dacă worker-ul stă oprit **mai mult decât orizontul de generare** (60 de zile), termenele care
  ar fi intrat în orizont și au și trecut în acest timp nu mai sunt create. Remediul potrivit este
  monitorizarea worker-ului (Etapa 5), nu generarea retroactivă.
- La schimbarea frecvenței, un task **început** pe vechiul program rămâne, chiar dacă noul program
  are un termen apropiat – aplicația nu ghicește că ar fi „același” task.
- Reprogramarea de pe un task viitor se pierde dacă termenul lui inițial nu mai face parte din
  noul program.

### Preluarea unui client de către alt coleg

- **Pentru o singură deplasare**: se schimbă responsabilul task-ului. Colegul vede task-ul (marcat
  „Înlocuire”) împreună cu adresa, persoana de contact și telefonul clientului – strictul necesar
  ca să ajungă acolo – dar nu primește acces la restul datelor clientului.
- **Definitiv**: responsabilitatea, obligațiile și task-urile deschise trec la noul responsabil;
  task-urile încheiate rămân în istoricul celui care le-a făcut. Predarea definitivă are loc doar:
  - **direct, de către un administrator**, între oricare doi utilizatori; sau
  - **cu acordul amândurora**: oricare dintre cei doi colegi trimite o cerere, iar transferul are
    loc abia după ce celălalt o acceptă. Cel care predă pornește cererea din pagina clientului;
    cel care preia o pornește dintr-un task pe care l-a executat deja pentru acel client (altfel
    nu are de unde ști că clientul există). Cererea poate fi refuzată sau retrasă, iar una
    depășită de situație (clientul a ajuns între timp la altcineva) se anulează singură.

### Notificări

Worker-ul rulează din oră în oră o sarcină idempotentă care:

1. generează task-urile lipsă din obligații;
2. creează reamintirile: cu N zile înainte de data planificată (N ales de fiecare utilizator),
   în ziua planificată și la restanță (în prima zi, apoi o dată la 7 zile). La termenele
   flexibile, depășirea datei planificate nu este restanță: se mai reamintește doar cu N zile
   înainte de sfârșitul perioadei și în ultima ei zi;
3. trimite, după ora 7, cel mult un email-rezumat pe zi celor care au reamintiri noi;
4. trimite pe telefon (Web Push), între 7:00 și 21:00, reamintirile noi – câte o singură
   notificare pe utilizator la fiecare rulare (o reamintire apare ca atare, mai multe ca rezumat);
   cele create noaptea așteaptă până dimineață;
5. șterge sesiunile și linkurile expirate;
6. își notează rularea (`worker_heartbeats`). Dacă nu mai există nicio rulare de 3 ore,
   administratorii văd o avertizare pe pagina principală – oprirea worker-ului nu trece neobservată.

Fiecare reamintire are o cheie care îi descrie motivul (tip, task, destinatar, termen), cu
constrângere de unicitate în baza de date. Rulările repetate nu pot produce notificări duplicate,
iar un task reprogramat primește reamintiri noi. Destinatarul este responsabilul task-ului; dacă
task-ul nu are responsabil sau contul acestuia a fost dezactivat, reamintirea ajunge la
responsabilii activi ai clientului, iar în lipsa lor la administratori. Astfel, după plecarea unui
coleg, termenele rămase pe numele lui nu trec neobservate.

Evenimentele – un task atribuit de altcineva, o cerere de predare a unui client, răspunsul la ea,
un transfer făcut de administrator – sunt anunțate imediat: în aplicație, cu toate detaliile, și
pe email, dacă destinatarul nu a oprit emailurile. Textul emailurilor este deliberat general
(„Un coleg vrea să îți predea un client”): titlurile task-urilor și numele clienților rămân în
aplicație și nu trec prin furnizorul de email.

**Notificări pe telefon (Web Push).** Fiecare dispozitiv pe care utilizatorul pornește
notificările („Contul meu” sau cardul de pe pagina principală) are un rând în
`push_subscriptions`. Evenimentele de mai sus ajung imediat și pe telefon, cu același text ca în
aplicație; reamintirile, prin rularea periodică. API-ul doar pune mesajul în coada `push`;
worker-ul îl trimite (biblioteca `web-push`) și șterge abonamentele pe care serviciul de push le
declară expirate. Mesajul conține și numărul de notificări necitite, afișat pe iconița aplicației.
Cheile VAPID se generează automat la prima utilizare și se păstrează în baza de date, deci nu
necesită configurare; schimbarea lor ar invalida abonamentele existente. Pe iPhone, notificările
funcționează doar pentru aplicația adăugată pe ecranul principal (iOS 16.4+), iar aplicația
explică pașii.

**Aplicația instalată (PWA).** Service worker-ul păstrează doar „carcasa” aplicației; datele vin
mereu de la server. La revenirea în aplicație după mai mult de un minut, datele afișate se
reîncarcă singure (pe iPhone aplicația instalată nu are buton de reîncărcare). O versiune nouă se
instalează la următoarea schimbare de pagină, nu în mijlocul unui formular, iar fără internet o
bandă galbenă avertizează că modificările nu se pot salva.

„Azi” se stabilește în fusul orar al firmei (`APP_TIMEZONE`, implicit `Europe/Bucharest`), atât în
API, cât și în worker și în interfață.

### Documente

Secțiunea de documente seamănă cu un spațiu de fișiere partajat: fiecare **client** are propria
secțiune, iar firma are una **generală**. În fiecare secțiune fișierele stau în dosare, pe oricâte
niveluri.

- **Acces**: secțiunea unui client urmează regulile clientului (responsabilii lui și
  administratorii); secțiunea generală este comună tuturor utilizatorilor. Dosarele și fișierele
  nu pot fi mutate dintr-o secțiune în alta.
- **Stocare**: conținutul fișierelor stă într-un spațiu de stocare separat de baza de date – pe
  disc (`FILES_STORAGE=local`) sau în Amazon S3 (`FILES_STORAGE=s3`, prin rolul IAM al instanței).
  Baza de date păstrează doar descrierea fișierului. Cheia de stocare este generată de aplicație
  (`<secțiune>/<uuid>`) și nu conține nimic din numele fișierului.
- **Fără adrese publice**: încărcarea și descărcarea trec prin API, autentificate și autorizate.
  API-ul citește fișierul din stocare și îl trimite mai departe; browserul nu primește niciodată o
  adresă directă către stocare.
- **Încărcare**: fișierul este trimis ca atare (`application/octet-stream`), cu numele și
  destinația în URL. Formularele HTML (`multipart`) nu sunt acceptate nici aici, deci protecția
  CSRF a API-ului rămâne aceeași. Înainte de salvare se verifică numele, tipul (o listă de tipuri
  acceptate), dimensiunea (`MAX_UPLOAD_MB`, implicit 25) și faptul că primii octeți corespund
  extensiei – un executabil redenumit „.pdf” este respins.
- **Descărcare**: întotdeauna ca atașament, cu tipul stabilit de server după extensie. Conținutul
  încărcat nu este afișat niciodată în originea aplicației.
- **Fără ștergere**: fișierele se arhivează și pot fi restaurate; un dosar poate fi șters doar dacă
  este complet gol. Încărcările, redenumirile, mutările și arhivările apar în jurnalul de
  activitate.

### Căutare

Clienții, obligațiile și task-urile au o coloană `searchText` – textul relevant, fără diacritice și cu litere
mici – actualizată la fiecare salvare. Căutarea normalizează la fel termenul introdus, deci
„stefan” găsește „Ștefan”. Soluția nu depinde de extensii PostgreSQL și poate primi ulterior un
index trigram dacă volumul o cere.

## Extensii viitoare: ce permite modelul actual

Niciuna dintre extensiile de mai jos nu este implementată. Analiza arată doar că se pot adăuga
fără restructurarea a ceea ce există – prin tabele și coloane noi.

### Planificarea automată a programului de lucru

Un modul separat ar propune fiecărui coleg un program (ordinea și orele deplasărilor) și ar
scrie în task-uri doar după acceptarea propunerii, prin aceeași operațiune de modificare folosită
azi – cu istoricul de modificări păstrat.

| Necesar pentru planificare                 | Stare în modelul actual                                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Ce trebuie făcut, de cine, până când       | Există: task (tip, responsabil, termen, prioritate, status).                                                                      |
| Frecvențe                                  | Există: obligații; apariția inițială (`occurrenceDate`) este separată de termenul curent, deci reprogramarea nu strică recurența. |
| Interval orar pe zi                        | Există: `startTime`/`endTime` pe task, ajustabile manual.                                                                         |
| Adrese                                     | Există ca text: adresa clientului și a punctelor de lucru. Lipsesc coordonatele (două coloane noi pe `locations` și `clients`).   |
| Durata estimată a unei deplasări           | Se deduce doar când sunt completate ambele ore. De adăugat o durată estimată pe obligație și pe task.                             |
| Termen-limită separat de ziua planificată  | Acum există o singură dată (`dueDate`). De adăugat o dată planificată sau o fereastră permisă.                                    |
| Program de lucru, disponibilitate, blocaje | Lipsesc: tabele noi per utilizator (program săptămânal, intervale blocate).                                                       |
| Task-uri care nu pot fi mutate             | Lipsește: un marcaj pe task.                                                                                                      |
| Timpi de deplasare                         | Lipsesc: serviciu de rutare și un tabel de cache între perechi de adrese.                                                         |
| Propuneri care nu suprascriu calendarul    | Lipsesc: tabele pentru propunere și elementele ei, cu acceptare/modificare.                                                       |

De hotărât înainte de implementare: un serviciu extern de rutare (de exemplu Google Maps Routes
API) ar primi adresele clienților, deci are nevoie de aprobare explicită, conform regulii privind
datele trimise în afara aplicației; alternativa este un motor de rutare găzduit pe serverul
propriu.

## Convenții

- **Limbă**: interfața și mesajele către utilizator sunt în română; identificatorii din cod sunt în
  engleză; comentariile explică „de ce”, în română.
- **Validare**: pe frontend (zod, pentru feedback imediat) și pe backend (class-validator, sursa
  de adevăr). Regulile comune – de exemplu lungimea parolei – sunt în `packages/shared`.
- **Autorizare**: toate rutele cer autentificare implicit; excepțiile se marchează explicit cu
  `@Public()`. Verificările din frontend sunt doar pentru UX.
- **Audit**: orice operațiune care modifică date importante scrie în `activity_logs`.
