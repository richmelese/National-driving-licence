'use client';

import { Role } from '@dms/shared';
import { ReactNode, useMemo, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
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
  const long = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '…');
  return (
    <p className="rp-showing">
      Showing figures for <b>{long(from)}</b> to <b>{long(to)}</b>
    </p>
  );
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

const PRESETS: { key: string; label: string; range?: () => { from: string; to: string } }[] = [
  { key: 'default', label: 'Last 3 months' },
  { key: '30d', label: 'Last 30 days', range: () => ({ from: iso(new Date(Date.now() - 30 * 864e5)), to: iso(new Date()) }) },
  { key: 'ytd', label: 'This year', range: () => ({ from: `${new Date().getFullYear()}-01-01`, to: iso(new Date()) }) },
  { key: '12m', label: 'Last 12 months', range: () => ({ from: iso(new Date(Date.now() - 365 * 864e5)), to: iso(new Date()) }) },
  { key: 'custom', label: 'Custom dates' },
];

/** Reporting-period picker: one-click presets, or custom dates. */
function useRange() {
  const [preset, setPreset] = useState('default');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState({ from: '', to: '' });
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (applied.from) p.set('from', new Date(applied.from).toISOString());
    if (applied.to) p.set('to', new Date(`${applied.to}T23:59:59`).toISOString());
    const q = p.toString();
    return q ? `?${q}` : '';
  }, [applied]);
  const choose = (k: string) => {
    setPreset(k);
    const p = PRESETS.find((x) => x.key === k);
    if (k === 'custom') return;
    const r = p?.range?.() ?? { from: '', to: '' };
    setFrom(r.from);
    setTo(r.to);
    setApplied(r);
  };
  const bar = (
    <div className="card rp-period">
      <div className="rp-period-label">
        <Icon name="calendar" size={18} />
        <div>
          <strong>Reporting period</strong>
          <span className="muted">Choose the dates the figures below should cover</span>
        </div>
      </div>
      <div className="rp-presets" role="group" aria-label="Reporting period">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" className={preset === p.key ? 'on' : ''} aria-pressed={preset === p.key} onClick={() => choose(p.key)}>
            {p.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <form
          className="rp-custom"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied({ from, to });
          }}
        >
          <label>
            From
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button disabled={!from && !to}>Show figures</button>
        </form>
      )}
    </div>
  );
  return { qs, bar };
}

// ─────────── Sections ───────────

/** Licence events, grouped the way a reader thinks about them, with a plain-language meaning for each. */
const EVENT_GROUPS: { key: string; label: string; about: string; tone: Tone; icon: IconName; events: { type: string; label: string; help: string }[] }[] = [
  {
    key: 'new',
    label: 'New licences',
    about: 'Drivers entering the national register or gaining new vehicle categories.',
    tone: '',
    icon: 'card',
    events: [
      { type: 'ISSUED', label: 'Issued', help: 'First national licence card issued to a driver' },
      { type: 'CATEGORY_ADDED', label: 'Category added', help: 'An extra vehicle category added to an existing licence' },
      { type: 'CONVERTED', label: 'Legacy converted', help: 'An old regional or paper licence replaced by the national licence' },
    ],
  },
  {
    key: 'card',
    label: 'Card services',
    about: 'The routine life of cards already in circulation.',
    tone: 'gold',
    icon: 'history',
    events: [
      { type: 'RENEWED', label: 'Renewed', help: 'Validity extended at the end of its term' },
      { type: 'REPLACED', label: 'Replaced', help: 'Lost, stolen or damaged card reprinted' },
      { type: 'EXPIRED', label: 'Expired', help: 'Validity ended without renewal' },
    ],
  },
  {
    key: 'enf',
    label: 'Enforcement',
    about: 'Actions that follow traffic offences, from penalty points to revocation.',
    tone: 'red',
    icon: 'penalty',
    events: [
      { type: 'PENALTY', label: 'Penalty points', help: 'Demerit points recorded against a licence' },
      { type: 'SUSPENDED', label: 'Suspended', help: 'Licence temporarily withdrawn' },
      { type: 'REINSTATED', label: 'Reinstated', help: 'Suspension ended; licence valid again' },
      { type: 'REVOKED', label: 'Revoked', help: 'Licence cancelled' },
      { type: 'RETEST_REQUIRED', label: 'Retest ordered', help: 'Driver must pass the driving test again' },
      { type: 'RETEST_CLEARED', label: 'Retest passed', help: 'Driver passed the ordered retest' },
    ],
  },
];
const EVENT_TYPES = EVENT_GROUPS.flatMap((g) => g.events.map((e) => e.type));
const EVENT_LABEL = Object.fromEntries(EVENT_GROUPS.flatMap((g) => g.events.map((e) => [e.type, e.label])));
const groupTotal = (counts: Record<string, number>, key: string) =>
  EVENT_GROUPS.find((g) => g.key === key)!.events.reduce((a, e) => a + (counts[e.type] ?? 0), 0);
const pct = (v: number, of: number) => (of ? `${Math.round((v / of) * 100)}%` : '0%');

interface Activity {
  from: string;
  to: string;
  rows: { region: string; authority: string; counts: Record<string, number> }[];
}

function ActivitySection() {
  const { qs, bar } = useRange();
  const [view, setView] = useState<'summary' | 'table'>('summary');
  const { data, error, loading } = useApi<Activity>(`/reports/authority-activity${qs}`);
  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const r of data?.rows ?? []) for (const e of EVENT_TYPES) t[e] = (t[e] ?? 0) + (r.counts[e] ?? 0);
    return t;
  }, [data]);
  const sorted = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => sum(b.counts) - sum(a.counts)), [data]);
  const page = usePagination(sorted, { label: 'authorities' });
  const grand = sum(totals);
  const headers = ['Region', 'Authority', ...EVENT_TYPES.map((e) => EVENT_LABEL[e]!), 'Total'];
  const rows: Cell[][] = sorted.map((r) => [r.region, r.authority, ...EVENT_TYPES.map((e) => r.counts[e] ?? 0), sum(r.counts)]);
  const maxAuthority = Math.max(1, ...sorted.map((r) => sum(r.counts)));

  return (
    <>
      {bar}
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <Period from={data.from} to={data.to} />

          <div className="grid cols-4">
            <Stat label="All licence events" value={grand} icon="zap" />
            <Stat label="New licences issued" value={totals.ISSUED ?? 0} icon="card" tone="blue" />
            <Stat label="Card services" value={groupTotal(totals, 'card')} icon="history" tone="gold" />
            <Stat label="Enforcement actions" value={groupTotal(totals, 'enf')} icon="penalty" tone="red" />
          </div>

          {grand === 0 ? (
            <div className="card empty" style={{ marginTop: 20 }}>No licensing events in this period. Try a longer period above.</div>
          ) : (
            <>
              <div className="grid cols-3">
                {EVENT_GROUPS.map((g) => {
                  const gt = groupTotal(totals, g.key);
                  const max = Math.max(1, ...g.events.map((e) => totals[e.type] ?? 0));
                  return (
                    <div className={`card rp-group ${g.tone}`} key={g.key}>
                      <div className="rp-group-head">
                        <span className={`rp-dot ${g.tone}`}><Icon name={g.icon} size={16} /></span>
                        <div>
                          <h3>{g.label}</h3>
                          <p>{g.about}</p>
                        </div>
                        <div className="rp-group-total">
                          <b>{gt.toLocaleString()}</b>
                          <span>{pct(gt, grand)} of all</span>
                        </div>
                      </div>
                      <div className="bars">
                        {g.events.map((e) => {
                          const v = totals[e.type] ?? 0;
                          return (
                            <div className="bar-row rp-bar" key={e.type} title={e.help}>
                              <span className="k">
                                {e.label}
                                <small>{e.help}</small>
                              </span>
                              <div className="bar-track">
                                <div className={`bar-fill ${g.tone}`} style={{ width: `${(v / max) * 100}%`, minWidth: v ? 6 : 0 }} />
                              </div>
                              <span className={`v${v ? '' : ' muted'}`}>{v.toLocaleString()}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="card" style={{ marginTop: 20 }}>
                <div className="card-head rp-head">
                  <div>
                    <h2>By licensing authority</h2>
                    <p className="muted">Which offices did the work. Busiest first.</p>
                  </div>
                  <div className="rp-actions">
                    <div className="rp-presets small" role="group" aria-label="View">
                      <button type="button" className={view === 'summary' ? 'on' : ''} onClick={() => setView('summary')}>Summary</button>
                      <button type="button" className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>Full table</button>
                    </div>
                    <CsvButton name="licensing-activity" headers={headers} rows={rows.length ? [...rows, ['TOTAL', '', ...EVENT_TYPES.map((e) => totals[e] ?? 0), grand]] : []} />
                  </div>
                </div>

                {view === 'summary' ? (
                  <>
                    <div className="rp-legend">
                      {EVENT_GROUPS.map((g) => (
                        <span key={g.key}><i className={`rp-swatch ${g.tone}`} />{g.label}</span>
                      ))}
                    </div>
                    <ul className="rp-authorities">
                      {page.rows.map((r) => {
                        const t = sum(r.counts);
                        return (
                          <li key={`${r.region}|${r.authority}`}>
                            <div className="rp-auth-name">
                              <strong>{r.authority}</strong>
                              <span className="muted">{r.region}</span>
                            </div>
                            <div className="rp-stack" style={{ width: `${Math.max(8, (t / maxAuthority) * 100)}%` }}>
                              {EVENT_GROUPS.map((g) => {
                                const v = groupTotal(r.counts, g.key);
                                return v ? <span key={g.key} className={g.tone} style={{ flexGrow: v }} title={`${g.label}: ${v}`} /> : null;
                              })}
                            </div>
                            <div className="rp-auth-nums">
                              {EVENT_GROUPS.map((g) => (
                                <span key={g.key} title={g.label}><i className={`rp-swatch ${g.tone}`} />{groupTotal(r.counts, g.key)}</span>
                              ))}
                              <b>{t.toLocaleString()}</b>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                ) : (
                  <div className="table-wrap rp-table-wrap">
                    <table className="rp-table">
                      <thead>
                        <tr className="rp-groups">
                          <th colSpan={2} />
                          {EVENT_GROUPS.map((g) => <th key={g.key} colSpan={g.events.length} className={g.tone}>{g.label}</th>)}
                          <th />
                        </tr>
                        <tr>
                          <th className="sticky">Authority</th>
                          <th>Region</th>
                          {EVENT_GROUPS.flatMap((g) => g.events.map((e) => <th key={e.type} className="num" title={e.help}>{e.label}</th>))}
                          <th className="num">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {page.rows.map((r) => (
                          <tr key={`${r.region}|${r.authority}`}>
                            <td className="sticky"><strong>{r.authority}</strong></td>
                            <td>{r.region}</td>
                            {EVENT_TYPES.map((e) => <td key={e} className={`num${r.counts[e] ? '' : ' muted'}`}>{r.counts[e] ?? 0}</td>)}
                            <td className="num"><b>{sum(r.counts)}</b></td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td className="sticky">All authorities</td>
                          <td />
                          {EVENT_TYPES.map((e) => <td key={e} className="num">{totals[e] ?? 0}</td>)}
                          <td className="num">{grand}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
                {page.pager}
              </div>
            </>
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
  const sp = usePagination(data, { label: 'cases' });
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
                  {sp.rows.map((r) => (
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
              {sp.pager}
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
  const dup = usePagination(data?.possibleDuplicates, { label: 'groups' });
  const odLegacy = usePagination(data?.overdueLegacyInvestigations, { label: 'investigations' });
  const odTint = usePagination(data?.overdueTintApplications, { label: 'applications' });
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
              {dup.rows.map((g) => (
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
        {dup.pager}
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
              <tbody>{odLegacy.rows.map((r) => <tr key={r.id}><td className="mono">{r.legacyNumber}</td><td>{r.region ?? '—'}</td><td style={{ color: 'var(--bad)' }}>{fmtDate(r.investigationDueAt)}</td></tr>)}</tbody>
            </table>
          )}
          {odLegacy.pager}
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
              <tbody>{odTint.rows.map((r) => <tr key={r.id}><td className="mono">{r.applicationNumber}</td><td><Badge value={r.status} /></td><td>{r.region ?? '—'}</td><td style={{ color: 'var(--bad)' }}>{fmtDate(r.dueAt)}</td></tr>)}</tbody>
            </table>
          )}
          {odTint.pager}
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
  const au = usePagination(audit.data, { label: 'entries' });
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
            {au.rows.map((a) => (
              <tr key={a.id}><td>{new Date(a.at).toLocaleString()}</td><td>{a.role ?? 'public'}</td><td className="mono">{a.action}</td><td>{a.entity} <span className="mono muted">{a.entityId}</span></td></tr>
            ))}
          </tbody>
        </table>
      )}
      {au.pager}
      <p className="muted">Read-only. Entries cannot be edited or deleted by any role.</p>
    </div>
  );
}

/** One plain-language line per tab, shown under the tab bar. */
const ABOUT: Record<string, string> = {
  activity: 'Every change to a driving licence (issue, renewal, suspension and so on) is recorded as an event. This report counts those events per licensing authority, so you can compare workload between regions and spot unusual enforcement.',
  legacy: 'Progress converting old regional and paper licences to the national licence, against the deadlines in the directive.',
  tint: 'The six-monthly return on window-tint permits: applications, decisions and permits in force.',
  special: 'Diplomatic, foreign and other special-case licences handled in the period.',
  quality: 'Records that need attention: possible duplicate people, missing data and identity checks still open.',
  alerts: 'Automatic warnings when a figure crosses its threshold, so problems are seen early.',
  audit: 'Who did what, and when. Every change in the system is logged here and cannot be edited.',
};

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
          <nav className="tabs" role="tablist" aria-label="Report sections">
            {tabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={current?.key === t.key} className={current?.key === t.key ? 'active' : ''} onClick={() => setActive(t.key)}>
                <Icon name={t.icon} size={16} /> {t.label}
              </button>
            ))}
          </nav>
          {current && (
            <section role="tabpanel" key={current.key} className="tab-panel">
              {ABOUT[current.key] && (
                <div className="rp-about">
                  <Icon name="info" size={18} />
                  <p>{ABOUT[current.key]}</p>
                </div>
              )}
              {current.render()}
            </section>
          )}
        </>
      )}
    </>
  );
}
