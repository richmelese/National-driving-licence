import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { GrantStatus, LicenceStatus, Role } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory, OFFENCES } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength, ValidateNested } from 'class-validator';
import { createHash, randomBytes } from 'crypto';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { DataCryptoService } from '../common/data-crypto.service';
import { DriversModule, DriversService, RegisterDriverDto } from '../drivers/drivers.module';
import { FaydaService } from '../integrations/integrations.module';
import { CreateLegacyDto, LegacyModule, LegacyService } from '../legacy/legacy.module';
import { LicencesModule } from '../licences/licences.module';
import { LicencesService } from '../licences/licences.service';
import { PenaltiesModule, PenaltiesService } from '../penalties/penalties.module';
import { PrismaService } from '../prisma/prisma.service';

export const API_SCOPES = ['REGIONAL_DMS', 'PENALTY_SYSTEM'] as const;
type ApiScope = (typeof API_SCOPES)[number];
const SCOPE = 'apiScope';
const RequireScope = (s: ApiScope) => SetMetadata(SCOPE, s);

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

// ─────────── API-key authentication for regional systems and partner systems ───────────

/**
 * Regional DMS and partner systems authenticate with an API key in the `x-api-key` header
 * (issued by the Ministry administrator; only its hash is stored). The call then acts as a
 * licensing authority of the client's region, and is audited under `api:<client id>`.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const key: string | undefined = req.headers['x-api-key'];
    if (!key) throw new UnauthorizedException('x-api-key header required');
    const client = await this.prisma.apiClient.findUnique({ where: { keyHash: hashKey(key) } });
    if (!client?.active) throw new UnauthorizedException('Invalid or revoked API key');
    const needed = this.reflector.getAllAndOverride<ApiScope>(SCOPE, [ctx.getHandler(), ctx.getClass()]);
    if (needed && !client.scopes.includes(needed)) throw new ForbiddenException(`API key lacks the ${needed} scope`);
    void this.prisma.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    req.user = { id: `api:${client.id}`, role: needed === 'PENALTY_SYSTEM' ? Role.TRAFFIC_POLICE : Role.LICENSING_OFFICER, region: client.region, organizationId: client.organizationId } satisfies AuthUser;
    req.apiClient = client;
    return true;
  }
}

// ─────────── DTOs ───────────

class CreateClientDto {
  @IsString() @MinLength(3) name!: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() organizationId?: string;
  @IsArray() @ArrayMinSize(1) @IsIn(API_SCOPES, { each: true }) scopes!: ApiScope[];
}

class MappingDto {
  /** Regional system or foreign source, e.g. "OROMIA-DMS", "FOREIGN", "FOREIGN:KENYA". */
  @IsString() source!: string;
  @IsString() sourceCode!: string;
  @IsIn(LICENCE_CATEGORIES) nationalCategory!: LicenceCategory;
  @IsOptional() @IsArray() @IsString({ each: true }) codes?: string[];
  @IsOptional() @IsString() note?: string;
}

class StandardizeDto {
  @IsString() source!: string;
  @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) codes!: string[];
}

class FaydaCheckDto {
  @IsString() faydaNumber!: string;
  @IsString() fullName!: string;
  @IsDateString() dateOfBirth!: string;
}

class IssueViaApiDto {
  /** Driver id or NDIN. */
  @IsString() driver!: string;
  /** National category, or the regional code when `source` is given (standardized through the mapping). */
  @IsString() category!: string;
  @IsOptional() @IsString() source?: string;
  @IsOptional() @IsBoolean() trailerEndorsement?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) codes?: string[];
}

class StatusViaApiDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'REVOKED']) status!: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  @IsString() @MinLength(3) reason!: string;
  @IsOptional() @IsDateString() until?: string;
}

class PenaltyPushDto {
  /** Licence number or NDIN. */
  @IsString() driver!: string;
  @IsIn(Object.keys(OFFENCES)) offenceCode!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) points?: number;
  @IsOptional() @IsString() plateNumber?: string;
  @IsOptional() @IsString() place?: string;
  @IsDateString() at!: string;
}

class LegacyBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => CreateLegacyDto) records!: CreateLegacyDto[];
}

// ─────────── Service ───────────

@Injectable()
export class IntegrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: DataCryptoService,
    private readonly fayda: FaydaService,
    private readonly drivers: DriversService,
    private readonly licences: LicencesService,
    private readonly penalties: PenaltiesService,
    private readonly legacy: LegacyService,
  ) {}

  // Clients
  clients() {
    return this.prisma.apiClient.findMany({ select: { id: true, name: true, region: true, organizationId: true, keyPrefix: true, scopes: true, active: true, lastUsedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } });
  }

  async createClient(dto: CreateClientDto) {
    const key = `dms_${randomBytes(24).toString('base64url')}`;
    const c = await this.prisma.apiClient.create({ data: { name: dto.name, region: dto.region, organizationId: dto.organizationId, scopes: dto.scopes, keyPrefix: key.slice(0, 10), keyHash: hashKey(key) } });
    // The key is shown once; only its hash is stored.
    return { id: c.id, name: c.name, scopes: c.scopes, apiKey: key };
  }

  revokeClient(id: string) {
    return this.prisma.apiClient.update({ where: { id }, data: { active: false }, select: { id: true, active: true } });
  }

  // Data standardization (§5.1)
  mappings(source?: string) {
    return this.prisma.categoryMapping.findMany({ where: { source }, orderBy: [{ source: 'asc' }, { sourceCode: 'asc' }] });
  }

  addMapping(dto: MappingDto) {
    return this.prisma.categoryMapping.upsert({
      where: { source_sourceCode: { source: dto.source, sourceCode: dto.sourceCode.toUpperCase() } },
      create: { ...dto, sourceCode: dto.sourceCode.toUpperCase(), codes: dto.codes ?? [] },
      update: { nationalCategory: dto.nationalCategory, codes: dto.codes ?? [], note: dto.note },
    });
  }

  deleteMapping(id: string) {
    return this.prisma.categoryMapping.delete({ where: { id } });
  }

  async standardize(source: string, codes: string[]) {
    const rows = await this.prisma.categoryMapping.findMany({ where: { source } });
    return codes.map((raw) => {
      const code = raw.trim().toUpperCase();
      if ((LICENCE_CATEGORIES as readonly string[]).includes(code)) return { sourceCode: code, nationalCategory: code, codes: [], mapped: true };
      const r = rows.find((x) => x.sourceCode === code);
      return r ? { sourceCode: code, nationalCategory: r.nationalCategory, codes: r.codes, mapped: true } : { sourceCode: code, nationalCategory: null, codes: [], mapped: false };
    });
  }

  // Regional API
  private async driverRef(ref: string) {
    const d = await this.prisma.driver.findFirst({ where: { OR: [{ id: ref }, { ndin: ref.toUpperCase() }], mergedIntoId: null } });
    if (!d) throw new NotFoundException(`Driver ${ref} not found`);
    return d;
  }

  async faydaCheck(dto: FaydaCheckDto) {
    const r = await this.fayda.verify(dto.faydaNumber, { fullName: dto.fullName, dateOfBirth: dto.dateOfBirth });
    const existing = r.verified ? await this.prisma.driver.findUnique({ where: { faydaRefHash: this.crypto.hashFayda(dto.faydaNumber) }, select: { ndin: true, id: true } }) : null;
    return { verified: r.verified, reason: r.reason, existingNdin: existing?.ndin ?? null, driverId: existing?.id ?? null };
  }

  /** National status before issuance: licence, categories, legacy licences, training, tests and medical recorded nationally. */
  async driverStatus(q: { ndin?: string; faydaNumber?: string }) {
    if (!q.ndin && !q.faydaNumber) throw new BadRequestException('ndin or faydaNumber is required');
    const d = await this.prisma.driver.findFirst({
      where: q.ndin ? { ndin: q.ndin.toUpperCase() } : { faydaRefHash: this.crypto.hashFayda(q.faydaNumber!) },
      include: {
        licence: { include: { categories: true } },
        legacyLicences: { select: { legacyNumber: true, legalBasis: true, legacyCategory: true, status: true } },
        trainings: { select: { category: true, hours: true, completedAt: true } },
        tests: { select: { category: true, type: true, passed: true, score: true, takenAt: true } },
        medicals: { select: { healthGroup: true, fit: true, codes: true, validUntil: true } },
        penalties: { select: { points: true, at: true, offenceCode: true } },
      },
    });
    if (!d) return { found: false };
    if (d.mergedIntoId) {
      const p = await this.prisma.driver.findUnique({ where: { id: d.mergedIntoId }, select: { ndin: true } });
      return { found: true, mergedInto: p?.ndin };
    }
    return {
      found: true,
      ndin: d.ndin,
      driverId: d.id,
      fullName: d.fullName,
      dateOfBirth: d.dateOfBirth,
      region: d.region,
      licence: d.licence && { licenceNumber: d.licence.licenceNumber, status: d.licence.status, retestRequired: d.licence.retestRequired, categories: d.licence.categories.map((c) => ({ category: c.category, codes: c.codes, status: c.status, expiresAt: c.expiresAt })) },
      legacyLicences: d.legacyLicences,
      trainings: d.trainings,
      tests: d.tests,
      medicals: d.medicals,
      penaltyPoints: d.penalties.reduce((a, p) => a + p.points, 0),
    };
  }

  registerDriver(dto: RegisterDriverDto, actor: AuthUser) {
    return this.drivers.register(dto, actor);
  }

  /** Submits an issuance; the national rules engine runs the same checks as the portal and returns the NDIN, card and signed QR token. */
  async issue(dto: IssueViaApiDto, actor: AuthUser) {
    const driver = await this.driverRef(dto.driver);
    let category = dto.category.toUpperCase();
    const codes = [...(dto.codes ?? [])];
    if (dto.source) {
      const [std] = await this.standardize(dto.source, [category]);
      if (!std.mapped || !std.nationalCategory) throw new BadRequestException(`No national category mapped for ${dto.source} code ${category}`);
      category = std.nationalCategory;
      codes.push(...std.codes);
    }
    if (!(LICENCE_CATEGORIES as readonly string[]).includes(category)) throw new BadRequestException(`Unknown category ${category}`);
    const licence = await this.licences.issue({ driverId: driver.id, category: category as LicenceCategory, trailerEndorsement: dto.trailerEndorsement, codes }, actor);
    const card = await this.licences.card(licence.id);
    return { ndin: driver.ndin, licenceNumber: licence.licenceNumber, categories: licence.categories, token: card.token, verificationUrl: card.verificationUrl };
  }

  async status(licenceNumber: string, dto: StatusViaApiDto, actor: AuthUser) {
    const l = await this.prisma.licence.findUnique({ where: { licenceNumber: licenceNumber.toUpperCase() } });
    if (!l) throw new NotFoundException('Licence not found');
    if (actor.region && l.region && actor.region !== l.region) throw new ForbiddenException('Licence was issued in another region');
    return this.licences.changeStatus(l.id, dto.status as LicenceStatus, { reason: dto.reason, until: dto.until }, actor);
  }

  async renew(licenceNumber: string, actor: AuthUser) {
    const l = await this.prisma.licence.findUnique({ where: { licenceNumber: licenceNumber.toUpperCase() } });
    if (!l) throw new NotFoundException('Licence not found');
    return this.licences.renew(l.id, undefined, actor);
  }

  /** Pull: licence changes since a timestamp, so regional systems stay synchronized with the national registry. */
  async changes(since: string, region?: string) {
    const from = new Date(since);
    if (Number.isNaN(from.getTime())) throw new BadRequestException('since must be an ISO date');
    const events = await this.prisma.licenceEvent.findMany({
      where: { at: { gt: from }, licence: region ? { region } : undefined },
      include: { licence: { select: { licenceNumber: true, status: true, region: true, driver: { select: { ndin: true } }, categories: { select: { category: true, codes: true, status: true, expiresAt: true } } } } },
      orderBy: { at: 'asc' },
      take: 1000,
    });
    return { since: from, until: events.at(-1)?.at ?? from, count: events.length, events: events.map((e) => ({ at: e.at, type: e.type, reason: e.reason, ndin: e.licence.driver.ndin, licenceNumber: e.licence.licenceNumber, status: e.licence.status, region: e.licence.region, categories: e.licence.categories })) };
  }

  pushPenalty(dto: PenaltyPushDto, actor: AuthUser) {
    return this.penalties.record({ ...dto, at: new Date(dto.at), source: 'PENALTY_SYSTEM' }, actor);
  }

  async legacyBatch(dto: LegacyBatchDto, actor: AuthUser) {
    const results: { legacyNumber: string; ok: boolean; id?: string; error?: string }[] = [];
    for (const r of dto.records) {
      try {
        const rec = await this.legacy.create(r, actor);
        results.push({ legacyNumber: r.legacyNumber, ok: true, id: rec.id });
      } catch (e) {
        results.push({ legacyNumber: r.legacyNumber, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { accepted: results.filter((r) => r.ok).length, rejected: results.filter((r) => !r.ok).length, results };
  }

  activeGrantsCount() {
    return this.prisma.licenceCategoryGrant.count({ where: { status: GrantStatus.ACTIVE } });
  }
}

// ─────────── Controllers ───────────

@ApiTags('integration-admin')
@Roles(Role.MOL_ADMIN)
@Controller('integration')
export class IntegrationAdminController {
  constructor(private readonly svc: IntegrationService) {}

  @Get('clients')
  clients() {
    return this.svc.clients();
  }

  @Post('clients')
  create(@Body() dto: CreateClientDto) {
    return this.svc.createClient(dto);
  }

  @Post('clients/:id/revoke')
  revoke(@Param('id') id: string) {
    return this.svc.revokeClient(id);
  }

  @Roles(Role.MOL_ADMIN, Role.MOL_REVIEWER, Role.LICENSING_OFFICER)
  @Get('category-mappings')
  mappings(@Query('source') source?: string) {
    return this.svc.mappings(source);
  }

  @Post('category-mappings')
  addMapping(@Body() dto: MappingDto) {
    return this.svc.addMapping(dto);
  }

  @Delete('category-mappings/:id')
  deleteMapping(@Param('id') id: string) {
    return this.svc.deleteMapping(id);
  }

  @Roles(Role.MOL_ADMIN, Role.MOL_REVIEWER, Role.LICENSING_OFFICER)
  @Post('standardize')
  standardize(@Body() dto: StandardizeDto) {
    return this.svc.standardize(dto.source, dto.codes);
  }
}

/** National API for regional driver management systems (Model A) and the penalty system. */
@ApiTags('integration-v1 (x-api-key)')
@ApiHeader({ name: 'x-api-key', required: true })
@Public()
@UseGuards(ApiKeyGuard)
@Controller('integration/v1')
export class IntegrationApiController {
  constructor(private readonly svc: IntegrationService) {}

  @RequireScope('REGIONAL_DMS')
  @Post('fayda/verify')
  fayda(@Body() dto: FaydaCheckDto) {
    return this.svc.faydaCheck(dto);
  }

  @RequireScope('REGIONAL_DMS')
  @Get('drivers/status')
  status(@Query('ndin') ndin?: string, @Query('faydaNumber') faydaNumber?: string) {
    return this.svc.driverStatus({ ndin, faydaNumber });
  }

  @RequireScope('REGIONAL_DMS')
  @Post('drivers')
  register(@Body() dto: RegisterDriverDto, @CurrentUser() u: AuthUser) {
    return this.svc.registerDriver(dto, u);
  }

  @RequireScope('REGIONAL_DMS')
  @Post('licences/issue')
  issue(@Body() dto: IssueViaApiDto, @CurrentUser() u: AuthUser) {
    return this.svc.issue(dto, u);
  }

  @RequireScope('REGIONAL_DMS')
  @Post('licences/:number/status')
  setStatus(@Param('number') n: string, @Body() dto: StatusViaApiDto, @CurrentUser() u: AuthUser) {
    return this.svc.status(n, dto, u);
  }

  @RequireScope('REGIONAL_DMS')
  @Post('licences/:number/renew')
  renew(@Param('number') n: string, @CurrentUser() u: AuthUser) {
    return this.svc.renew(n, u);
  }

  @RequireScope('REGIONAL_DMS')
  @Get('changes')
  changes(@Query('since') since: string, @CurrentUser() u: AuthUser) {
    return this.svc.changes(since, u.region ?? undefined);
  }

  @RequireScope('REGIONAL_DMS')
  @Post('legacy-licences/batch')
  legacy(@Body() dto: LegacyBatchDto, @CurrentUser() u: AuthUser) {
    return this.svc.legacyBatch(dto, u);
  }

  @RequireScope('PENALTY_SYSTEM')
  @Post('penalties')
  penalty(@Body() dto: PenaltyPushDto, @CurrentUser() u: AuthUser) {
    return this.svc.pushPenalty(dto, u);
  }

  @RequireScope('PENALTY_SYSTEM')
  @Get('changes/penalty-view')
  penaltyChanges(@Query('since') since: string) {
    // Real-time synchronization of suspensions and licence status for the penalty system.
    return this.svc.changes(since);
  }
}

@Module({
  imports: [DriversModule, LicencesModule, PenaltiesModule, LegacyModule],
  controllers: [IntegrationAdminController, IntegrationApiController],
  providers: [IntegrationService, ApiKeyGuard],
})
export class IntegrationModule {}
