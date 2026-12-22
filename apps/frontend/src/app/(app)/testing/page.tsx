'use client';

import { WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/Icons';
import { ErrorBox, Field, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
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
  category: string;
  status: string;
  writtenSessionId: string | null;
  driver: { ndin: string; fullName: string } | null;
  result?: { score: number; passed: boolean } | null;
  written?: { submittedAt: string | null } | null;
}

function InvigilatorConsole() {
  const { data: sessions, reload: reloadSessions } = useApi<CentreSession[]>('/test-sessions?status=OPEN&type=WRITTEN');
  const [sessionId, setSessionId] = useState('');
  const { data: detail, reload } = useApi<CentreSession & { bookings: CentreBooking[] }>(sessionId ? `/test-sessions/${sessionId}` : null);
  const [session, setSession] = useState<KioskSession | null>(null);
  const [scorecard, setScorecard] = useState<string | null>(null);
  const [history, setHistory] = useState<{ driverId: string; name: string } | null>(null);
  const start = useAction();
  const open = (sessions ?? []).filter((s) => s.status === 'OPEN' && s.type === 'WRITTEN');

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
            <select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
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
              {detail.bookings
                .filter((b) => b.status !== 'CANCELLED')
                .map((b) => (
                  <tr key={b.id}>
                    <td>
                      {b.driver?.fullName}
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
                            {b.writtenSessionId ? 'Resume test' : 'Start test'}
                          </button>
                        )}
                        {b.status === 'COMPLETED' && b.writtenSessionId && (
                          <button type="button" className="secondary" onClick={() => setScorecard(b.writtenSessionId)}>Scorecard</button>
                        )}
                        {(b as any).driverId && (
                          <button type="button" className="secondary" onClick={() => setHistory({ driverId: (b as any).driverId, name: b.driver?.fullName ?? '' })}>History</button>
                        )}
                      </div>
                      {b.status === 'BOOKED' && <span className="muted">not checked in</span>}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
      <SessionList onScorecard={setScorecard} />
    </>
  );
}

function SessionList({ onScorecard }: { onScorecard?: (id: string) => void }) {
  const [own, setOwn] = useState<string | null>(null);
  const { data, error, loading, reload } = useApi<any[]>('/written-tests');
  return (
    <div className="card">
      {own && <Scorecard id={own} onClose={() => setOwn(null)} />}
      <div className="card-head">
        <h2>Recent test sessions</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {data && <span className="total">{data.length}</span>}
          <button type="button" className="secondary" onClick={reload} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>
      <ErrorBox error={error} />
      {loading && !data && <div className="empty">Loading…</div>}
      {data && data.length === 0 && <div className="empty">No written tests yet.</div>}
      {data && data.length > 0 && (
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
              {data.map((s) => {
                const open = s.status === 'IN_PROGRESS';
                return (
                  <tr key={s.id}>
                    <td>
                      {s.driver?.fullName}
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
    </div>
  );
}
