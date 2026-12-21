import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LicenceStatus, Role } from '@prisma/client';
import { LicenceCategory } from '@dms/shared';
import { MasterDataService } from '../master-data/master-data.module';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { IssueLicenceDto, LearnerPermitDto, RecordMedicalDto, RecordTestDto, RecordTrainingDto, RenewDto, ReplaceDto, StatusChangeDto } from './licences.dto';
import { LicencesService } from './licences.service';

@ApiTags('licences')
@ApiBearerAuth()
@Controller('licences')
export class LicencesController {
  constructor(private readonly licences: LicencesService, private readonly master: MasterDataService) {}

  /** National master data: categories, hierarchy, prerequisites and codes (Annex 1 and 2). */
  @Public()
  @Get('master-data')
  async masterData() {
    const [rules, codes] = await Promise.all([this.master.categories(), this.master.codes()]);
    return {
      categories: rules.filter((r) => r.active).map((r) => ({ ...r, code: r.category })),
      codes: Object.fromEntries(codes.filter((c) => c.active).map((c) => [c.code, c.description])),
    };
  }

  @Roles(Role.TRAINING_INSTITUTION, Role.LICENSING_OFFICER, Role.EXAMINER, Role.MOL_REVIEWER)
  @Get('training')
  trainingRecords(@CurrentUser() u: AuthUser, @Query('driverId') driverId?: string) {
    return this.licences.trainingRecords(u, driverId);
  }

  @Roles(Role.TRAINING_INSTITUTION, Role.LICENSING_OFFICER, Role.EXAMINER, Role.MOL_REVIEWER)
  @Get('training/status')
  trainingStatus(@Query('driverId') driverId: string, @Query('category') category: LicenceCategory) {
    return this.licences.trainingStatus(driverId, category);
  }

  @Roles(Role.TRAINING_INSTITUTION)
  @Post('training')
  training(@Body() dto: RecordTrainingDto, @CurrentUser() u: AuthUser) {
    return this.licences.recordTraining(dto, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.TRAINING_INSTITUTION)
  @Post('learner-permits')
  learner(@Body() dto: LearnerPermitDto) {
    return this.licences.issueLearnerPermit(dto);
  }

  @Roles(Role.EXAMINER)
  @Post('tests')
  test(@Body() dto: RecordTestDto, @CurrentUser() u: AuthUser) {
    return this.licences.recordTest(dto, u);
  }

  @Roles(Role.HEALTH_FACILITY)
  @Post('medical')
  medical(@Body() dto: RecordMedicalDto, @CurrentUser() u: AuthUser) {
    return this.licences.recordMedical(dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post('issue')
  issue(@Body() dto: IssueLicenceDto, @CurrentUser() u: AuthUser) {
    return this.licences.issue(dto, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER, Role.TRAFFIC_POLICE)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: LicenceStatus, @Query('region') region?: string, @Query('skip') skip?: string, @Query('take') take?: string) {
    // Federated model (§1): licensing authorities manage their own region; national roles see all.
    const scoped = u.role === Role.LICENSING_OFFICER ? u.region ?? region : region;
    return this.licences.list({ status, region: scoped, skip: Number(skip) || 0, take: Number(take) || 50 });
  }

  @Roles(Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get(':id')
  get(@Param('id') id: string) {
    return this.licences.get(id);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Get(':id/card')
  card(@Param('id') id: string) {
    return this.licences.card(id);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/renew')
  renew(@Param('id') id: string, @Body() dto: RenewDto, @CurrentUser() u: AuthUser) {
    return this.licences.renew(id, dto.categories, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/replace')
  replace(@Param('id') id: string, @Body() dto: ReplaceDto, @CurrentUser() u: AuthUser) {
    return this.licences.replace(id, dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/suspend')
  suspend(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    return this.licences.changeStatus(id, LicenceStatus.SUSPENDED, dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/reinstate')
  reinstate(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    return this.licences.changeStatus(id, LicenceStatus.ACTIVE, dto, u);
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/clear-retest')
  clearRetest(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.licences.clearRetest(id, u);
  }

  /** Runs the daily validity job on demand (expiry and reminders). */
  @Roles(Role.MOL_ADMIN)
  @Post('jobs/validity')
  validityJob() {
    return this.licences.dailyValidity();
  }

  @Roles(Role.LICENSING_OFFICER)
  @Post(':id/revoke')
  revoke(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    return this.licences.changeStatus(id, LicenceStatus.REVOKED, dto, u);
  }
}

@Module({ controllers: [LicencesController], providers: [LicencesService], exports: [LicencesService] })
export class LicencesModule {}
