'use client';

import { fmtDate } from '@/lib/api';
import { Icon } from './Icons';
import { Badge } from './ui';

/** Renders the verification view returned by the API. Shows only what the API returns for this user. */
export function VerificationResult({ r }: { r: any }) {
  if (!r) return null;
  return (
    <div>
      <div className={`verdict ${r.valid ? 'ok' : 'bad'}`}>
        <span className="v-ico">
          <Icon name={r.valid ? 'check' : 'x'} size={28} strokeWidth={3} />
        </span>
        {r.valid ? 'VALID' : 'NOT VALID'}
      </div>
      {r.reason && <p className="muted">{r.reason}</p>}

      {r.kind === 'DRIVER_LICENCE' && r.licenceNumber && (
        <div className="card">
          <h2>
            Driver licence <span className="mono">{r.licenceNumber}</span> <Badge value={r.status} />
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
