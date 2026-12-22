'use client';

import { EDUCATION_LABELS, EducationLevel } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useServerPagination } from '@/components/Pagination';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export default function LicencesPage() {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const pg = useServerPagination(25);
  const { data, error, loading } = useApi<{ items: any[]; total: number }>(
    `/licences?paged=1&skip=${pg.skip}&take=${pg.take}${status ? `&status=${status}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`,
  );
  const { data: master } = useApi<any>('/licences/master-data');

  return (
    <>
      <h1>{t('licences')}</h1>
      <p className="sub">One card per person, carrying every category and code. To issue a category, open the driver record.</p>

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
            <label>Licence number, NDIN or holder name</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="field" style={{ maxWidth: 220 }}>
            <label>{t('status')}</label>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                pg.reset();
              }}
            >
              <option value="">All</option>
              {['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 0 }}>
            <button>{t('search')}</button>
          </div>
        </form>
        <ErrorBox error={error} />
        <table style={{ opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }}>
          <thead>
            <tr><th>Licence</th><th>Holder</th><th>NDIN</th><th>Categories</th><th>Region</th><th>{t('status')}</th></tr>
          </thead>
          <tbody>
            {data && !data.items.length && (
              <tr>
                <td colSpan={6} className="muted">No licences found.</td>
              </tr>
            )}
            {data?.items.map((l) => (
              <tr key={l.id}>
                <td className="mono"><Link href={`/licences/${l.id}`}>{l.licenceNumber}</Link></td>
                <td>{l.driver.fullName}</td>
                <td className="mono">{l.driver.ndin}</td>
                <td>{l.categories.map((c: any) => c.category + (c.trailerEndorsement ? 'E' : '')).join(', ')}</td>
                <td>{l.region ?? '—'}</td>
                <td><Badge value={l.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && pg.pager(data.total, 'licences')}
      </div>

      {master && (
        <div className="card">
          <h2>National categories (Annex 1 and 2)</h2>
          <table>
            <thead>
              <tr>
                <th>Category</th><th>Vehicles</th><th>Min. age</th><th>Health group</th><th>Min. education</th><th>Requires</th><th>Experience</th><th>Includes</th><th>Trailer (E)</th><th>Training (theory / practical)</th>
              </tr>
            </thead>
            <tbody>
              {(master.categories ?? []).map((c: any) => (
                <tr key={c.code ?? c.category}>
                  <td><strong>{c.code ?? c.category}</strong></td>
                  <td>{c.vehicles}</td>
                  <td>{c.minAge}</td>
                  <td>{c.healthGroup}</td>
                  <td>{c.minEducation ? EDUCATION_LABELS[c.minEducation as EducationLevel] ?? c.minEducation : '—'}</td>
                  <td>{c.requires?.join(', ') || '—'}</td>
                  <td>{c.minExperienceYears ? `${c.minExperienceYears} yr` : '—'}</td>
                  <td>{c.includes?.join(', ') || '—'}</td>
                  <td>{c.allowsTrailerEndorsement ? 'Yes' : '—'}</td>
                  <td>{c.minTheoryHours ?? 0} h / {c.minPracticalHours ?? 0} h</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Codes: {Object.entries(master.codes ?? {}).map(([k, v]) => `${k} — ${v}`).join(' · ')}</p>
        </div>
      )}
    </>
  );
}
