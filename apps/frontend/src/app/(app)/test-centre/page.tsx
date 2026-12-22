'use client';

import { LICENCE_CATEGORIES, LANGUAGES } from '@dms/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { AttemptBadge } from '@/components/ExamBadges';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, SessionUser, useAuth } from '@/lib/auth';
import { GradingSheetCard, GradingSheetForm, SheetResult } from './grading-sheet';
import { fmtDateTime, fmtTime, LANGUAGE_NAME, pct, Stat, StatusBadge, Tabs, toLocalInput } from './parts';
import { confirmDialog, promptDialog } from '@/components/ConfirmDialog';

interface Session {
  id: string;
  testCentreId: string;
  testCentre?: { id: string; name: string; region?: string | null } | null;
  type: 'WRITTEN' | 'PRACTICAL';
  category: string | null;
  startsAt: string;
  durationMinutes: number;
  seats: number;
  seatsTaken: number;
  seatsLeft: number;
  language: string;
  room: string | null;
  status: 'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED';
  cameraProctoring?: boolean;
  maxViolations?: number;
  counts?: { booked: number; checkedIn: number; completed: number; noShow: number };
}

interface Booking {
  id: string;
  driverId: string;
  category: string;
  status: string;
  checkedInAt: string | null;
  examinerId: string | null;
  writtenSessionId: string | null;
  testResultId: string | null;
  attemptNumber?: number | null;
  driver: { id: string; ndin: string; fullName: string; faydaLast4?: string | null; dateOfBirth?: string } | null;
  examiner?: { id: string; fullName: string } | null;
  checkedInBy?: { id: string; fullName: string } | null;
  result?: SheetResult | null;
  written?: {
    startedAt: string;
    submittedAt: string | null;
    expiresAt?: string;
    status?: string;
    answered?: number;
    total?: number;
    violationCount?: number;
    maxViolations?: number;
    score?: number | null;
    passed?: boolean | null;
  } | null;
}

interface SessionDetail extends Session {
  bookings: Booking[];
  cbt?: { inProgress: number; ended: number; passed: number; violations: number; terminated: number; averageScore: number | null } | null;
}

type TabKey = 'calendar' | 'checkin' | 'practical' | 'examiners' | 'reports';

export default function TestCentrePage() {
  const { user } = useAuth();
  const isManager = hasRole(user, 'TEST_CENTRE_MANAGER');
  const isInvigilator = hasRole(user, 'INVIGILATOR');
  const isExaminer = hasRole(user, 'EXAMINER');
  const oversight = hasRole(user, 'LICENSING_SUPERVISOR', 'MOL_REVIEWER', 'REGIONAL_SUPERVISOR', 'ANALYST');

  const tabs = useMemo(() => {
    const t: { key: TabKey; label: string }[] = [{ key: 'calendar', label: 'Calendar & sessions' }];
    if (isInvigilator || isExaminer) t.push({ key: 'checkin', label: 'Check-in' });
    if (isExaminer) t.push({ key: 'practical', label: 'My practical tests' });
    if (isManager || hasRole(user, 'LICENSING_SUPERVISOR', 'MOL_REVIEWER')) t.push({ key: 'examiners', label: 'Examiner register' });
    if (isManager || oversight) t.push({ key: 'reports', label: 'Reports' });
    return t;
  }, [isInvigilator, isExaminer, isManager, oversight, user]);
  const [tab, setTab] = useState<TabKey>('calendar');

  return (
    <>
      <h1>Test centre</h1>
      <p className="sub">
        Written and practical test sittings (DL3): sessions and seats, booking, identity check at the door, computer-based tests supervised by the invigilator, practical tests by
        an independent, Ministry-approved examiner, and centre reports.
        {user?.organization?.type === 'TEST_CENTRE' && (
          <>
            {' '}
            Centre: <strong>{user.organization.name}</strong>.
          </>
        )}
      </p>
      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
      {tab === 'calendar' && <CalendarTab user={user} />}
      {tab === 'checkin' && <CheckInTab user={user} />}
      {tab === 'practical' && <PracticalTab />}
      {tab === 'examiners' && <ExaminersTab />}
      {tab === 'reports' && <ReportsTab />}
    </>
  );
}

// ───────────────────────── Calendar ─────────────────────────

function CalendarTab({ user }: { user: SessionUser | null }) {
  const isManager = hasRole(user, 'TEST_CENTRE_MANAGER');
  const centreStaff = hasRole(user, 'TEST_CENTRE_MANAGER', 'INVIGILATOR', 'EXAMINER');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const qs = new URLSearchParams();
  if (type) qs.set('type', type);
  if (status) qs.set('status', status);
  if (category) qs.set('category', category);
  const { data, error, loading, reload } = useApi<Session[]>(`/test-sessions?${qs.toString()}`);

  const { rows: pageSessions, pager } = usePagination(data, { label: 'sessions' });

  const byDay = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of pageSessions) {
      const k = new Date(s.startsAt).toDateString();
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return [...m.entries()];
  }, [pageSessions]);

  return (
    <>
      {isManager && <CreateSession onCreated={(s) => { reload(); setSelected(s.id); }} />}

      <div className="card">
        <div className="card-head">
          <h2>{centreStaff ? 'Centre calendar' : 'Bookable sessions (all test centres)'}</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Written and practical</option>
              <option value="WRITTEN">Written (CBT)</option>
              <option value="PRACTICAL">Practical</option>
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: 'auto' }}>
              <option value="">All categories</option>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            {centreStaff && (
              <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
                <option value="">Any status</option>
                {['SCHEDULED', 'OPEN', 'CLOSED', 'CANCELLED'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
            <button type="button" className="secondary" onClick={reload} disabled={loading}>
              Refresh
            </button>
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !data && <div className="empty">Loading…</div>}
        {data && data.length === 0 && <div className="empty">No sessions in this period.</div>}
        {byDay.map(([day, sessions]) => (
          <div key={day} style={{ marginBottom: 14 }}>
            <div className="muted" style={{ fontWeight: 700, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, margin: '10px 0 6px' }}>
              <Icon name="calendar" size={13} /> {new Date(sessions[0].startsAt).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="secondary"
                  onClick={() => setSelected(selected === s.id ? null : s.id)}
                  style={{ display: 'flex', gap: 14, alignItems: 'center', textAlign: 'left', padding: '10px 14px', outline: selected === s.id ? '2px solid var(--brand)' : undefined, fontWeight: 400 }}
                >
                  <span className="mono" style={{ fontWeight: 700, width: 92 }}>
                    {fmtTime(s.startsAt)}–{fmtTime(new Date(new Date(s.startsAt).getTime() + s.durationMinutes * 60_000).toISOString())}
                  </span>
                  <span style={{ width: 96 }}>
                    <span className={`badge ${s.type === 'WRITTEN' ? '' : 'warn'}`}>{s.type === 'WRITTEN' ? 'WRITTEN' : 'PRACTICAL'}</span>
                  </span>
                  <span style={{ flex: 1 }}>
                    <strong>{s.category ?? 'Any category'}</strong> · {LANGUAGE_NAME[s.language] ?? s.language}
                    {s.room && <> · room {s.room}</>}
                    {!centreStaff && s.testCentre && <div className="muted" style={{ fontSize: 12 }}>{s.testCentre.name}{s.testCentre.region ? ` — ${s.testCentre.region}` : ''}</div>}
                  </span>
                  <span style={{ width: 110, textAlign: 'right' }}>
                    <strong>{s.seatsLeft}</strong> <span className="muted">/ {s.seats} seats free</span>
                  </span>
                  <span style={{ width: 100, textAlign: 'right' }}>
                    <StatusBadge value={s.status} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {pager}
      </div>

      {selected && <SessionPanel key={selected} id={selected} user={user} onChanged={reload} onClose={() => setSelected(null)} />}
    </>
  );
}

function CreateSession({ onCreated }: { onCreated: (s: Session) => void }) {
  const create = useAction();
  const [form, setForm] = useState(() => {
    const d = new Date(Date.now() + 864e5);
    d.setHours(8, 30, 0, 0);
    return { type: 'WRITTEN', category: '', startsAt: toLocalInput(d), durationMinutes: '60', seats: '30', language: 'en', room: '', maxViolations: '5' };
  });
  const [camera, setCamera] = useState(true);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const [open, setOpen] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void create.run(async () => {
      const s = await api<Session>('/test-sessions', {
        body: {
          type: form.type,
          category: form.category || undefined,
          startsAt: new Date(form.startsAt).toISOString(),
          durationMinutes: Number(form.durationMinutes),
          seats: Number(form.seats),
          language: form.language,
          room: form.room.trim() || undefined,
          ...(form.type === 'WRITTEN' ? { cameraProctoring: camera, maxViolations: Number(form.maxViolations) } : {}),
        },
      });
      onCreated(s);
      return s;
    }, 'Session scheduled');
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2>Schedule a session</h2>
        <button type="button" className="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide' : 'New session'}
        </button>
      </div>
      <Feedback error={create.error} message={create.message} />
      {open && (
        <form onSubmit={submit}>
          <div className="row">
            <Field label="Test type">
              <select
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value, durationMinutes: e.target.value === 'WRITTEN' ? '60' : '240', seats: e.target.value === 'WRITTEN' ? '30' : '8' }))}
              >
                <option value="WRITTEN">Written (computer-based)</option>
                <option value="PRACTICAL">Practical (road / yard)</option>
              </select>
            </Field>
            <Field label="Category">
              <select value={form.category} onChange={set('category')}>
                <option value="">Any category</option>
                {LICENCE_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Language">
              <select value={form.language} onChange={set('language')}>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row">
            <Field label="Starts at">
              <input type="datetime-local" value={form.startsAt} onChange={set('startsAt')} required />
            </Field>
            <Field label="Duration (minutes)">
              <input type="number" min={15} max={480} value={form.durationMinutes} onChange={set('durationMinutes')} required />
            </Field>
            <Field label="Seats">
              <input type="number" min={1} max={500} value={form.seats} onChange={set('seats')} required />
            </Field>
            <Field label="Room / yard">
              <input value={form.room} onChange={set('room')} placeholder="e.g. CBT-1" />
            </Field>
          </div>
          {form.type === 'WRITTEN' && (
            <div className="row">
              <div className="field">
                <label>Proctoring</label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={camera} onChange={(e) => setCamera(e.target.checked)} /> Camera proctoring (in-browser only; no video leaves the kiosk)
                </label>
              </div>
              <Field label="Auto-submit after N violations">
                <input type="number" min={1} max={50} value={form.maxViolations} onChange={set('maxViolations')} required />
              </Field>
            </div>
          )}
          <button disabled={create.busy}>{create.busy ? 'Saving…' : 'Schedule session'}</button>
        </form>
      )}
    </div>
  );
}

function SessionPanel({ id, user, onChanged, onClose }: { id: string; user: SessionUser | null; onChanged: () => void; onClose: () => void }) {
  const { data: s, error, loading, reload } = useApi<SessionDetail>(`/test-sessions/${id}`);
  const isManager = hasRole(user, 'TEST_CENTRE_MANAGER');
  const isInvigilator = hasRole(user, 'INVIGILATOR');
  const canBook = hasRole(user, 'LICENSING_OFFICER', 'TRAINING_INSTITUTION', 'TEST_CENTRE_MANAGER', 'APPLICANT');
  const act = useAction();
  const [sheet, setSheet] = useState<Booking | null>(null);
  const { rows: bookingRows, pager: bookingPager } = usePagination(s?.bookings, { label: 'bookings' });
  const refresh = () => {
    reload();
    onChanged();
  };

  const setStatus = async (status: string) => {
    let reason: string | undefined;
    if (status === 'CANCELLED') {
      reason = (await promptDialog('Cancel this test session?', { detail: 'Every booked candidate is told by SMS, with this reason.', label: 'Reason for cancelling', minLength: 3, confirmLabel: 'Cancel session', tone: 'danger' })) ?? undefined;
      if (!reason) return;
    }
    if (status === 'CLOSED' && !(await confirmDialog('Close the session? Candidates who did not check in are marked as no-shows.'))) return;
    void act.run(async () => {
      const r = await api<Session & { affectedBookings: number }>(`/test-sessions/${id}/status`, { body: { status, reason } });
      refresh();
      return r;
    }, `Session ${status.toLowerCase()}`);
  };

  if (!s) {
    return (
      <div className="card">
        <ErrorBox error={error} />
        {loading && <div className="empty">Loading…</div>}
      </div>
    );
  }
  const active = s.status === 'SCHEDULED' || s.status === 'OPEN';

  return (
    <div className="card" style={{ borderColor: 'var(--brand)', borderWidth: 2 }}>
      <div className="card-head">
        <h2>
          {s.type === 'WRITTEN' ? 'Written test' : 'Practical test'} · {s.category ?? 'any category'} · {fmtDateTime(s.startsAt)}
        </h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusBadge value={s.status} />
          {isManager && s.status === 'SCHEDULED' && (
            <button type="button" disabled={act.busy} onClick={() => setStatus('OPEN')}>
              Open for check-in
            </button>
          )}
          {isManager && s.status === 'OPEN' && (
            <button type="button" className="secondary" disabled={act.busy} onClick={() => setStatus('CLOSED')}>
              Close session
            </button>
          )}
          {isManager && active && (
            <button type="button" className="danger" disabled={act.busy} onClick={() => setStatus('CANCELLED')}>
              Cancel
            </button>
          )}
          <button type="button" className="secondary" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <div className="muted" style={{ marginTop: -6, marginBottom: 12 }}>
        {s.testCentre?.name} · {s.durationMinutes} min · {LANGUAGE_NAME[s.language] ?? s.language}
        {s.room && <> · room {s.room}</>} · {s.seatsTaken}/{s.seats} seats taken
        {s.type === 'WRITTEN' && (
          <>
            {' '}
            · camera proctoring {s.cameraProctoring === false ? 'off' : 'on'} · auto-submit after {s.maxViolations ?? 5} violations
          </>
        )}
      </div>
      <Feedback error={act.error} message={act.message} />
      {sheet && sheet.result && <GradingSheetCard result={sheet.result} candidate={sheet} onClose={() => setSheet(null)} />}

      {s.type === 'WRITTEN' && s.cbt && (s.cbt.inProgress > 0 || s.cbt.ended > 0) && (
        <div className="grid cols-4" style={{ marginBottom: 12 }}>
          <Stat label="CBT in progress" value={s.cbt.inProgress} tone="gold" />
          <Stat label="Tests ended" value={s.cbt.ended} sub={s.cbt.averageScore !== null ? `average ${s.cbt.averageScore}%` : undefined} />
          <Stat label="Passed" value={s.cbt.passed} tone="blue" sub={s.cbt.ended ? `${Math.round((s.cbt.passed / s.cbt.ended) * 100)}% pass rate` : undefined} />
          <Stat label="Proctoring violations" value={s.cbt.violations} tone="red" sub={s.cbt.terminated ? `${s.cbt.terminated} test(s) auto-submitted` : undefined} />
        </div>
      )}

      {canBook && active && s.seatsLeft > 0 && <BookForm session={s} user={user} onBooked={refresh} />}
      {canBook && active && s.seatsLeft === 0 && <div className="alert">This session is fully booked.</div>}

      {s.bookings.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Category</th>
                <th>Status</th>
                <th>Checked in</th>
                {s.type === 'PRACTICAL' && <th>Examiner</th>}
                {s.type === 'WRITTEN' && <th>CBT progress</th>}
                <th>Result</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {bookingRows.map((b) => (
                <tr key={b.id}>
                  <td>
                    {b.driver?.fullName} <AttemptBadge attempt={b.attemptNumber} />
                    <div className="mono muted">{b.driver?.ndin}</div>
                  </td>
                  <td className="mono">{b.category}</td>
                  <td>
                    <StatusBadge value={b.status} />
                  </td>
                  <td>
                    {b.checkedInAt ? (
                      <>
                        {fmtTime(b.checkedInAt)} <div className="muted" style={{ fontSize: 12 }}>{b.checkedInBy?.fullName}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  {s.type === 'PRACTICAL' && (
                    <td>{isManager && (b.status === 'BOOKED' || b.status === 'CHECKED_IN') ? <AssignExaminer booking={b} centreId={s.testCentreId} onDone={refresh} /> : b.examiner?.fullName ?? '—'}</td>
                  )}
                  {s.type === 'WRITTEN' && (
                    <td>
                      {b.written ? (
                        <>
                          <StatusBadge value={b.written.status ?? (b.written.submittedAt ? 'SUBMITTED' : 'IN_PROGRESS')} />
                          {b.written.total !== undefined && (
                            <div style={{ fontSize: 12, marginTop: 4 }}>
                              {b.written.answered}/{b.written.total} answered
                              {b.written.status === 'IN_PROGRESS' && b.written.expiresAt && <span className="muted"> · ends {fmtTime(b.written.expiresAt)}</span>}
                            </div>
                          )}
                          {!!b.written.violationCount && (
                            <div style={{ fontSize: 12, color: 'var(--bad)' }}>
                              {b.written.violationCount}/{b.written.maxViolations} violations
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="muted">not started</span>
                      )}
                    </td>
                  )}
                  <td>
                    {b.result ? (
                      <>
                        <span className={`badge ${b.result.passed ? 'ok' : 'bad'}`}>{b.result.passed ? 'PASSED' : 'FAILED'}</span> <strong>{b.result.score}%</strong>
                        {b.result.gradingSheet && (
                          <div>
                            <button type="button" className="secondary" style={{ marginTop: 4, padding: '2px 8px', fontSize: 12 }} onClick={() => setSheet(b)}>
                              View sheet
                            </button>
                          </div>
                        )}
                      </>
                    ) : b.written && !b.written.submittedAt ? (
                      <span className="badge warn">IN PROGRESS</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    {isInvigilator && s.type === 'WRITTEN' && s.status === 'OPEN' && b.status === 'CHECKED_IN' && (
                      <Link href={`/testing?booking=${b.id}`}>
                        <button type="button">{b.writtenSessionId ? 'Resume CBT' : 'Start CBT'}</button>
                      </Link>
                    )}
                    {canBook && b.status === 'BOOKED' && !isInvigilator && (
                      <CancelBooking id={b.id} onDone={refresh} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {bookingPager}
        </div>
      )}
      {s.bookings.length === 0 && hasRole(user, 'TEST_CENTRE_MANAGER', 'INVIGILATOR', 'EXAMINER') && <div className="empty">No bookings yet.</div>}
    </div>
  );
}

function CancelBooking({ id, onDone }: { id: string; onDone: () => void }) {
  const a = useAction();
  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={a.busy}
        onClick={async () =>
          (await confirmDialog('Cancel this booking? The seat is released.')) &&
          void a.run(async () => {
            const r = await api(`/test-bookings/${id}/cancel`, { body: {} });
            onDone();
            return r;
          })
        }
      >
        Cancel booking
      </button>
      <ErrorBox error={a.error} />
    </>
  );
}

interface Examiner {
  id: string;
  fullName: string;
  email: string;
  eligible: boolean;
  problems: string[];
  professionalLicenceNo: string | null;
  professionalLicenceExpiresAt: string | null;
  examinerApprovedAt: string | null;
  licenceValid: boolean;
  approved: boolean;
  openAssignments: number;
  active: boolean;
  organization: { id: string; name: string } | null;
}

function AssignExaminer({ booking, onDone }: { booking: Booking; centreId: string; onDone: () => void }) {
  const { data } = useApi<Examiner[]>('/test-centre/examiners');
  const [pick, setPick] = useState(booking.examinerId ?? '');
  const a = useAction();
  return (
    <div style={{ minWidth: 220 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">— choose examiner —</option>
          {data?.map((e) => (
            <option key={e.id} value={e.id} disabled={!e.eligible}>
              {e.fullName}
              {e.eligible ? ` (${e.openAssignments} open)` : ` — ${e.problems.join(', ')}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!pick || a.busy || pick === booking.examinerId}
          onClick={() =>
            void a.run(async () => {
              const r = await api(`/test-bookings/${booking.id}/assign-examiner`, { body: { examinerId: pick } });
              onDone();
              return r;
            })
          }
        >
          Assign
        </button>
      </div>
      {booking.examiner && <div className="muted" style={{ fontSize: 12 }}>Assigned: {booking.examiner.fullName}</div>}
      <ErrorBox error={a.error} />
    </div>
  );
}

interface Readiness {
  category: string;
  training: { theory: number; practical: number; minTheoryHours: number; minPracticalHours: number; complete: boolean };
  writtenPassed: boolean;
  practicalPassed: boolean;
  learnerPermitValidUntil: string | null;
  retestRequired: boolean;
  activeBookings: { id: string; type: string; startsAt: string; status: string }[];
}

function ReadinessLine({ r, type }: { r: Readiness; type: string }) {
  const ok = (b: boolean) => <Icon name={b ? 'check' : 'x'} size={13} />;
  return (
    <div className="muted" style={{ fontSize: 13, display: 'flex', gap: 14, flexWrap: 'wrap', margin: '4px 0 10px' }}>
      <span style={{ color: r.training.complete ? 'var(--ok)' : 'var(--bad)' }}>
        {ok(r.training.complete)} Training {r.training.theory}/{r.training.minTheoryHours} + {r.training.practical}/{r.training.minPracticalHours} h
      </span>
      <span style={{ color: r.writtenPassed ? 'var(--ok)' : type === 'PRACTICAL' ? 'var(--bad)' : undefined }}>{ok(r.writtenPassed)} Written passed</span>
      {type === 'PRACTICAL' && (
        <span style={{ color: r.learnerPermitValidUntil || r.retestRequired ? 'var(--ok)' : 'var(--bad)' }}>
          {ok(!!r.learnerPermitValidUntil)} Learner permit {r.learnerPermitValidUntil ? `until ${fmtDate(r.learnerPermitValidUntil)}` : ''}
        </span>
      )}
      {r.activeBookings.length > 0 && <span style={{ color: 'var(--warn)' }}>Open bookings: {r.activeBookings.map((b) => `${b.type.toLowerCase()} ${fmtDate(b.startsAt)}`).join(', ')}</span>}
    </div>
  );
}

function BookForm({ session, user, onBooked }: { session: Session; user: SessionUser | null; onBooked: () => void }) {
  const lookupOnly = hasRole(user, 'TEST_CENTRE_MANAGER') && !hasRole(user, 'LICENSING_OFFICER', 'TRAINING_INSTITUTION');
  const isApplicant = user?.role === 'APPLICANT';
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState(session.category ?? 'B2');
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const find = useAction();
  const book = useAction();
  const driverId = isApplicant ? user?.driverId ?? null : driver?.id ?? null;

  useEffect(() => {
    setReadiness(null);
    if (!driverId || isApplicant) return;
    api<Readiness>(`/test-centre/readiness?driverId=${driverId}&category=${category}`)
      .then(setReadiness)
      .catch(() => setReadiness(null));
  }, [driverId, category, isApplicant]);

  const lookup = () =>
    void find.run(async () => {
      const r = await api<(PickedDriver & { readiness?: Readiness })[]>(`/test-centre/candidates?q=${encodeURIComponent(q.trim())}&category=${category}`);
      if (!r.length) throw new Error('No driver record with this NDIN or Fayda number');
      setDriver(r[0]);
      return r;
    });

  const submit = () =>
    void book.run(async () => {
      const r = await api('/test-bookings', { body: { sessionId: session.id, driverId, category } });
      setDriver(null);
      setQ('');
      onBooked();
      return r;
    }, 'Booked — the candidate receives an SMS with the date, centre and room');

  return (
    <div style={{ background: 'var(--brand-50)', borderRadius: 12, padding: 14 }}>
      <strong>Book a candidate</strong>
      <Feedback error={book.error ?? find.error} message={book.message} />
      {!isApplicant &&
        (lookupOnly ? (
          driver ? (
            <div className="field">
              <label>Candidate</label>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <strong>{driver.fullName}</strong> <span className="mono muted">{driver.ndin}</span>
                <button type="button" className="secondary" onClick={() => setDriver(null)}>
                  Change
                </button>
              </div>
            </div>
          ) : (
            <div className="row">
              <Field label="Candidate NDIN or Fayda number">
                <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), lookup())} />
              </Field>
              <button type="button" className="secondary" disabled={find.busy || q.trim().length < 3} onClick={lookup}>
                Find
              </button>
            </div>
          )
        ) : (
          <DriverPicker value={driver} onChange={setDriver} label="Candidate" />
        ))}
      <div className="row">
        <Field label="Category">
          <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={!!session.category}>
            {LICENCE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <button type="button" disabled={!driverId || book.busy} onClick={submit}>
          {book.busy ? 'Booking…' : `Book ${session.type === 'WRITTEN' ? 'written' : 'practical'} test`}
        </button>
      </div>
      {readiness && <ReadinessLine r={readiness} type={session.type} />}
      <div className="muted" style={{ fontSize: 12 }}>
        {session.type === 'WRITTEN' ? 'The written test needs the category training hours completed.' : 'The practical test needs a passed written test and a valid learner permit.'}
      </div>
    </div>
  );
}

// ───────────────────────── Check-in (L7) ─────────────────────────

interface Identified {
  session: Session;
  booking: Booking;
  driver: { id: string; ndin: string; fullName: string; fullNameAm?: string | null; dateOfBirth: string; sex: string; faydaLast4: string | null; identityVerification: string };
  matchedBy: 'NDIN' | 'FAYDA';
}

function CheckInTab({ user }: { user: SessionUser | null }) {
  const { data: sessions, reload: reloadSessions } = useApi<Session[]>('/test-sessions?status=OPEN');
  const [sessionId, setSessionId] = useState('');
  const [mode, setMode] = useState<'ndin' | 'fayda'>('ndin');
  const [value, setValue] = useState('');
  const [found, setFound] = useState<Identified | null>(null);
  const identify = useAction();
  const confirm = useAction();
  const [listKey, setListKey] = useState(0);
  const open = sessions?.filter((s) => s.status === 'OPEN') ?? [];

  useEffect(() => {
    if (!sessionId && open.length === 1) setSessionId(open[0].id);
  }, [open, sessionId]);

  const body = () => (mode === 'ndin' ? { ndin: value.trim() } : { faydaNumber: value.replace(/\D/g, '') });

  const lookup = (e: React.FormEvent) => {
    e.preventDefault();
    setFound(null);
    void identify.run(async () => {
      const r = await api<Identified>(`/test-sessions/${sessionId}/identify`, { body: body() });
      setFound(r);
      return r;
    });
  };

  const doCheckIn = () =>
    void confirm.run(async () => {
      const r = await api(`/test-sessions/${sessionId}/check-in`, { body: body() });
      setFound(null);
      setValue('');
      setListKey((k) => k + 1);
      return r;
    }, 'Checked in');

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Identity check at the door</h2>
          <Icon name="fingerprint" />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Ask for the Fayda ID card. Enter the NDIN or the Fayda number — Fayda numbers are never stored, only matched. Compare the name, date of birth and the last four Fayda
          digits with the card before confirming.
        </p>
        <div className="row">
          <Field label="Open session">
            <select value={sessionId} onChange={(e) => { setSessionId(e.target.value); setFound(null); }}>
              <option value="">— choose —</option>
              {open.map((s) => (
                <option key={s.id} value={s.id}>
                  {fmtTime(s.startsAt)} · {s.type} · {s.category ?? 'any'} · {s.room ?? ''} ({s.seatsTaken} booked)
                </option>
              ))}
            </select>
          </Field>
          <button type="button" className="secondary" onClick={reloadSessions}>
            Refresh
          </button>
        </div>
        {open.length === 0 && <div className="alert">No session is open. The test centre manager opens a session for check-in.</div>}
        <form onSubmit={lookup}>
          <div className="row">
            <Field label="Identify by">
              <select value={mode} onChange={(e) => setMode(e.target.value as 'ndin' | 'fayda')}>
                <option value="ndin">NDIN</option>
                <option value="fayda">Fayda number</option>
              </select>
            </Field>
            <Field label={mode === 'ndin' ? 'NDIN' : 'Fayda number (12 or 16 digits)'}>
              <input value={value} onChange={(e) => setValue(e.target.value)} inputMode={mode === 'fayda' ? 'numeric' : undefined} autoComplete="off" required />
            </Field>
            <button disabled={!sessionId || identify.busy}>{identify.busy ? 'Checking…' : 'Identify'}</button>
          </div>
        </form>
        <Feedback error={identify.error ?? confirm.error} message={confirm.message} />
        {found && (
          <div style={{ border: '2px solid var(--brand)', borderRadius: 12, padding: 16, display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--brand-50)', display: 'grid', placeItems: 'center', color: 'var(--brand)' }}>
              <Icon name="user" size={30} />
            </div>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{found.driver.fullName}</div>
              {found.driver.fullNameAm && <div>{found.driver.fullNameAm}</div>}
              <div className="muted">
                <span className="mono">{found.driver.ndin}</span> · born {fmtDate(found.driver.dateOfBirth)} · {found.driver.sex}
              </div>
              <div className="muted">
                Fayda {found.driver.faydaLast4 ? <span className="mono">•••• {found.driver.faydaLast4}</span> : <em>not linked ({found.driver.identityVerification})</em>} · matched by {found.matchedBy}
              </div>
              <div style={{ marginTop: 4 }}>
                Booking: <strong>{found.booking.category}</strong> <StatusBadge value={found.booking.status} />
              </div>
            </div>
            {found.booking.status === 'BOOKED' && (
              <button type="button" disabled={confirm.busy} onClick={doCheckIn}>
                <Icon name="check" size={14} /> Identity confirmed — check in
              </button>
            )}
          </div>
        )}
      </div>
      {sessionId && <SessionPanel key={`${sessionId}-${listKey}`} id={sessionId} user={user} onChanged={() => setListKey((k) => k + 1)} onClose={() => setSessionId('')} />}
    </>
  );
}

// ───────────────────────── Practical (L8) ─────────────────────────

interface Assignment extends Booking {
  session: Session;
}

function PracticalTab() {
  const [all, setAll] = useState(false);
  const { data, error, loading, reload } = useApi<Assignment[]>(`/test-bookings/assigned${all ? '?all=1' : ''}`);
  const [recording, setRecording] = useState<Assignment | null>(null);
  const [recorded, setRecorded] = useState<{ booking: Assignment; result: SheetResult } | null>(null);
  const { rows, pager } = usePagination(data, { label: 'assignments' });
  return (
    <>
      {recorded && <GradingSheetCard result={recorded.result} candidate={recorded.booking} onClose={() => setRecorded(null)} />}
      {recording && (
        <GradingSheetForm
          key={recording.id}
          booking={recording}
          onClose={() => setRecording(null)}
          onDone={(r) => {
            setRecorded({ booking: recording, result: r });
            setRecording(null);
            reload();
          }}
        />
      )}
      <div className="card">
        <div className="card-head">
          <h2>Practical tests assigned to me</h2>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={all} onChange={(e) => setAll(e.target.checked)} /> include completed
            </label>
            <button type="button" className="secondary" onClick={reload} disabled={loading}>
              Refresh
            </button>
          </div>
        </div>
        <ErrorBox error={error} />
        {data && data.length === 0 && <div className="empty">No practical tests are assigned to you.</div>}
        {data && data.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Candidate</th>
                <th>Category</th>
                <th>Session</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>{fmtDateTime(b.session.startsAt)}</td>
                  <td>
                    {b.driver?.fullName} <AttemptBadge attempt={b.attemptNumber} />
                    <div className="mono muted">{b.driver?.ndin}</div>
                  </td>
                  <td className="mono">{b.category}</td>
                  <td>
                    <StatusBadge value={b.session.status} /> {b.session.room}
                  </td>
                  <td>
                    <StatusBadge value={b.status} />
                  </td>
                  <td>
                    {b.status === 'CHECKED_IN' && b.session.status === 'OPEN' && (
                      <button type="button" onClick={() => { setRecorded(null); setRecording(b); }}>
                        Grade test
                      </button>
                    )}
                    {b.status === 'BOOKED' && <span className="muted">Check in first (Check-in tab)</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pager}
      </div>
    </>
  );
}

// ───────────────────────── Examiner register ─────────────────────────

function ExaminersTab() {
  const { data, error, loading, reload } = useApi<Examiner[]>('/test-centre/examiners');
  const { rows, pager } = usePagination(data, { label: 'examiners' });
  return (
    <div className="card">
      <div className="card-head">
        <h2>Examiner register</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {data && <span className="total">{data.filter((e) => e.eligible).length} eligible / {data.length}</span>}
          <button type="button" className="secondary" onClick={reload} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Only licensed examiners approved by the Ministry licensing supervisor and independent of training institutions can be assigned to practical tests (§5.4.2).
      </p>
      <ErrorBox error={error} />
      {data && data.length === 0 && <div className="empty">No examiners registered at this centre.</div>}
      {data && data.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Examiner</th>
              <th>Licence</th>
              <th>Valid until</th>
              <th>Ministry approval</th>
              <th>Open assignments</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td>
                  {e.fullName}
                  <div className="muted" style={{ fontSize: 12 }}>{e.email}</div>
                </td>
                <td className="mono">{e.professionalLicenceNo ?? '—'}</td>
                <td style={{ color: e.licenceValid ? undefined : 'var(--bad)' }}>{fmtDate(e.professionalLicenceExpiresAt)}</td>
                <td>{e.approved ? fmtDate(e.examinerApprovedAt) : <span className="badge warn">PENDING</span>}</td>
                <td>{e.openAssignments}</td>
                <td>{e.eligible ? <span className="badge ok">ELIGIBLE</span> : <span className="badge bad" title={e.problems.join(', ')}>{e.problems.join(', ')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pager}
    </div>
  );
}

// ───────────────────────── Reports ─────────────────────────

interface Report {
  period: { from: string; to: string };
  sessions: { total: number; byStatus: Record<string, number>; seats: number };
  attendance: { booked: number; attended: number; noShow: number; cancelled: number; noShowRate: number | null };
  passRate: { tested: number; passed: number; rate: number | null };
  byCentre: { testCentreId: string; name: string; region: string | null; sessions: number; booked: number; noShow: number; tested: number; passed: number; noShowRate: number | null; passRate: number | null; writtenPassRate: number | null; practicalPassRate: number | null; written: { tested: number }; practical: { tested: number } }[];
  byExaminer: { examinerId: string; name: string; role: string; written: { tested: number; passed: number }; practical: { tested: number; passed: number }; writtenPassRate: number | null; practicalPassRate: number | null }[];
}

function ReportsTab() {
  const [from, setFrom] = useState(() => fmtDate(new Date(Date.now() - 90 * 864e5).toISOString()));
  const [to, setTo] = useState(() => fmtDate(new Date(Date.now() + 30 * 864e5).toISOString()));
  const { data: r, error, loading } = useApi<Report>(`/test-centre/reports?from=${from}&to=${to}T23:59:59`);
  const centres = usePagination(r?.byCentre, { label: 'centres' });
  const examiners = usePagination(r?.byExaminer, { label: 'staff' });
  return (
    <>
      <div className="card">
        <div className="row">
          <Field label="From">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <ErrorBox error={error} />
        {loading && !r && <div className="empty">Loading…</div>}
      </div>
      {r && (
        <>
          <div className="grid cols-4">
            <Stat label="Sessions" value={r.sessions.total} sub={Object.entries(r.sessions.byStatus).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ')} />
            <Stat label="Booked candidates" value={r.attendance.booked} tone="blue" sub={`${r.attendance.attended} attended`} />
            <Stat label="No-shows" value={r.attendance.noShow} tone="red" sub={`no-show rate ${pct(r.attendance.noShowRate)}`} />
            <Stat label="Pass rate" value={pct(r.passRate.rate)} tone="gold" sub={`${r.passRate.passed} of ${r.passRate.tested} tested`} />
          </div>
          <div className="card">
            <div className="card-head">
              <h2>By test centre</h2>
            </div>
            {r.byCentre.length === 0 ? (
              <div className="empty">No sessions in this period.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Centre</th>
                    <th>Sessions</th>
                    <th>Booked</th>
                    <th>No-show</th>
                    <th>Written pass</th>
                    <th>Practical pass</th>
                    <th>Overall</th>
                  </tr>
                </thead>
                <tbody>
                  {centres.rows.map((c) => (
                    <tr key={c.testCentreId}>
                      <td>
                        {c.name}
                        <div className="muted" style={{ fontSize: 12 }}>{c.region}</div>
                      </td>
                      <td>{c.sessions}</td>
                      <td>{c.booked}</td>
                      <td>
                        {c.noShow} <span className="muted">({pct(c.noShowRate)})</span>
                      </td>
                      <td>
                        {pct(c.writtenPassRate)} <span className="muted">n={c.written.tested}</span>
                      </td>
                      <td>
                        {pct(c.practicalPassRate)} <span className="muted">n={c.practical.tested}</span>
                      </td>
                      <td>
                        <strong>{pct(c.passRate)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {centres.pager}
          </div>
          <div className="card">
            <div className="card-head">
              <h2>By examiner / invigilator</h2>
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              Unusually high or low practical pass rates for one examiner are a signal for supervision.
            </p>
            {r.byExaminer.length === 0 ? (
              <div className="empty">No results in this period.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Written (supervised)</th>
                    <th>Practical</th>
                  </tr>
                </thead>
                <tbody>
                  {examiners.rows.map((e) => (
                    <tr key={e.examinerId}>
                      <td>{e.name}</td>
                      <td>{e.role.replaceAll('_', ' ')}</td>
                      <td>
                        {pct(e.writtenPassRate)} <span className="muted">n={e.written.tested}</span>
                      </td>
                      <td>
                        {pct(e.practicalPassRate)} <span className="muted">n={e.practical.tested}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {examiners.pager}
          </div>
        </>
      )}
    </>
  );
}
