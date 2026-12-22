'use client';

import { EDUCATION_LABELS, EDUCATION_LEVELS, REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { RegisterDriver } from './register';

export default function DriversPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error, reload } = useApi<any[]>(`/drivers${query ? `?q=${encodeURIComponent(query)}` : ''}`);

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
            setQuery(q);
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
        <table>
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
            {data?.map((d) => (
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
      </div>
    </>
  );
}
