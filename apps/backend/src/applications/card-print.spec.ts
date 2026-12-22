import { ApplicationStatus, GrantStatus, LicenceStatus, ReprintReason, Role } from '@prisma/client';
import { AppException } from '../common/errors';
import { CardPrintService } from './card-print.service';
import { serialNumberIn } from './card-stock';

// qrcode's PNG encoder is slow inside jest; QR rendering is covered by the real renderer.
jest.mock('qrcode', () => ({ toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,UVI=') }));

const printer = { id: 'printer-1', role: Role.CARD_PRINTER, roles: [Role.CARD_PRINTER], region: 'Addis Ababa' } as any;
const supervisor = { id: 'sup-1', role: Role.LICENSING_APPROVER, roles: [Role.LICENSING_APPROVER], region: 'Addis Ababa' } as any;
const PDF = Buffer.from('%PDF-1.7 fake');

const application = (over: Record<string, unknown> = {}): any => ({
  id: 'app-1',
  applicationNumber: 'APP-2026-000042',
  status: ApplicationStatus.APPROVED,
  approvedById: 'approver-1',
  licenceId: 'lic-1',
  region: 'Addis Ababa',
  printCount: 0,
  cardSerial: null,
  cardVersion: 3,
  printedById: null,
  ...over,
});

const licence = (over: Record<string, unknown> = {}, driver: Record<string, unknown> = {}): any => ({
  id: 'lic-1',
  licenceNumber: 'ET-AA-2026-000123',
  status: LicenceStatus.ACTIVE,
  cardVersion: 3,
  region: 'Addis Ababa',
  issuingAuthorityId: null,
  firstIssuedAt: new Date('2020-01-01T09:00:00Z'),
  categories: [{ category: 'B2', trailerEndorsement: false, codes: ['01'], status: GrantStatus.ACTIVE, issuedAt: new Date('2020-01-01T09:00:00Z'), expiresAt: new Date('2099-01-01T09:00:00Z') }],
  driver: {
    id: 'drv-1',
    ndin: 'NDIN-1234',
    fullName: 'Abebe Kebede Tesfaye',
    fullNameAm: 'አበበ ከበደ ተስፋዬ',
    dateOfBirth: new Date('1990-01-01T00:00:00Z'),
    sex: 'MALE',
    region: 'Addis Ababa',
    bloodGroup: null,
    photoRef: 'photo/x.jpg',
    signatureRef: 'signature/y.png',
    phone: '+251911000000',
    ...driver,
  },
  ...over,
});

describe('CardPrintService', () => {
  let tx: any;
  let prisma: any;
  let apps: any;
  let pdf: { render: jest.Mock };
  let stock: any;
  let notifications: any;
  let service: CardPrintService;

  beforeEach(() => {
    tx = {
      licenceApplication: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      licence: { findUniqueOrThrow: jest.fn().mockResolvedValue({ cardVersion: 3, status: LicenceStatus.ACTIVE }), update: jest.fn().mockResolvedValue({ cardVersion: 4 }) },
      licenceEvent: { create: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      cardReprint: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      licence: { findUnique: jest.fn().mockResolvedValue(licence()), findUniqueOrThrow: jest.fn().mockResolvedValue(licence()) },
      licenceApplication: { findFirst: jest.fn().mockResolvedValue(null) },
      cardReprint: { findUnique: jest.fn().mockResolvedValue(null) },
      licenceCodeDef: { findMany: jest.fn().mockResolvedValue([{ code: '01', description: 'Corrective lenses' }]) },
      organization: { findUnique: jest.fn() },
      driver: { findUnique: jest.fn() },
      $transaction: jest.fn((fn: any) => fn(tx)),
    };
    apps = { load: jest.fn().mockResolvedValue(application()) };
    const licences: any = { cardToken: jest.fn().mockReturnValue('TOKEN') };
    const signing: any = { verificationUrl: (t: string) => `https://verify/?t=${t}` };
    pdf = { render: jest.fn().mockResolvedValue(PDF) };
    const storage: any = { dataUri: jest.fn((ref: string | null) => Promise.resolve(ref ? 'data:image/png;base64,QUJD' : null)) };
    stock = { assertInStock: jest.fn().mockResolvedValue(undefined) };
    notifications = { sms: jest.fn().mockResolvedValue(undefined) };
    service = new CardPrintService(prisma, apps, licences, signing, pdf as any, storage, stock, notifications);
  });

  it('returns the PDF, takes the lock atomically, records the event and audit, then sends the SMS', async () => {
    const r = await service.print('app-1', 'cs-00012345', 'PR-1', printer);
    expect(r.pdf).toBe(PDF);
    expect(r.filename).toBe('ET-AA-2026-000123-v3.pdf');
    expect(r.serial).toBe('CS-00012345');
    expect(tx.licenceApplication.updateMany).toHaveBeenCalledWith({
      where: { id: 'app-1', status: ApplicationStatus.APPROVED },
      data: expect.objectContaining({ status: ApplicationStatus.PRINTED, printCount: { increment: 1 }, printedById: 'printer-1', cardSerial: 'CS-00012345', cardVersion: 3, printerId: 'PR-1' }),
    });
    expect(tx.licenceEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: 'CARD_PRINTED', data: expect.objectContaining({ cardSerial: 'CS-00012345', cardVersion: 3, applicationNumber: 'APP-2026-000042', printerId: 'PR-1' }) }) });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'CARD_PRINT', details: expect.objectContaining({ old: expect.anything(), new: expect.objectContaining({ printCount: 1 }) }) }) });
    expect(notifications.sms).toHaveBeenCalledTimes(1);
    const html: string = pdf.render.mock.calls[0][0];
    expect(html).toContain('ET-AA-2026-000123');
    expect(html).not.toContain('printer-1');
  });

  it('rejects a second print (409 CARD_ALREADY_PRINTED) without rendering', async () => {
    apps.load.mockResolvedValue(application({ status: ApplicationStatus.PRINTED, cardSerial: 'CS-1' }));
    await expect(service.print('app-1', 'CS-00000002', undefined, printer)).rejects.toMatchObject({ code: 'CARD_ALREADY_PRINTED', status: 409 });
    expect(pdf.render).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lets only one of two concurrent prints win the lock', async () => {
    tx.licenceApplication.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const results = await Promise.allSettled([service.print('app-1', 'CS-00000001', undefined, printer), service.print('app-1', 'CS-00000002', undefined, printer)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: 'CARD_ALREADY_PRINTED' });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(notifications.sms).toHaveBeenCalledTimes(1);
  });

  it('does not use up the print when rendering fails (503 CARD_RENDER_FAILED)', async () => {
    pdf.render.mockRejectedValue(new Error('chromium crashed'));
    await expect(service.print('app-1', 'CS-00000001', undefined, printer)).rejects.toMatchObject({ code: 'CARD_RENDER_FAILED', status: 503 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.licenceApplication.updateMany).not.toHaveBeenCalled();
    expect(notifications.sms).not.toHaveBeenCalled();
  });

  it('refuses with 422 CARD_MISSING_FIELDS and lists the missing keys', async () => {
    prisma.licence.findUnique.mockResolvedValue(licence({}, { photoRef: null, fullNameAm: '  ' }));
    const e = await service.print('app-1', 'CS-00000001', undefined, printer).catch((x) => x);
    expect(e).toBeInstanceOf(AppException);
    expect(e.getStatus()).toBe(422);
    expect(e.code).toBe('CARD_MISSING_FIELDS');
    expect(e.params.fields).toEqual(['photo', 'fullNameAm']);
    expect(pdf.render).not.toHaveBeenCalled();
  });

  it('enforces approver ≠ printer, an active licence and unused serials', async () => {
    await expect(service.print('app-1', 'CS-1111', undefined, { ...printer, id: 'approver-1' })).rejects.toMatchObject({ code: 'CARD_SEPARATION_OF_DUTIES', status: 403 });
    prisma.licence.findUnique.mockResolvedValueOnce(licence({ status: LicenceStatus.SUSPENDED }));
    await expect(service.print('app-1', 'CS-1111', undefined, printer)).rejects.toMatchObject({ code: 'CARD_LICENCE_NOT_ACTIVE', status: 409 });
    prisma.cardReprint.findUnique.mockResolvedValueOnce({ id: 'spoiled' });
    await expect(service.print('app-1', 'CS-1111', undefined, printer)).rejects.toMatchObject({ code: 'CARD_SERIAL_IN_USE' });
    apps.load.mockResolvedValueOnce(application({ status: ApplicationStatus.ELIGIBLE }));
    await expect(service.print('app-1', 'CS-1111', undefined, printer)).rejects.toMatchObject({ code: 'CARD_NOT_APPROVED', status: 400 });
    expect(pdf.render).not.toHaveBeenCalled();
  });

  it('preview renders a specimen and never takes the lock', async () => {
    const r = await service.preview('app-1', printer);
    expect(r.filename).toContain('specimen');
    expect(pdf.render.mock.calls[0][0]).toContain('SPECIMEN — NOT VALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  describe('reprint override', () => {
    beforeEach(() => apps.load.mockResolvedValue(application({ status: ApplicationStatus.PRINTED, cardSerial: 'CS-OLD', printedById: 'printer-1', printCount: 1 })));

    it('spoils the old serial, bumps the card version and re-opens one print', async () => {
      const r = await service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINTER_JAM }, supervisor);
      expect(r).toEqual({ applicationId: 'app-1', applicationNumber: 'APP-2026-000042', oldSerial: 'CS-OLD', oldCardVersion: 3, newCardVersion: 4, reasonCode: 'PRINTER_JAM' });
      expect(tx.licenceApplication.updateMany).toHaveBeenCalledWith({
        where: { id: 'app-1', status: ApplicationStatus.PRINTED, cardSerial: 'CS-OLD' },
        data: { status: ApplicationStatus.APPROVED, cardSerial: null, cardVersion: null, printedAt: null, printedById: null },
      });
      expect(tx.cardReprint.create).toHaveBeenCalledWith({ data: expect.objectContaining({ oldSerial: 'CS-OLD', oldCardVersion: 3, newCardVersion: 4 }) });
      expect(tx.licenceEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: 'CARD_REPRINT_AUTHORIZED', data: expect.objectContaining({ reasonCode: 'PRINTER_JAM', oldCardVersion: 3, newCardVersion: 4 }) }) });
    });

    it('lets only one of two racing supervisors through', async () => {
      tx.licenceApplication.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      const results = await Promise.allSettled([
        service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINT_DEFECT }, supervisor),
        service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINT_DEFECT }, supervisor),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'CARD_REPRINT_NOT_PRINTED' });
      expect(tx.cardReprint.create).toHaveBeenCalledTimes(1);
    });

    it('refuses collected cards, unprinted cards and the printer themself', async () => {
      apps.load.mockResolvedValueOnce(application({ status: ApplicationStatus.COLLECTED, cardSerial: 'CS-OLD' }));
      await expect(service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINT_DEFECT }, supervisor)).rejects.toMatchObject({ code: 'CARD_REPRINT_ALREADY_COLLECTED' });
      apps.load.mockResolvedValueOnce(application());
      await expect(service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINT_DEFECT }, supervisor)).rejects.toMatchObject({ code: 'CARD_REPRINT_NOT_PRINTED' });
      await expect(service.reprintOverride('app-1', { reasonCode: ReprintReason.PRINT_DEFECT }, { ...supervisor, id: 'printer-1' })).rejects.toMatchObject({ code: 'CARD_SEPARATION_OF_DUTIES' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('card stock serials', () => {
  const batch = { prefix: 'CS-', serialFrom: 1000, serialTo: 1999 };
  it('matches prefix + running number inside the range', () => {
    expect(serialNumberIn(batch, 'cs-00001500')).toBe(1500);
    expect(serialNumberIn(batch, 'CS-2000')).toBeNull();
    expect(serialNumberIn(batch, 'XX-1500')).toBeNull();
    expect(serialNumberIn(batch, 'CS-15A0')).toBeNull();
  });
});
