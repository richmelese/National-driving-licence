import { HttpStatus } from '@nestjs/common';
import { LicenceStatus, Role, TestOutcome, TestType, WrittenTestStatus } from '@prisma/client';
import { AppException } from '../common/errors';
import { paged, pageParams } from '../common/paging';
import { LicencesService } from '../licences/licences.service';
import { aggregateLedger, AssessmentResult, pickRecord, trainingComplete, writtenSessionIdOf } from './assessments';
import { assertNotOwnTest, attemptNumber, ineligibilityReason, outcomeOf, passLocked } from './exam-guards';
import { endCodeOf, TestingService } from './testing.service';

const examiner = { id: 'ex-1', role: Role.EXAMINER, roles: [Role.EXAMINER] } as any;

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e instanceof AppException ? e.code : `not an AppException: ${(e as Error).message}`;
  }
  return 'no error';
}

describe('stable error codes', () => {
  it('carries code, message and params in the JSON body', () => {
    const e = AppException.forbidden('EXAM_SEPARATION_OF_DUTIES', 'nope', { driverId: 'd-1' });
    expect(e.getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(e.getResponse()).toEqual({ statusCode: 403, message: 'nope', code: 'EXAM_SEPARATION_OF_DUTIES', params: { driverId: 'd-1' } });
    expect(AppException.badRequest('EXAM_NOTES_REQUIRED', 'x').getResponse()).toEqual({ statusCode: 400, message: 'x', code: 'EXAM_NOTES_REQUIRED' });
  });

  it('pages within 1..100', () => {
    expect(pageParams('3', '10')).toEqual({ page: 3, limit: 10, skip: 20 });
    expect(pageParams('0', '1000')).toEqual({ page: 1, limit: 100, skip: 0 });
    expect(pageParams(undefined, undefined)).toEqual({ page: 1, limit: 25, skip: 0 });
    expect(paged([1, 2], 51, 1, 25)).toEqual({ items: [1, 2], total: 51, page: 1, limit: 25, totalPages: 3 });
  });
});

describe('exam guards', () => {
  it('separation of duties: nobody conducts their own test', () => {
    expect(() => assertNotOwnTest('d-1', 'd-1', 'grade')).toThrow('your own test');
    expect(() => assertNotOwnTest(null, 'd-1')).not.toThrow();
    expect(() => assertNotOwnTest('d-2', 'd-1')).not.toThrow();
  });

  it('merged records and suspended / revoked licences are ineligible unless a re-test was ordered', () => {
    expect(ineligibilityReason({ mergedIntoId: 'd-9' }, null)?.status).toBe('MERGED');
    expect(ineligibilityReason({ mergedIntoId: null }, { status: LicenceStatus.SUSPENDED, retestRequired: false })?.status).toBe(LicenceStatus.SUSPENDED);
    expect(ineligibilityReason({ mergedIntoId: null }, { status: LicenceStatus.REVOKED, retestRequired: false })?.reason).toContain('revoked');
    expect(ineligibilityReason({ mergedIntoId: null }, { status: LicenceStatus.SUSPENDED, retestRequired: true })).toBeNull();
    expect(ineligibilityReason({ mergedIntoId: null }, { status: LicenceStatus.ACTIVE, retestRequired: false })).toBeNull();
    expect(ineligibilityReason({ mergedIntoId: null }, null)).toBeNull();
  });

  it('a pass is locked unless a re-test was ordered; outcomes follow the decision', () => {
    expect(passLocked(true, false)).toBe(true);
    expect(passLocked(true, true)).toBe(false);
    expect(passLocked(false, false)).toBe(false);
    expect(outcomeOf(true)).toBe(TestOutcome.PASS);
    expect(outcomeOf(false)).toBe(TestOutcome.FAIL);
    expect(outcomeOf(false, true)).toBe(TestOutcome.INCOMPLETE);
  });

  it('attempt numbers count earlier results of the same type, never incomplete tests', () => {
    const t = (iso: string) => new Date(iso);
    const rows = [
      { driverId: 'd', category: 'B2', type: TestType.WRITTEN, outcome: TestOutcome.FAIL, takenAt: t('2026-01-01') },
      { driverId: 'd', category: 'B2', type: TestType.WRITTEN, outcome: TestOutcome.PASS, takenAt: t('2026-02-01') },
      { driverId: 'd', category: 'B2', type: TestType.PRACTICAL, outcome: TestOutcome.INCOMPLETE, takenAt: t('2026-03-01') },
      { driverId: 'd', category: 'B2', type: TestType.PRACTICAL, outcome: TestOutcome.FAIL, takenAt: t('2026-04-01') },
      { driverId: 'd', category: 'C1', type: TestType.WRITTEN, outcome: TestOutcome.FAIL, takenAt: t('2026-01-15') },
      { driverId: 'x', category: 'B2', type: TestType.WRITTEN, outcome: TestOutcome.FAIL, takenAt: t('2026-01-15') },
    ];
    expect(attemptNumber(rows, { driverId: 'd', category: 'B2', type: TestType.WRITTEN })).toBe(3);
    expect(attemptNumber(rows, { driverId: 'd', category: 'B2', type: TestType.WRITTEN, before: t('2026-02-01') })).toBe(2);
    expect(attemptNumber(rows, { driverId: 'd', category: 'B2', type: TestType.PRACTICAL })).toBe(2);
    expect(attemptNumber(rows, { driverId: 'd', category: 'B2', type: TestType.PRACTICAL, before: t('2026-04-01') })).toBe(1);
    expect(attemptNumber([], { driverId: 'd', category: 'A1', type: TestType.WRITTEN })).toBe(1);
  });

  it('end codes follow the session status', () => {
    expect(endCodeOf(WrittenTestStatus.IN_PROGRESS)).toBeNull();
    expect(endCodeOf(WrittenTestStatus.TIMED_OUT)).toBe('TIMED_OUT');
    expect(endCodeOf(WrittenTestStatus.TERMINATED)).toBe('TERMINATED');
    expect(endCodeOf(WrittenTestStatus.SUBMITTED)).toBe('SUBMITTED');
  });
});

describe('assessment ledger aggregation', () => {
  const rec = (over: Partial<AssessmentResult>): AssessmentResult => ({ id: Math.random().toString(36), type: 'WRITTEN', outcome: 'FAIL', score: 50, passMark: 80, at: '2026-01-01T00:00:00.000Z', examiner: null, remarks: null, writtenSessionId: null, ...over });

  it('prefers the pass, else the latest record', () => {
    const a = rec({ at: '2026-01-01T00:00:00.000Z', outcome: 'PASS' });
    const b = rec({ at: '2026-02-01T00:00:00.000Z' });
    expect(pickRecord([b, a])).toBe(a);
    expect(pickRecord([rec({ at: '2026-01-01T00:00:00.000Z' }), b])).toBe(b);
    expect(pickRecord([])).toBeNull();
  });

  it('derives the overall outcome and attempts', () => {
    expect(aggregateLedger([]).overallOutcome).toBe('PENDING');
    expect(aggregateLedger([], { inProgress: true }).overallOutcome).toBe('IN_PROGRESS');
    expect(aggregateLedger([rec({})]).overallOutcome).toBe('FAIL');
    // Written passed, practical not yet taken → pending.
    const wp = rec({ outcome: 'PASS', score: 90, at: '2026-02-01T00:00:00.000Z' });
    expect(aggregateLedger([rec({}), wp]).overallOutcome).toBe('PENDING');
    // An incomplete practical is not a fail and not an attempt.
    const inc = rec({ type: 'PRACTICAL', outcome: 'INCOMPLETE', score: null, at: '2026-03-01T00:00:00.000Z' });
    const agg = aggregateLedger([rec({}), wp, inc]);
    expect(agg.overallOutcome).toBe('PENDING');
    expect(agg.attempts).toEqual({ written: 2, practical: 0 });
    expect(agg.theory).toBe(wp);
    expect(agg.practical).toBe(inc);
    expect(agg.latestAt).toBe('2026-03-01T00:00:00.000Z');
    const pf = rec({ type: 'PRACTICAL', outcome: 'FAIL', at: '2026-04-01T00:00:00.000Z' });
    expect(aggregateLedger([wp, inc, pf]).overallOutcome).toBe('FAIL');
    expect(aggregateLedger([wp, pf], { inProgress: true }).overallOutcome).toBe('IN_PROGRESS');
    const pp = rec({ type: 'PRACTICAL', outcome: 'PASS', at: '2026-05-01T00:00:00.000Z' });
    const done = aggregateLedger([wp, pf, pp], { inProgress: true, lastActivityAt: '2026-06-01T00:00:00.000Z' });
    expect(done.overallOutcome).toBe('PASS');
    expect(done.practical).toBe(pp);
    expect(done.allRecords.map((r) => r.at)).toEqual(['2026-05-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z']);
    expect(done.latestAt).toBe('2026-06-01T00:00:00.000Z');
  });

  it('reads training completion and CBT evidence', () => {
    expect(trainingComplete({ theory: 30, practical: 30, records: 2 }, { minTheoryHours: 30, minPracticalHours: 30 })).toBe(true);
    expect(trainingComplete({ theory: 30, practical: 10, records: 1 }, { minTheoryHours: 30, minPracticalHours: 30 })).toBe(false);
    expect(trainingComplete({ theory: 0, practical: 0, records: 0 }, { minTheoryHours: 0, minPracticalHours: 0 })).toBe(false);
    expect(writtenSessionIdOf('CBT:abc-1;TIMED_OUT;VIOLATIONS:2')).toBe('abc-1');
    expect(writtenSessionIdOf('BOOKING:x;GPS:1,2')).toBeNull();
    expect(writtenSessionIdOf(null)).toBeNull();
  });
});

function examPrisma(over: { userDriverId?: string | null; licence?: any; driver?: any; writtenPass?: boolean; open?: any } = {}) {
  const prisma: any = {
    user: { findUnique: jest.fn(async () => ({ driverId: over.userDriverId ?? null })) },
    driver: { findUnique: jest.fn(async () => over.driver === undefined ? { id: 'd-1', mergedIntoId: null, fullName: 'Candidate' } : over.driver) },
    licence: { findUnique: jest.fn(async () => over.licence ?? null) },
    testResult: { findFirst: jest.fn(async () => (over.writtenPass ? { id: 'r-1' } : null)), count: jest.fn(async () => 0), create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })) },
    learnerPermit: { findFirst: jest.fn(async () => ({ id: 'lp' })) },
    writtenTestSession: {
      findFirst: jest.fn(async () => over.open ?? null),
      update: jest.fn(async ({ data }: any) => ({ ...over.open, ...data })),
      create: jest.fn(async ({ data }: any) => ({ id: 'ws-new', ...data })),
    },
    testBlueprint: { findUnique: jest.fn(async () => null) },
  };
  return prisma;
}

describe('written test start guards (TestingService.createSession)', () => {
  const input = { driverId: 'd-1', category: 'B2', supervisorId: 'ex-1', language: 'en' };

  it('refuses the supervisor\'s own test', async () => {
    const prisma = examPrisma({ userDriverId: 'd-1' });
    expect(await codeOf(new TestingService(prisma, {} as any, {} as any).createSession(input))).toBe('EXAM_SEPARATION_OF_DUTIES');
  });

  it('refuses a candidate with a suspended licence, and a merged record', async () => {
    expect(await codeOf(new TestingService(examPrisma({ licence: { status: LicenceStatus.SUSPENDED, retestRequired: false } }), {} as any, {} as any).createSession(input))).toBe('EXAM_CANDIDATE_INELIGIBLE');
    expect(await codeOf(new TestingService(examPrisma({ driver: { id: 'd-1', mergedIntoId: 'd-2' } }), {} as any, {} as any).createSession(input))).toBe('EXAM_CANDIDATE_INELIGIBLE');
    expect(await codeOf(new TestingService(examPrisma({ driver: null }), {} as any, {} as any).createSession(input))).toBe('EXAM_DRIVER_NOT_FOUND');
  });

  it('refuses a new attempt after a locked written pass', async () => {
    expect(await codeOf(new TestingService(examPrisma({ writtenPass: true }), {} as any, {} as any).createSession(input))).toBe('EXAM_PASS_ALREADY_LOCKED');
  });

  it('walk-in resume returns the running session (handed over) instead of refusing', async () => {
    const open = { id: 'ws-open', driverId: 'd-1', category: 'B2', examinerId: 'ex-0', expiresAt: new Date(Date.now() + 20 * 60_000), status: WrittenTestStatus.IN_PROGRESS };
    const prisma = examPrisma({ open });
    const svc = new TestingService(prisma, {} as any, {} as any);
    await expect(svc.createSession(input)).rejects.toThrow('already in progress');
    const r = await svc.createSession({ ...input, resume: true });
    expect(r).toMatchObject({ id: 'ws-open', examinerId: 'ex-1' });
    expect(prisma.writtenTestSession.create).not.toHaveBeenCalled();
  });
});

describe('national practical record (LicencesService.recordTest)', () => {
  function svc(prisma: any) {
    const s = new LicencesService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    jest.spyOn(s, 'assertIndependentExaminer').mockResolvedValue(undefined);
    return s;
  }
  const base = { driverId: 'd-1', category: 'B2' as any, type: TestType.PRACTICAL, evidenceRef: 'GPS:1,2' };
  // findFirst: first call = written pass (exists), second = practical pass lookup.
  const prismaWith = (practicalPass: boolean, extra: any = {}) => {
    const p = examPrisma(extra);
    p.testResult.findFirst = jest.fn(async ({ where }: any) => (where.type === TestType.WRITTEN ? { id: 'w' } : practicalPass ? { id: 'p' } : null));
    return p;
  };

  it('refuses a pass below the practical pass mark', async () => {
    expect(await codeOf(svc(prismaWith(false)).recordTest({ ...base, score: 50, passed: true }, examiner))).toBe('EXAM_PASS_BELOW_MINIMUM');
  });

  it('requires remarks on a fail and on an incomplete test', async () => {
    expect(await codeOf(svc(prismaWith(false)).recordTest({ ...base, score: 40, passed: false }, examiner))).toBe('EXAM_NOTES_REQUIRED');
    expect(await codeOf(svc(prismaWith(false)).recordTest({ ...base, outcome: 'INCOMPLETE' } as any, examiner))).toBe('EXAM_NOTES_REQUIRED');
  });

  it('refuses a second practical pass unless a re-test was ordered', async () => {
    expect(await codeOf(svc(prismaWith(true)).recordTest({ ...base, score: 85, passed: true }, examiner))).toBe('EXAM_PASS_ALREADY_LOCKED');
    const p = prismaWith(true, { licence: { status: LicenceStatus.ACTIVE, retestRequired: true } });
    await expect(svc(p).recordTest({ ...base, score: 85, passed: true }, examiner)).resolves.toMatchObject({ passed: true, outcome: TestOutcome.PASS });
  });

  it('refuses the examiner\'s own test', async () => {
    expect(await codeOf(svc(prismaWith(false, { userDriverId: 'd-1' })).recordTest({ ...base, score: 85, passed: true }, examiner))).toBe('EXAM_SEPARATION_OF_DUTIES');
  });

  it('records an incomplete test as INCOMPLETE, not passed', async () => {
    const p = prismaWith(false);
    const r = await svc(p).recordTest({ ...base, outcome: 'INCOMPLETE', remarks: 'Vehicle broke down' } as any, examiner);
    expect(r).toMatchObject({ passed: false, outcome: TestOutcome.INCOMPLETE, remarks: 'Vehicle broke down', score: 0 });
  });
});
