import { Body, Controller, Get, Module, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role, TintPermitType, TintStatus } from '@prisma/client';
import { TINT_PERMIT_TYPE_INFO, TINT_SLA, VLT_LIMITS, VLT_TOLERANCE_POINTS, WINDSCREEN_TOP_STRIP_CM } from '@dms/shared';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { MetersModule } from '../meters/meters.module';
import { PenaltiesModule } from '../penalties/penalties.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import {
  ApplyTintDto,
  BoardMemberDto,
  BoardMemberStatusDto,
  DecisionDto,
  MeasurementDto,
  MedicalConfirmationDto,
  MigratePaperPermitDto,
  PaymentConfirmDto,
  RecommendationDto,
  ResubmitDto,
  ReturnForCorrectionDto,
  ScreeningDto,
  SensitiveViewDto,
  TerminateDto,
  UploadDocumentDto,
  ViolationDto,
} from './tint.dto';
import { TintService } from './tint.service';

const APPLICANT_ROLES = [Role.APPLICANT, Role.REGIONAL_SCREENER, Role.MOFA_PROTOCOL, Role.POLICE_COMMISSION, Role.APPOINTING_INSTITUTION];
const MOL_ROLES = [Role.MOL_REVIEWER, Role.LEAD_EXECUTIVE, Role.MINISTER];

@ApiTags('tint-permits')
@ApiBearerAuth()
@Controller('tint')
export class TintController {
  constructor(private readonly tint: TintService) {}

  /** VLT rules, permit types and service standards (Annex 1). */
  @Public()
  @Get('rules')
  rules() {
    return { vltLimits: VLT_LIMITS, tolerancePoints: VLT_TOLERANCE_POINTS, windscreenTopStripCm: WINDSCREEN_TOP_STRIP_CM, permitTypes: TINT_PERMIT_TYPE_INFO, sla: TINT_SLA };
  }

  @Get('permits')
  list(
    @CurrentUser() u: AuthUser,
    @Query('status') status?: TintStatus,
    @Query('type') type?: TintPermitType,
    @Query('region') region?: string,
    @Query('overdue') overdue?: string,
  ) {
    return this.tint.list(u, { status, type, region, overdue: overdue === 'true' });
  }

  @Roles(...APPLICANT_ROLES)
  @Post('permits')
  apply(@Body() dto: ApplyTintDto, @CurrentUser() u: AuthUser) {
    return this.tint.apply(dto, u);
  }

  @Roles(...APPLICANT_ROLES)
  @Post('permits/migrate-paper')
  migrate(@Body() dto: MigratePaperPermitDto, @CurrentUser() u: AuthUser) {
    return this.tint.migratePaper(dto, u);
  }

  /** Runs the daily expiry / reminder job on demand. */
  @Roles(Role.MOL_ADMIN)
  @Post('jobs/daily')
  daily() {
    return this.tint.dailyMaintenance();
  }

  /** Runs the overdue-step alerts on demand (also hourly and in the daily job). */
  @Roles(Role.MOL_ADMIN)
  @Post('jobs/overdue-alerts')
  overdue() {
    return this.tint.overdueAlerts();
  }

  /** Designated hospital medical boards and their members (W10.2). */
  @Roles(Role.MOL_REVIEWER)
  @Get('medical-boards')
  boards() {
    return this.tint.boards();
  }

  @Roles(Role.MOL_REVIEWER)
  @Post('medical-boards/members')
  addBoardMember(@Body() dto: BoardMemberDto, @CurrentUser() u: AuthUser) {
    return this.tint.addBoardMember(dto, u);
  }

  @Roles(Role.MOL_REVIEWER)
  @Post('medical-boards/members/:userId/status')
  boardMemberStatus(@Param('userId') userId: string, @Body() dto: BoardMemberStatusDto, @CurrentUser() u: AuthUser) {
    return this.tint.setBoardMemberActive(userId, dto.active, u);
  }

  @Roles(Role.REGIONAL_SCREENER, Role.MEDICAL_BOARD, ...MOL_ROLES, ...APPLICANT_ROLES, Role.TINT_INSTALLER, Role.INSPECTION_STATION)
  @Get('permits/:id')
  get(@Param('id') id: string) {
    return this.tint.get(id);
  }

  @Roles(...APPLICANT_ROLES)
  @Post('permits/:id/documents')
  document(@Param('id') id: string, @Body() dto: UploadDocumentDto) {
    return this.tint.addDocument(id, dto);
  }

  @Roles(Role.MEDICAL_BOARD)
  @Post('permits/:id/medical-confirmation')
  medical(@Param('id') id: string, @Body() dto: MedicalConfirmationDto, @CurrentUser() u: AuthUser) {
    return this.tint.confirmMedical(id, dto, u);
  }

  @Roles(Role.REGIONAL_SCREENER)
  @Post('permits/:id/screening')
  screen(@Param('id') id: string, @Body() dto: ScreeningDto, @CurrentUser() u: AuthUser) {
    return this.tint.screen(id, dto, u);
  }

  /** Screener returns the application to the submitter for correction (§11). */
  @Roles(Role.REGIONAL_SCREENER)
  @Post('permits/:id/return')
  returnForCorrection(@Param('id') id: string, @Body() dto: ReturnForCorrectionDto, @CurrentUser() u: AuthUser) {
    return this.tint.returnForCorrection(id, dto, u);
  }

  /** Submitter corrects and resubmits; screening starts again with a new due date. */
  @Roles(...APPLICANT_ROLES)
  @Post('permits/:id/resubmit')
  resubmit(@Param('id') id: string, @Body() dto: ResubmitDto, @CurrentUser() u: AuthUser) {
    return this.tint.resubmit(id, dto, u);
  }

  /** Medical findings / security assessment: stated reason required, every view logged (§12). */
  @Roles(Role.MEDICAL_BOARD, Role.POLICE_COMMISSION, ...MOL_ROLES)
  @Post('permits/:id/sensitive')
  sensitive(@Param('id') id: string, @Body() dto: SensitiveViewDto, @CurrentUser() u: AuthUser, @Req() req: { ip?: string }) {
    return this.tint.viewSensitive(id, dto, u, req.ip);
  }

  @Roles(Role.MOL_REVIEWER)
  @Post('permits/:id/recommendation')
  recommend(@Param('id') id: string, @Body() dto: RecommendationDto, @CurrentUser() u: AuthUser) {
    return this.tint.recommend(id, dto, u);
  }

  @Roles(Role.LEAD_EXECUTIVE, Role.MINISTER)
  @Post('permits/:id/decision')
  decide(@Param('id') id: string, @Body() dto: DecisionDto, @CurrentUser() u: AuthUser) {
    return this.tint.decide(id, dto, u);
  }

  @Roles(...APPLICANT_ROLES)
  @Post('permits/:id/payment-order')
  paymentOrder(@Param('id') id: string) {
    return this.tint.paymentOrder(id);
  }

  /** In production this is the payment gateway callback. */
  @Roles(...APPLICANT_ROLES)
  @Post('permits/:id/payment-confirmation')
  confirmPayment(@Param('id') id: string, @Body() dto: PaymentConfirmDto, @CurrentUser() u: AuthUser) {
    return this.tint.confirmPayment(id, dto, u);
  }

  @Roles(...APPLICANT_ROLES, ...MOL_ROLES)
  @Get('permits/:id/certificate')
  certificate(@Param('id') id: string) {
    return this.tint.certificate(id);
  }

  @Roles(...APPLICANT_ROLES)
  @Post('permits/:id/renew')
  renew(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.tint.renew(id, u);
  }

  @Roles(...MOL_ROLES)
  @Post('permits/:id/terminate')
  terminate(@Param('id') id: string, @Body() dto: TerminateDto, @CurrentUser() u: AuthUser) {
    return this.tint.terminate(id, dto.reason, u);
  }

  @Roles(Role.TINT_INSTALLER, Role.INSPECTION_STATION)
  @Post('measurements')
  measure(@Body() dto: MeasurementDto, @CurrentUser() u: AuthUser) {
    return this.tint.measure(dto, u);
  }

  @Roles(Role.TRAFFIC_POLICE)
  @Post('violations')
  violation(@Body() dto: ViolationDto, @CurrentUser() u: AuthUser) {
    return this.tint.violation(dto, u);
  }

  /** Vehicle registration hook: ownership transfer ends any tint permit. */
  @Roles(Role.INSPECTION_STATION)
  @Post('vehicle-transfer/:plate')
  transfer(@Param('plate') plate: string, @CurrentUser() u: AuthUser) {
    return this.tint.onVehicleTransfer(plate, u);
  }
}

@Module({ imports: [VehiclesModule, PenaltiesModule, MetersModule], controllers: [TintController], providers: [TintService] })
export class TintModule {}
