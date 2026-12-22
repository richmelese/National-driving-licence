import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role, TintStatus, VehicleUse } from '@prisma/client';
import { GLASS_POSITIONS } from '@dms/shared';
import { IsBoolean, IsDateString, IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class UpsertVehicleDto {
  @IsString() plateNumber!: string;
  @IsString() chassisNumber!: string;
  @IsString() engineNumber!: string;
  @IsString() ownerName!: string;
  @IsEnum(VehicleUse) use!: VehicleUse;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsDateString() boloValidUntil?: string;
  @IsOptional() @IsBoolean() tintExempt?: boolean;
}

class UpdateVehicleDto {
  @IsOptional() @IsString() ownerName?: string;
  @IsOptional() @IsEnum(VehicleUse) use?: VehicleUse;
  @IsOptional() @IsDateString() boloValidUntil?: string;
  @IsOptional() @IsBoolean() tintExempt?: boolean;
}

class PoliceExemptionDto {
  @IsBoolean() exempt!: boolean;
  /** Police commission decision reference. */
  @IsString() @MinLength(3) decisionRef!: string;
}

export const ACTIVE_TINT_STATUSES: TintStatus[] = [TintStatus.ACTIVE];
export const OPEN_TINT_STATUSES: TintStatus[] = [
  TintStatus.RETURNED_FOR_CORRECTION,
  TintStatus.AWAITING_MEDICAL_BOARD,
  TintStatus.PENDING_SCREENING,
  TintStatus.PENDING_REVIEW,
  TintStatus.PENDING_DECISION,
  TintStatus.AWAITING_PAYMENT,
  TintStatus.AWAITING_MEASUREMENT,
  TintStatus.ACTIVE,
];

export function normalizePlate(p: string) {
  return p.trim().toUpperCase().replace(/\s+/g, '');
}

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Police vehicles exempted by the police commissions (§4 Module 2). */
  async policeExemption(plate: string, dto: PoliceExemptionDto, actor: AuthUser) {
    const v = await this.byPlate(plate);
    if (v.use !== 'POLICE') throw new BadRequestException('Only police vehicles can be exempted by a police commission');
    void this.audit.log({ actor, action: 'POLICE_TINT_EXEMPTION', entity: 'Vehicle', entityId: v.plateNumber, details: { exempt: dto.exempt, decisionRef: dto.decisionRef } });
    return this.prisma.vehicle.update({ where: { id: v.id }, data: { tintExempt: dto.exempt } });
  }

  async byPlate(plate: string) {
    const v = await this.prisma.vehicle.findUnique({ where: { plateNumber: normalizePlate(plate) } });
    if (!v) throw new NotFoundException(`Vehicle ${plate} not found in the vehicle registration reference`);
    return v;
  }

  upsert(dto: UpsertVehicleDto) {
    const data = { ...dto, plateNumber: normalizePlate(dto.plateNumber), boloValidUntil: dto.boloValidUntil ? new Date(dto.boloValidUntil) : undefined, syncedAt: new Date() };
    return this.prisma.vehicle.upsert({ where: { plateNumber: data.plateNumber }, create: data, update: data });
  }

  async update(plate: string, dto: UpdateVehicleDto) {
    const v = await this.byPlate(plate);
    return this.prisma.vehicle.update({ where: { id: v.id }, data: { ...dto, boloValidUntil: dto.boloValidUntil ? new Date(dto.boloValidUntil) : undefined } });
  }

  /** Ownership transfer, libre replacement and plate change require any tint permit to be ended first (§5.5.3). */
  async transferClearance(plate: string) {
    const v = await this.byPlate(plate);
    const open = await this.prisma.tintPermit.findFirst({ where: { vehicleId: v.id, status: { in: OPEN_TINT_STATUSES } }, select: { applicationNumber: true, permitNumber: true, status: true } });
    return { plateNumber: v.plateNumber, cleared: !open, blockingPermit: open ?? null };
  }

  /** Annual inspection (ቦሎ) is issued only after glass measurement passes (§5.5.3). */
  async boloClearance(plate: string) {
    const v = await this.byPlate(plate);
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const ms = await this.prisma.vltMeasurement.findMany({ where: { vehicleId: v.id, measuredAt: { gte: since } }, orderBy: { measuredAt: 'desc' } });
    const latest = new Map<string, (typeof ms)[number]>();
    for (const m of ms) if (!latest.has(m.position)) latest.set(m.position, m);
    const missing = v.tintExempt ? [] : GLASS_POSITIONS.filter((p) => !latest.has(p));
    const failed = [...latest.values()].filter((m) => !m.pass);
    return { plateNumber: v.plateNumber, cleared: v.tintExempt || (!missing.length && !failed.length), missingPositions: missing, failed, tintExempt: v.tintExempt };
  }

  list(q?: string) {
    return this.prisma.vehicle.findMany({
      where: q ? { OR: [{ plateNumber: { contains: normalizePlate(q) } }, { chassisNumber: { contains: q.toUpperCase() } }, { ownerName: { contains: q, mode: 'insensitive' } }] } : undefined,
      orderBy: { syncedAt: 'desc' },
      take: 100,
    });
  }
}

@ApiTags('vehicles')
@ApiBearerAuth()
@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Roles(Role.REGIONAL_SCREENER, Role.MOL_REVIEWER, Role.INSPECTION_STATION, Role.TINT_INSTALLER, Role.TRAFFIC_POLICE, Role.APPLICANT, Role.MOFA_PROTOCOL, Role.POLICE_COMMISSION, Role.APPOINTING_INSTITUTION)
  @Get()
  list(@Query('q') q?: string) {
    return this.vehicles.list(q);
  }

  /** Reference sync from the vehicle registration system (or manual entry during the pilot). */
  @Roles(Role.MOL_ADMIN, Role.INSPECTION_STATION)
  @Post()
  upsert(@Body() dto: UpsertVehicleDto) {
    return this.vehicles.upsert(dto);
  }

  @Roles(Role.REGIONAL_SCREENER, Role.MOL_REVIEWER, Role.INSPECTION_STATION, Role.TINT_INSTALLER, Role.TRAFFIC_POLICE, Role.APPLICANT, Role.MOFA_PROTOCOL, Role.POLICE_COMMISSION, Role.APPOINTING_INSTITUTION)
  @Get(':plate')
  get(@Param('plate') plate: string) {
    return this.vehicles.byPlate(plate);
  }

  @Roles(Role.MOL_ADMIN, Role.INSPECTION_STATION)
  @Patch(':plate')
  update(@Param('plate') plate: string, @Body() dto: UpdateVehicleDto) {
    return this.vehicles.update(plate, dto);
  }

  @Roles(Role.POLICE_COMMISSION)
  @Post(':plate/police-exemption')
  exemption(@Param('plate') plate: string, @Body() dto: PoliceExemptionDto, @CurrentUser() u: AuthUser) {
    return this.vehicles.policeExemption(plate, dto, u);
  }

  @Roles(Role.INSPECTION_STATION, Role.REGIONAL_SCREENER)
  @Get(':plate/transfer-clearance')
  transfer(@Param('plate') plate: string) {
    return this.vehicles.transferClearance(plate);
  }

  @Roles(Role.INSPECTION_STATION)
  @Get(':plate/bolo-clearance')
  bolo(@Param('plate') plate: string) {
    return this.vehicles.boloClearance(plate);
  }
}

@Module({ controllers: [VehiclesController], providers: [VehiclesService], exports: [VehiclesService] })
export class VehiclesModule {}
