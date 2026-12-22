import { GrantStatus, Prisma, Sex } from '@prisma/client';
import { formatEthiopian, formatEthiopianShort, formatGregorian } from './ethiopian-date.util';

/** What the card needs from the database, nothing more. */
export const CARD_LICENCE_INCLUDE = {
  categories: { orderBy: { category: 'asc' } },
  driver: {
    select: {
      id: true,
      ndin: true,
      fullName: true,
      fullNameAm: true,
      dateOfBirth: true,
      sex: true,
      region: true,
      bloodGroup: true,
      photoRef: true,
      signatureRef: true,
      /** For the collection SMS / e-mail only; never printed. */
      phone: true,
      email: true,
    },
  },
} satisfies Prisma.LicenceInclude;

export type CardLicence = Prisma.LicenceGetPayload<{ include: typeof CARD_LICENCE_INCLUDE }>;

export interface CardDate {
  ec: string;
  gc: string;
}

export interface CardCategory {
  /** "B2" or "C1+E" (trailer endorsement). */
  code: string;
  /** Per-category dates (ISO/IEC 18013-1 fields 10 and 11), Ethiopian calendar dd/mm/yyyy. */
  issuedEc: string;
  expiresEc: string;
  codes: string[];
}

/** Plain, render-ready data for the printed card. No behaviour, no database. */
export interface CardData {
  specimen: boolean;
  /** ISO/IEC 18013-1 fields 1 and 2 (surname = father's + grandfather's name). */
  surnameEn: string;
  givenNamesEn: string;
  surnameAm: string;
  givenNamesAm: string;
  nameEn: string;
  nameAm: string;
  /** 3 */
  dateOfBirth: CardDate;
  sex: { en: string; am: string };
  /** 4a: this card's issue date. */
  issueDate: CardDate;
  /** 4b: latest expiry among the active categories. */
  expiryDate: CardDate | null;
  /** 4c */
  issuingAuthority: { en: string; am: string };
  /** 4d: national personal number. */
  ndin: string;
  /** 5 */
  licenceNumber: string;
  region: string;
  firstIssued: CardDate;
  bloodGroup: string;
  /** 9–12 */
  categories: CardCategory[];
  /** 12: legend of the codes printed on this card. */
  codesLegend: { code: string; description: string }[];
  serial: string;
  cardVersion: number;
  qrDataUrl: string;
  /** Holder photo (data URI) or null → silhouette (specimen only). */
  photoDataUri: string | null;
  /** Holder's captured signature (data URI) or null. Never a drawn or invented signature. */
  signatureDataUri: string | null;
}

export interface CardExtras {
  qrDataUrl: string;
  photoDataUri: string | null;
  signatureDataUri: string | null;
  issuingAuthority: { en: string; am: string };
  codeDefs: { code: string; description: string }[];
  serial: string;
  /** Card issue date (4a); the print time. */
  issuedAt: Date;
  specimen?: boolean;
}

export const DEFAULT_AUTHORITY = { en: 'Ministry of Logistics', am: 'የሎጂስቲክስ ሚኒስቴር' };

export function cardDate(date: Date): CardDate {
  return { ec: formatEthiopian(date), gc: formatGregorian(date) };
}

/** Ethiopian names: given name first, then father's and grandfather's names (printed as field 1). */
export function splitName(full: string | null | undefined): { given: string; surname: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { given: '', surname: '' };
  return { given: parts[0], surname: parts.slice(1).join(' ') };
}

/**
 * Licence → card data. Expects the statutory fields to be present (the print flow checks
 * readiness first); blanks are never invented.
 */
export function buildCardData(l: CardLicence, extras: CardExtras): CardData {
  const d = l.driver;
  const active = l.categories.filter((c) => c.status === GrantStatus.ACTIVE);
  const latest = active.reduce<Date | null>((m, c) => (!m || c.expiresAt > m ? c.expiresAt : m), null);
  const en = splitName(d.fullName);
  const am = splitName(d.fullNameAm);
  const usedCodes = new Set(active.flatMap((c) => c.codes));
  return {
    specimen: !!extras.specimen,
    surnameEn: en.surname,
    givenNamesEn: en.given,
    surnameAm: am.surname,
    givenNamesAm: am.given,
    nameEn: d.fullName,
    nameAm: d.fullNameAm?.trim() ?? '',
    dateOfBirth: cardDate(d.dateOfBirth),
    sex: d.sex === Sex.FEMALE ? { en: 'F', am: 'ሴት' } : { en: 'M', am: 'ወንድ' },
    issueDate: cardDate(extras.issuedAt),
    expiryDate: latest ? cardDate(latest) : null,
    issuingAuthority: extras.issuingAuthority,
    ndin: d.ndin,
    licenceNumber: l.licenceNumber,
    region: l.region ?? d.region ?? '',
    firstIssued: cardDate(l.firstIssuedAt),
    bloodGroup: d.bloodGroup?.trim() ?? '',
    categories: active.map((c) => ({
      code: `${c.category}${c.trailerEndorsement ? '+E' : ''}`,
      issuedEc: formatEthiopianShort(c.issuedAt),
      expiresEc: formatEthiopianShort(c.expiresAt),
      codes: c.codes,
    })),
    codesLegend: extras.codeDefs.filter((c) => usedCodes.has(c.code)).sort((a, b) => a.code.localeCompare(b.code)),
    serial: extras.serial,
    cardVersion: l.cardVersion,
    qrDataUrl: extras.qrDataUrl,
    photoDataUri: extras.photoDataUri,
    signatureDataUri: extras.signatureDataUri,
  };
}
