'use client';

import { LICENCE_CATEGORIES, WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { Icon } from '@/components/Icons';
import { ErrorBox, Feedback, Field, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

interface SessionQuestion {
  id: string;
  text: string;
  textAm?: string | null;
  options: string[];
}

interface TestSession {
  id: string;
  driver: { ndin: string; fullName: string };
  category: string;
  deadline: string;
  passMark: number;
  testCentre?: string | null;
  submittedAt?: string | null;
  questions: SessionQuestion[];
}

interface TestResult {
  score: number;
  passed: boolean;
  correct: number;
  total: number;
  passMark: number;
  timedOut: boolean;
}

export default function TestingPage() {
  const { user } = useAuth();
  const isExaminer = hasRole(user, 'EXAMINER');
  const isBankManager = hasRole(user, 'MOL_REVIEWER');
  const canSeeSessions = hasRole(user, 'EXAMINER', 'LICENSING_OFFICER', 'MOL_REVIEWER');

  return (
    <>
      <h1>Written tests (CBT) &amp; question bank</h1>
      <p className="sub">
        Computer-based theory tests drawn at random from the national question bank. Scores are recorded automatically — manual entry of written scores is rejected by the
        system; the CBT is the only path. Pass mark: {WRITTEN_TEST_PASS_MARK}%.
      </p>
      {isExaminer && <TestConsole />}
      {!isExaminer && canSeeSessions && <SessionList />}
      {isBankManager && <QuestionBank />}
      {!isExaminer && !isBankManager && !canSeeSessions && <div className="card empty">Your role has no access to written testing.</div>}
    </>
  );
}

// ───────────────────────── Examiner console ─────────────────────────

function TestConsole() {
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [category, setCategory] = useState<string>('B2');
  const [testCentre, setTestCentre] = useState('');
  const [session, setSession] = useState<TestSession | null>(null);
  const [result, setResult] = useState<{ session: TestSession; result: TestResult } | null>(null);
  const start = useAction();
  const [listKey, setListKey] = useState(0);

  const begin = () => {
    if (!driver) return;
    void start.run(async () => {
      const s = await api<TestSession>('/written-tests', { body: { driverId: driver.id, category, testCentre: testCentre.trim() || undefined } });
      setResult(null);
      setSession(s);
      setListKey((k) => k + 1);
      return s;
    });
  };

  const resume = (id: string) => {
    void start.run(async () => {
      const s = await api<TestSession>(`/written-tests/${id}`);
      setResult(null);
      setSession(s);
      return s;
    });
  };

  return (
    <>
      {session && (
        <ExamRunner
          session={session}
          onDone={(r) => {
            setResult({ session, result: r });
            setSession(null);
            setDriver(null);
            setListKey((k) => k + 1);
          }}
          onClose={() => setSession(null)}
        />
      )}

      {result && <ResultCard session={result.session} result={result.result} onClose={() => setResult(null)} />}

      <div className="card">
        <div className="card-head">
          <h2>Start a written test</h2>
          <Icon name="lock" />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          The candidate must have a training record for the category. Questions are drawn at random; correct answers never leave the server.
        </p>
        <ErrorBox error={start.error} />
        <DriverPicker value={driver} onChange={setDriver} label="Candidate" />
        <div className="row">
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Test centre (optional)">
            <input value={testCentre} onChange={(e) => setTestCentre(e.target.value)} placeholder="e.g. Addis Ababa — Bole CBT" />
          </Field>
        </div>
        <button type="button" disabled={!driver || start.busy} onClick={begin}>
          {start.busy ? 'Starting…' : 'Start test'}
        </button>
      </div>

      <SessionList key={listKey} onResume={resume} />
    </>
  );
}

function fmtClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ExamRunner({ session, onDone, onClose }: { session: TestSession; onDone: (r: TestResult) => void; onClose: () => void }) {
  const n = session.questions.length;
  const [answers, setAnswers] = useState<number[]>(() => Array(n).fill(-1));
  const [idx, setIdx] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const submit = useAction();
  const autoSubmitted = useRef(false);

  const deadline = new Date(session.deadline).getTime();
  const remaining = deadline - now;
  const answered = answers.filter((a) => a >= 0).length;
  const q = session.questions[idx];

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const doSubmit = useCallback(() => {
    void submit.run(async () => {
      const r = await api<TestResult>(`/written-tests/${session.id}/submit`, { body: { answers } });
      onDone(r);
      return r;
    });
  }, [answers, onDone, session.id, submit]);

  // Submit automatically when time runs out (the server allows a short grace period).
  useEffect(() => {
    if (remaining <= 0 && !autoSubmitted.current && !submit.busy) {
      autoSubmitted.current = true;
      doSubmit();
    }
  }, [remaining, doSubmit, submit.busy]);

  const confirmSubmit = () => {
    const unanswered = n - answered;
    if (unanswered > 0 && !window.confirm(`${unanswered} question(s) are unanswered and will be marked wrong. Submit anyway?`)) return;
    if (unanswered === 0 && !window.confirm('Submit the test? Answers cannot be changed afterwards.')) return;
    doSubmit();
  };

  const urgent = remaining < 5 * 60_000;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'var(--bg)', overflowY: 'auto', padding: '28px 20px' }}>
      <div style={{ maxWidth: 880, margin: '0 auto' }}>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="muted" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5 }}>Written test · Category {session.category}</div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{session.driver.fullName}</div>
            <div className="mono muted">{session.driver.ndin}</div>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div className="muted" style={{ fontSize: 12 }}>Answered</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>
              {answered}/{n}
            </div>
          </div>
          <div
            style={{
              textAlign: 'center',
              padding: '8px 16px',
              borderRadius: 12,
              background: urgent ? 'var(--bad-bg)' : 'var(--brand-50)',
              color: urgent ? 'var(--bad)' : 'var(--brand-700)',
            }}
          >
            <div style={{ fontSize: 12 }}>Time left</div>
            <div className="mono" style={{ fontSize: 24, fontWeight: 700 }}>
              {fmtClock(remaining)}
            </div>
          </div>
        </div>

        <div style={{ height: 6, background: 'var(--line)', borderRadius: 999, overflow: 'hidden', margin: '-8px 0 20px' }}>
          <div style={{ height: '100%', width: `${n ? (answered / n) * 100 : 0}%`, background: 'var(--brand)', transition: 'width .2s' }} />
        </div>

        {q ? (
          <div className="card">
            <div className="muted" style={{ marginBottom: 6 }}>
              Question {idx + 1} of {n}
            </div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{q.text}</div>
            {q.textAm && <div style={{ fontSize: 16, color: 'var(--ink-2)', marginTop: 4 }}>{q.textAm}</div>}
            <div style={{ display: 'grid', gap: 10, marginTop: 18 }}>
              {q.options.map((opt, i) => {
                const selected = answers[idx] === i;
                return (
                  <label
                    key={i}
                    style={{
                      display: 'flex',
                      gap: 12,
                      alignItems: 'center',
                      padding: '12px 14px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      fontWeight: 400,
                      border: `2px solid ${selected ? 'var(--brand)' : 'var(--line)'}`,
                      background: selected ? 'var(--brand-50)' : 'var(--panel)',
                    }}
                  >
                    <input
                      type="radio"
                      name={`q-${q.id}`}
                      style={{ width: 'auto' }}
                      checked={selected}
                      disabled={submit.busy}
                      onChange={() => setAnswers((a) => a.map((v, j) => (j === idx ? i : v)))}
                    />
                    <strong style={{ width: 20 }}>{String.fromCharCode(65 + i)}.</strong>
                    <span>{opt}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="card empty">This session has no questions.</div>
        )}

        <ErrorBox error={submit.error} />

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="secondary" disabled={idx === 0} onClick={() => setIdx((i) => i - 1)}>
            ← Previous
          </button>
          <button type="button" className="secondary" disabled={idx >= n - 1} onClick={() => setIdx((i) => i + 1)}>
            Next →
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" className="secondary" onClick={() => window.confirm('Leave the test screen? The session stays open until its deadline and can be resumed, but answers given so far are lost.') && onClose()}>
            Leave
          </button>
          <button type="button" disabled={submit.busy} onClick={confirmSubmit}>
            {submit.busy ? 'Submitting…' : 'Submit test'}
          </button>
        </div>

        <div className="card" style={{ marginTop: 20 }}>
          <div className="muted" style={{ marginBottom: 8 }}>Jump to question</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {session.questions.map((qq, i) => (
              <button
                type="button"
                key={qq.id}
                className={answers[i] >= 0 ? undefined : 'secondary'}
                onClick={() => setIdx(i)}
                style={{ width: 40, padding: '6px 0', outline: i === idx ? '2px solid var(--accent)' : undefined }}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ResultCard({ session, result, onClose }: { session: TestSession; result: TestResult; onClose: () => void }) {
  return (
    <div className="card" style={{ borderColor: result.passed ? 'var(--ok)' : 'var(--bad)', borderWidth: 2 }}>
      <div className="card-head">
        <h2>Test result — {session.driver.fullName}</h2>
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
        <div
          style={{
            width: 110,
            height: 110,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: result.passed ? 'var(--ok-bg)' : 'var(--bad-bg)',
            color: result.passed ? 'var(--ok)' : 'var(--bad)',
            fontSize: 30,
            fontWeight: 800,
          }}
        >
          {result.score}%
        </div>
        <div>
          <div style={{ fontSize: 22, fontWeight: 800, color: result.passed ? 'var(--ok)' : 'var(--bad)' }}>{result.passed ? 'PASSED' : 'FAILED'}</div>
          <div>
            {result.correct} of {result.total} correct · pass mark {result.passMark}%
          </div>
          <div className="muted">
            Category {session.category} · <span className="mono">{session.driver.ndin}</span>
          </div>
          {result.timedOut && <div className="alert bad" style={{ marginTop: 8 }}>Submitted after the time limit — answers were not counted.</div>}
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>The result has been recorded in the national database.</div>
        </div>
      </div>
    </div>
  );
}

function SessionList({ onResume }: { onResume?: (id: string) => void }) {
  const { data, error, loading, reload } = useApi<any[]>('/written-tests');
  return (
    <div className="card">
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
                {onResume && <th />}
              </tr>
            </thead>
            <tbody>
              {data.map((s) => {
                const open = !s.submittedAt && Date.now() - new Date(s.startedAt).getTime() < 45 * 60_000;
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
                      {s.submittedAt ? (
                        <>
                          <span className={`badge ${s.passed ? 'ok' : 'bad'}`}>{s.passed ? 'PASSED' : 'FAILED'}</span> <strong>{s.score}%</strong>
                        </>
                      ) : open ? (
                        <span className="badge warn">IN PROGRESS</span>
                      ) : (
                        <span className="badge bad">ABANDONED</span>
                      )}
                    </td>
                    {onResume && (
                      <td>
                        {open && (
                          <button type="button" className="secondary" onClick={() => onResume(s.id)}>
                            Resume
                          </button>
                        )}
                      </td>
                    )}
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

// ───────────────────────── Question bank ─────────────────────────

function QuestionBank() {
  const [filter, setFilter] = useState('');
  const { data, error, loading, reload } = useApi<any[]>(`/question-bank${filter ? `?category=${filter}` : ''}`);
  const add = useAction();
  const toggle = useAction();

  const [category, setCategory] = useState('');
  const [text, setText] = useState('');
  const [textAm, setTextAm] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correct, setCorrect] = useState(0);

  const reset = () => {
    setText('');
    setTextAm('');
    setOptions(['', '', '', '']);
    setCorrect(0);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const filled = options.map((o) => o.trim());
    if (filled.some((o) => !o)) {
      void add.run(async () => {
        throw new Error('Fill in every option or remove the empty ones');
      });
      return;
    }
    void add.run(async () => {
      const r = await api('/question-bank', { body: { category: category || undefined, text: text.trim(), textAm: textAm.trim() || undefined, options: filled, correctIndex: correct } });
      reset();
      reload();
      return r;
    }, 'Question added to the bank');
  };

  const active = data?.filter((q) => q.active).length ?? 0;

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Add a question</h2>
          <span className="total">2–6 options</span>
        </div>
        <Feedback error={add.error} message={add.message} />
        <form onSubmit={submit}>
          <div className="row">
            <Field label="Category">
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">General (all categories)</option>
                {LICENCE_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Question (English)">
            <textarea value={text} onChange={(e) => setText(e.target.value)} required minLength={5} rows={2} />
          </Field>
          <Field label="ጥያቄ (Amharic, optional)">
            <textarea value={textAm} onChange={(e) => setTextAm(e.target.value)} rows={2} />
          </Field>
          <div className="field">
            <label>Options — select the correct answer</label>
            <div style={{ display: 'grid', gap: 8 }}>
              {options.map((o, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="radio" name="correct" style={{ width: 'auto' }} checked={correct === i} onChange={() => setCorrect(i)} title="Correct answer" />
                  <strong style={{ width: 18 }}>{String.fromCharCode(65 + i)}</strong>
                  <input
                    value={o}
                    onChange={(e) => setOptions((arr) => arr.map((v, j) => (j === i ? e.target.value : v)))}
                    placeholder={`Option ${String.fromCharCode(65 + i)}`}
                    style={{ borderColor: correct === i ? 'var(--ok)' : undefined }}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={options.length <= 2}
                    onClick={() => {
                      setOptions((arr) => arr.filter((_, j) => j !== i));
                      setCorrect((c) => (c === i ? 0 : c > i ? c - 1 : c));
                    }}
                    title="Remove option"
                  >
                    <Icon name="x" size={14} />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="secondary" style={{ marginTop: 8 }} disabled={options.length >= 6} onClick={() => setOptions((arr) => [...arr, ''])}>
              + Add option
            </button>
          </div>
          <button disabled={add.busy}>{add.busy ? 'Saving…' : 'Add question'}</button>
        </form>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Question bank</h2>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 'auto' }}>
              <option value="">All categories</option>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c} (+ general)
                </option>
              ))}
            </select>
            {data && (
              <span className="total">
                {active} active / {data.length}
              </span>
            )}
          </div>
        </div>
        <Feedback error={toggle.error} message={toggle.message} />
        <ErrorBox error={error} />
        {loading && !data && <div className="empty">Loading…</div>}
        {data && data.length === 0 && <div className="empty">No questions yet. A test needs at least 10 active questions for the category.</div>}
        {data && data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Question</th>
                  <th>Options</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.map((q) => (
                  <tr key={q.id} style={{ opacity: q.active ? 1 : 0.55 }}>
                    <td className="mono">{q.category ?? <span className="badge">GENERAL</span>}</td>
                    <td style={{ maxWidth: 360 }}>
                      {q.text}
                      {q.textAm && <div className="muted">{q.textAm}</div>}
                    </td>
                    <td>
                      <ol type="A" style={{ margin: 0, paddingLeft: 18 }}>
                        {(q.options as string[]).map((o, i) => (
                          <li key={i} style={i === q.correctIndex ? { color: 'var(--ok)', fontWeight: 700 } : undefined}>
                            {o} {i === q.correctIndex && <Icon name="check" size={13} />}
                          </li>
                        ))}
                      </ol>
                    </td>
                    <td>
                      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          style={{ width: 'auto' }}
                          checked={q.active}
                          disabled={toggle.busy}
                          onChange={(e) => {
                            const next = e.target.checked;
                            void toggle.run(async () => {
                              const r = await api(`/question-bank/${q.id}`, { method: 'PATCH', body: { active: next } });
                              reload();
                              return r;
                            });
                          }}
                        />
                        {q.active ? 'Active' : 'Inactive'}
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
