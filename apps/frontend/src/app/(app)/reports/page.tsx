'use client';

import { Role } from '@dms/shared';
import { ReactNode, useMemo, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

// ─────────── Shared helpers ───────────

type Tone = '' | 'gold' | 'blue' | 'red';
type Cell = string | number | null | undefined;

const sum = (o?: Record<string, number>) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const nice = (k: string) => k.replaceAll('_', ' ').toLowerCase();

function Stat({ label, value, icon, tone = '' }: { label: string; value: number | string; icon: IconName; tone?: Tone }) {
  return (
    <div className={`card stat ${tone}`}>
      <div className="ico">
        <Icon name={icon} size={22} />
      </div>
      <div>
        <div className="label">{label}</div>
        <div className="value">{typeof value === 'number' ? value.toLocaleString() : value}</div>
      </div>
    </div>
  );
}

function Chart({ title, data, labels, tone = '', footer }: { title: string; data: Record<string, number>; labels?: string[]; tone?: Tone; footer?: string }) {
  const keys = labels ?? Object.keys(data);
  const max = Math.max(1, ...keys.map((k) => data[k] ?? 0));
  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="total">Total {sum(data).toLocaleString()}</span>
      </div>
      {keys.length === 0 ? (
        <div className="empty">No data for this period</div>
      ) : (
        <div className="bars">
          {keys.map((k) => {
            const v = data[k] ?? 0;
            return (
              <div className="bar-row" key={k} title={`${k}: ${v}`}>
                <span className="k">{nice(k)}</span>
                <div className="bar-track">
                  <div className={`bar-fill ${tone}`} style={{ width: `${(v / max) * 100}%`, minWidth: v ? 6 : 0 }} />
                </div>
                <span className="v">{v}</span>
              </div>
            );
          })}
        </div>
      )}
      {footer && <p className="muted" style={{ margin: '16px 0 0', fontSize: 13 }}>{footer}</p>}
    </div>
  );
}

/** Downloads rows as a CSV file (client-side). */
function downloadCsv(filename: string, headers: string[], rows: Cell[][]) {
  const esc = (v: Cell) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function CsvButton({ name, headers, rows }: { name: string; headers: string[]; rows: Cell[][] }) {
  return (
    <button className="secondary" disabled={!rows.length} onClick={() => downloadCsv(name, headers, rows)}>
      Export CSV
    </button>
  );
}

function Loading() {
  return (
    <div className="card" style={{ textAlign: 'center', padding: 40 }}>
      <div className="spinner" />
      <span className="muted">Loading report…</span>
    </div>
  );
}

function Period({ from, to }: { from?: string; to?: string }) {
  if (!from && !to) return null;
  return <p className="muted" style={{ marginTop: 0 }}>Reporting period: {fmtDate(from)} – {fmtDate(to)}</p>;
}

function useRange() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState({ from: '', to: '' });
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (applied.from) p.set('from', new Date(applied.from).toISOString());
    if (applied.to) p.set('to', new Date(`${applied.to}T23:59:59`).toISOString());
    const s = p.toString();
    return s ? `?${s}` : '';
  }, [applied]);
  const bar = (
    <div className="card">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ from, to });
        }}
      >
        <div className="field" style={{ maxWidth: 200 }}>
          <label>From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field" style={{ maxWidth: 200 }}>
          <label>To</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 0 }}>
          <button>Apply</button>
        </div>
        <div className="field" style={{ flex: 0 }}>
          <button type="button" className="secondary" onClick={() => { setFrom(''); setTo(''); setApplied({ from: '', to: '' }); }}>
            Default period
          </button>
        </div>
      </form>
    </div>
  );
  return { qs, bar };
}

// ─────────── Sections ───────────

const EVENT_TYPES = ['ISSUED', 'CATEGORY_ADDED', 'RENEWED', 'REPLACED', 'SUSPENDED', 'REINSTATED', 'REVOKED', 'CONVERTED', 'EXPIRED', 'PENALTY', 'RETEST_REQUIRED', 'RETEST_CLEARED'];

interface Activity {
  from: string;
  to: string;
  rows: { region: string; authority: string; counts: Record<string, number> }[];
}

function ActivitySection() {
  const { qs, bar } = useRange();
  const { data, error, loading } = useApi<Activity>(`/reports/authority-activity${qs}`);
  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const r of data?.rows ?? []) for (const e of EVENT_TYPES) t[e] = (t[e] ?? 0) + (r.counts[e] ?? 0);
    return t;
  }, [data]);
  const headers = ['Region', 'Authority', ...EVENT_TYPES, 'Total'];
  const rows: Cell[][] = (data?.rows ?? []).map((r) => [r.region, r.authority, ...EVENT_TYPES.map((e) => r.counts[e] ?? 0), sum(r.counts)]);
  return (
    <>
      {bar}
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          <div className="card-head">
            <h2>Licensing activity by region and authority</h2>
            <CsvButton name="licensing-activity" headers={headers} rows={rows.length ? [...rows, ['TOTAL', '', ...EVENT_TYPES.map((e) => totals[e] ?? 0), sum(totals)]] : []} />
          </div>
          <Period from={data.from} to={data.to} />
          {data.rows.length === 0 ? (
            <div className="empty">No licensing events in this period</div>
          ) : (
            <div className="table-wrap" style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Region</th>
                    <th>Authority</th>
                    {EVENT_TYPES.map((e) => <th key={e} style={{ textAlign: 'right' }}>{nice(e)}</th>)}
                    <th style={{ textAlign: 'right' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={`${r.region}|${r.authority}`}>
                      <td>{r.region}</td>
                      <td>{r.authority}</td>
                      {EVENT_TYPES.map((e) => <td key={e} style={{ textAlign: 'right' }} className={r.counts[e] ? '' : 'muted'}>{r.counts[e] ?? 0}</td>)}
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{sum(r.counts)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: 'var(--brand-50)', fontWeight: 700 }}>
                    <td>Total</td>
                    <td />
                    {EVENT_TYPES.map((e) => <td key={e} style={{ textAlign: 'right' }}>{totals[e] ?? 0}</td>)}
                    <td style={{ textAlign: 'right' }}>{sum(totals)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}

interface Progress {
  deadlines: { directiveEffective: string; entryDeadline: string; yearEnds: { year: number; endsAt: string }[]; conversionPeriodEnds: string; graceEnds: string };
  total: number;
  years: { year: number; endsAt: string; total: number; converted: number; pending: number; verified: number; suspicious: number; forged: number; percentConverted: number; behindSchedule: boolean }[];
  overdueInvestigations: number;
  inGrace: number;
  enteredAfterEntryDeadline: number;
}

function LegacySection() {
  const { data, error, loading } = useApi<Progress>('/legacy-licences/progress');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const d = data.deadlines;
  const milestones = [
    { label: 'Directive effective', at: d.directiveEffective },
    { label: 'Legacy licence entry deadline', at: d.entryDeadline },
    ...d.yearEnds.map((y) => ({ label: `Conversion year ${y.year} ends`, at: y.endsAt })),
    { label: 'Conversion period ends', at: d.conversionPeriodEnds },
    { label: 'Grace period ends', at: d.graceEnds },
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const headers = ['Year', 'Ends', 'Total', 'Converted', 'Pending', 'Verified', 'Suspicious', 'Forged', '% converted', 'Behind schedule'];
  const rows: Cell[][] = data.years.map((y) => [y.year, fmtDate(y.endsAt), y.total, y.converted, y.pending, y.verified, y.suspicious, y.forged, y.percentConverted, y.behindSchedule ? 'YES' : 'no']);
  return (
    <>
      <div className="grid cols-4">
        <Stat icon="history" label="Legacy licences entered" value={data.total} />
        <Stat icon="alert" tone="red" label="Overdue investigations" value={data.overdueInvestigations} />
        <Stat icon="calendar" tone="gold" label="In grace period" value={data.inGrace} />
        <Stat icon="x" tone="blue" label="Entered after deadline" value={data.enteredAfterEntryDeadline} />
      </div>
      <div className="grid cols-2">
        <div className="card">
          <h2>Legal deadlines</h2>
          <ul className="timeline">
            {milestones.map((m) => {
              const past = new Date(m.at).getTime() < Date.now();
              return (
                <li key={m.label}>
                  <strong>{m.label}</strong>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {fmtDate(m.at)} {past ? <span className="badge">passed</span> : <span className="badge ok">upcoming</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Conversion progress by schedule year</h2>
            <CsvButton name="legacy-conversion-progress" headers={headers} rows={rows} />
          </div>
          <div className="bars" style={{ gap: 20 }}>
            {data.years.map((y) => (
              <div key={y.year}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                  <span>
                    <strong>Year {y.year}</strong> <span className="muted">· ends {fmtDate(y.endsAt)}</span> {y.behindSchedule && <span className="badge bad">Behind schedule</span>}
                  </span>
                  <strong style={{ color: y.behindSchedule ? 'var(--bad)' : undefined }}>{y.percentConverted}%</strong>
                </div>
                <div className="bar-track" style={{ height: 14 }}>
                  <div className={`bar-fill ${y.behindSchedule ? 'red' : ''}`} style={{ width: `${y.percentConverted}%`, minWidth: y.converted ? 6 : 0 }} />
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {y.converted}/{y.total} converted · {y.pending} pending · {y.verified} verified · {y.suspicious} suspicious · {y.forged} forged
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

interface TintReport {
  from: string;
  to: string;
  issuedByType: Record<string, number>;
  issuedByRegion: Record<string, number>;
  applicationsByStatus: Record<string, number>;
  activeNowByType: Record<string, number>;
  terminatedByReason: Record<string, number>;
  violationsBySanctionStep: Record<string, number>;
  vltMeasurements: { total: number; failed: number };
  paperPermitsMigrated: number;
}

function TintSection() {
  const { qs, bar } = useRange();
  const { data, error, loading } = useApi<TintReport>(`/reports/tint-six-monthly${qs}`);
  const failRate = data && data.vltMeasurements.total ? Math.round((data.vltMeasurements.failed / data.vltMeasurements.total) * 100) : 0;
  const csvRows: Cell[][] = data
    ? (
        [
          ['Issued by type', data.issuedByType],
          ['Issued by region', data.issuedByRegion],
          ['Applications by status', data.applicationsByStatus],
          ['Active now by type', data.activeNowByType],
          ['Terminated by reason', data.terminatedByReason],
          ['Violations by sanction step', data.violationsBySanctionStep],
        ] as [string, Record<string, number>][]
      ).flatMap(([section, m]) => Object.entries(m).map(([k, v]) => [section, k, v] as Cell[]))
        .concat([
          ['VLT measurements', 'total', data.vltMeasurements.total],
          ['VLT measurements', 'failed', data.vltMeasurements.failed],
          ['Paper permits migrated', 'total', data.paperPermitsMigrated],
        ])
    : [];
  return (
    <>
      {bar}
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="card-head">
            <Period from={data.from} to={data.to} />
            <CsvButton name="tint-six-monthly" headers={['Section', 'Key', 'Count']} rows={csvRows} />
          </div>
          <div className="grid cols-4">
            <Stat icon="shield" tone="gold" label="Permits issued" value={sum(data.issuedByType)} />
            <Stat icon="car" label="Active permits now" value={sum(data.activeNowByType)} />
            <Stat icon="sun" tone="blue" label="VLT measurements" value={`${data.vltMeasurements.total.toLocaleString()} · ${failRate}% fail`} />
            <Stat icon="alert" tone="red" label="Violations" value={sum(data.violationsBySanctionStep)} />
          </div>
          <div className="grid cols-2">
            <Chart title="Permits issued by type" tone="gold" data={data.issuedByType} />
            <Chart title="Permits issued by region" data={data.issuedByRegion} />
            <Chart title="Applications by status" tone="blue" data={data.applicationsByStatus} />
            <Chart title="Active permits now by type" tone="gold" data={data.activeNowByType} footer={`Paper permits migrated in period: ${data.paperPermitsMigrated}`} />
            <Chart title="Terminations by reason" tone="red" data={data.terminatedByReason} />
            <Chart title="Violations by sanction step" tone="red" data={data.violationsBySanctionStep} footer={`Failed VLT measurements: ${data.vltMeasurements.failed} of ${data.vltMeasurements.total}`} />
          </div>
        </>
      )}
    </>
  );
}

interface SpecialCase {
  applicationNumber: string;
  permitNumber?: string | null;
  status: string;
  region?: string | null;
  justification?: string | null;
  decidedById?: string | null;
  decisionReason?: string | null;
  decidedAt?: string | null;
  decisionSignature?: string | null;
  vehicle?: { plateNumber: string; ownerName: string } | null;
  holder?: { fullName: string; ndin: string } | null;
}

function SpecialSection() {
  const { qs, bar } = useRange();
  const { data, error, loading } = useApi<SpecialCase[]>(`/reports/special-cases${qs}`);
  const headers = ['Application', 'Permit', 'Status', 'Region', 'Vehicle', 'Owner', 'Holder', 'NDIN', 'Justification', 'Decided by', 'Decision reason', 'Decided at', 'Signature'];
  const rows: Cell[][] = (data ?? []).map((r) => [r.applicationNumber, r.permitNumber, r.status, r.region, r.vehicle?.plateNumber, r.vehicle?.ownerName, r.holder?.fullName, r.holder?.ndin, r.justification, r.decidedById, r.decisionReason, fmtDate(r.decidedAt), r.decisionSignature]);
  return (
    <>
      {bar}
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          <div className="card-head">
            <h2>Special-case tint permits — quarterly audit</h2>
            <CsvButton name="special-cases" headers={headers} rows={rows} />
          </div>
          {data.length === 0 ? (
            <div className="empty">No special-case decisions in this period</div>
          ) : (
            <div className="table-wrap" style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr><th>Application / permit</th><th>Status</th><th>Region</th><th>Vehicle</th><th>Holder</th><th>Justification</th><th>Decision</th><th>Signature</th></tr>
                </thead>
                <tbody>
                  {data.map((r) => (
                    <tr key={r.applicationNumber}>
                      <td><span className="mono">{r.applicationNumber}</span>{r.permitNumber && <div className="muted mono">{r.permitNumber}</div>}</td>
                      <td><Badge value={r.status} /></td>
                      <td>{r.region ?? '—'}</td>
                      <td><span className="mono">{r.vehicle?.plateNumber ?? '—'}</span><div className="muted">{r.vehicle?.ownerName}</div></td>
                      <td>{r.holder?.fullName ?? '—'}<div className="muted mono">{r.holder?.ndin}</div></td>
                      <td style={{ maxWidth: 260 }}>{r.justification ?? '—'}</td>
                      <td style={{ maxWidth: 240 }}>
                        {r.decisionReason ?? '—'}
                        <div className="muted">{fmtDate(r.decidedAt)} · by <span className="mono">{r.decidedById?.slice(0, 8) ?? '—'}</span></div>
                      </td>
                      <td className="mono muted" title={r.decisionSignature ?? ''}>{r.decisionSignature ? `${r.decisionSignature.slice(0, 16)}…` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}

interface DataQuality {
  generatedAt: string;
  possibleDuplicates: { fullName: string; dateOfBirth: string; count: number; ndins: string[] }[];
  manualIdentityExceptions: number;
  driversWithoutPhone: number;
  driversWithoutRegion: number;
  overdueLegacyInvestigations: { id: string; legacyNumber: string; region?: string | null; investigationDueAt: string }[];
  overdueTintApplications: { id: string; applicationNumber: string; status: string; region?: string | null; dueAt: string }[];
  activeLicencesWithoutValidCategory: number;
  vehiclesNotSyncedIn90Days: number;
}

function DataQualitySection() {
  const { data, error, loading, reload } = useApi<DataQuality>('/reports/data-quality');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const dupHeaders = ['Full name', 'Date of birth', 'Records', 'NDINs'];
  const dupRows: Cell[][] = data.possibleDuplicates.map((g) => [g.fullName, fmtDate(g.dateOfBirth), g.count, g.ndins.join(' ')]);
  return (
    <>
      <div className="card-head">
        <p className="muted" style={{ margin: 0 }}>Generated {new Date(data.generatedAt).toLocaleString()}</p>
        <button className="secondary" onClick={reload} disabled={loading}>Refresh</button>
      </div>
      <div className="grid cols-4">
        <Stat icon="users" tone="red" label="Possible duplicate groups" value={data.possibleDuplicates.length} />
        <Stat icon="fingerprint" tone="gold" label="Manual identity exceptions" value={data.manualIdentityExceptions} />
        <Stat icon="mail" tone="blue" label="Drivers without phone" value={data.driversWithoutPhone} />
        <Stat icon="globe" tone="blue" label="Drivers without region" value={data.driversWithoutRegion} />
        <Stat icon="history" tone="red" label="Overdue legacy investigations" value={data.overdueLegacyInvestigations.length} />
        <Stat icon="calendar" tone="red" label="Overdue tint applications" value={data.overdueTintApplications.length} />
        <Stat icon="card" tone="gold" label="Active licences w/o valid category" value={data.activeLicencesWithoutValidCategory} />
        <Stat icon="car" label="Vehicles not synced in 90 days" value={data.vehiclesNotSyncedIn90Days} />
      </div>
      <div className="card">
        <div className="card-head">
          <h2>Possible duplicate driver records</h2>
          <CsvButton name="possible-duplicates" headers={dupHeaders} rows={dupRows} />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>Same name and date of birth. Review each group on the Drivers page (search by NDIN) and merge where appropriate.</p>
        {data.possibleDuplicates.length === 0 ? (
          <div className="empty">No possible duplicates found</div>
        ) : (
          <table>
            <thead><tr><th>Full name</th><th>Date of birth</th><th>Records</th><th>NDINs</th></tr></thead>
            <tbody>
              {data.possibleDuplicates.map((g) => (
                <tr key={`${g.fullName}|${g.dateOfBirth}`}>
                  <td style={{ textTransform: 'capitalize' }}>{g.fullName}</td>
                  <td>{fmtDate(g.dateOfBirth)}</td>
                  <td><span className="badge warn">{g.count}</span></td>
                  <td>{g.ndins.map((n) => <a key={n} href={`/drivers?q=${encodeURIComponent(n)}`} className="mono" style={{ marginRight: 10 }}>{n}</a>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="grid cols-2">
        <div className="card">
          <div className="card-head">
            <h2>Overdue legacy investigations</h2>
            <CsvButton name="overdue-legacy-investigations" headers={['Legacy number', 'Region', 'Due']} rows={data.overdueLegacyInvestigations.map((r) => [r.legacyNumber, r.region, fmtDate(r.investigationDueAt)])} />
          </div>
          {data.overdueLegacyInvestigations.length === 0 ? (
            <div className="empty">None overdue</div>
          ) : (
            <table>
              <thead><tr><th>Legacy number</th><th>Region</th><th>Due</th></tr></thead>
              <tbody>{data.overdueLegacyInvestigations.map((r) => <tr key={r.id}><td className="mono">{r.legacyNumber}</td><td>{r.region ?? '—'}</td><td style={{ color: 'var(--bad)' }}>{fmtDate(r.investigationDueAt)}</td></tr>)}</tbody>
            </table>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Overdue tint applications</h2>
            <CsvButton name="overdue-tint-applications" headers={['Application', 'Status', 'Region', 'Due']} rows={data.overdueTintApplications.map((r) => [r.applicationNumber, r.status, r.region, fmtDate(r.dueAt)])} />
          </div>
          {data.overdueTintApplications.length === 0 ? (
            <div className="empty">None overdue</div>
          ) : (
            <table>
              <thead><tr><th>Application</th><th>Status</th><th>Region</th><th>Due</th></tr></thead>
              <tbody>{data.overdueTintApplications.map((r) => <tr key={r.id}><td className="mono">{r.applicationNumber}</td><td><Badge value={r.status} /></td><td>{r.region ?? '—'}</td><td style={{ color: 'var(--bad)' }}>{fmtDate(r.dueAt)}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

interface AlertRow {
  type: string;
  last30Days: number;
  threshold: number;
  alert: boolean;
  byRegion: Record<string, number>;
}

function AlertsSection() {
  const { data, error, loading, reload } = useApi<AlertRow[]>('/reports/alerts');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  return (
    <>
      <div className="card-head">
        <p className="muted" style={{ margin: 0 }}>Unusual volumes of medical or special-case tint applications over the last 30 days (§9).</p>
        <div className="row">
          <CsvButton name="volume-alerts" headers={['Type', 'Last 30 days', 'Threshold', 'Alert']} rows={data.map((a) => [a.type, a.last30Days, a.threshold, a.alert ? 'YES' : 'no'])} />
          <button className="secondary" onClick={reload} disabled={loading}>Refresh</button>
        </div>
      </div>
      {data.length === 0 && <div className="card empty">No alert rules configured</div>}
      <div className="grid cols-2">
        {data.map((a) => (
          <div key={a.type} className="card" style={a.alert ? { borderColor: 'var(--bad)', boxShadow: '0 0 0 3px var(--bad-bg)' } : undefined}>
            <div className="card-head">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, color: a.alert ? 'var(--bad)' : undefined }}>
                <Icon name={a.alert ? 'alert' : 'check'} /> {nice(a.type)} applications
              </h2>
              {a.alert ? <span className="badge bad">Alert</span> : <span className="badge ok">Normal</span>}
            </div>
            <div style={{ fontSize: 34, fontWeight: 750, color: a.alert ? 'var(--bad)' : undefined }}>
              {a.last30Days} <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>in 30 days · threshold {a.threshold}</span>
            </div>
            <div className="bar-track" style={{ margin: '12px 0 16px' }}>
              <div className={`bar-fill ${a.alert ? 'red' : ''}`} style={{ width: `${Math.min(100, (a.last30Days / Math.max(1, a.threshold)) * 100)}%` }} />
            </div>
            {Object.keys(a.byRegion).length === 0 ? (
              <div className="empty">No applications</div>
            ) : (
              <div className="bars">
                {Object.entries(a.byRegion).map(([r, n]) => {
                  const max = Math.max(1, ...Object.values(a.byRegion));
                  return (
                    <div className="bar-row" key={r}>
                      <span className="k">{r}</span>
                      <div className="bar-track"><div className={`bar-fill ${a.alert ? 'red' : 'gold'}`} style={{ width: `${(n / max) * 100}%`, minWidth: n ? 6 : 0 }} /></div>
                      <span className="v">{n}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

// ─────────── Page ───────────

const NATIONAL: Role[] = ['MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER'];
const REGIONAL: Role[] = ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'REGIONAL_SCREENER', 'REGIONAL_SUPERVISOR'];

/** M7: read-only audit trail, filterable by record. */
function AuditSection() {
  const [entity, setEntity] = useState('');
  const [entityId, setEntityId] = useState('');
  const q = new URLSearchParams({ take: '200', ...(entity ? { entity } : {}), ...(entityId ? { entityId } : {}) });
  const audit = useApi<any[]>(`/admin/audit?${q}`);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Audit trail</h2>
        <button
          className="secondary"
          onClick={() => downloadCsv('audit-trail', ['When', 'Role', 'Actor', 'Action', 'Entity', 'Record'], (audit.data ?? []).map((a) => [a.at, a.role, a.actorId, a.action, a.entity, a.entityId]))}
        >
          Export CSV
        </button>
      </div>
      <div className="row">
        <input placeholder="Entity (e.g. Licence, TintPermit)" value={entity} onChange={(e) => setEntity(e.target.value)} />
        <input placeholder="Record id" value={entityId} onChange={(e) => setEntityId(e.target.value)} />
      </div>
      <ErrorBox error={audit.error} />
      {audit.data?.length === 0 && <div className="empty">No audit entries match.</div>}
      {!!audit.data?.length && (
        <table>
          <thead><tr><th>When</th><th>Role</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>
            {audit.data.map((a) => (
              <tr key={a.id}><td>{new Date(a.at).toLocaleString()}</td><td>{a.role ?? 'public'}</td><td className="mono">{a.action}</td><td>{a.entity} <span className="mono muted">{a.entityId}</span></td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">Read-only. Entries cannot be edited or deleted by any role.</p>
    </div>
  );
}

const TABS: { key: string; label: string; icon: IconName; roles: Role[]; render: () => ReactNode }[] = [
  { key: 'activity', label: 'Licensing activity', icon: 'card', roles: [...NATIONAL, ...REGIONAL, 'LICENSING_SUPERVISOR', 'ANALYST', 'AUDITOR'], render: () => <ActivitySection /> },
  { key: 'legacy', label: 'Legacy conversion', icon: 'history', roles: ['MOL_REVIEWER', 'LICENSING_OFFICER'], render: () => <LegacySection /> },
  { key: 'tint', label: 'Tint six-monthly', icon: 'sun', roles: [...NATIONAL, 'ANALYST', 'AUDITOR'], render: () => <TintSection /> },
  { key: 'special', label: 'Special cases', icon: 'shield', roles: [...NATIONAL, 'ANALYST', 'AUDITOR'], render: () => <SpecialSection /> },
  { key: 'quality', label: 'Data quality', icon: 'check', roles: ['MOL_REVIEWER', 'LICENSING_SUPERVISOR', 'ANALYST'], render: () => <DataQualitySection /> },
  { key: 'alerts', label: 'Alerts', icon: 'alert', roles: [...NATIONAL, 'ANALYST', 'AUDITOR'], render: () => <AlertsSection /> },
  { key: 'audit', label: 'Audit trail', icon: 'history', roles: ['AUDITOR'], render: () => <AuditSection /> },
];

export default function ReportsPage() {
  const { user } = useAuth();
  const tabs = TABS.filter((t) => hasRole(user, ...t.roles));
  const [active, setActive] = useState<string | null>(null);
  const current = tabs.find((t) => t.key === active) ?? tabs[0];

  return (
    <>
      <div className="card-head" style={{ alignItems: 'flex-start' }}>
        <div>
          <h1>National reports</h1>
          <p className="sub">
            {user && (REGIONAL as string[]).includes(user.role) ? `Regional view${user.region ? ` · ${user.region}` : ''}` : 'National view'} · generated {new Date().toLocaleDateString()}
          </p>
        </div>
        <button className="secondary" onClick={() => window.print()}>
          Print
        </button>
      </div>

      {tabs.length === 0 ? (
        <div className="card empty">Your role does not have access to national reports.</div>
      ) : (
        <>
          <div className="row" style={{ gap: 8, marginBottom: 20 }}>
            {tabs.map((t) => (
              <button key={t.key} className={current?.key === t.key ? '' : 'secondary'} onClick={() => setActive(t.key)}>
                <Icon name={t.icon} size={16} /> {t.label}
              </button>
            ))}
          </div>
          {current && <div key={current.key}>{current.render()}</div>}
        </>
      )}
    </>
  );
}
