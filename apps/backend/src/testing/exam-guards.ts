/**
 * Exam guards shared by the written-test kiosk, the test centre and the national test record:
 * separation of duties, candidate eligibility and pass locks. Pure checks are exported separately
 * so they can be unit tested without a database.
 */
import { LicenceStatus, Prisma, PrismaClient, TestOutcome, TestType } from '@prisma/client';
import { AppException } from '../common/errors';

type Db = Pick<PrismaClient, 'user' | 'driver' | 'licence' | 'testResult'> | Prisma.TransactionClient;

// ───────────── Pure checks ─────────────

/** A person never supervises, checks in, examines or grades their own test. */
export function assertNotOwnTest(actorDriverId: string | null | undefined, candidateDriverId: string, what = 'conduct') {
  if (actorDriverId && actorDriverId === candidateDriverId) {
    throw AppException.forbidden('EXAM_SEPARATION_OF_DUTIES', `Separation of duties: you cannot ${what} your own test`, { driverId: candidateDriverId });
  }
}

/** Why a candidate may not be booked or tested, or null when eligible. */
export function ineligibilityReason(
  driver: { mergedIntoId: string | null },
  licence: { status: LicenceStatus; retestRequired: boolean } | null,
): { reason: string; status?: LicenceStatus | 'MERGED' } | null {
  if (driver.mergedIntoId) return { reason: 'This record was merged into another; book under the surviving record', status: 'MERGED' };
  if (licence && (licence.status === LicenceStatus.SUSPENDED || licence.status === LicenceStatus.REVOKED) && !licence.retestRequired) {
    return { reason: `The candidate's licence is ${licence.status.toLowerCase()}; no test can be booked or started`, status: licence.status };
  }
  return null;
}

/** A pass is locked (no new attempt) unless a re-test was ordered. */
export function passLocked(hasPass: boolean, retestRequired: boolean) {
  return hasPass && !retestRequired;
}

/** Outcome stored with a result: INCOMPLETE when asked, else from the pass decision. */
export function outcomeOf(passed: boolean, incomplete = false): TestOutcome {
  if (incomplete) return TestOutcome.INCOMPLETE;
  return passed ? TestOutcome.PASS : TestOutcome.FAIL;
}

export interface AttemptRow {
  driverId: string;
  category: string;
  type: TestType;
  outcome: TestOutcome;
  takenAt: Date;
}

/**
 * Attempt number of a test: prior results of the same driver, category and type (incomplete
 * practical tests do not count) taken before `before` (null = now), plus one.
 */
export function attemptNumber(results: AttemptRow[], q: { driverId: string; category: string; type: TestType; before?: Date | null }) {
  const limit = q.before ? q.before.getTime() : Number.POSITIVE_INFINITY;
  return (
    results.filter((r) => r.driverId === q.driverId && r.category === q.category && r.type === q.type && r.outcome !== TestOutcome.INCOMPLETE && r.takenAt.getTime() < limit).length + 1
  );
}

// ───────────── Database checks ─────────────

export async function assertSeparation(db: Db, actorId: string, candidateDriverId: string, what?: string) {
  const me = await db.user.findUnique({ where: { id: actorId }, select: { driverId: true } });
  assertNotOwnTest(me?.driverId, candidateDriverId, what);
}

/** Loads the candidate and refuses merged records and suspended / revoked licences (unless a re-test was ordered). */
export async function assertCandidateEligible(db: Db, driverId: string) {
  const driver = await db.driver.findUnique({ where: { id: driverId }, select: { id: true, mergedIntoId: true, fullName: true } });
  if (!driver) throw AppException.notFound('EXAM_DRIVER_NOT_FOUND', 'Driver not found', { driverId });
  const licence = await db.licence.findUnique({ where: { driverId }, select: { status: true, retestRequired: true } });
  const why = ineligibilityReason(driver, licence);
  if (why) throw AppException.badRequest('EXAM_CANDIDATE_INELIGIBLE', why.reason, { driverId, status: why.status ?? null });
  return { driver, retestRequired: !!licence?.retestRequired };
}

/** Refuses a new attempt when a pass of this type is already recorded for the category (unless a re-test was ordered). */
export async function assertNoLockedPass(db: Db, driverId: string, category: string, type: TestType, retestRequired?: boolean, who = 'The candidate') {
  const pass = await db.testResult.findFirst({ where: { driverId, category, type, passed: true }, select: { id: true } });
  let retest = retestRequired;
  if (retest === undefined) retest = !!(await db.licence.findUnique({ where: { driverId }, select: { retestRequired: true } }))?.retestRequired;
  if (passLocked(!!pass, retest)) {
    throw AppException.conflict('EXAM_PASS_ALREADY_LOCKED', `${who} has already passed the ${category} ${type.toLowerCase()} test`, { driverId, category, type });
  }
}
