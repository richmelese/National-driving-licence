import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { ForeignModule } from '../foreign/foreign.module';
import { LegacyModule } from '../legacy/legacy.module';
import { LICENCE_READERS } from '../licences/licence-access';
import { LicencesModule } from '../licences/licences.module';
import { HandoverDto, ListApplicationsQuery, OpenApplicationDto, OptionalReasonDto, PaymentCallbackDto, PaymentConfirmationDto, PrintDto, ReasonDto } from './applications.dto';
import { ApplicationsService } from './applications.service';

/**
 * Licence applications (W6.5–W6.9, W7). Roles:
 * L1 LICENSING_OFFICER opens, re-checks, takes payment; L2 LICENSING_APPROVER approves or rejects;
 * L3 CARD_PRINTER prints and hands over; L10 / M4 and the Ministry read; APPLICANT sees and opens
 * their own renewal and replacement applications.
 */
@ApiTags('applications')
@ApiBearerAuth()
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly apps: ApplicationsService) {}

  @Roles(...LICENCE_READERS, Role.APPLICANT)
  @Get('fees')
  fees() {
    return this.apps.fees();
  }

  @Roles(...LICENCE_READERS, Role.APPLICANT)
  @Get('summary')
  summary(@Query() q: ListApplicationsQuery, @CurrentUser() u: AuthUser) {
    return this.apps.summary(q, u);
  }

  @Roles(...LICENCE_READERS, Role.APPLICANT)
  @Get()
  list(@Query() q: ListApplicationsQuery, @CurrentUser() u: AuthUser) {
    return this.apps.list(q, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.APPLICANT)
  @Post()
  open(@Body() dto: OpenApplicationDto, @CurrentUser() u: AuthUser) {
    return this.apps.open(dto, u);
  }

  /**
   * Payment gateway callback (telebirr / bank). Not called by people: the gateway signs
   * "reference:amount" with HMAC-SHA256 using PAYMENT_CALLBACK_SECRET (header x-gateway-signature).
   */
  @Public()
  @HttpCode(200)
  @Post('payments/callback')
  callback(@Body() dto: PaymentCallbackDto, @Headers('x-gateway-signature') signature?: string) {
    return this.apps.gatewayCallback(dto, signature);
  }

  @Roles(...LICENCE_READERS, Role.APPLICANT)
  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.apps.get(id, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.LICENSING_APPROVER)
  @HttpCode(200)
  @Post(':id/check')
  check(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.apps.check(id, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.APPLICANT)
  @Post(':id/payment-order')
  paymentOrder(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.apps.paymentOrder(id, u);
  }

  /** Counter receipt recorded by the registration officer. */
  @Roles(Role.LICENSING_OFFICER)
  @HttpCode(200)
  @Post(':id/payment-confirmation')
  confirm(@Param('id') id: string, @Body() dto: PaymentConfirmationDto, @CurrentUser() u: AuthUser) {
    return this.apps.confirmPayment(id, dto.reference, u);
  }

  @Roles(Role.LICENSING_APPROVER)
  @HttpCode(200)
  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.apps.approve(id, u);
  }

  @Roles(Role.LICENSING_APPROVER)
  @HttpCode(200)
  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser) {
    return this.apps.reject(id, dto.reason, u);
  }

  @Roles(Role.LICENSING_OFFICER, Role.APPLICANT)
  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Body() dto: OptionalReasonDto, @CurrentUser() u: AuthUser) {
    return this.apps.cancel(id, dto.reason, u);
  }

  @Roles(Role.CARD_PRINTER, Role.LICENSING_APPROVER, Role.LICENSING_OFFICER)
  @Get(':id/card')
  card(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.apps.card(id, u);
  }

  @Roles(Role.CARD_PRINTER)
  @HttpCode(200)
  @Post(':id/print')
  print(@Param('id') id: string, @Body() dto: PrintDto, @CurrentUser() u: AuthUser) {
    return this.apps.print(id, dto.cardSerial, u);
  }

  @Roles(Role.CARD_PRINTER)
  @HttpCode(200)
  @Post(':id/handover')
  handover(@Param('id') id: string, @Body() dto: HandoverDto, @CurrentUser() u: AuthUser) {
    return this.apps.handover(id, dto, u);
  }
}

@Module({
  imports: [LicencesModule, LegacyModule, ForeignModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
})
export class ApplicationsModule {}
