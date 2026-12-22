'use client';

import { LICENCE_CODES } from '@dms/shared';
import { ReactNode, useState } from 'react';
import { fmtDate } from '@/lib/api';
import { useAuthImage } from '@/lib/useAuthImage';
import { Icon } from './Icons';

/** Date as printed on the card (DD.MM.YYYY, ISO/IEC 18013-1 style). */
const cardDate = (d?: string | null) => {
  if (!d) return '—';
  const s = fmtDate(d);
  return s === '—' ? s : `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
};

/** Field label with its ISO/IEC 18013-1 number. */
function F({ n, label, children, wide }: { n: string; label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`lc-f${wide ? ' wide' : ''}`}>
      <span className="lc-l"><b>{n}.</b> {label}</span>
      <span className="lc-v">{children}</span>
    </div>
  );
}

/** Ethiopian names: given name first, then father's and grandfather's names (used as the surname field). */
function splitName(full?: string | null) {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean);
  return { given: parts[0] ?? '—', surname: parts.slice(1).join(' ') || '—' };
}

export interface LicenceCardViewProps {
  /** Licence as returned by GET /licences/:id (categories + driver) or the /me overview. */
  licence: any;
  /** Holder; defaults to licence.driver. */
  driver?: any;
  /** Signed QR (data URL) from GET /licences/:id/card. */
  qr?: string | null;
  verificationUrl?: string | null;
  /** Load the holder's photo and signature (needs a role allowed to read them). */
  loadImages?: boolean;
  /** Shown above the card, e.g. "ready for collection". */
  banner?: ReactNode;
}

/**
 * HTML replica of the CR80 licence card, front and back, laid out with the numbered fields of
 * ISO/IEC 18013-1. For viewing only — the printed card comes from the server PDF.
 */
export function LicenceCardView({ licence: l, driver, qr, verificationUrl, loadImages, banner }: LicenceCardViewProps) {
  const [side, setSide] = useState<'both' | 'front' | 'back'>('both');
  const d = driver ?? l?.driver ?? {};
  const photo = useAuthImage(loadImages && d.id && d.hasPhoto !== false ? `/drivers/${d.id}/photo` : null, d.photoCapturedAt);
  const signature = useAuthImage(loadImages && d.id && d.hasSignature !== false ? `/drivers/${d.id}/signature` : null, d.signatureCapturedAt);
  if (!l) return null;

  const cats: any[] = (l.categories ?? []).filter((c: any) => (c.status ?? 'ACTIVE') !== 'REVOKED');
  const active = cats.filter((c) => (c.status ?? 'ACTIVE') === 'ACTIVE');
  const issued = active.reduce<string | null>((m, c) => (c.issuedAt && (!m || c.issuedAt > m) ? c.issuedAt : m), null) ?? l.firstIssuedAt ?? l.createdAt;
  const expiry = active.reduce<string | null>((m, c) => (c.expiresAt && (!m || c.expiresAt > m) ? c.expiresAt : m), null);
  const usedCodes = Array.from(new Set<string>(cats.flatMap((c) => c.codes ?? [])));
  const legend = (usedCodes.length ? usedCodes : ['01', '78', '95']).map((c) => [c, LICENCE_CODES[c] ?? LICENCE_CODES[/^79\(/.test(c) ? '79' : /^\d+$/.test(c) && +c >= 10 && +c <= 44 ? '10-44' : ''] ?? ''] as const);
  const en = splitName(d.fullName);
  const am = splitName(d.fullNameAm);
  const authority = l.issuingAuthority?.name ?? (l.region ? `Ministry of Logistics · ${l.region}` : 'Ministry of Logistics');
  const notValid = l.status && l.status !== 'ACTIVE';

  return (
    <div className="lc-wrap">
      {banner}
      <div className="lc-toolbar">
        <div className="seg" role="group" aria-label="Card side">
          {(['both', 'front', 'back'] as const).map((s) => (
            <button key={s} type="button" className={side === s ? 'on' : ''} onClick={() => setSide(s)}>{s === 'both' ? 'Both sides' : s === 'front' ? 'Front' : 'Back'}</button>
          ))}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>CR80 · card version {l.cardVersion ?? '—'}</span>
      </div>
      <div className={`lc-sides ${side}`}>
        {side !== 'back' && (
          <div className={`lc-card lc-front${notValid ? ' void' : ''}`} aria-label="Licence card front">
            <div className="lc-guilloche" aria-hidden />
            <div className="lc-top">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/Emblem_of_Ethiopia.svg.webp" alt="" className="lc-emblem" />
              <div className="lc-title">
                <div className="lc-am">የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ · የሎጂስቲክስ ሚኒስቴር</div>
                <div className="lc-en">Federal Democratic Republic of Ethiopia · Ministry of Logistics</div>
                <div className="lc-dl">DRIVING LICENCE <span>· የአሽከርካሪ ብቃት ማረጋገጫ ፈቃድ</span></div>
              </div>
              <div className="lc-eth" title="Distinguishing sign of the issuing country">ETH</div>
            </div>
            <div className="lc-body">
              <div className="lc-photo-col">
                <div className="lc-photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {photo ? <img src={photo} alt="Holder photo" /> : <Icon name="user" size={34} />}
                </div>
                <div className="lc-sig">
                  <span className="lc-l"><b>7.</b></span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {signature ? <img src={signature} alt="Holder signature" /> : <i>signature</i>}
                </div>
              </div>
              <div className="lc-fields">
                <F n="1" label="Surname" wide>
                  {d.fullNameAm && <span className="lc-ethi">{am.surname} </span>}
                  {en.surname.toUpperCase()}
                </F>
                <F n="2" label="Given names" wide>
                  {d.fullNameAm && <span className="lc-ethi">{am.given} </span>}
                  {en.given.toUpperCase()}
                </F>
                <F n="3" label="Date of birth">{cardDate(d.dateOfBirth)}{d.sex && <small> · {String(d.sex).charAt(0)}</small>}</F>
                <F n="4d" label="NDIN"><span className="mono">{d.ndin ?? '—'}</span></F>
                <F n="4a" label="Date of issue">{cardDate(issued)}</F>
                <F n="4b" label="Date of expiry">{cardDate(expiry)}</F>
                <F n="4c" label="Issuing authority" wide>{authority}</F>
                <F n="5" label="Licence number" wide><span className="mono lc-num">{l.licenceNumber}</span></F>
                <div className="lc-f wide">
                  <span className="lc-l"><b>9.</b> Categories</span>
                  <span className="lc-chips">
                    {active.length ? active.map((c) => <span key={c.category} className="lc-chip">{c.category}{c.trailerEndorsement ? 'E' : ''}</span>) : '—'}
                  </span>
                </div>
              </div>
            </div>
            {notValid && <div className="lc-stamp">{String(l.status).replaceAll('_', ' ')}</div>}
            <div className="lc-flag" aria-hidden><span /><span /><span /></div>
          </div>
        )}
        {side !== 'front' && (
          <div className={`lc-card lc-back${notValid ? ' void' : ''}`} aria-label="Licence card back">
            <div className="lc-guilloche" aria-hidden />
            <div className="lc-back-grid">
              <div>
                <table className="lc-table">
                  <thead>
                    <tr><th>9.</th><th>10.</th><th>11.</th><th>12.</th></tr>
                  </thead>
                  <tbody>
                    {cats.length === 0 && <tr><td colSpan={4}>—</td></tr>}
                    {cats.map((c) => (
                      <tr key={c.category} className={(c.status ?? 'ACTIVE') !== 'ACTIVE' ? 'off' : ''}>
                        <td><b>{c.category}{c.trailerEndorsement ? 'E' : ''}</b></td>
                        <td>{cardDate(c.issuedAt)}</td>
                        <td>{cardDate(c.expiresAt)}</td>
                        <td>{(c.codes ?? []).join(' ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="lc-legend">
                  <b>9.</b> Category · <b>10.</b> Issued · <b>11.</b> Expires · <b>12.</b> Codes
                  {legend.map(([c, t]) => <div key={c}><b className="mono">{c}</b> {t}</div>)}
                </div>
              </div>
              <div className="lc-qr">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {qr ? <img src={qr} alt="Signed verification QR" /> : <div className="lc-qr-empty"><Icon name="qr" size={30} /><span>Signed QR on the printed card</span></div>}
                <small>Scan to verify</small>
              </div>
            </div>
            <div className="lc-back-foot">
              <span>v{l.cardVersion ?? '—'} · <span className="mono">{l.licenceNumber}</span></span>
              <span>ISO/IEC 18013-1 · ETH</span>
            </div>
            <div className="lc-flag" aria-hidden><span /><span /><span /></div>
          </div>
        )}
      </div>
      {verificationUrl && (
        <p style={{ textAlign: 'center', margin: '10px 0 0' }}>
          <a href={verificationUrl} target="_blank" rel="noreferrer">Open verification page</a>
        </p>
      )}
    </div>
  );
}
