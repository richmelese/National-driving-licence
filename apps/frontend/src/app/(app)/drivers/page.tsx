'use client';

import { EDUCATION_LABELS, EDUCATION_LEVELS, REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

export default function DriversPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error, reload } = useApi<any[]>(`/drivers${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  const reg = useAction();
  const [manual, setManual] = useState(false);
  const [created, setCreated] = useState<any>(null);

  return (
    <>
      <h1>{t('drivers')}</h1>
      <p className="sub">One person, one National Driver Identification Number (NDIN), verified through Fayda.</p>

      {hasRole(user, 'LICENSING_OFFICER', 'REGIONAL_SCREENER', 'TRAINING_INSTITUTION') && (
        <div className="card">
          <h2>Register a driver</h2>
          <Feedback error={reg.error} message={reg.message} />
          {created?.possibleDuplicates?.length > 0 && (
            <div className="alert bad">Possible duplicates with the same name and date of birth: {created.possibleDuplicates.map((d: any) => d.ndin).join(', ')}</div>
          )}
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const form = e.currentTarget;
              void reg.run(async () => {
                const d = await api('/drivers', { body: { ...f, identityVerification: manual ? 'MANUAL_EXCEPTION' : 'FAYDA' } });
                setCreated(d);
                form.reset();
                reload();
                return d;
              }, 'Driver registered');
            }}
          >
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={manual} onChange={(e) => setManual(e.target.checked)} />
              Manual identity exception (foreign resident or diplomat without Fayda)
            </label>
            <div className="row">
              {manual ? (
                <Field label="Passport / diplomatic ID">
                  <input name="alternateIdNumber" required />
                </Field>
              ) : (
                <Field label="Fayda number">
                  <input name="faydaNumber" inputMode="numeric" required />
                </Field>
              )}
              <Field label={t('fullName')}>
                <input name="fullName" required />
              </Field>
              <Field label="ሙሉ ስም (Amharic)">
                <input name="fullNameAm" />
              </Field>
            </div>
            <div className="row">
              <Field label={t('dateOfBirth')}>
                <input name="dateOfBirth" type="date" required />
              </Field>
              <Field label="Sex">
                <select name="sex" required>
                  <option value="MALE">Male</option>
                  <option value="FEMALE">Female</option>
                </select>
              </Field>
              <Field label="Phone">
                <input name="phone" />
              </Field>
              <Field label={t('region')}>
                <select name="region" defaultValue={user?.region ?? ''}>
                  <option value="">—</option>
                  {REGIONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label="Education (Annex 1 minimum applies)">
                <select name="educationLevel" defaultValue="">
                  <option value="">— not recorded —</option>
                  {EDUCATION_LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {EDUCATION_LABELS[l]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <button disabled={reg.busy}>{t('submit')}</button>
            {created?.ndin && (
              <span style={{ marginLeft: 12 }}>
                NDIN assigned: <strong className="mono">{created.ndin}</strong>
              </span>
            )}
          </form>
        </div>
      )}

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
