'use client';

import { WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/Icons';
import { AttemptBadge } from '@/components/ExamBadges';
import { usePagination, useServerPagination } from '@/components/Pagination';
import { ErrorBox, Field, useAction, useApi } from '@/components/ui';
import { api, asPage, fmtDate, Paged } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { ExamKiosk, KioskSession } from './kiosk';
import { AttemptHistory, Scorecard } from './scorecard';

export default function TestingPage() {
  const { user } = useAuth();
  const isInvigilator = hasRole(user, 'INVIGILATOR');
  const isExaminer = hasRole(user, 'EXAMINER');
  const isBankUser = hasRole(user, 'QUESTION_AUTHOR', 'QUESTION_REVIEWER', 'MASTER_DATA_MANAGER', 'MOL_REVIEWER');
  const canSeeSessions = hasRole(user, 'EXAMINER', 'INVIGILATOR', 'TEST_CENTRE_MANAGER', 'LICENSING_OFFICER', 'MOL_REVIEWER');

  return (
    <>
      <h1>Written tests (CBT)</h1>
      <p className="sub">
        Computer-based theory tests drawn from the approved national question bank according to the category blueprint, in the language of the session. Scores are recorded
        automatically — manual entry of written scores is rejected by the system; the CBT is the only path. Default pass mark: {WRITTEN_TEST_PASS_MARK}%.
      </p>
      {isInvigilator && <InvigilatorConsole />}
      {!isInvigilator && isExaminer && (
        <div className="alert">
          Scheduled written tests are started and supervised by the invigilator after the identity check. Practical tests assigned to you are under{' '}
          <Link href="/test-centre">Test centre → My practical tests</Link>.
        </div>
      )}
      {!isInvigilator && canSeeSessions && <SessionList />}
      {isBankUser && (
        <div className="card">
          <div className="card-head">
            <h2>National question bank</h2>
            <Icon name="book" />
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Questions, translations, review, blueprints and item statistics are managed in the question bank.
          </p>
          <Link href="/question-bank">
            <button type="button">Open the question bank</button>
          </Link>
        </div>
      )}
      {!isInvigilator && !isBankUser && !canSeeSessions && <div className="card empty">Your role has no access to written testing.</div>}
    </>
  );
}

// ───────────────────────── Invigilator console (L7) ─────────────────────────

interface CentreSession {
  id: string;
  type: string;
  category: string | null;
  startsAt: string;
  room: string | null;
  language: string;
  status: string;
}

interface CentreBooking {
  id: string;
  driverId?: string;
  category: string;
  status: string;
  writtenSessionId: string | null;
  attemptNumber?: number | null;
  driver: { ndin: string; fullName: string } | null;
  result?: { score: number; passed: boolean } | null;
  written?: { submittedAt: string | null; expiresAt?: string | null; status?: string | null } | null;
}

interface Identified {
  booking: { id: string; status: string; category: string; writtenSessionId: string | null };
  driver: { id: string; ndin: string; fullName: string; fullNameAm?: string | null; dateOfBirth?: string; faydaLast4?: string | null };
  matchedBy: 'NDIN' | 'FAYDA';
  /** Newer servers: whether the candidate may sit the test now, and why not. */
  eligibility?: { eligible: boolean; reason?: string | null } | null;
  ineligibleReason?: string | null;
}

/** Whole minutes left on an in-progress written test, or null. */
function minutesLeft(b: CentreBooking): number | null {
  if (!b.written?.expiresAt || b.written.submittedAt || (b.written.status && b.written.status !== 'IN_PROGRESS')) return null;
  return Math.max(0, Math.ceil((new Date(b.written.expiresAt).getTime() - Date.now()) / 60000));
}

function InvigilatorConsole() {
  const { data: sessions, reload: reloadSessions } = useApi<CentreSession[]>('/test-sessions?status=OPEN&type=WRITTEN');
  const [sessionId, setSessionId] = useState('');
  const { data: detail, reload } = useApi<CentreSession & { bookings: CentreBooking[] }>(sessionId ? `/test-sessions/${sessionId}` : null);
  const [session, setSession] = useState<KioskSession | null>(null);
  const [scorecard, setScorecard] = useState<string | null>(null);
  const [history, setHistory] = useState<{ driverId: string; name: string } | null>(null);
  const start = useAction();
  const lookup = useAction();
  const [mode, setMode] = useState<'ndin' | 'fayda'>('ndin');
  const [idValue, setIdValue] = useState('');
  const [found, setFound] = useState<Identified | null>(null);
  const open = (sessions ?? []).filter((s) => s.status === 'OPEN' && s.type === 'WRITTEN');
  const foundRow = found ? detail?.bookings.find((b) => b.id === found.booking.id) ?? null : null;

  const identify = (e: React.FormEvent) => {
    e.preventDefault();
    setFound(null);
    void lookup.run(async () => {
      const r = await api<Identified>(`/test-sessions/${sessionId}/identify`, {
        body: mode === 'ndin' ? { ndin: idValue.trim() } : { faydaNumber: idValue.replace(/\D/g, '') },
      });
      setFound(r);
      reload();
      return r;
    });
  };
  const candidates = usePagination(detail?.bookings.filter((b) => b.status !== 'CANCELLED'), { label: 'candidates' });

  const startFor = useCallback(
    (bookingId: string) =>
      void start.run(async () => {
        const s = await api<KioskSession>(`/test-bookings/${bookingId}/start-cbt`, { body: {} });
        setScorecard(null);
        setSession(s);
        return s;
      }),
    [start],
  );

  // Deep link from the test centre check-in list: /testing?booking=<id>.
  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get('booking');
    if (b) {
      window.history.replaceState(null, '', '/testing');
      startFor(b);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sessionId && open.length === 1) setSessionId(open[0].id);
  }, [open, sessionId]);

  return (
    <>
      {session && (
        <ExamKiosk
          session={session}
          onEnded={() => {
            setScorecard(session.id);
            setSession(null);
            reload();
          }}
          onLeave={() => {
            setSession(null);
            reload();
          }}
        />
      )}
      {scorecard && <Scorecard id={scorecard} onClose={() => setScorecard(null)} />}
      {history && (
        <div className="card">
          <div className="card-head"><h2>Previous attempts — {history.name}</h2><button className="secondary" onClick={() => setHistory(null)}>Close</button></div>
          <AttemptHistory driverId={history.driverId} onOpen={setScorecard} />
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Start a computer-based test</h2>
          <Icon name="lock" />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Only candidates checked in at the door (identity verified) in an open session can start. Questions are drawn per the category blueprint in the session language;
          correct answers never leave the server. The kiosk runs full screen with autosave; leaving full screen, switching windows or a phone seen by the camera is recorded, and
          the test is submitted automatically at the session's violation limit.
        </p>
        <ErrorBox error={start.error} />
        <div className="row">
          <Field label="Open written session">
            <select value={sessionId} onChange={(e) => { setSessionId(e.target.value); setFound(null); }}>
              <option value="">— choose —</option>
              {open.map((s) => (
                <option key={s.id} value={s.id}>
                  {new Date(s.startsAt).toTimeString().slice(0, 5)} · {s.category ?? 'any category'} · {s.room ?? ''} · {s.language}
                </option>
              ))}
            </select>
          </Field>
          <button type="button" className="secondary" onClick={() => { reloadSessions(); reload(); }}>
            Refresh
          </button>
          <Link href="/test-centre">
            <button type="button" className="secondary">Check-in desk</button>
          </Link>
        </div>
        {open.length === 0 && <div className="alert">No written session is open at your centre.</div>}
        {sessionId && (
          <form onSubmit={identify} className="row" style={{ alignItems: 'flex-end' }}>
            <Field label="Find candidate by">
              <select value={mode} onChange={(e) => setMode(e.target.value as 'ndin' | 'fayda')}>
                <option value="ndin">NDIN</option>
                <option value="fayda">Fayda number</option>
              </select>
            </Field>
            <Field label={mode === 'ndin' ? 'NDIN' : 'Fayda number (12 or 16 digits)'}>
              <input value={idValue} onChange={(e) => setIdValue(e.target.value)} inputMode={mode === 'fayda' ? 'numeric' : undefined} autoComplete="off" required />
            </Field>
            <button disabled={lookup.busy}>{lookup.busy ? 'Looking up…' : 'Look up'}</button>
            {found && (
              <button type="button" className="secondary" onClick={() => { setFound(null); setIdValue(''); }}>
                Clear
              </button>
            )}
          </form>
        )}
        <ErrorBox error={lookup.error} />
        {found && <Readiness found={found} row={foundRow} busy={start.busy} onStart={startFor} onScorecard={setScorecard} />}
        {detail && (
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Category</th>
                <th>Status</th>
                <th>Result</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {candidates.rows
                .map((b) => (
                  <tr key={b.id} style={found?.booking.id === b.id ? { background: 'var(--accent-50)', boxShadow: 'inset 4px 0 0 var(--accent)' } : undefined}>
                    <td>
                      {b.driver?.fullName} <AttemptBadge attempt={b.attemptNumber} />
                      <div className="mono muted">{b.driver?.ndin}</div>
                    </td>
                    <td className="mono">{b.category}</td>
                    <td>
                      <span className={`badge ${b.status === 'COMPLETED' ? 'ok' : b.status === 'CHECKED_IN' ? 'warn' : b.status === 'NO_SHOW' ? 'bad' : ''}`}>{b.status.replace('_', ' ')}</span>
                    </td>
                    <td>
                      {b.result ? (
                        <>
                          <span className={`badge ${b.result.passed ? 'ok' : 'bad'}`}>{b.result.passed ? 'PASSED' : 'FAILED'}</span> <strong>{b.result.score}%</strong>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <div className="actions" style={{ justifyContent: 'flex-start' }}>
                        {b.status === 'CHECKED_IN' && (
                          <button type="button" disabled={start.busy} onClick={() => startFor(b.id)}>
                            {b.writtenSessionId ? `Resume test${minutesLeft(b) !== null ? ` · ${minutesLeft(b)} min left` : ''}` : 'Start test'}
                          </button>
                        )}
                        {b.status === 'COMPLETED' && b.writtenSessionId && (
                          <button type="button" className="secondary" onClick={() => setScorecard(b.writtenSessionId)}>Scorecard</button>
                        )}
                        {b.driverId && (
                          <button type="button" className="secondary" onClick={() => setHistory({ driverId: b.driverId!, name: b.driver?.fullName ?? '' })}>History</button>
                        )}
                      </div>
                      {b.status === 'BOOKED' && <span className="muted">not checked in</span>}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
        {detail && candidates.pager}
      </div>
      <SessionList onScorecard={setScorecard} />
    </>
  );
}

/** Lookup result: is the candidate ready to start, and if not, why. */
function Readiness({ found, row, busy, onStart, onScorecard }: { found: Identified; row: CentreBooking | null; busy: boolean; onStart: (bookingId: string) => void; onScorecard: (id: string) => void }) {
  const status = row?.status ?? found.booking.status;
  const writtenId = row?.writtenSessionId ?? found.booking.writtenSessionId;
  const left = row ? minutesLeft(row) : null;
  const reason = found.eligibility && !found.eligibility.eligible ? found.eligibility.reason ?? 'Not eligible to sit the test' : found.ineligibleReason ?? null;
  const tone = reason ? 'bad' : status === 'CHECKED_IN' ? 'ok' : status === 'COMPLETED' ? '' : 'warn';
  const message = reason
    ? `Not eligible: ${reason}`
    : status === 'CHECKED_IN'
      ? writtenId
        ? `Test in progress${left !== null ? ` — ${left} min left` : ''}. The candidate can resume at the kiosk.`
        : 'Identity checked in — ready to start the test.'
      : status === 'BOOKED'
        ? 'Booked but not checked in. Send the candidate to the identity check at the door first.'
        : status === 'COMPLETED'
          ? 'The test for this booking is already completed.'
          : status === 'NO_SHOW'
            ? 'Marked as no-show for this session.'
            : `Booking status: ${status.replaceAll('_', ' ').toLowerCase()}.`;
  return (
    <div style={{ border: `2px solid ${tone === 'bad' ? 'var(--bad)' : tone === 'ok' ? 'var(--ok)' : tone === 'warn' ? 'var(--warn)' : 'var(--brand)'}`, borderRadius: 12, padding: 14, margin: '10px 0', display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--brand-50)', display: 'grid', placeItems: 'center', color: 'var(--brand)' }}>
        <Icon name="user" size={26} />
      </div>
      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ fontSize: 17, fontWeight: 700, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {found.driver.fullName} <AttemptBadge attempt={row?.attemptNumber} />
        </div>
        <div className="muted">
          <span className="mono">{found.driver.ndin}</span> · category {found.booking.category} · matched by {found.matchedBy}
          {found.driver.faydaLast4 && <> · Fayda <span className="mono">•••• {found.driver.faydaLast4}</span></>}
        </div>
        <div style={{ marginTop: 6 }}>
          <span className={`badge ${tone}`}>{reason ? 'NOT ELIGIBLE' : status.replaceAll('_', ' ')}</span> <span>{message}</span>
        </div>
      </div>
      {!reason && status === 'CHECKED_IN' && (
        <button type="button" disabled={busy} onClick={() => onStart(found.booking.id)}>
          {writtenId ? `Resume test${left !== null ? ` · ${left} min left` : ''}` : 'Start test'}
        </button>
      )}
      {status === 'COMPLETED' && writtenId && (
        <button type="button" className="secondary" onClick={() => onScorecard(writtenId)}>
          Scorecard
        </button>
      )}
    </div>
  );
}

const SESSION_STATUSES = ['IN_PROGRESS', 'SUBMITTED', 'TIMED_OUT', 'TERMINATED', 'VOID'];

function SessionList({ onScorecard }: { onScorecard?: (id: string) => void }) {
  const [own, setOwn] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const pg = useServerPagination(25);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => pg.reset(), [status, term]); // eslint-disable-line react-hooks/exhaustive-deps
  const params = new URLSearchParams({ paged: '1', page: String(pg.page + 1), limit: String(pg.take) });
  if (status) params.set('status', status);
  if (term) params.set('q', term);
  const { data: raw, error, loading, reload } = useApi<Paged<any> | any[]>(`/written-tests?${params}`);
  // Older servers ignore paged=1 and return the whole list: filter and slice it here.
  const data = Array.isArray(raw)
    ? asPage(
        raw.filter((s) => (!status || s.status === status) && (!term || `${s.driver?.fullName ?? ''} ${s.driver?.ndin ?? ''}`.toLowerCase().includes(term.toLowerCase()))),
        pg.skip,
        pg.take,
      )
    : asPage(raw);
  const rows = data?.items ?? [];
  return (
    <div className="card">
      {own && <Scorecard id={own} onClose={() => setOwn(null)} />}
      <div className="card-head">
        <h2>Recent test sessions</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {data && <span className="total">{data.total}</span>}
          <button type="button" className="secondary" onClick={reload} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Search">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or NDIN" />
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {SESSION_STATUSES.map((x) => (
              <option key={x} value={x}>
                {x.replaceAll('_', ' ').toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBox error={error} />
      {loading && !data && <div className="empty">Loading…</div>}
      {data && data.total === 0 && <div className="empty">{status || term ? 'No tests match the filters.' : 'No written tests yet.'}</div>}
      {data && rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Category</th>
                <th>Centre</th>
                <th>Started</th>
                <th>Result</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const open = s.status === 'IN_PROGRESS';
                return (
                  <tr key={s.id}>
                    <td>
                      {s.driver?.fullName} <AttemptBadge attempt={s.attemptNumber} />
                      <div className="mono muted">{s.driver?.ndin}</div>
                    </td>
                    <td className="mono">{s.category}</td>
                    <td>{s.testCentre ?? '—'}</td>
                    <td>
                      {fmtDate(s.startedAt)} <span className="muted">{new Date(s.startedAt).toTimeString().slice(0, 5)}</span>
                    </td>
                    <td>
                      {s.score != null ? (
                        <>
                          <span className={`badge ${s.passed ? 'ok' : 'bad'}`}>{s.passed ? 'PASSED' : 'FAILED'}</span> <strong>{s.score}%</strong>
                        </>
                      ) : open ? (
                        <span className="badge warn">IN PROGRESS</span>
                      ) : (
                        <span className="badge bad">{String(s.status ?? 'ENDED').replaceAll('_', ' ')}</span>
                      )}
                      {s.violationCount > 0 && <div className="muted" style={{ fontSize: 12 }}>{s.violationCount} violation(s)</div>}
                    </td>
                    <td>
                      {!open && s.status !== 'VOID' && (
                        <button type="button" className="secondary" onClick={() => (onScorecard ? onScorecard(s.id) : setOwn(s.id))}>
                          Scorecard
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && pg.pager(data.total, 'tests')}
    </div>
  );
}
