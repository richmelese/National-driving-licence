import { TintPermitType } from '@prisma/client';
import { GLASS_POSITIONS, GlassPosition } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min, MinLength, ValidateNested } from 'class-validator';

export class ApplyTintDto {
  @IsEnum(TintPermitType) type!: TintPermitType;
  @IsString() plateNumber!: string;
  /** Holder's driver record id or NDIN. */
  @IsString() holder!: string;
  /** Authorized drivers' licence numbers. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) authorizedLicenceNumbers!: string[];
  @IsString() @MinLength(10) justification!: string;
  /** End of appointment, security assessment or diplomatic accreditation. */
  @IsOptional() @IsDateString() groundEndsAt?: string;
  @IsOptional() @IsString() region?: string;
  /** Security permits: the police commission's signed threat assessment (encrypted at rest). */
  @IsOptional() @IsString() @MinLength(20) securityAssessment?: string;
  /** MoFA protocol request number or appointment notice reference. */
  @IsOptional() @IsString() institutionRequestRef?: string;
  /** Special cases: Fayda re-verification of the holder (§5.7). */
  @IsOptional() @IsString() faydaNumber?: string;
}

export class MedicalConfirmationDto {
  @IsBoolean() confirmed!: boolean;
  /** Clinical findings — encrypted at rest, never shown to police. */
  @IsOptional() @IsString() findings?: string;
  @IsOptional() @IsDateString() validUntil?: string;
}

export class ScreeningDto {
  @IsBoolean() documentsMatchOriginals!: boolean;
  @IsString() note!: string;
}

export class RecommendationDto {
  @IsIn(['APPROVE', 'REJECT']) recommendation!: 'APPROVE' | 'REJECT';
  @IsString() @MinLength(5) note!: string;
}

export class DecisionDto {
  @IsIn(['APPROVE', 'REJECT']) decision!: 'APPROVE' | 'REJECT';
  /** Mandatory written reason for special cases (§5.5.1). */
  @IsOptional() @IsString() reason?: string;
}

export class PaymentConfirmDto {
  @IsString() reference!: string;
}

export class VltReadingDto {
  @IsIn(GLASS_POSITIONS) position!: GlassPosition;
  @Type(() => Number) @IsNumber() @Min(0) @Max(100) measured!: number;
}

export class MeasurementDto {
  @IsString() plateNumber!: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => VltReadingDto) readings!: VltReadingDto[];
  /** Serial of a meter on the VLT meter register (GET /meters). */
  @IsString() meterSerial!: string;
  /**
   * Deprecated: the calibration now comes from the meter register. Still accepted for older
   * clients; a stated calibration older than 12 months is refused.
   */
  @IsOptional() @IsDateString() meterCalibratedAt?: string;
  /** Deprecated: taken from the meter register. */
  @IsOptional() @IsString() calibrationCertRef?: string;
  @IsString() place!: string;
}

export class ViolationDto extends MeasurementDto {
  @IsOptional() @IsString() notes?: string;
  /** Licence number of the driver at the wheel, so the violation joins their penalty record. */
  @IsOptional() @IsString() driverLicenceNumber?: string;
  /** Device-generated UUID: an offline record synced twice is stored once. */
  @IsOptional() @IsUUID() clientRef?: string;
  /** When the check was made on the device (offline capture); defaults to now. */
  @IsOptional() @IsDateString() recordedAt?: string;
}

export class ReturnForCorrectionDto {
  /** What the applicant must correct (documents or fields). */
  @IsString() @MinLength(5) note!: string;
}

export class ResubmitDto {
  /** What was corrected. */
  @IsString() @MinLength(5) note!: string;
  @IsOptional() @IsString() @MinLength(10) justification?: string;
  @IsOptional() @IsDateString() groundEndsAt?: string;
  @IsOptional() @IsString() institutionRequestRef?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) authorizedLicenceNumbers?: string[];
  @IsOptional() @IsString() @MinLength(20) securityAssessment?: string;
}

export class SensitiveViewDto {
  @IsIn(['medicalFindings', 'securityAssessment']) field!: 'medicalFindings' | 'securityAssessment';
  /** Stated reason for viewing (§12); logged. */
  @IsString() @MinLength(5) reason!: string;
}

export class BoardMemberDto {
  /** A HOSPITAL_MEDICAL_BOARD organization. */
  @IsString() organizationId!: string;
  @IsEmail() email!: string;
  @IsString() @MinLength(3) fullName!: string;
  /** Password policy: 10+ characters with upper and lower case letters, a digit and a symbol. */
  @IsString() @MinLength(10) @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) password!: string;
  @IsOptional() @IsString() region?: string;
}

export class BoardMemberStatusDto {
  @IsBoolean() active!: boolean;
}

export class TerminateDto {
  @IsString() @MinLength(5) reason!: string;
}

export class MigratePaperPermitDto {
  @IsEnum(TintPermitType) type!: TintPermitType;
  @IsString() plateNumber!: string;
  @IsString() holder!: string;
  @IsArray() @IsString({ each: true }) authorizedLicenceNumbers!: string[];
  @IsString() paperPermitRef!: string;
  @IsString() justification!: string;
  @IsDateString() expiresAt!: string;
  @IsOptional() @IsString() region?: string;
}

export class UploadDocumentDto {
  @IsString() kind!: string;
  @IsString() fileName!: string;
  /** Reference in the document store (object storage key). */
  @IsString() storageRef!: string;
}
