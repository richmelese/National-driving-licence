import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, ProctorViolationType, Role, TestBookingStatus, TestOutcome, TestType, WrittenTestStatus } from '@prisma/client';
import { LicenceCategory } from '@dms/shared';
import { createHash } from 'crypto';
import { AuthUser, userHas } from '../common/auth';
import { AppException } from '../common/errors';
import { paged, pageParams } from '../common/paging';
import { NotificationsService } from '../common/notifications.service';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertCandidateEligible, assertNoLockedPass, assertSeparation, outcomeOf } from './exam-guards';
import { grade, GradeItem, isExpired, SUBMIT_GRACE_SECONDS, TopicScore, violationOutcome } from './exam-rules';
import { availableLanguages, drawQuestions, LANGUAGE_NAMES, localize, testRules } from './question-pool';

export interface StartTestInput {
  driverId: string;
  category: LicenceCategory;
  testCentre?: string;
}

export interface CreateSessionInput {
  driverId: string;
  category: string;
  supervisorId: string;
  testCentre?: string;
  language: string;
  /** Camera proctoring required (default: on for CBT). */
  cameraRequired?: boolean;
  /** Violations after which the test is submitted automatically. */
  maxViolations?: number;
  /** Walk-in: return the candidate's running test (handed over to this supervisor) instead of refusing. */
  resume?: boolean;
}

/** Machine-readable end of a written test, for the scorecard (the free-text endReason stays). */
export type WrittenEndCode = 'SUBMITTED' | 'TIMED_OUT' | 'TERMINATED' | 'VOID';
export function endCodeOf(status: WrittenTestStatus): WrittenEndCode | null {
  return status === WrittenTestStatus.IN_PROGRESS ? null : (status as WrittenEndCode);
}

export interface WrittenListQuery {
  driverId?: string;
  status?: string;
  category?: string;
  q?: string;
  page?: string | number;
  limit?: string | number;
  paged?: string;
}

export const DEFAULT_MAX_VIOLATIONS = 5;
/** Repeated violations of the same type within this window count once (blur + tab events fire together). */
const VIOLATION_DEDUP_MS = 3000;

const VIEW_SELECT = {
  id: true,
  topic: true,
  points: true,
  text: true,
  textAm: true,
  options: true,
  optionImages: true,
  optionLayout: true,
  explanation: true,
  translations: true,
  imageUrl: true,
} as const;

/** Computer-based written test (§5.4.2, W6.2): drawing, presenting, autosave, proctoring, scoring. */
@Injectable()
export class TestingService {
  private readonly logger = new Logger(TestingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly licences: LicencesService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Per-session option order: deterministic (derived from session + question id) so it needs no storage,
   * but different for every candidate, so the position of the correct answer reveals nothing.
   * Returns displayed position → original option index.
   */
  static optionOrder(sessionId: string, questionId: string, n: number): number[] {
    const seed = createHash('sha256').update(`${sessionId}:${questionId}`).digest();
    const order = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) {
      const j = seed[i % seed.length] % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }

  /**
   * Creates a CBT session after the caller has checked who may sit it. Time and pass mark come from
   * the blueprint. Refused for the supervisor's own test, an ineligible candidate and a locked pass.
   */
  async createSession(p: CreateSessionInput) {
    const { retestRequired } = await assertCandidateEligible(this.prisma, p.driverId);
    await assertSeparation(this.prisma, p.supervisorId, p.driverId, 'supervise');
    const open = await this.prisma.writtenTestSession.findFirst({ where: { driverId: p.driverId, category: p.category, status: WrittenTestStatus.IN_PROGRESS } });
    if (open) {
      if (!isExpired(open.expiresAt, new Date(), SUBMIT_GRACE_SECONDS)) {
        if (!p.resume) throw new BadRequestException('A written test for this category is already in progress');
        // Walk-in resume (browser crash, kiosk change): the same questions, answers and deadline.
        if (open.examinerId === p.supervisorId) return open;
        return this.prisma.writtenTestSession.update({ where: { id: open.id }, data: { examinerId: p.supervisorId } });
      }
      await this.finalize(open.id, WrittenTestStatus.TIMED_OUT, 'Time limit reached (closed when a new test was started)');
    }
    await assertNoLockedPass(this.prisma, p.driverId, p.category, TestType.WRITTEN, retestRequired);
    const { timeMinutes, passMark } = await testRules(this.prisma, p.category);
    const questionIds = await drawQuestions(this.prisma, p.category, p.language);
    const startedAt = new Date();
    return this.prisma.writtenTestSession.create({
      data: {
        driverId: p.driverId,
        category: p.category,
        questionIds,
        answers: [],
        examinerId: p.supervisorId,
        testCentre: p.testCentre,
        startedAt,
        language: p.language || 'en',
        durationMinutes: timeMinutes,
        expiresAt: new Date(startedAt.getTime() + timeMinutes * 60_000),
        passMark,
        cameraRequired: p.cameraRequired ?? true,
        maxViolations: p.maxViolations ?? DEFAULT_MAX_VIOLATIONS,
      },
    });
  }

  /**
   * Walk-in test started directly by a licensed examiner (kept for compatibility; scheduled tests
   * are started by the invigilator from a checked-in booking).
   */
  async start(dto: StartTestInput, actor: AuthUser) {
    await this.licences.assertIndependentExaminer(actor);
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId } });
    if (!driver) throw AppException.notFound('EXAM_DRIVER_NOT_FOUND', 'Driver not found', { driverId: dto.driverId });
    await assertSeparation(this.prisma, actor.id, driver.id, 'start');
    const training = await this.licences.trainingStatus(driver.id, dto.category);
    if (!training.complete) {
      throw new BadRequestException(`Training for ${dto.category} is not complete (theory ${training.theory}/${training.minTheoryHours} h, practical ${training.practical}/${training.minPracticalHours} h); the written test follows training`);
    }
    const s = await this.createSession({ driverId: driver.id, category: dto.category, supervisorId: actor.id, testCentre: dto.testCentre, language: 'en', resume: true });
    return this.sessionView(s.id);
  }

  /** Attempt number of a written session: earlier results of the driver for the category (+1). */
  async writtenAttemptNumber(s: { driverId: string; category: string; startedAt: Date }) {
    const prior = await this.prisma.testResult.count({ where: { driverId: s.driverId, category: s.category, type: TestType.WRITTEN, outcome: { not: TestOutcome.INCOMPLETE }, takenAt: { lt: s.startedAt } } });
    return prior + 1;
  }

  private async bookingFor(sessionId: string) {
    return this.prisma.testBooking.findFirst({ where: { writtenSessionId: sessionId }, include: { session: true } });
  }

  /** The supervising invigilator / examiner (or a Ministry administrator) runs the kiosk. */
  private assertSupervisor(s: { examinerId: string }, actor: AuthUser, what = 'open this test') {
    if (s.examinerId !== actor.id && actor.role !== Role.MOL_ADMIN) throw new ForbiddenException(`Only the supervising invigilator or examiner can ${what}`);
  }

  private async load(id: string) {
    const s = await this.prisma.writtenTestSession.findUnique({ where: { id } });
    if (!s) throw AppException.notFound('EXAM_SESSION_NOT_FOUND', 'Test session not found', { sessionId: id });
    return s;
  }

  /** Grades an in-progress session whose time ran out (beyond the grace period). Returns true when it did. */
  private async expireIfDue(s: { id: string; status: WrittenTestStatus; expiresAt: Date }) {
    if (s.status !== WrittenTestStatus.IN_PROGRESS || !isExpired(s.expiresAt, new Date(), SUBMIT_GRACE_SECONDS)) return false;
    await this.finalize(s.id, WrittenTestStatus.TIMED_OUT, 'Time limit reached');
    return true;
  }

  /**
   * The kiosk view: questions in the session order, options shuffled per session, texts in every
   * language all drawn questions exist in, saved answers and flags (for resuming after a crash).
   * Never contains the correct answer or the explanation.
   */
  async sessionView(id: string, actor?: AuthUser) {
    let s = await this.load(id);
    if (actor) this.assertSupervisor(s, actor);
    if (await this.expireIfDue(s)) s = await this.load(id);
    const [driver, rows, qs, booking, attemptNumber] = await Promise.all([
      this.prisma.driver.findUnique({ where: { id: s.driverId }, select: { ndin: true, fullName: true, fullNameAm: true } }),
      this.prisma.writtenTestAnswer.findMany({ where: { sessionId: s.id } }),
      this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: VIEW_SELECT }),
      this.bookingFor(s.id),
      this.writtenAttemptNumber(s),
    ]);
    const ordered = s.questionIds.map((qid) => qs.find((q) => q.id === qid)).filter((q): q is NonNullable<typeof q> => !!q);
    // Languages offered by the switcher: those every drawn question exists in (the session language always qualifies).
    const languages = ordered.length ? availableLanguages(ordered[0]).filter((l) => ordered.every((q) => !!localize(q, l))) : [s.language];
    if (!languages.includes(s.language)) languages.unshift(s.language);
    const language = s.language;
    const questions = ordered.map((q, n) => {
      const order = TestingService.optionOrder(s.id, q.id, q.options.length);
      const texts: Record<string, { text: string; options: string[] }> = {};
      for (const l of languages) {
        const t = localize(q, l);
        if (t) texts[l] = { text: t.text, options: order.map((i) => t.options[i]) };
      }
      const main = texts[language] ?? { text: q.text, options: order.map((i) => q.options[i]) };
      return {
        id: q.id,
        number: n + 1,
        topic: q.topic,
        points: q.points,
        text: main.text,
        textAm: language === 'en' ? q.textAm : null,
        options: main.options,
        imageUrl: q.imageUrl,
        optionImages: order.map((i) => q.optionImages[i] || null),
        optionLayout: q.optionLayout,
        texts,
      };
    });
    const byQ = new Map(rows.map((r) => [r.questionId, r]));
    const answers = ordered.map((q) => {
      const r = byQ.get(q.id);
      if (!r || r.selected === null) return -1;
      return TestingService.optionOrder(s.id, q.id, q.options.length).indexOf(r.selected);
    });
    const flags = ordered.map((q) => !!byQ.get(q.id)?.flagged);
    const ended = s.status !== WrittenTestStatus.IN_PROGRESS;
    const remainingSeconds = ended ? 0 : Math.max(0, Math.floor((s.expiresAt.getTime() - Date.now()) / 1000));
    return {
      id: s.id,
      driverId: s.driverId,
      driver,
      category: s.category,
      status: s.status,
      examinerId: s.examinerId,
      testCentre: s.testCentre,
      startedAt: s.startedAt,
      expiresAt: s.expiresAt,
      deadline: s.expiresAt,
      remainingSeconds,
      timeMinutes: s.durationMinutes,
      durationMinutes: s.durationMinutes,
      passMark: s.passMark,
      language,
      languageName: LANGUAGE_NAMES[language] ?? language,
      languages: languages.map((code) => ({ code, name: LANGUAGE_NAMES[code] ?? code })),
      cameraRequired: s.cameraRequired,
      maxViolations: s.maxViolations,
      violationCount: s.violationCount,
      bookingId: booking?.id ?? null,
      submittedAt: s.submittedAt,
      endReason: s.endReason,
      endCode: endCodeOf(s.status),
      attemptNumber,
      score: ended ? s.score : null,
      passed: ended ? s.passed : null,
      testResultId: s.testResultId,
      questions,
      answers,
      flags,
    };
  }

  /** Autosaves one answer (displayed position, or null / -1 to clear) and/or the review flag. */
  async saveAnswer(id: string, dto: { questionId: string; answer?: number | null; flagged?: boolean }, actor: AuthUser) {
    const s = await this.load(id);
    this.assertSupervisor(s, actor, 'answer in this test');
    if (await this.expireIfDue(s)) throw AppException.badRequest('EXAM_SESSION_EXPIRED', 'Time is up: the test was submitted automatically with the answers saved so far', { sessionId: s.id });
    if (s.status !== WrittenTestStatus.IN_PROGRESS) throw AppException.badRequest('EXAM_SESSION_NOT_ACTIVE', `This test has already ended (${s.status.toLowerCase().replace('_', ' ')})`, { sessionId: s.id, status: s.status });
    if (!s.questionIds.includes(dto.questionId)) throw new BadRequestException('The question is not part of this test');
    const q = await this.prisma.question.findUnique({ where: { id: dto.questionId }, select: { options: true } });
    if (!q) throw new NotFoundException('Question not found');
    let selected: number | null | undefined;
    if (dto.answer === undefined) selected = undefined;
    else if (dto.answer === null || dto.answer < 0) selected = null;
    else {
      if (!Number.isInteger(dto.answer) || dto.answer >= q.options.length) throw new BadRequestException(`answer must be between 0 and ${q.options.length - 1}`);
      selected = TestingService.optionOrder(s.id, dto.questionId, q.options.length)[dto.answer];
    }
    if (selected === undefined && dto.flagged === undefined) throw new BadRequestException('Send an answer and/or flagged');
    const row = await this.prisma.writtenTestAnswer.upsert({
      where: { sessionId_questionId: { sessionId: s.id, questionId: dto.questionId } },
      update: { ...(selected !== undefined ? { selected } : {}), ...(dto.flagged !== undefined ? { flagged: dto.flagged } : {}) },
      create: { sessionId: s.id, questionId: dto.questionId, selected: selected ?? null, flagged: dto.flagged ?? false },
    });
    const answered = await this.prisma.writtenTestAnswer.count({ where: { sessionId: s.id, selected: { not: null } } });
    return { saved: true, questionId: dto.questionId, answer: dto.answer === undefined ? undefined : selected === null ? -1 : dto.answer, flagged: row.flagged, answered, total: s.questionIds.length, savedAt: row.answeredAt };
  }

  /**
   * Records a proctoring violation reported by the kiosk. CAMERA_OFF only counts when the session
   * requires the camera. At the configured limit the test is submitted automatically.
   */
  async recordViolation(id: string, dto: { type: ProctorViolationType; detail?: string }, actor: AuthUser) {
    const s = await this.load(id);
    this.assertSupervisor(s, actor, 'report violations in this test');
    if (await this.expireIfDue(s)) return { recorded: false, status: WrittenTestStatus.TIMED_OUT, violationCount: s.violationCount, maxViolations: s.maxViolations };
    if (s.status !== WrittenTestStatus.IN_PROGRESS) return { recorded: false, status: s.status, violationCount: s.violationCount, maxViolations: s.maxViolations };
    if (dto.type === ProctorViolationType.CAMERA_OFF && !s.cameraRequired) return { recorded: false, status: s.status, violationCount: s.violationCount, maxViolations: s.maxViolations, ignored: 'camera not required for this session' };
    const recent = await this.prisma.writtenTestViolation.findFirst({ where: { sessionId: s.id, type: dto.type, occurredAt: { gte: new Date(Date.now() - VIOLATION_DEDUP_MS) } } });
    if (recent) return { recorded: false, status: s.status, violationCount: s.violationCount, maxViolations: s.maxViolations, ignored: 'duplicate' };
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.writtenTestViolation.create({ data: { sessionId: s.id, type: dto.type, detail: dto.detail?.slice(0, 300) || null } });
      return tx.writtenTestSession.update({ where: { id: s.id }, data: { violationCount: { increment: 1 } } });
    });
    const outcome = violationOutcome(updated.violationCount, updated.maxViolations);
    if (!outcome.terminate) return { recorded: true, status: updated.status, ...outcome };
    const result = await this.finalize(s.id, WrittenTestStatus.TERMINATED, `Proctoring violation limit reached (${outcome.violationCount}/${outcome.maxViolations})`);
    return { recorded: true, status: WrittenTestStatus.TERMINATED, ...outcome, result };
  }

  /**
   * Submits the test. Answers may be sent in full (displayed positions, compatible with older clients);
   * otherwise the autosaved answers are graded. After the time limit (plus a short grace) a sent
   * array is ignored and only answers saved in time count.
   */
  async submit(id: string, answersIn: number[] | undefined, actor: AuthUser) {
    const s = await this.load(id);
    if (s.submittedAt || s.status !== WrittenTestStatus.IN_PROGRESS) throw AppException.badRequest('EXAM_SESSION_NOT_ACTIVE', 'This test has already been submitted', { sessionId: s.id, status: s.status });
    this.assertSupervisor(s, actor, 'submit this test');
    const late = isExpired(s.expiresAt, new Date(), SUBMIT_GRACE_SECONDS);
    let override: (number | null)[] | undefined;
    if (answersIn && !late) {
      if (answersIn.length !== s.questionIds.length) throw new BadRequestException(`Expected ${s.questionIds.length} answers`);
      const qs = await this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: { id: true, options: true } });
      override = answersIn.map((a, i) => {
        const q = qs.find((x) => x.id === s.questionIds[i]);
        if (!q || a < 0 || a >= q.options.length) return null;
        return TestingService.optionOrder(s.id, q.id, q.options.length)[a];
      });
    }
    const r = await this.finalize(s.id, late ? WrittenTestStatus.TIMED_OUT : WrittenTestStatus.SUBMITTED, late ? 'Submitted after the time limit; answers saved in time were graded' : null, override);
    if (!r) throw AppException.badRequest('EXAM_SESSION_NOT_ACTIVE', 'This test has already been submitted', { sessionId: s.id });
    return r;
  }

  /**
   * Grades and locks a session exactly once: TestResult (national record), booking completed,
   * item statistics (only for normally submitted tests), SMS to the candidate.
   */
  async finalize(id: string, status: WrittenTestStatus, reason: string | null, override?: (number | null)[]) {
    const s = await this.load(id);
    const qs = await this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: { id: true, topic: true, correctIndex: true, points: true } });
    const booking = await this.bookingFor(s.id);
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.writtenTestSession.updateMany({ where: { id, status: WrittenTestStatus.IN_PROGRESS }, data: { status, submittedAt: new Date(), endReason: reason } });
      if (claimed.count !== 1) return null;
      if (override) {
        for (let i = 0; i < s.questionIds.length; i++) {
          await tx.writtenTestAnswer.upsert({
            where: { sessionId_questionId: { sessionId: s.id, questionId: s.questionIds[i] } },
            update: { selected: override[i] },
            create: { sessionId: s.id, questionId: s.questionIds[i], selected: override[i] },
          });
        }
      }
      const rows = await tx.writtenTestAnswer.findMany({ where: { sessionId: s.id } });
      const selected = s.questionIds.map((qid) => rows.find((r) => r.questionId === qid)?.selected ?? null);
      const items: GradeItem[] = s.questionIds.map((qid, i) => {
        const q = qs.find((x) => x.id === qid);
        return { questionId: qid, topic: q?.topic ?? 'GENERAL', correctIndex: q?.correctIndex ?? -1, points: q?.points ?? 1, selected: selected[i] };
      });
      const g = grade(items, s.passMark);
      const evidence = [`CBT:${s.id}`];
      if (status !== WrittenTestStatus.SUBMITTED) evidence.push(status);
      if (s.violationCount) evidence.push(`VIOLATIONS:${s.violationCount}`);
      const r = await tx.testResult.create({
        data: { driverId: s.driverId, category: s.category, type: TestType.WRITTEN, score: g.score, passed: g.passed, outcome: outcomeOf(g.passed), examinerId: s.examinerId, testCentre: s.testCentre, evidenceRef: evidence.join(';'), remarks: reason },
      });
      await tx.writtenTestSession.update({
        where: { id },
        data: { answers: selected.map((x) => x ?? -1), score: g.score, passed: g.passed, testResultId: r.id, topicBreakdown: g.topicBreakdown as unknown as Prisma.InputJsonValue },
      });
      // Item statistics (W10.4): only normally submitted tests say something about the questions.
      if (status === WrittenTestStatus.SUBMITTED) {
        for (let i = 0; i < s.questionIds.length; i++) {
          await tx.question.update({ where: { id: s.questionIds[i] }, data: { timesShown: { increment: 1 }, ...(g.right[i] ? { timesCorrect: { increment: 1 } } : {}) } });
        }
      }
      if (booking) await tx.testBooking.update({ where: { id: booking.id }, data: { status: TestBookingStatus.COMPLETED, testResultId: r.id } });
      return { g, r };
    });
    if (!result) return null;
    const { g, r } = result;
    const driver = await this.prisma.driver.findUnique({ where: { id: s.driverId }, select: { fullName: true, phone: true, email: true } });
    const how = status === WrittenTestStatus.TIMED_OUT ? ' (time limit reached)' : status === WrittenTestStatus.TERMINATED ? ' (ended at the proctoring violation limit)' : '';
    await this.notifications.notify(
      g.passed ? 'test.written_passed' : 'test.written_failed',
      { name: driver?.fullName, phone: driver?.phone, email: driver?.email },
      { category: s.category, score: g.score, passMark: s.passMark, how },
      { entity: 'TestResult', entityId: r.id },
    );
    return {
      sessionId: s.id,
      status,
      score: g.score,
      passed: g.passed,
      correct: g.correct,
      total: g.total,
      passMark: s.passMark,
      timedOut: status === WrittenTestStatus.TIMED_OUT,
      terminated: status === WrittenTestStatus.TERMINATED,
      violationCount: s.violationCount,
      topicBreakdown: g.topicBreakdown,
      testResultId: r.id,
      bookingId: booking?.id ?? null,
    };
  }

  /** Closes every in-progress session whose time ran out (browser closed, power cut…). */
  async sweepExpired() {
    const due = await this.prisma.writtenTestSession.findMany({
      where: { status: WrittenTestStatus.IN_PROGRESS, expiresAt: { lt: new Date(Date.now() - SUBMIT_GRACE_SECONDS * 1000) } },
      select: { id: true },
      take: 500,
    });
    const closed: string[] = [];
    for (const d of due) {
      try {
        if (await this.finalize(d.id, WrittenTestStatus.TIMED_OUT, 'Time limit reached (closed by the expiry sweep)')) closed.push(d.id);
      } catch (e) {
        this.logger.warn(`Expiry sweep could not close ${d.id}: ${(e as Error).message}`);
      }
    }
    return { swept: closed.length, sessionIds: closed };
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep() {
    try {
      const r = await this.sweepExpired();
      if (r.swept) this.logger.log(`Expiry sweep closed ${r.swept} written test(s)`);
    } catch (e) {
      this.logger.warn(`Expiry sweep failed: ${(e as Error).message}`);
    }
  }

  private canSeeAnyScorecard(actor: AuthUser) {
    return userHas(actor, Role.TEST_CENTRE_MANAGER, Role.LICENSING_OFFICER, Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR);
  }

  /**
   * Scorecard after the test: score, pass/fail, per-topic breakdown and, for wrong answers, the
   * correct answer and its explanation, in the session language (or another language the test exists in).
   */
  async scorecard(id: string, actor: AuthUser, lang?: string) {
    let s = await this.load(id);
    if (!this.canSeeAnyScorecard(actor)) this.assertSupervisor(s, actor, 'see this scorecard');
    if (await this.expireIfDue(s)) s = await this.load(id);
    if (s.status === WrittenTestStatus.IN_PROGRESS) throw new BadRequestException('The scorecard is available when the test has ended');
    if (s.status === WrittenTestStatus.VOID) throw new BadRequestException('This test was voided and never graded');
    const [driver, qs, rows, violations, topics, attemptNumber] = await Promise.all([
      this.prisma.driver.findUnique({ where: { id: s.driverId }, select: { ndin: true, fullName: true, fullNameAm: true } }),
      this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: { ...VIEW_SELECT, code: true, correctIndex: true } }),
      this.prisma.writtenTestAnswer.findMany({ where: { sessionId: s.id } }),
      this.prisma.writtenTestViolation.findMany({ where: { sessionId: s.id }, orderBy: { occurredAt: 'asc' }, select: { type: true, detail: true, occurredAt: true } }),
      this.prisma.questionTopic.findMany({ select: { code: true, name: true, order: true } }),
      this.writtenAttemptNumber(s),
    ]);
    const ordered = s.questionIds.map((qid) => qs.find((q) => q.id === qid)).filter((q): q is NonNullable<typeof q> => !!q);
    const languages = ordered.length ? availableLanguages(ordered[0]).filter((l) => ordered.every((q) => !!localize(q, l))) : [s.language];
    const language = lang && languages.includes(lang) ? lang : s.language;
    const selectedOf = (qid: string, i: number) => {
      const r = rows.find((x) => x.questionId === qid);
      if (r) return r.selected;
      const a = s.answers[i];
      return a === undefined || a < 0 ? null : a;
    };
    let breakdown = s.topicBreakdown as unknown as Record<string, TopicScore> | null;
    if (!breakdown) {
      breakdown = grade(
        ordered.map((q) => ({ questionId: q.id, topic: q.topic, correctIndex: q.correctIndex, points: q.points, selected: selectedOf(q.id, s.questionIds.indexOf(q.id)) })),
        s.passMark,
      ).topicBreakdown;
    }
    const items = ordered.map((q, n) => {
      const order = TestingService.optionOrder(s.id, q.id, q.options.length);
      const t = localize(q, language) ?? localize(q, 'en')!;
      const sel = selectedOf(q.id, s.questionIds.indexOf(q.id));
      const isCorrect = sel !== null && sel === q.correctIndex;
      return {
        number: n + 1,
        questionId: q.id,
        code: q.code,
        topic: q.topic,
        points: q.points,
        text: t.text,
        imageUrl: q.imageUrl,
        options: order.map((i) => t.options[i]),
        optionImages: order.map((i) => q.optionImages[i] || null),
        optionLayout: q.optionLayout,
        chosen: sel === null ? -1 : order.indexOf(sel),
        correct: order.indexOf(q.correctIndex),
        isCorrect,
        flagged: !!rows.find((x) => x.questionId === q.id)?.flagged,
        explanation: isCorrect ? null : t.explanation ?? null,
      };
    });
    const topicList = Object.entries(breakdown)
      .map(([code, b]) => {
        const tp = topics.find((x) => x.code === code);
        const name = (tp?.name ?? {}) as Record<string, string>;
        return { topic: code, name: name[language] ?? name.en ?? code, order: tp?.order ?? 999, ...b, percent: b.points ? Math.round((b.earned / b.points) * 100) : 0 };
      })
      .sort((a, b) => a.order - b.order);
    return {
      id: s.id,
      driver,
      category: s.category,
      status: s.status,
      endReason: s.endReason,
      endCode: endCodeOf(s.status),
      attemptNumber,
      testCentre: s.testCentre,
      startedAt: s.startedAt,
      submittedAt: s.submittedAt,
      durationMinutes: s.durationMinutes,
      score: s.score,
      passed: s.passed,
      passMark: s.passMark,
      correct: items.filter((i) => i.isCorrect).length,
      total: items.length,
      violationCount: s.violationCount,
      violations,
      language,
      languageName: LANGUAGE_NAMES[language] ?? language,
      languages: languages.map((code) => ({ code, name: LANGUAGE_NAMES[code] ?? code })),
      topics: topicList,
      items,
      testResultId: s.testResultId,
    };
  }

  /**
   * Test sessions; with driverId, the candidate's attempt history (every supervisor). Filters:
   * status, category, q (NDIN or name). With paged=1: { items, total, page, limit, totalPages }.
   */
  async sessions(actor: AuthUser, f: WrittenListQuery | string = {}) {
    const q: WrittenListQuery = typeof f === 'string' ? { driverId: f } : f;
    const own = (actor.role === Role.INVIGILATOR || actor.role === Role.EXAMINER) && !q.driverId;
    const where: Prisma.WrittenTestSessionWhereInput = { driverId: q.driverId || undefined, ...(own ? { examinerId: actor.id } : {}) };
    if (q.status && q.status in WrittenTestStatus) where.status = q.status as WrittenTestStatus;
    if (q.category) where.category = q.category;
    const term = q.q?.trim();
    if (term) where.driver = { OR: [{ ndin: { contains: term.toUpperCase() } }, { fullName: { contains: term, mode: 'insensitive' } }] };
    const select = {
      id: true,
      driverId: true,
      category: true,
      score: true,
      passed: true,
      examinerId: true,
      testCentre: true,
      startedAt: true,
      submittedAt: true,
      expiresAt: true,
      status: true,
      language: true,
      passMark: true,
      violationCount: true,
      endReason: true,
      testResultId: true,
      driver: { select: { ndin: true, fullName: true } },
      _count: { select: { answerRows: { where: { selected: { not: null } } } } },
    } satisfies Prisma.WrittenTestSessionSelect;
    if (q.paged !== '1') return this.prisma.writtenTestSession.findMany({ where, select, orderBy: { startedAt: 'desc' }, take: 100 });
    const { page, limit, skip } = pageParams(q.page, q.limit);
    const [items, total] = await Promise.all([
      this.prisma.writtenTestSession.findMany({ where, select, orderBy: { startedAt: 'desc' }, skip, take: limit }),
      this.prisma.writtenTestSession.count({ where }),
    ]);
    return paged(items.map((i) => ({ ...i, endCode: endCodeOf(i.status) })), total, page, limit);
  }
}
