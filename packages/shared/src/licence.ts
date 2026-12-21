/**
 * Driver Licence Directive — national master data (Annex 1 and 2).
 * Source: Concept Note §5.4.1 and §5.4.2.
 */

export const LICENCE_CATEGORIES = ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'D3'] as const;
export type LicenceCategory = (typeof LICENCE_CATEGORIES)[number];

export type HealthGroup = 1 | 2;

/** Education levels, lowest first (Annex 1 minimum education). */
export const EDUCATION_LEVELS = ['NONE', 'READ_WRITE', 'GRADE_4', 'GRADE_8', 'GRADE_10', 'GRADE_12', 'DIPLOMA', 'DEGREE'] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];
export const EDUCATION_LABELS: Record<EducationLevel, string> = {
  NONE: 'No formal education',
  READ_WRITE: 'Can read and write',
  GRADE_4: 'Grade 4 completed',
  GRADE_8: 'Grade 8 completed',
  GRADE_10: 'Grade 10 completed',
  GRADE_12: 'Grade 12 completed',
  DIPLOMA: 'Diploma / TVET',
  DEGREE: 'Degree or higher',
};
export function educationRank(level?: string | null): number {
  return level ? EDUCATION_LEVELS.indexOf(level as EducationLevel) : -1;
}

export interface CategoryDefinition {
  code: LicenceCategory;
  vehicles: string;
  minAge: number;
  healthGroup: HealthGroup;
  /** Categories automatically covered by holding this one (hierarchy). */
  includes: LicenceCategory[];
  /** Categories that must already be held before this one can be issued. */
  requires: LicenceCategory[];
  /** Whether the trailer endorsement (E) may be added. */
  allowsTrailerEndorsement: boolean;
  /** Minimum education level. */
  minEducation: EducationLevel;
  /** Years a prerequisite category must have been held (driving experience). */
  minExperienceYears: number;
  /** Minimum training hours at an accredited training institution. */
  minTheoryHours: number;
  minPracticalHours: number;
}

/**
 * Defaults loaded into the CategoryRule master-data table on first start.
 * ASSUMPTION: minimum education, experience and training hours are not given in the concept note —
 * the Ministry must confirm them against Annex 1 and 2 and edit them under Master data.
 */
const ANNEX_DEFAULTS: Record<LicenceCategory, Pick<CategoryDefinition, 'minEducation' | 'minExperienceYears' | 'minTheoryHours' | 'minPracticalHours'>> = {
  A1: { minEducation: 'READ_WRITE', minExperienceYears: 0, minTheoryHours: 10, minPracticalHours: 10 },
  A2: { minEducation: 'READ_WRITE', minExperienceYears: 0, minTheoryHours: 12, minPracticalHours: 12 },
  A3: { minEducation: 'GRADE_4', minExperienceYears: 0, minTheoryHours: 14, minPracticalHours: 14 },
  B1: { minEducation: 'READ_WRITE', minExperienceYears: 0, minTheoryHours: 12, minPracticalHours: 12 },
  B2: { minEducation: 'GRADE_4', minExperienceYears: 0, minTheoryHours: 30, minPracticalHours: 30 },
  C1: { minEducation: 'GRADE_8', minExperienceYears: 2, minTheoryHours: 30, minPracticalHours: 35 },
  C2: { minEducation: 'GRADE_8', minExperienceYears: 2, minTheoryHours: 35, minPracticalHours: 40 },
  D1: { minEducation: 'GRADE_8', minExperienceYears: 2, minTheoryHours: 30, minPracticalHours: 35 },
  D2: { minEducation: 'GRADE_10', minExperienceYears: 3, minTheoryHours: 35, minPracticalHours: 40 },
  D3: { minEducation: 'GRADE_10', minExperienceYears: 4, minTheoryHours: 40, minPracticalHours: 45 },
};

export const CATEGORY_DEFINITIONS: Record<LicenceCategory, CategoryDefinition> = {
  A1: { code: 'A1', vehicles: 'Moped / light motorcycle', minAge: 18, healthGroup: 1, includes: [], requires: [], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.A1 },
  A2: { code: 'A2', vehicles: 'Medium motorcycle', minAge: 18, healthGroup: 1, includes: ['A1'], requires: [], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.A2 },
  A3: { code: 'A3', vehicles: 'Any motorcycle', minAge: 21, healthGroup: 1, includes: ['A2', 'A1'], requires: [], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.A3 },
  B1: { code: 'B1', vehicles: 'Three-wheeler (ባጃጅ) and light quadricycle', minAge: 18, healthGroup: 1, includes: [], requires: [], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.B1 },
  B2: { code: 'B2', vehicles: 'Automobile up to 3,500 kg and 8 passenger seats', minAge: 18, healthGroup: 1, includes: [], requires: [], allowsTrailerEndorsement: true , ...ANNEX_DEFAULTS.B2 },
  C1: { code: 'C1', vehicles: 'Goods vehicle 3,500–7,500 kg', minAge: 20, healthGroup: 2, includes: [], requires: ['B2'], allowsTrailerEndorsement: true , ...ANNEX_DEFAULTS.C1 },
  C2: { code: 'C2', vehicles: 'Any goods vehicle above 3,500 kg', minAge: 22, healthGroup: 2, includes: ['C1'], requires: ['B2'], allowsTrailerEndorsement: true , ...ANNEX_DEFAULTS.C2 },
  D1: { code: 'D1', vehicles: 'Minibus 9–16 seats', minAge: 21, healthGroup: 2, includes: [], requires: ['B2'], allowsTrailerEndorsement: true , ...ANNEX_DEFAULTS.D1 },
  D2: { code: 'D2', vehicles: 'Bus 17–45 seats', minAge: 24, healthGroup: 2, includes: ['D1'], requires: ['B2'], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.D2 },
  D3: { code: 'D3', vehicles: 'Heavy, articulated or double-deck bus', minAge: 25, healthGroup: 2, includes: ['D2', 'D1'], requires: ['B2'], allowsTrailerEndorsement: false , ...ANNEX_DEFAULTS.D3 },
};

/** Licence codes (§5.4.1). Codes 10–44 cover adapted vehicles. */
export const LICENCE_CODES: Record<string, string> = {
  '01': 'Medical: vision correction',
  '02': 'Medical: hearing aid',
  '10-44': 'Adapted vehicle (specific adaptation code 10–44)',
  '78': 'Automatic transmission only',
  '79': 'Restriction kept from a legacy licence (79(…))',
  '95': 'Professional competence',
  T: 'Tanker',
  ADR: 'Dangerous goods',
  M: 'Military',
};

export function isValidLicenceCode(code: string): boolean {
  if (code in LICENCE_CODES && code !== '10-44' && code !== '79') return true;
  if (/^79\(.+\)$/.test(code)) return true;
  const n = Number(code);
  return Number.isInteger(n) && n >= 10 && n <= 44 && /^\d{2}$/.test(code);
}

export const WRITTEN_TEST_PASS_MARK = 80;
export const LEARNER_PERMIT_MONTHS = 6;
export const NOVICE_PERIOD_YEARS = 2;
export const LEGACY_CONVERSION_PERIOD_YEARS = 3;

/** Expands a set of held categories with every category they include. */
export function effectiveCategories(held: LicenceCategory[]): Set<LicenceCategory> {
  const out = new Set<LicenceCategory>();
  for (const c of held) {
    out.add(c);
    for (const i of CATEGORY_DEFINITIONS[c].includes) out.add(i);
  }
  return out;
}

export function ageOn(dateOfBirth: Date, on: Date): number {
  let age = on.getFullYear() - dateOfBirth.getFullYear();
  const m = on.getMonth() - dateOfBirth.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < dateOfBirth.getDate())) age--;
  return age;
}

/**
 * Validity rule (§5.4.2): Group 1 — five years (two years after age 65);
 * Group 2 — two years (one year after age 60).
 */
export function validityYears(group: HealthGroup, age: number): number {
  if (group === 1) return age >= 65 ? 2 : 5;
  return age >= 60 ? 1 : 2;
}

export function computeExpiry(category: LicenceCategory, dateOfBirth: Date, issuedOn: Date, healthGroup?: HealthGroup): Date {
  const years = validityYears(healthGroup ?? CATEGORY_DEFINITIONS[category].healthGroup, ageOn(dateOfBirth, issuedOn));
  const d = new Date(issuedOn);
  d.setFullYear(d.getFullYear() + years);
  return d;
}

export interface EligibilityInput {
  category: LicenceCategory;
  dateOfBirth: Date;
  heldCategories: LicenceCategory[];
  trailerEndorsement?: boolean;
  on?: Date;
  /** Master-data rule from the database; defaults to the built-in definition. */
  rule?: Partial<Pick<CategoryDefinition, 'minAge' | 'requires' | 'allowsTrailerEndorsement' | 'minEducation' | 'minExperienceYears'>>;
  /** Applicant's education level; checked when given (new applicants, not conversions). */
  educationLevel?: string | null;
  /** Date each held category was first granted; used for the experience requirement when given. */
  heldSince?: Partial<Record<LicenceCategory, Date>>;
}

/** Returns the list of rule violations; an empty list means eligible. */
export function checkCategoryEligibility(input: EligibilityInput): string[] {
  const def = { ...CATEGORY_DEFINITIONS[input.category], ...input.rule };
  const on = input.on ?? new Date();
  const errors: string[] = [];
  const age = ageOn(input.dateOfBirth, on);
  if (age < def.minAge) errors.push(`Minimum age for ${def.code} is ${def.minAge}; applicant is ${age}.`);
  const held = effectiveCategories(input.heldCategories);
  for (const r of def.requires) {
    if (!held.has(r)) errors.push(`${def.code} requires ${r} to be held first.`);
  }
  if (input.educationLevel !== undefined && educationRank(input.educationLevel) < educationRank(def.minEducation)) {
    errors.push(`${def.code} requires minimum education "${EDUCATION_LABELS[def.minEducation]}"; applicant: ${input.educationLevel ? EDUCATION_LABELS[input.educationLevel as EducationLevel] ?? input.educationLevel : 'not recorded'}.`);
  }
  if (input.heldSince && def.minExperienceYears > 0 && def.requires.length) {
    // Experience counts from the earliest grant of a held category that covers the prerequisite.
    const since = input.heldCategories
      .filter((c) => def.requires.some((r) => effectiveCategories([c]).has(r)))
      .map((c) => input.heldSince![c])
      .filter((d): d is Date => !!d)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    const years = since ? ageOn(since, on) : 0;
    if (years < def.minExperienceYears) {
      errors.push(`${def.code} requires ${def.minExperienceYears} year(s) holding ${def.requires.join('/')}; applicant has ${years}.`);
    }
  }
  if (input.trailerEndorsement && !def.allowsTrailerEndorsement) {
    errors.push(`The trailer endorsement (E) is not available for ${def.code}.`);
  }
  return errors;
}
