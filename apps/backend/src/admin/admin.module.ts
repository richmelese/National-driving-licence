import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrganizationType, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { COMMON_VARS, NOTIFICATION_STYLES, NotificationStyle, TEMPLATE_BY_KEY, TemplateDef, unknownVars } from '../common/notification-catalog';
import { ORG_ASSIGNABLE_ROLES, ROLE_LABELS, roleConflicts } from '@dms/shared';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { NotificationsService } from '../common/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

class CreateUserDto {
  @IsEmail() email!: string;
  /** Password policy: 10+ characters with upper and lower case letters, a digit and a symbol. */
  @IsString() @MinLength(10) @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) password!: string;
  @IsString() fullName!: string;
  @IsEnum(Role) role!: Role;
  /** Further roles for the same person (one person may hold several, never a conflicting pair). */
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsEnum(Role, { each: true }) extraRoles?: Role[];
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() organizationId?: string;
  @IsOptional() @IsString() language?: string;
  @IsOptional() @IsString() professionalLicenceNo?: string;
  @IsOptional() @IsDateString() professionalLicenceExpiresAt?: string;
  /** Police badge number for the officer PIN sign-in. */
  @IsOptional() @IsString() @Matches(/^[A-Z0-9-]{4,30}$/, { message: 'Officer ID: 4-30 capital letters, digits or dashes' }) officerId?: string;
}

class UpdateUserDto {
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsEnum(Role, { each: true }) extraRoles?: Role[];
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() organizationId?: string;
  /** Examiner licence (§5.4.2). */
  @IsOptional() @IsString() professionalLicenceNo?: string;
  @IsOptional() @IsDateString() professionalLicenceExpiresAt?: string;
  /** Police badge number for the officer PIN sign-in. */
  @IsOptional() @IsString() @Matches(/^[A-Z0-9-]{4,30}$/, { message: 'Officer ID: 4-30 capital letters, digits or dashes' }) officerId?: string;
}

class CreateOrgDto {
  @IsString() name!: string;
  @IsEnum(OrganizationType) type!: OrganizationType;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() registrationNumber?: string;
}

class UpdateOrgDto {
  @IsOptional() @IsString() @MinLength(2) name?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() registrationNumber?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

const PASSWORD_RULE = /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/;

class TemplateDto {
  @IsBoolean() smsEnabled!: boolean;
  @IsBoolean() emailEnabled!: boolean;
  @IsString() @MinLength(5) @MaxLength(480) smsBody!: string;
  @IsString() @MinLength(3) @MaxLength(200) emailSubject!: string;
  @IsString() @MinLength(5) @MaxLength(5000) emailBody!: string;
  @IsIn(NOTIFICATION_STYLES) style!: NotificationStyle;
}

class PreviewDto {
  @IsOptional() @IsString() @MaxLength(480) smsBody?: string;
  @IsOptional() @IsString() @MaxLength(200) emailSubject?: string;
  @IsOptional() @IsString() @MaxLength(5000) emailBody?: string;
  @IsOptional() @IsIn(NOTIFICATION_STYLES) style?: NotificationStyle;
}

class TestSendDto {
  @IsOptional() @Matches(/^\+?[\d\s-]{9,16}$/, { message: 'Phone: 9 to 16 digits' }) phone?: string;
  @IsOptional() @IsEmail() email?: string;
}

class NotificationSettingsDto {
  @IsString() @MinLength(2) @MaxLength(80) senderName!: string;
  @IsString() @MaxLength(20) smsSignature!: string;
  @IsString() @MaxLength(30) supportPhone!: string;
  @IsString() @MaxLength(400) emailFooter!: string;
}

class ResetPasswordDto {
  @IsString() @MinLength(10) @Matches(PASSWORD_RULE, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) password!: string;
}

const USER_SELECT = { id: true, email: true, fullName: true, role: true, region: true, active: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, failedLogins: true, lockedUntil: true, lastLoginAt: true, extraRoles: true, examinerApprovedAt: true, officerId: true, organization: { select: { id: true, name: true, type: true } } };

/** Roles only the national administrator may grant. */
const NATIONAL_ONLY: Role[] = [Role.MOL_ADMIN, Role.ORG_ADMIN];

/**
 * User administration shared by the national administrator (S1) and organization administrators (S2).
 * Blocks conflicting role pairs (W10.1) and sends new examiners for Ministry approval (W10.2).
 */
@Injectable()
export class UserAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: NotificationsService,
  ) {}

  private async checkRoles(role: Role, extra: Role[] = [], actor: AuthUser) {
    const all = [role, ...extra];
    const conflicts = roleConflicts(all);
    if (conflicts.length) {
      throw new BadRequestException(`One person may not hold ${conflicts.map(([a, b]) => `${a} and ${b}`).join(', ')} — they could approve their own work`);
    }
    if (actor.role !== Role.MOL_ADMIN && all.some((r) => NATIONAL_ONLY.includes(r))) {
      throw new ForbiddenException('Only the national administrator can grant administrator roles');
    }
    if (actor.role !== Role.MOL_ADMIN) {
      const org = await this.prisma.organization.findUnique({ where: { id: actor.organizationId! } });
      const allowed = (ORG_ASSIGNABLE_ROLES[org?.type ?? ''] ?? []) as Role[];
      const denied = all.filter((r) => !allowed.includes(r));
      if (denied.length) throw new ForbiddenException(`A ${org?.type ?? 'organization'} administrator cannot grant ${denied.join(', ')}; ask the national administrator`);
    }
  }

  /** S2 works only inside their own organization. */
  private async scope(actor: AuthUser, userId?: string) {
    if (actor.role === Role.MOL_ADMIN) return;
    if (!actor.organizationId) throw new ForbiddenException('Organization administrators must belong to an organization');
    if (userId) {
      const u = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!u || u.organizationId !== actor.organizationId) throw new NotFoundException('User not found in your organization');
      if (NATIONAL_ONLY.includes(u.role)) throw new ForbiddenException('Administrator accounts are managed by the national administrator');
    }
  }

  async list(actor: AuthUser) {
    await this.scope(actor);
    return this.prisma.user.findMany({
      where: actor.role === Role.MOL_ADMIN ? undefined : { organizationId: actor.organizationId },
      select: USER_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  private async officerIdFree(officerId: string | undefined, userId?: string) {
    if (!officerId) return;
    const other = await this.prisma.user.findUnique({ where: { officerId } });
    if (other && other.id !== userId) throw new BadRequestException('This officer ID is already assigned');
  }

  async create(dto: CreateUserDto, actor: AuthUser) {
    await this.scope(actor);
    await this.checkRoles(dto.role, dto.extraRoles, actor);
    const { password, ...rest } = dto;
    let organizationId = dto.organizationId;
    let region = dto.region;
    if (actor.role !== Role.MOL_ADMIN) {
      const org = await this.prisma.organization.findUnique({ where: { id: actor.organizationId! } });
      organizationId = org!.id;
      region = org!.region ?? undefined;
    }
    await this.officerIdFree(dto.officerId);
    if (await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } })) throw new BadRequestException('A user with this e-mail already exists');
    const created = await this.prisma.user.create({
      data: {
        ...rest,
        organizationId,
        region,
        extraRoles: dto.extraRoles ?? [],
        professionalLicenceExpiresAt: dto.professionalLicenceExpiresAt ? new Date(dto.professionalLicenceExpiresAt) : undefined,
        email: dto.email.toLowerCase(),
        passwordHash: await bcrypt.hash(password, 12),
      },
      select: USER_SELECT,
    });
    await this.notifier.notify('staff.account_created', { name: dto.fullName, email: dto.email.toLowerCase() }, { email: dto.email.toLowerCase(), role: ROLE_LABELS[dto.role] ?? dto.role }, { entity: 'User', entityId: (created as { id: string }).id });
    return created;
  }

  async update(id: string, dto: UpdateUserDto, actor: AuthUser) {
    await this.scope(actor, id);
    const current = await this.prisma.user.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('User not found');
    await this.checkRoles(dto.role ?? current.role, dto.extraRoles ?? current.extraRoles, actor);
    if (actor.role !== Role.MOL_ADMIN && dto.organizationId && dto.organizationId !== actor.organizationId) {
      throw new ForbiddenException('Users cannot be moved to another organization');
    }
    await this.officerIdFree(dto.officerId, id);
    // A new examiner licence number needs fresh Ministry approval.
    const licenceChanged = dto.professionalLicenceNo !== undefined && dto.professionalLicenceNo !== current.professionalLicenceNo;
    return this.prisma.user.update({
      where: { id },
      data: {
        ...dto,
        professionalLicenceExpiresAt: dto.professionalLicenceExpiresAt ? new Date(dto.professionalLicenceExpiresAt) : undefined,
        ...(licenceChanged ? { examinerApprovedAt: null, examinerApprovedById: null } : {}),
      },
      select: USER_SELECT,
    });
  }

  async unlock(id: string, actor: AuthUser) {
    await this.scope(actor, id);
    return this.prisma.user.update({ where: { id }, data: { failedLogins: 0, lockedUntil: null }, select: USER_SELECT });
  }
}

/** S2 Organization administrator: users and roles within one organization (W10.1). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ORG_ADMIN)
@Controller('org-admin')
export class OrgAdminController {
  constructor(private readonly users: UserAdminService) {}

  @Get('users')
  list(@CurrentUser() u: AuthUser) {
    return this.users.list(u);
  }

  @Post('users')
  create(@Body() dto: CreateUserDto, @CurrentUser() u: AuthUser) {
    return this.users.create(dto, u);
  }

  @Patch('users/:id')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() u: AuthUser) {
    return this.users.update(id, dto, u);
  }

  @Post('users/:id/unlock')
  unlock(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.users.unlock(id, u);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.MOL_ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userAdmin: UserAdminService,
    private readonly notifier: NotificationsService,
  ) {}

  @Get('users')
  users(@CurrentUser() u: AuthUser) {
    return this.userAdmin.list(u);
  }

  @Post('users')
  createUser(@Body() dto: CreateUserDto, @CurrentUser() u: AuthUser) {
    return this.userAdmin.create(dto, u);
  }

  @Patch('users/:id')
  updateUser(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() u: AuthUser) {
    return this.userAdmin.update(id, dto, u);
  }

  /** Clears a lockout after repeated failed sign-ins. */
  @Post('users/:id/unlock')
  unlock(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.userAdmin.unlock(id, u);
  }

  /** Sets a temporary password (the user is asked to change it) and clears any lockout. */
  @Post('users/:id/reset-password')
  async resetPassword(@Param('id') id: string, @Body() dto: ResetPasswordDto) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException('User not found');
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await bcrypt.hash(dto.password, 12), passwordChangedAt: null, failedLogins: 0, lockedUntil: null, otpHash: null, otpAttempts: 0 },
    });
    return { reset: true };
  }

  /** Outbox of SMS and e-mail notifications, newest first, with optional search. */
  @Get('notifications')
  notifications(@Query('channel') channel?: string, @Query('status') status?: string, @Query('q') q?: string, @Query('take') take = '100') {
    return this.prisma.notification.findMany({
      where: {
        channel: channel || undefined,
        status: status || undefined,
        ...(q ? { OR: [{ recipient: { contains: q, mode: 'insensitive' as const } }, { message: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      orderBy: { at: 'desc' },
      take: Math.min(Number(take) || 100, 500),
    });
  }

  @Get('notifications/summary')
  async notificationSummary() {
    const day = new Date(Date.now() - 864e5);
    const [byChannel, byStatus, last24h] = await Promise.all([
      this.prisma.notification.groupBy({ by: ['channel'], _count: { _all: true } }),
      this.prisma.notification.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.notification.count({ where: { at: { gte: day } } }),
    ]);
    return {
      byChannel: Object.fromEntries(byChannel.map((g) => [g.channel, g._count._all])),
      byStatus: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])),
      last24h,
    };
  }

  // ─────────── Message templates ───────────

  /** Every message the system sends, with the current (default or edited) text. */
  @Get('notification-templates')
  async templates() {
    const [templates, settings, sent] = await Promise.all([
      this.notifier.templates(),
      this.notifier.settings(),
      this.prisma.notification.groupBy({ by: ['template'], where: { template: { not: null } }, _count: { _all: true }, _max: { at: true } }),
    ]);
    const stats = new Map(sent.map((g) => [g.template, { sent: g._count._all, lastSentAt: g._max.at }]));
    return {
      settings,
      styles: NOTIFICATION_STYLES,
      commonVars: COMMON_VARS,
      templates: [...templates.values()].map((t) => ({
        key: t.def.key,
        group: t.def.group,
        name: t.def.name,
        trigger: t.def.trigger,
        audience: t.def.audience,
        required: !!t.def.required,
        vars: t.def.vars,
        smsEnabled: t.smsEnabled,
        emailEnabled: t.emailEnabled,
        smsBody: t.smsBody,
        emailSubject: t.emailSubject,
        emailBody: t.emailBody,
        style: t.style,
        customized: t.customized,
        updatedAt: t.updatedAt,
        defaults: { smsEnabled: t.def.channels.sms, emailEnabled: t.def.channels.email, smsBody: t.def.sms, emailSubject: t.def.emailSubject, emailBody: t.def.email, style: t.def.style },
        sent: stats.get(t.def.key)?.sent ?? 0,
        lastSentAt: stats.get(t.def.key)?.lastSentAt ?? null,
      })),
    };
  }

  @Put('notification-templates/:key')
  async saveTemplate(@Param('key') key: string, @Body() dto: TemplateDto, @CurrentUser() u: AuthUser) {
    const def = this.templateDef(key);
    const bad = [...unknownVars(dto.smsBody, def), ...unknownVars(dto.emailSubject, def), ...unknownVars(dto.emailBody, def)];
    if (bad.length) throw new BadRequestException(`Unknown placeholder(s): ${[...new Set(bad)].map((v) => `{{${v}}}`).join(', ')}. Use only the variables listed for this message.`);
    if (def.required && (!dto.smsEnabled !== !def.channels.sms || !dto.emailEnabled !== !def.channels.email)) throw new BadRequestException('Security codes cannot be switched off');
    const data = { ...dto, updatedById: u.id };
    await this.prisma.notificationTemplate.upsert({ where: { key }, create: { key, ...data }, update: data });
    this.notifier.invalidate();
    return { saved: true };
  }

  /** Back to the built-in text. */
  @Delete('notification-templates/:key')
  async resetTemplate(@Param('key') key: string) {
    this.templateDef(key);
    await this.prisma.notificationTemplate.deleteMany({ where: { key } });
    this.notifier.invalidate();
    return { reset: true };
  }

  /** Renders the (unsaved) text with sample values. */
  @Post('notification-templates/:key/preview')
  async previewTemplate(@Param('key') key: string, @Body() dto: PreviewDto) {
    const def = this.templateDef(key);
    const cur = (await this.notifier.templates()).get(key)!;
    const t = { def, smsBody: dto.smsBody ?? cur.smsBody, emailSubject: dto.emailSubject ?? cur.emailSubject, emailBody: dto.emailBody ?? cur.emailBody, style: dto.style ?? cur.style };
    const unknown = [...new Set([...unknownVars(t.smsBody, def), ...unknownVars(t.emailSubject, def), ...unknownVars(t.emailBody, def)])];
    return { ...this.notifier.render(t, await this.notifier.settings()), unknown };
  }

  /** Sends the saved message with sample values to a test phone / e-mail. */
  @Post('notification-templates/:key/test')
  async testTemplate(@Param('key') key: string, @Body() dto: TestSendDto) {
    this.templateDef(key);
    if (!dto.phone && !dto.email) throw new BadRequestException('Give a phone number, an e-mail address or both');
    return this.notifier.sendTest(key, dto);
  }

  @Put('notification-settings')
  async saveNotificationSettings(@Body() dto: NotificationSettingsDto, @CurrentUser() u: AuthUser) {
    const data = { ...dto, updatedById: u.id };
    await this.prisma.notificationSetting.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    this.notifier.invalidate();
    return this.notifier.settings();
  }

  private templateDef(key: string): TemplateDef {
    const def = TEMPLATE_BY_KEY.get(key);
    if (!def) throw new NotFoundException('Message template not found');
    return def;
  }

  @Post('notifications/:id/resend')
  async resend(@Param('id') id: string) {
    const r = await this.notifier.resend(id);
    if (!r) throw new NotFoundException('Notification not found');
    return r;
  }

  @Get('organizations')
  organizations(@Query('type') type?: OrganizationType) {
    return this.prisma.organization.findMany({ where: type ? { type } : undefined, orderBy: { name: 'asc' }, include: { _count: { select: { users: true } } } });
  }

  @Post('organizations')
  createOrganization(@Body() dto: CreateOrgDto) {
    return this.prisma.organization.create({ data: dto });
  }

  @Patch('organizations/:id')
  async updateOrganization(@Param('id') id: string, @Body() dto: UpdateOrgDto) {
    if (!(await this.prisma.organization.findUnique({ where: { id } }))) throw new NotFoundException('Organization not found');
    return this.prisma.organization.update({ where: { id }, data: dto });
  }

  /** M7 Auditor has read-only access to the audit trail. */
  @Roles(Role.MOL_ADMIN, Role.AUDITOR)
  @Get('audit')
  audit(
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('take') take = '100',
  ) {
    const at = from || to ? { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}) } : undefined;
    return this.prisma.auditLog.findMany({
      where: {
        entity: entity || undefined,
        entityId: entityId || undefined,
        actorId: actorId || undefined,
        action: action ? { contains: action, mode: 'insensitive' } : undefined,
        at,
      },
      orderBy: { at: 'desc' },
      take: Math.min(Number(take) || 100, 500),
    });
  }
}

@Module({ controllers: [AdminController, OrgAdminController], providers: [UserAdminService] })
export class AdminModule {}
