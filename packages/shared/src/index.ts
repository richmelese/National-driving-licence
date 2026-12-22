export * from './licence';
export * from './tint';
export * from './enforcement';
export * from './exam';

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
  'LICENSING_APPROVER',
  'CARD_PRINTER',
  'LEGACY_OFFICER',
  'TEST_CENTRE_MANAGER',
  'INVIGILATOR',
  'REGIONAL_SUPERVISOR',
  'LICENSING_SUPERVISOR',
  'MASTER_DATA_MANAGER',
  'QUESTION_AUTHOR',
  'QUESTION_REVIEWER',
  'AUDITOR',
  'ANALYST',
  'POLICE_SUPERVISOR',
  'ORG_ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

/** Role names with the codes used in the portal specification (§3). */
export const ROLE_LABELS: Record<Role, string> = {
  APPLICANT: 'P1/P2 Applicant, driver or vehicle owner',
  LICENSING_OFFICER: 'L1 Registration officer',
  LICENSING_APPROVER: 'L2 Licensing approver',
  CARD_PRINTER: 'L3 Card printing operator',
  LEGACY_OFFICER: 'L4 Legacy records officer',
  TRAINING_INSTITUTION: 'L5 Training institution user',
  TEST_CENTRE_MANAGER: 'L6 Test centre manager',
  INVIGILATOR: 'L7 Written test invigilator',
  EXAMINER: 'L8 Practical examiner',
  HEALTH_FACILITY: 'L9 Health facility user',
  REGIONAL_SUPERVISOR: 'L10 Regional bureau supervisor',
  REGIONAL_SCREENER: 'T1 Regional tint screener',
  MEDICAL_BOARD: 'T2 Hospital medical board',
  POLICE_COMMISSION: 'T3 Police commission officer',
  MOFA_PROTOCOL: 'T4 MoFA protocol officer',
  APPOINTING_INSTITUTION: 'T5 Appointing institution officer',
  TINT_INSTALLER: 'T6 Tint installer',
  INSPECTION_STATION: 'T7 Inspection station officer',
  MOL_REVIEWER: 'M1 Ministry tint reviewer',
  LEAD_EXECUTIVE: 'M2 Lead Executive',
  MINISTER: 'M3 Minister / State Minister',
  LICENSING_SUPERVISOR: 'M4 Ministry licensing supervisor',
  MASTER_DATA_MANAGER: 'M5 Master data manager',
  QUESTION_AUTHOR: 'M6 Question author / translator',
  QUESTION_REVIEWER: 'M6 Question reviewer',
  AUDITOR: 'M7 Auditor',
  ANALYST: 'M8 Analyst',
  TRAFFIC_POLICE: 'E1 Traffic police officer',
  POLICE_SUPERVISOR: 'E2 Traffic police supervisor',
  MOL_ADMIN: 'S1 National system administrator',
  ORG_ADMIN: 'S2 Organization administrator',
};

/** Staff roles (everyone except the public applicant): one-time code and idle timeout apply. */
export const STAFF_ROLES = ROLES.filter((r) => r !== 'APPLICANT');

/**
 * Role pairs one person may never hold together, because together they would let that person
 * approve their own work (§3, §4 and W10.1).
 */
export const CONFLICTING_ROLES: [Role, Role][] = [
  ['LICENSING_OFFICER', 'LICENSING_APPROVER'],
  ['LEGACY_OFFICER', 'LICENSING_APPROVER'],
  ['MOL_REVIEWER', 'LEAD_EXECUTIVE'],
  ['MOL_REVIEWER', 'MINISTER'],
  ['REGIONAL_SCREENER', 'MOL_REVIEWER'],
  ['QUESTION_AUTHOR', 'QUESTION_REVIEWER'],
  ['TRAINING_INSTITUTION', 'EXAMINER'],
  ['TRAINING_INSTITUTION', 'INVIGILATOR'],
  ['TRAFFIC_POLICE', 'POLICE_SUPERVISOR'],
];

/** Returns the conflicting pairs present in a set of roles (empty = allowed). */
export function roleConflicts(roles: readonly string[]): [Role, Role][] {
  return CONFLICTING_ROLES.filter(([a, b]) => roles.includes(a) && roles.includes(b));
}

/** Default fee schedule in ETB (SH4). ASSUMPTION: amounts are set by the Ministry under Master data. */
export const DEFAULT_FEES: Record<string, { description: string; amount: number }> = {
  LICENCE_NEW_CATEGORY: { description: 'New licence or added category', amount: 0 },
  LICENCE_RENEWAL: { description: 'Licence renewal', amount: 0 },
  LICENCE_REPLACEMENT: { description: 'Replacement of a lost or damaged card', amount: 0 },
  LEGACY_CONVERSION: { description: 'Legacy licence conversion', amount: 0 },
  FOREIGN_CONVERSION: { description: 'Foreign licence conversion', amount: 0 },
  IDP: { description: 'International driving permit', amount: 0 },
  TINT_PERMIT: { description: 'Window tint permit', amount: 0 },
};

/** Staff sessions end after this many minutes without activity (§12, proposed). */
export const STAFF_IDLE_TIMEOUT_MINUTES = 15;
/** Accounts unused for this many days are disabled automatically (W10.1, proposed). */
export const ACCOUNT_INACTIVITY_DAYS = 90;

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
  /** DL only (optional, newer cards): holder name, Amharic name and category expiries for offline checks. */
  n?: string;
  na?: string;
  /** DL only: active categories with expiry date (YYYY-MM-DD). */
  c?: { cat: string; exp: string }[];
}

/**
 * Roles an organization administrator (S2) may grant, by organization type.
 * Ministry-level roles (approvers, supervisors, auditors, executives) are granted only by S1.
 */
export const ORG_ASSIGNABLE_ROLES: Record<string, Role[]> = {
  TRAINING_INSTITUTION: ['TRAINING_INSTITUTION'],
  TEST_CENTRE: ['EXAMINER', 'TEST_CENTRE_MANAGER', 'INVIGILATOR'],
  LICENSING_AUTHORITY: ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'LEGACY_OFFICER'],
  REGIONAL_BUREAU: ['REGIONAL_SCREENER', 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'LEGACY_OFFICER'],
  HEALTH_FACILITY: ['HEALTH_FACILITY'],
  HOSPITAL_MEDICAL_BOARD: ['MEDICAL_BOARD'],
  POLICE_COMMISSION: ['TRAFFIC_POLICE', 'POLICE_COMMISSION'],
  FOREIGN_AFFAIRS_PROTOCOL: ['MOFA_PROTOCOL'],
  APPOINTING_INSTITUTION: ['APPOINTING_INSTITUTION'],
  TINT_INSTALLER: ['TINT_INSTALLER'],
  INSPECTION_STATION: ['INSPECTION_STATION'],
};
