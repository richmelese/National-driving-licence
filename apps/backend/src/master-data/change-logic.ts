import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { LegacyLegalBasis, Role } from '@prisma/client';
import { CATEGORY_DEFINITIONS, EDUCATION_LEVELS, LICENCE_CATEGORIES, LicenceCategory } from '@dms/shared';
import { plainToInstance, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength, validateSync } from 'class-validator';
import { AuthUser, userHas } from '../common/auth';

/**
 * Pure rules of master-data change control (W10.3, §10): what a proposal may contain, who may decide it,
 * when it is due, and which category-rule version was in force at a date. Kept free of Prisma so it is unit-tested.
 */

export const CHANGE_ENTITIES = ['CATEGORY_RULE', 'LICENCE_CODE', 'FEE', 'LEGACY_CONVERSION_RULE'] as const;
export type ChangeEntity = (typeof CHANGE_ENTITIES)[number];

/** Roles that may propose a change (M5). MOL_ADMIN passes every role check. */
export const PROPOSER_ROLES: Role[] = [Role.MASTER_DATA_MANAGER];
/** Roles that may approve or reject someone else's proposal (M5 or M4). */
export const APPROVER_ROLES: Role[] = [Role.MASTER_DATA_MANAGER, Role.LICENSING_SUPERVISOR];
/** Roles that may read the change queue and history. */
export const READER_ROLES: Role[] = [Role.MASTER_DATA_MANAGER, Role.LICENSING_SUPERVISOR, Role.MOL_REVIEWER, Role.AUDITOR];

// ─── Payload shapes (same validation as the former direct-edit DTOs) ───

export class CategoryRulePayload {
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

export class LicenceCodePayload {
  @IsOptional() @IsString() @MinLength(3) description?: string;
  @IsOptional() @IsBoolean() medical?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class FeePayload {
  @IsOptional() @IsString() @MinLength(3) description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) amount?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class ConversionRulePayload {
  @IsOptional() @IsString() restrictionCode?: string;
  @IsOptional() @IsString() note?: string;
  /** Removes the row from the Annex 3 table instead of adding/updating it. */
  @IsOptional() @IsBoolean() remove?: boolean;
}

const PAYLOAD_CLASS: Record<ChangeEntity, new () => object> = {
  CATEGORY_RULE: CategoryRulePayload,
  LICENCE_CODE: LicenceCodePayload,
  FEE: FeePayload,
  LEGACY_CONVERSION_RULE: ConversionRulePayload,
};

export const CODE_PATTERN = /^[A-Z0-9]{1,4}$/;
export const FEE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,39}$/;

/** Validates and normalises a payload with the entity's rules; unknown fields are refused. */
export function validatePayload(entity: ChangeEntity, payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new BadRequestException('payload must be an object');
  const inst = plainToInstance(PAYLOAD_CLASS[entity], payload);
  const errors = validateSync(inst, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) {
    throw new BadRequestException(errors.flatMap((e) => Object.values(e.constraints ?? {}).map((m) => `payload.${m}`)));
  }
  const clean = Object.fromEntries(Object.entries(inst).filter(([, v]) => v !== undefined));
  if (!Object.keys(clean).length) throw new BadRequestException('payload must change at least one field');
  return clean;
}

/** Category-specific checks that the DTO alone cannot express (prerequisite loops). */
export function checkCategoryPayload(category: string, payload: { requires?: string[] }) {
  if (!LICENCE_CATEGORIES.includes(category as LicenceCategory)) throw new BadRequestException(`Unknown category ${category}`);
  if (payload.requires?.includes(category)) throw new BadRequestException('A category cannot require itself');
  if (payload.requires?.some((r) => CATEGORY_DEFINITIONS[r as LicenceCategory].includes.includes(category as LicenceCategory))) {
    throw new BadRequestException('A prerequisite cannot be a category that this one already includes');
  }
}

/** Legacy conversion rows are keyed "LEGAL_BASIS|legacyCategory|newCategory". */
export function parseConversionKey(key: string) {
  const [legalBasis, legacyCategory, newCategory, ...rest] = key.split('|');
  if (rest.length || !legalBasis || !legacyCategory || !newCategory) {
    throw new BadRequestException('Conversion rule key must be "LEGAL_BASIS|legacyCategory|newCategory"');
  }
  if (!(Object.values(LegacyLegalBasis) as string[]).includes(legalBasis)) throw new BadRequestException(`Unknown legal basis ${legalBasis}`);
  if (!LICENCE_CATEGORIES.includes(newCategory as LicenceCategory)) throw new BadRequestException(`Unknown category ${newCategory}`);
  return { legalBasis: legalBasis as LegacyLegalBasis, legacyCategory, newCategory };
}

/** Midnight at the start of the given day (server time). */
export function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Effective dates may not lie in the past: a rule cannot be changed retroactively. */
export function checkEffectiveFrom(value: string | Date, now = new Date()): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('effectiveFrom is not a valid date');
  if (d < startOfDay(now)) throw new BadRequestException('effectiveFrom cannot be before today');
  return d;
}

/** §10: no single administrator can change the rules alone — not even MOL_ADMIN may approve their own proposal. */
export function assertCanApprove(change: { proposedById: string; status: string }, user: AuthUser) {
  if (!userHas(user, ...APPROVER_ROLES)) throw new ForbiddenException('Only a master data manager or licensing supervisor may approve');
  if (change.proposedById === user.id) throw new ForbiddenException('A change must be approved by a second person, not the proposer');
  if (change.status !== 'PENDING') throw new BadRequestException(`Change is ${change.status}, not PENDING`);
}

/** An approved change is due once its effective date has been reached. */
export function isDue(change: { status: string; effectiveFrom: Date }, now = new Date()) {
  return change.status === 'APPROVED' && change.effectiveFrom.getTime() <= now.getTime();
}

export interface VersionRow {
  validFrom: Date;
  validTo: Date | null;
}

/** The version in force at `at`: validFrom ≤ at < validTo (open-ended when validTo is null). Latest start wins. */
export function selectVersion<T extends VersionRow>(versions: T[], at: Date): T | undefined {
  const t = at.getTime();
  return versions
    .filter((v) => v.validFrom.getTime() <= t && (!v.validTo || v.validTo.getTime() > t))
    .sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime())[0];
}

/**
 * Where the old version ends and the new one starts: the effective date, but never before the start of the
 * version being replaced (so history never overlaps if an older-dated change is applied after a newer one).
 */
export function versionBoundary(open: VersionRow | undefined, effectiveFrom: Date): Date {
  if (open && open.validFrom.getTime() > effectiveFrom.getTime()) return open.validFrom;
  return effectiveFrom;
}

/** Category rule fields kept in each version snapshot. */
export const CATEGORY_FIELDS = [
  'vehicles',
  'minAge',
  'healthGroup',
  'minEducation',
  'minExperienceYears',
  'requires',
  'includes',
  'allowsTrailerEndorsement',
  'minTheoryHours',
  'minPracticalHours',
  'active',
] as const;

export function categorySnapshot(rule: Record<string, unknown>) {
  return Object.fromEntries(CATEGORY_FIELDS.map((k) => [k, rule[k]]));
}
