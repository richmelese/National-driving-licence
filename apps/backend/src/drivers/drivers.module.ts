import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IdentityVerification, Role, Sex } from '@prisma/client';
import { IsDateString, IsEnum, IsIn, IsOptional, IsString, Length, Matches, MinLength } from 'class-validator';
import { EDUCATION_LEVELS } from '@dms/shared';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { DataCryptoService } from '../common/data-crypto.service';
import { NumberingService } from '../common/numbering.service';
import { FaydaKyc, FaydaService } from '../integrations/integrations.module';
import { PrismaService } from '../prisma/prisma.service';

export class FaydaOtpDto {
  @IsString() @Matches(/^[\d\s-]{12,24}$/, { message: 'Enter the 16-digit Fayda number' }) faydaNumber!: string;
}

export class FaydaVerifyDto {
  @IsString() transactionId!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'The code has 6 digits' }) otp!: string;
}

export class RegisterDriverDto {
  /** Fayda number. Required unless identityVerification is MANUAL_EXCEPTION or a faydaToken is given. */
  @IsOptional() @IsString() faydaNumber?: string;
  /** Token from POST /drivers/fayda/verify: name, sex, date of birth, phone and region then come from Fayda. */
  @IsOptional() @IsString() faydaToken?: string;
  /** Second contact number typed by the officer (not from Fayda). */
  @IsOptional() @Matches(/^\+?[\d\s-]{9,16}$/, { message: 'Alternative phone: 9 to 16 digits' }) alternatePhone?: string;
  @IsOptional() @IsEnum(IdentityVerification) identityVerification?: IdentityVerification;
  /** Passport / diplomatic ID for manual-exception identities. */
  @IsOptional() @IsString() alternateIdNumber?: string;
  @IsOptional() @IsString() @Length(2, 120) fullName?: string;
  @IsOptional() @IsString() fullNameAm?: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsEnum(Sex) sex?: Sex;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsIn(EDUCATION_LEVELS) educationLevel?: string;
}

export class UpdateDriverDto {
  /** Empty string clears it. */
  @IsOptional() @Matches(/^(\+?[\d\s-]{9,16})?$/, { message: 'Alternative phone: 9 to 16 digits' }) alternatePhone?: string;
  @IsOptional() @IsString() @Length(2, 120) fullName?: string;
  @IsOptional() @IsString() fullNameAm?: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsIn(EDUCATION_LEVELS) educationLevel?: string;
  /** Required to change name or date of birth of a Fayda-verified identity. */
  @IsOptional() @IsString() faydaNumber?: string;
}

export class MergeDriversDto {
  /** The record that remains. */
  @IsString() primaryId!: string;
  /** The duplicate whose history moves to the primary record. */
  @IsString() duplicateId!: string;
  @IsString() @MinLength(10) reason!: string;
}

const DRIVER_SUMMARY = {
  id: true,
  ndin: true,
  faydaLast4: true,
  identityVerification: true,
  fullName: true,
  fullNameAm: true,
  dateOfBirth: true,
  sex: true,
  phone: true,
  region: true,
  createdAt: true,
};

@Injectable()
export class DriversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly crypto: DataCryptoService,
    private readonly fayda: FaydaService,
    private readonly audit: AuditService,
    private readonly jwt: JwtService,
  ) {}

  /** Fayda eKYC step 1: a one-time code goes to the phone registered with the ID. */
  async faydaOtp(dto: FaydaOtpDto) {
    const r = await this.fayda.requestOtp(dto.faydaNumber);
    return this.fayda.mock ? r : { ...r, devOtp: undefined };
  }

  /**
   * Fayda eKYC step 2: the holder's code releases their data. Returns the data for the form and a
   * signed 15-minute token; registration takes the identity fields from the token, not the form.
   */
  async faydaVerify(dto: FaydaVerifyDto, actor: AuthUser) {
    const { digits, kyc } = await this.fayda.confirmOtp(dto.transactionId, dto.otp);
    const faydaRefHash = this.crypto.hashFayda(digits);
    const existing = await this.prisma.driver.findUnique({ where: { faydaRefHash }, select: { id: true, ndin: true, fullName: true, mergedIntoId: true } });
    await this.audit.log({ actor, action: 'FAYDA_EKYC', entity: 'Driver', entityId: existing?.id, details: { last4: digits.slice(-4), existing: !!existing } });
    const faydaToken = await this.jwt.signAsync({ purpose: 'fayda-kyc', fin: this.crypto.encrypt(digits), kyc, by: actor.id }, { expiresIn: '15m' });
    return { faydaToken, faydaLast4: digits.slice(-4), identity: kyc, existingDriver: existing && !existing.mergedIntoId ? { id: existing.id, ndin: existing.ndin, fullName: existing.fullName } : null };
  }

  private async readFaydaToken(token: string, actor: AuthUser): Promise<{ digits: string; kyc: FaydaKyc }> {
    try {
      const p = await this.jwt.verifyAsync(token);
      if (p.purpose !== 'fayda-kyc' || p.by !== actor.id) throw new Error();
      return { digits: this.crypto.decrypt(p.fin), kyc: p.kyc };
    } catch {
      throw new BadRequestException('The Fayda verification has expired. Verify the number again.');
    }
  }

  /** Updates contact and demographic data; identity fields need Fayda re-verification. */
  async update(id: string, dto: UpdateDriverDto, actor: AuthUser) {
    const d = await this.prisma.driver.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Driver not found');
    if (d.mergedIntoId) throw new BadRequestException('This record was merged and is read-only');
    const { faydaNumber, ...data } = dto;
    const identityChange = (dto.fullName && dto.fullName !== d.fullName) || (dto.dateOfBirth && new Date(dto.dateOfBirth).getTime() !== d.dateOfBirth.getTime());
    if (identityChange && d.identityVerification === IdentityVerification.FAYDA) {
      if (!faydaNumber || this.crypto.hashFayda(faydaNumber) !== d.faydaRefHash) throw new BadRequestException('Changing name or date of birth requires Fayda re-verification of the same person');
      const r = await this.fayda.verify(faydaNumber, { fullName: dto.fullName ?? d.fullName, dateOfBirth: dto.dateOfBirth ?? d.dateOfBirth.toISOString() });
      if (!r.verified) throw new BadRequestException(`Fayda verification failed: ${r.reason ?? 'not verified'}`);
    }
    void this.audit.log({ actor, action: 'DRIVER_UPDATE', entity: 'Driver', entityId: id, details: { before: { fullName: d.fullName, dateOfBirth: d.dateOfBirth.toISOString(), phone: d.phone, region: d.region } } });
    return this.prisma.driver.update({ where: { id }, data: { ...data, dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined }, select: DRIVER_SUMMARY });
  }

  /**
   * Merges a duplicate registration into the primary record (one person, one NDIN). All history moves
   * to the primary; the duplicate keeps its NDIN as a pointer and becomes read-only.
   */
  async merge(dto: MergeDriversDto, actor: AuthUser) {
    if (dto.primaryId === dto.duplicateId) throw new BadRequestException('Choose two different records');
    const [p, d] = await Promise.all([
      this.prisma.driver.findUnique({ where: { id: dto.primaryId }, include: { licence: true } }),
      this.prisma.driver.findUnique({ where: { id: dto.duplicateId }, include: { licence: true } }),
    ]);
    if (!p || !d) throw new NotFoundException('Driver not found');
    if (p.mergedIntoId || d.mergedIntoId) throw new BadRequestException('One of the records was already merged');
    if (p.licence && d.licence) throw new ConflictException(`Both records hold a licence (${p.licence.licenceNumber}, ${d.licence.licenceNumber}). Revoke the duplicate card first, then merge.`);
    if (p.faydaRefHash && d.faydaRefHash && p.faydaRefHash !== d.faydaRefHash) throw new ConflictException('The records are linked to different Fayda identities; they are different people');

    await this.prisma.$transaction(async (tx) => {
      const move = { where: { driverId: d.id }, data: { driverId: p.id } };
      await tx.trainingRecord.updateMany(move);
      await tx.learnerPermit.updateMany(move);
      await tx.testResult.updateMany(move);
      await tx.medicalResult.updateMany(move);
      await tx.legacyLicence.updateMany(move);
      await tx.penaltyRecord.updateMany(move);
      await tx.foreignLicence.updateMany(move);
      await tx.internationalDrivingPermit.updateMany(move);
      await tx.writtenTestSession.updateMany(move);
      await tx.tintPermit.updateMany({ where: { holderId: d.id }, data: { holderId: p.id } });
      const named = await tx.tintPermitDriver.findMany({ where: { driverId: d.id } });
      for (const n of named) {
        await tx.tintPermitDriver.delete({ where: { permitId_driverId: { permitId: n.permitId, driverId: d.id } } });
        await tx.tintPermitDriver.upsert({ where: { permitId_driverId: { permitId: n.permitId, driverId: p.id } }, create: { permitId: n.permitId, driverId: p.id }, update: {} });
      }
      if (d.licence) await tx.licence.update({ where: { id: d.licence.id }, data: { driverId: p.id } });
      const fayda = !p.faydaRefHash && d.faydaRefHash ? { faydaRefHash: d.faydaRefHash, faydaLast4: d.faydaLast4, identityVerification: IdentityVerification.FAYDA } : {};
      await tx.driver.update({ where: { id: d.id }, data: { mergedIntoId: p.id, faydaRefHash: null } });
      await tx.driver.update({ where: { id: p.id }, data: { ...fayda, phone: p.phone ?? d.phone, fullNameAm: p.fullNameAm ?? d.fullNameAm } });
    });
    void this.audit.log({ actor, action: 'DRIVER_MERGE', entity: 'Driver', entityId: p.id, details: { duplicate: d.ndin, primary: p.ndin, reason: dto.reason } });
    return this.get(p.id);
  }

  /** One person, one national driver identity (§5.3, §5.7). */
  async register(dto: RegisterDriverDto, actor: AuthUser) {
    const mode = dto.identityVerification ?? IdentityVerification.FAYDA;
    let faydaRefHash: string | undefined;
    let faydaLast4: string | undefined;
    let kycAt: Date | undefined;

    if (mode === IdentityVerification.FAYDA && dto.faydaToken) {
      // eKYC: the identity fields are the ones Fayda released, never what was typed.
      const { digits, kyc } = await this.readFaydaToken(dto.faydaToken, actor);
      Object.assign(dto, { fullName: kyc.fullName, fullNameAm: kyc.fullNameAm ?? dto.fullNameAm, sex: kyc.sex, dateOfBirth: kyc.dateOfBirth, phone: kyc.phone ?? dto.phone, region: kyc.region ?? dto.region });
      faydaRefHash = this.crypto.hashFayda(digits);
      faydaLast4 = digits.slice(-4);
      kycAt = new Date();
    } else if (mode === IdentityVerification.FAYDA) {
      if (!dto.faydaNumber) throw new BadRequestException('Verify the Fayda number with the one-time code first');
      if (!dto.fullName || !dto.dateOfBirth) throw new BadRequestException('fullName and dateOfBirth are required');
      const result = await this.fayda.verify(dto.faydaNumber, { fullName: dto.fullName, dateOfBirth: dto.dateOfBirth });
      if (!result.verified) throw new BadRequestException(`Fayda verification failed: ${result.reason ?? 'not verified'}`);
      faydaRefHash = this.crypto.hashFayda(dto.faydaNumber);
      faydaLast4 = dto.faydaNumber.replace(/\D/g, '').slice(-4);
    } else {
      if (!dto.alternateIdNumber) throw new BadRequestException('alternateIdNumber is required for a manual identity exception');
      if (actor.role !== Role.LICENSING_OFFICER && actor.role !== Role.MOL_ADMIN && actor.role !== Role.REGIONAL_SCREENER) {
        throw new BadRequestException('Manual identity exceptions must be recorded by a licensing or screening officer');
      }
    }
    if (!dto.fullName || !dto.dateOfBirth || !dto.sex) throw new BadRequestException('Full name, date of birth and sex are required');
    if (faydaRefHash) {
      const existing = await this.prisma.driver.findUnique({ where: { faydaRefHash }, select: { ndin: true } });
      if (existing) throw new ConflictException({ message: 'This person is already registered', ndin: existing.ndin });
    }

    const possibleDuplicates = await this.prisma.driver.findMany({
      where: { fullName: { equals: dto.fullName, mode: 'insensitive' }, dateOfBirth: new Date(dto.dateOfBirth), mergedIntoId: null },
      select: { ndin: true, faydaLast4: true },
    });

    const driver = await this.prisma.driver.create({
      data: {
        ndin: await this.numbering.ndin(),
        faydaRefHash,
        faydaLast4,
        identityVerification: mode,
        alternateIdNumber: dto.alternateIdNumber,
        fullName: dto.fullName,
        fullNameAm: dto.fullNameAm,
        dateOfBirth: new Date(dto.dateOfBirth),
        sex: dto.sex,
        phone: dto.phone,
        alternatePhone: dto.alternatePhone,
        faydaKycAt: kycAt,
        region: dto.region ?? actor.region ?? undefined,
        educationLevel: dto.educationLevel,
      },
      select: DRIVER_SUMMARY,
    });
    return { ...driver, possibleDuplicates };
  }

  search(q: string) {
    const term = q.trim();
    const or: object[] = [
      { ndin: term.toUpperCase() },
      { fullName: { contains: term, mode: 'insensitive' } },
      { licence: { licenceNumber: term.toUpperCase() } },
    ];
    if (/^\d{12}$|^\d{16}$/.test(term.replace(/\D/g, ''))) or.push({ faydaRefHash: this.crypto.hashFayda(term) });
    return this.prisma.driver.findMany({
      where: { OR: or, mergedIntoId: null },
      select: { ...DRIVER_SUMMARY, licence: { select: { licenceNumber: true, status: true } } },
      take: 50,
    });
  }

  list(skip = 0, take = 50) {
    return this.prisma.driver.findMany({
      where: { mergedIntoId: null },
      select: { ...DRIVER_SUMMARY, licence: { select: { licenceNumber: true, status: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: Math.min(take, 200),
    });
  }

  async get(id: string) {
    const d = await this.prisma.driver.findFirst({
      where: { OR: [{ id }, { ndin: id.toUpperCase() }] },
      select: {
        ...DRIVER_SUMMARY,
        alternatePhone: true,
        faydaKycAt: true,
        educationLevel: true,
        mergedIntoId: true,
        penalties: { orderBy: { at: 'desc' }, take: 20 },
        foreignLicences: true,
        idps: true,
        licence: { include: { categories: true, events: { orderBy: { at: 'desc' }, take: 50 } } },
        trainings: true,
        learnerPermits: true,
        tests: { orderBy: { takenAt: 'desc' } },
        medicals: { select: { id: true, healthGroup: true, fit: true, codes: true, examinedAt: true, validUntil: true }, orderBy: { examinedAt: 'desc' } },
        legacyLicences: true,
        heldPermits: { select: { id: true, applicationNumber: true, permitNumber: true, type: true, status: true, expiresAt: true } },
      },
    });
    if (!d) throw new NotFoundException('Driver not found');
    return d;
  }
}

@ApiTags('drivers')
@ApiBearerAuth()
@Controller('drivers')
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  /** Fayda eKYC: send the one-time code to the ID holder's registered phone. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER, Role.TRAINING_INSTITUTION)
  @Post('fayda/otp')
  faydaOtp(@Body() dto: FaydaOtpDto) {
    return this.drivers.faydaOtp(dto);
  }

  /** Fayda eKYC: the holder's code releases name, sex, date of birth, phone and region. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER, Role.TRAINING_INSTITUTION)
  @Post('fayda/verify')
  faydaVerify(@Body() dto: FaydaVerifyDto, @CurrentUser() user: AuthUser) {
    return this.drivers.faydaVerify(dto, user);
  }

  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER, Role.TRAINING_INSTITUTION)
  @Post()
  register(@Body() dto: RegisterDriverDto, @CurrentUser() user: AuthUser) {
    return this.drivers.register(dto, user);
  }

  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER, Role.MOL_REVIEWER, Role.TRAINING_INSTITUTION, Role.EXAMINER, Role.HEALTH_FACILITY, Role.TRAFFIC_POLICE, Role.LICENSING_APPROVER, Role.CARD_PRINTER, Role.LEGACY_OFFICER, Role.REGIONAL_SUPERVISOR, Role.LICENSING_SUPERVISOR, Role.TEST_CENTRE_MANAGER, Role.INVIGILATOR)
  @Get()
  list(@Query('q') q?: string, @Query('skip') skip?: string, @Query('take') take?: string) {
    return q ? this.drivers.search(q) : this.drivers.list(Number(skip) || 0, Number(take) || 50);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Post('merge')
  merge(@Body() dto: MergeDriversDto, @CurrentUser() user: AuthUser) {
    return this.drivers.merge(dto, user);
  }

  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDriverDto, @CurrentUser() user: AuthUser) {
    return this.drivers.update(id, dto, user);
  }

  @Roles(Role.LICENSING_OFFICER, Role.REGIONAL_SCREENER, Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.TRAINING_INSTITUTION, Role.EXAMINER, Role.HEALTH_FACILITY, Role.LICENSING_APPROVER, Role.CARD_PRINTER, Role.LEGACY_OFFICER, Role.REGIONAL_SUPERVISOR, Role.LICENSING_SUPERVISOR, Role.TEST_CENTRE_MANAGER, Role.INVIGILATOR)
  @Get(':id')
  get(@Param('id') id: string) {
    return this.drivers.get(id);
  }
}

@Module({ controllers: [DriversController], providers: [DriversService], exports: [DriversService] })
export class DriversModule {}
