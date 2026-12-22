import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LicenceEventType, LicenceStatus, Prisma, Role } from '@prisma/client';
import { OFFENCES, OFFLINE_SYNC_MAX_DAYS, PENALTY_SUSPENSION_POINTS, PENALTY_WINDOW_MONTHS, pointsInWindow } from '@dms/shared';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles, userHas } from '../common/auth';
import { NotificationsService } from '../common/notifications.service';
import { LicencesModule } from '../licences/licences.module';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePlate } from '../vehicles/vehicles.module';

export class RecordOffenceDto {
  /** Licence number of the driver, or their NDIN. */
  @IsString() driver!: string;
  @IsIn(Object.keys(OFFENCES)) offenceCode!: string;
  @IsOptional() @IsString() @MinLength(3) description?: string;
  /** Only for OTHER: points set by the officer within the regulation. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) points?: number;
  @IsOptional() @IsString() plateNumber?: string;
  @IsString() place!: string;
  /** Device-generated UUID: an offline record synced twice is stored once. */
  @IsOptional() @IsUUID() clientRef?: string;
  /** When the offence was recorded on the device (offline capture); defaults to now. */
  @IsOptional() @IsDateString() recordedAt?: string;
}

/**
 * Time of an offline capture: not in the future (5 minutes clock tolerance) and not older than
 * OFFLINE_SYNC_MAX_DAYS.
 */
export function offlineCaptureTime(recordedAt?: string): Date {
  const now = new Date();
  if (!recordedAt) return now;
  const at = new Date(recordedAt);
  if (at.getTime() > now.getTime() + 5 * 60_000) throw new BadRequestException('recordedAt cannot be in the future');
  if (now.getTime() - at.getTime() > OFFLINE_SYNC_MAX_DAYS * 864e5) throw new BadRequestException(`Offline records must be synced within ${OFFLINE_SYNC_MAX_DAYS} days`);
  return at;
}

export const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export class EnforcementReportQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Part of the place name (area). */
  @IsOptional() @IsString() place?: string;
  /** TINT, OFFENCE (all licence offences) or one offence code. */
  @IsOptional() @IsString() type?: string;
  /** Tint sanction step 1–3. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3) step?: number;
}

export interface OffenceInput {
  driver: string;
  offenceCode: string;
  description?: string;
  points?: number;
  plateNumber?: string;
  place?: string;
  source?: 'POLICE' | 'PENALTY_SYSTEM' | 'TINT';
  tintViolationId?: string;
  at?: Date;
  clientRef?: string;
}

@Injectable()
export class PenaltiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly licences: LicencesService,
    private readonly notifications: NotificationsService,
  ) {}

  private async resolveDriver(ref: string) {
    const key = ref.trim().toUpperCase();
    const d = await this.prisma.driver.findFirst({
      where: { OR: [{ id: ref }, { ndin: key }, { licence: { licenceNumber: key } }], mergedIntoId: null },
      include: { licence: true },
    });
    if (!d) throw new NotFoundException(`No driver with licence number or NDIN ${ref}`);
    return d;
  }

  /**
   * Records an offence against the driver (one penalty record for licence offences and tint
   * violations, §5.6). Reaching the points threshold suspends the licence; a serious offence by a
   * novice driver requires re-testing (§5.4.2). Both take effect immediately for verification.
   */
  async record(input: OffenceInput, actor: AuthUser) {
    const offence = OFFENCES[input.offenceCode];
    if (!offence) throw new BadRequestException(`Unknown offence code ${input.offenceCode}`);
    if (input.offenceCode === 'OTHER' && !input.description) throw new BadRequestException('Describe the offence');
    if (input.clientRef) {
      const dup = await this.duplicate(input.clientRef, actor);
      if (dup) return dup;
    }
    const driver = await this.resolveDriver(input.driver);
    const at = input.at ?? new Date();
    const points = input.offenceCode === 'OTHER' && input.points ? input.points : offence.points;

    let record;
    try {
      record = await this.prisma.penaltyRecord.create({
      data: {
        driverId: driver.id,
        licenceNumber: driver.licence?.licenceNumber,
        plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : undefined,
        offenceCode: input.offenceCode,
        description: input.description ?? offence.description,
        points,
        serious: offence.serious,
        place: input.place,
        officerId: actor.id,
        source: input.source ?? 'POLICE',
        tintViolationId: input.tintViolationId,
        clientRef: input.clientRef,
        at,
      },
    });
    } catch (e) {
      // The same offline record arrived twice at once: return the stored one.
      if (input.clientRef && isUniqueViolation(e)) return (await this.duplicate(input.clientRef, actor))!;
      throw e;
    }

    const history = await this.prisma.penaltyRecord.findMany({ where: { driverId: driver.id }, select: { points: true, at: true } });
    const total = pointsInWindow(history, at);
    const consequences: string[] = [];
    const licence = driver.licence;

    if (licence && licence.status === LicenceStatus.ACTIVE) {
      await this.prisma.licenceEvent.create({ data: { licenceId: licence.id, type: LicenceEventType.PENALTY, actorId: actor.id, reason: `${input.offenceCode}: ${points} points`, data: { penaltyId: record.id, total } } });

      if (offence.serious && licence.noviceUntil && licence.noviceUntil > at && !licence.retestRequired) {
        await this.prisma.licence.update({ where: { id: licence.id }, data: { retestRequired: true, retestReason: `Serious offence during novice period: ${offence.description}` } });
        await this.prisma.licenceEvent.create({ data: { licenceId: licence.id, type: LicenceEventType.RETEST_REQUIRED, actorId: actor.id, reason: offence.description } });
        consequences.push('Novice driver: written and practical re-test required');
      }
      if (total >= PENALTY_SUSPENSION_POINTS) {
        await this.licences.changeStatus(licence.id, LicenceStatus.SUSPENDED, { reason: `${total} penalty points in ${PENALTY_WINDOW_MONTHS} months (threshold ${PENALTY_SUSPENSION_POINTS})` }, actor);
        consequences.push(`Licence suspended: ${total} points reached the ${PENALTY_SUSPENSION_POINTS}-point threshold`);
      }
    }
    await this.notifications.notify(
      'penalty.recorded',
      { name: driver.fullName, phone: driver.phone, email: driver.email },
      { description: record.description, points, total, months: PENALTY_WINDOW_MONTHS },
      { entity: 'PenaltyRecord', entityId: record.id },
    );
    return { record, totalPoints: total, threshold: PENALTY_SUSPENSION_POINTS, consequences, duplicate: false };
  }

  /** A repeat of an already-synced offline record returns the stored record instead of a second offence. */
  private async duplicate(clientRef: string, actor: AuthUser) {
    const record = await this.prisma.penaltyRecord.findUnique({ where: { clientRef } });
    if (!record) return null;
    if (record.officerId && record.officerId !== actor.id) throw new BadRequestException('This record reference belongs to another officer');
    const history = await this.prisma.penaltyRecord.findMany({ where: { driverId: record.driverId }, select: { points: true, at: true } });
    return { record, totalPoints: pointsInWindow(history, record.at), threshold: PENALTY_SUSPENSION_POINTS, consequences: [] as string[], duplicate: true };
  }

  /**
   * Police supervisor (E2): violations by area, type and sanction step, with the recent review
   * list. Supervisors see records of officers of their own organization (or region).
   */
  async enforcementReport(actor: AuthUser, q: EnforcementReportQuery) {
    const national = userHas(actor, Role.MOL_REVIEWER);
    let officerIds: string[] | undefined;
    if (!national) {
      const officers = await this.prisma.user.findMany({
        where: actor.organizationId ? { organizationId: actor.organizationId } : { region: actor.region ?? '__none__' },
        select: { id: true },
      });
      officerIds = officers.map((o) => o.id);
    }
    const at: Prisma.DateTimeFilter = {};
    if (q.from) at.gte = new Date(q.from);
    if (q.to) {
      const to = new Date(q.to);
      if (q.to.length <= 10) to.setDate(to.getDate() + 1);
      at.lt = to;
    }
    const place = q.place ? { contains: q.place, mode: 'insensitive' as const } : undefined;
    const wantTint = !q.type || q.type === 'TINT';
    const wantOffences = !q.type || q.type !== 'TINT';
    const offenceCode = q.type && q.type !== 'TINT' && q.type !== 'OFFENCE' ? q.type : undefined;

    const tint = wantTint
      ? await this.prisma.tintViolation.findMany({
          where: { officerId: officerIds ? { in: officerIds } : undefined, at, place, sanctionStep: q.step },
          include: { vehicle: { select: { plateNumber: true } } },
          orderBy: { at: 'desc' },
          take: 2000,
        })
      : [];
    // Tint violations also create a penalty record (source TINT); count them once, as tint.
    const offences = wantOffences && !q.step
      ? await this.prisma.penaltyRecord.findMany({
          where: { officerId: officerIds ? { in: officerIds } : undefined, at, place, offenceCode, source: { not: 'TINT' } },
          include: { driver: { select: { fullName: true, ndin: true } } },
          orderBy: { at: 'desc' },
          take: 2000,
        })
      : [];

    const officerNames = new Map(
      (await this.prisma.user.findMany({ where: { id: { in: [...new Set([...tint.map((t) => t.officerId), ...offences.map((o) => o.officerId).filter((x): x is string => !!x)])] } }, select: { id: true, fullName: true, officerId: true } }))
        .map((u) => [u.id, u.officerId ? `${u.fullName} (${u.officerId})` : u.fullName]),
    );

    const byPlace = new Map<string, { place: string; tint: number; offences: number; total: number }>();
    const bump = (p: string | null | undefined, kind: 'tint' | 'offences') => {
      const key = (p ?? 'Unknown').trim() || 'Unknown';
      const row = byPlace.get(key.toLowerCase()) ?? { place: key, tint: 0, offences: 0, total: 0 };
      row[kind]++;
      row.total++;
      byPlace.set(key.toLowerCase(), row);
    };
    tint.forEach((t) => bump(t.place, 'tint'));
    offences.forEach((o) => bump(o.place, 'offences'));

    const byType = new Map<string, number>();
    if (tint.length) byType.set('TINT', tint.length);
    offences.forEach((o) => byType.set(o.offenceCode, (byType.get(o.offenceCode) ?? 0) + 1));

    const bySanctionStep = [1, 2, 3].map((step) => ({ step, count: tint.filter((t) => t.sanctionStep === step).length }));

    const recent = [
      ...tint.map((t) => ({ kind: 'TINT', id: t.id, at: t.at, place: t.place, plateNumber: t.vehicle.plateNumber, detail: `Tint violation, sanction step ${t.sanctionStep}${t.notes ? ` — ${t.notes}` : ''}`, sanctionStep: t.sanctionStep as number | null, officer: officerNames.get(t.officerId) ?? null })),
      ...offences.map((o) => ({ kind: 'OFFENCE', id: o.id, at: o.at, place: o.place, plateNumber: o.plateNumber, detail: `${o.offenceCode}: ${o.description} (${o.points} pts) — ${o.driver.fullName}`, sanctionStep: null, officer: o.officerId ? officerNames.get(o.officerId) ?? null : null })),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, 100);

    return {
      scope: national ? 'national' : actor.organizationId ? 'organization' : 'region',
      filters: q,
      totals: { tint: tint.length, offences: offences.length, all: tint.length + offences.length },
      byPlace: [...byPlace.values()].sort((a, b) => b.total - a.total),
      byType: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
      bySanctionStep,
      recent,
    };
  }

  async history(ref: string) {
    const driver = await this.resolveDriver(ref);
    const records = await this.prisma.penaltyRecord.findMany({ where: { driverId: driver.id }, orderBy: { at: 'desc' } });
    return {
      driver: { id: driver.id, ndin: driver.ndin, fullName: driver.fullName, licenceNumber: driver.licence?.licenceNumber, licenceStatus: driver.licence?.status, retestRequired: driver.licence?.retestRequired ?? false },
      totalPoints: pointsInWindow(records),
      threshold: PENALTY_SUSPENSION_POINTS,
      windowMonths: PENALTY_WINDOW_MONTHS,
      records,
    };
  }

  recent(region?: string) {
    return this.prisma.penaltyRecord.findMany({
      where: region ? { driver: { region } } : undefined,
      include: { driver: { select: { ndin: true, fullName: true } } },
      orderBy: { at: 'desc' },
      take: 100,
    });
  }
}

@ApiTags('penalties')
@ApiBearerAuth()
@Controller('penalties')
export class PenaltiesController {
  constructor(private readonly penalties: PenaltiesService) {}

  @Get('offences')
  offences() {
    return { offences: OFFENCES, threshold: PENALTY_SUSPENSION_POINTS, windowMonths: PENALTY_WINDOW_MONTHS };
  }

  @Roles(Role.TRAFFIC_POLICE)
  @Post()
  record(@Body() dto: RecordOffenceDto, @CurrentUser() u: AuthUser) {
    const { recordedAt, ...rest } = dto;
    return this.penalties.record({ ...rest, at: offlineCaptureTime(recordedAt), source: 'POLICE' }, u);
  }

  /** Police supervisor report (E2): by area, type and sanction step, with filters. */
  @Roles(Role.POLICE_SUPERVISOR, Role.MOL_REVIEWER)
  @Get('report')
  report(@CurrentUser() u: AuthUser, @Query() q: EnforcementReportQuery) {
    return this.penalties.enforcementReport(u, q);
  }

  @Roles(Role.TRAFFIC_POLICE, Role.POLICE_SUPERVISOR, Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('driver') driver?: string) {
    if (driver) return this.penalties.history(driver);
    return this.penalties.recent(u.role === Role.MOL_REVIEWER || u.role === Role.MOL_ADMIN ? undefined : u.region ?? undefined);
  }
}

@Module({ imports: [LicencesModule], controllers: [PenaltiesController], providers: [PenaltiesService], exports: [PenaltiesService] })
export class PenaltiesModule {}
