import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role, TestBookingStatus, TestOutcome, TestType, WrittenTestStatus } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory, PRACTICAL_PASS_MARK } from '@dms/shared';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { paged, pageParams } from '../common/paging';
import { scopedRegion } from '../licences/licence-access';
import { MasterDataService } from '../master-data/master-data.module';
import { PrismaService } from '../prisma/prisma.service';

// ───────────── Contract ─────────────

export type AssessmentType = 'WRITTEN' | 'PRACTICAL';
export type OverallOutcome = 'PENDING' | 'IN_PROGRESS' | 'PASS' | 'FAIL';

export interface AssessmentResult {
  id: string;
  type: AssessmentType;
  outcome: 'PASS' | 'FAIL' | 'INCOMPLETE';
  score: number | null;
  passMark: number | null;
  at: string;
  examiner: { id: string; fullName: string } | null;
  remarks: string | null;
  writtenSessionId: string | null;
}

export interface LedgerAggregate {
  theory: AssessmentResult | null;
  practical: AssessmentResult | null;
  overallOutcome: OverallOutcome;
  attempts: { written: number; practical: number };
  allRecords: AssessmentResult[];
  latestAt: string | null;
}

// ───────────── Pure aggregation (unit tested) ─────────────

/** The record shown for a stage: the pass when there is one, else the latest attempt. */
export function pickRecord(records: AssessmentResult[]): AssessmentResult | null {
  if (!records.length) return null;
  const latestFirst = [...records].sort((a, b) => b.at.localeCompare(a.at));
  return latestFirst.find((r) => r.outcome === 'PASS') ?? latestFirst[0];
}

/**
 * One ledger row (driver + category): theory and practical records, overall outcome and attempt counts.
 * PASS = practical passed; IN_PROGRESS = a written test running or a booking checked in; FAIL = the
 * latest result of the current stage failed; otherwise PENDING. Incomplete practical tests are not attempts.
 */
export function aggregateLedger(records: AssessmentResult[], live: { inProgress: boolean; lastActivityAt?: string | null } = { inProgress: false }): LedgerAggregate {
  const all = [...records].sort((a, b) => b.at.localeCompare(a.at));
  const written = all.filter((r) => r.type === 'WRITTEN');
  const practical = all.filter((r) => r.type === 'PRACTICAL');
  const theory = pickRecord(written);
  const prac = pickRecord(practical);
  const theoryPassed = written.some((r) => r.outcome === 'PASS');
  const practicalPassed = practical.some((r) => r.outcome === 'PASS');
  let overallOutcome: OverallOutcome;
  if (practicalPassed) overallOutcome = 'PASS';
  else if (live.inProgress) overallOutcome = 'IN_PROGRESS';
  else {
    const stage = (theoryPassed ? practical : written).filter((r) => r.outcome !== 'INCOMPLETE');
    overallOutcome = stage[0]?.outcome === 'FAIL' ? 'FAIL' : 'PENDING';
  }
  const latest = [all[0]?.at ?? null, live.lastActivityAt ?? null].filter((x): x is string => !!x).sort().pop() ?? null;
  return {
    theory,
    practical: prac,
    overallOutcome,
    attempts: { written: written.filter((r) => r.outcome !== 'INCOMPLETE').length, practical: practical.filter((r) => r.outcome !== 'INCOMPLETE').length },
    allRecords: all,
    latestAt: latest,
  };
}

/** Training complete against the minimum hours of the category. */
export function trainingComplete(sum: { theory: number; practical: number; records: number }, min: { minTheoryHours: number; minPracticalHours: number }) {
  return sum.records > 0 && sum.theory >= min.minTheoryHours && sum.practical >= min.minPracticalHours;
}

/** The written session a CBT result came from (evidence "CBT:<id>;…"). */
export function writtenSessionIdOf(evidenceRef: string | null | undefined) {
  const m = /(?:^|;)CBT:([^;]+)/.exec(evidenceRef ?? '');
  return m ? m[1] : null;
}

const key = (driverId: string, category: string) => `${driverId}|${category}`;

interface LedgerQuery {
  category?: string;
  institutionId?: string;
  outcome?: string;
  q?: string;
  page?: string;
  limit?: string;
}

/**
 * Assessment ledger (exam parity): candidates awaiting a test, every recorded result per driver
 * and category with the overall outcome, and headline figures. Regional staff see their region;
 * applicants see only their own record.
 */
@Injectable()
export class AssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly master: MasterDataService,
  ) {}

  /** Drivers the caller may see (region, own record for applicants) and the NDIN / name search. */
  private async driverScope(actor: AuthUser, q?: string): Promise<Prisma.DriverWhereInput> {
    const and: Prisma.DriverWhereInput[] = [];
    if (actor.role === Role.APPLICANT) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      and.push({ id: me?.driverId ?? '-' });
    } else {
      const region = scopedRegion(actor);
      if (region) and.push({ region });
    }
    const term = q?.trim();
    if (term) and.push({ OR: [{ ndin: { contains: term.toUpperCase() } }, { fullName: { contains: term, mode: 'insensitive' } }] });
    return and.length ? { AND: and } : {};
  }

  private category(c?: string) {
    return c && (LICENCE_CATEGORIES as readonly string[]).includes(c) ? c : undefined;
  }

  /** Pairs (driver + category) trained at an institution, or null when not filtered. */
  private async institutionPairs(institutionId?: string) {
    if (!institutionId) return null;
    const rows = await this.prisma.trainingRecord.findMany({ where: { institutionId }, select: { driverId: true, category: true }, distinct: ['driverId', 'category'] });
    return new Set(rows.map((r) => key(r.driverId, r.category)));
  }

  // ─────────── Awaiting candidates ───────────

  private async awaiting(actor: AuthUser, f: { category?: string; institutionId?: string; q?: string }) {
    const category = this.category(f.category);
    const driverWhere = await this.driverScope(actor, f.q);
    const sums = await this.prisma.trainingRecord.groupBy({
      by: ['driverId', 'category'],
      where: { ...(category ? { category } : {}), driver: { mergedIntoId: null, ...driverWhere } },
      _sum: { theoryHours: true, practicalHours: true },
      _max: { completedAt: true },
      _count: { _all: true },
    });
    const instPairs = await this.institutionPairs(f.institutionId);
    const rules = new Map<string, { minTheoryHours: number; minPracticalHours: number }>();
    for (const c of new Set(sums.map((s) => s.category))) {
      if (!(LICENCE_CATEGORIES as readonly string[]).includes(c)) continue;
      const r = await this.master.eligibilityRule(c as LicenceCategory);
      rules.set(c, { minTheoryHours: r.minTheoryHours, minPracticalHours: r.minPracticalHours });
    }
    const complete = sums.filter((s) => {
      const min = rules.get(s.category);
      if (!min || (instPairs && !instPairs.has(key(s.driverId, s.category)))) return false;
      return trainingComplete({ theory: s._sum.theoryHours ?? 0, practical: s._sum.practicalHours ?? 0, records: s._count._all }, min);
    });
    if (!complete.length) return [];
    const driverIds = [...new Set(complete.map((s) => s.driverId))];
    const results = await this.prisma.testResult.findMany({
      where: { driverId: { in: driverIds }, ...(category ? { category } : {}) },
      select: { driverId: true, category: true, type: true, outcome: true, passed: true },
    });
    const out: { driverId: string; category: string; stage: AssessmentType; trainingCompletedAt: Date | null; attempts: number }[] = [];
    for (const s of complete) {
      const mine = results.filter((r) => r.driverId === s.driverId && r.category === s.category);
      if (mine.some((r) => r.type === TestType.PRACTICAL && r.passed)) continue;
      const stage: AssessmentType = mine.some((r) => r.type === TestType.WRITTEN && r.passed) ? 'PRACTICAL' : 'WRITTEN';
      out.push({ driverId: s.driverId, category: s.category, stage, trainingCompletedAt: s._max.completedAt, attempts: mine.filter((r) => r.type === stage && r.outcome !== TestOutcome.INCOMPLETE).length });
    }
    return out.sort((a, b) => (b.trainingCompletedAt?.getTime() ?? 0) - (a.trainingCompletedAt?.getTime() ?? 0));
  }

  async candidates(actor: AuthUser, f: LedgerQuery) {
    const all = await this.awaiting(actor, f);
    const { page, limit, skip } = pageParams(f.page, f.limit);
    const slice = all.slice(skip, skip + limit);
    const [drivers, training] = await Promise.all([
      this.prisma.driver.findMany({ where: { id: { in: slice.map((s) => s.driverId) } }, select: { id: true, ndin: true, fullName: true, region: true } }),
      this.prisma.trainingRecord.findMany({
        where: { OR: slice.map((s) => ({ driverId: s.driverId, category: s.category })), ...(f.institutionId ? { institutionId: f.institutionId } : {}) },
        select: { driverId: true, category: true, institutionId: true, completedAt: true },
        orderBy: { completedAt: 'desc' },
      }),
    ]);
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: training.map((t) => t.institutionId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const items = slice.map((s) => {
      const t = training.find((r) => r.driverId === s.driverId && r.category === s.category && r.institutionId);
      const org = t ? orgs.find((o) => o.id === t.institutionId) : undefined;
      return {
        driver: drivers.find((d) => d.id === s.driverId) ?? { id: s.driverId, ndin: '', fullName: '', region: null },
        category: s.category,
        stage: s.stage,
        institution: org ? { id: org.id, name: org.name } : null,
        trainingCompletedAt: s.trainingCompletedAt?.toISOString() ?? null,
        attempts: s.attempts,
      };
    });
    return paged(items, all.length, page, limit);
  }

  // ─────────── Results ledger ───────────

  async list(actor: AuthUser, f: LedgerQuery) {
    const category = this.category(f.category);
    const driverWhere = await this.driverScope(actor, f.q);
    const instPairs = await this.institutionPairs(f.institutionId);
    const [results, running, bookings] = await Promise.all([
      this.prisma.testResult.findMany({
        where: { ...(category ? { category } : {}), driver: driverWhere },
        select: { id: true, driverId: true, category: true, type: true, outcome: true, score: true, takenAt: true, examinerId: true, remarks: true, evidenceRef: true, gradingSheet: true },
        orderBy: { takenAt: 'desc' },
        take: 20000,
      }),
      this.prisma.writtenTestSession.findMany({ where: { status: WrittenTestStatus.IN_PROGRESS, ...(category ? { category } : {}), driver: driverWhere }, select: { driverId: true, category: true, startedAt: true } }),
      this.prisma.testBooking.findMany({ where: { status: { in: [TestBookingStatus.BOOKED, TestBookingStatus.CHECKED_IN] }, ...(category ? { category } : {}) }, select: { driverId: true, category: true, status: true, createdAt: true, checkedInAt: true } }),
    ]);
    // Bookings have no driver relation: keep those of drivers in scope.
    let bookingRows = bookings;
    if (Object.keys(driverWhere).length && bookings.length) {
      const ok = new Set((await this.prisma.driver.findMany({ where: { id: { in: [...new Set(bookings.map((b) => b.driverId))] }, ...driverWhere }, select: { id: true } })).map((d) => d.id));
      bookingRows = bookings.filter((b) => ok.has(b.driverId));
    }

    const writtenIds = results.map((r) => writtenSessionIdOf(r.evidenceRef)).filter((x): x is string => !!x);
    const passMarks = new Map((await this.prisma.writtenTestSession.findMany({ where: { id: { in: writtenIds } }, select: { id: true, passMark: true } })).map((w) => [w.id, w.passMark]));

    type Group = { driverId: string; category: string; records: (AssessmentResult & { examinerId: string })[]; inProgress: boolean; lastActivity: string | null };
    const groups = new Map<string, Group>();
    const group = (driverId: string, category: string) => {
      const k = key(driverId, category);
      let g = groups.get(k);
      if (!g) groups.set(k, (g = { driverId, category, records: [], inProgress: false, lastActivity: null }));
      return g;
    };
    const touch = (g: Group, at: Date | null) => {
      const iso = at?.toISOString() ?? null;
      if (iso && (!g.lastActivity || iso > g.lastActivity)) g.lastActivity = iso;
    };
    for (const r of results) {
      const ws = r.type === TestType.WRITTEN ? writtenSessionIdOf(r.evidenceRef) : null;
      const sheetMark = (r.gradingSheet as { passMark?: number } | null)?.passMark;
      group(r.driverId, r.category).records.push({
        id: r.id,
        type: r.type,
        outcome: r.outcome,
        score: r.outcome === TestOutcome.INCOMPLETE ? null : r.score,
        passMark: r.type === TestType.WRITTEN ? (ws ? passMarks.get(ws) ?? null : null) : sheetMark ?? PRACTICAL_PASS_MARK,
        at: r.takenAt.toISOString(),
        examiner: null,
        examinerId: r.examinerId,
        remarks: r.remarks,
        writtenSessionId: ws,
      });
    }
    for (const w of running) {
      const g = group(w.driverId, w.category);
      g.inProgress = true;
      touch(g, w.startedAt);
    }
    for (const b of bookingRows) {
      const g = group(b.driverId, b.category);
      if (b.status === TestBookingStatus.CHECKED_IN) g.inProgress = true;
      touch(g, b.checkedInAt ?? b.createdAt);
    }

    const wanted = f.outcome && ['PASS', 'FAIL', 'PENDING', 'IN_PROGRESS'].includes(f.outcome) ? f.outcome : undefined;
    const rows = [...groups.values()]
      .filter((g) => !instPairs || instPairs.has(key(g.driverId, g.category)))
      .map((g) => ({ g, agg: aggregateLedger(g.records, { inProgress: g.inProgress, lastActivityAt: g.lastActivity }) }))
      .filter((r) => !wanted || r.agg.overallOutcome === wanted)
      .sort((a, b) => (b.agg.latestAt ?? '').localeCompare(a.agg.latestAt ?? ''));

    const { page, limit, skip } = pageParams(f.page, f.limit);
    const slice = rows.slice(skip, skip + limit);
    const examinerIds = [...new Set(slice.flatMap((r) => r.g.records.map((x) => x.examinerId)))];
    const [drivers, examiners] = await Promise.all([
      this.prisma.driver.findMany({ where: { id: { in: slice.map((r) => r.g.driverId) } }, select: { id: true, ndin: true, fullName: true, region: true } }),
      this.prisma.user.findMany({ where: { id: { in: examinerIds } }, select: { id: true, fullName: true } }),
    ]);
    const ex = new Map(examiners.map((u) => [u.id, u]));
    const finish = (r: (AssessmentResult & { examinerId?: string }) | null): AssessmentResult | null => {
      if (!r) return null;
      const { examinerId, ...rest } = r;
      return { ...rest, examiner: examinerId ? ex.get(examinerId) ?? null : null };
    };
    const items = slice.map(({ g, agg }) => ({
      driver: drivers.find((d) => d.id === g.driverId) ?? { id: g.driverId, ndin: '', fullName: '', region: null },
      category: g.category,
      theory: finish(agg.theory),
      practical: finish(agg.practical),
      overallOutcome: agg.overallOutcome,
      attempts: agg.attempts,
      allRecords: agg.allRecords.map((r) => finish(r)!),
      latestAt: agg.latestAt,
    }));
    return paged(items, rows.length, page, limit);
  }

  // ─────────── Headline figures ───────────

  async stats(actor: AuthUser) {
    const driverWhere = await this.driverScope(actor);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const where: Prisma.TestResultWhereInput = { driver: driverWhere };
    const [awaiting, results, todayCount, passed] = await Promise.all([
      this.awaiting(actor, {}),
      this.prisma.testResult.count({ where }),
      this.prisma.testResult.count({ where: { ...where, takenAt: { gte: today } } }),
      this.prisma.testResult.count({ where: { ...where, outcome: TestOutcome.PASS } }),
    ]);
    return { awaiting: awaiting.length, results, today: todayCount, passed, notPassed: results - passed, passRate: results ? Math.round((passed / results) * 100) : 0 };
  }
}

const LEDGER_READERS = [
  Role.TEST_CENTRE_MANAGER,
  Role.EXAMINER,
  Role.INVIGILATOR,
  Role.LICENSING_OFFICER,
  Role.LICENSING_APPROVER,
  Role.LICENSING_SUPERVISOR,
  Role.REGIONAL_SUPERVISOR,
  Role.MOL_REVIEWER,
  Role.ANALYST,
  Role.AUDITOR,
];

@ApiTags('assessments')
@ApiBearerAuth()
@Controller('assessments')
export class AssessmentsController {
  constructor(private readonly svc: AssessmentsService) {}

  @Roles(...LEDGER_READERS)
  @Get('stats')
  stats(@CurrentUser() u: AuthUser) {
    return this.svc.stats(u);
  }

  @Roles(...LEDGER_READERS)
  @Get('candidates')
  candidates(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    return this.svc.candidates(u, { category: q.category, institutionId: q.institutionId, q: q.q, page: q.page, limit: q.limit });
  }

  /** Applicants get their own record only. */
  @Roles(...LEDGER_READERS, Role.APPLICANT)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    return this.svc.list(u, { category: q.category, institutionId: q.institutionId, outcome: q.outcome, q: q.q, page: q.page, limit: q.limit });
  }
}
