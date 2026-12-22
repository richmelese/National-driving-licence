import { Body, Controller, Get, Global, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ChangeStatus, Role } from '@prisma/client';
import { EDUCATION_LABELS, EDUCATION_LEVELS } from '@dms/shared';
import { IsDateString, IsEnum, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { APPROVER_ROLES, CHANGE_ENTITIES, ChangeEntity, PROPOSER_ROLES, READER_ROLES } from './change-logic';
import { MasterDataChangeService } from './master-data-changes.service';
import { MasterDataService } from './master-data.service';

export { MasterDataService } from './master-data.service';
export { MasterDataChangeService } from './master-data-changes.service';

class ProposeChangeDto {
  @IsIn(CHANGE_ENTITIES) entity!: ChangeEntity;
  /** Category (A1…), code (e.g. 78), fee code, or "LEGAL_BASIS|legacyCategory|newCategory" for conversion rows. */
  @IsString() @MinLength(1) @MaxLength(80) key!: string;
  /** Fields to change; validated per entity. */
  @IsObject() payload!: Record<string, unknown>;
  @IsString() @MinLength(5) @MaxLength(1000) reason!: string;
  /** Date (or date-time) from which the change applies; not before today. */
  @IsDateString() effectiveFrom!: string;
}

class ApproveChangeDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  /** The approver may set the effective date (not before today); defaults to the proposed date. */
  @IsOptional() @IsDateString() effectiveFrom?: string;
}

class RejectChangeDto {
  @IsString() @MinLength(3) @MaxLength(1000) note!: string;
}

class ChangeQueryDto {
  @IsOptional() @IsEnum(ChangeStatus) status?: ChangeStatus;
  @IsOptional() @IsIn(CHANGE_ENTITIES) entity?: ChangeEntity;
  @IsOptional() @IsString() key?: string;
}

class RuleAtQueryDto {
  @IsDateString() at!: string;
}

@ApiTags('master-data')
@ApiBearerAuth()
@Controller('master-data')
export class MasterDataController {
  constructor(
    private readonly master: MasterDataService,
    private readonly changes: MasterDataChangeService,
  ) {}

  // ─── Current values (any signed-in user: other modules' screens read them) ───

  @Get('categories')
  categories() {
    return this.master.categories();
  }

  /** Every version of a category rule, newest first (validFrom / validTo, and the change that created it). */
  @Get('categories/:category/versions')
  versions(@Param('category') category: string) {
    return this.master.categoryVersions(category);
  }

  /** The rule that was in force at a date (for judging past records). */
  @Get('categories/:category/at')
  ruleAt(@Param('category') category: string, @Query() q: RuleAtQueryDto) {
    return this.master.ruleAt(category, new Date(q.at));
  }

  @Get('education-levels')
  education() {
    return EDUCATION_LEVELS.map((code) => ({ code, label: EDUCATION_LABELS[code] }));
  }

  @Get('codes')
  codes() {
    return this.master.codes();
  }

  @Get('fees')
  fees() {
    return this.master.fees();
  }

  // ─── Change control (W10.3): propose → second-person approval → applied from the effective date ───

  @Roles(...READER_ROLES)
  @Get('changes')
  listChanges(@Query() q: ChangeQueryDto) {
    return this.changes.list(q);
  }

  @Roles(...READER_ROLES)
  @Get('changes/:id')
  getChange(@Param('id') id: string) {
    return this.changes.get(id);
  }

  @Roles(...PROPOSER_ROLES)
  @Post('changes')
  propose(@Body() dto: ProposeChangeDto, @CurrentUser() u: AuthUser) {
    return this.changes.propose(dto, u);
  }

  @Roles(...APPROVER_ROLES)
  @Post('changes/:id/approve')
  approve(@Param('id') id: string, @Body() dto: ApproveChangeDto, @CurrentUser() u: AuthUser) {
    return this.changes.approve(id, u, dto);
  }

  @Roles(...APPROVER_ROLES)
  @Post('changes/:id/reject')
  reject(@Param('id') id: string, @Body() dto: RejectChangeDto, @CurrentUser() u: AuthUser) {
    return this.changes.reject(id, u, dto.note);
  }

  /** Runs the daily job now: applies approved changes whose effective date has arrived. */
  @Roles(Role.MOL_ADMIN)
  @Post('jobs/apply-due')
  applyDue() {
    return this.changes.applyDue();
  }
}

@Global()
@Module({
  controllers: [MasterDataController],
  providers: [MasterDataService, MasterDataChangeService],
  exports: [MasterDataService, MasterDataChangeService],
})
export class MasterDataModule {}
