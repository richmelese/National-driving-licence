import { Body, Controller, Get, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GrantStatus, LicenceStatus, Role, TintPermitType, TintStatus } from '@prisma/client';
import { sanctionStep, TINT_PERMIT_TYPE_INFO, VLT_LIMITS } from '@dms/shared';
import { IsString } from 'class-validator';
import { AuditService } from '../common/audit';
import { AuthUser, Public, Roles } from '../common/auth';
import { SigningService } from '../credentials/signing.service';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePlate } from '../vehicles/vehicles.module';

class VerifyTokenDto {
  @IsString() token!: string;
}

const OFFICER_ROLES: Role[] = [Role.TRAFFIC_POLICE, Role.POLICE_SUPERVISOR, Role.MOL_ADMIN, Role.MOL_REVIEWER, Role.LICENSING_OFFICER, Role.INSPECTION_STATION];

/**
 * Verification shows each user only what the law allows (§5.9): the public sees validity;
 * officers also see holder, categories, codes and permitted VLT. Medical conditions and
 * security assessments are never returned.
 */
@Injectable()
export class VerificationService {
  constructor(private readonly prisma: PrismaService, private readonly signing: SigningService, private readonly audit: AuditService) {}

  private isOfficer(u?: AuthUser) {
    return !!u && OFFICER_ROLES.includes(u.role);
  }

  async verifyToken(token: string, user: AuthUser | undefined, ip?: string) {
    const payload = this.signing.parseToken(token);
    if (!payload) {
      const kid = this.signing.peekKid(token);
      if (kid && this.signing.isRetired(kid)) return { valid: false, reason: 'Signed with a revoked key — the holder must obtain a re-issued credential' };
      return { valid: false, reason: 'Signature is not valid — possible forgery' };
    }
    void this.audit.log({ actor: user, action: 'VERIFY_QR', entity: payload.k === 'DL' ? 'Licence' : 'TintPermit', entityId: payload.r, ip });

    if (payload.k === 'DL') {
      const [number, version] = payload.r.split('#');
      return this.licenceView(number, user, Number(version));
    }
    return this.permitView(payload.r, user);
  }

  async licenceView(licenceNumber: string, user: AuthUser | undefined, cardVersion?: number) {
    const l = await this.prisma.licence.findUnique({
      where: { licenceNumber: licenceNumber.toUpperCase() },
      include: { categories: true, driver: { select: { fullName: true, fullNameAm: true, ndin: true, dateOfBirth: true } } },
    });
    // A licence that is not found in the system is not valid (§5.9).
    if (!l) return { valid: false, kind: 'DRIVER_LICENCE', reason: 'Licence not found in the national registry' };
    if (cardVersion !== undefined && cardVersion !== l.cardVersion) {
      return { valid: false, kind: 'DRIVER_LICENCE', licenceNumber: l.licenceNumber, reason: 'This card has been replaced or cancelled' };
    }
    const now = new Date();
    const categories = l.categories.map((c) => ({
      category: c.category,
      trailerEndorsement: c.trailerEndorsement,
      codes: c.codes,
      issuedAt: c.issuedAt,
      expiresAt: c.expiresAt,
      valid: c.status === GrantStatus.ACTIVE && c.expiresAt > now,
    }));
    const valid = l.status === LicenceStatus.ACTIVE && categories.some((c) => c.valid);
    const base = { valid, kind: 'DRIVER_LICENCE', licenceNumber: l.licenceNumber, status: l.status, categories };
    if (!this.isOfficer(user)) return base;
    return {
      ...base,
      holder: l.driver,
      novice: !!l.noviceUntil && l.noviceUntil > now,
      noviceUntil: l.noviceUntil,
    };
  }

  async permitView(permitNumber: string, user: AuthUser | undefined) {
    const p = await this.prisma.tintPermit.findUnique({
      where: { permitNumber },
      include: {
        vehicle: { select: { plateNumber: true } },
        holder: { select: { fullName: true, faydaLast4: true } },
        drivers: { include: { driver: { select: { fullName: true, licence: { select: { licenceNumber: true, status: true } } } } } },
      },
    });
    if (!p) return { valid: false, kind: 'TINT_PERMIT', reason: 'Permit not found in the central system' };
    const valid = p.status === TintStatus.ACTIVE && !!p.expiresAt && p.expiresAt > new Date();
    const typeLabel = p.type === TintPermitType.MEDICAL ? 'Confirmed by medical board' : p.type === TintPermitType.SECURITY ? 'Security permit' : TINT_PERMIT_TYPE_INFO[p.type].label;
    const base = { valid, kind: 'TINT_PERMIT', permitNumber: p.permitNumber, plateNumber: p.vehicle.plateNumber, status: p.status, type: typeLabel, expiresAt: p.expiresAt };
    if (!this.isOfficer(user)) return base;
    return {
      ...base,
      permittedVlt: Object.fromEntries(Object.entries(VLT_LIMITS).map(([k, v]) => [k, v.withPermit])),
      holder: p.holder,
      authorizedDrivers: p.drivers.map((d) => ({ fullName: d.driver.fullName, licenceNumber: d.driver.licence?.licenceNumber, licenceStatus: d.driver.licence?.status })),
    };
  }

  /** "Enter the plate" path of the police app (§5.6): licence-independent vehicle and tint status. */
  async byPlate(plate: string, user: AuthUser, ip?: string) {
    const v = await this.prisma.vehicle.findUnique({ where: { plateNumber: normalizePlate(plate) } });
    void this.audit.log({ actor: user, action: 'VERIFY_PLATE', entity: 'Vehicle', entityId: normalizePlate(plate), ip });
    if (!v) return { found: false, plateNumber: normalizePlate(plate) };
    const permit = await this.prisma.tintPermit.findFirst({ where: { vehicleId: v.id, status: TintStatus.ACTIVE }, select: { permitNumber: true } });
    const violations = await this.prisma.tintViolation.findMany({ where: { vehicleId: v.id }, orderBy: { at: 'desc' }, select: { at: true, sanctionStep: true, place: true } });
    return {
      found: true,
      plateNumber: v.plateNumber,
      use: v.use,
      tintExempt: v.tintExempt,
      boloValidUntil: v.boloValidUntil,
      tintPermit: permit?.permitNumber ? await this.permitView(permit.permitNumber, user) : null,
      permittedVltWithoutPermit: Object.fromEntries(Object.entries(VLT_LIMITS).map(([k, l]) => [k, l.withoutPermit])),
      recentViolations: violations.slice(0, 5),
      nextSanctionStep: sanctionStep(violations.map((x) => x.at), new Date()),
    };
  }
}

@ApiTags('verification')
@Controller('verify')
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  /** Public QR verification. Officers sending their token receive the extended view. */
  @Public()
  @Post()
  verify(@Body() dto: VerifyTokenDto, @Req() req: { user?: AuthUser; ip?: string }) {
    return this.verification.verifyToken(dto.token, req.user, req.ip);
  }

  @Roles(...OFFICER_ROLES)
  @Get('licence/:number')
  licence(@Param('number') number: string, @Req() req: { user: AuthUser; ip?: string }) {
    return this.verification.licenceView(number, req.user);
  }

  @Roles(...OFFICER_ROLES)
  @Get('plate/:plate')
  plate(@Param('plate') plate: string, @Req() req: { user: AuthUser; ip?: string }) {
    return this.verification.byPlate(plate, req.user, req.ip);
  }
}

@Module({ controllers: [VerificationController], providers: [VerificationService] })
export class VerificationModule {}
