import {
  COMPLAINT_LEVELS,
  COMPLAINT_SLA_WORKING_DAYS,
  DEFAULT_FOREIGN_CATEGORY_MAP,
  LICENCE_CATEGORIES,
  OFFENCES,
  PENALTY_SUSPENSION_POINTS,
  TINT_SUBMITTER_ROLES,
  checkCategoryEligibility,
  pointsInWindow,
} from '@dms/shared';
import { TestingService } from './testing/testing.module';

describe('Penalty points', () => {
  const at = new Date('2026-12-21');
  const monthsAgo = (m: number) => {
    const d = new Date(at);
    d.setMonth(d.getMonth() - m);
    return d;
  };

  it('counts only offences inside the 24-month window', () => {
    const records = [
      { points: 12, at: monthsAgo(1) },
      { points: 10, at: monthsAgo(23) },
      { points: 8, at: monthsAgo(25) },
    ];
    expect(pointsInWindow(records, at)).toBe(22);
  });

  it('ignores offences dated after the evaluation date', () => {
    expect(pointsInWindow([{ points: 6, at: new Date('2027-01-05') }], at)).toBe(0);
  });

  it('reaches the suspension threshold with repeated serious offences', () => {
    const records = [OFFENCES.ALCOHOL, OFFENCES.DANGEROUS, OFFENCES.WRONG_CATEGORY].map((o, i) => ({ points: o.points, at: monthsAgo(i + 1) }));
    expect(pointsInWindow(records, at)).toBeGreaterThanOrEqual(PENALTY_SUSPENSION_POINTS);
  });

  it('marks the alcohol and speeding offences that force a novice re-test as serious', () => {
    expect(OFFENCES.NOVICE_ALCOHOL.serious).toBe(true);
    expect(OFFENCES.SPEED_MAJOR.serious).toBe(true);
    expect(OFFENCES.NO_SEATBELT.serious).toBe(false);
  });
});

describe('Complaints', () => {
  it('escalates through three levels ending at the Ministry, each with a deadline', () => {
    expect(COMPLAINT_LEVELS).toEqual(['LICENSING_AUTHORITY', 'REGIONAL_BUREAU', 'MINISTRY']);
    for (const l of COMPLAINT_LEVELS) expect(COMPLAINT_SLA_WORKING_DAYS[l]).toBeGreaterThan(0);
  });
});

describe('Foreign licence category mapping', () => {
  it('maps only to national categories that exist', () => {
    const national = new Set<string>(LICENCE_CATEGORIES as readonly string[]);
    for (const targets of Object.values(DEFAULT_FOREIGN_CATEGORY_MAP)) for (const c of targets) expect(national.has(c)).toBe(true);
  });
});

describe('Tint permit submitters', () => {
  it('lets only the Ministry of Foreign Affairs submit diplomatic permits and only the police commission submit security permits', () => {
    expect(TINT_SUBMITTER_ROLES.DIPLOMATIC).toEqual(['MOFA_PROTOCOL']);
    expect(TINT_SUBMITTER_ROLES.SECURITY).toEqual(['POLICE_COMMISSION']);
    expect(TINT_SUBMITTER_ROLES.APPOINTEE).not.toContain('APPLICANT');
  });
});

describe('Computer-based test option order', () => {
  it('is a permutation that is stable for a session', () => {
    const a = TestingService.optionOrder('session-1', 'question-1', 4);
    expect([...a].sort()).toEqual([0, 1, 2, 3]);
    expect(TestingService.optionOrder('session-1', 'question-1', 4)).toEqual(a);
  });

  it('differs across sessions so the correct answer position cannot be learned', () => {
    const firstOption = new Set<number>();
    for (let i = 0; i < 40; i++) firstOption.add(TestingService.optionOrder(`session-${i}`, 'question-1', 4)[0]);
    expect(firstOption.size).toBeGreaterThan(1);
  });
});

describe('Annex 1 eligibility: education and experience', () => {
  const on = new Date('2026-12-21');
  const base = { dateOfBirth: new Date('1990-01-01'), on };

  it('refuses an applicant below the minimum education level', () => {
    const errors = checkCategoryEligibility({ ...base, category: 'D2', heldCategories: ['B2'], educationLevel: 'GRADE_8', heldSince: { B2: new Date('2015-01-01') } });
    expect(errors.some((e) => e.includes('minimum education'))).toBe(true);
  });

  it('refuses when the prerequisite has not been held long enough', () => {
    const errors = checkCategoryEligibility({ ...base, category: 'C1', heldCategories: ['B2'], educationLevel: 'GRADE_12', heldSince: { B2: new Date('2026-01-01') } });
    expect(errors).toEqual([expect.stringContaining('2 year(s) holding B2')]);
  });

  it('accepts a qualified applicant and honours a master-data override', () => {
    expect(checkCategoryEligibility({ ...base, category: 'C1', heldCategories: ['B2'], educationLevel: 'GRADE_12', heldSince: { B2: new Date('2020-01-01') } })).toEqual([]);
    expect(checkCategoryEligibility({ ...base, category: 'B2', heldCategories: [], educationLevel: 'NONE', rule: { minEducation: 'NONE' } })).toEqual([]);
  });
});
