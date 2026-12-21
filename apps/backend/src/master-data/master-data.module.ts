import { BadRequestException, Body, Controller, Get, Global, Injectable, Logger, Module, NotFoundException, OnModuleInit, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CategoryRule, Role } from '@prisma/client';
import {
  CATEGORY_DEFINITIONS,
  EDUCATION_LABELS,
  EDUCATION_LEVELS,
  HealthGroup,
  LICENCE_CATEGORIES,
  LICENCE_CODES,
  LicenceCategory,
} from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class UpdateCategoryRuleDto {
  @IsOptional() @IsString() @MinLength(3) vehicles?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(14) @Max(30) minAge?: number;
  @IsOptional() @Type(() => Number) @IsIn([1, 2]) healthGroup?: number;
  @IsOptional() @IsIn(EDUCATION_LEVELS) minEducation?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10) minExperienceYears?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(LICENCE_CATEGORIES, { each: true }) requires?: string[];
  @IsOptional() @IsBoolean() allowsTrailerEndorsement?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(200) minTheoryHours?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(200) minPracticalHours?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

class CodeDto {
  @IsString() @Matches(/^[A-Z0-9]{1,4}$/, { message: 'Code must be 1–4 capital letters or digits' }) code!: string;
  @IsString() @MinLength(3) description!: string;
  @IsOptional() @IsBoolean() medical?: boolean;
}

class UpdateCodeDto {
  @IsOptional() @IsString() @MinLength(3) description?: string;
  @IsOptional() @IsBoolean() medical?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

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
 * Category and code master data (Annex 1 and 2). The database is the source of truth so the
 * Ministry can maintain age, education, experience, health group, prerequisites and training hours
 * without a software release. The hierarchy (which category includes which) is structural and read-only.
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
    if (created.count || codes.count) this.logger.log(`Master data initialised: ${created.count} categories, ${codes.count} codes`);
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

  categories() {
    return this.prisma.categoryRule.findMany({ orderBy: { category: 'asc' } });
  }

  async updateCategory(category: string, dto: UpdateCategoryRuleDto, actor: AuthUser) {
    const current = await this.prisma.categoryRule.findUnique({ where: { category } });
    if (!current) throw new NotFoundException(`Unknown category ${category}`);
    if (dto.requires?.includes(category)) throw new BadRequestException('A category cannot require itself');
    if (dto.requires?.some((r) => CATEGORY_DEFINITIONS[r as LicenceCategory].includes.includes(category as LicenceCategory))) {
      throw new BadRequestException('A prerequisite cannot be a category that this one already includes');
    }
    const r = await this.prisma.categoryRule.update({ where: { category }, data: { ...dto, updatedById: actor.id } });
    this.cache = null;
    return r;
  }

  async codes() {
    const rows = await this.prisma.licenceCodeDef.findMany();
    return rows.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  }

  async addCode(dto: CodeDto) {
    if (await this.prisma.licenceCodeDef.findUnique({ where: { code: dto.code } })) throw new BadRequestException(`Code ${dto.code} already exists`);
    this.codeCache = null;
    return this.prisma.licenceCodeDef.create({ data: { code: dto.code, description: dto.description, medical: !!dto.medical } });
  }

  async updateCode(code: string, dto: UpdateCodeDto) {
    if (!(await this.prisma.licenceCodeDef.findUnique({ where: { code } }))) throw new NotFoundException(`Unknown code ${code}`);
    this.codeCache = null;
    return this.prisma.licenceCodeDef.update({ where: { code }, data: dto });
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

@ApiTags('master-data')
@ApiBearerAuth()
@Controller('master-data')
export class MasterDataController {
  constructor(private readonly master: MasterDataService) {}

  @Get('categories')
  categories() {
    return this.master.categories();
  }

  @Get('education-levels')
  education() {
    return EDUCATION_LEVELS.map((code) => ({ code, label: EDUCATION_LABELS[code] }));
  }

  @Roles(Role.MOL_REVIEWER)
  @Patch('categories/:category')
  update(@Param('category') category: string, @Body() dto: UpdateCategoryRuleDto, @CurrentUser() u: AuthUser) {
    return this.master.updateCategory(category, dto, u);
  }

  @Get('codes')
  codes() {
    return this.master.codes();
  }

  @Roles(Role.MOL_REVIEWER)
  @Post('codes')
  addCode(@Body() dto: CodeDto) {
    return this.master.addCode(dto);
  }

  @Roles(Role.MOL_REVIEWER)
  @Patch('codes/:code')
  updateCode(@Param('code') code: string, @Body() dto: UpdateCodeDto) {
    return this.master.updateCode(code, dto);
  }
}

@Global()
@Module({
  controllers: [MasterDataController],
  providers: [MasterDataService],
  exports: [MasterDataService],
})
export class MasterDataModule {}
