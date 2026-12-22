import { GrantStatus, LicenceStatus } from '@prisma/client';

/**
 * Fields a licence card cannot be printed without. One list, used by the readiness endpoint,
 * the print queue and the print flow.
 */
export const CARD_READINESS_KEYS = ['photo', 'signature', 'fullNameAm', 'dateOfBirth', 'sex', 'ndin', 'activeCategory', 'licenceActive'] as const;
export type CardReadinessKey = (typeof CARD_READINESS_KEYS)[number];

export const CARD_READINESS_LABELS: Record<CardReadinessKey, string> = {
  photo: 'Photo',
  signature: 'Signature',
  fullNameAm: 'Amharic full name',
  dateOfBirth: 'Date of birth',
  sex: 'Sex',
  ndin: 'NDIN',
  activeCategory: 'An active category',
  licenceActive: 'Active licence',
};

export interface ReadinessDriver {
  ndin?: string | null;
  fullNameAm?: string | null;
  dateOfBirth?: Date | null;
  sex?: string | null;
  photoRef?: string | null;
  signatureRef?: string | null;
}

export interface ReadinessLicence {
  status: LicenceStatus | string;
  categories: { status: GrantStatus | string; expiresAt: Date }[];
}

export interface CardReadiness {
  ready: boolean;
  missing: CardReadinessKey[];
}

const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

export function cardReadiness(driver: ReadinessDriver | null | undefined, licence: ReadinessLicence | null | undefined, now = new Date()): CardReadiness {
  const missing: CardReadinessKey[] = [];
  if (blank(driver?.photoRef)) missing.push('photo');
  if (blank(driver?.signatureRef)) missing.push('signature');
  if (blank(driver?.fullNameAm)) missing.push('fullNameAm');
  if (!driver?.dateOfBirth) missing.push('dateOfBirth');
  if (blank(driver?.sex)) missing.push('sex');
  if (blank(driver?.ndin)) missing.push('ndin');
  if (!licence?.categories.some((c) => c.status === GrantStatus.ACTIVE && c.expiresAt > now)) missing.push('activeCategory');
  if (licence?.status !== LicenceStatus.ACTIVE) missing.push('licenceActive');
  return { ready: missing.length === 0, missing };
}

export function readinessLabel(missing: CardReadinessKey[]) {
  return missing.map((k) => CARD_READINESS_LABELS[k]).join(', ');
}
