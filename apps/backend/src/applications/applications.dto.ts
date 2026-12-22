import { ApplicationStatus, ApplicationType, ReprintReason } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

export class OpenApplicationDto {
  @IsString() driverId!: string;
  @IsEnum(ApplicationType) type!: ApplicationType;
  /** NEW_CATEGORY: the one category applied for. RENEWAL: categories to renew (default: all). */
  @IsOptional() @IsArray() @ArrayMaxSize(16) @IsIn(LICENCE_CATEGORIES, { each: true }) categories?: LicenceCategory[];
  @IsOptional() @IsBoolean() trailerEndorsement?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) codes?: string[];
  /** LEGACY_CONVERSION: the verified legacy licence record. */
  @IsOptional() @IsString() legacyLicenceId?: string;
  /** FOREIGN_CONVERSION: the verified foreign licence record. */
  @IsOptional() @IsString() foreignLicenceId?: string;
  /** REPLACEMENT: Fayda re-verification for the sensitive transaction (§5.7). */
  @IsOptional() @IsString() faydaNumber?: string;
  /** REPLACEMENT: declaration that the card was lost, stolen or damaged (no police letter needed). */
  @IsOptional() @IsBoolean() lossDeclaration?: boolean;
  @IsOptional() @IsIn(['LOST', 'STOLEN', 'DAMAGED']) replaceReason?: 'LOST' | 'STOLEN' | 'DAMAGED';
}

export class ListApplicationsQuery {
  @IsOptional() @IsEnum(ApplicationStatus) status?: ApplicationStatus;
  @IsOptional() @IsEnum(ApplicationType) type?: ApplicationType;
  @IsOptional() @IsString() driverId?: string;
  @IsOptional() @IsString() region?: string;
  /** Only applications that include this licence category. */
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
  /** Application number, NDIN or name. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  /** Only applications this user opened. */
  @IsOptional() @IsIn(['true', 'false']) mine?: string;
  /** '1' → respond with { items, total } instead of a bare array. */
  @IsOptional() @IsIn(['1', '0']) paged?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) skip?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) take?: number;
}

export class ReasonDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class OptionalReasonDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class PrintDto {
  /** Serial number of the blank card stock used. */
  @IsString() @Matches(/^[A-Za-z0-9-]{4,40}$/, { message: 'cardSerial must be 4–40 letters, digits or dashes' }) cardSerial!: string;
  /** Printer / workstation identifier. */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9 ._-]{1,60}$/, { message: 'printerId must be 1–60 letters, digits, spaces, dots, dashes or underscores' }) printerId?: string;
}

export class HandoverDto {
  /** The printer confirmed the collector's identity (Fayda / ID card) at the counter. */
  @IsBoolean() identityConfirmed!: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** How the collector's identity was checked. */
  @IsOptional() @IsIn(['FAYDA', 'PASSPORT', 'OTHER']) collectorIdMethod?: 'FAYDA' | 'PASSPORT' | 'OTHER';
}

/** Reasons that need a written note. */
export const REPRINT_NOTE_REQUIRED: ReprintReason[] = [ReprintReason.DATA_CORRECTION, ReprintReason.DAMAGED_BEFORE_HANDOVER];

export class ReprintOverrideDto {
  @IsEnum(ReprintReason) reasonCode!: ReprintReason;
  /** Required (3–500 characters) for DATA_CORRECTION and DAMAGED_BEFORE_HANDOVER. */
  @ValidateIf((o: ReprintOverrideDto) => REPRINT_NOTE_REQUIRED.includes(o.reasonCode) || o.note !== undefined)
  @IsString({ message: 'note is required for this reason' })
  @MinLength(3)
  @MaxLength(500)
  note?: string;
}

export class PrintQueueQuery {
  @IsOptional() @IsIn([ApplicationStatus.APPROVED, ApplicationStatus.PRINTED]) status?: 'APPROVED' | 'PRINTED';
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsEnum(ApplicationType) type?: ApplicationType;
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) skip?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) take?: number;
}

export class CardStockBatchDto {
  @IsString() @MinLength(2) @MaxLength(80) region!: string;
  /** Letters/digits/dashes printed before the running number, e.g. "CS-". */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{0,16}$/, { message: 'prefix: up to 16 letters, digits or dashes' }) prefix?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(999_999_999) serialFrom!: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(999_999_999) serialTo!: number;
  @IsOptional() @IsDateString() receivedAt?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class PaymentConfirmationDto {
  @IsString() reference!: string;
}

/** Payment gateway callback (telebirr / bank). Signed with PAYMENT_CALLBACK_SECRET. */
export class PaymentCallbackDto {
  @IsString() reference!: string;
  @Type(() => Number) @IsInt() @Min(0) amount!: number;
  @IsOptional() @IsString() channel?: string;
}
