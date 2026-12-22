import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ComplaintStatus, GrantStatus, LicenceStatus, Prisma, Role, TintPermitType, TintStatus } from '@prisma/client';
import { UNUSUAL_VOLUME_THRESHOLD } from '@dms/shared';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

const toMap = <T extends Record<string, unknown>>(rows: T[], key: keyof T) =>
  Object.fromEntries(rows.map((r) => [String(r[key]), (r as unknown as { _count: { _all: number } })._count._all]));

/** Ministry-level roles that always see the national picture. */
const NATIONAL_ROLES: Role[] = [Role.MOL_ADMIN, Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER, Role.LICENSING_SUPERVISOR, Role.ANALYST, Role.AUDITOR, Role.MASTER_DATA_MANAGER];

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async system() {
    const now = Date.now();
    const day = new Date(now - 864e5);
    const [clients, locked, failing, disabled, signIns, apiCalls] = await Promise.all([
      this.prisma.apiClient.findMany({ select: { id: true, name: true, region: true, scopes: true, active: true, lastUsedAt: true }, orderBy: { name: 'asc' } }),
      this.prisma.user.count({ where: { lockedUntil: { gt: new Date(now) } } }),
      this.prisma.user.findMany({ where: { failedLogins: { gt: 0 } }, select: { email: true, role: true, failedLogins: true, lockedUntil: true }, orderBy: { failedLogins: 'desc' }, take: 50 }),
      this.prisma.user.count({ where: { active: false } }),
      this.prisma.user.count({ where: { lastLoginAt: { gte: day } } }),
      this.prisma.auditLog.groupBy({ by: ['role'], where: { at: { gte: day }, actorId: { startsWith: 'api:' } }, _count: { _all: true } }),
    ]);
    return {
      integrations: clients.map((c) => ({
        ...c,
        health: !c.active ? 'REVOKED' : !c.lastUsedAt ? 'NEVER_USED' : now - c.lastUsedAt.getTime() > 7 * 864e5 ? 'IDLE' : 'OK',
      })),
      apiCallsLast24h: apiCalls.reduce((a, g) => a + g._count._all, 0),
      signInsLast24h: signIns,
      lockedAccounts: locked,
      disabledAccounts: disabled,
      accountsWithFailedSignIns: failing,
    };
  }

  /** National dashboard; regional users see their own region only. */
  async dashboard(user: AuthUser) {
    const national = (NATIONAL_ROLES as Role[]).includes(user.role);
    const region = national ? undefined : user.region ?? '__none__';
    const now = new Date();
    const sixMonthsAgo = new Date(now);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const [complaintsOpen, complaintsOverdue, penalties30, codeRows] = await Promise.all([
      this.prisma.complaint.count({ where: { region, status: ComplaintStatus.OPEN } }),
      this.prisma.complaint.count({ where: { region, status: ComplaintStatus.OPEN, dueAt: { lt: now } } }),
      this.prisma.penaltyRecord.count({ where: { at: { gte: new Date(now.getTime() - 30 * 864e5) }, driver: { region } } }),
      this.prisma.licenceCategoryGrant.findMany({ where: { status: GrantStatus.ACTIVE, expiresAt: { gt: now }, licence: { region } }, select: { codes: true } }),
    ]);
    const activeByCode: Record<string, number> = {};
    for (const r of codeRows) for (const c of r.codes) activeByCode[c] = (activeByCode[c] ?? 0) + 1;

    const [drivers, licencesByStatus, licencesByRegion, grants, tintByStatus, tintActiveByType, overdue, legacy, violations] = await Promise.all([
      this.prisma.driver.count({ where: { region, mergedIntoId: null } }),
      this.prisma.licence.groupBy({ by: ['status'], where: { region }, _count: { _all: true } }),
      this.prisma.licence.groupBy({ by: ['region'], where: { region }, _count: { _all: true } }),
      this.prisma.licenceCategoryGrant.groupBy({ by: ['category'], where: { status: GrantStatus.ACTIVE, expiresAt: { gt: now }, licence: { region } }, _count: { _all: true } }),
      this.prisma.tintPermit.groupBy({ by: ['status'], where: { region }, _count: { _all: true } }),
      this.prisma.tintPermit.groupBy({ by: ['type'], where: { region, status: TintStatus.ACTIVE }, _count: { _all: true } }),
      this.prisma.tintPermit.count({ where: { region, dueAt: { lt: now }, status: { in: [TintStatus.AWAITING_MEDICAL_BOARD, TintStatus.PENDING_SCREENING, TintStatus.PENDING_REVIEW, TintStatus.PENDING_DECISION] } } }),
      this.prisma.legacyLicence.groupBy({ by: ['status'], where: { region }, _count: { _all: true } }),
      this.prisma.tintViolation.count({ where: { at: { gte: sixMonthsAgo }, vehicle: { region } } }),
    ]);

    return {
      scope: national ? 'National' : user.region ?? 'No region assigned',
      generatedAt: now,
      drivers,
      licences: { byStatus: toMap(licencesByStatus, 'status'), byRegion: toMap(licencesByRegion, 'region'), activeByCategory: toMap(grants, 'category'), activeByCode },
      complaints: { open: complaintsOpen, overdue: complaintsOverdue },
      penaltiesLast30Days: penalties30,
      tint: { byStatus: toMap(tintByStatus, 'status'), activeByType: toMap(tintActiveByType, 'type'), overdueApplications: overdue, violationsLast6Months: violations },
      legacy: toMap(legacy, 'status'),
    };
  }

  /** Licences issued, renewed, converted, suspended and revoked by each region and authority (§2). */
  async authorityActivity(from: Date, to: Date, region?: string) {
    const rows = await this.prisma.$queryRaw<{ region: string | null; authority: string | null; type: string; n: bigint }[]>(Prisma.sql`
      SELECT l.region, o.name AS authority, e.type::text AS type, COUNT(*) AS n
      FROM "LicenceEvent" e
      JOIN "Licence" l ON l.id = e."licenceId"
      LEFT JOIN "Organization" o ON o.id = l."issuingAuthorityId"
      WHERE e.at BETWEEN ${from} AND ${to} ${region ? Prisma.sql`AND l.region = ${region}` : Prisma.empty}
      GROUP BY l.region, o.name, e.type
      ORDER BY l.region, o.name`);
    const out = new Map<string, { region: string; authority: string; counts: Record<string, number> }>();
    for (const r of rows) {
      const key = `${r.region}|${r.authority}`;
      if (!out.has(key)) out.set(key, { region: r.region ?? '—', authority: r.authority ?? '—', counts: {} });
      out.get(key)!.counts[r.type] = Number(r.n);
    }
    return { from, to, rows: [...out.values()] };
  }

  /** Six-monthly tint permit report (§6 Reporting). */
  async tintSixMonthly(from: Date, to: Date) {
    const period = { gte: from, lte: to };
    const [issuedByType, issuedByRegion, applicationsByStatus, terminated, violationsByStep, failedMeasurements, measurements, migrated, active] = await Promise.all([
      this.prisma.tintPermit.groupBy({ by: ['type'], where: { issuedAt: period }, _count: { _all: true } }),
      this.prisma.tintPermit.groupBy({ by: ['region'], where: { issuedAt: period }, _count: { _all: true } }),
      this.prisma.tintPermit.groupBy({ by: ['status'], where: { createdAt: period }, _count: { _all: true } }),
      this.prisma.tintPermit.findMany({ where: { status: TintStatus.TERMINATED, statusChangedAt: period }, select: { terminatedReason: true } }),
      this.prisma.tintViolation.groupBy({ by: ['sanctionStep'], where: { at: period }, _count: { _all: true } }),
      this.prisma.vltMeasurement.count({ where: { measuredAt: period, pass: false } }),
      this.prisma.vltMeasurement.count({ where: { measuredAt: period } }),
      this.prisma.tintPermit.count({ where: { migratedFromPaper: true, createdAt: period } }),
      this.prisma.tintPermit.groupBy({ by: ['type'], where: { status: TintStatus.ACTIVE }, _count: { _all: true } }),
    ]);
    const terminatedByReason: Record<string, number> = {};
    for (const t of terminated) terminatedByReason[t.terminatedReason ?? 'Unspecified'] = (terminatedByReason[t.terminatedReason ?? 'Unspecified'] ?? 0) + 1;
    return {
      from,
      to,
      issuedByType: toMap(issuedByType, 'type'),
      issuedByRegion: toMap(issuedByRegion, 'region'),
      applicationsByStatus: toMap(applicationsByStatus, 'status'),
      activeNowByType: toMap(active, 'type'),
      terminatedByReason,
      violationsBySanctionStep: toMap(violationsByStep, 'sanctionStep'),
      vltMeasurements: { total: measurements, failed: failedMeasurements },
      paperPermitsMigrated: migrated,
    };
  }

  /** Data quality tools (§4): records that need attention. */
  async dataQuality() {
    const now = new Date();
    const dupGroups = await this.prisma.$queryRaw<{ fullName: string; dateOfBirth: Date; n: bigint; ndins: string[] }[]>(Prisma.sql`
      SELECT lower("fullName") AS "fullName", "dateOfBirth", COUNT(*) AS n, array_agg(ndin) AS ndins
      FROM "Driver" WHERE "mergedIntoId" IS NULL
      GROUP BY lower("fullName"), "dateOfBirth" HAVING COUNT(*) > 1 LIMIT 100`);
    const [manualIdentity, noPhone, noRegion, suspiciousOverdue, tintOverdue, licencesNoValidCategory, staleVehicles] = await Promise.all([
      this.prisma.driver.count({ where: { identityVerification: 'MANUAL_EXCEPTION', mergedIntoId: null } }),
      this.prisma.driver.count({ where: { phone: null, mergedIntoId: null } }),
      this.prisma.driver.count({ where: { region: null, mergedIntoId: null } }),
      this.prisma.legacyLicence.findMany({ where: { status: 'SUSPICIOUS', investigationDueAt: { lt: now } }, select: { id: true, legacyNumber: true, region: true, investigationDueAt: true }, take: 100 }),
      this.prisma.tintPermit.findMany({ where: { dueAt: { lt: now }, status: { in: [TintStatus.AWAITING_MEDICAL_BOARD, TintStatus.PENDING_SCREENING, TintStatus.PENDING_REVIEW, TintStatus.PENDING_DECISION] } }, select: { id: true, applicationNumber: true, status: true, region: true, dueAt: true }, take: 100 }),
      this.prisma.licence.count({ where: { status: 'ACTIVE', categories: { none: { status: GrantStatus.ACTIVE, expiresAt: { gt: now } } } } }),
      this.prisma.vehicle.count({ where: { syncedAt: { lt: new Date(now.getTime() - 90 * 864e5) } } }),
    ]);
    return {
      generatedAt: now,
      possibleDuplicates: dupGroups.map((g) => ({ fullName: g.fullName, dateOfBirth: g.dateOfBirth, count: Number(g.n), ndins: g.ndins })),
      manualIdentityExceptions: manualIdentity,
      driversWithoutPhone: noPhone,
      driversWithoutRegion: noRegion,
      overdueLegacyInvestigations: suspiciousOverdue,
      overdueTintApplications: tintOverdue,
      activeLicencesWithoutValidCategory: licencesNoValidCategory,
      vehiclesNotSyncedIn90Days: staleVehicles,
    };
  }

  /** Alerts on unusual volumes of medical or special-case tint applications (§9). */
  async alerts() {
    const since = new Date(Date.now() - 30 * 864e5);
    const out = [];
    for (const [type, limit] of Object.entries(UNUSUAL_VOLUME_THRESHOLD)) {
      const byRegion = await this.prisma.tintPermit.groupBy({ by: ['region'], where: { type: type as TintPermitType, createdAt: { gte: since } }, _count: { _all: true } });
      const total = byRegion.reduce((a, r) => a + r._count._all, 0);
      out.push({ type, last30Days: total, threshold: limit, alert: total > limit, byRegion: toMap(byRegion, 'region') });
    }
    return out;
  }

  /** Quarterly special-case report for audit (§6 Reporting). */
  specialCases(from: Date, to: Date) {
    return this.prisma.tintPermit.findMany({
      where: { type: TintPermitType.SPECIAL_CASE, decidedAt: { gte: from, lte: to } },
      select: {
        applicationNumber: true,
        permitNumber: true,
        status: true,
        region: true,
        justification: true,
        decidedById: true,
        decisionReason: true,
        decidedAt: true,
        decisionSignature: true,
        vehicle: { select: { plateNumber: true, ownerName: true } },
        holder: { select: { fullName: true, ndin: true } },
      },
      orderBy: { decidedAt: 'asc' },
    });
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() u: AuthUser) {
    return this.reports.dashboard(u);
  }

  /** L2, L10 (their region), M4, analysts and auditors (national). */
  @Roles(Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.REGIONAL_SCREENER, Role.REGIONAL_SUPERVISOR, Role.LICENSING_SUPERVISOR, Role.ANALYST, Role.AUDITOR)
  @Get('authority-activity')
  activity(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getFullYear(), end.getMonth() - 3, end.getDate());
    const national = (NATIONAL_ROLES as Role[]).includes(u.role);
    return this.reports.authorityActivity(start, end, national ? undefined : u.region ?? '__none__');
  }

  @Roles(Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER, Role.ANALYST, Role.AUDITOR)
  @Get('tint-six-monthly')
  tint(@Query('from') from?: string, @Query('to') to?: string) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getFullYear(), end.getMonth() - 6, end.getDate());
    return this.reports.tintSixMonthly(start, end);
  }

  /** M4: duplicates, forgery and overdue work. */
  @Roles(Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR, Role.ANALYST)
  @Get('data-quality')
  quality() {
    return this.reports.dataQuality();
  }

  @Roles(Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER, Role.AUDITOR, Role.ANALYST)
  @Get('alerts')
  alerts() {
    return this.reports.alerts();
  }

  /** M3 and M7: who approved, why, volumes. */
  @Roles(Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER, Role.AUDITOR, Role.ANALYST)
  @Get('special-cases')
  specialCases(@Query('from') from?: string, @Query('to') to?: string) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getFullYear(), end.getMonth() - 3, end.getDate());
    return this.reports.specialCases(start, end);
  }

  /** S1: integration health, API usage and failed sign-ins (portal specification §11). */
  @Roles(Role.MOL_ADMIN)
  @Get('system')
  system() {
    return this.reports.system();
  }
}

/**
 * Headline figures for the public landing page. Aggregate counts only (no personal data), cached
 * for five minutes so the public page cannot be used to load the database.
 */
@ApiTags('public')
@Public()
@Controller('public')
export class PublicStatsController {
  private cache: { at: number; value: { registeredDrivers: number; activeLicences: number; activeTintPermits: number; generatedAt: string } } | null = null;
  constructor(private readonly prisma: PrismaService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('stats')
  async stats() {
    if (this.cache && Date.now() - this.cache.at < 5 * 60_000) return this.cache.value;
    const [registeredDrivers, activeLicences, activeTintPermits] = await Promise.all([
      this.prisma.driver.count({ where: { mergedIntoId: null } }),
      this.prisma.licence.count({ where: { status: LicenceStatus.ACTIVE } }),
      this.prisma.tintPermit.count({ where: { status: TintStatus.ACTIVE } }),
    ]);
    const value = { registeredDrivers, activeLicences, activeTintPermits, generatedAt: new Date().toISOString() };
    this.cache = { at: Date.now(), value };
    return value;
  }
}

@Module({ controllers: [ReportsController, PublicStatsController], providers: [ReportsService] })
export class ReportsModule {}
