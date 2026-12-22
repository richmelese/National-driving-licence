import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ForeignLicenceKind, ForeignLicenceStatus, GrantStatus, LicenceEventType, LicenceStatus, Role } from '@prisma/client';
import {
  CATEGORY_DEFINITIONS,
  computeExpiry,
  DEFAULT_FOREIGN_CATEGORY_MAP,
  IDP_VALIDITY_MONTHS,
  LICENCE_CATEGORIES,
  LicenceCategory,
  NOVICE_PERIOD_YEARS,
  VISITOR_VALIDITY_MONTHS,
} from '@dms/shared';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { LICENCE_READERS } from '../licences/licence-access';
import { NumberingService } from '../common/numbering.service';
import { PrismaService } from '../prisma/prisma.service';

class RegisterForeignDto {
  @IsString() driverId!: string;
  @IsString() @MinLength(2) country!: string;
  @IsString() licenceNumber!: string;
  @IsArray() @ArrayMinSize(1) @IsString({ each: true }) foreignCategories!: string[];
  @IsOptional() @IsDateString() issuedAt?: string;
  @IsDateString() expiresAt!: string;
  @IsEnum(ForeignLicenceKind) kind!: ForeignLicenceKind;
  /** Visitors: date of entry into Ethiopia. */
  @IsOptional() @IsDateString() entryDate?: string;
}

class VerifyForeignDto {
  @IsBoolean() verified!: boolean;
  @IsString() @MinLength(3) note!: string;
}

class IssueIdpDto {
  @IsString() driverId!: string;
}

@Injectable()
export class ForeignService {
  constructor(private readonly prisma: PrismaService, private readonly numbering: NumberingService) {}

  /** Foreign categories → national categories: master data for the country first, then the general mapping, then the default table. */
  private async mapCategories(country: string, foreign: string[]) {
    const sources = [`FOREIGN:${country.toUpperCase()}`, 'FOREIGN'];
    const rows = await this.prisma.categoryMapping.findMany({ where: { source: { in: sources } } });
    const out = new Set<string>();
    const unmapped: string[] = [];
    for (const raw of foreign) {
      const code = raw.trim().toUpperCase();
      const row = rows.find((r) => r.source === sources[0] && r.sourceCode === code) ?? rows.find((r) => r.source === sources[1] && r.sourceCode === code);
      const mapped = row ? [row.nationalCategory] : DEFAULT_FOREIGN_CATEGORY_MAP[code];
      if (mapped?.length) mapped.forEach((m) => out.add(m));
      else unmapped.push(code);
    }
    return { mapped: [...out].filter((c) => (LICENCE_CATEGORIES as readonly string[]).includes(c)), unmapped };
  }

  async register(dto: RegisterForeignDto, actor: AuthUser) {
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId } });
    if (!driver) throw new NotFoundException('Driver not found — register the person first (manual identity exception for foreign nationals)');
    const expiresAt = new Date(dto.expiresAt);
    if (expiresAt < new Date()) throw new BadRequestException('The foreign licence has expired');
    const { mapped, unmapped } = await this.mapCategories(dto.country, dto.foreignCategories);
    if (!mapped.length) throw new BadRequestException(`No national category for ${unmapped.join(', ')}; add a category mapping in master data`);

    let visitorValidUntil: Date | undefined;
    if (dto.kind === ForeignLicenceKind.VISITOR) {
      if (!dto.entryDate) throw new BadRequestException('entryDate is required for visitors');
      const v = new Date(dto.entryDate);
      v.setMonth(v.getMonth() + VISITOR_VALIDITY_MONTHS);
      visitorValidUntil = v < expiresAt ? v : expiresAt;
    }
    const rec = await this.prisma.foreignLicence.create({
      data: {
        driverId: driver.id,
        country: dto.country,
        licenceNumber: dto.licenceNumber.toUpperCase(),
        foreignCategories: dto.foreignCategories.map((c) => c.toUpperCase()),
        mappedCategories: mapped,
        issuedAt: dto.issuedAt ? new Date(dto.issuedAt) : undefined,
        expiresAt,
        kind: dto.kind,
        entryDate: dto.entryDate ? new Date(dto.entryDate) : undefined,
        visitorValidUntil,
        createdById: actor.id,
      },
    });
    return { ...rec, unmapped };
  }

  async verify(id: string, dto: VerifyForeignDto) {
    const rec = await this.prisma.foreignLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException();
    if (rec.status !== ForeignLicenceStatus.PENDING) throw new BadRequestException(`Already ${rec.status}`);
    return this.prisma.foreignLicence.update({ where: { id }, data: { status: dto.verified ? ForeignLicenceStatus.VERIFIED : ForeignLicenceStatus.REJECTED, note: dto.note } });
  }

  /** Converts a verified foreign licence into national categories after a valid medical result (same card, §5.4.2). */
  /** Conversion eligibility without side effects: a verified, unexpired conversion record and a valid medical of the right group. */
  async conversionEligibility(id: string) {
    const rec = await this.prisma.foreignLicence.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException('Foreign licence not found');
    const errors: string[] = [];
    if (rec.kind !== ForeignLicenceKind.CONVERSION) errors.push('Visitor records are not converted');
    if (rec.status !== ForeignLicenceStatus.VERIFIED) errors.push(`Only verified foreign licences can be converted (status ${rec.status})`);
    if (rec.expiresAt < new Date()) errors.push('The foreign licence has expired');
    const driver = await this.prisma.driver.findUniqueOrThrow({ where: { id: rec.driverId }, include: { licence: { include: { categories: true } } } });
    if (driver.licence && driver.licence.status !== LicenceStatus.ACTIVE) errors.push(`Licence is ${driver.licence.status}`);

    const cats = new Set(rec.mappedCategories as LicenceCategory[]);
    if ([...cats].some((c) => c.startsWith('C') || c.startsWith('D'))) cats.add('B2');
    const now = new Date();
    const needGroup = cats.size ? Math.max(...[...cats].map((c) => CATEGORY_DEFINITIONS[c].healthGroup)) : 1;
    const medical = await this.prisma.medicalResult.findFirst({ where: { driverId: driver.id, fit: true, validUntil: { gte: now }, healthGroup: { gte: needGroup } }, orderBy: { examinedAt: 'desc' } });
    if (!medical) errors.push(`A valid Health Group ${needGroup} medical result is required before conversion`);
    return { errors, rec, driver, cats, medical, now };
  }

  /** Converts a verified foreign licence into national categories (same card, §5.4.2); called when the FOREIGN_CONVERSION application is approved. */
  async convert(id: string, actor: AuthUser) {
    const { errors, rec, driver, cats, medical, now } = await this.conversionEligibility(id);
    if (errors.length || !medical) throw new BadRequestException(errors);

    return this.prisma.$transaction(async (tx) => {
      let licence = driver.licence;
      if (!licence) {
        const noviceUntil = new Date(rec.issuedAt ?? now);
        noviceUntil.setFullYear(noviceUntil.getFullYear() + NOVICE_PERIOD_YEARS);
        licence = await tx.licence.create({
          data: { licenceNumber: await this.numbering.licenceNumber(), driverId: driver.id, issuingAuthorityId: actor.organizationId, region: actor.region ?? driver.region, noviceUntil, firstIssuedAt: rec.issuedAt ?? now },
          include: { categories: true },
        });
      } else {
        await tx.licence.update({ where: { id: licence.id }, data: { cardVersion: { increment: 1 } } });
      }
      for (const c of cats) {
        const existing = licence.categories.find((g) => g.category === c);
        const expiresAt = computeExpiry(c, driver.dateOfBirth, now);
        const codes = medical.codes;
        if (existing) await tx.licenceCategoryGrant.update({ where: { id: existing.id }, data: { status: GrantStatus.ACTIVE, expiresAt, codes: Array.from(new Set([...existing.codes, ...codes])) } });
        else await tx.licenceCategoryGrant.create({ data: { licenceId: licence.id, category: c, codes, expiresAt } });
      }
      await tx.licenceEvent.create({ data: { licenceId: licence.id, type: LicenceEventType.CONVERTED, actorId: actor.id, data: { foreignLicenceId: rec.id, country: rec.country, categories: [...cats] } } });
      await tx.foreignLicence.update({ where: { id }, data: { status: ForeignLicenceStatus.CONVERTED, convertedAt: now } });
      return tx.licence.findUniqueOrThrow({ where: { id: licence.id }, include: { categories: true } });
    });
  }

  /** Visitor validity check for officers: may this foreign licence be used in Ethiopia today? */
  async visitorCheck(country: string, licenceNumber: string) {
    const rec = await this.prisma.foreignLicence.findUnique({
      where: { country_licenceNumber: { country, licenceNumber: licenceNumber.toUpperCase() } },
      include: { driver: { select: { fullName: true, ndin: true } } },
    });
    if (!rec) return { valid: false, reason: 'Foreign licence not registered' };
    const now = new Date();
    const until = rec.kind === ForeignLicenceKind.VISITOR ? rec.visitorValidUntil : rec.expiresAt;
    const valid = rec.status !== ForeignLicenceStatus.REJECTED && !!until && until > now && rec.status !== ForeignLicenceStatus.CONVERTED;
    return { valid, kind: rec.kind, status: rec.status, validUntil: until, categories: rec.mappedCategories, holder: rec.driver, reason: valid ? undefined : rec.status === ForeignLicenceStatus.CONVERTED ? 'Converted — use the national licence' : 'Visitor validity or licence has expired' };
  }

  list(status?: ForeignLicenceStatus, driverId?: string) {
    return this.prisma.foreignLicence.findMany({ where: { status, driverId }, include: { driver: { select: { ndin: true, fullName: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  // ─────────── International driving permits ───────────

  async issueIdp(dto: IssueIdpDto, actor: AuthUser) {
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId }, include: { licence: { include: { categories: true } } } });
    if (!driver?.licence) throw new BadRequestException('The driver holds no national licence');
    if (driver.licence.status !== LicenceStatus.ACTIVE) throw new BadRequestException(`Licence is ${driver.licence.status}`);
    const now = new Date();
    const active = driver.licence.categories.filter((c) => c.status === GrantStatus.ACTIVE && c.expiresAt > now);
    if (!active.length) throw new BadRequestException('No valid category to include');
    const max = new Date(now);
    max.setMonth(max.getMonth() + IDP_VALIDITY_MONTHS);
    const latest = active.reduce((m, c) => (c.expiresAt > m ? c.expiresAt : m), new Date(0));
    return this.prisma.internationalDrivingPermit.create({
      data: {
        permitNumber: await this.numbering.idpNumber(),
        driverId: driver.id,
        licenceNumber: driver.licence.licenceNumber,
        categories: active.map((c) => c.category),
        expiresAt: latest < max ? latest : max,
        issuedById: actor.id,
      },
    });
  }

  idps(driverId?: string) {
    return this.prisma.internationalDrivingPermit.findMany({ where: { driverId }, include: { driver: { select: { ndin: true, fullName: true } } }, orderBy: { issuedAt: 'desc' }, take: 200 });
  }
}

@ApiTags('foreign-licences')
@ApiBearerAuth()
@Controller('foreign-licences')
export class ForeignController {
  constructor(private readonly foreign: ForeignService) {}

  @Roles(...LICENCE_READERS)
  @Get()
  list(@Query('status') status?: ForeignLicenceStatus, @Query('driverId') driverId?: string) {
    return this.foreign.list(status, driverId);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post()
  register(@Body() dto: RegisterForeignDto, @CurrentUser() u: AuthUser) {
    return this.foreign.register(dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/verify')
  verify(@Param('id') id: string, @Body() dto: VerifyForeignDto) {
    return this.foreign.verify(id, dto);
  }

  /*
   * Conversion is no longer a direct action: L1 opens a FOREIGN_CONVERSION application
   * (POST /applications), L2 approves it and L3 prints the card.
   */

  @Roles(Role.TRAFFIC_POLICE, Role.LICENSING_OFFICER)
  @Get('visitor-check')
  visitor(@Query('country') country: string, @Query('licenceNumber') licenceNumber: string) {
    return this.foreign.visitorCheck(country, licenceNumber);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER, Role.TRAFFIC_POLICE)
  @Get('idp')
  idps(@Query('driverId') driverId?: string) {
    return this.foreign.idps(driverId);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post('idp')
  issueIdp(@Body() dto: IssueIdpDto, @CurrentUser() u: AuthUser) {
    return this.foreign.issueIdp(dto, u);
  }
}

@Module({ controllers: [ForeignController], providers: [ForeignService], exports: [ForeignService] })
export class ForeignModule {}
