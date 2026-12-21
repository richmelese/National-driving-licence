import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GrantStatus, LegacyLegalBasis, LegacyVerificationStatus, LicenceEventType, Role } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { addWorkingDays, CATEGORY_DEFINITIONS, computeExpiry, LEGACY_CONVERSION_PERIOD_YEARS, LICENCE_CATEGORIES, LicenceCategory, NOVICE_PERIOD_YEARS } from '@dms/shared';
import { NotificationsService } from '../common/notifications.service';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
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
  @IsDateString() appointmentAt!: string;
}

class ConvertDto {
  @IsString() driverId!: string;
}

class ConversionRuleDto {
  @IsEnum(LegacyLegalBasis) legalBasis!: LegacyLegalBasis;
  @IsString() legacyCategory!: string;
  @IsIn(LICENCE_CATEGORIES) newCategory!: LicenceCategory;
  @IsOptional() @IsString() restrictionCode?: string;
  @IsOptional() @IsString() note?: string;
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
  async grantGrace(id: string, dto: GraceDto) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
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

  async verify(id: string, dto: VerifyLegacyDto) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    if (rec.status === LegacyVerificationStatus.CONVERTED) throw new BadRequestException('Already converted');
    const flagged = dto.status !== LegacyVerificationStatus.VERIFIED;
    if (dto.status === LegacyVerificationStatus.FORGED) {
      // Forged licences are seized and reported to the regional bureau and the Ministry (§5.4.3).
      const recipients = await this.prisma.user.findMany({
        where: { active: true, OR: [{ role: 'MOL_REVIEWER' }, { role: 'REGIONAL_SCREENER', region: rec.region ?? undefined }] },
        select: { email: true },
      });
      for (const r of recipients) {
        await this.notifications.email(r.email, `FORGED legacy licence ${rec.legacyNumber} (${rec.legalBasis}, holder ${rec.holderName}, ${rec.region ?? 'region unknown'}) was seized. ${dto.note ?? ''}`, { entity: 'LegacyLicence', entityId: rec.id });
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

  book(id: string, dto: AppointmentDto) {
    return this.prisma.legacyLicence.update({ where: { id }, data: { appointmentAt: new Date(dto.appointmentAt) } });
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

  async convert(id: string, dto: ConvertDto, actor: AuthUser) {
    const rec = await this.prisma.legacyLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    if (rec.status !== LegacyVerificationStatus.VERIFIED) throw new BadRequestException(`Only verified legacy licences can be converted (status: ${rec.status})`);
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId }, include: { licence: { include: { categories: true } } } });
    if (!driver) throw new NotFoundException('Driver not found');
    if (driver.identityVerification === 'FAYDA' && !driver.faydaRefHash) throw new BadRequestException('Fayda re-verification required before conversion');

    const proposal = await this.propose(id);
    if (!proposal.categories.length) throw new BadRequestException(proposal.warnings);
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
    return this.prisma.legacyLicence.findMany({ where: { status, region }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  rules() {
    return this.prisma.legacyConversionRule.findMany({ orderBy: [{ legalBasis: 'asc' }, { legacyCategory: 'asc' }] });
  }

  addRule(dto: ConversionRuleDto) {
    if (!CATEGORY_DEFINITIONS[dto.newCategory]) throw new BadRequestException('Unknown category');
    return this.prisma.legacyConversionRule.create({ data: dto });
  }

  deleteRule(id: string) {
    return this.prisma.legacyConversionRule.delete({ where: { id } });
  }
}

@ApiTags('legacy-licences')
@ApiBearerAuth()
@Controller('legacy-licences')
export class LegacyController {
  constructor(private readonly legacy: LegacyService) {}

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_OFFICER)
  @Get('conversion-rules')
  rules() {
    return this.legacy.rules();
  }

  @Roles(Role.MOL_ADMIN)
  @Post('conversion-rules')
  addRule(@Body() dto: ConversionRuleDto) {
    return this.legacy.addRule(dto);
  }

  @Roles(Role.MOL_ADMIN)
  @Delete('conversion-rules/:id')
  deleteRule(@Param('id') id: string) {
    return this.legacy.deleteRule(id);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get('progress')
  progress(@CurrentUser() u: AuthUser) {
    return this.legacy.progress(u.role === Role.LICENSING_OFFICER ? u.region ?? undefined : undefined);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Post(':id/grace')
  grace(@Param('id') id: string, @Body() dto: GraceDto) {
    return this.legacy.grantGrace(id, dto);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: LegacyVerificationStatus, @Query('region') region?: string) {
    return this.legacy.list(status, u.role === Role.LICENSING_OFFICER ? u.region ?? region : region);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post()
  create(@Body() dto: CreateLegacyDto, @CurrentUser() u: AuthUser) {
    return this.legacy.create(dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/verify')
  verify(@Param('id') id: string, @Body() dto: VerifyLegacyDto) {
    return this.legacy.verify(id, dto);
  }

  @Roles(Role.MOL_REVIEWER)
  @Post(':id/schedule')
  schedule(@Param('id') id: string, @Body() dto: ScheduleDto) {
    return this.legacy.setSchedule(id, dto);
  }

  @Roles(Role.LICENSING_OFFICER, Role.APPLICANT)
  @Post(':id/appointment')
  book(@Param('id') id: string, @Body() dto: AppointmentDto) {
    return this.legacy.book(id, dto);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Get(':id/proposal')
  propose(@Param('id') id: string) {
    return this.legacy.propose(id);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/convert')
  convert(@Param('id') id: string, @Body() dto: ConvertDto, @CurrentUser() u: AuthUser) {
    return this.legacy.convert(id, dto, u);
  }
}

@Module({ controllers: [LegacyController], providers: [LegacyService], exports: [LegacyService] })
export class LegacyModule {}
