import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ComplaintLevel, ComplaintStatus, Prisma, Role } from '@prisma/client';
import { addWorkingDays, COMPLAINT_LEVELS, COMPLAINT_SLA_WORKING_DAYS, complaintHandlerRoles } from '@dms/shared';
import { IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, userHas } from '../common/auth';
import { NotificationsService } from '../common/notifications.service';
import { NumberingService } from '../common/numbering.service';
import { PrismaService } from '../prisma/prisma.service';

class FileComplaintDto {
  @IsIn(['LICENCE', 'TINT', 'LEGACY', 'OTHER']) module!: string;
  /** Licence, permit or application number the complaint is about. */
  @IsOptional() @IsString() subjectRef?: string;
  @IsString() @MinLength(2) complainantName!: string;
  @IsOptional() @IsString() complainantPhone?: string;
  @IsString() @MinLength(10) description!: string;
  @IsOptional() @IsString() region?: string;
}

class DecideComplaintDto {
  @IsBoolean() resolved!: boolean;
  @IsString() @MinLength(5) decision!: string;
}

class EscalateDto {
  @IsString() @MinLength(5) reason!: string;
}

/** Roles that see every complaint in their scope (officers), as opposed to complainants. */
const REGIONAL_VIEWERS: Role[] = [Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SCREENER, Role.REGIONAL_SUPERVISOR];
const COMPLAINANT_ROLES: Role[] = [Role.APPLICANT, Role.MOFA_PROTOCOL, Role.POLICE_COMMISSION, Role.APPOINTING_INSTITUTION];

@Injectable()
export class ComplaintsService {
  constructor(private readonly prisma: PrismaService, private readonly numbering: NumberingService, private readonly notifications: NotificationsService) {}

  private due(level: ComplaintLevel, from = new Date()) {
    return addWorkingDays(from, COMPLAINT_SLA_WORKING_DAYS[level]);
  }

  /** Licence complaints start at the licensing authority; tint complaints at the regional bureau (the Ministry decides tint permits). */
  async file(dto: FileComplaintDto, actor: AuthUser) {
    // Every complaint starts at level 1; for tint that is the regional screener (W9.4).
    const level: ComplaintLevel = ComplaintLevel.LICENSING_AUTHORITY;
    const region = dto.region ?? actor.region;
    if (!region) throw new BadRequestException('region is required');
    const c = await this.prisma.complaint.create({
      data: {
        number: await this.numbering.complaintNumber(),
        module: dto.module,
        subjectRef: dto.subjectRef,
        complainantName: dto.complainantName,
        complainantPhone: dto.complainantPhone,
        description: dto.description,
        region,
        level,
        dueAt: this.due(level),
        createdById: actor.id,
        events: { create: { level, action: 'FILED', note: dto.description, actorId: actor.id } },
      },
      include: { events: true },
    });
    await this.notifications.notify('complaint.received', { name: c.complainantName, phone: dto.complainantPhone }, { number: c.number, dueDate: c.dueAt.toISOString().slice(0, 10) }, { entity: 'Complaint', entityId: c.id });
    return c;
  }

  private async getOrThrow(id: string) {
    const c = await this.prisma.complaint.findFirst({ where: { OR: [{ id }, { number: id }] } });
    if (!c) throw new NotFoundException('Complaint not found');
    return c;
  }

  private assertHandler(c: { level: ComplaintLevel; region: string | null; module: string }, actor: AuthUser) {
    if (actor.role === Role.MOL_ADMIN) return;
    const allowed = complaintHandlerRoles(c.level, c.module) as Role[];
    if (!userHas(actor, ...allowed)) {
      throw new ForbiddenException(`At the ${c.level.replaceAll('_', ' ').toLowerCase()} level this complaint is decided by ${allowed.join(' or ')}`);
    }
    if (c.level !== ComplaintLevel.MINISTRY && actor.region && c.region && actor.region !== c.region) throw new ForbiddenException('Complaint belongs to another region');
  }

  async decide(id: string, dto: DecideComplaintDto, actor: AuthUser) {
    const c = await this.getOrThrow(id);
    if (c.status !== ComplaintStatus.OPEN) throw new BadRequestException(`Complaint is ${c.status}`);
    this.assertHandler(c, actor);
    const updated = await this.prisma.complaint.update({
      where: { id: c.id },
      data: { status: dto.resolved ? ComplaintStatus.RESOLVED : ComplaintStatus.OPEN, events: { create: { level: c.level, action: dto.resolved ? 'RESOLVED' : 'DECIDED', note: dto.decision, actorId: actor.id } } },
      include: { events: { orderBy: { at: 'asc' } } },
    });
    await this.notifications.notify('complaint.decided', { name: c.complainantName, phone: c.complainantPhone }, { number: c.number, decision: dto.decision }, { entity: 'Complaint', entityId: c.id });
    return updated;
  }

  /** Moves the complaint to the next level, by the complainant (appeal) or the handling officer; overdue complaints can always be escalated. */
  async escalate(id: string, dto: EscalateDto, actor: AuthUser) {
    const c = await this.getOrThrow(id);
    if (c.status === ComplaintStatus.CLOSED) throw new BadRequestException('Complaint is closed');
    const idx = COMPLAINT_LEVELS.indexOf(c.level);
    if (idx === COMPLAINT_LEVELS.length - 1) throw new BadRequestException('The Ministry is the final level');
    const isComplainant = c.createdById === actor.id;
    if (!isComplainant) this.assertHandler(c, actor);
    const next = COMPLAINT_LEVELS[idx + 1] as ComplaintLevel;
    return this.prisma.complaint.update({
      where: { id: c.id },
      data: { level: next, status: ComplaintStatus.OPEN, dueAt: this.due(next), events: { create: { level: next, action: 'ESCALATED', note: dto.reason, actorId: actor.id } } },
      include: { events: { orderBy: { at: 'asc' } } },
    });
  }

  async close(id: string, actor: AuthUser) {
    const c = await this.getOrThrow(id);
    if (c.createdById !== actor.id) this.assertHandler(c, actor);
    return this.prisma.complaint.update({ where: { id: c.id }, data: { status: ComplaintStatus.CLOSED, events: { create: { level: c.level, action: 'CLOSED', actorId: actor.id } } } });
  }

  list(actor: AuthUser, filter: { status?: ComplaintStatus; overdue?: boolean }) {
    const where: Prisma.ComplaintWhereInput = { status: filter.status };
    if (actor.role === Role.APPLICANT) where.createdById = actor.id;
    else if (REGIONAL_VIEWERS.includes(actor.role)) where.region = actor.region ?? '__none__';
    if (filter.overdue) Object.assign(where, { dueAt: { lt: new Date() }, status: ComplaintStatus.OPEN });
    return this.prisma.complaint.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async get(id: string, actor: AuthUser) {
    const c = await this.prisma.complaint.findFirst({ where: { OR: [{ id }, { number: id }] }, include: { events: { orderBy: { at: 'asc' } } } });
    if (!c) throw new NotFoundException('Complaint not found');
    const officer = !COMPLAINANT_ROLES.includes(actor.role);
    if (!officer && c.createdById !== actor.id) throw new ForbiddenException('You can only see your own complaints');
    return c;
  }
}

@ApiTags('complaints')
@ApiBearerAuth()
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Post()
  file(@Body() dto: FileComplaintDto, @CurrentUser() u: AuthUser) {
    return this.complaints.file(dto, u);
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: ComplaintStatus, @Query('overdue') overdue?: string) {
    return this.complaints.list(u, { status, overdue: overdue === 'true' });
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.complaints.get(id, u);
  }

  @Post(':id/decide')
  decide(@Param('id') id: string, @Body() dto: DecideComplaintDto, @CurrentUser() u: AuthUser) {
    return this.complaints.decide(id, dto, u);
  }

  @Post(':id/escalate')
  escalate(@Param('id') id: string, @Body() dto: EscalateDto, @CurrentUser() u: AuthUser) {
    return this.complaints.escalate(id, dto, u);
  }

  @Post(':id/close')
  close(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.complaints.close(id, u);
  }
}

@Module({ controllers: [ComplaintsController], providers: [ComplaintsService] })
export class ComplaintsModule {}
