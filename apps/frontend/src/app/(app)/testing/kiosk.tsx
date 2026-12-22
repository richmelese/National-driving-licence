'use client';

/**
 * Full-screen CBT kiosk (ported from the sister project's exam-kiosk-view): question navigator,
 * answered / flagged states, server-side countdown, image options in a grid, language switcher
 * limited to the languages the drawn questions exist in, per-answer autosave, and proctoring
 * (fullscreen, tab / blur, in-browser camera detection) reported to the server, which submits the
 * test automatically at the session's violation limit.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError } from '@/lib/api';
import { analyzeFrame, loadProctorModel, openWebcam } from '@/lib/proctor';

export interface KioskQuestion {
  id: string;
  number: number;
  topic: string;
  points: number;
  text: string;
  textAm?: string | null;
  options: string[];
  imageUrl: string | null;
  optionImages: (string | null)[];
  optionLayout: 'LIST' | 'GRID';
  texts: Record<string, { text: string; options: string[] }>;
}

export interface KioskSession {
  id: string;
  driverId: string;
  driver: { ndin: string; fullName: string; fullNameAm?: string | null } | null;
  category: string;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'TIMED_OUT' | 'TERMINATED' | 'VOID';
  expiresAt: string;
  remainingSeconds: number;
  durationMinutes: number;
  passMark: number;
  language: string;
  languageName: string;
  languages: { code: string; name: string }[];
  cameraRequired: boolean;
  maxViolations: number;
  violationCount: number;
  testCentre?: string | null;
  questions: KioskQuestion[];
  answers: number[];
  flags: boolean[];
}

export interface KioskResult {
  sessionId: string;
  status: string;
  score: number;
  passed: boolean;
  correct: number;
  total: number;
  passMark: number;
  timedOut: boolean;
  terminated: boolean;
  violationCount: number;
}

type Violation = 'FULLSCREEN_EXIT' | 'TAB_HIDDEN' | 'WINDOW_BLUR' | 'PHONE_DETECTED' | 'FACE_ABSENT' | 'MULTIPLE_PEOPLE' | 'CAMERA_OFF' | 'SCREENSHOT_KEY';

const ALERT_TEXT: Record<Violation, { title: string; body: string }> = {
  FULLSCREEN_EXIT: { title: 'Full-screen mode was left', body: 'The test must stay in full screen. Return to the test to continue.' },
  TAB_HIDDEN: { title: 'The test window was left', body: 'Switching tabs or applications during the test is not allowed.' },
  WINDOW_BLUR: { title: 'The test window lost focus', body: 'Keep the test window active until you submit.' },
  PHONE_DETECTED: { title: 'Phone or camera detected', body: 'Mobile phones and cameras are not allowed. Put the device away and call the invigilator.' },
  FACE_ABSENT: { title: 'Candidate not visible', body: 'Stay seated in front of the camera. The alert clears when you are visible again.' },
  MULTIPLE_PEOPLE: { title: 'More than one person detected', body: 'Only the candidate may be in front of the kiosk.' },
  CAMERA_OFF: { title: 'Camera required', body: 'This session requires the camera. Allow camera access or call the invigilator.' },
  SCREENSHOT_KEY: { title: 'Screenshot or print blocked', body: 'Copying, printing or photographing questions is not allowed.' },
};

const LETTERS = 'ABCDEF';

function fmtClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function ExamKiosk({ session, onEnded, onLeave }: { session: KioskSession; onEnded: (r: KioskResult | null) => void; onLeave: () => void }) {
  const n = session.questions.length;
  const [started, setStarted] = useState(false);
  const [answers, setAnswers] = useState<number[]>(() => session.answers.slice());
  const [flags, setFlags] = useState<boolean[]>(() => session.flags.slice());
  const [idx, setIdx] = useState(() => Math.max(0, session.answers.findIndex((a) => a < 0)));
  const [lang, setLang] = useState(session.language);
  const deadline = useRef(Date.now() + session.remainingSeconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [violations, setViolations] = useState(session.violationCount);
  const [alert, setAlert] = useState<Violation | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState<'off' | 'starting' | 'on' | 'failed'>('off');
  const [model, setModel] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [personVisible, setPersonVisible] = useState(true);
  const ended = useRef(false);
  const leaving = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const modelRef = useRef<unknown>(null);
  const lastSent = useRef<Record<string, number>>({});

  const finish = useCallback(
    (r: KioskResult | null) => {
      if (ended.current) return;
      ended.current = true;
      leaving.current = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      onEnded(r);
    },
    [onEnded],
  );

  /** Server said the test is over (time, limit, other kiosk): show the scorecard. */
  const endedByServer = useCallback(
    (e: unknown) => {
      const msg = e instanceof ApiError ? e.details.join(' ') : e instanceof Error ? e.message : '';
      if (/Time is up|already ended|already been submitted/.test(msg)) {
        finish(null);
        return true;
      }
      return false;
    },
    [finish],
  );

  const report = useCallback(
    async (type: Violation, detail?: string) => {
      if (ended.current || leaving.current) return;
      const t = Date.now();
      if (t - (lastSent.current[type] ?? 0) < 8000) return; // one report per episode
      lastSent.current[type] = t;
      setAlert(type);
      try {
        const r = await api<{ recorded: boolean; violationCount: number; status: string; result?: KioskResult }>(`/written-tests/${session.id}/violation`, { body: { type, detail } });
        setViolations(r.violationCount);
        if (r.result || (r.status && r.status !== 'IN_PROGRESS')) finish(r.result ?? null);
      } catch (e) {
        endedByServer(e);
      }
    },
    [session.id, finish, endedByServer],
  );

  // Countdown from the server's remaining time.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const remaining = (deadline.current - now) / 1000;

  const submit = useCallback(async () => {
    if (ended.current) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await api<KioskResult>(`/written-tests/${session.id}/submit`, { body: {} });
      finish(r);
    } catch (e) {
      if (!endedByServer(e)) setError(e instanceof ApiError ? e.details.join(' ') : String(e));
    } finally {
      setSubmitting(false);
    }
  }, [session.id, finish, endedByServer]);

  // Time up: the server grades the answers saved so far.
  useEffect(() => {
    if (remaining <= 0 && !ended.current && !submitting) void submit();
  }, [remaining, submit, submitting]);

  // ───── Proctoring: fullscreen, tab / focus, keys ─────
  useEffect(() => {
    if (!started) return;
    const onFs = () => {
      if (!document.fullscreenElement) void report('FULLSCREEN_EXIT');
    };
    const onVis = () => {
      if (document.hidden) void report('TAB_HIDDEN');
    };
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      // A tab switch fires blur and visibilitychange together: count it once, as TAB_HIDDEN.
      blurTimer = setTimeout(() => {
        if (!document.hidden) void report('WINDOW_BLUR');
      }, 400);
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.key === 'PrintScreen' || ((e.ctrlKey || e.metaKey) && (k === 'p' || k === 's' || k === 'c')) || (e.metaKey && e.shiftKey && ['3', '4', '5'].includes(k))) {
        e.preventDefault();
        void report('SCREENSHOT_KEY', e.key);
      }
    };
    const onMenu = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', onMenu);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onMenu);
    };
  }, [started, report]);

  // ───── Proctoring: camera and in-browser detection ─────
  const startCamera = useCallback(async () => {
    if (!session.cameraRequired) return;
    setCamera('starting');
    try {
      const stream = streamRef.current?.active ? streamRef.current : await openWebcam();
      streamRef.current = stream;
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => {
          setCamera('failed');
          void report('CAMERA_OFF', 'camera stream stopped');
        };
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCamera('on');
      setAlert((a) => (a === 'CAMERA_OFF' ? null : a));
    } catch (e) {
      setCamera('failed');
      void report('CAMERA_OFF', e instanceof Error ? e.name : 'camera unavailable');
    }
  }, [session.cameraRequired, report]);

  useEffect(() => {
    if (!started || !session.cameraRequired) return;
    void startCamera();
    setModel('loading');
    void loadProctorModel().then((m) => {
      modelRef.current = m;
      setModel(m ? 'ready' : 'failed');
    });
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [started, session.cameraRequired, startCamera]);

  useEffect(() => {
    if (!started || camera !== 'on' || model !== 'ready') return;
    let absent = 0;
    let crowd = 0;
    let phone = 0;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || !videoRef.current) return;
      busy = true;
      const a = await analyzeFrame(videoRef.current, modelRef.current);
      busy = false;
      if (!a) return;
      absent = a.persons === 0 ? absent + 1 : 0;
      crowd = a.persons > 1 ? crowd + 1 : 0;
      phone = a.phone ? phone + 1 : 0;
      setPersonVisible(a.persons > 0);
      if (absent >= 4) void report('FACE_ABSENT', 'no person in view');
      else if (a.persons > 0) setAlert((x) => (x === 'FACE_ABSENT' ? null : x));
      if (crowd >= 2) void report('MULTIPLE_PEOPLE', `${a.persons} people`);
      if (phone >= 2 || a.phoneConfidence >= 70) void report('PHONE_DETECTED', `${a.phoneType} ${a.phoneConfidence}%`);
    }, 1000);
    return () => clearInterval(timer);
  }, [started, camera, model, report]);

  // ───── Answers (autosave) ─────
  const save = useCallback(
    async (q: KioskQuestion, body: { answer?: number | null; flagged?: boolean }) => {
      setSaveState('saving');
      try {
        await api(`/written-tests/${session.id}/answer`, { body: { questionId: q.id, ...body } });
        setSaveState('saved');
      } catch (e) {
        if (!endedByServer(e)) setSaveState('error');
      }
    },
    [session.id, endedByServer],
  );

  const choose = (i: number) => {
    const q = session.questions[idx];
    setAnswers((a) => a.map((v, j) => (j === idx ? i : v)));
    void save(q, { answer: i });
  };
  const toggleFlag = () => {
    const q = session.questions[idx];
    const f = !flags[idx];
    setFlags((x) => x.map((v, j) => (j === idx ? f : v)));
    void save(q, { flagged: f });
  };

  const begin = async () => {
    await document.documentElement.requestFullscreen?.().catch(() => undefined);
    setStarted(true);
  };
  const resume = async () => {
    setAlert(null);
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.().catch(() => undefined);
    if (session.cameraRequired && camera === 'failed') void startCamera();
  };
  const leave = () => {
    if (!window.confirm('Leave the kiosk? Answers are saved; the test keeps running until its deadline and can be resumed from the console.')) return;
    leaving.current = true;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onLeave();
  };
  const confirmSubmit = () => {
    const open = answers.filter((a) => a < 0).length;
    const flagged = flags.filter(Boolean).length;
    const msg = [open ? `${open} question(s) unanswered (marked wrong).` : 'All questions answered.', flagged ? `${flagged} flagged for review.` : '', 'Submit the test? Answers cannot be changed afterwards.'].filter(Boolean).join('\n');
    if (window.confirm(msg)) void submit();
  };

  const q = session.questions[idx];
  const t = q ? q.texts[lang] ?? { text: q.text, options: q.options } : null;
  const answered = answers.filter((a) => a >= 0).length;
  const flaggedCount = flags.filter(Boolean).length;
  const urgent = remaining < 300;
  const grid = q?.optionLayout === 'GRID' && q.optionImages.some(Boolean);

  const body = (
    <div className="kiosk" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--bg)', overflow: 'auto', userSelect: 'none' }}>
      {/* Watermark: discourages photographing the screen. */}
      <div aria-hidden style={{ position: 'fixed', inset: 0, pointerEvents: 'none', opacity: 0.045, fontSize: 22, fontWeight: 800, display: 'flex', flexWrap: 'wrap', gap: 80, padding: 40, transform: 'rotate(-18deg)', overflow: 'hidden', color: 'var(--ink)' }}>
        {Array.from({ length: 30 }, (_, i) => (
          <span key={i}>
            {session.driver?.ndin} · {session.id.slice(0, 8)}
          </span>
        ))}
      </div>

      <header style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--panel)', borderBottom: '1px solid var(--line)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ maxWidth: 1240, margin: '0 auto', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Theory test · Category {session.category} · pass mark {session.passMark}%
            </div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{session.driver?.fullName}</div>
            <div className="mono muted" style={{ fontSize: 12 }}>
              {session.driver?.ndin}
            </div>
          </div>
          {session.languages.length > 1 && (
            <div role="group" aria-label="Language" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {session.languages.map((l) => (
                <button key={l.code} type="button" className={l.code === lang ? undefined : 'secondary'} style={{ padding: '5px 10px', fontSize: 13 }} onClick={() => setLang(l.code)}>
                  {l.name}
                </button>
              ))}
            </div>
          )}
          <div style={{ textAlign: 'center' }}>
            <div className="muted" style={{ fontSize: 11 }}>Answered</div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>
              {answered}/{n}
            </div>
          </div>
          <div style={{ textAlign: 'center' }} title="Proctoring violations recorded / limit before automatic submission">
            <div className="muted" style={{ fontSize: 11 }}>Violations</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: violations ? 'var(--bad)' : undefined }}>
              {violations}/{session.maxViolations}
            </div>
          </div>
          <div style={{ textAlign: 'center', padding: '6px 16px', borderRadius: 12, background: urgent ? 'var(--bad-bg)' : 'var(--brand-50)', color: urgent ? 'var(--bad)' : 'var(--brand-700)' }}>
            <div style={{ fontSize: 11 }}>Time left</div>
            <div className="mono" style={{ fontSize: 24, fontWeight: 800 }} aria-live="off">
              {fmtClock(remaining)}
            </div>
          </div>
        </div>
        <div style={{ height: 4, background: 'var(--line)' }}>
          <div style={{ height: '100%', width: `${n ? (answered / n) * 100 : 0}%`, background: 'var(--brand)', transition: 'width .2s' }} />
        </div>
      </header>

      {!started ? (
        <div style={{ maxWidth: 760, margin: '40px auto', padding: '0 20px' }}>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>Before you start</h2>
            <ul style={{ lineHeight: 1.7, paddingLeft: 20 }}>
              <li>
                {n} questions, {session.durationMinutes} minutes. The clock is kept by the server and keeps running if this screen is closed.
              </li>
              <li>Every answer is saved as soon as you choose it. You can flag questions to review them before submitting.</li>
              <li>The test runs in full screen. Leaving full screen, switching windows or using screenshot keys is recorded.</li>
              <li>
                After <strong>{session.maxViolations}</strong> recorded violations the test is submitted automatically.
              </li>
            </ul>
            {session.cameraRequired ? (
              <div className="alert" style={{ marginTop: 12 }}>
                <strong>Camera proctoring.</strong> This session uses the camera to check that you are present and that no phone is used. Detection runs only inside this
                browser: <strong>no video or images are uploaded or stored</strong>. Only the type and time of a violation is recorded.
              </div>
            ) : (
              <div className="alert" style={{ marginTop: 12 }}>
                Camera proctoring is off for this session; the invigilator supervises the room.
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button type="button" onClick={begin}>
                {session.answers.some((a) => a >= 0) ? 'Resume the test' : 'Start the test'}
              </button>
              <button type="button" className="secondary" onClick={onLeave}>
                Back to console
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ maxWidth: 1240, margin: '0 auto', padding: '20px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 280px', gap: 20, alignItems: 'start' }}>
          <main>
            {q && t ? (
              <div className="card" style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <span className="badge">
                    Question {idx + 1} of {n}
                  </span>
                  {q.points > 1 && <span className="badge">{q.points} points</span>}
                  <div style={{ flex: 1 }} />
                  <button type="button" className={flags[idx] ? undefined : 'secondary'} onClick={toggleFlag} style={flags[idx] ? { background: 'var(--warn)', borderColor: 'var(--warn)' } : undefined} aria-pressed={flags[idx]}>
                    {flags[idx] ? '⚑ Flagged for review' : '⚐ Flag for review'}
                  </button>
                </div>
                <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.4 }}>{t.text}</div>
                {q.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={q.imageUrl} alt="" draggable={false} style={{ display: 'block', maxWidth: '100%', maxHeight: 300, margin: '14px auto 0', borderRadius: 10, border: '1px solid var(--line)' }} />
                )}
                <div style={{ display: 'grid', gridTemplateColumns: grid ? 'repeat(2, minmax(0, 1fr))' : '1fr', gap: 12, marginTop: 18 }} role="radiogroup">
                  {t.options.map((opt, i) => {
                    const sel = answers[idx] === i;
                    const img = q.optionImages[i];
                    return (
                      <button
                        key={i}
                        type="button"
                        role="radio"
                        aria-checked={sel}
                        onClick={() => choose(i)}
                        style={{
                          display: 'flex',
                          flexDirection: grid ? 'column' : 'row',
                          alignItems: 'center',
                          gap: 12,
                          textAlign: 'left',
                          padding: grid ? 14 : '13px 16px',
                          borderRadius: 12,
                          fontWeight: 500,
                          color: 'var(--ink)',
                          border: `2px solid ${sel ? 'var(--brand)' : 'var(--line)'}`,
                          background: sel ? 'var(--brand-50)' : 'var(--panel)',
                          boxShadow: sel ? '0 0 0 3px var(--ring)' : 'none',
                          minHeight: grid ? 170 : undefined,
                        }}
                      >
                        <span style={{ width: 30, height: 30, flex: '0 0 30px', borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 800, background: sel ? 'var(--brand)' : 'var(--line)', color: sel ? '#fff' : 'var(--ink)', alignSelf: grid ? 'flex-start' : 'center' }}>
                          {LETTERS[i]}
                        </span>
                        {img && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={img} alt={`Option ${LETTERS[i]}`} draggable={false} style={{ height: grid ? 120 : 60, maxWidth: '100%', objectFit: 'contain' }} />
                        )}
                        {opt && <span style={{ fontSize: 16 }}>{opt}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="card empty">This test has no questions.</div>
            )}
            {error && <div className="alert bad">{error}</div>}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="secondary" disabled={idx === 0} onClick={() => setIdx((i) => i - 1)}>
                ← Previous
              </button>
              <button type="button" className="secondary" disabled={idx >= n - 1} onClick={() => setIdx((i) => i + 1)}>
                Next →
              </button>
              <span className="muted" style={{ fontSize: 13 }}>
                {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? <span style={{ color: 'var(--bad)' }}>Not saved — check the connection</span> : 'All answers saved'}
              </span>
              <div style={{ flex: 1 }} />
              <button type="button" disabled={submitting} onClick={confirmSubmit}>
                {submitting ? 'Submitting…' : 'Submit test'}
              </button>
            </div>
          </main>

          <aside style={{ position: 'sticky', top: 110, display: 'grid', gap: 16 }}>
            <div className="card" style={{ margin: 0 }}>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>Questions</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
                {session.questions.map((qq, i) => {
                  const done = answers[i] >= 0;
                  return (
                    <button
                      type="button"
                      key={qq.id}
                      onClick={() => setIdx(i)}
                      aria-label={`Question ${i + 1}${done ? ', answered' : ''}${flags[i] ? ', flagged' : ''}`}
                      style={{
                        position: 'relative',
                        padding: '7px 0',
                        fontWeight: 700,
                        borderRadius: 8,
                        border: `2px solid ${i === idx ? 'var(--accent)' : done ? 'var(--brand)' : 'var(--line)'}`,
                        background: done ? 'var(--brand)' : 'var(--panel)',
                        color: done ? '#fff' : 'var(--ink)',
                      }}
                    >
                      {i + 1}
                      {flags[i] && <span style={{ position: 'absolute', top: -6, right: -5, width: 13, height: 13, borderRadius: '50%', background: 'var(--warn)', border: '2px solid var(--panel)' }} />}
                    </button>
                  );
                })}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 10, display: 'grid', gap: 3 }}>
                <span>■ answered {answered} · □ open {n - answered}</span>
                <span style={{ color: flaggedCount ? 'var(--warn)' : undefined }}>● flagged {flaggedCount}</span>
              </div>
            </div>
            {session.cameraRequired && (
              <div className="card" style={{ margin: 0 }}>
                <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: camera === 'on' ? (personVisible ? 'var(--ok)' : 'var(--warn)') : 'var(--bad)' }} />
                  Camera proctoring
                </div>
                <video ref={videoRef} muted playsInline style={{ width: '100%', borderRadius: 8, background: '#111', aspectRatio: '4 / 3', transform: 'scaleX(-1)' }} />
                <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                  {camera === 'failed'
                    ? 'No camera — violation recorded; call the invigilator.'
                    : model === 'loading'
                      ? 'Loading on-device detector…'
                      : model === 'failed'
                        ? 'Detector unavailable on this kiosk; the invigilator supervises.'
                        : 'Analysed in this browser only — nothing is uploaded.'}
                </div>
              </div>
            )}
            <button type="button" className="secondary" onClick={leave} style={{ fontSize: 12 }}>
              Invigilator: leave kiosk (test keeps running)
            </button>
          </aside>
        </div>
      )}

      {alert && started && (
        <div role="alertdialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 3, background: 'rgba(60, 8, 8, 0.86)', display: 'grid', placeItems: 'center', padding: 20 }}>
          <div className="card" style={{ maxWidth: 520, textAlign: 'center', borderTop: '6px solid var(--bad)' }}>
            <div style={{ fontSize: 44, lineHeight: 1 }}>⚠</div>
            <h2 style={{ margin: '8px 0', color: 'var(--bad)' }}>Security alert: {ALERT_TEXT[alert].title}</h2>
            <p>{ALERT_TEXT[alert].body}</p>
            <p style={{ fontWeight: 700 }}>
              Violations recorded: {violations} of {session.maxViolations}.{' '}
              {violations >= session.maxViolations - 1 ? 'One more and the test is submitted automatically.' : ''}
            </p>
            {alert === 'FACE_ABSENT' && !personVisible ? (
              <p className="muted">Waiting until you are visible in front of the camera…</p>
            ) : (
              <button type="button" onClick={resume}>
                Return to the test
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return typeof document === 'undefined' ? null : createPortal(body, document.body);
}
