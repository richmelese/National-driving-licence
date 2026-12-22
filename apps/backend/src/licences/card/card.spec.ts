import { GrantStatus, LicenceStatus } from '@prisma/client';
import { sniffImage } from '../../common/storage.service';
import { VerificationService } from '../../verification/verification.module';
import { loadCardAssets } from './card-assets';
import { buildCardData, splitName } from './card-data.builder';
import { cardReadiness } from './card-readiness';
import { renderBack, renderCard, renderFront } from './card-template';
import { formatEthiopian, formatGregorian, toEthiopian } from './ethiopian-date.util';

const lic = (over: Record<string, unknown> = {}): any => ({
  licenceNumber: 'ET-AA-2026-000123',
  cardVersion: 2,
  region: 'Addis Ababa',
  firstIssuedAt: new Date('2019-05-14T09:00:00Z'),
  categories: [
    { category: 'B2', trailerEndorsement: false, codes: ['01'], status: GrantStatus.ACTIVE, issuedAt: new Date('2026-10-19T09:00:00Z'), expiresAt: new Date('2029-10-19T09:00:00Z') },
    { category: 'C1', trailerEndorsement: true, codes: [], status: GrantStatus.ACTIVE, issuedAt: new Date('2024-02-01T09:00:00Z'), expiresAt: new Date('2027-02-01T09:00:00Z') },
    { category: 'A1', trailerEndorsement: false, codes: [], status: GrantStatus.EXPIRED, issuedAt: new Date('2010-02-01T09:00:00Z'), expiresAt: new Date('2015-02-01T09:00:00Z') },
  ],
  driver: { ndin: 'NDIN-7K4M', fullName: 'Abebech Kebede Tesfaye', fullNameAm: 'አበበች ከበደ ተስፋዬ', dateOfBirth: new Date('1999-09-25T00:00:00Z'), sex: 'FEMALE', region: 'Addis Ababa', bloodGroup: null },
  ...over,
});

const data = (over: Record<string, unknown> = {}, specimen = false) =>
  buildCardData(lic(over), {
    qrDataUrl: 'data:image/png;base64,UVI=',
    photoDataUri: 'data:image/png;base64,UEhPVE8=',
    signatureDataUri: 'data:image/png;base64,U0lH',
    issuingAuthority: { en: 'Ministry of Logistics', am: 'የሎጂስቲክስ ሚኒስቴር' },
    codeDefs: [{ code: '01', description: 'Corrective lenses' }, { code: '78', description: 'Automatic only' }],
    serial: 'CS-00012345',
    issuedAt: new Date('2026-10-19T09:00:00Z'),
    specimen,
  });

describe('Ethiopian card dates', () => {
  it('writes 19 Oct 2026 as "9 ጥቅምት 2019 ዓ.ም" with the Gregorian date beside it', () => {
    const d = new Date('2026-10-19T09:00:00Z');
    expect(toEthiopian(d)).toEqual({ year: 2019, month: 2, day: 9 });
    expect(formatEthiopian(d)).toBe('9 ጥቅምት 2019 ዓ.ም');
    expect(formatGregorian(d)).toBe('19/10/2026 እ.ኤ.አ');
  });
  it('puts New Year on 11 Sep (12 Sep before a Gregorian leap year)', () => {
    expect(formatEthiopian(new Date('2026-09-11T09:00:00Z'))).toBe('1 መስከረም 2019 ዓ.ም');
    expect(formatEthiopian(new Date('2026-09-10T09:00:00Z'))).toBe('5 ጳጉሜን 2018 ዓ.ም');
    expect(formatEthiopian(new Date('2027-09-12T09:00:00Z'))).toBe('1 መስከረም 2020 ዓ.ም');
  });
  it('reads the date as an Addis Ababa day (UTC+3)', () => {
    expect(formatGregorian(new Date('2026-10-18T22:00:00Z'))).toBe('19/10/2026 እ.ኤ.አ');
  });
});

describe('card template', () => {
  const assets = loadCardAssets();

  it('front: civilian header, ISO 18013-1 numbered fields, ETH sign, holder data', () => {
    const html = renderFront(data(), assets);
    for (const s of ['የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ', 'Federal Democratic Republic of Ethiopia', 'የሎጂስቲክስ ሚኒስቴር', 'Ministry of Logistics', 'መንጃ ፈቃድ', 'DRIVING LICENCE', '>ETH<']) expect(html).toContain(s);
    for (const n of ['1', '2', '3', '4a', '4b', '4c', '4d', '5', '7', '9']) expect(html).toContain(`<span class="n">${n}</span>`);
    expect(html).toContain('Kebede Tesfaye'); // 1 surname
    expect(html).toContain('Abebech'); // 2 given name
    expect(html).toContain('ከበደ ተስፋዬ');
    expect(html).toContain('14 መስከረም 1992 ዓ.ም'); // DOB EC
    expect(html).toContain('25/09/1999 እ.ኤ.አ');
    expect(html).toContain('NDIN-7K4M');
    expect(html).toContain('B2</span>');
    expect(html).toContain('C1+E</span>');
    expect(html).not.toContain('>A1<'); // expired category not printed
    expect(html).toContain('FDRE·MINISTRY OF LOGISTICS·DRIVING LICENCE·');
    expect(html).not.toMatch(/military|rank|service number|ወታደራዊ|መከላከያ/i);
  });

  it('back: per-category table (9–12), code legend, QR, serial, version, return text', () => {
    const html = renderBack(data(), assets);
    for (const n of ['9', '10', '11', '12']) expect(html).toContain(`<span class="n">${n}</span>`);
    expect(html).toContain('09/02/2019'); // B2 issued (EC dd/mm/yyyy)
    expect(html).toContain('<b>01</b> Corrective lenses');
    expect(html).not.toContain('Automatic only'); // unused code not in the legend
    expect(html).toContain('data:image/png;base64,UVI=');
    expect(html).toContain('CS-00012345');
    expect(html).toContain('Card v2');
    expect(html).toContain('If found, return to the nearest driver-licensing office or traffic police station.');
    expect(html).toContain('OVD');
  });

  it('never invents a signature or seal; specimen shows overlay and a dummy QR', () => {
    const noSig = renderFront(buildCardData(lic(), { qrDataUrl: '', photoDataUri: null, signatureDataUri: null, issuingAuthority: { en: 'X', am: '' }, codeDefs: [], serial: 'S', issuedAt: new Date(), specimen: true }), assets);
    expect(noSig).toContain('<div class="sig"></div>');
    expect(noSig).toContain('class="silhouette"');
    expect(noSig).toContain('SPECIMEN — NOT VALID · ናሙና');
    expect(renderBack(data({}, true), assets)).not.toContain('data:image/png;base64,UVI=');
    expect(renderCard(data(), assets)).not.toContain('class="seal"');
  });

  it('sets the CR80 page size, embeds fonts and is static', () => {
    const html = renderCard(data(), assets);
    expect(html).toContain('size: 85.6mm 53.98mm');
    expect(html).toContain('data:font/ttf;base64');
    expect(html).not.toMatch(/<script|<button|<input|https?:\/\//i);
  });

  it('escapes holder-supplied text and rejects non-data image URIs', () => {
    const d = data({ driver: { ...lic().driver, fullName: '<img src=x onerror=alert(1)> X' } });
    d.photoDataUri = 'https://evil.example/p.png';
    const html = renderFront(d, assets);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('evil.example');
  });

  it('splits Ethiopian names: given name first, then father and grandfather', () => {
    expect(splitName('Abebe Kebede Tesfaye')).toEqual({ given: 'Abebe', surname: 'Kebede Tesfaye' });
    expect(splitName('Abebe')).toEqual({ given: 'Abebe', surname: '' });
  });
});

describe('card readiness', () => {
  const driver = { ndin: 'N', fullNameAm: 'ስም', dateOfBirth: new Date(), sex: 'MALE', photoRef: 'p', signatureRef: 's' };
  const l = { status: LicenceStatus.ACTIVE, categories: [{ status: GrantStatus.ACTIVE, expiresAt: new Date(Date.now() + 864e5) }] };
  it('is ready with every field', () => expect(cardReadiness(driver, l)).toEqual({ ready: true, missing: [] }));
  it('lists every missing key', () => {
    expect(cardReadiness({ ...driver, photoRef: null, signatureRef: '', fullNameAm: null }, { status: LicenceStatus.SUSPENDED, categories: [] }).missing).toEqual([
      'photo',
      'signature',
      'fullNameAm',
      'activeCategory',
      'licenceActive',
    ]);
  });
});

describe('image sniffing', () => {
  it('recognises PNG and JPEG by magic bytes only', () => {
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(sniffImage(Buffer.from('GIF89a....'))).toBeNull();
  });
});

describe('verification of an old card version', () => {
  const make = (reprint: unknown) => {
    const prisma: any = {
      licence: { findUnique: jest.fn().mockResolvedValue({ id: 'lic-1', licenceNumber: 'ET-1', status: LicenceStatus.ACTIVE, cardVersion: 4, categories: [], driver: {} }) },
      cardReprint: { findFirst: jest.fn().mockResolvedValue(reprint) },
      licenceEvent: { findMany: jest.fn().mockResolvedValue([{ at: new Date('2026-12-01'), type: 'REPLACED', data: { cancelledVersion: 3 } }]) },
      licenceApplication: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    return new VerificationService(prisma, {} as any, { log: jest.fn() } as any);
  };
  it('answers CARD_REPLACED / reprinted when a supervisor authorised a reprint', async () => {
    const at = new Date('2026-12-20T10:00:00Z');
    const r: any = await make({ createdAt: at }).licenceView('ET-1', undefined, 3);
    expect(r).toMatchObject({ valid: false, status: 'CARD_REPLACED', reason: 'reprinted', replacedAt: at });
  });
  it('answers CARD_REPLACED / replacement after a lost-card replacement', async () => {
    const r: any = await make(null).licenceView('ET-1', undefined, 3);
    expect(r).toMatchObject({ valid: false, status: 'CARD_REPLACED', reason: 'replacement' });
  });
  it('answers VALID for the current version', async () => {
    const svc = make(null);
    (svc as any).prisma.licence.findUnique.mockResolvedValue({ id: 'lic-1', licenceNumber: 'ET-1', status: LicenceStatus.ACTIVE, cardVersion: 4, categories: [{ category: 'B2', status: GrantStatus.ACTIVE, expiresAt: new Date(Date.now() + 864e5), codes: [] }], driver: {} });
    expect(await svc.licenceView('ET-1', undefined, 4)).toMatchObject({ valid: true, status: 'VALID', licenceStatus: 'ACTIVE' });
  });
});
