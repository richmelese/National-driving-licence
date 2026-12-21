import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LicenceEventType, LicenceStatus, Role } from '@prisma/client';
import { OFFENCES, PENALTY_SUSPENSION_POINTS, PENALTY_WINDOW_MONTHS, pointsInWindow } from '@dms/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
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
    const driver = await this.resolveDriver(input.driver);
    const at = input.at ?? new Date();
    const points = input.offenceCode === 'OTHER' && input.points ? input.points : offence.points;

    const record = await this.prisma.penaltyRecord.create({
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
        at,
      },
    });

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
    await this.notifications.sms(driver.phone, `Offence recorded: ${record.description} (${points} points). Total in ${PENALTY_WINDOW_MONTHS} months: ${total}.`, { entity: 'PenaltyRecord', entityId: record.id });
    return { record, totalPoints: total, threshold: PENALTY_SUSPENSION_POINTS, consequences };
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
    return this.penalties.record({ ...dto, source: 'POLICE' }, u);
  }

  @Roles(Role.TRAFFIC_POLICE, Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('driver') driver?: string) {
    if (driver) return this.penalties.history(driver);
    return this.penalties.recent(u.role === Role.MOL_REVIEWER || u.role === Role.MOL_ADMIN ? undefined : u.region ?? undefined);
  }
}

@Module({ imports: [LicencesModule], controllers: [PenaltiesController], providers: [PenaltiesService], exports: [PenaltiesService] })
export class PenaltiesModule {}
