import { TestType } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class RecordTrainingDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
  @Type(() => Number) @IsInt() @Min(0) @Max(300) theoryHours!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(300) practicalHours!: number;
  @IsOptional() @IsDateString() startedAt?: string;
  @IsDateString() completedAt!: string;
  @IsOptional() @IsString() instructorName?: string;
  @IsOptional() @IsString() certificateNumber?: string;
}

export class LearnerPermitDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
}

export class RecordTestDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
  @IsIn(Object.values(TestType)) type!: TestType;
  /** Written: percentage score. Practical: examiner's score (pass decided by `passed`). Optional for an INCOMPLETE test. */
  @ValidateIf((o) => o.outcome !== 'INCOMPLETE' || o.score !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(100) score!: number;
  @IsOptional() @IsBoolean() passed?: boolean;
  @IsOptional() @IsString() testCentre?: string;
  /** Camera / GPS evidence reference (required for practical tests). */
  @IsOptional() @IsString() evidenceRef?: string;
  /** Examiner remarks: required on a fail and on an incomplete test (the candidate receives the reasons). */
  @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  /** INCOMPLETE: the practical test was abandoned (vehicle breakdown, weather…): not a failed attempt. */
  @IsOptional() @IsIn(['INCOMPLETE']) outcome?: 'INCOMPLETE';
}

export class RecordMedicalDto {
  @IsString() driverId!: string;
  @Type(() => Number) @IsIn([1, 2]) healthGroup!: 1 | 2;
  @IsBoolean() fit!: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) codes?: string[];
  @IsDateString() validUntil!: string;
}

export class IssueLicenceDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
  @IsOptional() @IsBoolean() trailerEndorsement?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) codes?: string[];
}

export class RenewDto {
  @IsOptional() @IsArray() @IsIn(LICENCE_CATEGORIES, { each: true }) categories?: LicenceCategory[];
}

export class ReplaceDto {
  /** Fayda re-verification for the sensitive transaction (§5.7). */
  @IsString() faydaNumber!: string;
  /** Online declaration that the card was lost (no police letter needed). */
  @IsBoolean() lossDeclaration!: boolean;
}

export class StatusChangeDto {
  @IsString() reason!: string;
  @IsOptional() @IsDateString() until?: string;
}
