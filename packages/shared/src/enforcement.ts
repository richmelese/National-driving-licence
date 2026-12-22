/**
 * Penalties, complaints, foreign licences and tint submitters.
 * Values marked ASSUMPTION are not fixed by the concept note; confirm them against the directive,
 * the manual or the penalty regulation. They are kept here so both apps read one value.
 */

// ─────────── Penalty points (§5.4.2, §5.6) ───────────

export const PENALTY_WINDOW_MONTHS = 24;
/** ASSUMPTION: points within the window that trigger automatic suspension. */
export const PENALTY_SUSPENSION_POINTS = 30;

export const OFFENCES: Record<string, { description: string; points: number; serious: boolean }> = {
  SPEED_MINOR: { description: 'Speeding up to 20 km/h over the limit', points: 3, serious: false },
  SPEED_MAJOR: { description: 'Speeding more than 20 km/h over the limit', points: 6, serious: true },
  ALCOHOL: { description: 'Driving under the influence of alcohol', points: 12, serious: true },
  NOVICE_ALCOHOL: { description: 'Novice driver with any alcohol (zero tolerance)', points: 8, serious: true },
  RED_LIGHT: { description: 'Failing to stop at a red signal', points: 4, serious: false },
  PHONE: { description: 'Hand-held phone while driving', points: 3, serious: false },
  NO_SEATBELT: { description: 'No seat belt', points: 2, serious: false },
  DANGEROUS: { description: 'Dangerous or reckless driving', points: 10, serious: true },
  WRONG_CATEGORY: { description: 'Driving a vehicle outside the licence category', points: 8, serious: true },
  TINT_VIOLATION: { description: 'Window tint below the permitted VLT', points: 2, serious: false },
  OTHER: { description: 'Other offence (describe)', points: 1, serious: false },
};

export function pointsInWindow(records: { points: number; at: Date }[], at = new Date()): number {
  const start = new Date(at);
  start.setMonth(start.getMonth() - PENALTY_WINDOW_MONTHS);
  return records.filter((r) => r.at >= start && r.at <= at).reduce((a, r) => a + r.points, 0);
}

// ─────────── Complaints (§4, §6) ───────────

export const COMPLAINT_LEVELS = ['LICENSING_AUTHORITY', 'REGIONAL_BUREAU', 'MINISTRY'] as const;
export type ComplaintLevel = (typeof COMPLAINT_LEVELS)[number];
/** ASSUMPTION: working days to decide at each level. */
export const COMPLAINT_SLA_WORKING_DAYS: Record<ComplaintLevel, number> = { LICENSING_AUTHORITY: 10, REGIONAL_BUREAU: 15, MINISTRY: 15 };
/**
 * Who decides at each level (portal specification W9.4):
 * level 1 — licensing authority approver (L2) for licences, regional tint screener (T1) for tint;
 * level 2 — regional bureau supervisor (L10);
 * level 3 — Ministry: licensing supervisor (M4) for licences, Lead Executive or Minister (M2/M3) for tint.
 */
export function complaintHandlerRoles(level: ComplaintLevel, module: string): string[] {
  const tint = module === 'TINT';
  if (level === 'LICENSING_AUTHORITY') return tint ? ['REGIONAL_SCREENER'] : ['LICENSING_APPROVER'];
  if (level === 'REGIONAL_BUREAU') return ['REGIONAL_SUPERVISOR'];
  return tint ? ['LEAD_EXECUTIVE', 'MINISTER'] : ['LICENSING_SUPERVISOR'];
}
/** @deprecated use complaintHandlerRoles (kept for the licence path). */
export const COMPLAINT_LEVEL_ROLE: Record<ComplaintLevel, string> = {
  LICENSING_AUTHORITY: 'LICENSING_APPROVER',
  REGIONAL_BUREAU: 'REGIONAL_SUPERVISOR',
  MINISTRY: 'LICENSING_SUPERVISOR',
};

// ─────────── Foreign licences and international driving permits (§4 Module 1) ───────────

/** ASSUMPTION: months a visitor may drive on a valid foreign licence after entry. */
export const VISITOR_VALIDITY_MONTHS = 3;
/** International driving permit validity (1949 Geneva Convention model). */
export const IDP_VALIDITY_MONTHS = 12;

/** Default mapping of internationally used categories to national ones; overridable in master data. */
export const DEFAULT_FOREIGN_CATEGORY_MAP: Record<string, string[]> = {
  AM: ['A1'],
  A1: ['A1'],
  A2: ['A2'],
  A: ['A3'],
  B: ['B2'],
  BE: ['B2'],
  C1: ['C1'],
  C: ['C2'],
  CE: ['C2'],
  D1: ['D1'],
  D: ['D2'],
  DE: ['D2'],
};

// ─────────── Tint permit submitters (§5.5.1) ───────────

/** Which roles may submit each tint permit type. Regional screeners may submit any on behalf of applicants. */
export const TINT_SUBMITTER_ROLES: Record<string, string[]> = {
  APPOINTEE: ['APPOINTING_INSTITUTION', 'REGIONAL_SCREENER'],
  DIPLOMATIC: ['MOFA_PROTOCOL'],
  MEDICAL: ['APPLICANT', 'REGIONAL_SCREENER'],
  SECURITY: ['POLICE_COMMISSION'],
  SPECIAL_CASE: ['APPLICANT', 'REGIONAL_SCREENER'],
};

/** ASSUMPTION: alert when more than this many medical or special-case applications arrive in 30 days (§9). */
export const UNUSUAL_VOLUME_THRESHOLD = { MEDICAL: 20, SPECIAL_CASE: 5 } as const;
