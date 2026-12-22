import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ChangeStatus, MasterDataChange, Role } from '@prisma/client';
import {
  assertCanApprove,
  checkCategoryPayload,
  checkEffectiveFrom,
  isDue,
  parseConversionKey,
  selectVersion,
  validatePayload,
  versionBoundary,
} from './master-data/change-logic';
import { MasterDataChangeService } from './master-data/master-data-changes.service';
import { MasterDataService } from './master-data/master-data.service';

const d = (s: string) => new Date(s);

describe('Master data change control — pure rules', () => {
  it('validates payloads with the former DTO rules and refuses unknown fields', () => {
    expect(validatePayload('CATEGORY_RULE', { minTheoryHours: 12 })).toEqual({ minTheoryHours: 12 });
    expect(() => validatePayload('CATEGORY_RULE', { minAge: 10 })).toThrow(BadRequestException);
    expect(() => validatePayload('CATEGORY_RULE', { includes: ['A1'] })).toThrow(BadRequestException);
    expect(() => validatePayload('FEE', { amount: -1 })).toThrow(BadRequestException);
    expect(() => validatePayload('FEE', {})).toThrow('at least one field');
    expect(validatePayload('LICENCE_CODE', { active: false })).toEqual({ active: false });
  });

  it('refuses prerequisite loops', () => {
    expect(() => checkCategoryPayload('B2', { requires: ['B2'] })).toThrow('itself');
    expect(() => checkCategoryPayload('ZZ', {})).toThrow('Unknown category');
  });

  it('refuses effective dates before today but accepts later today', () => {
    const now = d('2026-12-21T10:00:00');
    expect(() => checkEffectiveFrom('2026-12-20T23:00:00', now)).toThrow('before today');
    expect(checkEffectiveFrom('2026-12-21T09:00:00', now)).toEqual(d('2026-12-21T09:00:00'));
    expect(checkEffectiveFrom('2027-01-01', now)).toEqual(d('2027-01-01'));
  });

  it('requires a second person to approve — even MOL_ADMIN cannot approve their own proposal', () => {
    const change = { proposedById: 'u1', status: 'PENDING' };
    expect(() => assertCanApprove(change, { id: 'u1', role: Role.MOL_ADMIN })).toThrow(ForbiddenException);
    expect(() => assertCanApprove(change, { id: 'u2', role: Role.LICENSING_OFFICER })).toThrow(ForbiddenException);
    expect(() => assertCanApprove(change, { id: 'u2', role: Role.LICENSING_SUPERVISOR })).not.toThrow();
    expect(() => assertCanApprove(change, { id: 'u3', role: Role.MASTER_DATA_MANAGER })).not.toThrow();
    expect(() => assertCanApprove({ ...change, status: 'APPLIED' }, { id: 'u2', role: Role.MASTER_DATA_MANAGER })).toThrow(BadRequestException);
  });

  it('treats only approved changes whose date has arrived as due', () => {
    const now = d('2026-12-21T12:00:00Z');
    expect(isDue({ status: 'APPROVED', effectiveFrom: d('2026-12-21T00:00:00Z') }, now)).toBe(true);
    expect(isDue({ status: 'APPROVED', effectiveFrom: d('2026-12-22T00:00:00Z') }, now)).toBe(false);
    expect(isDue({ status: 'PENDING', effectiveFrom: d('2026-12-01T00:00:00Z') }, now)).toBe(false);
  });

  it('selects the version in force at a date', () => {
    const versions = [
      { id: 'v0', validFrom: new Date(0), validTo: d('2026-06-01') },
      { id: 'v1', validFrom: d('2026-06-01'), validTo: d('2027-01-01') },
      { id: 'v2', validFrom: d('2027-01-01'), validTo: null },
    ];
    expect(selectVersion(versions, d('2020-05-05'))?.id).toBe('v0');
    expect(selectVersion(versions, d('2026-06-01'))?.id).toBe('v1'); // boundary belongs to the new version
    expect(selectVersion(versions, d('2026-12-31'))?.id).toBe('v1');
    expect(selectVersion(versions, d('2030-01-01'))?.id).toBe('v2');
    expect(selectVersion([], d('2030-01-01'))).toBeUndefined();
  });

  it('never starts a new version before the version it replaces', () => {
    expect(versionBoundary({ validFrom: d('2027-02-01'), validTo: null }, d('2027-01-01'))).toEqual(d('2027-02-01'));
    expect(versionBoundary({ validFrom: new Date(0), validTo: null }, d('2027-01-01'))).toEqual(d('2027-01-01'));
  });

  it('parses legacy conversion keys', () => {
    expect(parseConversionKey('PROC_600_2000|Taxi 1|B2')).toEqual({ legalBasis: 'PROC_600_2000', legacyCategory: 'Taxi 1', newCategory: 'B2' });
    expect(() => parseConversionKey('NOPE|x|B2')).toThrow('legal basis');
    expect(() => parseConversionKey('PROC_600_2000|x')).toThrow(BadRequestException);
  });
});

/** Minimal in-memory Prisma double covering what MasterDataChangeService.apply touches. */
function fakePrisma() {
  const db = {
    rules: new Map<string, Record<string, unknown>>([
      ['A1', { category: 'A1', vehicles: 'Motorcycles', minAge: 16, healthGroup: 1, minEducation: 'GRADE_8', minExperienceYears: 0, requires: [], includes: [], allowsTrailerEndorsement: false, minTheoryHours: 10, minPracticalHours: 10, active: true }],
    ]),
    versions: [] as { id: string; category: string; data: unknown; validFrom: Date; validTo: Date | null; changeId: string | null }[],
    fees: new Map<string, { code: string; description: string; amount: number; active: boolean }>([['IDP', { code: 'IDP', description: 'International driving permit', amount: 0, active: true }]]),
    changes: new Map<string, MasterDataChange>(),
  };
  let n = 0;
  const prisma: any = {
    masterDataChange: {
      updateMany: async ({ where, data }: any) => {
        const c = db.changes.get(where.id);
        if (!c || c.status !== where.status) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      },
      update: async ({ where, data }: any) => Object.assign(db.changes.get(where.id)!, data),
    },
    categoryRule: {
      findUnique: async ({ where }: any) => db.rules.get(where.category) ?? null,
      update: async ({ where, data }: any) => Object.assign(db.rules.get(where.category)!, data),
    },
    categoryRuleVersion: {
      findFirst: async ({ where }: any) =>
        db.versions.filter((v) => v.category === where.category && v.validTo === null).sort((a, b) => +b.validFrom - +a.validFrom)[0] ?? null,
      create: async ({ data }: any) => {
        const v = { id: `v${n++}`, validTo: null, changeId: null, ...data };
        db.versions.push(v);
        return v;
      },
      update: async ({ where, data }: any) => Object.assign(db.versions.find((v) => v.id === where.id)!, data),
    },
    feeSchedule: {
      findUnique: async ({ where }: any) => db.fees.get(where.code) ?? null,
      update: async ({ where, data }: any) => Object.assign(db.fees.get(where.code)!, data),
      create: async ({ data }: any) => {
        db.fees.set(data.code, data);
        return data;
      },
    },
  };
  prisma.$transaction = async (fn: (tx: unknown) => unknown) => fn(prisma);
  return { prisma, db };
}

function change(over: Partial<MasterDataChange>): MasterDataChange {
  return {
    id: 'c1',
    entity: 'CATEGORY_RULE',
    key: 'A1',
    payload: { minTheoryHours: 12 },
    previous: null,
    reason: 'test',
    effectiveFrom: d('2027-01-01'),
    status: ChangeStatus.APPROVED,
    proposedById: 'u1',
    decidedById: 'u2',
    decidedAt: d('2026-12-21'),
    decisionNote: null,
    appliedAt: null,
    createdAt: d('2026-12-21'),
    ...over,
  };
}

describe('Master data change control — applying', () => {
  it('applies a category change, closes the old version at the effective date and opens a new one', async () => {
    const { prisma, db } = fakePrisma();
    const master = { invalidate: jest.fn() } as unknown as MasterDataService;
    const svc = new MasterDataChangeService(prisma, master);
    const c = change({});
    db.changes.set(c.id, c);

    expect(await svc.apply(c)).toBe(true);
    expect(db.rules.get('A1')!.minTheoryHours).toBe(12);
    expect(c.status).toBe(ChangeStatus.APPLIED);
    expect((c.previous as any).minTheoryHours).toBe(10);
    expect(master.invalidate).toHaveBeenCalled();

    // Baseline (old rule) until the effective date, new rule from it.
    expect(db.versions).toHaveLength(2);
    const old = selectVersion(db.versions, d('2026-12-31'))!;
    const neu = selectVersion(db.versions, d('2027-01-02'))!;
    expect((old.data as any).minTheoryHours).toBe(10);
    expect(old.validTo).toEqual(d('2027-01-01'));
    expect((neu.data as any).minTheoryHours).toBe(12);
    expect(neu.changeId).toBe('c1');
  });

  it('applies a change only once (a second worker finds it already APPLIED)', async () => {
    const { prisma, db } = fakePrisma();
    const svc = new MasterDataChangeService(prisma, { invalidate: jest.fn() } as unknown as MasterDataService);
    const c = change({ entity: 'FEE', key: 'IDP', payload: { amount: 450 } });
    db.changes.set(c.id, c);
    expect(await svc.apply(c)).toBe(true);
    expect(await svc.apply({ ...c, status: ChangeStatus.APPROVED })).toBe(false);
    expect(db.fees.get('IDP')!.amount).toBe(450);
  });

  it('creates a new fee and refuses a new fee without an amount', async () => {
    const { prisma, db } = fakePrisma();
    const svc = new MasterDataChangeService(prisma, { invalidate: jest.fn() } as unknown as MasterDataService);
    const ok = change({ id: 'c2', entity: 'FEE', key: 'DUPLICATE_CARD', payload: { description: 'Duplicate card', amount: 100 } });
    db.changes.set(ok.id, ok);
    await svc.apply(ok);
    expect(db.fees.get('DUPLICATE_CARD')!.amount).toBe(100);

    const bad = change({ id: 'c3', entity: 'FEE', key: 'OTHER_FEE', payload: { description: 'No amount' } });
    db.changes.set(bad.id, bad);
    await expect(svc.apply(bad)).rejects.toThrow('amount');
  });
});
