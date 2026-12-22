'use client';

import { fmtDate } from '@/lib/api';
import { Icon } from './Icons';
import { Badge } from './ui';

/** Renders the verification view returned by the API. Shows only what the API returns for this user. */
/** Verdicts for the verification status (when the server sends one). */
const VERDICT: Record<string, { title: string; text: (r: any) => string; tone: 'ok' | 'bad' | 'warn' }> = {
  VALID: { title: 'VALID', text: () => 'The signature is genuine and this is the current card.', tone: 'ok' },
  CARD_REPLACED: {
    title: 'CARD REPLACED',
    text: (r) =>
      `This card was ${r.reason === 'reprinted' ? 'reprinted' : 'replaced'}${r.replacedAt ? ` on ${fmtDate(r.replacedAt)}` : ''}; the holder has a newer card — treat as invalid.`,
    tone: 'bad',
  },
  EXPIRED: { title: 'EXPIRED', text: () => 'The licence has expired. The holder may not drive until it is renewed.', tone: 'bad' },
  SUSPENDED: { title: 'SUSPENDED', text: (r) => `The licence is suspended${r.suspendedUntil ? ` until ${fmtDate(r.suspendedUntil)}` : ''}. The holder may not drive.`, tone: 'bad' },
  REVOKED: { title: 'REVOKED', text: () => 'The licence has been revoked. The holder may not drive.', tone: 'bad' },
  REVOKED_KEY: { title: 'NOT VALID — KEY WITHDRAWN', text: () => 'The QR was signed with a key that has since been withdrawn. Treat the card as invalid and check the holder in the registry.', tone: 'bad' },
  INVALID_SIGNATURE: { title: 'FORGED OR ALTERED', text: () => 'The QR signature does not match. The card may be forged or altered — treat as invalid.', tone: 'bad' },
  NOT_FOUND: { title: 'NOT FOUND', text: () => 'No licence or permit matches this code.', tone: 'bad' },
};

export function VerificationResult({ r }: { r: any }) {
  if (!r) return null;
  // Older servers send no verification status: fall back to valid / not valid.
  const v = typeof r.status === 'string' && !r.permitNumber ? VERDICT[r.status] : undefined;
  const ok = v ? v.tone === 'ok' && r.valid !== false : !!r.valid;
  return (
    <div>
      <div className={`verdict ${ok ? 'ok' : 'bad'}`}>
        <span className="v-ico">
          <Icon name={ok ? 'check' : 'x'} size={28} strokeWidth={3} />
        </span>
        {v ? v.title : r.valid ? 'VALID' : 'NOT VALID'}
      </div>
      {v && v.tone !== 'ok' && <p style={{ fontWeight: 600 }}>{v.text(r)}</p>}
      {r.reason && !(v && r.status === 'CARD_REPLACED') && <p className="muted">{r.reason}</p>}

      {r.kind === 'DRIVER_LICENCE' && r.licenceNumber && (
        <div className="card">
          <h2>
            Driver licence <span className="mono">{r.licenceNumber}</span> <Badge value={r.licenceStatus ?? r.status} />
          </h2>
          {r.holder && (
            <p>
              <strong>{r.holder.fullName}</strong> {r.holder.fullNameAm && <>· {r.holder.fullNameAm}</>} · NDIN <span className="mono">{r.holder.ndin}</span>
              {r.novice && <> · <span className="badge warn">Novice until {fmtDate(r.noviceUntil)}</span></>}
            </p>
          )}
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Codes</th>
                <th>Issued</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.categories?.map((c: any) => (
                <tr key={c.category}>
                  <td>
                    <strong>{c.category}</strong>
                    {c.trailerEndorsement && 'E'}
                  </td>
                  <td>{c.codes.join(', ') || '—'}</td>
                  <td>{fmtDate(c.issuedAt)}</td>
                  <td>{fmtDate(c.expiresAt)}</td>
                  <td>{c.valid ? <span className="badge ok">valid</span> : <span className="badge bad">not valid</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {r.kind === 'TINT_PERMIT' && r.permitNumber && (
        <div className="card">
          <h2>
            Tint permit <span className="mono">{r.permitNumber}</span> <Badge value={r.status} />
          </h2>
          <p>
            Plate <strong className="mono">{r.plateNumber}</strong> · {r.type} · expires {fmtDate(r.expiresAt)}
          </p>
          {r.permittedVlt && (
            <p>
              Permitted VLT (min %):{' '}
              {Object.entries(r.permittedVlt)
                .map(([k, v]) => `${k.replace('_', ' ').toLowerCase()} ${v}%`)
                .join(' · ')}
            </p>
          )}
          {r.authorizedDrivers && (
            <>
              <h2>Authorized drivers</h2>
              <ul>
                {r.authorizedDrivers.map((d: any) => (
                  <li key={d.licenceNumber}>
                    {d.fullName} — <span className="mono">{d.licenceNumber}</span> <Badge value={d.licenceStatus} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
