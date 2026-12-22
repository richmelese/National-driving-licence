import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { LicenceStatus, OrganizationType, Prisma, Role, TintPermitType, TintStatus, Vehicle } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import {
  EXPIRY_REMINDER_DAYS,
  evaluateVlt,
  METER_CALIBRATION_MONTHS,
  PERMIT_VALIDITY_MONTHS,
  sanctionStep,
  slaDueDate,
  TINT_INELIGIBLE_VEHICLE_USES,
  TINT_OVERDUE_STEPS,
  TINT_PERMIT_TYPE_INFO,
  TINT_SUBMITTER_ROLES,
  UNUSUAL_VOLUME_THRESHOLD,
  VLT_LIMITS,
} from '@dms/shared';
import { isUniqueViolation, offlineCaptureTime, PenaltiesService } from '../penalties/penalties.module';
import { MetersService } from '../meters/meters.module';
import { AuditService } from '../common/audit';
import { AuthUser, userHas } from '../common/auth';
import { DataCryptoService } from '../common/data-crypto.service';
import { NotificationsService } from '../common/notifications.service';
import { NumberingService } from '../common/numbering.service';
import { SigningService } from '../credentials/signing.service';
import { PaymentsService } from '../integrations/integrations.module';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePlate, OPEN_TINT_STATUSES, VehiclesService } from '../vehicles/vehicles.module';
import {
  ApplyTintDto,
  BoardMemberDto,
  DecisionDto,
  MeasurementDto,
  MedicalConfirmationDto,
  MigratePaperPermitDto,
  PaymentConfirmDto,
  RecommendationDto,
  ResubmitDto,
  ReturnForCorrectionDto,
  ScreeningDto,
  SensitiveViewDto,
  UploadDocumentDto,
  ViolationDto,
} from './tint.dto';

/** Encrypted columns are never returned by list or detail endpoints (§12): see viewSensitive. */
const PERMIT_OMIT = { securityAssessmentEnc: true } satisfies Prisma.TintPermitOmit;

const PERMIT_INCLUDE = {
  vehicle: true,
  holder: { select: { id: true, ndin: true, fullName: true, fullNameAm: true, faydaLast4: true, phone: true } },
  drivers: { include: { driver: { select: { id: true, ndin: true, fullName: true, licence: { select: { licenceNumber: true, status: true } } } } } },
  documents: true,
  medicalConfirmation: { select: { confirmed: true, validUntil: true, at: true } },
  measurements: { orderBy: { measuredAt: 'desc' } },
  events: { orderBy: { at: 'asc' } },
} satisfies Prisma.TintPermitInclude;

@Injectable()
export class TintService {
  private readonly logger = new Logger(TintService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly signing: SigningService,
    private readonly crypto: DataCryptoService,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
    private readonly vehicles: VehiclesService,
    private readonly config: ConfigService,
    private readonly penalties: PenaltiesService,
    private readonly meters: MetersService,
    private readonly audit: AuditService,
  ) {}

  /** Each permit type is submitted by its legal submitter (§5.5.1). */
  private assertSubmitter(type: TintPermitType, actor: AuthUser) {
    if (actor.role === Role.MOL_ADMIN) return;
    const allowed = TINT_SUBMITTER_ROLES[type];
    if (!allowed.includes(actor.role)) {
      throw new ForbiddenException(`${TINT_PERMIT_TYPE_INFO[type].label} permits are submitted by: ${TINT_PERMIT_TYPE_INFO[type].submittedBy}`);
    }
  }

  /** Alerts the Ministry on unusual volumes of medical or special-case applications (§9). */
  private async volumeAlert(type: TintPermitType) {
    const limit = (UNUSUAL_VOLUME_THRESHOLD as Record<string, number>)[type];
    if (!limit) return;
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const n = await this.prisma.tintPermit.count({ where: { type, createdAt: { gte: since } } });
    if (n !== limit + 1) return;
    const reviewers = await this.prisma.user.findMany({ where: { role: { in: [Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER] }, active: true }, select: { email: true, fullName: true } });
    for (const r of reviewers) {
      await this.notifications.notify('staff.tint_volume_alert', { name: r.fullName, email: r.email }, { count: n, permitType: type.toLowerCase().replace('_', '-'), threshold: limit }, { entity: 'TintPermit' });
    }
  }

  // ─────────── helpers ───────────

  private async permitOrThrow(id: string) {
    const p = await this.prisma.tintPermit.findFirst({
      where: { OR: [{ id }, { applicationNumber: id }, { permitNumber: id }] },
      include: { vehicle: true, holder: true, medicalConfirmation: true },
    });
    if (!p) throw new NotFoundException('Tint permit not found');
    return p;
  }

  private assertStatus(current: TintStatus, ...allowed: TintStatus[]) {
    if (!allowed.includes(current)) throw new BadRequestException(`Action not allowed while the permit is ${current}`);
  }

  private async transition(id: string, type: TintPermitType, from: TintStatus, to: TintStatus, actor: AuthUser | undefined, note: string | undefined, data: Prisma.TintPermitUpdateInput = {}) {
    const now = new Date();
    const [updated] = await this.prisma.$transaction([
      this.prisma.tintPermit.update({ where: { id }, omit: PERMIT_OMIT, data: { ...data, status: to, statusChangedAt: now, dueAt: slaDueDate(to, type, now), overdueNotifiedFor: null } }),
      this.prisma.tintPermitEvent.create({ data: { permitId: id, fromStatus: from, toStatus: to, actorId: actor?.id, note } }),
    ]);
    return updated;
  }

  private async resolveHolder(holder: string) {
    const d = await this.prisma.driver.findFirst({ where: { OR: [{ id: holder }, { ndin: holder.toUpperCase() }] } });
    if (!d) throw new NotFoundException('Permit holder not found in the national driver registry; register them first');
    return d;
  }

  /** Drivers named on a permit must hold a valid licence (§5.6). */
  private async resolveAuthorizedDrivers(licenceNumbers: string[]) {
    const nums = licenceNumbers.map((n) => n.trim().toUpperCase());
    const licences = await this.prisma.licence.findMany({ where: { licenceNumber: { in: nums } } });
    const errors: string[] = [];
    for (const n of nums) {
      const l = licences.find((x) => x.licenceNumber === n);
      if (!l) errors.push(`Licence ${n} not found in the national registry`);
      else if (l.status !== LicenceStatus.ACTIVE) errors.push(`Licence ${n} is ${l.status}`);
    }
    if (errors.length) throw new BadRequestException(errors);
    return licences.map((l) => l.driverId);
  }

  private assertVehicleEligible(v: Vehicle) {
    if ((TINT_INELIGIBLE_VEHICLE_USES as readonly string[]).includes(v.use)) {
      throw new BadRequestException(`No tint permit can be issued for ${v.use} vehicles`);
    }
  }

  // ─────────── workflow ───────────

  async apply(dto: ApplyTintDto, actor: AuthUser) {
    this.assertSubmitter(dto.type, actor);
    if (dto.type === TintPermitType.SECURITY && !dto.securityAssessment) throw new BadRequestException('Security permits require the signed police threat assessment');
    if ((dto.type === TintPermitType.DIPLOMATIC || dto.type === TintPermitType.APPOINTEE) && !dto.institutionRequestRef) {
      throw new BadRequestException(dto.type === TintPermitType.DIPLOMATIC ? 'MoFA protocol request reference is required' : 'Appointment notice reference is required');
    }
    const vehicle = await this.vehicles.byPlate(dto.plateNumber);
    this.assertVehicleEligible(vehicle);
    const open = await this.prisma.tintPermit.findFirst({ where: { vehicleId: vehicle.id, status: { in: OPEN_TINT_STATUSES } } });
    if (open) throw new BadRequestException(`Vehicle already has permit ${open.permitNumber ?? open.applicationNumber} (${open.status})`);
    if (['APPOINTEE', 'SECURITY'].includes(dto.type) && !dto.groundEndsAt) {
      throw new BadRequestException('groundEndsAt (end of appointment or security assessment) is required');
    }

    const holder = await this.resolveHolder(dto.holder);
    if (dto.type === TintPermitType.SPECIAL_CASE && holder.identityVerification === 'FAYDA') {
      if (!dto.faydaNumber || this.crypto.hashFayda(dto.faydaNumber) !== holder.faydaRefHash) throw new BadRequestException('Special-case applications require Fayda re-verification of the holder');
    }
    const driverIds = await this.resolveAuthorizedDrivers(dto.authorizedLicenceNumbers);
    const status = dto.type === TintPermitType.MEDICAL ? TintStatus.AWAITING_MEDICAL_BOARD : TintStatus.PENDING_SCREENING;
    const now = new Date();
    const region = dto.region ?? actor.region ?? vehicle.region;
    if (!region) throw new BadRequestException('region is required');

    const created = await this.prisma.tintPermit.create({
      data: {
        applicationNumber: await this.numbering.tintApplicationNumber(),
        type: dto.type,
        status,
        securityAssessmentEnc: dto.securityAssessment ? this.crypto.encrypt(dto.securityAssessment) : undefined,
        institutionRequestRef: dto.institutionRequestRef,
        vehicleId: vehicle.id,
        holderId: holder.id,
        applicantOrgId: actor.organizationId,
        submittedById: actor.id,
        region,
        justification: dto.justification,
        groundEndsAt: dto.groundEndsAt ? new Date(dto.groundEndsAt) : undefined,
        dueAt: slaDueDate(status, dto.type, now),
        drivers: { create: Array.from(new Set(driverIds)).map((driverId) => ({ driverId })) },
        events: { create: { toStatus: status, actorId: actor.id, note: 'Application submitted' } },
      },
      include: PERMIT_INCLUDE,
      omit: PERMIT_OMIT,
    });
    await this.volumeAlert(dto.type);
    return created;
  }

  async addDocument(id: string, dto: UploadDocumentDto) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.AWAITING_MEDICAL_BOARD, TintStatus.PENDING_SCREENING, TintStatus.RETURNED_FOR_CORRECTION);
    return this.prisma.tintDocument.create({ data: { permitId: p.id, ...dto } });
  }

  /** Designated hospital medical board submits directly; no paper certificates (§6). */
  async confirmMedical(id: string, dto: MedicalConfirmationDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.AWAITING_MEDICAL_BOARD);
    if (dto.confirmed && !dto.validUntil) throw new BadRequestException('validUntil of the medical certificate is required');
    await this.prisma.medicalBoardConfirmation.create({
      data: {
        permitId: p.id,
        hospitalId: actor.organizationId,
        confirmedById: actor.id,
        confirmed: dto.confirmed,
        findingsEnc: dto.findings ? this.crypto.encrypt(dto.findings) : undefined,
        validUntil: dto.validUntil ? new Date(dto.validUntil) : undefined,
        signature: this.signing.signData(JSON.stringify({ permit: p.applicationNumber, confirmed: dto.confirmed, by: actor.id, at: Date.now() })),
      },
    });
    return this.transition(p.id, p.type, p.status, dto.confirmed ? TintStatus.PENDING_SCREENING : TintStatus.REJECTED, actor,
      dto.confirmed ? 'Confirmed by medical board' : 'Not confirmed by medical board',
      dto.confirmed && dto.validUntil ? { groundEndsAt: new Date(dto.validUntil) } : {});
  }

  async screen(id: string, dto: ScreeningDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.PENDING_SCREENING);
    if (actor.role === Role.REGIONAL_SCREENER && actor.region !== p.region) throw new ForbiddenException('Application belongs to another region');
    return this.transition(p.id, p.type, p.status, dto.documentsMatchOriginals ? TintStatus.PENDING_REVIEW : TintStatus.REJECTED, actor, dto.note, {
      screenedById: actor.id,
      screeningNote: dto.note,
    });
  }

  /**
   * Return for correction (§11): the screener sends the application back to the submitter with a
   * note; the submitter and the holder are notified by e-mail and SMS.
   */
  async returnForCorrection(id: string, dto: ReturnForCorrectionDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.PENDING_SCREENING);
    if (actor.role === Role.REGIONAL_SCREENER && actor.region !== p.region) throw new ForbiddenException('Application belongs to another region');
    const updated = await this.transition(p.id, p.type, p.status, TintStatus.RETURNED_FOR_CORRECTION, actor, `Returned for correction: ${dto.note}`, {
      correctionNote: dto.note,
      screenedById: actor.id,
    });
    const submitter = p.submittedById ? await this.prisma.user.findUnique({ where: { id: p.submittedById }, select: { email: true, fullName: true } }) : null;
    // SMS to the holder, e-mail to whoever submitted the application (the holder too, if they gave an address).
    const vars = { applicationNumber: p.applicationNumber, note: dto.note, dueDate: updated.dueAt?.toISOString().slice(0, 10) ?? 'the deadline' };
    await this.notifications.notify('tint.returned', { name: p.holder.fullName, phone: p.holder.phone, email: p.holder.email }, vars, { entity: 'TintPermit', entityId: p.id });
    if (submitter?.email && submitter.email !== p.holder.email) await this.notifications.notify('tint.returned', { name: submitter.fullName, email: submitter.email }, vars, { entity: 'TintPermit', entityId: p.id });
    return updated;
  }

  /** The submitter (or their institution) corrects the application and resubmits it for screening with a new due date. */
  async resubmit(id: string, dto: ResubmitDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.RETURNED_FOR_CORRECTION);
    const own = p.submittedById === actor.id || (!!p.applicantOrgId && p.applicantOrgId === actor.organizationId && actor.role !== Role.APPLICANT);
    if (!own && actor.role !== Role.MOL_ADMIN) throw new ForbiddenException('Only the submitter can correct and resubmit the application');
    if (p.type === TintPermitType.SECURITY && dto.securityAssessment === undefined && !p.securityAssessmentEnc) throw new BadRequestException('Security permits require the signed police threat assessment');

    const data: Prisma.TintPermitUpdateInput = { correctionNote: null };
    if (dto.justification) data.justification = dto.justification;
    if (dto.groundEndsAt) data.groundEndsAt = new Date(dto.groundEndsAt);
    if (dto.institutionRequestRef) data.institutionRequestRef = dto.institutionRequestRef;
    if (dto.securityAssessment) data.securityAssessmentEnc = this.crypto.encrypt(dto.securityAssessment);
    if (dto.authorizedLicenceNumbers) {
      const driverIds = Array.from(new Set(await this.resolveAuthorizedDrivers(dto.authorizedLicenceNumbers)));
      await this.prisma.$transaction([
        this.prisma.tintPermitDriver.deleteMany({ where: { permitId: p.id } }),
        this.prisma.tintPermitDriver.createMany({ data: driverIds.map((driverId) => ({ permitId: p.id, driverId })) }),
      ]);
    }
    return this.transition(p.id, p.type, p.status, TintStatus.PENDING_SCREENING, actor, `Resubmitted after correction: ${dto.note}`, data);
  }

  async recommend(id: string, dto: RecommendationDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.PENDING_REVIEW);
    return this.transition(p.id, p.type, p.status, TintStatus.PENDING_DECISION, actor, `${dto.recommendation}: ${dto.note}`, {
      recommendedById: actor.id,
      recommendation: `${dto.recommendation}: ${dto.note}`,
    });
  }

  /**
   * Two-person control (§5.5.1): the decision-maker cannot be the reviewer. Special cases are
   * decided only by the Minister or State Minister, with a written reason. Decisions are signed.
   */
  async decide(id: string, dto: DecisionDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.PENDING_DECISION);
    const requiredRole = TINT_PERMIT_TYPE_INFO[p.type].approverRole;
    if (actor.role !== requiredRole) throw new ForbiddenException(`${p.type} permits are decided by ${requiredRole}`);
    if (p.recommendedById === actor.id || p.screenedById === actor.id) throw new ForbiddenException('No officer can approve alone: the decision-maker must differ from the reviewer');
    if (p.type === TintPermitType.SPECIAL_CASE && !dto.reason?.trim()) throw new BadRequestException('A written reason is required for special-case decisions');

    const decidedAt = new Date();
    const signature = this.signing.signData(JSON.stringify({ permit: p.applicationNumber, decision: dto.decision, by: actor.id, reason: dto.reason ?? null, at: decidedAt.toISOString() }));
    const approve = dto.decision === 'APPROVE';
    const fee = Number(this.config.get('TINT_PERMIT_FEE') ?? 0);
    const updated = await this.transition(p.id, p.type, p.status, approve ? TintStatus.AWAITING_PAYMENT : TintStatus.REJECTED, actor, dto.reason ?? dto.decision, {
      decidedById: actor.id,
      decisionReason: dto.reason,
      decisionSignature: signature,
      decidedAt,
      feeAmount: approve ? fee : undefined,
    });
    await this.notifications.notify(approve ? 'tint.approved' : 'tint.not_approved', { name: p.holder.fullName, phone: p.holder.phone, email: p.holder.email }, { applicationNumber: p.applicationNumber }, { entity: 'TintPermit', entityId: p.id });
    return updated;
  }

  async paymentOrder(id: string) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.AWAITING_PAYMENT);
    const order = await this.payments.createOrder(Number(p.feeAmount ?? 0), `Tint permit ${p.applicationNumber}`);
    await this.prisma.tintPermit.update({ where: { id: p.id }, data: { paymentRef: order.reference } });
    return order;
  }

  async confirmPayment(id: string, dto: PaymentConfirmDto, actor: AuthUser) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, TintStatus.AWAITING_PAYMENT);
    if (!p.paymentRef || p.paymentRef !== dto.reference) throw new BadRequestException('Unknown payment reference');
    const result = await this.payments.confirm(dto.reference);
    if (!result.paid) throw new BadRequestException('Payment not completed');
    return this.transition(p.id, p.type, p.status, TintStatus.AWAITING_MEASUREMENT, actor, `Paid ${dto.reference}`, { paidAt: result.paidAt });
  }

  /** Measurement by a registered installer or inspection station with a calibrated meter. Issues the certificate when all glass passes. */
  async measure(dto: MeasurementDto, actor: AuthUser) {
    const vehicle = await this.vehicles.byPlate(dto.plateNumber);
    this.assertStatedCalibration(dto.meterCalibratedAt);
    const meter = await this.meters.assertUsable(dto.meterSerial, actor, new Date());
    if (actor.role === Role.TINT_INSTALLER || actor.role === Role.INSPECTION_STATION) {
      const org = actor.organizationId ? await this.prisma.organization.findUnique({ where: { id: actor.organizationId } }) : null;
      if (!org?.registrationNumber || !org.active) throw new ForbiddenException('Only registered installers and inspection stations may record VLT measurements');
    }

    const permit = await this.prisma.tintPermit.findFirst({ where: { vehicleId: vehicle.id, status: { in: [TintStatus.AWAITING_MEASUREMENT, TintStatus.ACTIVE] } } });
    const results = await this.recordReadings(vehicle.id, permit?.id, !!permit || vehicle.tintExempt, dto, meter, actor, new Date());
    const allPass = results.every((r) => r.pass);

    let issued = null;
    if (permit?.status === TintStatus.AWAITING_MEASUREMENT && allPass) issued = await this.issueCertificate(permit.id, actor);
    return { plateNumber: vehicle.plateNumber, allPass, results, issuedPermit: issued };
  }

  /** Older clients still send the calibration date: a stated calibration older than 12 months is refused. */
  private assertStatedCalibration(calibratedAt?: string) {
    if (!calibratedAt) return;
    const limit = new Date();
    limit.setMonth(limit.getMonth() - METER_CALIBRATION_MONTHS);
    if (new Date(calibratedAt) < limit) throw new BadRequestException(`VLT meter calibration is older than ${METER_CALIBRATION_MONTHS} months`);
  }

  private async recordReadings(
    vehicleId: string,
    permitId: string | undefined,
    hasPermit: boolean,
    dto: MeasurementDto,
    meter: { serialNumber: string; calibratedAt: Date; certificateRef: string },
    actor: AuthUser,
    measuredAt: Date,
  ) {
    const out = [];
    for (const r of dto.readings) {
      const ev = evaluateVlt(r.position, r.measured, hasPermit);
      const m = await this.prisma.vltMeasurement.create({
        data: {
          vehicleId,
          permitId,
          position: r.position,
          measured: r.measured,
          required: ev.required,
          pass: ev.pass,
          meterSerial: meter.serialNumber,
          meterCalibratedAt: meter.calibratedAt,
          calibrationCertRef: meter.certificateRef,
          place: dto.place,
          measuredById: actor.id,
          measuredAt,
        },
      });
      out.push({ ...ev, measurementId: m.id });
    }
    return out;
  }

  private async issueCertificate(permitId: string, actor: AuthUser | undefined) {
    const p = await this.prisma.tintPermit.findUniqueOrThrow({ where: { id: permitId }, include: { vehicle: true, medicalConfirmation: true, holder: true } });
    const now = new Date();
    const oneYear = new Date(now);
    oneYear.setMonth(oneYear.getMonth() + PERMIT_VALIDITY_MONTHS);
    // Validity: one year, aligned with ቦሎ renewal, and never beyond the ground for the permit.
    const candidates = [oneYear, p.vehicle.boloValidUntil, p.groundEndsAt, p.medicalConfirmation?.validUntil].filter((d): d is Date => !!d && d > now);
    const expiresAt = new Date(Math.min(...candidates.map((d) => d.getTime())));
    const permitNumber = await this.numbering.tintPermitNumber();
    const updated = await this.transition(p.id, p.type, p.status, TintStatus.ACTIVE, actor, `Certificate ${permitNumber} issued`, { permitNumber, issuedAt: now, expiresAt });
    await this.notifications.notify('tint.issued', { name: p.holder.fullName, phone: p.holder.phone, email: p.holder.email }, { permitNumber, expiresAt: expiresAt.toISOString().slice(0, 10) }, { entity: 'TintPermit', entityId: p.id });
    return updated;
  }

  /** Roadside check by traffic police: measures, compares with the active permit and records any violation. */
  async violation(dto: ViolationDto, actor: AuthUser) {
    // Offline capture synced again: return what was stored the first time.
    if (dto.clientRef) {
      const dup = await this.duplicateViolation(dto.clientRef, actor);
      if (dup) return dup;
    }
    const now = offlineCaptureTime(dto.recordedAt);
    const vehicle = await this.vehicles.byPlate(dto.plateNumber);
    this.assertStatedCalibration(dto.meterCalibratedAt);
    const meter = await this.meters.assertUsable(dto.meterSerial, actor, now);
    const permit = await this.prisma.tintPermit.findFirst({ where: { vehicleId: vehicle.id, status: TintStatus.ACTIVE } });
    const results = await this.recordReadings(vehicle.id, permit?.id, !!permit || vehicle.tintExempt, dto, meter, actor, now);
    const failed = results.filter((r) => !r.pass);
    if (!failed.length) return { plateNumber: vehicle.plateNumber, violation: null, results, duplicate: false };

    const prior = await this.prisma.tintViolation.findMany({ where: { vehicleId: vehicle.id }, select: { at: true } });
    const step = sanctionStep(prior.map((p) => p.at), now);
    const driver = dto.driverLicenceNumber ? await this.prisma.licence.findUnique({ where: { licenceNumber: dto.driverLicenceNumber.trim().toUpperCase() } }) : null;
    if (dto.driverLicenceNumber && !driver) throw new BadRequestException(`Licence ${dto.driverLicenceNumber} not found`);
    let violation;
    try {
      violation = await this.prisma.tintViolation.create({
        data: { vehicleId: vehicle.id, permitId: permit?.id, officerId: actor.id, driverId: driver?.driverId, measurementId: failed[0].measurementId, sanctionStep: step, place: dto.place, notes: dto.notes, clientRef: dto.clientRef, at: now },
      });
    } catch (e) {
      if (dto.clientRef && isUniqueViolation(e)) return (await this.duplicateViolation(dto.clientRef, actor))!;
      throw e;
    }
    // One penalty record (§5.6): the tint violation is also recorded against the driver.
    const penalty = driver
      ? await this.penalties.record({ driver: driver.licenceNumber, offenceCode: 'TINT_VIOLATION', plateNumber: vehicle.plateNumber, place: dto.place, source: 'TINT', tintViolationId: violation.id, at: now }, actor)
      : null;
    return { plateNumber: vehicle.plateNumber, violation, sanctionStep: step, results, penalty, duplicate: false };
  }

  private async duplicateViolation(clientRef: string, actor: AuthUser) {
    const v = await this.prisma.tintViolation.findUnique({ where: { clientRef }, include: { vehicle: { select: { plateNumber: true } } } });
    if (!v) return null;
    if (v.officerId !== actor.id) throw new BadRequestException('This record reference belongs to another officer');
    const { vehicle, ...violation } = v;
    const measurements = await this.prisma.vltMeasurement.findMany({ where: { vehicleId: v.vehicleId, measuredById: v.officerId, measuredAt: v.at } });
    const penaltyRecord = await this.prisma.penaltyRecord.findFirst({ where: { tintViolationId: v.id } });
    return {
      plateNumber: vehicle.plateNumber,
      violation,
      sanctionStep: v.sanctionStep,
      results: measurements.map((m) => ({ position: m.position, measured: m.measured, required: m.required, pass: m.pass, measurementId: m.id })),
      penalty: penaltyRecord ? { record: penaltyRecord } : null,
      duplicate: true,
    };
  }

  async terminate(id: string, reason: string, actor: AuthUser | undefined) {
    const p = await this.permitOrThrow(id);
    this.assertStatus(p.status, ...OPEN_TINT_STATUSES);
    const updated = await this.transition(p.id, p.type, p.status, TintStatus.TERMINATED, actor, reason, { terminatedReason: reason });
    await this.notifications.notify('tint.ended', { name: p.holder.fullName, phone: p.holder.phone, email: p.holder.email }, { permitNumber: p.permitNumber ?? p.applicationNumber, reason }, { entity: 'TintPermit', entityId: p.id });
    return updated;
  }

  /** Renewal creates a new application for the same vehicle, holder and drivers. */
  async renew(id: string, actor: AuthUser) {
    const p = await this.prisma.tintPermit.findFirst({ where: { OR: [{ id }, { permitNumber: id }] }, include: { drivers: { include: { driver: { include: { licence: true } } } } } });
    if (!p) throw new NotFoundException();
    this.assertStatus(p.status, TintStatus.ACTIVE, TintStatus.EXPIRED);
    if (p.status === TintStatus.ACTIVE) await this.terminate(p.id, 'Superseded by renewal application', actor);
    const vehicle = await this.prisma.vehicle.findUniqueOrThrow({ where: { id: p.vehicleId } });
    return this.apply(
      {
        type: p.type,
        plateNumber: vehicle.plateNumber,
        holder: p.holderId,
        authorizedLicenceNumbers: p.drivers.map((d) => d.driver.licence?.licenceNumber).filter((n): n is string => !!n),
        justification: `Renewal of ${p.permitNumber}: ${p.justification}`,
        groundEndsAt: p.groundEndsAt?.toISOString(),
        region: p.region,
      },
      actor,
    );
  }

  /** Existing paper permits are re-issued in the system within the transitional period (§5.5.3). */
  async migratePaper(dto: MigratePaperPermitDto, actor: AuthUser) {
    const vehicle = await this.vehicles.byPlate(dto.plateNumber);
    this.assertVehicleEligible(vehicle);
    const holder = await this.resolveHolder(dto.holder);
    const driverIds = await this.resolveAuthorizedDrivers(dto.authorizedLicenceNumbers);
    const now = new Date();
    return this.prisma.tintPermit.create({
      data: {
        applicationNumber: await this.numbering.tintApplicationNumber(),
        permitNumber: await this.numbering.tintPermitNumber(),
        type: dto.type,
        status: TintStatus.ACTIVE,
        vehicleId: vehicle.id,
        holderId: holder.id,
        submittedById: actor.id,
        region: dto.region ?? vehicle.region ?? actor.region ?? 'Addis Ababa',
        justification: dto.justification,
        migratedFromPaper: true,
        paperPermitRef: dto.paperPermitRef,
        issuedAt: now,
        expiresAt: new Date(dto.expiresAt),
        drivers: { create: driverIds.map((driverId) => ({ driverId })) },
        events: { create: { toStatus: TintStatus.ACTIVE, actorId: actor.id, note: `Migrated from paper permit ${dto.paperPermitRef}` } },
      },
      include: PERMIT_INCLUDE,
      omit: PERMIT_OMIT,
    });
  }

  // ─────────── read ───────────

  list(actor: AuthUser, filter: { status?: TintStatus; type?: TintPermitType; region?: string; overdue?: boolean }) {
    const where: Prisma.TintPermitWhereInput = { status: filter.status, type: filter.type, region: filter.region };
    if (actor.role === Role.REGIONAL_SCREENER) where.region = actor.region ?? '__none__';
    if (([Role.APPLICANT, Role.MOFA_PROTOCOL, Role.POLICE_COMMISSION, Role.APPOINTING_INSTITUTION] as Role[]).includes(actor.role)) where.submittedById = actor.id;
    if (actor.role === Role.MEDICAL_BOARD) where.status = TintStatus.AWAITING_MEDICAL_BOARD;
    if (actor.role === Role.MINISTER) where.type = TintPermitType.SPECIAL_CASE;
    if (actor.role === Role.TINT_INSTALLER || actor.role === Role.INSPECTION_STATION) where.status = TintStatus.AWAITING_MEASUREMENT;
    if (actor.role === Role.TRAFFIC_POLICE) where.status = TintStatus.ACTIVE;
    if (filter.overdue) where.dueAt = { lt: new Date() };
    return this.prisma.tintPermit.findMany({
      where,
      omit: PERMIT_OMIT,
      include: { vehicle: { select: { plateNumber: true, use: true } }, holder: { select: { fullName: true, ndin: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async get(id: string) {
    const p = await this.prisma.tintPermit.findFirst({
      where: { OR: [{ id }, { applicationNumber: id }, { permitNumber: id }] },
      include: { ...PERMIT_INCLUDE, medicalConfirmation: { select: { confirmed: true, validUntil: true, at: true, findingsEnc: true } } },
    });
    if (!p) throw new NotFoundException('Tint permit not found');
    const { securityAssessmentEnc, medicalConfirmation, ...rest } = p;
    // Only the existence of sensitive data is shown; the content needs a stated, logged reason (viewSensitive).
    return {
      ...rest,
      medicalConfirmation: medicalConfirmation ? { confirmed: medicalConfirmation.confirmed, validUntil: medicalConfirmation.validUntil, at: medicalConfirmation.at } : null,
      hasSecurityAssessment: !!securityAssessmentEnc,
      hasMedicalFindings: !!medicalConfirmation?.findingsEnc,
    };
  }

  /**
   * Sensitive data access (§12): medical findings and security threat assessments are shown only to
   * the medical board, the police commission and Ministry decision-makers, only with a stated reason,
   * and every view is written to the audit log.
   */
  async viewSensitive(id: string, dto: SensitiveViewDto, actor: AuthUser, ip?: string) {
    const p = await this.prisma.tintPermit.findFirst({
      where: { OR: [{ id }, { applicationNumber: id }, { permitNumber: id }] },
      include: { medicalConfirmation: true },
    });
    if (!p) throw new NotFoundException('Tint permit not found');
    const ministry = userHas(actor, Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER);
    let plain: string | null;
    if (dto.field === 'medicalFindings') {
      if (!ministry && !userHas(actor, Role.MEDICAL_BOARD)) throw new ForbiddenException('Medical findings are shown only to the medical board and Ministry decision-makers');
      if (!ministry && p.medicalConfirmation?.hospitalId && p.medicalConfirmation.hospitalId !== actor.organizationId) throw new ForbiddenException('Findings recorded by another medical board');
      plain = p.medicalConfirmation?.findingsEnc ? this.crypto.decrypt(p.medicalConfirmation.findingsEnc) : null;
    } else {
      if (!ministry && !userHas(actor, Role.POLICE_COMMISSION)) throw new ForbiddenException('Security assessments are shown only to the police commission and Ministry decision-makers');
      if (!ministry && p.submittedById !== actor.id && (!p.applicantOrgId || p.applicantOrgId !== actor.organizationId)) throw new ForbiddenException('Assessment submitted by another police commission');
      plain = p.securityAssessmentEnc ? this.crypto.decrypt(p.securityAssessmentEnc) : null;
    }
    if (plain === null) throw new NotFoundException('No such information on this application');
    await this.audit.log({
      actor,
      action: 'VIEW_SENSITIVE',
      entity: dto.field === 'medicalFindings' ? 'MedicalBoardConfirmation' : 'TintPermit',
      entityId: p.id,
      details: { field: dto.field, reason: dto.reason, applicationNumber: p.applicationNumber },
      ip,
    });
    return { field: dto.field, value: plain, applicationNumber: p.applicationNumber, viewedAt: new Date(), logged: true };
  }

  async certificate(id: string) {
    const p = await this.get(id);
    if (p.status !== TintStatus.ACTIVE || !p.permitNumber || !p.expiresAt) throw new BadRequestException('Certificate is available only for active permits');
    const token = this.signing.issueToken('TP', p.permitNumber, p.expiresAt);
    return {
      permitNumber: p.permitNumber,
      type: p.type,
      typeLabel: TINT_PERMIT_TYPE_INFO[p.type],
      plateNumber: p.vehicle.plateNumber,
      holder: { fullName: p.holder.fullName, fullNameAm: p.holder.fullNameAm, faydaLast4: p.holder.faydaLast4 },
      authorizedDrivers: p.drivers.map((d) => ({ fullName: d.driver.fullName, licenceNumber: d.driver.licence?.licenceNumber })),
      permittedVlt: Object.fromEntries(Object.entries(VLT_LIMITS).map(([k, v]) => [k, v.withPermit])),
      issuedAt: p.issuedAt,
      expiresAt: p.expiresAt,
      token,
      verificationUrl: this.signing.verificationUrl(token),
      qr: await this.signing.qrDataUrl(token),
    };
  }

  // ─────────── automatic expiry and reminders (§5.5.3) ───────────

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async dailyMaintenance() {
    const now = new Date();
    const expiring = await this.prisma.tintPermit.findMany({ where: { status: TintStatus.ACTIVE, expiresAt: { lt: now } } });
    for (const p of expiring) await this.transition(p.id, p.type, p.status, TintStatus.EXPIRED, undefined, 'Expired automatically');

    const ended = await this.prisma.tintPermit.findMany({ where: { status: TintStatus.ACTIVE, groundEndsAt: { lt: now } } });
    for (const p of ended) await this.terminate(p.id, 'Ground for the permit has ended (appointment, medical certificate or security assessment)', undefined);

    const unpaid = await this.prisma.tintPermit.findMany({ where: { status: { in: [TintStatus.AWAITING_PAYMENT, TintStatus.AWAITING_MEASUREMENT] }, dueAt: { lt: now } } });
    for (const p of unpaid) await this.transition(p.id, p.type, p.status, TintStatus.TERMINATED, undefined, 'Payment or installation deadline passed', { terminatedReason: 'Deadline passed' });

    const uncorrected = await this.prisma.tintPermit.findMany({ where: { status: TintStatus.RETURNED_FOR_CORRECTION, dueAt: { lt: now } } });
    for (const p of uncorrected) await this.transition(p.id, p.type, p.status, TintStatus.TERMINATED, undefined, 'Not corrected and resubmitted in time', { terminatedReason: 'Correction deadline passed' });

    const reminderDay = new Date(now);
    reminderDay.setDate(reminderDay.getDate() + EXPIRY_REMINDER_DAYS);
    const dayAfter = new Date(reminderDay);
    dayAfter.setDate(dayAfter.getDate() + 1);
    const soon = await this.prisma.tintPermit.findMany({ where: { status: TintStatus.ACTIVE, expiresAt: { gte: reminderDay, lt: dayAfter } }, include: { holder: true } });
    for (const p of soon) await this.notifications.notify('tint.expiry_reminder', { name: p.holder.fullName, phone: p.holder.phone, email: p.holder.email }, { permitNumber: p.permitNumber, days: EXPIRY_REMINDER_DAYS, expiresAt: p.expiresAt?.toISOString().slice(0, 10) }, { entity: 'TintPermit', entityId: p.id });

    const overdue = await this.overdueAlerts();

    this.logger.log(`Daily maintenance: ${expiring.length} expired, ${ended.length} ended, ${unpaid.length + uncorrected.length} lapsed, ${soon.length} reminders, ${overdue.alerted} overdue alerts`);
    return { expired: expiring.length, ended: ended.length, lapsed: unpaid.length + uncorrected.length, reminders: soon.length, overdueAlerts: overdue.alerted, overdue: overdue.permits };
  }

  // ─────────── overdue step alerts (§11) ───────────

  /**
   * Notifies the users responsible for an overdue step and their supervisor, once per step
   * (TintPermit.overdueNotifiedFor). Runs hourly and as part of the daily job.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async overdueAlerts() {
    const now = new Date();
    const permits: { applicationNumber: string; status: TintStatus; recipients: number }[] = [];
    for (const [status, step] of Object.entries(TINT_OVERDUE_STEPS) as [TintStatus, NonNullable<(typeof TINT_OVERDUE_STEPS)[TintStatus]>][]) {
      const due = await this.prisma.tintPermit.findMany({
        where: { status, dueAt: { lt: now }, OR: [{ overdueNotifiedFor: null }, { overdueNotifiedFor: { not: status } }] },
        select: { id: true, applicationNumber: true, type: true, region: true, dueAt: true },
        take: 500,
      });
      for (const p of due) {
        // Claim the alert first so parallel runs (hourly + daily) never send it twice.
        const claimed = await this.prisma.tintPermit.updateMany({
          where: { id: p.id, status, OR: [{ overdueNotifiedFor: null }, { overdueNotifiedFor: { not: status } }] },
          data: { overdueNotifiedFor: status },
        });
        if (!claimed.count) continue;
        // Special cases are decided by the Minister; there is no one above, so the Ministry administrator is informed.
        const special = status === TintStatus.PENDING_DECISION && p.type === TintPermitType.SPECIAL_CASE;
        const responsible = (special ? Role.MINISTER : step.responsible) as Role;
        const supervisor = (special ? Role.MOL_ADMIN : step.supervisor) as Role | null;
        const region = step.scopedToRegion ? p.region : undefined;
        const roleFilter = (r: Role): Prisma.UserWhereInput => ({ active: true, region, OR: [{ role: r }, { extraRoles: { has: r } }] });
        const [staff, supervisors] = await Promise.all([
          this.prisma.user.findMany({ where: roleFilter(responsible), select: { email: true, fullName: true } }),
          supervisor ? this.prisma.user.findMany({ where: roleFilter(supervisor), select: { email: true, fullName: true } }) : Promise.resolve([]),
        ]);
        const vars = { applicationNumber: p.applicationNumber, stage: status.replaceAll('_', ' ').toLowerCase(), dueDate: p.dueAt!.toISOString().slice(0, 10), responsible: responsible.replaceAll('_', ' ').toLowerCase() };
        const emails = new Set<string>();
        for (const u of staff) if (!emails.has(u.email)) { emails.add(u.email); await this.notifications.notify('staff.tint_overdue', { name: u.fullName, email: u.email }, vars, { entity: 'TintPermit', entityId: p.id }); }
        for (const u of supervisors) if (!emails.has(u.email)) { emails.add(u.email); await this.notifications.notify('staff.tint_overdue_supervisor', { name: u.fullName, email: u.email }, vars, { entity: 'TintPermit', entityId: p.id }); }
        await this.prisma.tintPermitEvent.create({ data: { permitId: p.id, fromStatus: status, toStatus: status, note: `Overdue alert sent to ${emails.size} user(s)` } });
        permits.push({ applicationNumber: p.applicationNumber, status, recipients: emails.size });
      }
    }
    if (permits.length) this.logger.log(`Overdue alerts sent for ${permits.length} application(s)`);
    return { alerted: permits.length, permits };
  }

  // ─────────── medical board members (W10.2) ───────────

  /** Designated hospital medical boards and their members (M1 manages them). */
  async boards() {
    const orgs = await this.prisma.organization.findMany({
      where: { type: OrganizationType.HOSPITAL_MEDICAL_BOARD },
      include: { users: { where: { role: Role.MEDICAL_BOARD }, select: { id: true, email: true, fullName: true, region: true, active: true, lastLoginAt: true, createdAt: true } } },
      orderBy: { name: 'asc' },
    });
    return orgs.map(({ users, ...o }) => ({ ...o, members: users }));
  }

  /** Registers a medical board member: a MEDICAL_BOARD user of a designated hospital board, nothing else. */
  async addBoardMember(dto: BoardMemberDto, actor: AuthUser) {
    const org = await this.prisma.organization.findUnique({ where: { id: dto.organizationId } });
    if (!org || org.type !== OrganizationType.HOSPITAL_MEDICAL_BOARD) throw new BadRequestException('Board members belong to a designated hospital medical board');
    if (!org.active) throw new BadRequestException(`${org.name} is not active`);
    const email = dto.email.trim().toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new BadRequestException('A user with this e-mail already exists');
    const user = await this.prisma.user.create({
      data: { email, fullName: dto.fullName.trim(), role: Role.MEDICAL_BOARD, region: dto.region ?? org.region, organizationId: org.id, passwordHash: await bcrypt.hash(dto.password, 12), passwordChangedAt: new Date() },
      select: { id: true, email: true, fullName: true, role: true, region: true, organizationId: true, active: true, createdAt: true },
    });
    void this.audit.log({ actor, action: 'MEDICAL_BOARD_MEMBER_ADDED', entity: 'User', entityId: user.id, details: { board: org.name, email } });
    return user;
  }

  async setBoardMemberActive(userId: string, active: boolean, actor: AuthUser) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, include: { organization: true } });
    if (!u || u.role !== Role.MEDICAL_BOARD || u.organization?.type !== OrganizationType.HOSPITAL_MEDICAL_BOARD) throw new NotFoundException('Medical board member not found');
    const updated = await this.prisma.user.update({ where: { id: u.id }, data: { active }, select: { id: true, email: true, fullName: true, active: true } });
    void this.audit.log({ actor, action: active ? 'MEDICAL_BOARD_MEMBER_ENABLED' : 'MEDICAL_BOARD_MEMBER_DISABLED', entity: 'User', entityId: u.id });
    return updated;
  }

  /** Called when a vehicle record changes owner or plate in the vehicle registration system. */
  async onVehicleTransfer(plate: string, actor: AuthUser) {
    const v = await this.vehicles.byPlate(normalizePlate(plate));
    const open = await this.prisma.tintPermit.findMany({ where: { vehicleId: v.id, status: { in: OPEN_TINT_STATUSES } } });
    for (const p of open) await this.terminate(p.id, 'Vehicle ownership transfer', actor);
    return { plateNumber: v.plateNumber, ended: open.length };
  }
}
