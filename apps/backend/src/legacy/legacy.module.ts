import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, GoneException, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GrantStatus, LegacyLegalBasis, LegacyVerificationStatus, LicenceEventType, Role } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { addWorkingDays, computeExpiry, LEGACY_CONVERSION_PERIOD_YEARS, LICENCE_CATEGORIES, LicenceCategory, NOVICE_PERIOD_YEARS } from '@dms/shared';
import { NotificationsService } from '../common/notifications.service';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, Roles, userHas } from '../common/auth';
import { assertRegion, LICENCE_READERS, scopedRegion } from '../licences/licence-access';
import { NumberingService } from '../common/numbering.service';
import { PrismaService } from '../prisma/prisma.service';

export class CreateLegacyDto {
  @IsString() legacyNumber!: string;
  @IsEnum(LegacyLegalBasis) legalBasis!: LegacyLegalBasis;
  @IsString() legacyCategory!: string;
  @IsString() holderName!: string;
  @IsOptional() @IsString() driverId?: string;
  @IsOptional() @IsDateString() issuedAt?: string;
  @IsOptional() @IsDateString() expiresAt?: string;
  @IsOptional() @IsBoolean() isProfessional?: boolean;
  @IsOptional() @IsBoolean() isTanker?: boolean;
  @IsOptional() @IsString() restrictions?: string;
}

class VerifyLegacyDto {
  @IsIn([LegacyVerificationStatus.VERIFIED, LegacyVerificationStatus.SUSPICIOUS, LegacyVerificationStatus.FORGED])
  status!: LegacyVerificationStatus;
  @IsOptional() @IsString() note?: string;
}

class AppointmentDto {
  /** Appointment slot at a licensing office (GET /legacy-licences/slots). */
  @IsOptional() @IsString() slotId?: string;
  /** Staff only, backward compatibility: a free date without a slot. */
  @IsOptional() @IsDateString() appointmentAt?: string;
}

class CreateSlotDto {
  @IsString() organizationId!: string;
  @IsDateString() startsAt!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(500) capacity!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3) scheduleYear?: number;
}

class SlotQueryDto {
  @IsOptional() @IsString() organizationId?: string;
  @IsOptional() @IsDateString() from?: string;
  /** Limit to slots that serve this legacy record's schedule year. */
  @IsOptional() @IsString() legacyId?: string;
}

class GraceDto {
  @IsString() reason!: string;
}

class ScheduleDto {
  @IsInt() @Min(1) @Max(3) scheduleYear!: number;
}

const INVESTIGATION_WORKING_DAYS = 15;
const ANNEX3_TABLE: Record<LegacyLegalBasis, string> = {
  REG_362_1961: 'Table ሀ (Regulation 362/1961)',
  PROC_600_2000: 'Table ለ (Proclamation 600/2000)',
  PROC_1074_2010: 'Table ሐ (Proclamation 1074/2010)',
};

/** Months after approval of the directive by which legacy licences must be entered (§5.4.3). */
const ENTRY_DEADLINE_MONTHS = 3;

@Injectable()
export class LegacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  /** Date the directive was approved (DIRECTIVE_EFFECTIVE_DATE); all conversion deadlines run from it. */
  private effectiveDate() {
    return new Date(this.config.get<string>('DIRECTIVE_EFFECTIVE_DATE') ?? '2026-12-01');
  }

  private plus(d: Date, months: number) {
    const x = new Date(d);
    x.setMonth(x.getMonth() + months);
    return x;
  }

  deadlines() {
    const start = this.effectiveDate();
    return {
      directiveEffective: start,
      entryDeadline: this.plus(start, ENTRY_DEADLINE_MONTHS),
      yearEnds: [1, 2, 3].map((y) => ({ year: y, endsAt: this.plus(start, 12 * y) })),
      conversionPeriodEnds: this.plus(start, 12 * LEGACY_CONVERSION_PERIOD_YEARS),
      graceEnds: this.plus(start, 12 * (LEGACY_CONVERSION_PERIOD_YEARS + 1)),
    };
  }

  /** One-year grace period after the conversion period for drivers with valid reasons (§5.4.3). */
  async grantGrace(id: string, dto: GraceDto, actor: AuthUser) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    assertRegion(actor, rec.region, 'legacy licence');
    if (rec.status === LegacyVerificationStatus.CONVERTED || rec.status === LegacyVerificationStatus.FORGED) throw new BadRequestException(`Not possible for a ${rec.status} licence`);
    return this.prisma.legacyLicence.update({ where: { id }, data: { graceUntil: this.deadlines().graceEnds, graceReason: dto.reason } });
  }

  /** Conversion progress by schedule year and status, with legal deadlines (§6 Reporting). */
  async progress(region?: string) {
    const d = this.deadlines();
    const now = new Date();
    const [byYear, total, overdueInvestigations, inGrace, enteredLate] = await Promise.all([
      this.prisma.legacyLicence.groupBy({ by: ['scheduleYear', 'status'], where: { region }, _count: { _all: true } }),
      this.prisma.legacyLicence.count({ where: { region } }),
      this.prisma.legacyLicence.count({ where: { region, status: LegacyVerificationStatus.SUSPICIOUS, investigationDueAt: { lt: now } } }),
      this.prisma.legacyLicence.count({ where: { region, graceUntil: { not: null } } }),
      this.prisma.legacyLicence.count({ where: { region, createdAt: { gt: d.entryDeadline } } }),
    ]);
    const years = [1, 2, 3].map((y) => {
      const rows = byYear.filter((r) => r.scheduleYear === y);
      const count = (st: string) => rows.find((r) => r.status === st)?._count._all ?? 0;
      const all = rows.reduce((a, r) => a + r._count._all, 0);
      const converted = count('CONVERTED');
      const endsAt = d.yearEnds[y - 1].endsAt;
      return { year: y, endsAt, total: all, converted, pending: count('PENDING'), verified: count('VERIFIED'), suspicious: count('SUSPICIOUS'), forged: count('FORGED'), percentConverted: all ? Math.round((converted / all) * 100) : 0, behindSchedule: endsAt < now && converted < all };
    });
    return { deadlines: d, total, years, overdueInvestigations, inGrace, enteredAfterEntryDeadline: enteredLate };
  }

  create(dto: CreateLegacyDto, actor: AuthUser) {
    const expired = dto.expiresAt ? new Date(dto.expiresAt) < new Date() : false;
    return this.prisma.legacyLicence.create({
      data: {
        ...dto,
        issuedAt: dto.issuedAt ? new Date(dto.issuedAt) : undefined,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        issuingAuthorityId: actor.organizationId,
        region: actor.region,
        // Professional and expired licences are converted in year one (§5.4.3).
        scheduleYear: dto.isProfessional || expired ? 1 : 2,
      },
    });
  }

  /**
   * Verification against the registers (W7): the legacy officer (L4) verifies a pending record or
   * flags it as suspicious; closing an investigation (verified or forged) and declaring a licence
   * forged are decisions of the licensing approver (L2).
   */
  async verify(id: string, dto: VerifyLegacyDto, actor: AuthUser) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    assertRegion(actor, rec.region, 'legacy licence');
    if (rec.status === LegacyVerificationStatus.CONVERTED) throw new BadRequestException('Already converted');
    if (rec.status === LegacyVerificationStatus.FORGED) throw new BadRequestException('A forged licence record is closed');
    const approver = userHas(actor, Role.LICENSING_APPROVER);
    if (rec.status === LegacyVerificationStatus.SUSPICIOUS && !approver) {
      throw new ForbiddenException('Only the licensing approver (L2) closes an investigation of a suspicious legacy licence');
    }
    if (dto.status === LegacyVerificationStatus.FORGED && !approver) {
      throw new ForbiddenException('Only the licensing approver (L2) declares a legacy licence forged; flag it as suspicious first');
    }
    if (rec.status === dto.status) throw new BadRequestException(`Already ${rec.status}`);
    const flagged = dto.status !== LegacyVerificationStatus.VERIFIED;
    if (dto.status === LegacyVerificationStatus.FORGED) {
      // Forged licences are seized and reported to the regional bureau and the Ministry (§5.4.3).
      const recipients = await this.prisma.user.findMany({
        where: { active: true, OR: [{ role: 'MOL_REVIEWER' }, { role: 'REGIONAL_SCREENER', region: rec.region ?? undefined }] },
        select: { email: true, fullName: true },
      });
      for (const r of recipients) {
        await this.notifications.notify(
          'staff.legacy_forged',
          { name: r.fullName, email: r.email },
          { legacyNumber: rec.legacyNumber, legalBasis: rec.legalBasis, holderName: rec.holderName, region: rec.region ?? 'region unknown', note: dto.note ?? '' },
          { entity: 'LegacyLicence', entityId: rec.id },
        );
      }
    }
    return this.prisma.legacyLicence.update({
      where: { id },
      data: {
        status: dto.status,
        flaggedAt: flagged ? new Date() : null,
        investigationDueAt: dto.status === LegacyVerificationStatus.SUSPICIOUS ? addWorkingDays(new Date(), INVESTIGATION_WORKING_DAYS) : null,
      },
    });
  }

  setSchedule(id: string, dto: ScheduleDto) {
    return this.prisma.legacyLicence.update({ where: { id }, data: { scheduleYear: dto.scheduleYear } });
  }

  // ─────────── Conversion appointments (W7) ───────────

  /** Future slots with free places; for a given legacy record only slots serving its schedule year. */
  async slots(q: SlotQueryDto, actor: AuthUser) {
    let year: number | undefined;
    if (q.legacyId) {
      const rec = await this.ownRecord(q.legacyId, actor);
      year = rec.scheduleYear;
    }
    const from = q.from ? new Date(q.from) : new Date();
    const now = new Date();
    const rows = await this.prisma.appointmentSlot.findMany({
      where: {
        purpose: 'LEGACY_CONVERSION',
        organizationId: q.organizationId || undefined,
        startsAt: { gte: from > now ? from : now },
        ...(year !== undefined ? { OR: [{ scheduleYear: null }, { scheduleYear: { lte: year } }] } : {}),
      },
      orderBy: { startsAt: 'asc' },
      take: 200,
    });
    const free = rows.filter((r) => r.booked < r.capacity);
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: [...new Set(free.map((r) => r.organizationId))] } }, select: { id: true, name: true, region: true } });
    return free.map((r) => ({ ...r, available: r.capacity - r.booked, organization: orgs.find((o) => o.id === r.organizationId) ?? null }));
  }

  async createSlot(dto: CreateSlotDto) {
    const org = await this.prisma.organization.findUnique({ where: { id: dto.organizationId } });
    if (!org) throw new NotFoundException('Organization not found');
    const startsAt = new Date(dto.startsAt);
    if (startsAt <= new Date()) throw new BadRequestException('A slot must start in the future');
    return this.prisma.appointmentSlot.create({ data: { organizationId: org.id, startsAt, capacity: dto.capacity, scheduleYear: dto.scheduleYear } });
  }

  /** The legacy record; applicants may only reach their own. */
  private async ownRecord(id: string, actor: AuthUser) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException('Legacy licence not found');
    if (actor.role === Role.APPLICANT) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      if (!me?.driverId || rec.driverId !== me.driverId) throw new ForbiddenException('You can only book your own conversion');
    } else {
      assertRegion(actor, rec.region, 'legacy licence');
    }
    return rec;
  }

  async book(id: string, dto: AppointmentDto, actor: AuthUser) {
    const rec = await this.ownRecord(id, actor);
    if (rec.status === LegacyVerificationStatus.CONVERTED || rec.status === LegacyVerificationStatus.FORGED) throw new BadRequestException(`No appointment for a ${rec.status} licence`);
    if (!dto.slotId) {
      if (!dto.appointmentAt || actor.role === Role.APPLICANT) throw new BadRequestException('Choose an appointment slot (slotId)');
      return this.prisma.legacyLicence.update({ where: { id }, data: { appointmentAt: new Date(dto.appointmentAt), appointmentSlotId: null } });
    }
    if (dto.slotId === rec.appointmentSlotId) return rec;
    return this.prisma.$transaction(async (tx) => {
      const slot = await tx.appointmentSlot.findUnique({ where: { id: dto.slotId } });
      if (!slot || slot.purpose !== 'LEGACY_CONVERSION') throw new NotFoundException('Slot not found');
      if (slot.startsAt <= new Date()) throw new BadRequestException('This slot has already started');
      if (slot.scheduleYear && slot.scheduleYear > rec.scheduleYear) throw new BadRequestException(`This slot serves schedule year ${slot.scheduleYear}; this licence is in year ${rec.scheduleYear}`);
      const taken = await tx.$executeRaw`UPDATE "AppointmentSlot" SET "booked" = "booked" + 1 WHERE "id" = ${slot.id} AND "booked" < "capacity"`;
      if (!taken) throw new ConflictException('Slot is full');
      if (rec.appointmentSlotId) {
        await tx.appointmentSlot.updateMany({ where: { id: rec.appointmentSlotId, booked: { gt: 0 } }, data: { booked: { decrement: 1 } } });
      }
      return tx.legacyLicence.update({ where: { id }, data: { appointmentSlotId: slot.id, appointmentAt: slot.startsAt } });
    });
  }

  /**
   * Proposes new categories and codes from the Annex 3 tables (§5.4.3):
   * the mapped categories with any code 79 restriction, code 95 for professional licences,
   * T for tanker licences, and B2 added to every C or D conversion.
   */
  async propose(id: string) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    const rules = await this.prisma.legacyConversionRule.findMany({ where: { legalBasis: rec.legalBasis, legacyCategory: rec.legacyCategory } });
    if (!rules.length) {
      return { table: ANNEX3_TABLE[rec.legalBasis], categories: [], warnings: [`No conversion rule for legacy category "${rec.legacyCategory}" in ${ANNEX3_TABLE[rec.legalBasis]}. Enter it in master data.`] };
    }
    const cats = new Map<LicenceCategory, Set<string>>();
    for (const r of rules) {
      const codes = new Set<string>();
      if (r.restrictionCode) codes.add(r.restrictionCode);
      const c = r.newCategory as LicenceCategory;
      if (rec.isProfessional && (c.startsWith('C') || c.startsWith('D'))) codes.add('95');
      if (rec.isTanker && c.startsWith('C')) codes.add('T');
      cats.set(c, codes);
    }
    if ([...cats.keys()].some((c) => c.startsWith('C') || c.startsWith('D')) && !cats.has('B2')) cats.set('B2', new Set());
    return {
      table: ANNEX3_TABLE[rec.legalBasis],
      categories: [...cats.entries()].map(([category, codes]) => ({ category, codes: [...codes] })),
      warnings: [] as string[],
    };
  }

  /** Conversion eligibility without side effects: verified record, identified driver, an Annex 3 rule, and a usable licence. */
  async conversionEligibility(id: string, driverId: string) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException('Legacy licence not found');
    const errors: string[] = [];
    if (rec.status !== LegacyVerificationStatus.VERIFIED) errors.push(`Only verified legacy licences can be converted (status: ${rec.status})`);
    if (rec.driverId && rec.driverId !== driverId) errors.push('This legacy licence is linked to a different driver record');
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId }, include: { licence: { include: { categories: true } } } });
    if (!driver) throw new NotFoundException('Driver not found');
    if (driver.identityVerification === 'FAYDA' && !driver.faydaRefHash) errors.push('Fayda re-verification required before conversion');
    if (driver.licence && (driver.licence.status === 'REVOKED' || driver.licence.status === 'SUSPENDED')) errors.push(`The national licence is ${driver.licence.status}`);
    const deadlines = this.deadlines();
    if (new Date() > deadlines.conversionPeriodEnds && !(rec.graceUntil && rec.graceUntil > new Date())) errors.push('The conversion period has ended and no grace period was granted');
    const proposal = await this.propose(id);
    if (!proposal.categories.length) errors.push(...proposal.warnings);
    return { errors, rec, driver, proposal };
  }

  /** Performs the conversion; called when the LEGACY_CONVERSION application is approved by L2. */
  async convert(id: string, dto: { driverId: string }, actor: AuthUser) {
    const { errors, rec, driver, proposal } = await this.conversionEligibility(id, dto.driverId);
    if (errors.length) throw new BadRequestException(errors);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      let licence = driver.licence;
      if (!licence) {
        const noviceUntil = new Date(now);
        noviceUntil.setFullYear(noviceUntil.getFullYear() - NOVICE_PERIOD_YEARS); // converted drivers are not novices
        licence = await tx.licence.create({
          data: { licenceNumber: await this.numbering.licenceNumber(), driverId: driver.id, issuingAuthorityId: actor.organizationId, region: actor.region ?? driver.region, noviceUntil, firstIssuedAt: rec.issuedAt ?? now },
          include: { categories: true },
        });
      } else {
        await tx.licence.update({ where: { id: licence.id }, data: { cardVersion: { increment: 1 } } });
      }
      for (const p of proposal.categories) {
        const existing = licence.categories.find((c) => c.category === p.category);
        const expiresAt = computeExpiry(p.category, driver.dateOfBirth, now);
        if (existing) {
          await tx.licenceCategoryGrant.update({ where: { id: existing.id }, data: { codes: Array.from(new Set([...existing.codes, ...p.codes])), status: GrantStatus.ACTIVE } });
        } else {
          await tx.licenceCategoryGrant.create({ data: { licenceId: licence.id, category: p.category, codes: p.codes, expiresAt, legacyLicenceId: rec.id } });
        }
      }
      await tx.licenceEvent.create({
        data: { licenceId: licence.id, type: LicenceEventType.CONVERTED, actorId: actor.id, data: { legacyLicenceId: rec.id, table: proposal.table, categories: proposal.categories } },
      });
      await tx.legacyLicence.update({ where: { id }, data: { status: LegacyVerificationStatus.CONVERTED, convertedAt: now, driverId: driver.id } });
      return tx.licence.findUniqueOrThrow({ where: { id: licence.id }, include: { categories: true } });
    });
  }

  list(status?: LegacyVerificationStatus, region?: string) {
    return this.prisma.legacyLicence.findMany({ where: { status, region }, include: { driver: { select: { id: true, ndin: true, fullName: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  rules() {
    return this.prisma.legacyConversionRule.findMany({ orderBy: [{ legalBasis: 'asc' }, { legacyCategory: 'asc' }] });
  }

}

@ApiTags('legacy-licences')
@ApiBearerAuth()
@Controller('legacy-licences')
export class LegacyController {
  constructor(private readonly legacy: LegacyService) {}

  @Roles(...LICENCE_READERS)
  @Get('conversion-rules')
  rules() {
    return this.legacy.rules();
  }

  /** Annex 3 rows change only through master-data change control (POST /master-data/changes, entity LEGACY_CONVERSION_RULE). */
  @Roles(Role.MOL_ADMIN)
  @Post('conversion-rules')
  addRule() {
    throw new GoneException('Use master-data change control');
  }

  @Roles(Role.MOL_ADMIN)
  @Delete('conversion-rules/:id')
  deleteRule() {
    throw new GoneException('Use master-data change control');
  }

  @Roles(...LICENCE_READERS)
  @Get('progress')
  progress(@CurrentUser() u: AuthUser) {
    return this.legacy.progress(scopedRegion(u));
  }

  /** One-year grace period: a decision of the licensing approver (L2) or the Ministry. */
  @Roles(Role.LICENSING_APPROVER, Role.MOL_REVIEWER)
  @Post(':id/grace')
  grace(@Param('id') id: string, @Body() dto: GraceDto, @CurrentUser() u: AuthUser) {
    return this.legacy.grantGrace(id, dto, u);
  }

  @Roles(...LICENCE_READERS)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: LegacyVerificationStatus, @Query('region') region?: string) {
    return this.legacy.list(status, scopedRegion(u, region));
  }

  /** Entry of legacy records: the legacy officer (L4); the registration officer keeps access for counters without L4 staff. */
  @Roles(Role.LEGACY_OFFICER, Role.LICENSING_OFFICER)
  @Post()
  create(@Body() dto: CreateLegacyDto, @CurrentUser() u: AuthUser) {
    return this.legacy.create(dto, u);
  }

  @Roles(Role.LEGACY_OFFICER, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER)
  @Post(':id/verify')
  verify(@Param('id') id: string, @Body() dto: VerifyLegacyDto, @CurrentUser() u: AuthUser) {
    return this.legacy.verify(id, dto, u);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR)
  @Post(':id/schedule')
  schedule(@Param('id') id: string, @Body() dto: ScheduleDto) {
    return this.legacy.setSchedule(id, dto);
  }

  @Roles(Role.LICENSING_OFFICER, Role.LEGACY_OFFICER, Role.APPLICANT)
  @Get('slots')
  slots(@Query() q: SlotQueryDto, @CurrentUser() u: AuthUser) {
    return this.legacy.slots(q, u);
  }

  @Roles(Role.LEGACY_OFFICER, Role.LICENSING_SUPERVISOR, Role.MOL_REVIEWER)
  @Post('slots')
  createSlot(@Body() dto: CreateSlotDto) {
    return this.legacy.createSlot(dto);
  }

  @Roles(Role.LICENSING_OFFICER, Role.LEGACY_OFFICER, Role.APPLICANT)
  @Post(':id/appointment')
  book(@Param('id') id: string, @Body() dto: AppointmentDto, @CurrentUser() u: AuthUser) {
    return this.legacy.book(id, dto, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.LEGACY_OFFICER)
  @Get(':id/proposal')
  propose(@Param('id') id: string) {
    return this.legacy.propose(id);
  }

  /*
   * Conversion itself is no longer a direct action: L1 opens a LEGACY_CONVERSION application
   * (POST /applications), L2 approves it and L3 prints the new card.
   */
}

@Module({ controllers: [LegacyController], providers: [LegacyService], exports: [LegacyService] })
export class LegacyModule {}
