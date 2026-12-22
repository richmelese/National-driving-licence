import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { IsDateString, Matches } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { AuditService } from '../common/audit';
import { DataCryptoService } from '../common/data-crypto.service';
import { PrismaService } from '../prisma/prisma.service';

class LinkDriverDto {
  /** Fayda (national ID) number: 12 to 16 digits, spaces allowed. */
  @Matches(/^[\d ]{12,20}$/, { message: 'Enter the Fayda number as printed on your ID' }) faydaNumber!: string;
  @IsDateString() dateOfBirth!: string;
}

const sameDay = (a: Date, b: Date) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

/**
 * P1 applicant self-service (portal specification §4): link the account to one driver record
 * (proved with Fayda number + date of birth), then see licences, applications, bookings,
 * conversions, penalties and complaints in one place.
 */
@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: DataCryptoService,
    private readonly audit: AuditService,
  ) {}

  async link(user: AuthUser, dto: LinkDriverDto) {
    const me = await this.prisma.user.findUnique({ where: { id: user.id }, select: { driverId: true } });
    if (me?.driverId) throw new ConflictException('Your account is already linked to a driver record. Contact the licensing authority to change it.');
    const driver = await this.prisma.driver.findUnique({ where: { faydaRefHash: this.crypto.hashFayda(dto.faydaNumber) } });
    // One message for every mismatch, so the form cannot be used to probe which Fayda numbers exist.
    const mismatch = new BadRequestException('No driver record matches this Fayda number and date of birth. If you have never been registered, visit a licensing office.');
    if (!driver || driver.mergedIntoId || !sameDay(driver.dateOfBirth, new Date(dto.dateOfBirth))) {
      await this.audit.log({ actor: user, action: 'ME_LINK_FAILED', entity: 'User', entityId: user.id });
      throw mismatch;
    }
    const taken = await this.prisma.user.findUnique({ where: { driverId: driver.id }, select: { id: true } });
    if (taken) throw new ConflictException('This driver record is already linked to another account. Contact the licensing authority.');
    await this.prisma.user.update({ where: { id: user.id }, data: { driverId: driver.id } });
    await this.audit.log({ actor: user, action: 'ME_LINK_DRIVER', entity: 'Driver', entityId: driver.id });
    return { linked: true, ndin: driver.ndin, fullName: driver.fullName };
  }

  async overview(user: AuthUser) {
    const me = await this.prisma.user.findUnique({ where: { id: user.id }, select: { driverId: true } });
    const complaints = await this.prisma.complaint.findMany({
      where: { createdById: user.id },
      select: { id: true, number: true, module: true, status: true, level: true, dueAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    if (!me?.driverId) return { linked: false, complaints };
    const driverId = me.driverId;
    const since = new Date(Date.now() - 2 * 365 * 864e5);
    const [driver, licence, applications, bookings, legacy, learnerPermits, penalties, tintPermits] = await Promise.all([
      this.prisma.driver.findUnique({
        where: { id: driverId },
        select: { id: true, ndin: true, fullName: true, fullNameAm: true, dateOfBirth: true, sex: true, phone: true, region: true, faydaLast4: true, educationLevel: true },
      }),
      this.prisma.licence.findUnique({
        where: { driverId },
        select: { id: true, licenceNumber: true, status: true, region: true, firstIssuedAt: true, noviceUntil: true, retestRequired: true, cardVersion: true, categories: true },
      }),
      this.prisma.licenceApplication.findMany({
        where: { driverId },
        select: { id: true, applicationNumber: true, type: true, status: true, categories: true, feeAmount: true, paidAt: true, rejectedReason: true, createdAt: true, approvedAt: true, printedAt: true, collectedAt: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.testBooking.findMany({
        where: { driverId },
        select: { id: true, category: true, status: true, createdAt: true, session: { select: { id: true, type: true, startsAt: true, testCentreId: true, room: true, language: true } } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.legacyLicence.findMany({
        where: { driverId },
        select: { id: true, legacyNumber: true, legacyCategory: true, status: true, scheduleYear: true, appointmentAt: true, appointmentSlotId: true, graceUntil: true, convertedAt: true, expiresAt: true },
      }),
      this.prisma.learnerPermit.findMany({ where: { driverId, expiresAt: { gte: new Date() } } }),
      this.prisma.penaltyRecord.findMany({
        where: { driverId, at: { gte: since } },
        select: { id: true, offenceCode: true, description: true, points: true, serious: true, at: true },
        orderBy: { at: 'desc' },
      }),
      this.prisma.tintPermit.findMany({ where: { holderId: driverId }, select: { id: true, permitNumber: true, status: true, expiresAt: true }, take: 20 }),
    ]);
    const centres = await this.prisma.organization.findMany({
      where: { id: { in: [...new Set(bookings.map((b) => b.session.testCentreId))] } },
      select: { id: true, name: true, region: true },
    });
    return {
      linked: true,
      driver,
      licence,
      applications,
      bookings: bookings.map((b) => ({ ...b, testCentre: centres.find((c) => c.id === b.session.testCentreId) ?? null })),
      legacy,
      learnerPermits,
      penalties: { last2Years: penalties.reduce((a, p) => a + p.points, 0), records: penalties },
      tintPermits,
      complaints,
    };
  }
}

@ApiTags('self-service')
@ApiBearerAuth()
@Roles(Role.APPLICANT)
@Controller('me')
export class MeController {
  constructor(private readonly me: MeService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.me.overview(user);
  }

  /** Strict limit: 5 tries a minute, so the form cannot be used to guess identities. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('link-driver')
  link(@CurrentUser() user: AuthUser, @Body() dto: LinkDriverDto) {
    return this.me.link(user, dto);
  }
}

@Module({ controllers: [MeController], providers: [MeService] })
export class MeModule {}
