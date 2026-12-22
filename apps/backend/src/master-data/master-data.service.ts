import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { CategoryRule } from '@prisma/client';
import { CATEGORY_DEFINITIONS, DEFAULT_FEES, EDUCATION_LEVELS, HealthGroup, LICENCE_CATEGORIES, LICENCE_CODES, LicenceCategory } from '@dms/shared';
import { PrismaService } from '../prisma/prisma.service';
import { categorySnapshot, selectVersion } from './change-logic';

/** Codes the national card can carry by default (Annex 2). 10–44 are individual adaptation codes. */
function defaultCodes() {
  const rows: { code: string; description: string; medical: boolean }[] = [];
  for (const [code, description] of Object.entries(LICENCE_CODES)) {
    if (code === '10-44') continue;
    rows.push({ code, description, medical: code === '01' || code === '02' });
  }
  for (let n = 10; n <= 44; n++) rows.push({ code: String(n), description: `Adapted vehicle — adaptation code ${n}`, medical: true });
  return rows;
}

/**
 * Category, code and fee master data (Annex 1 and 2). The database is the source of truth so the
 * Ministry can maintain age, education, experience, health group, prerequisites, training hours and fees
 * without a software release. Changes go through MasterDataChangeService (proposal + second-person approval);
 * this service only reads. The hierarchy (which category includes which) is structural and read-only.
 */
@Injectable()
export class MasterDataService implements OnModuleInit {
  private readonly logger = new Logger(MasterDataService.name);
  private cache: Map<string, CategoryRule> | null = null;
  private codeCache: Map<string, { active: boolean }> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const created = await this.prisma.categoryRule.createMany({
      data: LICENCE_CATEGORIES.map((c) => {
        const d = CATEGORY_DEFINITIONS[c];
        return {
          category: c,
          vehicles: d.vehicles,
          minAge: d.minAge,
          healthGroup: d.healthGroup,
          minEducation: d.minEducation,
          minExperienceYears: d.minExperienceYears,
          requires: d.requires,
          includes: d.includes,
          allowsTrailerEndorsement: d.allowsTrailerEndorsement,
          minTheoryHours: d.minTheoryHours,
          minPracticalHours: d.minPracticalHours,
        };
      }),
      skipDuplicates: true,
    });
    const codes = await this.prisma.licenceCodeDef.createMany({ data: defaultCodes(), skipDuplicates: true });
    const fees = await this.prisma.feeSchedule.createMany({
      data: Object.entries(DEFAULT_FEES).map(([code, f]) => ({ code, description: f.description, amount: f.amount })),
      skipDuplicates: true,
    });
    // Baseline version for every category that has no history yet, so ruleAt() covers all past records.
    const versioned = new Set((await this.prisma.categoryRuleVersion.findMany({ distinct: ['category'], select: { category: true } })).map((v) => v.category));
    const missing = (await this.prisma.categoryRule.findMany()).filter((r) => !versioned.has(r.category));
    if (missing.length) {
      await this.prisma.categoryRuleVersion.createMany({
        data: missing.map((r) => ({ category: r.category, data: categorySnapshot(r as unknown as Record<string, unknown>) as object, validFrom: new Date(0) })),
      });
    }
    if (created.count || codes.count || fees.count || missing.length) {
      this.logger.log(`Master data initialised: ${created.count} categories, ${codes.count} codes, ${fees.count} fees, ${missing.length} baseline versions`);
    }
  }

  /** Drops cached rules and codes after an approved change is applied. */
  invalidate() {
    this.cache = null;
    this.codeCache = null;
  }

  private async rules() {
    if (!this.cache) this.cache = new Map((await this.prisma.categoryRule.findMany()).map((r) => [r.category, r]));
    return this.cache;
  }

  async rule(category: LicenceCategory): Promise<CategoryRule> {
    const r = (await this.rules()).get(category);
    if (!r) throw new NotFoundException(`No master data for category ${category}`);
    return r;
  }

  /** Rule in the shape the shared eligibility check expects. */
  async eligibilityRule(category: LicenceCategory) {
    const r = await this.rule(category);
    if (!r.active) throw new BadRequestException(`Category ${category} is not currently issued`);
    return {
      rule: {
        minAge: r.minAge,
        requires: r.requires as LicenceCategory[],
        allowsTrailerEndorsement: r.allowsTrailerEndorsement,
        minEducation: r.minEducation as (typeof EDUCATION_LEVELS)[number],
        minExperienceYears: r.minExperienceYears,
      },
      healthGroup: r.healthGroup as HealthGroup,
      minTheoryHours: r.minTheoryHours,
      minPracticalHours: r.minPracticalHours,
    };
  }

  /**
   * The category rule in force at a past date (for judging past records). Falls back to the current rule
   * when no version covers the date.
   */
  async ruleAt(category: string, at: Date): Promise<Record<string, unknown>> {
    const versions = await this.prisma.categoryRuleVersion.findMany({ where: { category, validFrom: { lte: at } }, orderBy: { validFrom: 'desc' }, take: 20 });
    const v = selectVersion(versions, at);
    if (v) return { category, ...(v.data as Record<string, unknown>), validFrom: v.validFrom, validTo: v.validTo, changeId: v.changeId };
    const current = await this.prisma.categoryRule.findUnique({ where: { category } });
    if (!current) throw new NotFoundException(`Unknown category ${category}`);
    return { category, ...categorySnapshot(current as unknown as Record<string, unknown>), validFrom: null, validTo: null, changeId: null };
  }

  categories() {
    return this.prisma.categoryRule.findMany({ orderBy: { category: 'asc' } });
  }

  async categoryVersions(category: string) {
    if (!(await this.prisma.categoryRule.findUnique({ where: { category } }))) throw new NotFoundException(`Unknown category ${category}`);
    return this.prisma.categoryRuleVersion.findMany({ where: { category }, orderBy: { validFrom: 'desc' } });
  }

  async codes() {
    const rows = await this.prisma.licenceCodeDef.findMany();
    return rows.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  }

  fees() {
    return this.prisma.feeSchedule.findMany({ orderBy: { code: 'asc' } });
  }

  /** Returns the codes that are not valid, active master-data codes (79(…) checks its base code 79). */
  async invalidCodes(codes: string[]): Promise<string[]> {
    if (!this.codeCache) this.codeCache = new Map((await this.prisma.licenceCodeDef.findMany()).map((c) => [c.code, { active: c.active }]));
    return codes.filter((c) => {
      const base = /^79\(.+\)$/.test(c) ? '79' : c;
      const def = this.codeCache!.get(base);
      if (!def?.active) return true;
      // 79 is only valid with the legacy restriction in brackets: 79(…).
      return c === '79';
    });
  }
}
