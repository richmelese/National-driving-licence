import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { ForeignModule } from '../foreign/foreign.module';
import { LegacyModule } from '../legacy/legacy.module';
import { LICENCE_READERS } from '../licences/licence-access';
import { LicencesModule } from '../licences/licences.module';
import { CardPdfService } from '../licences/card/card-pdf.service';
import { HandoverDto, ListApplicationsQuery, OpenApplicationDto, OptionalReasonDto, PaymentCallbackDto, PaymentConfirmationDto, PrintDto, PrintQueueQuery, ReasonDto, ReprintOverrideDto } from './applications.dto';
import { ApplicationsService } from './applications.service';
import { CardPrintService, RenderedCard } from './card-print.service';
import { CardStockModule } from './card-stock';

/** Sends a rendered card as an inline PDF; errors before this point stay JSON. */
function sendPdf(res: Response, card: RenderedCard) {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${card.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    'Cache-Control': 'no-store',
    'X-Card-Serial': card.serial,
    'X-Card-Version': String(card.cardVersion),
  });
  return new StreamableFile(card.pdf);
}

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
  constructor(private readonly apps: ApplicationsService, private readonly cards: CardPrintService) {}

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

  /** L3 print queue, oldest first (FIFO), with card readiness per application. */
  @Roles(Role.CARD_PRINTER, Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR)
  @Get('print-queue')
  printQueue(@Query() q: PrintQueueQuery, @CurrentUser() u: AuthUser) {
    return this.cards.queue(q, u);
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

  /** What is still missing before the card can be printed (photo, signature, Amharic name…). */
  @Roles(Role.CARD_PRINTER, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER)
  @Get(':id/card/readiness')
  readiness(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.cards.readiness(id, u);
  }

  /** Specimen PDF (SPECIMEN overlay, dummy QR). Does not use up the print. */
  @Roles(Role.CARD_PRINTER, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER)
  @Get(':id/card/preview')
  async preview(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    return sendPdf(res, await this.cards.preview(id, u));
  }

  /** One-time print: returns the CR80 card PDF (front + back) and records the card stock serial. */
  @Roles(Role.CARD_PRINTER)
  @HttpCode(200)
  @Post(':id/print')
  async print(@Param('id') id: string, @Body() dto: PrintDto, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    return sendPdf(res, await this.cards.print(id, dto.cardSerial, dto.printerId, u));
  }

  /** Supervisor reprint override: spoils the printed card (serial + version) and re-opens one print. */
  @Roles(Role.LICENSING_APPROVER, Role.REGIONAL_SUPERVISOR)
  @HttpCode(200)
  @Post(':id/reprint-override')
  reprintOverride(@Param('id') id: string, @Body() dto: ReprintOverrideDto, @CurrentUser() u: AuthUser) {
    return this.cards.reprintOverride(id, dto, u);
  }

  @Roles(Role.CARD_PRINTER)
  @HttpCode(200)
  @Post(':id/handover')
  handover(@Param('id') id: string, @Body() dto: HandoverDto, @CurrentUser() u: AuthUser) {
    return this.apps.handover(id, dto, u);
  }
}

@Module({
  imports: [LicencesModule, LegacyModule, ForeignModule, CardStockModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService, CardPrintService, CardPdfService],
})
export class ApplicationsModule {}
