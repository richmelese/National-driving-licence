import { ApplicationStatus, ApplicationType } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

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
  /** Application number, NDIN or name. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  /** Only applications this user opened. */
  @IsOptional() @IsIn(['true', 'false']) mine?: string;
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
}

export class HandoverDto {
  /** The printer confirmed the collector's identity (Fayda / ID card) at the counter. */
  @IsBoolean() identityConfirmed!: boolean;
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
