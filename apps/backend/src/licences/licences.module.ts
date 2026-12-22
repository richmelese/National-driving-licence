import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LicenceStatus, Role } from '@prisma/client';
import { LicenceCategory } from '@dms/shared';
import { MasterDataService } from '../master-data/master-data.module';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { assertRegion, LICENCE_READERS, scopedRegion } from './licence-access';
import { LearnerPermitDto, RecordMedicalDto, RecordTestDto, RecordTrainingDto, StatusChangeDto } from './licences.dto';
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

  /*
   * Issuance, renewal and replacement are no longer direct actions: they go through a licence
   * application (L1 opens → eligibility → payment → L2 approves → L3 prints and hands over) so the
   * two-person control cannot be bypassed. See ApplicationsController (/applications).
   */

  @Roles(...LICENCE_READERS, Role.TRAFFIC_POLICE)
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: LicenceStatus, @Query('region') region?: string, @Query('skip') skip?: string, @Query('take') take?: string, @Query('paged') paged?: string, @Query('q') q?: string) {
    // Federated model (§1): regional staff see their own region; national roles see all.
    return this.licences.list({ status, region: scopedRegion(u, region), skip: Math.max(0, Number(skip) || 0), take: Math.max(1, Number(take) || 50), paged: paged === '1', q });
  }

  @Roles(...LICENCE_READERS)
  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const l = await this.licences.get(id);
    assertRegion(u, l.region, 'licence');
    return l;
  }

  @Roles(Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.CARD_PRINTER)
  @Get(':id/card')
  async card(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    assertRegion(u, (await this.licences.get(id)).region, 'licence');
    return this.licences.card(id);
  }

  /** Suspension, reinstatement and revocation are decisions of the licensing approver (L2, W6.8). */
  @Roles(Role.LICENSING_APPROVER)
  @Post(':id/suspend')
  async suspend(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    assertRegion(u, (await this.licences.get(id)).region, 'licence');
    return this.licences.changeStatus(id, LicenceStatus.SUSPENDED, dto, u);
  }

  @Roles(Role.LICENSING_APPROVER)
  @Post(':id/reinstate')
  async reinstate(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    assertRegion(u, (await this.licences.get(id)).region, 'licence');
    return this.licences.changeStatus(id, LicenceStatus.ACTIVE, dto, u);
  }

  @Roles(Role.LICENSING_APPROVER)
  @Post(':id/revoke')
  async revoke(@Param('id') id: string, @Body() dto: StatusChangeDto, @CurrentUser() u: AuthUser) {
    assertRegion(u, (await this.licences.get(id)).region, 'licence');
    return this.licences.changeStatus(id, LicenceStatus.REVOKED, dto, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.LICENSING_APPROVER)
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
}

@Module({ controllers: [LicencesController], providers: [LicencesService], exports: [LicencesService] })
export class LicencesModule {}
