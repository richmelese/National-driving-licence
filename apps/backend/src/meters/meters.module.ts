import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrganizationType, Role } from '@prisma/client';
import { METER_CALIBRATION_MONTHS } from '@dms/shared';
import { IsBoolean, IsDateString, IsOptional, IsString, MinLength } from 'class-validator';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Roles, userHas } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

export class RegisterMeterDto {
  @IsString() @MinLength(3) serialNumber!: string;
  @IsOptional() @IsString() model?: string;
  /** Date of the National Metrology Institute calibration. */
  @IsDateString() calibratedAt!: string;
  /** Defaults to calibratedAt + 12 months; never later. */
  @IsOptional() @IsDateString() calibrationValidUntil?: string;
  /** National Metrology Institute calibration certificate number. */
  @IsString() @MinLength(3) certificateRef!: string;
  /** Ministry / admin only: the installer, inspection station or police organization owning the meter. */
  @IsOptional() @IsString() organizationId?: string;
}

class MeterStatusDto {
  @IsBoolean() active!: boolean;
}

/** Organization types that measure VLT, and which role registers meters for each. */
const MEASURING_ORG_TYPES: OrganizationType[] = [OrganizationType.TINT_INSTALLER, OrganizationType.INSPECTION_STATION, OrganizationType.POLICE_COMMISSION];
const MINISTRY_ROLES: Role[] = [Role.MOL_REVIEWER];

export const normalizeSerial = (s: string) => s.trim().toUpperCase();

/**
 * VLT meter register (W10.2, W8.1 step 8, W9.2). Every VLT measurement — installation, inspection
 * or roadside — must use a registered, active meter of the measuring organization whose National
 * Metrology Institute calibration is valid on the measurement date.
 */
@Injectable()
export class MetersService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private isMinistry(actor: AuthUser) {
    return userHas(actor, ...MINISTRY_ROLES);
  }

  /** The organization an actor may register meters for. */
  private async targetOrg(actor: AuthUser, requested?: string) {
    const orgId = this.isMinistry(actor) ? requested ?? actor.organizationId : actor.organizationId;
    if (!orgId) throw new BadRequestException('organizationId is required');
    if (!this.isMinistry(actor) && requested && requested !== actor.organizationId) throw new ForbiddenException('You can register meters only for your own organization');
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organization not found');
    if (!MEASURING_ORG_TYPES.includes(org.type)) throw new BadRequestException('VLT meters belong to tint installers, inspection stations or police');
    if (!org.active) throw new BadRequestException(`${org.name} is not active`);
    // Police meters are registered by the police supervisor; installers and stations register their own.
    if (!this.isMinistry(actor)) {
      const ok =
        (org.type === OrganizationType.POLICE_COMMISSION && userHas(actor, Role.POLICE_SUPERVISOR)) ||
        (org.type === OrganizationType.TINT_INSTALLER && userHas(actor, Role.TINT_INSTALLER)) ||
        (org.type === OrganizationType.INSPECTION_STATION && userHas(actor, Role.INSPECTION_STATION));
      if (!ok) throw new ForbiddenException('Your role cannot register meters for this organization');
    }
    if (org.type !== OrganizationType.POLICE_COMMISSION && !org.registrationNumber) throw new BadRequestException(`${org.name} is not a registered installer or inspection station`);
    return org;
  }

  /** Registers a meter, or records its recalibration when the serial is already on the register. */
  async register(dto: RegisterMeterDto, actor: AuthUser) {
    const org = await this.targetOrg(actor, dto.organizationId);
    const serialNumber = normalizeSerial(dto.serialNumber);
    const calibratedAt = new Date(dto.calibratedAt);
    if (calibratedAt > new Date()) throw new BadRequestException('Calibration date cannot be in the future');
    const maxValid = new Date(calibratedAt);
    maxValid.setMonth(maxValid.getMonth() + METER_CALIBRATION_MONTHS);
    const validUntil = dto.calibrationValidUntil ? new Date(dto.calibrationValidUntil) : maxValid;
    if (validUntil <= calibratedAt) throw new BadRequestException('calibrationValidUntil must be after calibratedAt');
    if (validUntil > maxValid) throw new BadRequestException(`Calibration is valid for at most ${METER_CALIBRATION_MONTHS} months`);

    const existing = await this.prisma.vltMeter.findUnique({ where: { serialNumber } });
    if (existing && existing.organizationId !== org.id) throw new BadRequestException(`Meter ${serialNumber} is registered to another organization`);
    const data = { model: dto.model ?? existing?.model, calibratedAt, calibrationValidUntil: validUntil, certificateRef: dto.certificateRef.trim(), active: true };
    const meter = existing
      ? await this.prisma.vltMeter.update({ where: { id: existing.id }, data })
      : await this.prisma.vltMeter.create({ data: { ...data, serialNumber, organizationId: org.id } });
    void this.audit.log({ actor, action: existing ? 'METER_RECALIBRATED' : 'METER_REGISTERED', entity: 'VltMeter', entityId: serialNumber, details: { organization: org.name, certificateRef: meter.certificateRef, validUntil: validUntil.toISOString() } });
    return this.view(meter, org.name);
  }

  async setActive(serial: string, active: boolean, actor: AuthUser) {
    const meter = await this.prisma.vltMeter.findUnique({ where: { serialNumber: normalizeSerial(serial) } });
    if (!meter) throw new NotFoundException('Meter not found');
    await this.targetOrg(actor, meter.organizationId);
    const updated = await this.prisma.vltMeter.update({ where: { id: meter.id }, data: { active } });
    return this.view(updated);
  }

  async list(actor: AuthUser, organizationId?: string) {
    const where = this.isMinistry(actor) ? (organizationId ? { organizationId } : {}) : { organizationId: actor.organizationId ?? '__none__' };
    const meters = await this.prisma.vltMeter.findMany({ where, orderBy: { serialNumber: 'asc' }, take: 500 });
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: [...new Set(meters.map((m) => m.organizationId))] } }, select: { id: true, name: true } });
    return meters.map((m) => this.view(m, orgs.find((o) => o.id === m.organizationId)?.name));
  }

  measuringOrganizations() {
    return this.prisma.organization.findMany({ where: { type: { in: MEASURING_ORG_TYPES }, active: true }, select: { id: true, name: true, type: true, region: true, registrationNumber: true }, orderBy: { name: 'asc' } });
  }

  private view<T extends { calibratedAt: Date; calibrationValidUntil: Date; active: boolean }>(m: T, organizationName?: string) {
    const now = new Date();
    return { ...m, organizationName, calibrationValid: m.calibratedAt <= now && m.calibrationValidUntil >= now, usable: m.active && m.calibratedAt <= now && m.calibrationValidUntil >= now };
  }

  /**
   * Refuses a measurement unless the meter is on the register, active, belongs to the measuring
   * organization and its calibration is valid on the measurement date.
   */
  async assertUsable(serial: string, actor: AuthUser, at: Date) {
    const serialNumber = normalizeSerial(serial);
    const meter = await this.prisma.vltMeter.findUnique({ where: { serialNumber } });
    if (!meter) throw new BadRequestException(`VLT meter ${serialNumber} is not on the meter register — register it with its National Metrology Institute calibration certificate first`);
    if (!meter.active) throw new BadRequestException(`VLT meter ${serialNumber} is withdrawn from use`);
    if (actor.role !== Role.MOL_ADMIN && meter.organizationId !== actor.organizationId) throw new ForbiddenException(`VLT meter ${serialNumber} is registered to another organization`);
    if (at < meter.calibratedAt || at > meter.calibrationValidUntil) {
      throw new BadRequestException(`VLT meter ${serialNumber} calibration is not valid on ${at.toISOString().slice(0, 10)} (calibrated ${meter.calibratedAt.toISOString().slice(0, 10)}, valid until ${meter.calibrationValidUntil.toISOString().slice(0, 10)}) — recalibrate the meter`);
    }
    return meter;
  }
}

@ApiTags('vlt-meters')
@ApiBearerAuth()
@Controller('meters')
export class MetersController {
  constructor(private readonly meters: MetersService) {}

  @Roles(Role.TINT_INSTALLER, Role.INSPECTION_STATION, Role.TRAFFIC_POLICE, Role.POLICE_SUPERVISOR, Role.MOL_REVIEWER)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('organizationId') organizationId?: string) {
    return this.meters.list(u, organizationId);
  }

  /** Organizations that may hold VLT meters (for the Ministry's register form). */
  @Roles(Role.MOL_REVIEWER)
  @Get('organizations')
  organizations() {
    return this.meters.measuringOrganizations();
  }

  @Roles(Role.TINT_INSTALLER, Role.INSPECTION_STATION, Role.POLICE_SUPERVISOR, Role.MOL_REVIEWER)
  @Post()
  register(@Body() dto: RegisterMeterDto, @CurrentUser() u: AuthUser) {
    return this.meters.register(dto, u);
  }

  @Roles(Role.TINT_INSTALLER, Role.INSPECTION_STATION, Role.POLICE_SUPERVISOR, Role.MOL_REVIEWER)
  @Post(':serial/status')
  status(@Param('serial') serial: string, @Body() dto: MeterStatusDto, @CurrentUser() u: AuthUser) {
    return this.meters.setActive(serial, dto.active, u);
  }
}

@Module({ controllers: [MetersController], providers: [MetersService], exports: [MetersService] })
export class MetersModule {}
