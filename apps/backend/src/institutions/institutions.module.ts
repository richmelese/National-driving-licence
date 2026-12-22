import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrganizationType, Role, TestType } from '@prisma/client';
import { REGIONS } from '@dms/shared';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { NotificationsService } from '../common/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

/** Institutions the Ministry accredits for Module 1. */
const ACCREDITED_TYPES = [OrganizationType.TRAINING_INSTITUTION, OrganizationType.TEST_CENTRE, OrganizationType.HEALTH_FACILITY, OrganizationType.HOSPITAL_MEDICAL_BOARD] as const;
/** Accreditation and examiner licences expiring within this many days are flagged. */
const EXPIRING_DAYS = 60;

class CreateInstitutionDto {
  @IsString() @MinLength(3) name!: string;
  @IsIn(ACCREDITED_TYPES) type!: OrganizationType;
  @IsIn(REGIONS) region!: string;
  @IsOptional() @IsString() registrationNumber?: string;
}

class AccreditDto {
  @IsString() @MinLength(3) accreditationNo!: string;
  @IsDateString() accreditedUntil!: string;
  @IsOptional() @IsString() note?: string;
}

class SuspendDto {
  @IsBoolean() active!: boolean;
  @IsString() @MinLength(5) reason!: string;
}

class ExaminerLicenceDto {
  @IsString() @MinLength(3) professionalLicenceNo!: string;
  @IsDateString() professionalLicenceExpiresAt!: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() active?: boolean;
}

function status(until: Date | null | undefined, active = true) {
  if (!active) return 'SUSPENDED';
  if (!until) return 'NOT_ACCREDITED';
  const days = (until.getTime() - Date.now()) / 864e5;
  if (days < 0) return 'EXPIRED';
  return days <= EXPIRING_DAYS ? 'EXPIRING' : 'ACCREDITED';
}

/**
 * Test centre and examiner management, and accreditation of training institutions and health
 * facilities (Module 1). Accreditation is checked whenever these institutions submit records.
 */
@Injectable()
export class InstitutionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Licensing officers see their region; Ministry roles see the whole country. */
  private scope(actor: AuthUser) {
    const regional: Role[] = [Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR];
    return regional.includes(actor.role) && actor.region ? { region: actor.region } : {};
  }

  async list(actor: AuthUser, type?: OrganizationType) {
    if (type && !(ACCREDITED_TYPES as readonly string[]).includes(type)) throw new BadRequestException('Unknown institution type');
    const orgs = await this.prisma.organization.findMany({
      where: { type: type ? type : { in: [...ACCREDITED_TYPES] }, ...this.scope(actor) },
      include: { users: { where: { role: Role.EXAMINER }, select: { id: true, active: true, professionalLicenceExpiresAt: true } } },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    return orgs.map(({ users, ...o }) => ({
      ...o,
      accreditation: status(o.accreditedUntil, o.active),
      examiners: o.type === OrganizationType.TEST_CENTRE ? users.length : undefined,
      licensedExaminers: o.type === OrganizationType.TEST_CENTRE ? users.filter((u) => u.active && u.professionalLicenceExpiresAt && u.professionalLicenceExpiresAt > new Date()).length : undefined,
    }));
  }

  async get(id: string, actor: AuthUser) {
    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org || !(ACCREDITED_TYPES as readonly string[]).includes(org.type)) throw new NotFoundException('Institution not found');
    if (Object.keys(this.scope(actor)).length && org.region !== actor.region) throw new ForbiddenException('Institution is outside your region');
    const since = new Date(Date.now() - 365 * 864e5);
    const base = { ...org, accreditation: status(org.accreditedUntil, org.active) };

    if (org.type === OrganizationType.TEST_CENTRE) {
      const examiners = await this.prisma.user.findMany({
        where: { organizationId: id, role: Role.EXAMINER },
        select: { id: true, fullName: true, email: true, active: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, lastLoginAt: true, examinerApprovedAt: true },
        orderBy: { fullName: 'asc' },
      });
      const ids = examiners.map((e) => e.id);
      const tests = await this.prisma.testResult.groupBy({ by: ['examinerId', 'type', 'passed'], where: { examinerId: { in: ids.length ? ids : ['-'] }, takenAt: { gte: since } }, _count: true });
      const stat = (filter: (t: (typeof tests)[number]) => boolean) => tests.filter(filter).reduce((a, t) => a + t._count, 0);
      return {
        ...base,
        examiners: examiners.map((e) => {
          const total = stat((t) => t.examinerId === e.id);
          const passed = stat((t) => t.examinerId === e.id && t.passed);
          return { ...e, licence: status(e.professionalLicenceExpiresAt, e.active), testsLast12Months: total, passRate: total ? Math.round((passed / total) * 100) : null };
        }),
        stats: {
          written: stat((t) => t.type === TestType.WRITTEN),
          writtenPassed: stat((t) => t.type === TestType.WRITTEN && t.passed),
          practical: stat((t) => t.type === TestType.PRACTICAL),
          practicalPassed: stat((t) => t.type === TestType.PRACTICAL && t.passed),
        },
      };
    }

    if (org.type === OrganizationType.TRAINING_INSTITUTION) {
      const records = await this.prisma.trainingRecord.findMany({ where: { institutionId: id, completedAt: { gte: since } }, select: { driverId: true, category: true, theoryHours: true, practicalHours: true } });
      // Outcome of the institution's trainees at independent test centres — the quality signal for oversight.
      const pairs = records.map((r) => ({ driverId: r.driverId, category: r.category }));
      const results = pairs.length
        ? await this.prisma.testResult.findMany({ where: { OR: pairs }, select: { driverId: true, category: true, type: true, passed: true, takenAt: true }, orderBy: { takenAt: 'asc' } })
        : [];
      const first = new Map<string, boolean>();
      for (const r of results) {
        if (r.type !== TestType.PRACTICAL) continue;
        const k = `${r.driverId}:${r.category}`;
        if (!first.has(k)) first.set(k, r.passed);
      }
      const attempted = [...first.values()];
      return {
        ...base,
        stats: {
          trainees: new Set(records.map((r) => r.driverId)).size,
          records: records.length,
          averageTheoryHours: records.length ? Math.round(records.reduce((a, r) => a + r.theoryHours, 0) / records.length) : 0,
          averagePracticalHours: records.length ? Math.round(records.reduce((a, r) => a + r.practicalHours, 0) / records.length) : 0,
          practicalFirstAttempts: attempted.length,
          practicalFirstAttemptPassRate: attempted.length ? Math.round((attempted.filter(Boolean).length / attempted.length) * 100) : null,
        },
      };
    }

    const medical = await this.prisma.medicalResult.groupBy({ by: ['fit'], where: { facilityId: id, examinedAt: { gte: since } }, _count: true });
    const total = medical.reduce((a, m) => a + m._count, 0);
    return { ...base, stats: { medicalResults: total, fit: medical.find((m) => m.fit)?._count ?? 0, unfit: medical.find((m) => !m.fit)?._count ?? 0 } };
  }

  create(dto: CreateInstitutionDto) {
    return this.prisma.organization.create({ data: { name: dto.name, type: dto.type, region: dto.region, registrationNumber: dto.registrationNumber } });
  }

  async accredit(id: string, dto: AccreditDto) {
    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org || !(ACCREDITED_TYPES as readonly string[]).includes(org.type)) throw new NotFoundException('Institution not found');
    const until = new Date(dto.accreditedUntil);
    if (until <= new Date()) throw new BadRequestException('Accreditation must end in the future');
    return this.prisma.organization.update({ where: { id }, data: { accreditationNo: dto.accreditationNo, accreditedUntil: until, accreditationNote: dto.note, active: true } });
  }

  async suspend(id: string, dto: SuspendDto) {
    const org = await this.prisma.organization.findUnique({ where: { id }, include: { users: { select: { email: true, fullName: true } } } });
    if (!org || !(ACCREDITED_TYPES as readonly string[]).includes(org.type)) throw new NotFoundException('Institution not found');
    const updated = await this.prisma.organization.update({ where: { id }, data: { active: dto.active, accreditationNote: dto.reason } });
    for (const u of org.users) {
      await this.notifications.notify('staff.institution_status', { name: u.fullName, email: u.email }, { orgName: org.name, action: dto.active ? 'reinstated' : 'suspended', reason: dto.reason }, { entity: 'Organization', entityId: id });
    }
    return updated;
  }

  async examinerLicence(userId: string, dto: ExaminerLicenceDto, actor: AuthUser) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { organization: true } });
    if (!user || user.role !== Role.EXAMINER) throw new NotFoundException('Examiner not found');
    // A test centre's own administrator submits licences only for its examiners (W10.2).
    if (actor.role === Role.ORG_ADMIN && user.organizationId !== actor.organizationId) throw new NotFoundException('Examiner not found in your organization');
    if (user.organization?.type !== OrganizationType.TEST_CENTRE) throw new BadRequestException('Examiners must belong to a test centre');
    const clash = await this.prisma.user.findFirst({ where: { professionalLicenceNo: dto.professionalLicenceNo, id: { not: userId } } });
    if (clash) throw new BadRequestException(`Examiner licence ${dto.professionalLicenceNo} is already registered to another examiner`);
    const changed = dto.professionalLicenceNo !== user.professionalLicenceNo;
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        professionalLicenceNo: dto.professionalLicenceNo,
        professionalLicenceExpiresAt: new Date(dto.professionalLicenceExpiresAt),
        active: dto.active ?? undefined,
        // A new licence number must be approved again.
        ...(changed ? { examinerApprovedAt: null, examinerApprovedById: null } : {}),
      },
      select: { id: true, fullName: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, active: true, examinerApprovedAt: true },
    });
  }

  /**
   * M4 approves an examiner submitted by the test centre (W10.2). The examiner must hold a valid
   * licence, belong to a test centre, and never have recorded training (independence from schools).
   */
  async approveExaminer(userId: string, actor: AuthUser) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { organization: true } });
    if (!user || user.role !== Role.EXAMINER) throw new NotFoundException('Examiner not found');
    if (user.organization?.type !== OrganizationType.TEST_CENTRE) throw new BadRequestException('Examiners must belong to a test centre');
    if (!user.professionalLicenceNo || !user.professionalLicenceExpiresAt || user.professionalLicenceExpiresAt < new Date()) {
      throw new BadRequestException('The examiner needs a valid professional licence before approval');
    }
    if (user.extraRoles.includes(Role.TRAINING_INSTITUTION)) throw new BadRequestException('The examiner is linked to a training institution');
    const trained = await this.prisma.trainingRecord.count({ where: { institutionId: user.organizationId ?? '-' } });
    if (trained) throw new BadRequestException('The examiner’s organization records training — examiners must be independent of training institutions');
    return this.prisma.user.update({
      where: { id: userId },
      data: { examinerApprovedAt: new Date(), examinerApprovedById: actor.id },
      select: { id: true, fullName: true, professionalLicenceNo: true, examinerApprovedAt: true },
    });
  }

  /** Accreditations and examiner licences that have expired or expire soon. */
  async expiring(actor: AuthUser) {
    const soon = new Date(Date.now() + EXPIRING_DAYS * 864e5);
    const [orgs, examiners] = await Promise.all([
      this.prisma.organization.findMany({ where: { type: { in: [...ACCREDITED_TYPES] }, active: true, ...this.scope(actor), OR: [{ accreditedUntil: null }, { accreditedUntil: { lte: soon } }] }, orderBy: { accreditedUntil: 'asc' } }),
      this.prisma.user.findMany({
        where: { role: Role.EXAMINER, active: true, OR: [{ professionalLicenceExpiresAt: null }, { professionalLicenceExpiresAt: { lte: soon } }], organization: this.scope(actor) },
        select: { id: true, fullName: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, organization: { select: { id: true, name: true } } },
      }),
    ]);
    return {
      institutions: orgs.map((o) => ({ id: o.id, name: o.name, type: o.type, region: o.region, accreditedUntil: o.accreditedUntil, accreditation: status(o.accreditedUntil) })),
      examiners: examiners.map((e) => ({ ...e, licence: status(e.professionalLicenceExpiresAt) })),
    };
  }
}

@ApiTags('institutions')
@ApiBearerAuth()
@Controller('institutions')
export class InstitutionsController {
  constructor(private readonly institutions: InstitutionsService) {}

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR, Role.LEAD_EXECUTIVE, Role.AUDITOR, Role.ANALYST)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('type') type?: OrganizationType) {
    return this.institutions.list(u, type);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR, Role.LEAD_EXECUTIVE, Role.AUDITOR, Role.ANALYST)
  @Get('expiring')
  expiring(@CurrentUser() u: AuthUser) {
    return this.institutions.expiring(u);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR, Role.LEAD_EXECUTIVE, Role.AUDITOR, Role.ANALYST)
  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.institutions.get(id, u);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR)
  @Post()
  create(@Body() dto: CreateInstitutionDto) {
    return this.institutions.create(dto);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR)
  @Post(':id/accreditation')
  accredit(@Param('id') id: string, @Body() dto: AccreditDto) {
    return this.institutions.accredit(id, dto);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR)
  @Post(':id/status')
  suspend(@Param('id') id: string, @Body() dto: SuspendDto) {
    return this.institutions.suspend(id, dto);
  }

  @Roles(Role.LICENSING_SUPERVISOR)
  @Post('examiners/:userId/approve')
  approveExaminer(@Param('userId') userId: string, @CurrentUser() u: AuthUser) {
    return this.institutions.approveExaminer(userId, u);
  }

  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR, Role.ORG_ADMIN)
  @Patch('examiners/:userId')
  examiner(@Param('userId') userId: string, @Body() dto: ExaminerLicenceDto, @CurrentUser() u: AuthUser) {
    return this.institutions.examinerLicence(userId, dto, u);
  }
}

@Module({
  controllers: [InstitutionsController],
  providers: [InstitutionsService],
})
export class InstitutionsModule {}
