import { randomUUID } from 'node:crypto';
import { addMonths, type DueMonthDto, startOfMonth, todayIn } from '@alconst/shared';
import type { LiveSmartbillGateway } from '../src/billing/live-smartbill.gateway.js';
import { SmartbillGateway } from '../src/billing/smartbill.gateway.js';
import { CompanyLookupService } from '../src/clients/company-lookup.service.js';
import { FakeSmartbill } from './fake-smartbill.js';
import { createTestApp, ORIGIN, type TestApp } from './test-app.js';

describe('Facturarea prin SmartBill (e2e)', () => {
  const smartbill = new FakeSmartbill();
  let t: TestApp;
  let admin: string;
  let ana: string;
  let dan: string;
  let clientId: string;
  let contractId: string;
  let lookups = 0;
  const today = todayIn('Europe/Bucharest');
  const month = startOfMonth(today);

  beforeAll(async () => {
    Object.assign(process.env, {
      SMARTBILL_MODE: 'live',
      SMARTBILL_BASE_URL: await smartbill.start(),
      SMARTBILL_EMAIL: 'cont@test.ro',
      SMARTBILL_TOKEN: 'token-de-test',
      SMARTBILL_CIF: 'RO111',
    });
    t = await createTestApp();
    (t.app.get(SmartbillGateway) as LiveSmartbillGateway).minIntervalMs = 0;
    t.app.get(CompanyLookupService).find = (cui) => {
      lookups++;
      return Promise.resolve({
        cui: `RO${cui.replace(/\D/g, '')}`,
        name: 'Oricare',
        address: 'Str. Lungă, nr. 1',
        tradeRegisterNumber: 'J2020000001123',
        city: 'Cluj-Napoca',
        county: 'Cluj',
        isVatPayer: true,
        inactive: false,
        struckOff: false,
      });
    };
  });
  afterAll(async () => {
    await t.close();
    await smartbill.stop();
  });

  const post = (url: string, cookie: string, body: object = {}) =>
    t.http().post(url).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const put = (url: string, cookie: string, body: object) =>
    t.http().put(url).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const get = (url: string, cookie: string) => t.http().get(url).set('Cookie', cookie);

  const SETTINGS = {
    invoiceSeries: 'ALC',
    receiptSeries: 'CH',
    tax: { name: 'Normala', percentage: 21 },
    pricesIncludeTax: false,
    dueDays: 15,
    unitName: 'buc',
    emailByDefault: false,
  };

  beforeEach(async () => {
    await t.reset();
    smartbill.reset();
    lookups = 0;
    await t.createUser({ email: 'admin@test.ro' });
    await t.createUser({ email: 'ana@test.ro', role: 'EMPLOYEE' });
    await t.createUser({ email: 'dan@test.ro', role: 'EMPLOYEE' });
    [admin, ana, dan] = [
      await t.login('admin@test.ro'),
      await t.login('ana@test.ro'),
      await t.login('dan@test.ro'),
    ];
    await put('/api/billing/settings', admin, SETTINGS).expect(200);
    clientId = (
      await post('/api/clients', ana, {
        name: 'Brutăria Ștefan SRL',
        cui: '12345678',
        email: 'contact@brutaria.ro',
      }).expect(201)
    ).body.id;
    contractId = (
      await post('/api/contracts', ana, {
        clientId,
        number: '12/2026',
        startDate: addMonths(month, -6),
        fees: [
          { description: 'Abonament SSM', amount: 200, frequencyUnit: 'MONTH' },
          { description: 'Verificare', amount: 90, frequencyUnit: 'MONTH', frequencyInterval: 4 },
        ],
      }).expect(201)
    ).body.id;
  });

  const due = async (cookie = ana): Promise<DueMonthDto> =>
    (await get(`/api/billing/due?month=${month}`, cookie).expect(200)).body;
  const invoiceBody = (overrides: object = {}) => ({
    id: randomUUID(),
    clientId,
    period: month,
    contractIds: [contractId],
    issueDate: today,
    dueDate: today,
    mentions: 'Contract nr. 12/2026',
    lines: [{ name: 'Abonament SSM', quantity: 1, unitPrice: 200 }],
    expectedTotal: 242,
    sendEmail: false,
    ...overrides,
  });
  const issue = async (overrides: object = {}) =>
    (await post('/api/invoices', ana, invoiceBody(overrides)).expect(201)).body.invoice;

  it('propune facturile lunii din contracte, doar pentru clienții fiecăruia', async () => {
    const result = await due();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      client: { id: clientId },
      contractIds: [contractId],
      mentions: 'Contract nr. 12/2026',
      total: 242,
    });
    // Tariful „la 4 luni” nu cade în luna a șaptea a contractului.
    expect(result.items[0]?.lines).toHaveLength(1);
    expect((await due(dan)).items).toHaveLength(0);
    expect((await due(admin)).items).toHaveLength(1);
  });

  it('deplasările se facturează o singură dată, chiar cu două contracte „la deplasare”', async () => {
    const visitFee = { description: 'Deplasare', amount: 150, frequencyUnit: 'VISIT' };
    for (const number of ['13/2026', '14/2026']) {
      await post('/api/contracts', ana, {
        clientId,
        number,
        startDate: addMonths(month, -2),
        fees: [visitFee],
      }).expect(201);
    }
    await t.prisma.db.task.create({
      data: {
        title: 'Deplasare',
        searchText: 'deplasare',
        kind: 'VISIT',
        status: 'DONE',
        dueDate: new Date(`${today}T00:00:00Z`),
        completedAt: new Date(`${today}T10:00:00Z`),
        clientId,
      },
    });
    const [item] = (await due()).items;
    expect(item?.lines.filter((line) => line.unitPrice === 150)).toMatchObject([{ quantity: 1 }]);
  });

  it('emite factura cu datele cerute de e-Factura și o scoate de la „De facturat”', async () => {
    const invoice = await issue({ sendEmail: true });
    expect(invoice).toMatchObject({
      series: 'ALC',
      number: '0101',
      total: 242,
      status: 'UNPAID',
      emailedTo: 'contact@brutaria.ro',
    });
    expect(smartbill.calls('/invoice/v2')[0]?.body).toMatchObject({
      companyVatCode: 'RO111',
      seriesName: 'ALC',
      isDraft: false,
      client: {
        name: 'Brutăria Ștefan SRL',
        vatCode: 'RO12345678',
        isTaxPayer: true,
        city: 'Cluj-Napoca',
        county: 'Cluj',
        country: 'Romania',
      },
      products: [{ quantity: 1, price: 200, taxName: 'Normala', taxPercentage: 21 }],
    });
    expect(smartbill.calls('/document/send')).toHaveLength(1);
    expect(smartbill.authorization).toBe(
      `Basic ${Buffer.from('cont@test.ro:token-de-test').toString('base64')}`,
    );
    expect((await due()).items).toHaveLength(0);

    // Datele de la ANAF rămân la client: a doua factură nu le mai cere.
    await issue({ period: null, contractIds: [] });
    expect(lookups).toBe(1);

    const pdf = await get(`/api/invoices/${invoice.id}/pdf`, ana).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('nu emite de două ori: aceeași cerere, doi colegi deodată, un total schimbat', async () => {
    const body = invoiceBody();
    const first = await post('/api/invoices', ana, body).expect(201);
    const again = await post('/api/invoices', ana, body).expect(201);
    expect(again.body.invoice.id).toBe(first.body.invoice.id);

    const other = addMonths(month, -1);
    const results = await Promise.all([
      post('/api/invoices', ana, invoiceBody({ period: other })),
      post('/api/invoices', admin, invoiceBody({ period: other })),
    ]);
    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([201, 409]);
    await post(
      '/api/invoices',
      ana,
      invoiceBody({ period: null, contractIds: [], expectedTotal: 200 }),
    ).expect(409);
    expect(smartbill.calls('/invoice/v2')).toHaveLength(2);
  });

  it('un refuz SmartBill nu lasă urme și se poate încerca din nou', async () => {
    smartbill.next = {
      status: 400,
      body: JSON.stringify({ errorText: 'Seria nu exista.<br/><div>ajutor</div>' }),
    };
    const body = invoiceBody();
    const refused = await post('/api/invoices', ana, body).expect(409);
    expect(refused.body.message).toBe('SmartBill: Seria nu exista.');
    await post('/api/invoices', ana, body).expect(201);
  });

  it('un răspuns neclar blochează reemiterea până când cineva verifică', async () => {
    smartbill.next = { status: 502, body: '<html>Bad gateway</html>', apply: true };
    const body = invoiceBody();
    await post('/api/invoices', ana, body).expect(409);
    await post('/api/invoices', ana, body).expect(409);
    await post('/api/invoices', ana, invoiceBody()).expect(409);
    expect(smartbill.calls('/invoice/v2')).toHaveLength(1);
    expect((await due()).items).toHaveLength(0);

    const list = (await get('/api/invoices?filter=check', ana).expect(200)).body;
    expect(list).toMatchObject({ checkCount: 1, items: [{ status: 'UNKNOWN', number: null }] });
    const url = `/api/invoices/${list.items[0].id}/resolve`;
    await post(url, ana, { exists: true, number: '0999' }).expect(409);
    const resolved = await post(url, ana, { exists: true, number: '0101' }).expect(200);
    expect(resolved.body.invoice).toMatchObject({ number: '0101', status: 'UNPAID' });
  });

  it('dacă factura neclară nu există în SmartBill, luna redevine de facturat', async () => {
    smartbill.next = { status: 500, body: '' };
    const body = invoiceBody();
    await post('/api/invoices', ana, body).expect(409);
    await post(`/api/invoices/${body.id}/resolve`, ana, { exists: false }).expect(200);
    expect((await due()).items).toHaveLength(1);
  });

  it('înregistrează încasări parțiale și nu acceptă mai mult decât restul', async () => {
    const invoice = await issue();
    const pay = (amount: number, method = 'TRANSFER', expectedPaid = 100) =>
      post(`/api/invoices/${invoice.id}/payments`, ana, {
        amount,
        method,
        date: today,
        expectedPaid,
      });
    expect((await pay(100, 'TRANSFER', 0).expect(201)).body).toMatchObject({
      paidAmount: 100,
      status: 'UNPAID',
    });
    // Aceeași cerere, trimisă din nou după un răspuns pierdut, nu se înregistrează a doua oară.
    await pay(100, 'TRANSFER', 0).expect(409);
    await pay(200).expect(409);
    expect((await pay(142, 'RECEIPT').expect(201)).body).toMatchObject({ status: 'PAID' });
    expect(smartbill.calls('/payment').map((call) => call.body)).toMatchObject([
      { type: 'Ordin plata', value: 100, isCash: false },
      { type: 'Chitanta', value: 142, isCash: true, seriesName: 'CH' },
    ]);
    await pay(1, 'TRANSFER', 242).expect(409);
  });

  it('o încasare cu răspuns neclar este recunoscută din situația SmartBill', async () => {
    const invoice = await issue();
    const body = { amount: 242, method: 'CARD', date: today, expectedPaid: 0 };
    smartbill.next = { status: 504, body: '' };
    await post(`/api/invoices/${invoice.id}/payments`, ana, body).expect(409);
    smartbill.next = { status: 504, body: '', apply: true };
    const paid = await post(`/api/invoices/${invoice.id}/payments`, ana, body).expect(201);
    expect(paid.body.status).toBe('PAID');
  });

  it('află singur încasările înregistrate direct în SmartBill', async () => {
    const invoice = await issue();
    smartbill.invoices.get('ALC 0101')!.paid = 242;
    expect((await post('/api/invoices/sync', ana).expect(200)).body).toEqual({ changed: 1 });
    expect((await get(`/api/invoices/${invoice.id}`, ana)).body.status).toBe('PAID');
    // Verificată acum: nu se mai întreabă din nou.
    expect((await post('/api/invoices/sync', ana)).body).toEqual({ changed: 0 });
    expect(smartbill.calls('/invoice/paymentstatus')).toHaveLength(1);
  });

  it('stornarea se face o singură dată și eliberează luna', async () => {
    const invoice = await issue();
    const storno = await post(`/api/invoices/${invoice.id}/reverse`, ana).expect(201);
    expect(storno.body).toMatchObject({ status: 'STORNO', total: -242, relatedLabel: 'ALC 0101' });
    expect((await get(`/api/invoices/${invoice.id}`, ana)).body).toMatchObject({
      status: 'REVERSED',
      relatedLabel: 'ALC 0102',
    });
    await post(`/api/invoices/${invoice.id}/reverse`, ana).expect(409);
    expect((await due()).items).toHaveLength(1);
    expect((await get('/api/invoices', ana)).body.unpaidAmount).toBe(0);
  });

  it('„Nu facturez luna aceasta” scoate clientul din listă și se poate anula', async () => {
    const skip = (skipped: boolean) => ({ month, contractIds: [contractId], skipped });
    await post('/api/billing/skip', dan, skip(true)).expect(404);
    await post('/api/billing/skip', ana, skip(true)).expect(204);
    expect(await due()).toMatchObject({ items: [], skipped: [{ client: { id: clientId } }] });
    await post('/api/billing/skip', ana, skip(false)).expect(204);
    expect((await due()).items).toHaveLength(1);
  });

  it('facturile și setările respectă drepturile', async () => {
    const invoice = await issue();
    await get(`/api/invoices/${invoice.id}`, dan).expect(404);
    await get(`/api/invoices/${invoice.id}/pdf`, dan).expect(404);
    await post(`/api/invoices/${invoice.id}/reverse`, dan).expect(404);
    await post('/api/invoices', dan, invoiceBody()).expect(404);
    await post(`/api/invoices/${invoice.id}/void`, ana).expect(403);
    await put('/api/billing/settings', ana, SETTINGS).expect(403);
    await put('/api/billing/settings', admin, { ...SETTINGS, invoiceSeries: 'X' }).expect(400);
    const voided = await post(`/api/invoices/${invoice.id}/void`, admin).expect(200);
    expect(voided.body.status).toBe('VOID');
    expect((await due()).items).toHaveLength(1);
  });
});
