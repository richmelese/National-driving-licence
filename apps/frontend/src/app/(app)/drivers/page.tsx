'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useServerPagination } from '@/components/Pagination';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { RegisterDriver } from './register';

export default function DriversPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const pg = useServerPagination(25);
  const { data, error, loading, reload } = useApi<{ items: any[]; total: number }>(
    `/drivers?paged=1&skip=${pg.skip}&take=${pg.take}${query ? `&q=${encodeURIComponent(query)}` : ''}`,
  );

  return (
    <>
      <h1>{t('drivers')}</h1>
      <p className="sub">One person, one National Driver Identification Number (NDIN), verified through Fayda.</p>

      {hasRole(user, 'LICENSING_OFFICER', 'REGIONAL_SCREENER', 'TRAINING_INSTITUTION') && <RegisterDriver onRegistered={reload} />}

      <div className="card">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            pg.reset();
          }}
        >
          <div className="field">
            <label>NDIN, name, licence number or Fayda number</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 0 }}>
            <button>{t('search')}</button>
          </div>
        </form>
        <ErrorBox error={error} />
        <table style={{ opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }}>
          <thead>
            <tr>
              <th>NDIN</th>
              <th>{t('fullName')}</th>
              <th>{t('dateOfBirth')}</th>
              <th>Fayda</th>
              <th>{t('region')}</th>
              <th>Licence</th>
            </tr>
          </thead>
          <tbody>
            {data && !data.items.length && (
              <tr>
                <td colSpan={6} className="muted">No drivers found.</td>
              </tr>
            )}
            {data?.items.map((d) => (
              <tr key={d.id}>
                <td className="mono">
                  <Link href={`/drivers/${d.id}`}>{d.ndin}</Link>
                </td>
                <td>
                  {d.fullName}
                  {d.fullNameAm && <div className="muted">{d.fullNameAm}</div>}
                </td>
                <td>{fmtDate(d.dateOfBirth)}</td>
                <td>{d.faydaLast4 ? `••••${d.faydaLast4}` : <span className="badge warn">{d.identityVerification}</span>}</td>
                <td>{d.region ?? '—'}</td>
                <td>
                  {d.licence ? (
                    <>
                      <span className="mono">{d.licence.licenceNumber}</span> <Badge value={d.licence.status} />
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && pg.pager(data.total, 'drivers')}
      </div>
    </>
  );
}
