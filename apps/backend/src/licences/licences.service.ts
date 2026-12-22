import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { GrantStatus, LicenceEventType, LicenceStatus, OrganizationType, Prisma, Role, TestType } from '@prisma/client';
import {
  checkCategoryEligibility,
  HealthGroup,
  computeExpiry,
  effectiveCategories,
  LEARNER_PERMIT_MONTHS,
  LicenceCategory,
  NOVICE_PERIOD_YEARS,
  PRACTICAL_PASS_MARK,
  WRITTEN_TEST_PASS_MARK,
} from '@dms/shared';
import { AuthUser } from '../common/auth';
import { AppException } from '../common/errors';
import { assertCandidateEligible, assertNoLockedPass, assertSeparation, outcomeOf } from '../testing/exam-guards';
import { DataCryptoService } from '../common/data-crypto.service';
import { NotificationsService } from '../common/notifications.service';
import { NumberingService } from '../common/numbering.service';
import { SigningService } from '../credentials/signing.service';
import { FaydaService } from '../integrations/integrations.module';
import { MasterDataService } from '../master-data/master-data.module';
import { PrismaService } from '../prisma/prisma.service';
import { IssueLicenceDto, LearnerPermitDto, RecordMedicalDto, RecordTestDto, RecordTrainingDto, ReplaceDto, StatusChangeDto } from './licences.dto';

/**
 * Late renewal thresholds (§5.4.2: "late renewal rules apply after one and five years").
 * ASSUMPTION to confirm against the directive: 1–5 years late → a passed written test after
 * expiry is required; more than 5 years late → written and practical tests after expiry.
 */
const LATE_RENEWAL_WRITTEN_YEARS = 1;
const LATE_RENEWAL_FULL_YEARS = 5;

const LICENCE_INCLUDE = { categories: { orderBy: { category: 'asc' } }, driver: { select: { id: true, ndin: true, fullName: true, fullNameAm: true, dateOfBirth: true, sex: true, faydaLast4: true, phone: true } } } satisfies Prisma.LicenceInclude;

/** Licence holders are reminded this many days before a category expires. */
const RENEWAL_REMINDER_DAYS = 30;

@Injectable()
export class LicencesService {
  private readonly logger = new Logger(LicencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly signing: SigningService,
    private readonly crypto: DataCryptoService,
    private readonly notifications: NotificationsService,
    private readonly master: MasterDataService,
    private readonly fayda: FaydaService,
  ) {}

  /**
   * Only institutions accredited by the Ministry may submit training, test and medical records (Module 1).
   * MOL_ADMIN is exempt so that corrections can be made.
   */
  async assertAccredited(actor: AuthUser, types: OrganizationType[], what: string) {
    if (actor.role === Role.MOL_ADMIN) return;
    const org = actor.organizationId ? await this.prisma.organization.findUnique({ where: { id: actor.organizationId } }) : null;
    if (!org || !types.includes(org.type)) throw new ForbiddenException(`${what} must be submitted by a ${types.map((t) => t.toLowerCase().replace(/_/g, ' ')).join(' or ')}`);
    if (!org.active) throw new ForbiddenException(`${org.name} is suspended`);
    if (!org.accreditedUntil || org.accreditedUntil < new Date()) {
      throw new ForbiddenException(`${org.name} is not currently accredited by the Ministry${org.accreditedUntil ? ` (expired ${org.accreditedUntil.toISOString().slice(0, 10)})` : ''}`);
    }
    return org;
  }

  /** Active categories held and the date each was first granted (for the experience requirement). */
  private held(driver: { licence: { categories: { category: string; status: GrantStatus; issuedAt: Date }[] } | null }) {
    const grants = driver.licence?.categories.filter((c) => c.status === GrantStatus.ACTIVE) ?? [];
    return {
      held: grants.map((g) => g.category) as LicenceCategory[],
      heldSince: Object.fromEntries(grants.map((g) => [g.category, g.issuedAt])) as Partial<Record<LicenceCategory, Date>>,
    };
  }

  private async driverOrThrow(id: string) {
    const d = await this.prisma.driver.findUnique({ where: { id }, include: { licence: { include: { categories: true } } } });
    if (!d) throw new NotFoundException('Driver not found');
    return d;
  }

  // ─────────── Training, learner permits, tests, medical ───────────

  async recordTraining(dto: RecordTrainingDto, actor: AuthUser) {
    await this.assertAccredited(actor, [OrganizationType.TRAINING_INSTITUTION], 'Training records');
    await this.driverOrThrow(dto.driverId);
    const completedAt = new Date(dto.completedAt);
    const startedAt = dto.startedAt ? new Date(dto.startedAt) : undefined;
    if (completedAt > new Date()) throw new BadRequestException('Completion date cannot be in the future');
    if (startedAt && startedAt > completedAt) throw new BadRequestException('Training cannot end before it starts');
    return this.prisma.trainingRecord.create({
      data: {
        driverId: dto.driverId,
        institutionId: actor.organizationId,
        category: dto.category,
        theoryHours: dto.theoryHours,
        practicalHours: dto.practicalHours,
        hours: dto.theoryHours + dto.practicalHours,
        startedAt,
        completedAt,
        instructorName: dto.instructorName,
        certificateNumber: dto.certificateNumber,
      },
    });
  }

  /** Training completed for a category against the master-data minimum hours. */
  async trainingStatus(driverId: string, category: LicenceCategory) {
    const [records, m] = await Promise.all([
      this.prisma.trainingRecord.findMany({ where: { driverId, category } }),
      this.master.eligibilityRule(category),
    ]);
    const theory = records.reduce((a, r) => a + r.theoryHours, 0);
    const practical = records.reduce((a, r) => a + r.practicalHours, 0);
    return { category, theory, practical, minTheoryHours: m.minTheoryHours, minPracticalHours: m.minPracticalHours, complete: records.length > 0 && theory >= m.minTheoryHours && practical >= m.minPracticalHours };
  }

  /** Training records: an institution sees its own trainees; officers look up a driver. */
  async trainingRecords(actor: AuthUser, driverId?: string) {
    const own = actor.role === Role.TRAINING_INSTITUTION;
    if (!own && !driverId) throw new BadRequestException('driverId is required');
    return this.prisma.trainingRecord.findMany({
      where: { driverId: driverId || undefined, institutionId: own ? actor.organizationId ?? '-' : undefined },
      include: { driver: { select: { id: true, ndin: true, fullName: true } } },
      orderBy: { completedAt: 'desc' },
      take: 200,
    });
  }

  async issueLearnerPermit(dto: LearnerPermitDto) {
    const driver = await this.driverOrThrow(dto.driverId);
    const { held, heldSince } = this.held(driver);
    const m = await this.master.eligibilityRule(dto.category);
    const errors = checkCategoryEligibility({
      category: dto.category,
      dateOfBirth: driver.dateOfBirth,
      heldCategories: held,
      rule: m.rule,
      educationLevel: driver.educationLevel,
      heldSince,
    });
    const training = await this.prisma.trainingRecord.findFirst({ where: { driverId: driver.id, category: dto.category } });
    if (!training) errors.push(`Enrol at an accredited training institution for ${dto.category} first (no training record)`);
    if (errors.length) throw new BadRequestException(errors);
    const expiresAt = new Date();
    expiresAt.setMonth(expiresAt.getMonth() + LEARNER_PERMIT_MONTHS);
    return this.prisma.learnerPermit.create({ data: { driverId: dto.driverId, category: dto.category, expiresAt } });
  }

  /**
   * Examiners must hold a valid examiner licence and work for an independent test centre,
   * never for a training institution (§5.4.2).
   */
  async assertIndependentExaminer(actor: AuthUser) {
    if (actor.role === Role.MOL_ADMIN) return;
    if (actor.role !== Role.EXAMINER) throw new ForbiddenException('Only licensed, independent examiners conduct tests');
    const user = await this.prisma.user.findUnique({ where: { id: actor.id }, include: { organization: true } });
    if (!user?.professionalLicenceNo) throw new ForbiddenException('Your examiner licence is not registered; ask the Ministry administrator to record it');
    if (!user.professionalLicenceExpiresAt || user.professionalLicenceExpiresAt < new Date()) throw new ForbiddenException(`Examiner licence ${user.professionalLicenceNo} has expired`);
    if (user.organization?.type !== OrganizationType.TEST_CENTRE) throw new ForbiddenException('Examiners must belong to an independent test centre, not a training institution');
    if (!user.examinerApprovedAt) throw new ForbiddenException('Your examiner registration has not yet been approved by the Ministry licensing supervisor');
    await this.assertAccredited(actor, [OrganizationType.TEST_CENTRE], 'Tests');
  }

  /**
   * National practical test record (manual entry and the test centre grading flow). Closes the
   * manual bypass: a pass needs the practical pass mark, a pass is recorded once per category
   * (unless a re-test was ordered), a fail or an incomplete test needs remarks, and nobody records
   * their own test.
   */
  async recordTest(dto: RecordTestDto & { gradingSheet?: Prisma.InputJsonValue }, actor: AuthUser) {
    await this.assertIndependentExaminer(actor);
    if (dto.type === TestType.WRITTEN) {
      throw new BadRequestException('Written tests are computer-based from the national question bank: start one under Written tests');
    }
    await assertSeparation(this.prisma, actor.id, dto.driverId, 'grade');
    const { retestRequired } = await assertCandidateEligible(this.prisma, dto.driverId);
    const incomplete = dto.outcome === 'INCOMPLETE';
    const remarks = dto.remarks?.trim() || null;
    if (!incomplete) {
      if (!dto.evidenceRef) throw new BadRequestException('Practical tests require camera or GPS evidence (evidenceRef)');
      if (dto.passed === undefined) throw new BadRequestException('Practical tests require the examiner decision (passed)');
      if (dto.score === undefined) throw new BadRequestException('Record the score');
      if (dto.passed && dto.score < PRACTICAL_PASS_MARK) {
        throw AppException.badRequest('EXAM_PASS_BELOW_MINIMUM', `A practical test cannot be passed with ${dto.score}%: the pass mark is ${PRACTICAL_PASS_MARK}%`, { score: dto.score, passMark: PRACTICAL_PASS_MARK });
      }
    }
    if ((incomplete || dto.passed === false) && !remarks) {
      throw AppException.badRequest('EXAM_NOTES_REQUIRED', incomplete ? 'Explain why the test could not be completed (remarks)' : 'Explain the failure in the remarks (the candidate receives the reasons)');
    }
    const now = new Date();
    const [permit, written] = await Promise.all([
      this.prisma.learnerPermit.findFirst({ where: { driverId: dto.driverId, category: dto.category, expiresAt: { gte: now } } }),
      this.prisma.testResult.findFirst({ where: { driverId: dto.driverId, category: dto.category, type: TestType.WRITTEN, passed: true } }),
    ]);
    if (!written) throw new BadRequestException(`The written test for ${dto.category} must be passed before the practical test`);
    if (!permit && !retestRequired) throw new BadRequestException(`A valid learner permit for ${dto.category} is required for the practical test`);
    await assertNoLockedPass(this.prisma, dto.driverId, dto.category, TestType.PRACTICAL, retestRequired);
    const passed = incomplete ? false : !!dto.passed;
    return this.prisma.testResult.create({
      data: {
        driverId: dto.driverId,
        category: dto.category,
        type: dto.type,
        score: dto.score ?? 0,
        passed,
        outcome: outcomeOf(passed, incomplete),
        remarks,
        examinerId: actor.id,
        testCentre: dto.testCentre,
        evidenceRef: dto.evidenceRef,
        ...(dto.gradingSheet ? { gradingSheet: dto.gradingSheet } : {}),
      },
    });
  }

  async recordMedical(dto: RecordMedicalDto, actor: AuthUser) {
    await this.assertAccredited(actor, [OrganizationType.HEALTH_FACILITY, OrganizationType.HOSPITAL_MEDICAL_BOARD], 'Medical fitness results');
    await this.driverOrThrow(dto.driverId);
    if (new Date(dto.validUntil) <= new Date()) throw new BadRequestException('Medical result validity must be in the future');
    const codes = dto.codes ?? [];
    const bad = await this.master.invalidCodes(codes);
    if (bad.length) throw new BadRequestException(`Unknown licence codes: ${bad.join(', ')}`);
    return this.prisma.medicalResult.create({
      data: { driverId: dto.driverId, healthGroup: dto.healthGroup, fit: dto.fit, codes, facilityId: actor.organizationId, validUntil: new Date(dto.validUntil) },
    });
  }

  // ─────────── Issuance ───────────

  /**
   * Issues a category (§5.4.2): checks Fayda identity, age and prerequisites, training,
   * passed written and practical tests, and a valid medical result of the right health group.
   * The first category creates the card; later categories are added to the same card.
   */
  async issue(dto: IssueLicenceDto, actor: AuthUser) {
    const { errors, driver, m, codes, now } = await this.issueEligibility(dto);
    if (errors.length) throw new BadRequestException(errors);
    return this.grantCategory(dto, driver, m, codes, now, actor);
  }

  /**
   * Eligibility for a new category without side effects (W6.5): identity, minimum age, education,
   * prerequisite and experience, training hours, passed written and practical tests, and a valid
   * medical result of the right health group. Returns every unmet requirement.
   */
  async issueEligibility(dto: IssueLicenceDto) {
    const driver = await this.driverOrThrow(dto.driverId);
    const m = await this.master.eligibilityRule(dto.category);
    const now = new Date();
    const { held, heldSince } = this.held(driver);
    const blocking: string[] = [];

    if (driver.mergedIntoId) blocking.push('This driver record was merged into another record; use the primary record');
    if (driver.licence && driver.licence.status !== LicenceStatus.ACTIVE) blocking.push(`Licence is ${driver.licence.status}; no category can be added`);
    if (driver.licence?.retestRequired) blocking.push(`Re-test pending: ${driver.licence.retestReason ?? 'serious offence during novice period'}`);
    if (effectiveCategories(held).has(dto.category)) blocking.push(`${dto.category} is already held`);

    const errors = [...blocking, ...checkCategoryEligibility({
      category: dto.category,
      dateOfBirth: driver.dateOfBirth,
      heldCategories: held,
      trailerEndorsement: dto.trailerEndorsement,
      on: now,
      rule: m.rule,
      educationLevel: driver.educationLevel,
      heldSince,
    })];
    if (!driver.faydaRefHash && driver.identityVerification === 'FAYDA') errors.push('Identity has not been verified through Fayda');

    const [training, written, practical, medical] = await Promise.all([
      this.trainingStatus(driver.id, dto.category),
      this.prisma.testResult.findFirst({ where: { driverId: driver.id, category: dto.category, type: TestType.WRITTEN, passed: true } }),
      this.prisma.testResult.findFirst({ where: { driverId: driver.id, category: dto.category, type: TestType.PRACTICAL, passed: true } }),
      this.prisma.medicalResult.findFirst({ where: { driverId: driver.id, fit: true, validUntil: { gte: now }, healthGroup: { gte: m.healthGroup } }, orderBy: { examinedAt: 'desc' } }),
    ]);
    if (!training.complete) {
      errors.push(`Training for ${dto.category} incomplete: ${training.theory}/${training.minTheoryHours} theory and ${training.practical}/${training.minPracticalHours} practical hours`);
    }
    if (!written) errors.push(`No passed written test for ${dto.category}`);
    if (!practical) errors.push(`No passed practical test for ${dto.category}`);
    if (!medical) errors.push(`No valid Health Group ${m.healthGroup} medical fitness result`);

    const codes = Array.from(new Set([...(dto.codes ?? []), ...(medical?.codes ?? [])]));
    const badCodes = await this.master.invalidCodes(codes);
    if (badCodes.length) errors.push(`Unknown licence codes: ${badCodes.join(', ')}`);
    return { errors, driver, m, codes, now };
  }

  private async grantCategory(
    dto: IssueLicenceDto,
    driver: Awaited<ReturnType<LicencesService['driverOrThrow']>>,
    m: Awaited<ReturnType<MasterDataService['eligibilityRule']>>,
    codes: string[],
    now: Date,
    actor: AuthUser,
  ) {
    const expiresAt = computeExpiry(dto.category, driver.dateOfBirth, now, m.healthGroup);

    return this.prisma.$transaction(async (tx) => {
      let licence = driver.licence;
      let eventType: LicenceEventType = LicenceEventType.CATEGORY_ADDED;
      if (!licence) {
        const noviceUntil = new Date(now);
        noviceUntil.setFullYear(noviceUntil.getFullYear() + NOVICE_PERIOD_YEARS);
        licence = await tx.licence.create({
          data: { licenceNumber: await this.numbering.licenceNumber(), driverId: driver.id, issuingAuthorityId: actor.organizationId, region: actor.region ?? driver.region, noviceUntil },
          include: { categories: true },
        });
        eventType = LicenceEventType.ISSUED;
      } else {
        await tx.licence.update({ where: { id: licence.id }, data: { cardVersion: { increment: 1 } } });
      }
      await tx.licenceCategoryGrant.create({
        data: { licenceId: licence.id, category: dto.category, trailerEndorsement: !!dto.trailerEndorsement, codes, expiresAt },
      });
      await tx.licenceEvent.create({ data: { licenceId: licence.id, type: eventType, actorId: actor.id, data: { category: dto.category, codes } } });
      return tx.licence.findUniqueOrThrow({ where: { id: licence.id }, include: LICENCE_INCLUDE });
    });
  }

  // ─────────── Renewal, replacement, status ───────────

  async renew(licenceId: string, categories: LicenceCategory[] | undefined, actor: AuthUser) {
    const { errors, licence, targets, groups, now } = await this.renewEligibility(licenceId, categories);
    if (errors.length) throw new BadRequestException(errors);

    return this.prisma.$transaction(async (tx) => {
      for (const g of targets) {
        await tx.licenceCategoryGrant.update({
          where: { id: g.id },
          data: { status: GrantStatus.ACTIVE, expiresAt: computeExpiry(g.category as LicenceCategory, licence.driver.dateOfBirth, now, groups.get(g.category)) },
        });
      }
      await tx.licence.update({ where: { id: licence.id }, data: { status: LicenceStatus.ACTIVE, cardVersion: { increment: 1 } } });
      await tx.licenceEvent.create({ data: { licenceId, type: LicenceEventType.RENEWED, actorId: actor.id, data: { categories: targets.map((t) => t.category) } } });
      return tx.licence.findUniqueOrThrow({ where: { id: licenceId }, include: LICENCE_INCLUDE });
    });
  }

  /**
   * Renewal eligibility without side effects (W6.6): valid medical of the right health group for
   * each category, and the late-renewal re-testing rules.
   */
  async renewEligibility(licenceId: string, categories: LicenceCategory[] | undefined) {
    const licence = await this.prisma.licence.findUnique({ where: { id: licenceId }, include: { categories: true, driver: true } });
    if (!licence) throw new NotFoundException('Licence not found');
    const errors: string[] = [];
    if (licence.status === LicenceStatus.REVOKED || licence.status === LicenceStatus.SUSPENDED) {
      errors.push(`A ${licence.status} licence cannot be renewed`);
    }
    const now = new Date();
    const targets = licence.categories.filter((g) => (!categories?.length || categories.includes(g.category as LicenceCategory)) && g.status !== GrantStatus.REVOKED);
    if (!targets.length) errors.push('No categories to renew');

    const groups = new Map<string, HealthGroup>();
    for (const g of targets) {
      const group = (await this.master.rule(g.category as LicenceCategory)).healthGroup as HealthGroup;
      groups.set(g.category, group);
      const medical = await this.prisma.medicalResult.findFirst({ where: { driverId: licence.driverId, fit: true, validUntil: { gte: now }, healthGroup: { gte: group } } });
      if (!medical) errors.push(`${g.category}: valid Health Group ${group} medical result required`);

      const yearsLate = (now.getTime() - g.expiresAt.getTime()) / (365.25 * 864e5);
      if (yearsLate > LATE_RENEWAL_WRITTEN_YEARS) {
        const tests = await this.prisma.testResult.findMany({ where: { driverId: licence.driverId, category: g.category, passed: true, takenAt: { gte: g.expiresAt } } });
        if (!tests.some((t) => t.type === TestType.WRITTEN)) errors.push(`${g.category}: more than ${LATE_RENEWAL_WRITTEN_YEARS} year late — written test required`);
        if (yearsLate > LATE_RENEWAL_FULL_YEARS && !tests.some((t) => t.type === TestType.PRACTICAL)) {
          errors.push(`${g.category}: more than ${LATE_RENEWAL_FULL_YEARS} years late — practical test required`);
        }
      }
    }
    return { errors, licence, targets, groups, now };
  }

  /**
   * Fayda re-verification for a sensitive transaction (§5.7): the number must match the one the
   * record was registered with, and the national ID service must confirm it.
   */
  async reverifyFayda(driver: { faydaRefHash: string | null; fullName: string; dateOfBirth: Date }, faydaNumber: string) {
    if (!driver.faydaRefHash || driver.faydaRefHash !== this.crypto.hashFayda(faydaNumber)) {
      throw new ForbiddenException('Fayda re-verification failed: the number does not match the driver record');
    }
    const id = await this.fayda.verify(faydaNumber, { fullName: driver.fullName, dateOfBirth: driver.dateOfBirth.toISOString().slice(0, 10) });
    if (!id.verified) throw new ForbiddenException(`Fayda re-verification failed: ${id.reason ?? 'not verified'}`);
  }

  /**
   * Cancels the current card at once when a lost card is reported (W6.7): the card version is
   * bumped so the old card's QR fails verification immediately. The new card is printed after approval.
   */
  async cancelLostCard(licenceId: string, dto: ReplaceDto, actor: AuthUser, reference?: string) {
    const licence = await this.prisma.licence.findUnique({ where: { id: licenceId }, include: { driver: true } });
    if (!licence) throw new NotFoundException('Licence not found');
    if (licence.status === LicenceStatus.REVOKED) throw new BadRequestException('A revoked licence cannot be replaced');
    if (!dto.lossDeclaration) throw new BadRequestException('The loss declaration must be accepted');
    await this.reverifyFayda(licence.driver, dto.faydaNumber);
    const updated = await this.prisma.licence.update({ where: { id: licenceId }, data: { cardVersion: { increment: 1 } } });
    await this.prisma.licenceEvent.create({
      data: { licenceId, type: LicenceEventType.REPLACED, actorId: actor.id, reason: `Card reported lost — card version ${licence.cardVersion} cancelled`, data: { reference, cancelledVersion: licence.cardVersion, newVersion: updated.cardVersion } },
    });
    return updated;
  }

  /** Replacement of a lost card (direct path, used by the pipeline): Fayda re-verification + declaration; the old card version is cancelled. */
  async replace(licenceId: string, dto: ReplaceDto, actor: AuthUser) {
    await this.cancelLostCard(licenceId, dto, actor);
    return this.get(licenceId);
  }

  async changeStatus(licenceId: string, status: LicenceStatus, dto: StatusChangeDto, actor: AuthUser) {
    const licence = await this.prisma.licence.findUnique({ where: { id: licenceId } });
    if (!licence) throw new NotFoundException('Licence not found');
    if (licence.status === LicenceStatus.REVOKED) throw new BadRequestException('Licence is revoked');
    const type = { ACTIVE: LicenceEventType.REINSTATED, SUSPENDED: LicenceEventType.SUSPENDED, REVOKED: LicenceEventType.REVOKED, EXPIRED: LicenceEventType.EXPIRED }[status];
    await this.prisma.$transaction([
      this.prisma.licence.update({ where: { id: licenceId }, data: { status } }),
      this.prisma.licenceEvent.create({ data: { licenceId, type, reason: dto.reason, actorId: actor.id, data: dto.until ? { until: dto.until } : undefined } }),
    ]);
    // Status is shared immediately with the penalty system and traffic police via the verification API.
    // The holder is told by SMS / e-mail (templates licence.suspended, licence.revoked, licence.reinstated).
    const driver = await this.prisma.driver.findUnique({ where: { id: licence.driverId }, select: { fullName: true, phone: true, email: true } });
    const ref = { entity: 'Licence', entityId: licenceId };
    const to = { name: driver?.fullName, phone: driver?.phone, email: driver?.email };
    if (status === LicenceStatus.SUSPENDED) {
      await this.notifications.notify('licence.suspended', to, { licenceNumber: licence.licenceNumber, reason: dto.reason, until: dto.until ? String(dto.until).slice(0, 10) : 'further notice' }, ref);
    } else if (status === LicenceStatus.REVOKED) {
      await this.notifications.notify('licence.revoked', to, { licenceNumber: licence.licenceNumber, reason: dto.reason }, ref);
    } else if (status === LicenceStatus.ACTIVE && licence.status !== LicenceStatus.ACTIVE) {
      await this.notifications.notify('licence.reinstated', to, { licenceNumber: licence.licenceNumber, reason: dto.reason }, ref);
    }
    // If a driver named on a tint permit loses their licence, the permit holder is notified (§5.6).
    if (status === LicenceStatus.SUSPENDED || status === LicenceStatus.REVOKED) {
      const permits = await this.prisma.tintPermitDriver.findMany({
        where: { driverId: licence.driverId, permit: { status: 'ACTIVE' } },
        include: { permit: { include: { holder: true } } },
      });
      for (const pd of permits) {
        if (pd.permit.holderId === licence.driverId) continue; // already told above
        const h = pd.permit.holder;
        await this.notifications.notify(
          'licence.tint_driver_status',
          { name: h.fullName, phone: h.phone, email: h.email },
          { permitNumber: pd.permit.permitNumber, licenceNumber: licence.licenceNumber, status },
          { entity: 'TintPermit', entityId: pd.permit.id },
        );
      }
    }
    return this.get(licenceId);
  }

  /** Clears the novice re-test flag once a written and a practical test have been passed after the offence. */
  async clearRetest(licenceId: string, actor: AuthUser) {
    const licence = await this.prisma.licence.findUnique({ where: { id: licenceId } });
    if (!licence) throw new NotFoundException('Licence not found');
    if (!licence.retestRequired) throw new BadRequestException('No re-test is pending');
    const flagged = await this.prisma.licenceEvent.findFirst({ where: { licenceId, type: LicenceEventType.RETEST_REQUIRED }, orderBy: { at: 'desc' } });
    const since = flagged?.at ?? new Date(0);
    const tests = await this.prisma.testResult.findMany({ where: { driverId: licence.driverId, passed: true, takenAt: { gte: since } } });
    const missing = [TestType.WRITTEN, TestType.PRACTICAL].filter((t) => !tests.some((x) => x.type === t));
    if (missing.length) throw new BadRequestException(`Passed ${missing.join(' and ').toLowerCase()} test(s) after ${since.toISOString().slice(0, 10)} required`);
    await this.prisma.$transaction([
      this.prisma.licence.update({ where: { id: licenceId }, data: { retestRequired: false, retestReason: null } }),
      this.prisma.licenceEvent.create({ data: { licenceId, type: LicenceEventType.RETEST_CLEARED, actorId: actor.id } }),
    ]);
    return this.get(licenceId);
  }

  // ─────────── Automatic validity (§5.4.2) ───────────

  /** Daily: expires categories past their date, expires cards with no valid category, and reminds holders 30 days ahead. */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async dailyValidity() {
    const now = new Date();
    const expired = await this.prisma.licenceCategoryGrant.updateMany({ where: { status: GrantStatus.ACTIVE, expiresAt: { lt: now } }, data: { status: GrantStatus.EXPIRED } });
    const lapsed = await this.prisma.licence.findMany({ where: { status: LicenceStatus.ACTIVE, categories: { none: { status: GrantStatus.ACTIVE } } }, select: { id: true } });
    for (const l of lapsed) {
      await this.prisma.$transaction([
        this.prisma.licence.update({ where: { id: l.id }, data: { status: LicenceStatus.EXPIRED } }),
        this.prisma.licenceEvent.create({ data: { licenceId: l.id, type: LicenceEventType.EXPIRED, reason: 'All categories expired' } }),
      ]);
    }
    const from = new Date(now);
    from.setDate(from.getDate() + RENEWAL_REMINDER_DAYS);
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    const soon = await this.prisma.licenceCategoryGrant.findMany({ where: { status: GrantStatus.ACTIVE, expiresAt: { gte: from, lt: to } }, include: { licence: { include: { driver: true } } } });
    for (const g of soon) {
      const d = g.licence.driver;
      await this.notifications.notify(
        'licence.expiry_reminder',
        { name: d.fullName, phone: d.phone, email: d.email },
        { category: g.category, licenceNumber: g.licence.licenceNumber, expiresAt: g.expiresAt.toISOString().slice(0, 10), days: RENEWAL_REMINDER_DAYS },
        { entity: 'Licence', entityId: g.licenceId },
      );
    }
    this.logger.log(`Licence validity: ${expired.count} categories expired, ${lapsed.length} cards expired, ${soon.length} reminders`);
    return { categoriesExpired: expired.count, cardsExpired: lapsed.length, reminders: soon.length };
  }

  // ─────────── Read ───────────

  async get(idOrNumber: string) {
    const licence = await this.prisma.licence.findFirst({
      where: { OR: [{ id: idOrNumber }, { licenceNumber: idOrNumber.toUpperCase() }] },
      include: { ...LICENCE_INCLUDE, events: { orderBy: { at: 'desc' }, take: 50 } },
    });
    if (!licence) throw new NotFoundException('Licence not found');
    return licence;
  }

  list(params: { status?: LicenceStatus; region?: string; skip?: number; take?: number; paged?: boolean; q?: string }) {
    const where: Prisma.LicenceWhereInput = { status: params.status, region: params.region };
    const term = params.q?.trim();
    if (term) {
      where.OR = [
        { licenceNumber: { contains: term.toUpperCase() } },
        { driver: { ndin: term.toUpperCase() } },
        { driver: { fullName: { contains: term, mode: 'insensitive' } } },
      ];
    }
    const find = this.prisma.licence.findMany({
      where,
      include: LICENCE_INCLUDE,
      orderBy: { createdAt: 'desc' },
      skip: params.skip ?? 0,
      take: Math.min(params.take ?? 50, 200),
    });
    if (!params.paged) return find;
    return Promise.all([find, this.prisma.licence.count({ where })]).then(([items, total]) => ({ items, total }));
  }

  /** Card data with a signed soft QR (§5.9). The token carries the card version so lost cards fail verification. */
  async card(licenceId: string) {
    const licence = await this.get(licenceId);
    const token = this.cardToken(licence);
    return { licence, token, verificationUrl: this.signing.verificationUrl(token), qr: await this.signing.qrDataUrl(token) };
  }

  /**
   * Signed QR token for the current card version: r = "<licence number>#<card version>", plus the
   * holder's names and category expiries so offline readers can show them (older tokens lack these).
   */
  cardToken(licence: { licenceNumber: string; cardVersion: number; categories: { category: string; trailerEndorsement: boolean; status: GrantStatus; expiresAt: Date }[]; driver: { fullName: string; fullNameAm: string | null } }) {
    const active = licence.categories.filter((c) => c.status === GrantStatus.ACTIVE);
    const latestExpiry = active.reduce<Date>((m, c) => (c.expiresAt > m ? c.expiresAt : m), new Date());
    return this.signing.issueToken('DL', `${licence.licenceNumber}#${licence.cardVersion}`, latestExpiry, {
      n: licence.driver.fullName,
      na: licence.driver.fullNameAm ?? undefined,
      c: active.map((c) => ({ cat: `${c.category}${c.trailerEndorsement ? '+E' : ''}`, exp: c.expiresAt.toISOString().slice(0, 10) })),
    });
  }
}
