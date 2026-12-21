export * from './licence';
export * from './tint';
export * from './enforcement';

export const ROLES = [
  'MOL_ADMIN',
  'LICENSING_OFFICER',
  'TRAINING_INSTITUTION',
  'EXAMINER',
  'HEALTH_FACILITY',
  'REGIONAL_SCREENER',
  'MOL_REVIEWER',
  'LEAD_EXECUTIVE',
  'MINISTER',
  'MEDICAL_BOARD',
  'TINT_INSTALLER',
  'INSPECTION_STATION',
  'TRAFFIC_POLICE',
  'APPLICANT',
  'MOFA_PROTOCOL',
  'POLICE_COMMISSION',
  'APPOINTING_INSTITUTION',
] as const;
export type Role = (typeof ROLES)[number];

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'am', name: 'አማርኛ' },
  { code: 'om', name: 'Afaan Oromoo' },
  { code: 'aa', name: 'Afaraf' },
  { code: 'so', name: 'Af Soomaali' },
  { code: 'ti', name: 'ትግርኛ' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

export const REGIONS = [
  'Addis Ababa',
  'Afar',
  'Amhara',
  'Benishangul-Gumuz',
  'Central Ethiopia',
  'Dire Dawa',
  'Gambela',
  'Harari',
  'Oromia',
  'Sidama',
  'Somali',
  'South Ethiopia',
  'South West Ethiopia',
  'Tigray',
] as const;

/** Signed QR payload (§5.9). Kept small and privacy-preserving: it references, not copies, the record. */
export interface CredentialPayload {
  /** credential kind */
  k: 'DL' | 'TP';
  /** record reference: licence number or tint permit number */
  r: string;
  /** issued at (unix seconds) */
  iat: number;
  /** expiry (unix seconds) */
  exp: number;
  /** key id used to sign */
  kid: string;
}
