'use client';

/**
 * Assessments (ported from the sister project's examinations workbench): who is waiting for a
 * theory or practical test, and the ledger of locked results per candidate and category with a
 * detail drawer (theory / practical cards, every attempt).
 */

import { LICENCE_CATEGORIES } from '@dms/shared';
import Link from 'next/link';
import { CSSProperties, useEffect, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { useServerPagination } from '@/components/Pagination';
import { ErrorBox, useApi } from '@/components/ui';
import { ApiError, asPage, fmtDate, Paged } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Drawer, Search } from '../admin/admin-ui';
import { Scorecard } from '../testing/scorecard';
import { AttemptBadge, OutcomeBadge } from '@/components/ExamBadges';

type Outcome = 'PASS' | 'FAIL' | 'INCOMPLETE';
type Overall = 'PENDING' | 'IN_PROGRESS' | 'PASS' | 'FAIL';

interface Driver {
  id: string;
  ndin: string;
  fullName: string;
  region?: string | null;
}

interface ResultRecord {
  id: string;
  type: 'WRITTEN' | 'PRACTICAL';
  outcome: Outcome;
  score: number | null;
  passMark: number | null;
  at: string;
  examiner: { id: string; fullName: string } | null;
  remarks: string | null;
  writtenSessionId: string | null;
}

interface Candidate {
  driver: Driver;
  category: string;
  stage: 'WRITTEN' | 'PRACTICAL';
  institution: { id: string; name: string } | null;
  trainingCompletedAt: string | null;
  attempts: number;
}

interface LedgerRow {
  driver: Driver;
  category: string;
  theory: ResultRecord | null;
  practical: ResultRecord | null;
  overallOutcome: Overall;
  attempts: { written: number; practical: number };
  allRecords: ResultRecord[];
  latestAt: string;
}

interface Stats {
  awaiting: number;
  results: number;
  today: number;
  passed: number;
  notPassed: number;
  passRate: number;
}

const notAvailable = (e: unknown) => e instanceof ApiError && e.status === 404;

function Tile({ label, value, sub, icon, tone, ratio }: { label: string; value: string | number; sub?: string; icon: IconName; tone: string; ratio?: number }) {
  return (
    <div className="db-kpi" style={{ '--tone': tone } as CSSProperties}>
      <div className="db-kpi-top">
        <span className="db-kpi-ico"><Icon name={icon} size={20} /></span>
        <span className="db-kpi-label">{label}</span>
      </div>
      <div className="db-kpi-value">{value}</div>
      {sub && <div className="db-kpi-sub">{sub}</div>}
      {ratio !== undefined && (
        <div className="db-kpi-meter" aria-hidden>
          <span style={{ width: `${Math.min(100, Math.max(0, ratio))}%` }} />
        </div>
      )}
    </div>
  );
}

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export default function AssessmentsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'awaiting' | 'ledger'>('awaiting');
  const stats = useApi<Stats>('/assessments/stats');
  const missing = notAvailable(stats.error);
  const s = stats.data;

  return (
    <>
      <h1>{t('assessments')}</h1>
      <p className="sub">
        Candidates waiting for their theory or practical test, and the ledger of locked results. Every result is recorded under the examiner’s ID and cannot be changed.
      </p>

      {missing ? (
        <div className="card empty">
          <Icon name="info" size={28} />
          <h3 style={{ margin: '8px 0 4px' }}>Assessments service not available yet</h3>
          <div className="muted">The server does not offer the assessments endpoints yet. Try again after the backend has been updated.</div>
        </div>
      ) : (
        <>
          <ErrorBox error={stats.error} />
          <div className="db-kpis">
            <Tile label="Awaiting assessment" value={s?.awaiting ?? '—'} sub="Candidates ready for a test" icon="calendar" tone="var(--accent-600)" />
            <Tile label="Results locked" value={s?.results ?? '—'} sub={s ? `${s.today} today` : undefined} icon="lock" tone="var(--brand)" />
            <Tile label="Passed" value={s?.passed ?? '—'} sub={s ? `${s.notPassed} failed / incomplete` : undefined} icon="checkCircle" tone="var(--ok)" />
            <Tile label="Pass rate" value={s ? `${Math.round(s.passRate)}%` : '—'} sub="Of all locked results" icon="chart" tone="var(--info)" ratio={s?.passRate} />
          </div>

          <nav className="tabs" role="tablist" aria-label="Assessment views">
            <button type="button" role="tab" aria-selected={tab === 'awaiting'} className={tab === 'awaiting' ? 'active' : ''} onClick={() => setTab('awaiting')}>
              <Icon name="calendar" size={16} /> Awaiting tests {s && <span className="count">{s.awaiting}</span>}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'ledger'} className={tab === 'ledger' ? 'active' : ''} onClick={() => setTab('ledger')}>
              <Icon name="lock" size={16} /> Results ledger {s && <span className="count">{s.results}</span>}
            </button>
          </nav>
          <section role="tabpanel" key={tab} className="tab-panel">
            {tab === 'awaiting' ? <AwaitingTab /> : <LedgerTab />}
          </section>
        </>
      )}
    </>
  );
}

function CategorySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Category">
      <option value="">All categories</option>
      {LICENCE_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );
}

function qs(params: Record<string, string | number | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v));
  return p.toString();
}

function AwaitingTab() {
  const pg = useServerPagination(25);
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  useEffect(() => pg.reset(), [category, dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error, loading } = useApi<Paged<Candidate> | Candidate[]>(`/assessments/candidates?${qs({ category, q: dq, page: pg.page + 1, limit: pg.take })}`);
  const page = asPage(data, pg.skip, pg.take);

  if (notAvailable(error)) return <div className="card empty">Assessments service not available yet.</div>;
  return (
    <div className="card">
      <div className="as-filters">
        <Search value={q} onChange={setQ} placeholder="Search name or NDIN" />
        <CategorySelect value={category} onChange={setCategory} />
      </div>
      <ErrorBox error={error} />
      {loading && !page && <div className="empty">Loading…</div>}
      {page && page.items.length === 0 && (
        <div className="empty">
          <b>No candidates awaiting assessment</b>
          <div className="muted">Candidates appear here automatically once they complete training.</div>
        </div>
      )}
      {page && page.items.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Category</th>
                <th>Next test</th>
                <th>Institution</th>
                <th>Training completed</th>
                <th>Attempts</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((c) => (
                <tr key={`${c.driver.id}-${c.category}-${c.stage}`}>
                  <td>
                    <Link href={`/drivers/${c.driver.id}`}>{c.driver.fullName}</Link>
                    <div className="mono muted">{c.driver.ndin}</div>
                  </td>
                  <td className="mono">{c.category}</td>
                  <td>
                    <span className={`badge ${c.stage === 'WRITTEN' ? '' : 'warn'}`}>{c.stage === 'WRITTEN' ? 'Theory' : 'Practical'}</span>
                  </td>
                  <td>{c.institution?.name ?? '—'}</td>
                  <td>{fmtDate(c.trainingCompletedAt)}</td>
                  <td>
                    {c.attempts > 0 ? <AttemptBadge attempt={c.attempts + 1} /> : <span className="muted">First attempt</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page && pg.pager(page.total, 'candidates')}
    </div>
  );
}

function LedgerTab() {
  const pg = useServerPagination(25);
  const [category, setCategory] = useState('');
  const [outcome, setOutcome] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [open, setOpen] = useState<LedgerRow | null>(null);
  const [scorecard, setScorecard] = useState<string | null>(null);
  useEffect(() => pg.reset(), [category, outcome, dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error, loading } = useApi<Paged<LedgerRow> | LedgerRow[]>(`/assessments?${qs({ category, outcome, q: dq, page: pg.page + 1, limit: pg.take })}`);
  const page = asPage(data, pg.skip, pg.take);

  if (notAvailable(error)) return <div className="card empty">Assessments service not available yet.</div>;
  return (
    <div className="card">
      {open && <AssessmentDetail row={open} onClose={() => setOpen(null)} onScorecard={setScorecard} />}
      {scorecard && <Scorecard id={scorecard} onClose={() => setScorecard(null)} />}
      <div className="as-filters">
        <Search value={q} onChange={setQ} placeholder="Search name, NDIN or category" />
        <CategorySelect value={category} onChange={setCategory} />
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome">
          <option value="">All outcomes</option>
          <option value="PASS">Passed</option>
          <option value="FAIL">Failed</option>
          <option value="IN_PROGRESS">In progress</option>
          <option value="PENDING">Pending</option>
        </select>
      </div>
      <ErrorBox error={error} />
      {loading && !page && <div className="empty">Loading…</div>}
      {page && page.items.length === 0 && (
        <div className="empty">
          <b>No locked results found</b>
          <div className="muted">Graded theory and practical results are recorded here permanently.</div>
        </div>
      )}
      {page && page.items.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Category</th>
                <th>Theory</th>
                <th>Practical</th>
                <th>Overall</th>
                <th>Latest</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {page.items.map((r) => (
                <tr key={`${r.driver.id}-${r.category}`} style={{ cursor: 'pointer' }} onClick={() => setOpen(r)}>
                  <td>
                    {r.driver.fullName}
                    <div className="mono muted">{r.driver.ndin}</div>
                  </td>
                  <td className="mono">{r.category}</td>
                  <td>
                    <ResultCell r={r.theory} attempts={r.attempts.written} />
                  </td>
                  <td>
                    <ResultCell r={r.practical} attempts={r.attempts.practical} />
                  </td>
                  <td>
                    <OutcomeBadge value={r.overallOutcome} />
                  </td>
                  <td>{fmtDate(r.latestAt)}</td>
                  <td>
                    <button
                      type="button"
                      className="secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(r);
                      }}
                    >
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page && pg.pager(page.total, 'results')}
    </div>
  );
}

function ResultCell({ r, attempts }: { r: ResultRecord | null; attempts: number }) {
  if (!r) return <span className="muted">Pending</span>;
  return (
    <div style={{ display: 'grid', gap: 3 }}>
      <span>
        <OutcomeBadge value={r.outcome} /> {r.score != null && <b>{r.score}%</b>}
      </span>
      <AttemptBadge attempt={attempts} />
    </div>
  );
}

function ScoreBar({ score, passMark, outcome }: { score: number | null; passMark: number | null; outcome: Outcome }) {
  if (score == null) return null;
  return (
    <div className={`as-score ${outcome === 'PASS' ? '' : 'fail'}`} role="img" aria-label={`Score ${score}%${passMark != null ? `, pass mark ${passMark}%` : ''}`}>
      <span style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
      {passMark != null && (
        <i className="mark" style={{ left: `${passMark}%` }}>
          <em>pass {passMark}%</em>
        </i>
      )}
    </div>
  );
}

function ResultCard({ title, r, pending, attempts, onScorecard }: { title: string; r: ResultRecord | null; pending: string; attempts: number; onScorecard: (id: string) => void }) {
  return (
    <div className="as-card">
      <div className="row-between" style={{ marginBottom: 8 }}>
        <h3>{title}</h3>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <AttemptBadge attempt={attempts} />
          {r && <OutcomeBadge value={r.outcome} />}
        </span>
      </div>
      {!r ? (
        <div className="muted">{pending}</div>
      ) : (
        <>
          {r.score != null && (
            <div style={{ fontSize: 26, fontWeight: 750 }}>
              {r.score}%<span className="muted" style={{ fontSize: 13, fontWeight: 500 }}> score</span>
            </div>
          )}
          <ScoreBar score={r.score} passMark={r.passMark} outcome={r.outcome} />
          <div className="as-meta">
            <div>
              <span>Examiner</span>
              {r.examiner?.fullName ?? (r.type === 'WRITTEN' ? 'Computer-based test' : '—')}
            </div>
            <div>
              <span>Assessment date</span>
              {fmtDate(r.at)}
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <span>Examiner remarks</span>
              {r.remarks || <i className="muted">No examiner remarks recorded.</i>}
            </div>
          </div>
          {r.writtenSessionId && (
            <button type="button" className="secondary" style={{ marginTop: 10 }} onClick={() => onScorecard(r.writtenSessionId!)}>
              Open written scorecard
            </button>
          )}
          <div className="muted" style={{ fontSize: 12, marginTop: 8, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Icon name="lock" size={12} /> Locked &amp; tamper-proof
          </div>
        </>
      )}
    </div>
  );
}

function AssessmentDetail({ row, onClose, onScorecard }: { row: LedgerRow; onClose: () => void; onScorecard: (id: string) => void }) {
  const records = [...(row.allRecords ?? [])].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  // Attempt number per type, oldest first.
  const numbered = new Map<string, number>();
  for (const type of ['WRITTEN', 'PRACTICAL'] as const) {
    records
      .filter((r) => r.type === type)
      .slice()
      .reverse()
      .forEach((r, i) => numbered.set(r.id, i + 1));
  }
  return (
    <Drawer title="Examination results" subtitle={`${row.driver.fullName} · ${row.driver.ndin} · Category ${row.category}`} onClose={onClose}>
      <div className="row-between" style={{ marginBottom: 12 }}>
        <span>
          Overall <OutcomeBadge value={row.overallOutcome} />
        </span>
        <Link href={`/drivers/${row.driver.id}`}>Driver record →</Link>
      </div>
      <div className="as-cards">
        <ResultCard title="Theory (written) test" r={row.theory} pending="Theory test has not been recorded yet." attempts={row.attempts.written} onScorecard={onScorecard} />
        <ResultCard title="Practical road test" r={row.practical} pending="Practical road test has not been recorded yet." attempts={row.attempts.practical} onScorecard={onScorecard} />
      </div>
      <h3 style={{ margin: '20px 0 10px' }}>Assessment attempts history</h3>
      {records.length === 0 ? (
        <div className="muted">No attempts recorded yet.</div>
      ) : (
        <ol className="as-timeline">
          {records.map((r) => (
            <li key={r.id} className={r.outcome}>
              <div className="row-between">
                <b>
                  {r.type === 'WRITTEN' ? 'Theory' : 'Practical'} · Attempt #{numbered.get(r.id)}
                </b>
                <OutcomeBadge value={r.outcome} />
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {fmtDate(r.at)}
                {r.score != null && ` · ${r.score}%`}
                {r.passMark != null && ` (pass ${r.passMark}%)`}
                {r.examiner && ` · ${r.examiner.fullName}`}
              </div>
              {r.remarks && <div style={{ fontSize: 13, marginTop: 2 }}>{r.remarks}</div>}
              {r.writtenSessionId && (
                <button type="button" className="secondary" style={{ padding: '3px 10px', fontSize: 12, marginTop: 4 }} onClick={() => onScorecard(r.writtenSessionId!)}>
                  View scorecard
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </Drawer>
  );
}
