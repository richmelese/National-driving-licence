import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrganizationType, Prisma, Role, TestBookingStatus, TestSessionStatus, TestType, WrittenTestStatus } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory, PRACTICAL_CRITERIA, PRACTICAL_CRITICAL_FAULTS, PRACTICAL_PASS_MARK, scorePracticalSheet } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { AuthUser, CurrentUser, Roles, userHas } from '../common/auth';
import { DataCryptoService } from '../common/data-crypto.service';
import { AppException } from '../common/errors';
import { NotificationsService } from '../common/notifications.service';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';
import { TEST_LANGUAGES, LANGUAGE_NAMES } from './question-pool';
import { assertCandidateEligible, assertNotOwnTest, assertSeparation, attemptNumber, AttemptRow } from './exam-guards';
import { paged, pageParams } from '../common/paging';
import { TestingService } from './testing.service';

class CreateSessionDto {
  @IsIn(Object.values(TestType)) type!: TestType;
  /** Omit to allow any category in the sitting. */
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
  @IsDateString() startsAt!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(15) @Max(480) durationMinutes?: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(500) seats!: number;
  @IsOptional() @IsIn(TEST_LANGUAGES) language?: string;
  @IsOptional() @IsString() @MaxLength(80) room?: string;
  /** Ministry administrators only: the centre the session belongs to. */
  @IsOptional() @IsString() testCentreId?: string;
  /** Written tests: in-browser camera proctoring (default on). */
  @IsOptional() @IsBoolean() cameraProctoring?: boolean;
  /** Written tests: violations after which the test is submitted automatically (default 5). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) maxViolations?: number;
}

class SessionStatusDto {
  @IsIn([TestSessionStatus.OPEN, TestSessionStatus.CLOSED, TestSessionStatus.CANCELLED]) status!: TestSessionStatus;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class BookDto {
  @IsString() sessionId!: string;
  @IsString() driverId!: string;
  /** Required when the session is open to any category. */
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
}

class IdentifyDto {
  @ValidateIf((o) => !o.faydaNumber) @IsString() @MinLength(3) ndin?: string;
  @ValidateIf((o) => !o.ndin) @IsString() @Matches(/^[\d\s-]{12,20}$/, { message: 'faydaNumber must be the 12- or 16-digit Fayda number' }) faydaNumber?: string;
}

class AssignExaminerDto {
  @IsString() examinerId!: string;
}

const CRITERIA_CODES = PRACTICAL_CRITERIA.map((c) => c.code) as string[];
const FAULT_CODES = PRACTICAL_CRITICAL_FAULTS.map((f) => f.code) as string[];

class SheetCriterionDto {
  @IsIn(CRITERIA_CODES) code!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(100) points!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

/** Examiner grading sheet: every national criterion scored, critical faults ticked. */
class GradingSheetDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => SheetCriterionDto) criteria!: SheetCriterionDto[];
  @IsArray() @ArrayMaxSize(20) @IsIn(FAULT_CODES, { each: true }) criticalFaults!: string[];
  @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(600) durationMinutes?: number;
  @IsOptional() @IsString() @MaxLength(80) vehiclePlate?: string;
}

class PracticalResultDto {
  /** Required without a grading sheet; with one it is computed (and must match when sent). */
  @ValidateIf((o) => (o.outcome !== 'INCOMPLETE' && !o.gradingSheet) || o.score !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(100) score?: number;
  @ValidateIf((o) => (o.outcome !== 'INCOMPLETE' && !o.gradingSheet) || o.passed !== undefined) @IsBoolean() passed?: boolean;
  /** INCOMPLETE: the test could not be finished (breakdown, weather, candidate unwell); remarks required, not a failed attempt. */
  @IsOptional() @IsIn(['INCOMPLETE']) outcome?: 'INCOMPLETE';
  /** Examiner remarks (required on a fail and on an incomplete test). */
  @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @IsOptional() @ValidateNested() @Type(() => GradingSheetDto) gradingSheet?: GradingSheetDto;
  /** Camera recording reference (clip ID from the in-car camera). */
  @IsOptional() @IsString() @MaxLength(200) cameraRef?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) gpsLat?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) gpsLng?: number;
  /** Ready-made evidence reference (e.g. GPS track ID); combined with the fields above. */
  @IsOptional() @IsString() @MaxLength(300) evidenceRef?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

const ACTIVE_BOOKING: TestBookingStatus[] = [TestBookingStatus.BOOKED, TestBookingStatus.CHECKED_IN];
const DRIVER_SELECT = { id: true, ndin: true, fullName: true, fullNameAm: true, dateOfBirth: true, sex: true, faydaLast4: true, identityVerification: true, phone: true, email: true } as const;

/**
 * Test centre operations (DL3, W6.2, W6.3): sessions and seats, booking, identity check-in,
 * computer-based written tests, practical examiner assignment and results, centre reports.
 */
@Injectable()
export class TestCentreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly licences: LicencesService,
    private readonly testing: TestingService,
    private readonly crypto: DataCryptoService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────── Reminders ───────────

  /** Every evening at 18:00: reminds candidates of tests booked for the next day. */
  @Cron('0 18 * * *')
  async testReminders() {
    const from = new Date();
    from.setDate(from.getDate() + 1);
    from.setHours(0, 0, 0, 0);
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    const bookings = await this.prisma.testBooking.findMany({
      where: { status: TestBookingStatus.BOOKED, session: { startsAt: { gte: from, lt: to }, status: { in: [TestSessionStatus.SCHEDULED, TestSessionStatus.OPEN] } } },
      include: { session: true },
    });
    const drivers = new Map((await this.prisma.driver.findMany({ where: { id: { in: bookings.map((b) => b.driverId) } }, select: { id: true, fullName: true, phone: true, email: true } })).map((d) => [d.id, d]));
    const centres = new Map((await this.prisma.organization.findMany({ where: { id: { in: bookings.map((b) => b.session.testCentreId) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
    for (const b of bookings) {
      const d = drivers.get(b.driverId);
      if (!d) continue;
      await this.notifications.notify(
        'test.reminder',
        { name: d.fullName, phone: d.phone, email: d.email },
        { testType: b.session.type === TestType.WRITTEN ? 'Written' : 'Practical', category: b.category, when: this.fmt(b.session.startsAt), centre: centres.get(b.session.testCentreId) },
        { entity: 'TestBooking', entityId: b.id },
      );
    }
    return { reminders: bookings.length };
  }

  // ─────────── helpers ───────────

  /** The test centre the actor works for (MOL_ADMIN may name one). */
  private async ownCentre(actor: AuthUser, testCentreId?: string) {
    const id = actor.role === Role.MOL_ADMIN && testCentreId ? testCentreId : actor.organizationId;
    const org = id ? await this.prisma.organization.findUnique({ where: { id } }) : null;
    if (!org || org.type !== OrganizationType.TEST_CENTRE) {
      throw new ForbiddenException(actor.role === Role.MOL_ADMIN ? 'Name the test centre (testCentreId)' : 'Your account is not attached to a test centre');
    }
    return org;
  }

  private isCentreStaff(actor: AuthUser) {
    return (actor.roles ?? [actor.role]).some((r) => r === Role.TEST_CENTRE_MANAGER || r === Role.INVIGILATOR || r === Role.EXAMINER);
  }

  private async session(id: string) {
    const s = await this.prisma.testSession.findUnique({ where: { id } });
    if (!s) throw AppException.notFound('EXAM_SESSION_NOT_FOUND', 'Test session not found', { sessionId: id });
    return s;
  }

  /** Centre staff act only on sessions of their own centre. */
  private assertSameCentre(actor: AuthUser, testCentreId: string) {
    if (actor.role === Role.MOL_ADMIN) return;
    if (actor.organizationId !== testCentreId) throw new ForbiddenException('This session belongs to another test centre');
  }

  private async booking(id: string) {
    const b = await this.prisma.testBooking.findUnique({ where: { id }, include: { session: true } });
    if (!b) throw new NotFoundException('Booking not found');
    return b;
  }

  private async centreNames(ids: string[]) {
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, region: true } });
    return new Map(orgs.map((o) => [o.id, o]));
  }

  private fmt(d: Date) {
    return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
  }

  /** Adds attemptNumber to booking rows (prior results of the same driver, category and test type, +1). */
  private async withAttempts<T extends { driverId: string; category: string; testResultId: string | null }>(rows: T[], typeOf: (r: T) => TestType): Promise<(T & { attemptNumber: number })[]> {
    if (!rows.length) return [];
    const results: (AttemptRow & { id: string })[] = await this.prisma.testResult.findMany({
      where: { driverId: { in: [...new Set(rows.map((r) => r.driverId))] } },
      select: { id: true, driverId: true, category: true, type: true, outcome: true, takenAt: true },
    });
    const byId = new Map(results.map((r) => [r.id, r]));
    return rows.map((r) => ({ ...r, attemptNumber: attemptNumber(results, { driverId: r.driverId, category: r.category, type: typeOf(r), before: r.testResultId ? byId.get(r.testResultId)?.takenAt ?? null : null }) }));
  }

  // ─────────── Sessions (L6) ───────────

  async createSession(dto: CreateSessionDto, actor: AuthUser) {
    const centre = await this.ownCentre(actor, dto.testCentreId);
    if (actor.role !== Role.MOL_ADMIN) await this.licences.assertAccredited(actor, [OrganizationType.TEST_CENTRE], 'Test sessions');
    const startsAt = new Date(dto.startsAt);
    if (startsAt.getTime() < Date.now() - 5 * 60_000) throw new BadRequestException('A session cannot start in the past');
    const durationMinutes = dto.durationMinutes ?? (dto.type === TestType.WRITTEN ? 60 : 240);
    if (dto.room) {
      const end = new Date(startsAt.getTime() + durationMinutes * 60_000);
      const others = await this.prisma.testSession.findMany({
        where: { testCentreId: centre.id, room: dto.room, status: { in: [TestSessionStatus.SCHEDULED, TestSessionStatus.OPEN] }, startsAt: { lt: end, gte: new Date(startsAt.getTime() - 24 * 3600_000) } },
      });
      const clash = others.find((o) => o.startsAt.getTime() + o.durationMinutes * 60_000 > startsAt.getTime());
      if (clash) throw new ConflictException(`Room ${dto.room} is already used by a session at ${this.fmt(clash.startsAt)}`);
    }
    return this.prisma.testSession.create({
      data: {
        testCentreId: centre.id,
        type: dto.type,
        category: dto.category ?? null,
        startsAt,
        durationMinutes,
        seats: dto.seats,
        language: dto.language ?? 'en',
        room: dto.room || null,
        createdById: actor.id,
        cameraProctoring: dto.cameraProctoring ?? true,
        maxViolations: dto.maxViolations ?? 5,
      },
    });
  }

  /**
   * Calendar. Centre staff see their own centre; booking staff (licensing officers, training
   * institutions, applicants) see bookable sessions of every centre.
   */
  async listSessions(actor: AuthUser, q: { from?: string; to?: string; type?: string; status?: string; category?: string; testCentreId?: string; bookable?: string }) {
    const where: Prisma.TestSessionWhereInput = {};
    const bookable = q.bookable === '1' || !this.isCentreStaff(actor);
    if (this.isCentreStaff(actor) && actor.role !== Role.MOL_ADMIN && q.bookable !== '1') where.testCentreId = actor.organizationId ?? '-';
    else if (q.testCentreId) where.testCentreId = q.testCentreId;
    const from = q.from ? new Date(q.from) : bookable ? new Date(Date.now() - 6 * 3600_000) : new Date(Date.now() - 7 * 864e5);
    const to = q.to ? new Date(q.to) : new Date(from.getTime() + 60 * 864e5);
    where.startsAt = { gte: from, lte: to };
    if (q.type && q.type in TestType) where.type = q.type as TestType;
    if (bookable) where.status = { in: [TestSessionStatus.SCHEDULED, TestSessionStatus.OPEN] };
    else if (q.status && q.status in TestSessionStatus) where.status = q.status as TestSessionStatus;
    if (q.category) where.OR = [{ category: q.category }, { category: null }];
    const sessions = await this.prisma.testSession.findMany({ where, orderBy: { startsAt: 'asc' }, take: 500, include: { bookings: { select: { status: true } } } });
    const centres = await this.centreNames(sessions.map((s) => s.testCentreId));
    return sessions.map(({ bookings, ...s }) => {
      const taken = bookings.filter((b) => b.status !== TestBookingStatus.CANCELLED).length;
      const by = (st: TestBookingStatus) => bookings.filter((b) => b.status === st).length;
      return {
        ...s,
        testCentre: centres.get(s.testCentreId) ?? null,
        seatsTaken: taken,
        seatsLeft: Math.max(0, s.seats - taken),
        counts: { booked: by(TestBookingStatus.BOOKED), checkedIn: by(TestBookingStatus.CHECKED_IN), completed: by(TestBookingStatus.COMPLETED), noShow: by(TestBookingStatus.NO_SHOW) },
      };
    });
  }

  async sessionDetail(id: string, actor: AuthUser) {
    const s = await this.session(id);
    if (this.isCentreStaff(actor)) this.assertSameCentre(actor, s.testCentreId);
    const bookings = await this.withAttempts(await this.prisma.testBooking.findMany({ where: { sessionId: id }, orderBy: { createdAt: 'asc' } }), () => s.type);
    const [drivers, users, results, written] = await Promise.all([
      this.prisma.driver.findMany({ where: { id: { in: bookings.map((b) => b.driverId) } }, select: { id: true, ndin: true, fullName: true, faydaLast4: true, dateOfBirth: true } }),
      this.prisma.user.findMany({ where: { id: { in: bookings.flatMap((b) => [b.examinerId, b.checkedInById]).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } }),
      this.prisma.testResult.findMany({ where: { id: { in: bookings.map((b) => b.testResultId).filter((x): x is string => !!x) } }, select: { id: true, score: true, passed: true, evidenceRef: true, gradingSheet: true } }),
      this.prisma.writtenTestSession.findMany({
        where: { id: { in: bookings.map((b) => b.writtenSessionId).filter((x): x is string => !!x) } },
        select: { id: true, startedAt: true, submittedAt: true, expiresAt: true, status: true, violationCount: true, maxViolations: true, questionIds: true, score: true, passed: true, _count: { select: { answerRows: { where: { selected: { not: null } } } } } },
      }),
    ]);
    const centre = await this.prisma.organization.findUnique({ where: { id: s.testCentreId }, select: { id: true, name: true, region: true } });
    // Candidates not seen by the public: limited to name, NDIN and Fayda last 4 for the identity check.
    if (!this.isCentreStaff(actor) && actor.role !== Role.MOL_ADMIN) {
      const taken = bookings.filter((b) => b.status !== TestBookingStatus.CANCELLED).length;
      return { ...s, testCentre: centre, seatsTaken: taken, seatsLeft: Math.max(0, s.seats - taken), bookings: [] };
    }
    const taken = bookings.filter((b) => b.status !== TestBookingStatus.CANCELLED).length;
    return {
      ...s,
      testCentre: centre,
      seatsTaken: taken,
      seatsLeft: Math.max(0, s.seats - taken),
      bookings: bookings.map((b) => ({
        ...b,
        driver: drivers.find((d) => d.id === b.driverId) ?? null,
        examiner: users.find((u) => u.id === b.examinerId) ?? null,
        checkedInBy: users.find((u) => u.id === b.checkedInById) ?? null,
        result: results.find((r) => r.id === b.testResultId) ?? null,
        written: (() => {
          const w = written.find((x) => x.id === b.writtenSessionId);
          if (!w) return null;
          const { questionIds, _count, ...rest } = w;
          return { ...rest, answered: _count.answerRows, total: questionIds.length };
        })(),
      })),
      // Live CBT monitor for the invigilator (W6.2): progress, violations and results of the sitting.
      cbt: s.type === TestType.WRITTEN
        ? {
            inProgress: written.filter((w) => w.status === WrittenTestStatus.IN_PROGRESS).length,
            ended: written.filter((w) => w.status !== WrittenTestStatus.IN_PROGRESS && w.status !== WrittenTestStatus.VOID).length,
            passed: written.filter((w) => w.passed).length,
            violations: written.reduce((a, w) => a + w.violationCount, 0),
            terminated: written.filter((w) => w.status === WrittenTestStatus.TERMINATED).length,
            averageScore: (() => {
              const sc = written.filter((w) => w.score !== null).map((w) => w.score!);
              return sc.length ? Math.round(sc.reduce((a, b) => a + b, 0) / sc.length) : null;
            })(),
          }
        : null,
    };
  }

  /** Opens a session for check-in, closes it (remaining bookings become no-shows) or cancels it (candidates are told). */
  async setStatus(id: string, dto: SessionStatusDto, actor: AuthUser) {
    const s = await this.session(id);
    this.assertSameCentre(actor, s.testCentreId);
    const allowed: Record<TestSessionStatus, TestSessionStatus[]> = {
      SCHEDULED: [TestSessionStatus.OPEN, TestSessionStatus.CANCELLED],
      OPEN: [TestSessionStatus.CLOSED, TestSessionStatus.CANCELLED],
      CLOSED: [],
      CANCELLED: [],
    };
    if (!allowed[s.status].includes(dto.status)) throw new BadRequestException(`A ${s.status.toLowerCase()} session cannot be set to ${dto.status.toLowerCase()}`);
    const bookings = await this.prisma.testBooking.findMany({ where: { sessionId: id } });
    const centre = await this.prisma.organization.findUnique({ where: { id: s.testCentreId }, select: { name: true } });
    let affected = 0;
    if (dto.status === TestSessionStatus.CANCELLED) {
      if (bookings.some((b) => b.status === TestBookingStatus.COMPLETED)) throw new BadRequestException('Tests were already completed in this session; close it instead');
      if (!dto.reason?.trim()) throw new BadRequestException('Give a reason for cancelling (sent to the candidates)');
      const open = bookings.filter((b) => ACTIVE_BOOKING.includes(b.status));
      await this.prisma.testBooking.updateMany({ where: { id: { in: open.map((b) => b.id) } }, data: { status: TestBookingStatus.CANCELLED } });
      const drivers = await this.prisma.driver.findMany({ where: { id: { in: open.map((b) => b.driverId) } }, select: { id: true, fullName: true, phone: true, email: true } });
      for (const d of drivers) {
        await this.notifications.notify(
          'test.session_cancelled',
          { name: d.fullName, phone: d.phone, email: d.email },
          { testType: s.type.toLowerCase(), when: this.fmt(s.startsAt), centre: centre?.name, reason: dto.reason },
          { entity: 'TestSession', entityId: s.id },
        );
      }
      affected = open.length;
    }
    if (dto.status === TestSessionStatus.CLOSED) {
      const r = await this.prisma.testBooking.updateMany({ where: { sessionId: id, status: TestBookingStatus.BOOKED }, data: { status: TestBookingStatus.NO_SHOW } });
      affected = r.count;
    }
    const updated = await this.prisma.testSession.update({ where: { id }, data: { status: dto.status } });
    return { ...updated, affectedBookings: affected };
  }

  // ─────────── Candidates and booking ───────────

  /** Finds a candidate by NDIN or Fayda number (Fayda numbers are matched by their keyed hash only). */
  private async findDriver(p: { ndin?: string; faydaNumber?: string }) {
    if (p.ndin?.trim()) return this.prisma.driver.findFirst({ where: { ndin: p.ndin.trim().toUpperCase(), mergedIntoId: null }, select: DRIVER_SELECT });
    if (p.faydaNumber?.trim()) return this.prisma.driver.findFirst({ where: { faydaRefHash: this.crypto.hashFayda(p.faydaNumber), mergedIntoId: null }, select: DRIVER_SELECT });
    return null;
  }

  /** Readiness of a candidate for a test in a category: training, written pass, learner permit. */
  async readiness(driverId: string, category: LicenceCategory) {
    const now = new Date();
    const [training, written, practical, permit, licence, active] = await Promise.all([
      this.licences.trainingStatus(driverId, category),
      this.prisma.testResult.findFirst({ where: { driverId, category, type: TestType.WRITTEN, passed: true }, orderBy: { takenAt: 'desc' } }),
      this.prisma.testResult.findFirst({ where: { driverId, category, type: TestType.PRACTICAL, passed: true }, orderBy: { takenAt: 'desc' } }),
      this.prisma.learnerPermit.findFirst({ where: { driverId, category, expiresAt: { gte: now } }, orderBy: { expiresAt: 'desc' } }),
      this.prisma.licence.findUnique({ where: { driverId }, select: { retestRequired: true } }),
      this.prisma.testBooking.findMany({ where: { driverId, category, status: { in: ACTIVE_BOOKING } }, include: { session: { select: { type: true, startsAt: true } } } }),
    ]);
    return {
      category,
      training,
      writtenPassed: !!written,
      writtenPassedAt: written?.takenAt ?? null,
      practicalPassed: !!practical,
      learnerPermitValidUntil: permit?.expiresAt ?? null,
      retestRequired: !!licence?.retestRequired,
      activeBookings: active.map((b) => ({ id: b.id, type: b.session.type, startsAt: b.session.startsAt, status: b.status })),
    };
  }

  async candidates(q: string, category?: string) {
    const term = (q ?? '').trim();
    if (term.length < 3) throw new BadRequestException('Enter an NDIN or a Fayda number');
    const digits = term.replace(/\D/g, '');
    const d = /^\d{12}$|^\d{16}$/.test(digits) && digits.length === term.replace(/[\s-]/g, '').length ? await this.findDriver({ faydaNumber: digits }) : await this.findDriver({ ndin: term });
    if (!d) return [];
    const { phone: _phone, ...driver } = d;
    const cat = category && (LICENCE_CATEGORIES as readonly string[]).includes(category) ? (category as LicenceCategory) : undefined;
    return [{ ...driver, readiness: cat ? await this.readiness(d.id, cat) : undefined }];
  }

  async book(dto: BookDto, actor: AuthUser) {
    const s = await this.session(dto.sessionId);
    if (!([TestSessionStatus.SCHEDULED, TestSessionStatus.OPEN] as TestSessionStatus[]).includes(s.status)) throw new BadRequestException(`The session is ${s.status.toLowerCase()} and cannot take bookings`);
    if (s.startsAt.getTime() + s.durationMinutes * 60_000 < Date.now()) throw new BadRequestException('The session is already over');
    if (actor.role === Role.TEST_CENTRE_MANAGER) this.assertSameCentre(actor, s.testCentreId);
    const category = (dto.category ?? s.category) as LicenceCategory | null;
    if (!category) throw new BadRequestException('Choose the licence category to be tested');
    if (s.category && s.category !== category) throw new BadRequestException(`This session is for category ${s.category}`);

    const seatsTaken = await this.prisma.testBooking.count({ where: { sessionId: s.id, status: { not: TestBookingStatus.CANCELLED } } });
    if (seatsTaken >= s.seats) throw new ConflictException('The session is fully booked');

    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId }, select: { ...DRIVER_SELECT, mergedIntoId: true } });
    if (!driver) throw AppException.notFound('EXAM_DRIVER_NOT_FOUND', 'Driver not found', { driverId: dto.driverId });
    // Merged records and suspended / revoked licences (unless a re-test was ordered) cannot be booked.
    await assertCandidateEligible(this.prisma, driver.id);

    // Applicants book only for themselves; training institutions only for their own trainees.
    if (actor.role === Role.APPLICANT) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      if (!me?.driverId || me.driverId !== driver.id) throw new ForbiddenException('You can only book your own tests');
    }
    if (actor.role === Role.TRAINING_INSTITUTION) {
      const own = await this.prisma.trainingRecord.findFirst({ where: { driverId: driver.id, category, institutionId: actor.organizationId ?? '-' } });
      if (!own) throw new ForbiddenException(`${driver.fullName} is not your trainee for ${category}`);
    }

    const r = await this.readiness(driver.id, category);
    if (r.activeBookings.some((b) => b.type === s.type)) throw new ConflictException(`${driver.fullName} already has an open ${s.type.toLowerCase()} test booking for ${category}`);
    if (s.type === TestType.WRITTEN) {
      if (!r.training.complete) {
        throw new BadRequestException(`Training for ${category} is not complete (theory ${r.training.theory}/${r.training.minTheoryHours} h, practical ${r.training.practical}/${r.training.minPracticalHours} h); the written test follows training`);
      }
      if (r.writtenPassed && !r.retestRequired) throw AppException.conflict('EXAM_PASS_ALREADY_LOCKED', `${driver.fullName} has already passed the ${category} written test`, { driverId: driver.id, category, type: TestType.WRITTEN });
    } else {
      if (!r.writtenPassed) throw new BadRequestException(`The written test for ${category} must be passed before the practical test can be booked`);
      if (!r.learnerPermitValidUntil && !r.retestRequired) throw new BadRequestException(`A valid learner permit for ${category} is required for the practical test`);
      if (r.practicalPassed && !r.retestRequired) throw AppException.conflict('EXAM_PASS_ALREADY_LOCKED', `${driver.fullName} has already passed the ${category} practical test`, { driverId: driver.id, category, type: TestType.PRACTICAL });
    }

    const booking = await this.prisma.$transaction(
      async (tx) => {
        const taken = await tx.testBooking.count({ where: { sessionId: s.id, status: { not: TestBookingStatus.CANCELLED } } });
        const previous = await tx.testBooking.findUnique({ where: { sessionId_driverId: { sessionId: s.id, driverId: driver.id } } });
        if (previous && previous.status !== TestBookingStatus.CANCELLED) throw new ConflictException(`${driver.fullName} is already booked in this session`);
        if (taken >= s.seats) throw new ConflictException('The session is fully booked');
        if (previous) {
          return tx.testBooking.update({ where: { id: previous.id }, data: { status: TestBookingStatus.BOOKED, category, bookedById: actor.id, checkedInAt: null, checkedInById: null, examinerId: null, writtenSessionId: null, testResultId: null } });
        }
        return tx.testBooking.create({ data: { sessionId: s.id, driverId: driver.id, category, bookedById: actor.id } });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    const centre = await this.prisma.organization.findUnique({ where: { id: s.testCentreId }, select: { name: true } });
    await this.notifications.notify(
      'test.booked',
      { name: driver.fullName, phone: driver.phone, email: driver.email },
      { testType: s.type === TestType.WRITTEN ? 'Written' : 'Practical', category, when: this.fmt(s.startsAt), centre: centre?.name, room: s.room ? `room ${s.room}` : '', language: LANGUAGE_NAMES[s.language] ?? s.language },
      { entity: 'TestBooking', entityId: booking.id },
    );
    return booking;
  }

  async cancelBooking(id: string, actor: AuthUser) {
    const b = await this.booking(id);
    if (b.status !== TestBookingStatus.BOOKED) throw new BadRequestException(`Only bookings not yet checked in can be cancelled (this one is ${b.status.toLowerCase()})`);
    if (actor.role === Role.TEST_CENTRE_MANAGER) this.assertSameCentre(actor, b.session.testCentreId);
    if (actor.role === Role.APPLICANT) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      if (me?.driverId !== b.driverId) throw new ForbiddenException('You can only cancel your own bookings');
    }
    if (actor.role === Role.TRAINING_INSTITUTION && b.bookedById !== actor.id) {
      const own = await this.prisma.trainingRecord.findFirst({ where: { driverId: b.driverId, institutionId: actor.organizationId ?? '-' } });
      if (!own) throw new ForbiddenException('Not your trainee');
    }
    return this.prisma.testBooking.update({ where: { id }, data: { status: TestBookingStatus.CANCELLED } });
  }

  /** Bookings in the caller's scope. Filters: status, category, q (NDIN or name). With paged=1: { items, total, page, limit, totalPages }. */
  async bookings(actor: AuthUser, q: { driverId?: string; status?: string; category?: string; q?: string; page?: string; limit?: string; paged?: string }) {
    const where: Prisma.TestBookingWhereInput = {};
    if (actor.role === Role.APPLICANT) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      where.driverId = me?.driverId ?? '-';
    } else if (q.driverId) where.driverId = q.driverId;
    else if (actor.role === Role.TRAINING_INSTITUTION) {
      const trainees = await this.prisma.trainingRecord.findMany({ where: { institutionId: actor.organizationId ?? '-' }, select: { driverId: true }, distinct: ['driverId'] });
      where.driverId = { in: trainees.map((t) => t.driverId) };
    } else if (this.isCentreStaff(actor) && actor.role !== Role.MOL_ADMIN) where.session = { testCentreId: actor.organizationId ?? '-' };
    else if (actor.role !== Role.MOL_ADMIN && q.paged !== '1') throw new BadRequestException('driverId is required');
    if (q.status && q.status in TestBookingStatus) where.status = q.status as TestBookingStatus;
    if (q.category) where.category = q.category;
    const term = q.q?.trim();
    if (term) {
      const found = await this.prisma.driver.findMany({ where: { OR: [{ ndin: { contains: term.toUpperCase() } }, { fullName: { contains: term, mode: 'insensitive' } }] }, select: { id: true }, take: 500 });
      where.AND = [{ driverId: { in: found.map((d) => d.id) } }];
    }
    const isPaged = q.paged === '1';
    const { page, limit, skip } = pageParams(q.page, q.limit);
    const [rows, total] = await Promise.all([
      this.prisma.testBooking.findMany({ where, include: { session: true }, orderBy: { createdAt: 'desc' }, skip: isPaged ? skip : 0, take: isPaged ? limit : 200 }),
      isPaged ? this.prisma.testBooking.count({ where }) : Promise.resolve(0),
    ]);
    const [drivers, centres, results, withAttempts] = await Promise.all([
      this.prisma.driver.findMany({ where: { id: { in: rows.map((r) => r.driverId) } }, select: { id: true, ndin: true, fullName: true } }),
      this.centreNames(rows.map((r) => r.session.testCentreId)),
      this.prisma.testResult.findMany({ where: { id: { in: rows.map((r) => r.testResultId).filter((x): x is string => !!x) } }, select: { id: true, score: true, passed: true, outcome: true } }),
      this.withAttempts(rows, (r) => r.session.type),
    ]);
    const items = withAttempts.map((r) => ({ ...r, driver: drivers.find((d) => d.id === r.driverId) ?? null, testCentre: centres.get(r.session.testCentreId) ?? null, result: results.find((x) => x.id === r.testResultId) ?? null }));
    return isPaged ? paged(items, total, page, limit) : items;
  }

  // ─────────── Check-in (L7) and CBT ───────────

  /** Identity check at the door: the candidate's booking in this session, found by NDIN or Fayda number. */
  async identify(sessionId: string, p: IdentifyDto, actor: AuthUser) {
    const s = await this.session(sessionId);
    this.assertSameCentre(actor, s.testCentreId);
    const driver = await this.findDriver(p);
    if (!driver) throw new NotFoundException(p.faydaNumber ? 'No driver record with this Fayda number' : 'No driver record with this NDIN');
    const booking = await this.prisma.testBooking.findUnique({ where: { sessionId_driverId: { sessionId, driverId: driver.id } } });
    if (!booking || booking.status === TestBookingStatus.CANCELLED) throw new NotFoundException(`${driver.fullName} (${driver.ndin}) is not booked in this session`);
    const { phone: _phone, ...d } = driver;
    return { session: s, booking, driver: d, matchedBy: p.faydaNumber ? 'FAYDA' : 'NDIN' };
  }

  async checkIn(sessionId: string, p: IdentifyDto, actor: AuthUser) {
    const { session: s, booking, driver, matchedBy } = await this.identify(sessionId, p, actor);
    if (s.status !== TestSessionStatus.OPEN) throw new BadRequestException(`Check-in is only possible while the session is open (it is ${s.status.toLowerCase()})`);
    if (!userHas(actor, Role.INVIGILATOR)) {
      // Practical sessions: the assigned examiner may check their own candidate in.
      if (!(s.type === TestType.PRACTICAL && userHas(actor, Role.EXAMINER) && booking.examinerId === actor.id)) throw new ForbiddenException('Only the invigilator (or the assigned practical examiner) checks candidates in');
    }
    await assertSeparation(this.prisma, actor.id, driver.id, 'check in');
    if (booking.status === TestBookingStatus.CHECKED_IN) throw new BadRequestException(`${driver.fullName} is already checked in`);
    if (booking.status !== TestBookingStatus.BOOKED) throw new BadRequestException(`The booking is ${booking.status.toLowerCase().replace('_', ' ')}`);
    await assertCandidateEligible(this.prisma, driver.id);
    const updated = await this.prisma.testBooking.update({ where: { id: booking.id }, data: { status: TestBookingStatus.CHECKED_IN, checkedInAt: new Date(), checkedInById: actor.id } });
    return { booking: updated, driver, matchedBy };
  }

  /** The invigilator starts (or resumes) the computer-based test of a checked-in candidate. */
  async startCbt(bookingId: string, actor: AuthUser) {
    const b = await this.booking(bookingId);
    this.assertSameCentre(actor, b.session.testCentreId);
    if (b.session.type !== TestType.WRITTEN) throw new BadRequestException('This is a practical test booking');
    if (b.session.status !== TestSessionStatus.OPEN) throw AppException.badRequest('EXAM_SESSION_NOT_ACTIVE', `The session is ${b.session.status.toLowerCase()}; the test can only be started while it is open`, { sessionId: b.sessionId, status: b.session.status });
    if (b.status !== TestBookingStatus.CHECKED_IN) throw new BadRequestException(b.status === TestBookingStatus.BOOKED ? 'The candidate must be checked in (identity verified) before the test starts' : `The booking is ${b.status.toLowerCase().replace('_', ' ')}`);
    await assertSeparation(this.prisma, actor.id, b.driverId, 'supervise');
    if (b.writtenSessionId) {
      // Resume after a browser crash or a move to another kiosk: the same questions, answers and deadline.
      const existing = await this.prisma.writtenTestSession.findUnique({ where: { id: b.writtenSessionId } });
      if (existing && existing.status === WrittenTestStatus.IN_PROGRESS) {
        if (existing.examinerId !== actor.id) await this.prisma.writtenTestSession.update({ where: { id: existing.id }, data: { examinerId: actor.id } });
        return this.testing.sessionView(existing.id);
      }
    }
    const centre = await this.prisma.organization.findUnique({ where: { id: b.session.testCentreId }, select: { name: true } });
    const ws = await this.testing.createSession({
      driverId: b.driverId,
      category: b.category,
      supervisorId: actor.id,
      testCentre: centre?.name ?? undefined,
      language: b.session.language,
      cameraRequired: b.session.cameraProctoring,
      maxViolations: b.session.maxViolations,
    });
    await this.prisma.testBooking.update({ where: { id: b.id }, data: { writtenSessionId: ws.id } });
    return this.testing.sessionView(ws.id);
  }

  // ─────────── Practical tests (L6 assigns, L8 records) ───────────

  /** Examiners of a centre with their licence, Ministry approval and independence status. */
  async examiners(actor: AuthUser, testCentreId?: string) {
    const centreId = this.isCentreStaff(actor) && actor.role !== Role.MOL_ADMIN ? actor.organizationId : testCentreId;
    const users = await this.prisma.user.findMany({
      where: { OR: [{ role: Role.EXAMINER }, { extraRoles: { has: Role.EXAMINER } }], ...(centreId ? { organizationId: centreId } : {}) },
      select: { id: true, fullName: true, email: true, role: true, extraRoles: true, active: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, examinerApprovedAt: true, organization: { select: { id: true, name: true, type: true } } },
      orderBy: { fullName: 'asc' },
    });
    const now = new Date();
    const assigned = await this.prisma.testBooking.groupBy({ by: ['examinerId'], where: { examinerId: { in: users.map((u) => u.id) }, status: { in: ACTIVE_BOOKING } }, _count: { _all: true } });
    return users.map((u) => {
      const problems = this.examinerProblems(u, now);
      return { ...u, licenceValid: !!u.professionalLicenceExpiresAt && u.professionalLicenceExpiresAt >= now, approved: !!u.examinerApprovedAt, eligible: problems.length === 0, problems, openAssignments: assigned.find((a) => a.examinerId === u.id)?._count._all ?? 0 };
    });
  }

  private examinerProblems(u: { active: boolean; role: Role; extraRoles: Role[]; professionalLicenceNo: string | null; professionalLicenceExpiresAt: Date | null; examinerApprovedAt: Date | null; organization: { type: OrganizationType } | null }, now: Date) {
    const p: string[] = [];
    if (!u.active) p.push('account disabled');
    if (!u.professionalLicenceNo) p.push('no examiner licence recorded');
    else if (!u.professionalLicenceExpiresAt || u.professionalLicenceExpiresAt < now) p.push('examiner licence expired');
    if (!u.examinerApprovedAt) p.push('not approved by the Ministry');
    if (u.role === Role.TRAINING_INSTITUTION || u.extraRoles.includes(Role.TRAINING_INSTITUTION)) p.push('also works for a training institution');
    if (u.organization?.type !== OrganizationType.TEST_CENTRE) p.push('not employed by a test centre');
    return p;
  }

  async assignExaminer(bookingId: string, dto: AssignExaminerDto, actor: AuthUser) {
    const b = await this.booking(bookingId);
    this.assertSameCentre(actor, b.session.testCentreId);
    if (b.session.type !== TestType.PRACTICAL) throw new BadRequestException('Examiners are assigned to practical tests only; written tests are supervised by the invigilator');
    if (!ACTIVE_BOOKING.includes(b.status)) throw new BadRequestException(`The booking is ${b.status.toLowerCase().replace('_', ' ')}`);
    if (([TestSessionStatus.CLOSED, TestSessionStatus.CANCELLED] as TestSessionStatus[]).includes(b.session.status)) throw new BadRequestException('The session is no longer running');
    const ex = await this.prisma.user.findUnique({ where: { id: dto.examinerId }, include: { organization: true } });
    if (!ex || !(ex.role === Role.EXAMINER || ex.extraRoles.includes(Role.EXAMINER))) throw new BadRequestException('The selected person is not an examiner');
    // Separation of duties: neither the examiner nor the manager assigning may be the candidate.
    assertNotOwnTest(ex.driverId, b.driverId, 'examine');
    await assertSeparation(this.prisma, actor.id, b.driverId, 'assign an examiner to');
    // Independence (§5.4.2): never an examiner whose organization trained this candidate, nor one who also works for a training institution.
    const conflict = await this.prisma.trainingRecord.findFirst({ where: { driverId: b.driverId, institutionId: ex.organizationId ?? '-' } });
    if (conflict) throw new ConflictException(`Conflict of interest: ${ex.organization?.name ?? 'the examiner\'s organization'} recorded this candidate's training; assign an independent examiner`);
    if (ex.role === Role.TRAINING_INSTITUTION || ex.extraRoles.includes(Role.TRAINING_INSTITUTION)) throw new ConflictException(`Conflict of interest: ${ex.fullName} also works for a training institution`);
    if (ex.organizationId !== b.session.testCentreId) throw new BadRequestException(`${ex.fullName} does not work at this test centre`);
    const problems = this.examinerProblems(ex, new Date());
    if (problems.length) throw new BadRequestException(`${ex.fullName} cannot examine: ${problems.join(', ')}`);
    return this.prisma.testBooking.update({ where: { id: b.id }, data: { examinerId: ex.id } });
  }

  /** Practical bookings assigned to the signed-in examiner. */
  async myAssignments(actor: AuthUser, all?: string) {
    const rows = await this.prisma.testBooking.findMany({
      where: { examinerId: actor.id, ...(all === '1' ? {} : { status: { in: ACTIVE_BOOKING } }) },
      include: { session: true },
      orderBy: { session: { startsAt: 'asc' } },
      take: 200,
    });
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: rows.map((r) => r.driverId) } }, select: { id: true, ndin: true, fullName: true, faydaLast4: true } });
    return (await this.withAttempts(rows, (r) => r.session.type)).map((r) => ({ ...r, driver: drivers.find((d) => d.id === r.driverId) ?? null }));
  }

  /**
   * The assigned examiner records the practical result with camera / GPS evidence. The national
   * checks (licensed independent examiner, written test passed, valid learner permit unless a
   * re-test is pending) are applied by LicencesService.recordTest.
   */
  async recordPractical(bookingId: string, dto: PracticalResultDto, actor: AuthUser) {
    const b = await this.booking(bookingId);
    if (b.session.type !== TestType.PRACTICAL) throw new BadRequestException('This is a written test booking; written results come from the computer-based test');
    if (b.examinerId !== actor.id && actor.role !== Role.MOL_ADMIN) throw new ForbiddenException('Only the examiner assigned by the test centre manager can record this result');
    if (b.session.status !== TestSessionStatus.OPEN) throw new BadRequestException(`The session is ${b.session.status.toLowerCase()}; results are recorded while it is open`);
    if (b.status !== TestBookingStatus.CHECKED_IN) throw new BadRequestException(b.status === TestBookingStatus.BOOKED ? 'The candidate must be checked in before the practical test' : `The booking is ${b.status.toLowerCase().replace('_', ' ')}`);
    await assertSeparation(this.prisma, actor.id, b.driverId, 'grade');
    const incomplete = dto.outcome === 'INCOMPLETE';
    const parts: string[] = [];
    if (dto.gpsLat !== undefined && dto.gpsLng !== undefined) parts.push(`GPS:${dto.gpsLat.toFixed(5)},${dto.gpsLng.toFixed(5)}`);
    if (dto.cameraRef?.trim()) parts.push(`CAM:${dto.cameraRef.trim()}`);
    if (dto.evidenceRef?.trim()) parts.push(dto.evidenceRef.trim());
    if (!parts.length && !incomplete) throw new BadRequestException('Practical tests require camera or GPS evidence');
    if (incomplete) parts.push('INCOMPLETE');
    let score = dto.score;
    let passed = dto.passed;
    let sheet: Prisma.InputJsonValue | undefined;
    if (dto.gradingSheet && !incomplete) {
      const g = dto.gradingSheet;
      // Every national criterion is scored once, within its maximum.
      const seen = new Set<string>();
      const criteria = g.criteria.map((c) => {
        const def = PRACTICAL_CRITERIA.find((d) => d.code === c.code)!;
        if (seen.has(c.code)) throw new BadRequestException(`Criterion ${c.code} appears twice`);
        seen.add(c.code);
        if (c.points > def.maxPoints) throw new BadRequestException(`${def.label}: at most ${def.maxPoints} points`);
        return { code: c.code, label: def.label, maxPoints: def.maxPoints, points: c.points, ...(c.note?.trim() ? { note: c.note.trim() } : {}) };
      });
      const missing = PRACTICAL_CRITERIA.filter((d) => !seen.has(d.code));
      if (missing.length) throw new BadRequestException(`Score every criterion; missing: ${missing.map((m) => m.label).join('; ')}`);
      const faults = [...new Set(g.criticalFaults)];
      const r = scorePracticalSheet(criteria, faults);
      if (dto.score !== undefined && dto.score !== r.score) throw new BadRequestException(`The score must match the grading sheet (${r.score})`);
      if (dto.passed !== undefined && dto.passed !== r.passed) {
        throw new BadRequestException(r.criticalFault ? 'A critical fault was recorded: the test cannot be passed' : `The decision must match the grading sheet (${r.score}% against a pass mark of ${PRACTICAL_PASS_MARK}%)`);
      }
      if (!r.passed && !g.remarks?.trim()) throw new BadRequestException('Explain the failure in the remarks (the candidate receives the reasons)');
      score = r.score;
      passed = r.passed;
      sheet = {
        criteria,
        criticalFaults: faults.map((code) => ({ code, label: PRACTICAL_CRITICAL_FAULTS.find((f) => f.code === code)!.label })),
        remarks: g.remarks?.trim() || null,
        durationMinutes: g.durationMinutes ?? null,
        vehiclePlate: g.vehiclePlate?.trim() || null,
        passMark: PRACTICAL_PASS_MARK,
        score: r.score,
        passed: r.passed,
        criticalFault: r.criticalFault,
        examinerId: actor.id,
        gradedAt: new Date().toISOString(),
      } as Prisma.InputJsonValue;
    }
    if (!incomplete && typeof passed !== 'boolean') throw new BadRequestException('Record the examiner decision (passed)');
    if (!incomplete && typeof score !== 'number') throw new BadRequestException('Record the score');
    const remarks = dto.gradingSheet?.remarks?.trim() || dto.remarks?.trim() || dto.note?.trim() || undefined;
    const centre = await this.prisma.organization.findUnique({ where: { id: b.session.testCentreId }, select: { name: true } });
    // The national checks (pass mark, pass lock, remarks, eligibility, separation) are applied by recordTest;
    // the grading sheet is stored with the national result it justifies.
    const result = await this.licences.recordTest(
      {
        driverId: b.driverId,
        category: b.category as LicenceCategory,
        type: TestType.PRACTICAL,
        score: score ?? 0,
        passed: incomplete ? false : passed,
        outcome: incomplete ? 'INCOMPLETE' : undefined,
        remarks,
        testCentre: centre?.name,
        evidenceRef: `BOOKING:${b.id};${parts.join(';')}${sheet ? ';SHEET' : ''}`,
        gradingSheet: sheet,
      },
      actor,
    );
    await this.prisma.testBooking.update({ where: { id: b.id }, data: { status: TestBookingStatus.COMPLETED, testResultId: result.id } });
    const driver = await this.prisma.driver.findUnique({ where: { id: b.driverId }, select: { fullName: true, phone: true, email: true } });
    await this.notifications.notify(
      incomplete ? 'test.practical_incomplete' : result.passed ? 'test.practical_passed' : 'test.practical_failed',
      { name: driver?.fullName, phone: driver?.phone, email: driver?.email },
      { category: b.category, score: result.score, reason: remarks },
      { entity: 'TestResult', entityId: result.id },
    );
    return result;
  }

  // ─────────── Reports (L6) ───────────

  async reports(actor: AuthUser, q: { from?: string; to?: string; testCentreId?: string }) {
    // Default window: the last 90 days and the sessions already scheduled for the next 30.
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 30 * 864e5);
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 90 * 864e5);
    const ownOnly = this.isCentreStaff(actor) && actor.role !== Role.MOL_ADMIN;
    const centreId = ownOnly ? actor.organizationId ?? '-' : q.testCentreId || undefined;
    const sessions = await this.prisma.testSession.findMany({
      where: { startsAt: { gte: from, lte: to }, ...(centreId ? { testCentreId: centreId } : {}) },
      include: { bookings: { select: { status: true, examinerId: true, testResultId: true, checkedInById: true } } },
    });
    const centres = await this.centreNames(sessions.map((s) => s.testCentreId));
    const resultIds = sessions.flatMap((s) => s.bookings.map((b) => b.testResultId)).filter((x): x is string => !!x);
    const results = await this.prisma.testResult.findMany({ where: { id: { in: resultIds } }, select: { id: true, passed: true, examinerId: true, type: true } });
    const resById = new Map(results.map((r) => [r.id, r]));

    const tally = () => ({ sessions: 0, seats: 0, booked: 0, attended: 0, noShow: 0, cancelled: 0, tested: 0, passed: 0 });
    const total = tally();
    const byCentre = new Map<string, ReturnType<typeof tally> & { written: { tested: number; passed: number }; practical: { tested: number; passed: number } }>();
    const byStatus: Record<string, number> = {};
    for (const s of sessions) {
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
      const c = byCentre.get(s.testCentreId) ?? { ...tally(), written: { tested: 0, passed: 0 }, practical: { tested: 0, passed: 0 } };
      for (const t of [total, c]) {
        t.sessions++;
        t.seats += s.seats;
        for (const b of s.bookings) {
          if (b.status === TestBookingStatus.CANCELLED) t.cancelled++;
          else t.booked++;
          if (b.status === TestBookingStatus.NO_SHOW) t.noShow++;
          if (b.status === TestBookingStatus.CHECKED_IN || b.status === TestBookingStatus.COMPLETED) t.attended++;
          const r = b.testResultId ? resById.get(b.testResultId) : undefined;
          if (r) {
            t.tested++;
            if (r.passed) t.passed++;
          }
        }
      }
      for (const b of s.bookings) {
        const r = b.testResultId ? resById.get(b.testResultId) : undefined;
        if (!r) continue;
        const k = s.type === TestType.WRITTEN ? c.written : c.practical;
        k.tested++;
        if (r.passed) k.passed++;
      }
      byCentre.set(s.testCentreId, c);
    }
    const rate = (p: number, n: number) => (n ? Math.round((p / n) * 1000) / 10 : null);

    // Pass rates by examiner: every result recorded in the period (booked or not) by the centre's examiners / supervisors.
    const staff = centreId ? await this.prisma.user.findMany({ where: { organizationId: centreId }, select: { id: true } }) : null;
    const grouped = await this.prisma.testResult.groupBy({
      by: ['examinerId', 'type', 'passed'],
      where: { takenAt: { gte: from, lte: to }, ...(staff ? { examinerId: { in: staff.map((u) => u.id) } } : {}) },
      _count: { _all: true },
    });
    const people = await this.prisma.user.findMany({ where: { id: { in: [...new Set(grouped.map((g) => g.examinerId))] } }, select: { id: true, fullName: true, role: true } });
    const exMap = new Map<string, { examinerId: string; name: string; role: string; written: { tested: number; passed: number }; practical: { tested: number; passed: number } }>();
    for (const g of grouped) {
      const p = people.find((u) => u.id === g.examinerId);
      const e = exMap.get(g.examinerId) ?? { examinerId: g.examinerId, name: p?.fullName ?? g.examinerId, role: p?.role ?? '', written: { tested: 0, passed: 0 }, practical: { tested: 0, passed: 0 } };
      const k = g.type === TestType.WRITTEN ? e.written : e.practical;
      k.tested += g._count._all;
      if (g.passed) k.passed += g._count._all;
      exMap.set(g.examinerId, e);
    }

    return {
      period: { from, to },
      testCentreId: centreId ?? null,
      sessions: { total: total.sessions, byStatus, seats: total.seats },
      attendance: { booked: total.booked, attended: total.attended, noShow: total.noShow, cancelled: total.cancelled, noShowRate: rate(total.noShow, total.booked) },
      passRate: { tested: total.tested, passed: total.passed, rate: rate(total.passed, total.tested) },
      byCentre: [...byCentre.entries()].map(([id, c]) => ({
        testCentreId: id,
        name: centres.get(id)?.name ?? id,
        region: centres.get(id)?.region ?? null,
        ...c,
        noShowRate: rate(c.noShow, c.booked),
        passRate: rate(c.passed, c.tested),
        writtenPassRate: rate(c.written.passed, c.written.tested),
        practicalPassRate: rate(c.practical.passed, c.practical.tested),
      })),
      byExaminer: [...exMap.values()]
        .map((e) => ({ ...e, writtenPassRate: rate(e.written.passed, e.written.tested), practicalPassRate: rate(e.practical.passed, e.practical.tested) }))
        .sort((a, b) => b.practical.tested + b.written.tested - (a.practical.tested + a.written.tested)),
    };
  }
}

const CENTRE_STAFF = [Role.TEST_CENTRE_MANAGER, Role.INVIGILATOR, Role.EXAMINER];
const BOOKERS = [Role.LICENSING_OFFICER, Role.TRAINING_INSTITUTION, Role.TEST_CENTRE_MANAGER, Role.APPLICANT];
const OVERSIGHT = [Role.LICENSING_SUPERVISOR, Role.REGIONAL_SUPERVISOR, Role.MOL_REVIEWER, Role.ANALYST];

@ApiTags('test-centre')
@ApiBearerAuth()
@Controller()
export class TestCentreController {
  constructor(private readonly tc: TestCentreService) {}

  /** Runs the evening test reminder job on demand. */
  @Roles(Role.MOL_ADMIN)
  @Post('test-sessions/jobs/reminders')
  reminderJob() {
    return this.tc.testReminders();
  }

  @Roles(...CENTRE_STAFF, ...BOOKERS, ...OVERSIGHT)
  @Get('test-sessions')
  sessions(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    return this.tc.listSessions(u, q);
  }

  @Roles(Role.TEST_CENTRE_MANAGER)
  @Post('test-sessions')
  create(@Body() dto: CreateSessionDto, @CurrentUser() u: AuthUser) {
    return this.tc.createSession(dto, u);
  }

  @Roles(...CENTRE_STAFF, ...BOOKERS, ...OVERSIGHT)
  @Get('test-sessions/:id')
  session(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.tc.sessionDetail(id, u);
  }

  @Roles(Role.TEST_CENTRE_MANAGER)
  @Post('test-sessions/:id/status')
  status(@Param('id') id: string, @Body() dto: SessionStatusDto, @CurrentUser() u: AuthUser) {
    return this.tc.setStatus(id, dto, u);
  }

  @Roles(Role.INVIGILATOR, Role.EXAMINER, Role.TEST_CENTRE_MANAGER)
  @Post('test-sessions/:id/identify')
  identify(@Param('id') id: string, @Body() dto: IdentifyDto, @CurrentUser() u: AuthUser) {
    return this.tc.identify(id, dto, u);
  }

  @Roles(Role.INVIGILATOR, Role.EXAMINER)
  @Post('test-sessions/:id/check-in')
  checkIn(@Param('id') id: string, @Body() dto: IdentifyDto, @CurrentUser() u: AuthUser) {
    return this.tc.checkIn(id, dto, u);
  }

  @Roles(...BOOKERS, Role.INVIGILATOR)
  @Get('test-centre/candidates')
  candidates(@Query('q') q: string, @Query('category') category?: string) {
    return this.tc.candidates(q, category);
  }

  @Roles(...BOOKERS, Role.INVIGILATOR, ...OVERSIGHT)
  @Get('test-centre/readiness')
  readiness(@Query('driverId') driverId: string, @Query('category') category: string) {
    if (!driverId) throw new BadRequestException('driverId and category are required');
    if (!(LICENCE_CATEGORIES as readonly string[]).includes(category)) throw AppException.badRequest('EXAM_CATEGORY_NOT_FOUND', 'driverId and category are required', { category: category ?? null });
    return this.tc.readiness(driverId, category as LicenceCategory);
  }

  @Roles(...BOOKERS, ...CENTRE_STAFF, ...OVERSIGHT)
  @Get('test-bookings')
  bookings(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    return this.tc.bookings(u, { driverId: q.driverId, status: q.status, category: q.category, q: q.q, page: q.page, limit: q.limit, paged: q.paged });
  }

  @Roles(...BOOKERS)
  @Post('test-bookings')
  book(@Body() dto: BookDto, @CurrentUser() u: AuthUser) {
    return this.tc.book(dto, u);
  }

  @Roles(...BOOKERS)
  @Post('test-bookings/:id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.tc.cancelBooking(id, u);
  }

  @Roles(Role.INVIGILATOR)
  @Post('test-bookings/:id/start-cbt')
  startCbt(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.tc.startCbt(id, u);
  }

  @Roles(Role.TEST_CENTRE_MANAGER)
  @Post('test-bookings/:id/assign-examiner')
  assign(@Param('id') id: string, @Body() dto: AssignExaminerDto, @CurrentUser() u: AuthUser) {
    return this.tc.assignExaminer(id, dto, u);
  }

  @Roles(Role.EXAMINER)
  @Get('test-bookings/assigned')
  assigned(@CurrentUser() u: AuthUser, @Query('all') all?: string) {
    return this.tc.myAssignments(u, all);
  }

  @Roles(Role.EXAMINER)
  @Post('test-bookings/:id/practical-result')
  practical(@Param('id') id: string, @Body() dto: PracticalResultDto, @CurrentUser() u: AuthUser) {
    return this.tc.recordPractical(id, dto, u);
  }

  @Roles(Role.TEST_CENTRE_MANAGER, Role.LICENSING_SUPERVISOR, Role.MOL_REVIEWER)
  @Get('test-centre/examiners')
  examiners(@CurrentUser() u: AuthUser, @Query('testCentreId') testCentreId?: string) {
    return this.tc.examiners(u, testCentreId);
  }

  @Roles(Role.TEST_CENTRE_MANAGER, ...OVERSIGHT)
  @Get('test-centre/reports')
  reports(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string, @Query('testCentreId') testCentreId?: string) {
    return this.tc.reports(u, { from, to, testCentreId });
  }
}
