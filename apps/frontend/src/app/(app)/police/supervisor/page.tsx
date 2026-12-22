'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MetersCard } from '../../tint/meters-card';
import { usePagination } from '@/components/Pagination';
import { Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

interface Report {
  scope: string;
  totals: { tint: number; offences: number; all: number };
  byPlace: { place: string; tint: number; offences: number; total: number }[];
  byType: { type: string; count: number }[];
  bySanctionStep: { step: number; count: number }[];
  recent: { kind: string; id: string; at: string; place: string | null; plateNumber: string | null; detail: string; sanctionStep: number | null; officer: string | null }[];
}

/** E2 Police supervisor: violations by area, type and sanction step; review of recent records; police meters. */
export default function PoliceSupervisorPage() {
  const { user } = useAuth();
  const act = useAction();
  const [report, setReport] = useState<Report | null>(null);
  const { data: catalogue } = useApi<any>('/penalties/offences');
  const { rows: recentRows, pager: recentPager } = usePagination(report?.recent, { label: 'violations' });

  const load = (f: Record<string, string> = {}) =>
    void act.run(async () => setReport(await api<Report>(`/penalties/report${Object.keys(f).length ? `?${new URLSearchParams(f)}` : ''}`)));

  if (!hasRole(user, 'POLICE_SUPERVISOR', 'MOL_REVIEWER')) return <p className="muted">This page is for police supervisors.</p>;
  const max = (n: number[]) => Math.max(1, ...n);

  return (
    <>
      <h1>Police supervisor</h1>
      <p className="sub">Violations recorded by your officers — by area, type and sanction step — and the VLT meters your unit uses. <Link href="/police">Back to the police app</Link></p>
      <Feedback error={act.error} message={act.message} />

      <div className="card">
        <h2>Filters</h2>
        <form onSubmit={(e) => load(formData(e))}>
          <div className="row">
            <Field label="From"><input name="from" type="date" /></Field>
            <Field label="To"><input name="to" type="date" /></Field>
            <Field label="Area (place contains)"><input name="place" /></Field>
            <Field label="Type">
              <select name="type">
                <option value="">All</option>
                <option value="TINT">Tint violations</option>
                <option value="OFFENCE">All licence offences</option>
                {catalogue && Object.entries(catalogue.offences).map(([code, o]: [string, any]) => <option key={code} value={code}>{o.description}</option>)}
              </select>
            </Field>
            <Field label="Sanction step (tint)">
              <select name="step"><option value="">Any</option><option>1</option><option>2</option><option>3</option></select>
            </Field>
          </div>
          <button disabled={act.busy}>Show report</button>
        </form>
      </div>

      {report && (
        <>
          <div className="grid cols-3">
            <div className="card stat"><div><div className="label">All records</div><div className="value">{report.totals.all}</div><div className="muted" style={{ fontSize: 12 }}>scope: {report.scope}</div></div></div>
            <div className="card stat gold"><div><div className="label">Tint violations</div><div className="value">{report.totals.tint}</div></div></div>
            <div className="card stat red"><div><div className="label">Licence offences</div><div className="value">{report.totals.offences}</div></div></div>
          </div>
          <div className="grid cols-3">
            <div className="card">
              <h2>By area</h2>
              {report.byPlace.slice(0, 15).map((r) => (
                <div className="bar-row" key={r.place} title={r.place}>
                  <span className="k">{r.place}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.total / max(report.byPlace.map((x) => x.total))) * 100}%`, minWidth: 6 }} /></div>
                  <span className="v">{r.total}</span>
                </div>
              ))}
              {!report.byPlace.length && <p className="muted">No records.</p>}
            </div>
            <div className="card">
              <h2>By type</h2>
              {report.byType.map((r) => (
                <div className="bar-row" key={r.type}>
                  <span className="k">{r.type === 'TINT' ? 'Tint violation' : catalogue?.offences[r.type]?.description ?? r.type}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.count / max(report.byType.map((x) => x.count))) * 100}%`, minWidth: 6 }} /></div>
                  <span className="v">{r.count}</span>
                </div>
              ))}
              {!report.byType.length && <p className="muted">No records.</p>}
            </div>
            <div className="card">
              <h2>Tint sanction step</h2>
              {report.bySanctionStep.map((r) => (
                <div className="bar-row" key={r.step}>
                  <span className="k">Step {r.step}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.count / max(report.bySanctionStep.map((x) => x.count))) * 100}%`, minWidth: 6 }} /></div>
                  <span className="v">{r.count}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <h2>Recent violations for review</h2>
            <table>
              <thead><tr><th>When</th><th>Type</th><th>Area</th><th>Plate</th><th>Details</th><th>Officer</th></tr></thead>
              <tbody>
                {recentRows.map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.at).toLocaleString()}</td>
                    <td>{r.kind === 'TINT' ? <span className="badge warn">tint · step {r.sanctionStep}</span> : <span className="badge">offence</span>}</td>
                    <td>{r.place ?? '—'}</td>
                    <td className="mono">{r.plateNumber ?? '—'}</td>
                    <td>{r.detail}</td>
                    <td>{r.officer ?? '—'}</td>
                  </tr>
                ))}
                {!report.recent.length && <tr><td colSpan={6} className="muted">No records for these filters.</td></tr>}
              </tbody>
            </table>
            {recentPager}
            <p className="muted">Report generated {fmtDate(new Date().toISOString())}.</p>
          </div>
        </>
      )}

      {hasRole(user, 'POLICE_SUPERVISOR') && <MetersCard title="Police VLT meters" />}
    </>
  );
}
