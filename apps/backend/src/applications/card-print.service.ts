import { Injectable, Logger } from '@nestjs/common';
import { ApplicationStatus, LicenceApplication, LicenceEventType, LicenceStatus, Prisma } from '@prisma/client';
import * as QRCode from 'qrcode';
import { AuthUser } from '../common/auth';
import { AppException } from '../common/errors';
import { NotificationsService } from '../common/notifications.service';
import { StorageService } from '../common/storage.service';
import { SigningService } from '../credentials/signing.service';
import { loadCardAssets } from '../licences/card/card-assets';
import { buildCardData, CARD_LICENCE_INCLUDE, CardLicence, DEFAULT_AUTHORITY } from '../licences/card/card-data.builder';
import { CardPdfService } from '../licences/card/card-pdf.service';
import { cardReadiness, readinessLabel } from '../licences/card/card-readiness';
import { renderCard } from '../licences/card/card-template';
import { reprintNote } from '../licences/card/reprint-note';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';
import { PrintQueueQuery, ReprintOverrideDto } from './applications.dto';
import { ApplicationsService } from './applications.service';
import { CardStockService } from './card-stock';

export interface RenderedCard {
  pdf: Buffer;
  filename: string;
  serial: string;
  cardVersion: number;
}

const PREVIEW_STATUSES: ApplicationStatus[] = [ApplicationStatus.APPROVED, ApplicationStatus.PRINTED, ApplicationStatus.COLLECTED];

/**
 * Physical licence card (L3, DL5): readiness, specimen preview, the one-time print with the
 * pre-numbered card stock serial, the supervisor reprint override and the print queue.
 *
 * Print order matters:
 *   1. checks (no side effects)  2. render the PDF (no side effects)
 *   3. take the lock + licence event + audit in one transaction  4. SMS
 * so a rendering failure never uses up the print, and two concurrent requests can never both succeed.
 */
@Injectable()
export class CardPrintService {
  private readonly logger = new Logger(CardPrintService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly apps: ApplicationsService,
    private readonly licences: LicencesService,
    private readonly signing: SigningService,
    private readonly pdf: CardPdfService,
    private readonly storage: StorageService,
    private readonly stock: CardStockService,
    private readonly notifications: NotificationsService,
  ) {}

  private licence(id: string) {
    return this.prisma.licence.findUnique({ where: { id }, include: CARD_LICENCE_INCLUDE });
  }

  // ─────────── Readiness ───────────

  async readiness(id: string, actor: AuthUser) {
    const app = await this.apps.load(id, actor);
    const licence = app.licenceId ? await this.licence(app.licenceId) : null;
    const driver = licence?.driver ?? (await this.prisma.driver.findUnique({ where: { id: app.driverId } }));
    return cardReadiness(driver, licence);
  }

  // ─────────── Render ───────────

  private async issuingAuthority(l: CardLicence) {
    const org = l.issuingAuthorityId ? await this.prisma.organization.findUnique({ where: { id: l.issuingAuthorityId }, select: { name: true } }) : null;
    return org?.name ? { en: org.name, am: '' } : DEFAULT_AUTHORITY;
  }

  /** HTML of the card. Real prints need the photo and signature files; specimens fall back to a silhouette. */
  async html(l: CardLicence, opts: { serial: string; specimen: boolean; issuedAt?: Date }) {
    const [photo, signature, codeDefs, authority] = await Promise.all([
      this.storage.dataUri(l.driver.photoRef),
      this.storage.dataUri(l.driver.signatureRef),
      this.prisma.licenceCodeDef.findMany({ select: { code: true, description: true } }),
      this.issuingAuthority(l),
    ]);
    if (!opts.specimen && (!photo || !signature)) {
      const missing = [...(photo ? [] : ['photo']), ...(signature ? [] : ['signature'])];
      throw AppException.unprocessable('CARD_MISSING_FIELDS', `Cannot print the card: the stored ${missing.join(' and ')} could not be read — capture again`, { fields: missing });
    }
    const qrDataUrl = opts.specimen ? '' : await QRCode.toDataURL(this.signing.verificationUrl(this.licences.cardToken(l)), { errorCorrectionLevel: 'M', margin: 1, width: 600 });
    const data = buildCardData(l, { qrDataUrl, photoDataUri: photo, signatureDataUri: signature, issuingAuthority: authority, codeDefs, serial: opts.serial, issuedAt: opts.issuedAt ?? new Date(), specimen: opts.specimen });
    return renderCard(data, loadCardAssets());
  }

  private async renderPdf(html: string, app: LicenceApplication) {
    try {
      return await this.pdf.render(html);
    } catch (e) {
      this.logger.error(`Card render failed for ${app.applicationNumber}: ${(e as Error).message}`);
      throw AppException.unavailable('CARD_RENDER_FAILED', 'The card could not be rendered. Nothing was recorded — try again.', { applicationNumber: app.applicationNumber });
    }
  }

  /** Specimen PDF (diagonal SPECIMEN overlay, dummy QR). Never takes the print lock. */
  async preview(id: string, actor: AuthUser): Promise<RenderedCard> {
    const app = await this.apps.load(id, actor);
    if (!app.licenceId || !PREVIEW_STATUSES.includes(app.status)) {
      throw AppException.badRequest('CARD_NOT_APPROVED', `The card preview is available after approval (status ${app.status})`, { status: app.status });
    }
    const l = await this.licence(app.licenceId);
    if (!l) throw AppException.badRequest('CARD_NOT_APPROVED', 'The application has no licence yet');
    const serial = app.cardSerial ?? 'SPECIMEN';
    const pdf = await this.renderPdf(await this.html(l, { serial, specimen: true }), app);
    return { pdf, filename: `${l.licenceNumber}-v${l.cardVersion}-specimen.pdf`, serial, cardVersion: l.cardVersion };
  }

  // ─────────── Print (L3) ───────────

  private alreadyPrinted(app: Pick<LicenceApplication, 'applicationNumber' | 'cardSerial'>) {
    return AppException.conflict(
      'CARD_ALREADY_PRINTED',
      `The card for ${app.applicationNumber} has already been printed${app.cardSerial ? ` (card ${app.cardSerial})` : ''}. A supervisor must authorise a reprint.`,
      { applicationNumber: app.applicationNumber, cardSerial: app.cardSerial },
    );
  }

  async print(id: string, cardSerial: string, printerId: string | undefined, actor: AuthUser): Promise<RenderedCard> {
    const app = await this.apps.load(id, actor);
    if (app.status === ApplicationStatus.PRINTED || app.status === ApplicationStatus.COLLECTED) throw this.alreadyPrinted(app);
    if (app.status !== ApplicationStatus.APPROVED) {
      throw AppException.badRequest('CARD_NOT_APPROVED', `Only approved applications are printed (status ${app.status})`, { status: app.status });
    }
    if (app.approvedById === actor.id) throw AppException.forbidden('CARD_SEPARATION_OF_DUTIES', 'Separation of duties: the approver does not print the card');
    const l = app.licenceId ? await this.licence(app.licenceId) : null;
    if (!l) throw AppException.badRequest('CARD_NOT_APPROVED', 'The application has no licence yet');
    if (l.status !== LicenceStatus.ACTIVE) {
      throw AppException.conflict('CARD_LICENCE_NOT_ACTIVE', `The licence is ${l.status}; the card cannot be printed`, { licenceStatus: l.status });
    }
    const ready = cardReadiness(l.driver, l);
    if (!ready.ready) {
      throw AppException.unprocessable('CARD_MISSING_FIELDS', `Cannot print the card: required details are missing (${readinessLabel(ready.missing)})`, { fields: ready.missing });
    }
    const serial = cardSerial.toUpperCase();
    const [used, spoiled] = await Promise.all([
      this.prisma.licenceApplication.findFirst({ where: { cardSerial: serial }, select: { applicationNumber: true } }),
      this.prisma.cardReprint.findUnique({ where: { oldSerial: serial }, select: { id: true } }),
    ]);
    if (used) throw AppException.conflict('CARD_SERIAL_IN_USE', `Card serial ${serial} was already used for ${used.applicationNumber}`, { serial, applicationNumber: used.applicationNumber });
    if (spoiled) throw AppException.conflict('CARD_SERIAL_IN_USE', `Card serial ${serial} was spoiled and cannot be used again`, { serial });
    await this.stock.assertInStock(serial, app.region ?? l.region);

    const now = new Date();
    const pdf = await this.renderPdf(await this.html(l, { serial, specimen: false, issuedAt: now }), app);

    try {
      await this.prisma.$transaction(async (tx) => {
        const locked = await tx.licenceApplication.updateMany({
          where: { id: app.id, status: ApplicationStatus.APPROVED },
          data: { status: ApplicationStatus.PRINTED, printCount: { increment: 1 }, printedAt: now, printedById: actor.id, cardSerial: serial, cardVersion: l.cardVersion, printerId: printerId ?? null },
        });
        // Another request won the race: this PDF is discarded.
        if (locked.count !== 1) throw this.alreadyPrinted({ applicationNumber: app.applicationNumber, cardSerial: null });
        const current = await tx.licence.findUniqueOrThrow({ where: { id: l.id }, select: { cardVersion: true, status: true } });
        if (current.cardVersion !== l.cardVersion || current.status !== LicenceStatus.ACTIVE) {
          throw AppException.conflict('CARD_VERSION_STALE', 'The licence changed while the card was being rendered — print again', { cardVersion: current.cardVersion });
        }
        await tx.licenceEvent.create({
          data: { licenceId: l.id, type: LicenceEventType.CARD_PRINTED, actorId: actor.id, reason: `Card ${serial} printed (${app.applicationNumber})`, data: { applicationId: app.id, applicationNumber: app.applicationNumber, cardSerial: serial, cardVersion: l.cardVersion, printerId: printerId ?? null } },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            role: actor.role,
            action: 'CARD_PRINT',
            entity: 'LicenceApplication',
            entityId: app.id,
            details: {
              old: { status: app.status, printCount: app.printCount, cardSerial: null },
              new: { status: ApplicationStatus.PRINTED, printCount: app.printCount + 1, cardSerial: serial, cardVersion: l.cardVersion, printerId: printerId ?? null, printedAt: now.toISOString() },
              licenceNumber: l.licenceNumber,
            },
          },
        });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw AppException.conflict('CARD_SERIAL_IN_USE', `Card serial ${serial} was already used`, { serial });
      }
      throw e;
    }

    await this.notifications.notify(
      'application.card_ready',
      { name: l.driver.fullName, phone: l.driver.phone, email: l.driver.email },
      { licenceNumber: l.licenceNumber, applicationNumber: app.applicationNumber },
      { entity: 'LicenceApplication', entityId: app.id },
    );
    return { pdf, filename: `${l.licenceNumber}-v${l.cardVersion}.pdf`, serial, cardVersion: l.cardVersion };
  }

  // ─────────── Reprint override (L2 / L10) ───────────

  async reprintOverride(id: string, dto: ReprintOverrideDto, actor: AuthUser) {
    const app = await this.apps.load(id, actor);
    if (app.status === ApplicationStatus.COLLECTED) {
      throw AppException.conflict('CARD_REPRINT_ALREADY_COLLECTED', 'The card was already collected by the holder — open a REPLACEMENT application instead', { applicationNumber: app.applicationNumber });
    }
    if (app.status !== ApplicationStatus.PRINTED || !app.cardSerial) {
      throw AppException.conflict('CARD_REPRINT_NOT_PRINTED', 'This card has not been printed yet, so a reprint override is not needed', { status: app.status });
    }
    if (app.printedById === actor.id) throw AppException.forbidden('CARD_SEPARATION_OF_DUTIES', 'Separation of duties: the person who printed the card cannot authorise its reprint');
    const l = await this.prisma.licence.findUniqueOrThrow({ where: { id: app.licenceId! } });
    if (l.status !== LicenceStatus.ACTIVE) throw AppException.conflict('CARD_LICENCE_NOT_ACTIVE', `The licence is ${l.status}; the card cannot be reprinted`, { licenceStatus: l.status });

    const oldSerial = app.cardSerial;
    const oldCardVersion = app.cardVersion ?? l.cardVersion;
    const note = dto.note?.trim() || null;
    const result = await this.prisma.$transaction(async (tx) => {
      // Guarded on the serial we read: two supervisors cannot both override the same card.
      const swapped = await tx.licenceApplication.updateMany({
        where: { id: app.id, status: ApplicationStatus.PRINTED, cardSerial: oldSerial },
        data: { status: ApplicationStatus.APPROVED, cardSerial: null, cardVersion: null, printedAt: null, printedById: null },
      });
      if (swapped.count !== 1) throw AppException.conflict('CARD_REPRINT_NOT_PRINTED', 'The card changed in the meantime (another reprint was authorised)', { applicationNumber: app.applicationNumber });
      // A new card version: the spoiled card's QR answers CARD_REPLACED from now on.
      const updated = await tx.licence.update({ where: { id: l.id }, data: { cardVersion: { increment: 1 } } });
      await tx.cardReprint.create({ data: { applicationId: app.id, licenceId: l.id, oldSerial, oldCardVersion, newCardVersion: updated.cardVersion, reasonCode: dto.reasonCode, note, authorizedById: actor.id } });
      await tx.licenceEvent.create({
        data: { licenceId: l.id, type: LicenceEventType.CARD_REPRINT_AUTHORIZED, actorId: actor.id, reason: reprintNote({ oldSerial, oldCardVersion, reasonCode: dto.reasonCode, note }), data: { applicationId: app.id, applicationNumber: app.applicationNumber, cardSerial: oldSerial, oldSerial, oldCardVersion, newCardVersion: updated.cardVersion, reasonCode: dto.reasonCode } },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          role: actor.role,
          action: 'CARD_REPRINT_OVERRIDE',
          entity: 'LicenceApplication',
          entityId: app.id,
          details: {
            old: { status: ApplicationStatus.PRINTED, cardSerial: oldSerial, cardVersion: oldCardVersion, printCount: app.printCount },
            new: { status: ApplicationStatus.APPROVED, cardSerial: null, cardVersion: updated.cardVersion, printCount: app.printCount },
            reasonCode: dto.reasonCode,
            note,
          },
        },
      });
      return updated.cardVersion;
    });
    return { applicationId: app.id, applicationNumber: app.applicationNumber, oldSerial, oldCardVersion, newCardVersion: result, reasonCode: dto.reasonCode };
  }

  // ─────────── Print queue ───────────

  async queue(q: PrintQueueQuery, actor: AuthUser) {
    const status = q.status ?? ApplicationStatus.APPROVED;
    const where = await this.apps.where({ status, region: q.region, type: q.type, category: q.category, q: q.q }, actor);
    const [rows, total] = await Promise.all([
      this.prisma.licenceApplication.findMany({
        where,
        orderBy: status === ApplicationStatus.PRINTED ? [{ printedAt: 'asc' }, { createdAt: 'asc' }] : [{ approvedAt: 'asc' }, { createdAt: 'asc' }],
        skip: q.skip ?? 0,
        take: Math.min(q.take ?? 50, 200),
      }),
      this.prisma.licenceApplication.count({ where }),
    ]);
    const [drivers, licences, users] = await Promise.all([
      this.prisma.driver.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.driverId))] } }, select: { id: true, ndin: true, fullName: true, fullNameAm: true, dateOfBirth: true, sex: true, photoRef: true, signatureRef: true } }),
      this.prisma.licence.findMany({ where: { id: { in: rows.map((r) => r.licenceId).filter((x): x is string => !!x) } }, select: { id: true, licenceNumber: true, cardVersion: true, status: true, categories: { select: { status: true, expiresAt: true } } } }),
      this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.approvedById).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } }),
    ]);
    const items = rows.map((r) => {
      const d = drivers.find((x) => x.id === r.driverId) ?? null;
      const l = licences.find((x) => x.id === r.licenceId) ?? null;
      const by = users.find((u) => u.id === r.approvedById);
      return {
        id: r.id,
        applicationNumber: r.applicationNumber,
        type: r.type,
        categories: r.categories,
        region: r.region,
        approvedAt: r.approvedAt,
        approvedBy: by ? { fullName: by.fullName } : null,
        printCount: r.printCount,
        cardSerial: r.cardSerial,
        printedAt: r.printedAt,
        driver: d ? { id: d.id, ndin: d.ndin, fullName: d.fullName, fullNameAm: d.fullNameAm, hasPhoto: !!d.photoRef, hasSignature: !!d.signatureRef } : null,
        licence: l ? { id: l.id, licenceNumber: l.licenceNumber, cardVersion: l.cardVersion, status: l.status } : null,
        readiness: cardReadiness(d, l),
      };
    });
    return { items, total };
  }
}
