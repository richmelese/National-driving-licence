import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApplicationStatus, ApplicationType, GrantStatus, LicenceApplication, LicenceEventType, LicenceStatus, Prisma, Role } from '@prisma/client';
import { LicenceCategory } from '@dms/shared';
import { createHmac, timingSafeEqual } from 'crypto';
import { AuthUser, userHas } from '../common/auth';
import { AppException } from '../common/errors';
import { NotificationsService } from '../common/notifications.service';
import { NumberingService } from '../common/numbering.service';
import { SigningService } from '../credentials/signing.service';
import { ForeignService } from '../foreign/foreign.module';
import { PaymentsService } from '../integrations/integrations.module';
import { LegacyService } from '../legacy/legacy.module';
import { assertRegion, isRegional, scopedRegion } from '../licences/licence-access';
import { reprintNote } from '../licences/card/reprint-note';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';
import { HandoverDto, ListApplicationsQuery, OpenApplicationDto, PaymentCallbackDto } from './applications.dto';

/** Fee schedule code for each application type (SH4). */
export const FEE_CODE: Record<ApplicationType, string> = {
  NEW_CATEGORY: 'LICENCE_NEW_CATEGORY',
  RENEWAL: 'LICENCE_RENEWAL',
  REPLACEMENT: 'LICENCE_REPLACEMENT',
  LEGACY_CONVERSION: 'LEGACY_CONVERSION',
  FOREIGN_CONVERSION: 'FOREIGN_CONVERSION',
};

const OPEN: ApplicationStatus[] = [ApplicationStatus.APPLIED, ApplicationStatus.ELIGIBLE];

const TYPE_LABEL: Record<ApplicationType, string> = {
  NEW_CATEGORY: 'new category',
  RENEWAL: 'renewal',
  REPLACEMENT: 'replacement card',
  LEGACY_CONVERSION: 'legacy licence conversion',
  FOREIGN_CONVERSION: 'foreign licence conversion',
};

interface Eligibility {
  eligible: boolean;
  reasons: string[];
  checkedAt: string;
  checkedById?: string;
  /** Extra facts shown to the approver (e.g. Annex 3 table, Fayda re-verification). */
  facts?: Record<string, unknown>;
  /** Signed approval decision (§5.10). */
  decision?: { signature: string; signedAt: string };
}

const DRIVER_SELECT = { id: true, ndin: true, fullName: true, fullNameAm: true, dateOfBirth: true, phone: true, region: true, faydaLast4: true, identityVerification: true } satisfies Prisma.DriverSelect;

/**
 * Licence application pipeline (W6.5–W6.9, W7) with separation of duties:
 * L1 opens → system eligibility check → payment (if a fee applies) → L2 approves (the licence is
 * granted, renewed, replaced or converted at this point) → L3 prints the card → L3 hands it over.
 * The person who opened an application may never approve or reject it.
 */
@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly licences: LicencesService,
    private readonly legacy: LegacyService,
    private readonly foreign: ForeignService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    private readonly signing: SigningService,
    private readonly config: ConfigService,
  ) {}

  // ─────────── Fees ───────────

  fees() {
    return this.prisma.feeSchedule.findMany({ orderBy: { code: 'asc' } });
  }

  private async feeFor(type: ApplicationType) {
    const f = await this.prisma.feeSchedule.findUnique({ where: { code: FEE_CODE[type] } });
    return f?.active ? f.amount : 0;
  }

  // ─────────── Open ───────────

  async open(dto: OpenApplicationDto, actor: AuthUser) {
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId }, include: { licence: { include: { categories: true } } } });
    if (!driver) throw new NotFoundException('Driver not found');
    if (driver.mergedIntoId) throw new BadRequestException('This driver record was merged into another record; open the application on the primary record');

    const staff = userHas(actor, Role.LICENSING_OFFICER);
    if (!staff) {
      // Applicants (P1) may apply online for their own renewal or replacement only.
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      if (!me?.driverId || me.driverId !== driver.id) throw new ForbiddenException('You can only apply for your own licence');
      if (dto.type !== ApplicationType.RENEWAL && dto.type !== ApplicationType.REPLACEMENT) {
        throw new ForbiddenException('Online applications are available for renewal and replacement; other applications are opened at the licensing counter');
      }
    }
    assertRegion(actor, driver.region, 'driver record');

    const pending = await this.prisma.licenceApplication.findFirst({ where: { driverId: driver.id, type: dto.type, status: { in: OPEN } } });
    if (pending) throw new ConflictException(`Application ${pending.applicationNumber} for a ${TYPE_LABEL[dto.type]} is already open for this driver`);

    const data: Prisma.LicenceApplicationUncheckedCreateInput = {
      applicationNumber: '',
      driverId: driver.id,
      type: dto.type,
      categories: [],
      codes: dto.codes ?? [],
      trailerEndorsement: !!dto.trailerEndorsement,
      region: (isRegional(actor) ? actor.region : null) ?? driver.region ?? driver.licence?.region ?? actor.region ?? null,
      openedById: actor.id,
      feeAmount: await this.feeFor(dto.type),
    };
    const facts: Record<string, unknown> = {};

    switch (dto.type) {
      case ApplicationType.NEW_CATEGORY: {
        if (dto.categories?.length !== 1) throw new BadRequestException('Apply for exactly one category per application');
        data.categories = dto.categories;
        break;
      }
      case ApplicationType.RENEWAL: {
        if (!driver.licence) throw new BadRequestException('The driver holds no licence to renew');
        const renewable = driver.licence.categories.filter((g) => g.status !== GrantStatus.REVOKED).map((g) => g.category);
        const wanted = dto.categories?.length ? dto.categories : renewable;
        const unknown = wanted.filter((c) => !renewable.includes(c));
        if (unknown.length) throw new BadRequestException(`Not held and renewable: ${unknown.join(', ')}`);
        data.categories = wanted;
        data.licenceId = driver.licence.id;
        break;
      }
      case ApplicationType.REPLACEMENT: {
        if (!driver.licence) throw new BadRequestException('The driver holds no licence card to replace');
        if (!dto.faydaNumber) throw new BadRequestException('Fayda re-verification is required for a replacement (faydaNumber)');
        if (!dto.lossDeclaration) throw new BadRequestException('The holder must declare that the card was lost, stolen or damaged');
        data.licenceId = driver.licence.id;
        data.categories = driver.licence.categories.filter((g) => g.status === GrantStatus.ACTIVE).map((g) => g.category);
        data.replaceReason = dto.replaceReason ?? 'LOST';
        break;
      }
      case ApplicationType.LEGACY_CONVERSION: {
        if (!dto.legacyLicenceId) throw new BadRequestException('legacyLicenceId is required');
        const pendingConv = await this.prisma.licenceApplication.findFirst({ where: { legacyLicenceId: dto.legacyLicenceId, status: { in: [...OPEN, ApplicationStatus.APPROVED] } } });
        if (pendingConv) throw new ConflictException(`Legacy licence already in application ${pendingConv.applicationNumber}`);
        const { proposal, rec } = await this.legacy.conversionEligibility(dto.legacyLicenceId, driver.id);
        assertRegion(actor, rec.region, 'legacy licence');
        data.legacyLicenceId = rec.id;
        data.categories = proposal.categories.map((c) => c.category);
        data.codes = Array.from(new Set(proposal.categories.flatMap((c) => c.codes)));
        facts.annex3Table = proposal.table;
        facts.proposal = proposal.categories;
        facts.legacyNumber = rec.legacyNumber;
        break;
      }
      case ApplicationType.FOREIGN_CONVERSION: {
        if (!dto.foreignLicenceId) throw new BadRequestException('foreignLicenceId is required');
        const rec = await this.prisma.foreignLicence.findUnique({ where: { id: dto.foreignLicenceId } });
        if (!rec) throw new NotFoundException('Foreign licence not found');
        if (rec.driverId !== driver.id) throw new BadRequestException('The foreign licence belongs to a different driver record');
        const pendingConv = await this.prisma.licenceApplication.findFirst({ where: { foreignLicenceId: rec.id, status: { in: [...OPEN, ApplicationStatus.APPROVED] } } });
        if (pendingConv) throw new ConflictException(`Foreign licence already in application ${pendingConv.applicationNumber}`);
        const { cats } = await this.foreign.conversionEligibility(rec.id);
        data.foreignLicenceId = rec.id;
        data.categories = [...cats];
        facts.country = rec.country;
        facts.foreignLicenceNumber = rec.licenceNumber;
        facts.foreignCategories = rec.foreignCategories;
        break;
      }
    }

    data.applicationNumber = await this.numbering.applicationNumber();

    if (dto.type === ApplicationType.REPLACEMENT) {
      // The lost card is cancelled at once (W6.7): its QR fails verification from now on.
      const updated = await this.licences.cancelLostCard(data.licenceId!, { faydaNumber: dto.faydaNumber!, lossDeclaration: true }, actor, data.applicationNumber);
      facts.faydaReverifiedAt = new Date().toISOString();
      facts.cancelledCardVersion = updated.cardVersion - 1;
    }

    const app = await this.prisma.licenceApplication.create({ data: { ...data, eligibility: { eligible: false, reasons: ['Not yet checked'], checkedAt: new Date().toISOString(), facts } as unknown as Prisma.InputJsonValue } });
    await this.notifications.notify(
      'application.received',
      { name: driver.fullName, phone: driver.phone, email: driver.email },
      { applicationNumber: app.applicationNumber, type: TYPE_LABEL[app.type] },
      { entity: 'LicenceApplication', entityId: app.id },
    );
    return this.refresh(app, actor);
  }

  // ─────────── Eligibility ───────────

  /** Runs the system eligibility check for the application type. Never changes licence data. */
  private async evaluate(app: LicenceApplication): Promise<string[]> {
    switch (app.type) {
      case ApplicationType.NEW_CATEGORY: {
        const r = await this.licences.issueEligibility({ driverId: app.driverId, category: app.categories[0] as LicenceCategory, trailerEndorsement: app.trailerEndorsement, codes: app.codes });
        return r.errors;
      }
      case ApplicationType.RENEWAL:
        return (await this.licences.renewEligibility(app.licenceId!, app.categories as LicenceCategory[])).errors;
      case ApplicationType.REPLACEMENT: {
        const l = await this.prisma.licence.findUnique({ where: { id: app.licenceId! } });
        if (!l) return ['Licence not found'];
        return l.status === LicenceStatus.REVOKED ? ['A revoked licence cannot be replaced'] : [];
      }
      case ApplicationType.LEGACY_CONVERSION:
        return (await this.legacy.conversionEligibility(app.legacyLicenceId!, app.driverId)).errors;
      case ApplicationType.FOREIGN_CONVERSION:
        return (await this.foreign.conversionEligibility(app.foreignLicenceId!)).errors;
    }
  }

  private elig(app: LicenceApplication): Eligibility {
    return (app.eligibility as unknown as Eligibility) ?? { eligible: false, reasons: [], checkedAt: '' };
  }

  /** Re-checks eligibility and moves the application between APPLIED and ELIGIBLE. */
  private async refresh(app: LicenceApplication, actor: AuthUser) {
    const reasons = await this.evaluate(app);
    const prev = this.elig(app);
    const eligibility: Eligibility = { ...prev, eligible: reasons.length === 0, reasons, checkedAt: new Date().toISOString(), checkedById: actor.id };
    await this.prisma.licenceApplication.updateMany({
      where: { id: app.id, status: { in: OPEN } },
      data: { status: reasons.length ? ApplicationStatus.APPLIED : ApplicationStatus.ELIGIBLE, eligibility: eligibility as unknown as Prisma.InputJsonValue },
    });
    return this.get(app.id, actor);
  }

  async check(id: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (!OPEN.includes(app.status)) throw new BadRequestException(`Eligibility is checked only while an application is open (status ${app.status})`);
    return this.refresh(app, actor);
  }

  // ─────────── Payment ───────────

  async paymentOrder(id: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (!OPEN.includes(app.status)) throw new BadRequestException(`Application is ${app.status}`);
    if (app.feeAmount <= 0) throw new BadRequestException('No fee applies to this application');
    if (app.paidAt) throw new BadRequestException('Already paid');
    const order = await this.payments.createOrder(app.feeAmount, `Licence application ${app.applicationNumber} (${TYPE_LABEL[app.type]})`);
    await this.prisma.licenceApplication.update({ where: { id }, data: { paymentRef: order.reference } });
    return order;
  }

  /** Counter receipt recorded by the registration officer (cash / bank slip checked against the order). */
  async confirmPayment(id: string, reference: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (!app.paymentRef || app.paymentRef !== reference) throw new BadRequestException('The reference does not match the payment order of this application');
    return this.markPaid(app);
  }

  /** Payment gateway callback (telebirr / bank): HMAC-SHA256 of "reference:amount" with PAYMENT_CALLBACK_SECRET. */
  async gatewayCallback(dto: PaymentCallbackDto, signature: string | undefined) {
    const secret = this.callbackSecret();
    const expected = createHmac('sha256', secret).update(`${dto.reference}:${dto.amount}`).digest('hex');
    const given = Buffer.from(String(signature ?? ''), 'utf8');
    if (given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected, 'utf8'))) {
      throw new UnauthorizedException('Invalid payment gateway signature');
    }
    const app = await this.prisma.licenceApplication.findFirst({ where: { paymentRef: dto.reference } });
    if (!app) throw new NotFoundException('Unknown payment reference');
    if (dto.amount !== app.feeAmount) throw new BadRequestException(`Amount ${dto.amount} does not match the fee ${app.feeAmount}`);
    const r = await this.markPaid(app);
    return { applicationNumber: r.applicationNumber, paidAt: r.paidAt };
  }

  private callbackSecret() {
    const s = this.config.get<string>('PAYMENT_CALLBACK_SECRET');
    if (s) return s;
    if (this.config.get('NODE_ENV') === 'production') throw new UnauthorizedException('Payment callback is not configured');
    return 'dev-payment-callback-secret';
  }

  private async markPaid(app: LicenceApplication) {
    if (app.paidAt) return app; // idempotent: gateways retry callbacks
    if (!OPEN.includes(app.status)) throw new BadRequestException(`Application is ${app.status}`);
    const r = await this.payments.confirm(app.paymentRef!);
    if (!r.paid) throw new BadRequestException('Payment not confirmed by the gateway');
    return this.prisma.licenceApplication.update({ where: { id: app.id }, data: { paidAt: r.paidAt } });
  }

  // ─────────── Decision (L2) ───────────

  private assertNotOpener(app: LicenceApplication, actor: AuthUser, what: string) {
    if (app.openedById === actor.id) {
      throw new ForbiddenException(`Two-person control: you opened application ${app.applicationNumber}, so you cannot ${what} it`);
    }
  }

  async approve(id: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    this.assertNotOpener(app, actor, 'approve');
    if (app.status !== ApplicationStatus.ELIGIBLE) {
      const reasons = this.elig(app).reasons;
      throw new BadRequestException(
        app.status === ApplicationStatus.APPLIED
          ? [`Approval blocked: application ${app.applicationNumber} has not passed the eligibility check`, ...reasons]
          : `Application is ${app.status}`,
      );
    }
    if (app.feeAmount > 0 && !app.paidAt) throw new BadRequestException(`Approval blocked: the fee of ${app.feeAmount} ETB has not been paid`);

    // Conditions may have changed since the check (medical expired, licence suspended…).
    const reasons = await this.evaluate(app);
    if (reasons.length) {
      await this.refresh(app, actor);
      throw new BadRequestException(['Approval blocked: the application is no longer eligible', ...reasons]);
    }

    // Claim the application so two approvers cannot act on it at once.
    const now = new Date();
    const claimed = await this.prisma.licenceApplication.updateMany({ where: { id, status: ApplicationStatus.ELIGIBLE }, data: { status: ApplicationStatus.APPROVED, approvedById: actor.id, approvedAt: now } });
    if (!claimed.count) throw new ConflictException('The application was decided by someone else');

    let licenceId: string;
    try {
      licenceId = await this.perform(app, actor);
    } catch (e) {
      await this.prisma.licenceApplication.update({ where: { id }, data: { status: ApplicationStatus.ELIGIBLE, approvedById: null, approvedAt: null } });
      throw e;
    }
    const licence = await this.prisma.licence.findUniqueOrThrow({ where: { id: licenceId }, include: { driver: { select: { fullName: true, phone: true, email: true } } } });
    const signedAt = now.toISOString();
    const decision = { signature: this.signing.signData(`${app.applicationNumber}|${app.type}|${licence.licenceNumber}|${licence.cardVersion}|${actor.id}|${signedAt}`), signedAt };
    await this.prisma.licenceApplication.update({
      where: { id },
      data: { licenceId, cardVersion: licence.cardVersion, eligibility: { ...this.elig(app), decision } as unknown as Prisma.InputJsonValue },
    });
    await this.notifications.notify(
      'application.approved',
      { name: licence.driver.fullName, phone: licence.driver.phone, email: licence.driver.email },
      { applicationNumber: app.applicationNumber, type: TYPE_LABEL[app.type], licenceNumber: licence.licenceNumber },
      { entity: 'LicenceApplication', entityId: id },
    );
    return this.get(id, actor);
  }

  /** Applies the approved application to the licence; returns the licence id. */
  private async perform(app: LicenceApplication, actor: AuthUser): Promise<string> {
    switch (app.type) {
      case ApplicationType.NEW_CATEGORY:
        return (await this.licences.issue({ driverId: app.driverId, category: app.categories[0] as LicenceCategory, trailerEndorsement: app.trailerEndorsement, codes: app.codes }, actor)).id;
      case ApplicationType.RENEWAL:
        return (await this.licences.renew(app.licenceId!, app.categories as LicenceCategory[], actor)).id;
      case ApplicationType.REPLACEMENT:
        // The old card was cancelled when the application was opened; the new card carries the current version.
        await this.prisma.licenceEvent.create({ data: { licenceId: app.licenceId!, type: LicenceEventType.REPLACED, actorId: actor.id, reason: `Replacement approved (${app.applicationNumber})` } });
        return app.licenceId!;
      case ApplicationType.LEGACY_CONVERSION:
        return (await this.legacy.convert(app.legacyLicenceId!, { driverId: app.driverId }, actor)).id;
      case ApplicationType.FOREIGN_CONVERSION:
        return (await this.foreign.convert(app.foreignLicenceId!, actor)).id;
    }
  }

  async reject(id: string, reason: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    this.assertNotOpener(app, actor, 'reject');
    if (!OPEN.includes(app.status)) throw new BadRequestException(`Application is ${app.status}`);
    const r = await this.prisma.licenceApplication.updateMany({ where: { id, status: { in: OPEN } }, data: { status: ApplicationStatus.REJECTED, rejectedReason: reason, approvedById: actor.id, approvedAt: new Date() } });
    if (!r.count) throw new ConflictException('The application was decided by someone else');
    const driver = await this.prisma.driver.findUnique({ where: { id: app.driverId }, select: { fullName: true, phone: true, email: true } });
    await this.notifications.notify(
      'application.rejected',
      { name: driver?.fullName, phone: driver?.phone, email: driver?.email },
      { applicationNumber: app.applicationNumber, type: TYPE_LABEL[app.type], reason },
      { entity: 'LicenceApplication', entityId: id },
    );
    return this.get(id, actor);
  }

  /** Withdrawal by the opener, a registration officer, or the applicant (own application). */
  async cancel(id: string, reason: string | undefined, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (!OPEN.includes(app.status)) throw new BadRequestException(`Only an open application can be cancelled (status ${app.status})`);
    const r = await this.prisma.licenceApplication.updateMany({ where: { id, status: { in: OPEN } }, data: { status: ApplicationStatus.CANCELLED, rejectedReason: reason ?? 'Cancelled' } });
    if (!r.count) throw new ConflictException('The application changed in the meantime');
    return this.get(id, actor);
  }

  // ─────────── Printing and handover (L3) ───────────

  // Printing, preview, readiness, reprint override and the print queue: CardPrintService.

  async handover(id: string, dto: HandoverDto, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (app.status !== ApplicationStatus.PRINTED) throw new BadRequestException(`Only printed cards are handed over (status ${app.status})`);
    if (!dto.identityConfirmed) throw AppException.badRequest('CARD_IDENTITY_NOT_CONFIRMED', "Confirm the collector's identity before handing over the card");
    const licence = await this.prisma.licence.findUniqueOrThrow({ where: { id: app.licenceId! }, include: { driver: { select: { fullName: true, phone: true, email: true } } } });
    if (licence.cardVersion !== app.cardVersion) {
      throw AppException.conflict('CARD_VERSION_STALE', 'The card version changed after printing — ask a supervisor to authorise a reprint (reason VERSION_CHANGED).', {
        printedVersion: app.cardVersion,
        currentVersion: licence.cardVersion,
      });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.licenceApplication.updateMany({
        where: { id, status: ApplicationStatus.PRINTED },
        data: { status: ApplicationStatus.COLLECTED, collectedAt: now, handedOverById: actor.id, handoverNote: dto.note },
      });
      if (!r.count) throw new ConflictException('The application changed in the meantime');
      await tx.licenceEvent.create({
        data: {
          licenceId: licence.id,
          type: LicenceEventType.CARD_COLLECTED,
          actorId: actor.id,
          reason: `Card ${app.cardSerial} collected (${app.applicationNumber})`,
          data: { applicationId: app.id, applicationNumber: app.applicationNumber, cardSerial: app.cardSerial, cardVersion: app.cardVersion, collectorIdMethod: dto.collectorIdMethod ?? null },
        },
      });
    });
    await this.notifications.notify(
      'application.card_collected',
      { name: licence.driver.fullName, phone: licence.driver.phone, email: licence.driver.email },
      { licenceNumber: licence.licenceNumber, date: now.toISOString().slice(0, 10) },
      { entity: 'LicenceApplication', entityId: id },
    );
    return this.get(id, actor);
  }

  /** Signed card data for the printer (L3). */
  async card(id: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    if (!app.licenceId || !([ApplicationStatus.APPROVED, ApplicationStatus.PRINTED, ApplicationStatus.COLLECTED] as ApplicationStatus[]).includes(app.status)) {
      throw new BadRequestException('The card is available after approval');
    }
    return this.licences.card(app.licenceId);
  }

  // ─────────── Read ───────────

  /** Loads an application the user may see (region; applicants only their own). */
  async load(id: string, actor: AuthUser) {
    const app = await this.prisma.licenceApplication.findFirst({ where: { OR: [{ id }, { applicationNumber: id.toUpperCase() }] } });
    if (!app) throw new NotFoundException('Application not found');
    if (!this.isStaff(actor)) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      if (!me?.driverId || me.driverId !== app.driverId) throw new NotFoundException('Application not found');
    } else {
      assertRegion(actor, app.region, 'application');
    }
    return app;
  }

  private isStaff(u: AuthUser) {
    return userHas(u, Role.LICENSING_OFFICER, Role.LICENSING_APPROVER, Role.CARD_PRINTER, Role.LEGACY_OFFICER, Role.REGIONAL_SUPERVISOR, Role.LICENSING_SUPERVISOR, Role.MOL_REVIEWER);
  }

  async where(q: ListApplicationsQuery, actor: AuthUser): Promise<Prisma.LicenceApplicationWhereInput> {
    const where: Prisma.LicenceApplicationWhereInput = { status: q.status, type: q.type, driverId: q.driverId, region: scopedRegion(actor, q.region), ...(q.category ? { categories: { has: q.category } } : {}) };
    if (!this.isStaff(actor)) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { driverId: true } });
      where.driverId = me?.driverId ?? '-';
    }
    if (q.mine === 'true') where.openedById = actor.id;
    if (q.q?.trim()) {
      const term = q.q.trim();
      const drivers = await this.prisma.driver.findMany({ where: { OR: [{ ndin: term.toUpperCase() }, { fullName: { contains: term, mode: 'insensitive' } }] }, select: { id: true }, take: 200 });
      where.OR = [{ applicationNumber: { contains: term.toUpperCase() } }, { driverId: { in: drivers.map((d) => d.id) } }];
    }
    return where;
  }

  async list(q: ListApplicationsQuery, actor: AuthUser) {
    const where = await this.where(q, actor);
    const rows = await this.prisma.licenceApplication.findMany({ where, orderBy: { createdAt: 'desc' }, skip: q.skip ?? 0, take: Math.min(q.take ?? 100, 200) });
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.driverId))] } }, select: DRIVER_SELECT });
    const byId = new Map(drivers.map((d) => [d.id, d]));
    const items = rows.map((r) => ({ ...r, driver: byId.get(r.driverId) ?? null, eligibility: this.elig(r) }));
    if (q.paged !== '1') return items;
    return { items, total: await this.prisma.licenceApplication.count({ where }) };
  }

  /** Counts per status for the queues. */
  async summary(q: ListApplicationsQuery, actor: AuthUser) {
    const where = await this.where({ ...q, status: undefined }, actor);
    const groups = await this.prisma.licenceApplication.groupBy({ by: ['status'], where, _count: { _all: true } });
    const counts = Object.fromEntries(Object.values(ApplicationStatus).map((s) => [s, 0])) as Record<ApplicationStatus, number>;
    for (const g of groups) counts[g.status] = g._count._all;
    const awaitingPayment = await this.prisma.licenceApplication.count({ where: { ...where, status: { in: OPEN }, feeAmount: { gt: 0 }, paidAt: null } });
    return { counts, awaitingPayment };
  }

  async get(id: string, actor: AuthUser) {
    const app = await this.load(id, actor);
    const [driver, licence, legacyLicence, foreignLicence] = await Promise.all([
      this.prisma.driver.findUnique({ where: { id: app.driverId }, select: DRIVER_SELECT }),
      app.licenceId ? this.prisma.licence.findUnique({ where: { id: app.licenceId }, select: { id: true, licenceNumber: true, status: true, cardVersion: true, region: true } }) : null,
      app.legacyLicenceId ? this.prisma.legacyLicence.findUnique({ where: { id: app.legacyLicenceId } }) : null,
      app.foreignLicenceId ? this.prisma.foreignLicence.findUnique({ where: { id: app.foreignLicenceId } }) : null,
    ]);
    const reprints = await this.prisma.cardReprint.findMany({ where: { applicationId: app.id }, orderBy: { createdAt: 'asc' } });
    const userIds = [app.openedById, app.approvedById, app.printedById, app.handedOverById, ...reprints.map((r) => r.authorizedById)].filter((x): x is string => !!x);
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, role: true } });
    const who = (uid?: string | null) => users.find((u) => u.id === uid) ?? null;
    const elig = this.elig(app);

    const timeline: { at: Date | string; step: string; by?: { fullName: string; role: string } | null; note?: string }[] = [
      { at: app.createdAt, step: 'APPLIED', by: who(app.openedById), note: `Opened (${TYPE_LABEL[app.type]})` },
    ];
    if (elig.checkedAt) timeline.push({ at: elig.checkedAt, step: 'ELIGIBILITY_CHECK', note: elig.eligible ? 'All eligibility requirements met' : `${elig.reasons.length} requirement(s) not met` });
    if (app.paidAt) timeline.push({ at: app.paidAt, step: 'PAID', note: `${app.feeAmount} ETB · ${app.paymentRef}` });
    if (app.approvedAt) timeline.push({ at: app.approvedAt, step: app.status === ApplicationStatus.REJECTED ? 'REJECTED' : 'APPROVED', by: who(app.approvedById), note: app.rejectedReason ?? undefined });
    if (app.status === ApplicationStatus.CANCELLED) timeline.push({ at: app.updatedAt, step: 'CANCELLED', note: app.rejectedReason ?? undefined });
    if (app.printedAt) timeline.push({ at: app.printedAt, step: 'PRINTED', by: who(app.printedById), note: `Card ${app.cardSerial}, version ${app.cardVersion}` });
    for (const r of reprints) timeline.push({ at: r.createdAt, step: 'REPRINT_AUTHORIZED', by: who(r.authorizedById), note: reprintNote(r) });
    if (app.collectedAt) timeline.push({ at: app.collectedAt, step: 'COLLECTED', by: who(app.handedOverById), note: app.handoverNote ?? undefined });
    timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    return {
      ...app,
      eligibility: elig,
      driver,
      licence,
      legacyLicence,
      foreignLicence,
      openedBy: who(app.openedById),
      approvedBy: who(app.approvedById),
      printedBy: who(app.printedById),
      handedOverBy: who(app.handedOverById),
      paymentRequired: app.feeAmount > 0 && !app.paidAt,
      reprints,
      timeline,
    };
  }
}
