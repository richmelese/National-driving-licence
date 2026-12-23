import {
  addWorkingDays,
  checkCategoryEligibility,
  computeExpiry,
  effectiveCategories,
  evaluateVlt,
  isValidLicenceCode,
  sanctionStep,
  validityYears,
} from '@dms/shared';
import { ethiopianYear, isValidNdin, luhnDigit } from './common/numbering.service';

describe('Driver Licence Directive rules', () => {
  const dob = (age: number) => {
    const d = new Date('2026-12-21');
    d.setFullYear(d.getFullYear() - age);
    return d;
  };
  const on = new Date('2026-12-21');

  it('enforces minimum age per category', () => {
    expect(checkCategoryEligibility({ category: 'D3', dateOfBirth: dob(24), heldCategories: ['B2'], on })).toEqual([
      'Minimum age for D3 is 25; applicant is 24.',
    ]);
    expect(checkCategoryEligibility({ category: 'A3', dateOfBirth: dob(21), heldCategories: [], on })).toEqual([]);
  });

  it('requires B2 before any C or D category', () => {
    expect(checkCategoryEligibility({ category: 'C1', dateOfBirth: dob(30), heldCategories: [], on })).toContain('C1 requires B2 to be held first.');
    expect(checkCategoryEligibility({ category: 'D1', dateOfBirth: dob(30), heldCategories: ['B2'], on })).toEqual([]);
  });

  it('applies the category hierarchy', () => {
    expect([...effectiveCategories(['C2'])].sort()).toEqual(['C1', 'C2']);
    expect([...effectiveCategories(['D3'])].sort()).toEqual(['D1', 'D2', 'D3']);
  });

  it('only allows the E endorsement for B2, C1, C2 and D1', () => {
    expect(checkCategoryEligibility({ category: 'D2', dateOfBirth: dob(30), heldCategories: ['B2'], trailerEndorsement: true, on })).toHaveLength(1);
    expect(checkCategoryEligibility({ category: 'C1', dateOfBirth: dob(30), heldCategories: ['B2'], trailerEndorsement: true, on })).toEqual([]);
  });

  it('calculates validity by health group and age', () => {
    expect(validityYears(1, 40)).toBe(5);
    expect(validityYears(1, 65)).toBe(2);
    expect(validityYears(2, 40)).toBe(2);
    expect(validityYears(2, 60)).toBe(1);
    expect(computeExpiry('B2', dob(30), on).getFullYear()).toBe(2031);
  });

  it('validates licence codes', () => {
    for (const c of ['01', '02', '10', '44', '78', '79(B1)', '95', 'T', 'ADR', 'M']) expect(isValidLicenceCode(c)).toBe(true);
    for (const c of ['09', '45', '79', 'X']) expect(isValidLicenceCode(c)).toBe(false);
  });
});

describe('Window Tint Manual rules', () => {
  it('applies VLT limits with the 3-point tolerance', () => {
    expect(evaluateVlt('WINDSCREEN', 72, false).pass).toBe(true);
    expect(evaluateVlt('WINDSCREEN', 71.9, true).pass).toBe(false);
    expect(evaluateVlt('REAR_SIDE', 35, false).pass).toBe(false);
    expect(evaluateVlt('REAR_SIDE', 32, true).pass).toBe(true);
    expect(evaluateVlt('FRONT_SIDE', 40, true).pass).toBe(false);
  });

  it('calculates the sanction step over 24 months', () => {
    const at = new Date('2026-12-21');
    expect(sanctionStep([], at)).toBe(1);
    expect(sanctionStep([new Date('2026-01-01')], at)).toBe(2);
    expect(sanctionStep([new Date('2024-01-01')], at)).toBe(1);
    expect(sanctionStep([new Date('2025-06-01'), new Date('2026-01-01'), new Date('2026-06-01')], at)).toBe(3);
  });

  it('counts working days', () => {
    // Friday 18 Dec 2026 + 3 working days = Wednesday 23 Dec
    expect(addWorkingDays(new Date('2026-12-18T12:00:00'), 3).getDate()).toBe(23);
  });
});

describe('identifiers', () => {
  it('produces NDINs with a valid check digit', () => {
    const body = '000000123';
    expect(isValidNdin(`ETH${body}${luhnDigit(body)}`)).toBe(true);
    expect(isValidNdin(`ETH${body}${(luhnDigit(body) + 1) % 10}`)).toBe(false);
  });

  it('uses the Ethiopian year', () => {
    expect(ethiopianYear(new Date('2026-12-21'))).toBe(2019);
    expect(ethiopianYear(new Date('2026-09-01'))).toBe(2018);
  });
});
