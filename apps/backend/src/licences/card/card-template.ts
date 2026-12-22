import type { CardAssets } from './card-assets';
import type { CardData } from './card-data.builder';

/**
 * Printable CR80 licence card (85.6 mm × 53.98 mm), front + back, as one HTML document.
 * Layout follows the ISO/IEC 18013-1 numbered-field convention (1 surname, 2 given names,
 * 3 date of birth, 4a–4d issue/expiry/authority/personal number, 5 licence number,
 * 7 signature, 9 categories; back 9–12 per-category table).
 *
 * Pure string templates: no database, no Nest, no scripts, no external URLs (data: only).
 * Every value is escaped. No clerk names, print timestamps or invented signatures.
 */

export const TEAL = '#0f3b37';
export const GOLD = '#e2b863';

export const esc = (v: string | number | null | undefined): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Only data: image URIs reach the page (the renderer also blocks everything else). */
const img = (uri: string | null | undefined) => (uri && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(uri) ? uri : '');

const MICROTEXT = 'FDRE·MINISTRY OF LOGISTICS·DRIVING LICENCE·';
export const RETURN_EN = 'If found, return to the nearest driver-licensing office or traffic police station.';
export const RETURN_AM = 'ከተገኘ በአቅራቢያ ለሚገኝ የመንጃ ፈቃድ ጽ/ቤት ወይም የትራፊክ ፖሊስ ያስረክቡ።';
export const SPECIMEN_TEXT = 'SPECIMEN — NOT VALID · ናሙና';

// ─────────── Security background: guilloche rosettes + wave lines (static SVG) ───────────

function hypotrochoid(cx: number, cy: number, R: number, r: number, d: number, turns: number, steps: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2 * turns;
    const x = cx + (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
    const y = cy + (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
    pts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return `M${pts.join('L')}`;
}

function waves(width: number, height: number, lines: number, amp: number, period: number, phase: number): string {
  let out = '';
  for (let k = 0; k < lines; k++) {
    const y0 = (height / lines) * k + height / lines / 2;
    const pts: string[] = [];
    for (let x = 0; x <= width; x += 2) pts.push(`${x},${(y0 + amp * Math.sin((x / period) * Math.PI * 2 + phase + k * 0.35)).toFixed(2)}`);
    out += `M${pts.join('L')}`;
  }
  return out;
}

const GUILLOCHE_SVG = (() => {
  const W = 856;
  const H = 540;
  const rosette = [hypotrochoid(560, 300, 150, 41, 95, 41, 2400), hypotrochoid(560, 300, 120, 27, 70, 27, 1800), hypotrochoid(140, 470, 90, 23, 60, 23, 1200)];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">` +
    `<path d="${waves(W, H, 34, 5, 120, 0)}" fill="none" stroke="${TEAL}" stroke-opacity="0.07" stroke-width="0.8"/>` +
    `<path d="${waves(W, H, 34, 5, 120, Math.PI)}" fill="none" stroke="${GOLD}" stroke-opacity="0.16" stroke-width="0.8"/>` +
    rosette.map((d, i) => `<path d="${d}" fill="none" stroke="${i === 1 ? GOLD : TEAL}" stroke-opacity="${i === 1 ? 0.22 : 0.1}" stroke-width="0.7"/>`).join('') +
    `</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
})();

const SILHOUETTE = `<svg viewBox="0 0 40 52" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" class="silhouette">
  <rect width="40" height="52" fill="#dfe7e4"/>
  <circle cx="20" cy="19" r="8" fill="#9db1ab"/>
  <path d="M4 52c0-12 7-19 16-19s16 7 16 19z" fill="#9db1ab"/></svg>`;

/** Dummy QR for specimens: a recognisable but non-scannable pattern. */
const DUMMY_QR = (() => {
  let cells = '';
  let seed = 7;
  for (let y = 0; y < 25; y++)
    for (let x = 0; x < 25; x++) {
      const finder = (x < 7 && y < 7) || (x > 17 && y < 7) || (x < 7 && y > 17);
      seed = (seed * 9301 + 49297) % 233280;
      if (!finder && seed / 233280 > 0.55) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
  const finder = (x: number, y: number) => `<rect x="${x}" y="${y}" width="7" height="7"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25" shape-rendering="crispEdges"><rect width="25" height="25" fill="#fff"/><g fill="#8a8a8a">${cells}${finder(0, 0)}${finder(18, 0)}${finder(0, 18)}</g></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
})();

const STYLES = (a: CardAssets): string => `
@font-face { font-family: 'Noto Sans Ethiopic'; font-weight: 400;
  src: url(data:font/ttf;base64,${a.fontRegularB64}) format('truetype'); }
@font-face { font-family: 'Noto Sans Ethiopic'; font-weight: 700;
  src: url(data:font/ttf;base64,${a.fontBoldB64}) format('truetype'); }

@page { size: 85.6mm 53.98mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 85.6mm; background: #fff; }
body { font-family: Arial, 'Liberation Sans', 'Noto Sans Ethiopic', sans-serif; color: #10201e;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.am, .am * { font-family: 'Noto Sans Ethiopic', Arial, sans-serif; }

.page { position: relative; width: 85.6mm; height: 53.98mm; overflow: hidden;
  background: #f7f4ea url(${GUILLOCHE_SVG}) center / 100% 100% no-repeat; }
.page + .page { break-before: page; }

/* header */
.hdr { position: relative; display: flex; align-items: center; gap: 1.4mm; height: 9.2mm; padding: 0 2.2mm;
  background: linear-gradient(100deg, ${TEAL} 0%, #15524c 70%, ${TEAL} 100%); color: #fff; }
.hdr .emb { width: 7.6mm; height: 7.6mm; flex: none; border-radius: 50%; background: #fff; padding: 0.3mm;
  border: 0.25mm solid ${GOLD}; object-fit: contain; }
.hdr .t { flex: 1; min-width: 0; line-height: 1.12; }
.hdr .t .a1 { font-size: 5pt; font-weight: 700; white-space: nowrap; }
.hdr .t .e1 { font-size: 3.9pt; letter-spacing: 0.05mm; white-space: nowrap; opacity: 0.95; }
.hdr .t .m { font-size: 3.9pt; color: ${GOLD}; font-weight: 700; white-space: nowrap; }
.hdr .k { text-align: right; line-height: 1.05; flex: none; }
.hdr .k .a2 { font-size: 6.4pt; font-weight: 700; color: ${GOLD}; }
.hdr .k .e2 { font-size: 4.6pt; font-weight: 700; letter-spacing: 0.12mm; }
.eth { flex: none; display: flex; align-items: center; justify-content: center; width: 7.2mm; height: 4.6mm;
  border-radius: 50%; border: 0.3mm solid ${GOLD}; color: #fff; font-size: 4.6pt; font-weight: 700; letter-spacing: 0.1mm; }
.flag { display: flex; height: 1.2mm; }
.flag i { flex: 1; }
.flag .g { background: #078930; } .flag .y { background: #fcdd09; } .flag .r { background: #da121a; }

/* field labels: ISO number + bilingual label */
.f { min-width: 0; }
.n { display: inline-block; min-width: 2.2mm; margin-right: 0.4mm; padding: 0 0.3mm; border-radius: 0.4mm;
  background: ${TEAL}; color: #fff; font-size: 3pt; font-weight: 700; text-align: center; line-height: 1.35; vertical-align: 0.15mm; }
.l { font-size: 3.3pt; color: #4b5d59; font-weight: 700; line-height: 1.3; white-space: nowrap; overflow: hidden; }
.v { font-size: 5.3pt; font-weight: 700; line-height: 1.18; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #0b1d1b; }
.v.am { font-size: 5.6pt; }
.v small { display: block; font-size: 3.7pt; font-weight: 400; color: #33403e; }
.v.big { font-size: 5.6pt; color: ${TEAL}; letter-spacing: 0; text-overflow: clip; }
.v.wrap { white-space: normal; font-size: 4.5pt; line-height: 1.2; max-height: 3.8mm; overflow: hidden; }

/* front body */
.fb { position: absolute; top: 10.8mm; left: 2.2mm; right: 2.2mm; bottom: 2.4mm; display: flex; gap: 2.2mm; }
.ph { width: 18.5mm; flex: none; }
.ph .frame { position: relative; width: 18.5mm; height: 24.6mm; border: 0.3mm solid ${TEAL}; background: #dfe7e4; overflow: hidden;
  box-shadow: 0 0 0 0.35mm rgba(226,184,99,0.75); }
.ph .frame img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ph .ndin { margin-top: 1.2mm; text-align: center; }
.ph .ndin .v { font-family: 'Courier New', monospace; font-size: 5.4pt; letter-spacing: 0.15mm; text-align: center; }
.ph .ndin .l { text-align: center; }
.grid { flex: 1; min-width: 0; display: grid; grid-template-columns: 1fr 1fr 1.12fr; grid-auto-rows: auto; gap: 0.7mm 1.6mm; align-content: start; }
.s2 { grid-column: span 2; }
.chips { display: flex; flex-wrap: wrap; gap: 0.5mm; margin-top: 0.2mm; }
.chip { padding: 0 0.9mm; border-radius: 0.6mm; background: ${TEAL}; color: #fff; font-size: 4.9pt; font-weight: 700; line-height: 1.45;
  border-bottom: 0.25mm solid ${GOLD}; }
.sig { height: 5.4mm; display: flex; align-items: flex-end; border-bottom: 0.2mm solid #33403e; }
.sig img { max-height: 5.2mm; max-width: 30mm; object-fit: contain; }
.ghost { position: absolute; right: 2.6mm; bottom: 3.4mm; width: 8.6mm; height: 11.4mm; overflow: hidden; border-radius: 0.6mm;
  opacity: 0.28; filter: grayscale(1) contrast(1.2); mix-blend-mode: multiply; }
.ghost img, .ghost svg { width: 100%; height: 100%; object-fit: cover; display: block; }
.micro { position: absolute; left: 0; right: 0; bottom: 0; height: 1.6mm; overflow: hidden; white-space: nowrap;
  background: ${TEAL}; color: ${GOLD}; font-size: 2.2pt; line-height: 1.6mm; letter-spacing: 0.04mm; padding-left: 0.6mm; }
.micro.line { position: static; background: transparent; color: ${TEAL}; height: 1.1mm; line-height: 1.1mm; opacity: 0.75; }

/* back */
.bh { height: 6.4mm; }
.bh .emb { width: 5.2mm; height: 5.2mm; }
.bb { position: absolute; top: 8mm; left: 2.2mm; right: 2.2mm; bottom: 7.4mm; display: flex; gap: 2mm; }
.bl { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.8mm; }
table.cats { width: 100%; border-collapse: collapse; background: rgba(255,255,255,0.72); }
table.cats th { background: ${TEAL}; color: #fff; font-size: 3.2pt; font-weight: 700; padding: 0.35mm 0.5mm; text-align: left; line-height: 1.2; }
table.cats th .n { background: ${GOLD}; color: ${TEAL}; }
table.cats td { font-size: 4.7pt; font-weight: 700; padding: 0.25mm 0.5mm; border-bottom: 0.15mm solid #b9c6c2; line-height: 1.25; }
table.cats td.c { color: ${TEAL}; font-size: 5.2pt; }
table.cats.dense td { font-size: 3.8pt; padding: 0.1mm 0.5mm; }
.legend { font-size: 3.3pt; line-height: 1.3; color: #22302e; }
.legend b { color: ${TEAL}; }
.auth { display: flex; align-items: flex-end; gap: 1.6mm; margin-top: auto; }
.auth .f { flex: 1; }
.ovd { flex: none; width: 10mm; height: 10mm; border: 0.3mm dashed #7d8e8a; border-radius: 1mm; display: flex; align-items: center;
  justify-content: center; text-align: center; font-size: 2.6pt; color: #7d8e8a; line-height: 1.2;
  background: repeating-linear-gradient(45deg, rgba(226,184,99,0.10) 0 0.6mm, rgba(15,59,55,0.05) 0.6mm 1.2mm); }
.seal { flex: none; width: 10mm; height: 10mm; object-fit: contain; opacity: 0.9; }
.br { width: 25mm; flex: none; display: flex; flex-direction: column; align-items: center; }
.qr { width: 25mm; height: 25mm; padding: 0.8mm; background: #fff; border: 0.3mm solid ${TEAL}; border-radius: 0.8mm; }
.qr img { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
.qcap { margin-top: 0.4mm; font-size: 3pt; font-weight: 700; color: ${TEAL}; text-align: center; }
.serial { margin-top: 0.6mm; font-family: 'Courier New', monospace; font-size: 5.4pt; font-weight: 700; letter-spacing: 0.1mm; text-align: center; }
.ver { font-size: 3.6pt; font-weight: 700; color: #4b5d59; text-align: center; }
.foot { position: absolute; left: 0; right: 0; bottom: 0; height: 6.6mm; padding: 0.7mm 2.2mm 0; background: ${TEAL}; color: #fff;
  border-top: 0.4mm solid ${GOLD}; font-size: 3.3pt; line-height: 1.3; }
.foot .am { color: ${GOLD}; font-size: 3.5pt; }

/* specimen overlay */
.spec { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 10; }
.spec span { transform: rotate(-22deg); font-size: 7.6pt; font-weight: 700; color: rgba(200,16,46,0.55); white-space: nowrap; letter-spacing: 0.3mm;
  border: 0.5mm solid rgba(200,16,46,0.55); padding: 0.6mm 2mm; border-radius: 1mm; background: rgba(255,255,255,0.35); }
`;

const micro = (cls = '') => `<div class="micro${cls}">${esc(MICROTEXT.repeat(40))}</div>`;
const n = (num: string) => `<span class="n">${esc(num)}</span>`;
const date = (d: { ec: string; gc: string } | null) => (d ? `<div class="v am">${esc(d.ec)}<small>${esc(d.gc)}</small></div>` : '<div class="v">—</div>');
const specimen = (d: CardData) => (d.specimen ? `<div class="spec"><span class="am">${esc(SPECIMEN_TEXT)}</span></div>` : '');

function header(a: CardAssets, back = false): string {
  return `
  <div class="hdr${back ? ' bh' : ''}">
    <img class="emb" src="${img(a.emblemDataUri)}" alt="" />
    <div class="t">
      ${back ? '' : '<div class="a1 am">የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ</div><div class="e1">Federal Democratic Republic of Ethiopia</div>'}
      <div class="m"><span class="am">የሎጂስቲክስ ሚኒስቴር</span> · Ministry of Logistics</div>
    </div>
    <div class="k"><div class="a2 am">መንጃ ፈቃድ</div><div class="e2">DRIVING LICENCE</div></div>
    <div class="eth">ETH</div>
  </div>
  <div class="flag"><i class="g"></i><i class="y"></i><i class="r"></i></div>`;
}

export function renderFront(d: CardData, a: CardAssets): string {
  const photo = img(d.photoDataUri) ? `<img src="${img(d.photoDataUri)}" alt="" />` : SILHOUETTE;
  const chips = d.categories.map((c) => `<span class="chip">${esc(c.code)}</span>`).join('');
  const signature = img(d.signatureDataUri) ? `<img src="${img(d.signatureDataUri)}" alt="" />` : '';
  const name = (num: string, am: string, en: string, labelAm: string, labelEn: string) => `
      <div class="f s2">
        <div class="l">${n(num)}<span class="am">${labelAm}</span> / ${labelEn}</div>
        ${am ? `<div class="v am">${esc(am)}</div>` : ''}
        <div class="v">${esc(en || '—')}</div>
      </div>`;
  return `
<section class="page front">
  ${header(a)}
  <div class="fb">
    <div class="ph">
      <div class="frame">${photo}</div>
      <div class="ndin"><div class="l">${n('4d')}NDIN</div><div class="v">${esc(d.ndin)}</div></div>
    </div>
    <div class="grid">
      ${name('1', d.surnameAm, d.surnameEn, 'የአባት/የአያት ስም', 'Surname')}
      <div class="f"><div class="l">${n('3')}<span class="am">የትውልድ ቀን</span> / DOB</div>${date(d.dateOfBirth)}</div>
      ${name('2', d.givenNamesAm, d.givenNamesEn, 'ስም', 'Given names')}
      <div class="f"><div class="l"><span class="am">ጾታ</span> / Sex${d.bloodGroup ? ' · <span class="am">ደም</span>' : ''}</div>
        <div class="v"><span class="am">${esc(d.sex.am)}</span> / ${esc(d.sex.en)}${d.bloodGroup ? ` · ${esc(d.bloodGroup)}` : ''}</div></div>
      <div class="f"><div class="l">${n('4a')}<span class="am">የተሰጠበት</span> / Issued</div>${date(d.issueDate)}</div>
      <div class="f"><div class="l">${n('4b')}<span class="am">የሚያበቃበት</span> / Expires</div>${date(d.expiryDate)}</div>
      <div class="f"><div class="l">${n('5')}<span class="am">የፈቃድ ቁ.</span> / Licence No.</div><div class="v big">${esc(d.licenceNumber)}</div></div>
      <div class="f s2"><div class="l">${n('4c')}<span class="am">ሰጪ አካል</span> / Issuing authority</div>
        <div class="v wrap">${esc(d.issuingAuthority.en)}${d.region ? ` · ${esc(d.region)}` : ''}</div></div>
      <div class="f"><div class="l"><span class="am">መጀመሪያ የተሰጠ</span> / First issued</div>${date(d.firstIssued)}</div>
      <div class="f s2"><div class="l">${n('9')}<span class="am">ምድቦች</span> / Categories</div><div class="chips">${chips}</div></div>
      <div class="f"></div>
      <div class="f s2"><div class="sig">${signature}</div><div class="l">${n('7')}<span class="am">የባለቤቱ ፊርማ</span> / Holder's signature</div></div>
    </div>
  </div>
  <div class="ghost">${photo}</div>
  ${micro()}
  ${specimen(d)}
</section>`;
}

export function renderBack(d: CardData, a: CardAssets): string {
  const rows = d.categories
    .map((c) => `<tr><td class="c">${esc(c.code)}</td><td>${esc(c.issuedEc)}</td><td>${esc(c.expiresEc)}</td><td>${esc(c.codes.join(', ') || '—')}</td></tr>`)
    .join('');
  const legend = d.codesLegend.map((c) => `<b>${esc(c.code)}</b> ${esc(c.description)}`).join(' · ');
  const qr = d.specimen ? DUMMY_QR : img(d.qrDataUrl);
  const seal = img(a.sealDataUri) ? `<img class="seal" src="${img(a.sealDataUri)}" alt="" />` : '';
  return `
<section class="page back">
  ${header(a, true)}
  <div class="bb">
    <div class="bl">
      <table class="cats${d.categories.length > 5 ? ' dense' : ''}">
        <thead><tr>
          <th>${n('9')}<span class="am">ምድብ</span> Cat.</th>
          <th>${n('10')}<span class="am">የተሰጠበት</span> Issued (EC)</th>
          <th>${n('11')}<span class="am">የሚያበቃበት</span> Expires (EC)</th>
          <th>${n('12')}<span class="am">ኮድ</span> Codes</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${legend ? `<div class="legend">${n('12')}${legend}</div>` : ''}
      ${micro(' line')}
      <div class="auth">
        <div class="f"><div class="l">${n('4c')}<span class="am">ሰጪ አካል</span> / Issuing authority</div>
          <div class="v wrap">${esc(d.issuingAuthority.en)}</div>${d.issuingAuthority.am ? `<div class="v am">${esc(d.issuingAuthority.am)}</div>` : ''}</div>
        ${seal}
        <div class="ovd">OVD<br/>hologram</div>
      </div>
    </div>
    <div class="br">
      <div class="qr"><img src="${qr}" alt="" /></div>
      <div class="qcap"><span class="am">ለማረጋገጥ ይቃኙ</span> · SCAN TO VERIFY</div>
      <div class="serial">${esc(d.serial)}</div>
      <div class="ver">Card v${esc(d.cardVersion)} · ${esc(d.licenceNumber)}</div>
    </div>
  </div>
  <div class="foot">${esc(RETURN_EN)}<div class="am">${esc(RETURN_AM)}</div></div>
  ${specimen(d)}
</section>`;
}

/** Full two-page document: page 1 = front, page 2 = back. */
export function renderCard(d: CardData, a: CardAssets): string {
  return `<!doctype html>
<html lang="am"><head><meta charset="utf-8" />
<title>${esc(d.licenceNumber)}</title>
<style>${STYLES(a)}</style></head>
<body>${renderFront(d, a)}${renderBack(d, a)}</body></html>`;
}
