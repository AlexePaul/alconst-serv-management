import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanyLookupService, fiscalPlace } from './company-lookup.service.js';

const company = {
  date_generale: {
    cui: 14399840,
    denumire: 'BRUTĂRIA  ŞTEFAN SRL',
    adresa: 'x',
    nrRegCom: 'J2002000372404',
  },
  inregistrare_scop_Tva: { scpTVA: true },
  stare_inactiv: { statusInactivi: false },
  adresa_sediu_social: {
    sdenumire_Strada: 'Şos. Virtuţii',
    snumar_Strada: '148',
    sdetalii_Adresa: '',
    sdenumire_Localitate: 'Sector 6 Mun. Bucureşti',
    sdenumire_Judet: 'MUNICIPIUL BUCUREŞTI',
  },
};

const respond = (body: unknown, status = 200) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('CompanyLookupService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('trimite doar cifrele și întoarce datele cu diacritice corecte', async () => {
    const fetchMock = respond({ found: [company], notFound: [] });
    vi.stubGlobal('fetch', fetchMock);
    await expect(new CompanyLookupService().find('RO14399840', '2027-01-01')).resolves.toEqual({
      cui: 'RO14399840',
      name: 'BRUTĂRIA ȘTEFAN SRL',
      address: 'Șos. Virtuții, nr. 148, Sector 6 Mun. București',
      tradeRegisterNumber: 'J2002000372404',
      city: 'Sector 6',
      county: 'București',
      isVatPayer: true,
      inactive: false,
      struckOff: false,
    });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.body).toBe('[{"cui":14399840,"data":"2027-01-01"}]');
  });

  it('scrie localitatea și județul cum le cere e-Factura', () => {
    const place = (sdenumire_Judet: string, sdenumire_Localitate: string) =>
      fiscalPlace({ adresa_sediu_social: { sdenumire_Judet, sdenumire_Localitate } });
    expect(place('CLUJ', 'Mun. Cluj-Napoca')).toEqual({ city: 'Cluj-Napoca', county: 'Cluj' });
    expect(place('CARAŞ-SEVERIN', 'Sat Brebu Com. Brebu')).toEqual({
      city: 'Sat Brebu Com. Brebu',
      county: 'Caraș-Severin',
    });
  });

  it('spune clar când CUI-ul nu există', async () => {
    vi.stubGlobal('fetch', respond({ found: [], notFound: [123] }, 404));
    await expect(new CompanyLookupService().find('123', '2027-01-01')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('nu blochează adăugarea când ANAF nu răspunde', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    await expect(new CompanyLookupService().find('123', '2027-01-01')).rejects.toMatchObject({
      status: 503,
    });
  });
});
