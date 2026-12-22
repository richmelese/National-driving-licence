import { alertDialog } from '@/components/ConfirmDialog';
/**
 * Printable tint-permit documents (portal spec TP6): the electronic certificate (A5 landscape) and
 * the windscreen sticker (85 × 85 mm, printed on tamper-evident security film). Both carry the same
 * signed QR as the digital certificate, so a scan always reflects the live permit status.
 * Rendered in a separate window so the app's own styles and print rules cannot interfere.
 */

export interface TintCertificate {
  permitNumber: string;
  type: string;
  typeLabel: { label: string; labelAm?: string };
  plateNumber: string;
  holder: { fullName: string; fullNameAm?: string | null; faydaLast4?: string | null };
  authorizedDrivers: { fullName: string; licenceNumber?: string | null }[];
  permittedVlt: Record<string, number>;
  issuedAt: string | null;
  expiresAt: string;
  verificationUrl: string;
  qr: string;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const day = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const glass = (k: string) => k.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans Ethiopic', 'Nyala', system-ui, sans-serif; color: #10201e; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .flag { display: flex; height: 2.2mm; } .flag i { flex: 1; } .flag i:nth-child(1) { background: #078930; } .flag i:nth-child(2) { background: #fcdd09; } .flag i:nth-child(3) { background: #da121a; }
  .mono { font-family: Consolas, 'Courier New', monospace; }
  .am { font-size: 0.86em; color: #475569; }
  @media screen { body { background: #e7ecef; padding: 24px; } .sheet { margin: 0 auto; box-shadow: 0 10px 40px rgba(0,0,0,.25); background: #fff; } .toolbar { text-align: center; margin-bottom: 16px; } .toolbar button { font: inherit; padding: 8px 18px; border-radius: 8px; border: 0; background: #0f3b37; color: #fff; cursor: pointer; } }
  @media print { .toolbar { display: none; } }
`;

function openPrintWindow(title: string, pageCss: string, body: string) {
  const w = window.open('', '_blank', 'width=1000,height=800');
  if (!w) {
    void alertDialog('Allow pop-ups to print', { tone: 'warn', detail: 'Your browser blocked the print window. Allow pop-ups for this site, then try again.' });
    return;
  }
  const emblem = `${window.location.origin}/Emblem_of_Ethiopia.svg.webp`;
  w.document.open();
  w.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${BASE_CSS}${pageCss}</style></head><body>
<div class="toolbar"><button onclick="window.print()">Print</button></div>
${body.replaceAll('{{EMBLEM}}', emblem)}
<script>
  // Print once the QR and emblem images have loaded.
  const imgs = [...document.images];
  Promise.all(imgs.map((i) => i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 150));
</script></body></html>`);
  w.document.close();
}

export function printCertificate(c: TintCertificate) {
  const vltRows = Object.entries(c.permittedVlt)
    .map(([k, v]) => `<tr><td>${esc(glass(k))}</td><td class="num">${esc(v)}%</td></tr>`)
    .join('');
  const drivers = c.authorizedDrivers.length
    ? c.authorizedDrivers.map((d) => `<li>${esc(d.fullName)}${d.licenceNumber ? ` · <span class="mono">${esc(d.licenceNumber)}</span>` : ''}</li>`).join('')
    : '<li>Any licensed driver of the vehicle</li>';
  openPrintWindow(
    `Tint permit certificate ${c.permitNumber}`,
    `
    @page { size: A5 landscape; margin: 0; }
    .sheet { width: 210mm; height: 148mm; position: relative; overflow: hidden; padding: 9mm 11mm; border: 0; }
    .sheet::before { content: ''; position: absolute; inset: 4mm; border: 0.6mm solid #0f3b37; border-radius: 3mm; pointer-events: none; }
    .sheet::after { content: ''; position: absolute; inset: 5.4mm; border: 0.25mm solid #e2b863; border-radius: 2mm; pointer-events: none; }
    .wm { position: absolute; left: 50%; top: 52%; width: 70mm; transform: translate(-50%, -50%); opacity: 0.06; }
    header { display: flex; align-items: center; gap: 4mm; position: relative; }
    header img { width: 15mm; height: 15mm; }
    header .t b { display: block; font-size: 9.5pt; letter-spacing: .02em; }
    header .t span { display: block; font-size: 8pt; color: #475569; }
    header .no { margin-left: auto; text-align: right; font-size: 8pt; color: #475569; }
    header .no b { display: block; font-size: 12pt; color: #0f3b37; }
    h1 { position: relative; margin: 4mm 0 1mm; font-size: 15pt; color: #0f3b37; letter-spacing: -.01em; }
    h1 small { display: block; font-size: 9pt; font-weight: 600; color: #a87a2c; }
    .grid { position: relative; display: grid; grid-template-columns: 1fr 1fr 40mm; gap: 6mm; margin-top: 4mm; }
    dl { font-size: 8.6pt; } dt { color: #64748b; font-size: 7.2pt; text-transform: uppercase; letter-spacing: .06em; margin-top: 2mm; } dd { font-weight: 600; }
    dd.plate { font-size: 14pt; letter-spacing: .06em; }
    table { width: 100%; border-collapse: collapse; font-size: 8.4pt; margin-top: 1mm; } td { border-bottom: 0.2mm solid #e2e8f0; padding: 1mm 0; } td.num { text-align: right; font-weight: 700; }
    h3 { font-size: 7.4pt; text-transform: uppercase; letter-spacing: .06em; color: #64748b; margin-top: 2mm; }
    ul { list-style: none; font-size: 8.4pt; } li { padding: .6mm 0; }
    .qr { text-align: center; } .qr img { width: 38mm; height: 38mm; border: 0.3mm solid #e2e8f0; border-radius: 2mm; padding: 1mm; }
    .qr span { display: block; font-size: 6.8pt; color: #475569; margin-top: 1mm; }
    footer { position: absolute; left: 11mm; right: 11mm; bottom: 8mm; display: flex; justify-content: space-between; align-items: flex-end; font-size: 6.8pt; color: #64748b; }
    footer .url { max-width: 120mm; word-break: break-all; }
    .flag { position: absolute; left: 4mm; right: 4mm; bottom: 4mm; border-radius: 0 0 3mm 3mm; overflow: hidden; }
    `,
    `<section class="sheet">
      <img class="wm" src="{{EMBLEM}}" alt="">
      <header>
        <img src="{{EMBLEM}}" alt="Emblem of Ethiopia">
        <div class="t"><b>FEDERAL DEMOCRATIC REPUBLIC OF ETHIOPIA · MINISTRY OF LOGISTICS</b><span>የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ · የሎጂስቲክስ ሚኒስቴር</span></div>
        <div class="no">Permit number<b class="mono">${esc(c.permitNumber)}</b></div>
      </header>
      <h1>Window Tint Permit — Electronic Certificate<small>የተሽከርካሪ መስታወት ቀለም ፈቃድ ኤሌክትሮኒክ ሰርተፊኬት</small></h1>
      <div class="grid">
        <dl>
          <dt>Vehicle plate</dt><dd class="plate mono">${esc(c.plateNumber)}</dd>
          <dt>Permit type</dt><dd>${esc(c.typeLabel.label)}${c.typeLabel.labelAm ? ` <span class="am">${esc(c.typeLabel.labelAm)}</span>` : ''}</dd>
          <dt>Permit holder</dt><dd>${esc(c.holder.fullName)}${c.holder.fullNameAm ? `<br><span class="am">${esc(c.holder.fullNameAm)}</span>` : ''}</dd>
          <dt>Valid</dt><dd>${esc(day(c.issuedAt))} → ${esc(day(c.expiresAt))}</dd>
        </dl>
        <div>
          <h3>Permitted visible light transmission</h3>
          <table>${vltRows}</table>
          <h3>Authorised drivers</h3>
          <ul>${drivers}</ul>
        </div>
        <div class="qr"><img src="${esc(c.qr)}" alt="Verification QR"><span>Scan to verify · ለማረጋገጥ ይቃኙ</span></div>
      </div>
      <footer>
        <span class="url">Verify: ${esc(c.verificationUrl)}</span>
        <span>Valid only while the QR verifies as ACTIVE. Keep in the vehicle.</span>
      </footer>
      <div class="flag"><i></i><i></i><i></i></div>
    </section>`,
  );
}

export function printSticker(c: TintCertificate) {
  openPrintWindow(
    `Windscreen sticker ${c.permitNumber}`,
    `
    @page { size: 85mm 85mm; margin: 0; }
    .sheet { width: 85mm; height: 85mm; position: relative; overflow: hidden; border-radius: 4mm; background:
      repeating-linear-gradient(45deg, rgba(15,59,55,.05) 0 1.2mm, transparent 1.2mm 2.4mm), #fff; }
    .edge { position: absolute; inset: 1.5mm; border: 0.5mm dashed #b42318; border-radius: 3mm; }
    .void { position: absolute; left: 0; right: 0; bottom: 3.2mm; text-align: center; font-size: 4.6pt; letter-spacing: .14em; color: #b42318; font-weight: 700; }
    .top { position: absolute; left: 0; right: 0; top: 0; height: 15mm; background: #0f3b37; color: #fff; display: flex; align-items: center; gap: 2mm; padding: 0 4mm; }
    .top img { width: 9.5mm; height: 9.5mm; border-radius: 50%; background: #fff; padding: .4mm; }
    .top b { display: block; font-size: 6.4pt; letter-spacing: .06em; } .top span { display: block; font-size: 5.6pt; color: #e2b863; }
    .flag { position: absolute; left: 0; right: 0; top: 15mm; height: 1.4mm; }
    .qr { position: absolute; left: 4mm; top: 19.5mm; width: 40mm; height: 40mm; }
    .info { position: absolute; left: 46.5mm; right: 4mm; top: 19.5mm; font-size: 6pt; }
    .info dt { color: #64748b; font-size: 4.8pt; text-transform: uppercase; letter-spacing: .08em; margin-top: 1.4mm; } .info dt:first-child { margin-top: 0; }
    .info dd { font-weight: 700; } .info .plate { font-size: 10pt; letter-spacing: .05em; }
    .exp { position: absolute; left: 4mm; right: 4mm; top: 62mm; display: flex; justify-content: space-between; align-items: center; padding: 1.6mm 2.4mm; border-radius: 2mm; background: #fbf3e2; font-size: 6.4pt; }
    .exp b { font-size: 8.6pt; color: #0f3b37; }
    `,
    `<section class="sheet">
      <div class="top"><img src="{{EMBLEM}}" alt=""><div><b>WINDOW TINT PERMIT</b><span>የመስታወት ቀለም ፈቃድ · MINISTRY OF LOGISTICS</span></div></div>
      <div class="flag"><i></i><i></i><i></i></div>
      <img class="qr" src="${esc(c.qr)}" alt="QR">
      <dl class="info">
        <dt>Plate</dt><dd class="plate mono">${esc(c.plateNumber)}</dd>
        <dt>Permit</dt><dd class="mono">${esc(c.permitNumber)}</dd>
        <dt>Type</dt><dd>${esc(c.typeLabel.label)}</dd>
      </dl>
      <div class="exp"><span>VALID UNTIL · እስከ</span><b class="mono">${esc(day(c.expiresAt))}</b></div>
      <div class="edge"></div>
      <div class="void">VOID IF REMOVED · ከተነሳ ዋጋ የለውም</div>
    </section>`,
  );
}
