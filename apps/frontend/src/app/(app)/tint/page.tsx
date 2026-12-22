'use client';

import { TINT_PERMIT_TYPES, TINT_STATUSES } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { BoardsCard } from './boards-card';
import { MetersCard } from './meters-card';

export default function TintListPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [overdue, setOverdue] = useState(false);
  const qs = new URLSearchParams({ ...(status && { status }), ...(type && { type }), ...(overdue && { overdue: 'true' }) }).toString();
  const { data, error } = useApi<any[]>(`/tint/permits${qs ? `?${qs}` : ''}`);
  const { data: rules } = useApi<any>('/tint/rules');
  const { rows, pager } = usePagination(data, { label: 'permits' });

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>{t('tint')}</h1>
          <p className="sub">Regional screening → Ministry review → decision → payment → VLT measurement → e-certificate.</p>
        </div>
        {hasRole(user, 'APPLICANT', 'REGIONAL_SCREENER', 'MOFA_PROTOCOL', 'POLICE_COMMISSION', 'APPOINTING_INSTITUTION') && <Link className="btn" href="/tint/new">New application</Link>}
      </div>

      <div className="card">
        <div className="row">
          <div className="field">
            <label>{t('status')}</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {TINT_STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className="field">
            <label>{t('permitType')}</label>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All</option>
              {TINT_PERMIT_TYPES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <label style={{ display: 'flex', gap: 6, fontWeight: 400, marginBottom: 20 }}>
            <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} style={{ width: 'auto' }} /> Overdue only
          </label>
        </div>
        <ErrorBox error={error} />
        <table>
          <thead>
            <tr><th>Application</th><th>Permit</th><th>{t('permitType')}</th><th>{t('plate')}</th><th>Holder</th><th>{t('region')}</th><th>{t('status')}</th><th>Due</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="mono"><Link href={`/tint/${p.id}`}>{p.applicationNumber}</Link></td>
                <td className="mono">{p.permitNumber ?? '—'}</td>
                <td>{p.type}</td>
                <td className="mono">{p.vehicle.plateNumber}</td>
                <td>{p.holder.fullName}</td>
                <td>{p.region}</td>
                <td><Badge value={p.status} /></td>
                <td style={{ color: p.dueAt && new Date(p.dueAt) < new Date() ? 'var(--bad)' : undefined }}>{fmtDate(p.dueAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {pager}
      </div>

      {hasRole(user, 'TINT_INSTALLER', 'INSPECTION_STATION') && !hasRole(user, 'MOL_REVIEWER') && <MetersCard title="Your VLT meters" />}
      {hasRole(user, 'MOL_REVIEWER') && <MetersCard ministry title="National VLT meter register" />}
      {hasRole(user, 'MOL_REVIEWER') && <BoardsCard />}

      {rules && (
        <div className="card">
          <h2>VLT limits (Annex 1)</h2>
          <table>
            <thead><tr><th>Glass</th><th>Without permit</th><th>With permit</th></tr></thead>
            <tbody>
              {Object.entries(rules.vltLimits).map(([k, v]: [string, any]) => (
                <tr key={k}><td>{k.replace('_', ' ')}</td><td>≥ {v.withoutPermit}%</td><td>≥ {v.withPermit}%</td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Measuring tolerance {rules.tolerancePoints} percentage points · windscreen top strip up to {rules.windscreenTopStripCm} cm · no permits for public transport, taxi or contract vehicles.</p>
        </div>
      )}
    </>
  );
}
