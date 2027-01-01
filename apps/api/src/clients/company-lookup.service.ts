import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { API_ERROR_CODES, type CompanyLookupDto } from '@alconst/shared';
import { AppException } from '../common/app.exception.js';

/** Serviciul public ANAF cu datele firmelor; nu cere cont sau cheie. */
const ANAF_URL = 'https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva';
const TIMEOUT_MS = 8_000;

export interface AnafCompany {
  date_generale?: {
    cui?: number;
    denumire?: string;
    adresa?: string;
    nrRegCom?: string;
    stare_inregistrare?: string;
  };
  inregistrare_scop_Tva?: { scpTVA?: boolean };
  stare_inactiv?: { statusInactivi?: boolean; dataRadiere?: string };
  adresa_sediu_social?: {
    sdenumire_Strada?: string;
    snumar_Strada?: string;
    sdetalii_Adresa?: string;
    sdenumire_Localitate?: string;
    sdenumire_Judet?: string;
  };
}

/** ANAF scrie cu sedilă (ş, ţ); aplicația folosește literele corecte, cu virgulă. */
function clean(value: string | undefined): string {
  const letters: Record<string, string> = { ş: 'ș', ţ: 'ț', Ş: 'Ș', Ţ: 'Ț' };
  return (value ?? '')
    .replace(/[şţŞŢ]/g, (letter) => letters[letter] ?? letter)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sediul social, scris ca pe un plic: stradă, număr, detalii, localitate, județ. */
function formatAddress(company: AnafCompany): string | null {
  const office = company.adresa_sediu_social;
  const city = clean(office?.sdenumire_Localitate);
  const county = clean(office?.sdenumire_Judet);
  const number = clean(office?.snumar_Strada);
  const parts = [
    clean(office?.sdenumire_Strada),
    number ? `nr. ${number}` : '',
    clean(office?.sdetalii_Adresa),
    city,
    // La București, localitatea conține deja municipiul („Sector 6 Mun. București”).
    /bucure[șs]ti/i.test(city) ? '' : county,
  ].filter(Boolean);
  const address = parts.length > 0 ? parts.join(', ') : clean(company.date_generale?.adresa);
  return address ? address.slice(0, 500) : null;
}

/**
 * Localitatea și județul, în forma cerută de e-Factura: fără „Mun.”, iar la București sectorul
 * drept localitate („Sector 6 Mun. București” → „Sector 6”).
 */
export function fiscalPlace(company: AnafCompany): { city: string | null; county: string | null } {
  const city = clean(company.adresa_sediu_social?.sdenumire_Localitate);
  const county = clean(company.adresa_sediu_social?.sdenumire_Judet);
  if (/bucurești/i.test(county)) {
    const sector = /sector(?:ul)?\s*(\d)/i.exec(city)?.[1];
    return { city: sector ? `Sector ${sector}` : city || null, county: 'București' };
  }
  const titleCounty = county
    .toLocaleLowerCase('ro')
    .replace(/(^|[\s-])\p{L}/gu, (start) => start.toLocaleUpperCase('ro'));
  return {
    city: city.replace(/^(mun\.|municipiul|orș\.|orașul|oraș)\s+/i, '') || null,
    county: titleCounty || null,
  };
}

/** Completează datele unui client nou după CUI, ca să nu fie scrise de mână. */
@Injectable()
export class CompanyLookupService {
  private readonly logger = new Logger(CompanyLookupService.name);

  /** `cui` este deja normalizat și validat; către ANAF pleacă doar cifrele lui. */
  async find(cui: string, today: string): Promise<CompanyLookupDto> {
    const digits = Number(cui.replace(/^RO/, ''));
    let found: AnafCompany | undefined;
    try {
      const response = await fetch(ANAF_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([{ cui: digits, data: today }]),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // Pentru un CUI necunoscut, ANAF poate răspunde cu 404 și un corp JSON obișnuit.
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { found?: AnafCompany[] };
      found = body.found?.find((company) => company.date_generale?.cui === digits);
    } catch (error) {
      this.logger.warn(
        `Căutarea la ANAF nu a reușit: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        API_ERROR_CODES.INTERNAL_ERROR,
        'ANAF nu răspunde acum. Completează datele de mână.',
      );
    }

    const name = clean(found?.date_generale?.denumire);
    if (!found || !name) {
      throw AppException.notFound('ANAF nu cunoaște acest CUI. Verifică cifrele.');
    }
    const vatPayer = found.inregistrare_scop_Tva?.scpTVA === true;
    return {
      cui: `${vatPayer ? 'RO' : ''}${digits}`,
      name: name.slice(0, 200),
      address: formatAddress(found),
      tradeRegisterNumber: clean(found.date_generale?.nrRegCom).slice(0, 50) || null,
      ...fiscalPlace(found),
      isVatPayer: vatPayer,
      inactive: found.stare_inactiv?.statusInactivi === true,
      struckOff:
        clean(found.stare_inactiv?.dataRadiere) !== '' ||
        /RADIER/i.test(clean(found.date_generale?.stare_inregistrare)),
    };
  }
}
