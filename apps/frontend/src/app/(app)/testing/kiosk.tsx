'use client';

/**
 * Full-screen CBT kiosk (ported from the sister project's exam-kiosk-view): pre-flight checks,
 * question navigator, answered / flagged states, server-side countdown, image options in a grid,
 * language switcher limited to the languages the drawn questions exist in (the kiosk chrome
 * follows it), per-answer autosave, and proctoring (fullscreen, tab / blur, keys, camera
 * liveness, in-browser presence / phone detection) reported to the server, which submits the
 * test automatically at the session's violation limit.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icons';
import { api, ApiError } from '@/lib/api';
import { examT } from '@/lib/exam-i18n';
import { analyzeFrame, detectFacesNative, hasNativeFaceDetector, isCameraLive, loadProctorModel, openWebcam } from '@/lib/proctor';

export interface KioskQuestion {
  id: string;
  number: number;
  topic: string;
  topicName?: string | null;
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
  attemptNumber?: number | null;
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

const ALERT_KEY = {
  FULLSCREEN_EXIT: 'securityWarningFullscreen',
  TAB_HIDDEN: 'securityWarningBlur',
  WINDOW_BLUR: 'securityWarningBlur',
  PHONE_DETECTED: 'securityWarningPhone',
  FACE_ABSENT: 'securityWarningFace',
  MULTIPLE_PEOPLE: 'securityWarningCrowd',
  CAMERA_OFF: 'securityWarningCameraOff',
  SCREENSHOT_KEY: 'securityWarningScreenshot',
} as const;

/** Server error codes meaning the test is already over (time up, limit reached, ended elsewhere). */
const ENDED_CODES = new Set(['EXAM_SESSION_EXPIRED', 'EXAM_SESSION_NOT_ACTIVE']);

const LETTERS = 'ABCDEF';
/** Face / person absent for this long raises the alert. */
const ABSENT_MS = 1800;

function fmtClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

type CameraState = 'off' | 'starting' | 'on' | 'failed';
type ModelState = 'idle' | 'loading' | 'ready' | 'failed';

export function ExamKiosk({ session, onEnded, onLeave }: { session: KioskSession; onEnded: (r: KioskResult | null) => void; onLeave: () => void }) {
  const n = session.questions.length;
  const [started, setStarted] = useState(false);
  const [consent, setConsent] = useState(false);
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
  const [dialog, setDialog] = useState<'submit' | 'leave' | null>(null);
  const [camera, setCamera] = useState<CameraState>('off');
  const cameraRef = useRef<CameraState>('off');
  cameraRef.current = camera;
  const [model, setModel] = useState<ModelState>('idle');
  const [presence, setPresence] = useState<'unknown' | 'present' | 'absent'>('unknown');
  const [announce, setAnnounce] = useState('');
  const ended = useRef(false);
  const leaving = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const modelRef = useRef<unknown>(null);
  const lastSent = useRef<Record<string, number>>({});
  const tr = examT(lang);

  /** Bumped whenever the camera is released, so a getUserMedia call still in flight discards its stream. */
  const camGen = useRef(0);
  const stopCamera = useCallback(() => {
    camGen.current++;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const finish = useCallback(
    (r: KioskResult | null) => {
      if (ended.current) return;
      ended.current = true;
      leaving.current = true;
      stopCamera();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      onEnded(r);
    },
    [onEnded, stopCamera],
  );

  /** Server said the test is over (time, limit, other kiosk): show the scorecard. */
  const endedByServer = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.code && ENDED_CODES.has(e.code)) {
        finish(null);
        return true;
      }
      // Older servers send no code: fall back to the message.
      const msg = e instanceof ApiError ? e.details.join(' ') : e instanceof Error ? e.message : '';
      if (/Time is up|already ended|already been submitted|expired|not active/i.test(msg)) {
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
      setAlert(type);
      const t = Date.now();
      if (t - (lastSent.current[type] ?? 0) < 8000) return; // one report per episode
      lastSent.current[type] = t;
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

  // Screen-reader announcements at 5 and 1 minute.
  const announced = useRef<{ five: boolean; one: boolean }>({ five: remaining <= 300, one: remaining <= 60 });
  useEffect(() => {
    if (!started) return;
    if (remaining <= 300 && remaining > 60 && !announced.current.five) {
      announced.current.five = true;
      setAnnounce(tr('fiveMinutesLeft'));
    } else if (remaining <= 60 && remaining > 0 && !announced.current.one) {
      announced.current.one = announced.current.five = true;
      setAnnounce(tr('oneMinuteLeft'));
    }
  }, [remaining, started, tr]);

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
      const ctrl = e.ctrlKey || e.metaKey;
      // Developer tools: blocked silently (no violation).
      if ((ctrl && e.shiftKey && ['i', 'j', 'c'].includes(k)) || (e.metaKey && e.altKey && ['i', 'j', 'c'].includes(k)) || (ctrl && !e.shiftKey && k === 'u')) {
        e.preventDefault();
        return;
      }
      if (
        e.key === 'PrintScreen' ||
        e.key === 'F12' ||
        (ctrl && e.shiftKey && k === 's') ||
        (ctrl && !e.shiftKey && (k === 'p' || k === 's' || k === 'c')) ||
        (e.metaKey && e.shiftKey && ['3', '4', '5'].includes(k))
      ) {
        e.preventDefault();
        void report('SCREENSHOT_KEY', e.key);
      }
    };
    const onMenu = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('contextmenu', onMenu);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('contextmenu', onMenu);
    };
  }, [started, report]);

  // ───── Camera: acquired on the pre-flight screen, the same stream is used during the test ─────
  /** Attaches the open stream to whichever <video> is mounted (pre-flight preview or test sidebar). */
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      void el.play().catch(() => undefined);
    }
  }, []);

  const startCamera = useCallback(async () => {
    if (!session.cameraRequired) return;
    setCamera('starting');
    const gen = camGen.current;
    try {
      const current = streamRef.current;
      const reusable = !!current?.active && current.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled && !t.muted);
      if (current && !reusable) {
        current.getTracks().forEach((t) => t.stop()); // dead or muted: reopen the device
        streamRef.current = null;
      }
      let stream = reusable && current ? current : await openWebcam();
      if (gen !== camGen.current || ended.current || leaving.current) {
        if (stream !== streamRef.current) stream.getTracks().forEach((t) => t.stop());
        return;
      }
      if (streamRef.current?.active && streamRef.current !== stream && !reusable) {
        // Another call won the race: keep its stream.
        stream.getTracks().forEach((t) => t.stop());
        stream = streamRef.current;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCamera('on');
      setAlert((a) => (a === 'CAMERA_OFF' ? null : a));
    } catch {
      setCamera('failed');
    }
  }, [session.cameraRequired]);

  // Pre-flight: open the camera and load the detector before Start.
  useEffect(() => {
    if (!session.cameraRequired) return;
    void startCamera();
    setModel('loading');
    let alive = true;
    void loadProctorModel().then((m) => {
      if (!alive) return;
      modelRef.current = m;
      setModel(m ? 'ready' : 'failed');
    });
    return () => {
      alive = false;
      stopCamera();
    };
  }, [session.cameraRequired, startCamera, stopCamera]);

  // Camera liveness watchdog (~500 ms): a stream can look "active" while delivering nothing.
  useEffect(() => {
    if (!started || !session.cameraRequired) return;
    let bad = 0;
    const graceUntil = Date.now() + 1500; // the test-stage <video> needs a moment to start playing
    const timer = setInterval(() => {
      if (ended.current || leaving.current) return;
      const live = isCameraLive(streamRef.current, videoRef.current);
      if (live) {
        bad = 0;
        if (cameraRef.current === 'failed') setCamera('on');
        setAlert((a) => (a === 'CAMERA_OFF' ? null : a));
        return;
      }
      if (cameraRef.current === 'starting' || Date.now() < graceUntil) return; // still connecting
      bad++;
      if (bad >= 2) {
        setCamera('failed');
        void report('CAMERA_OFF', 'CAMERA_NOT_ACTIVE');
      }
    }, 500);
    return () => clearInterval(timer);
  }, [started, session.cameraRequired, report]);

  // Presence / device detection: COCO-SSD when loaded, else the native FaceDetector where available.
  useEffect(() => {
    if (!started || camera !== 'on') return;
    const useModel = model === 'ready';
    if (!useModel && !hasNativeFaceDetector()) return;
    let absentSince = 0;
    let crowd = 0;
    let phone = 0;
    let busy = false;
    const timer = setInterval(async () => {
      const video = videoRef.current;
      if (busy || !video || ended.current) return;
      busy = true;
      let persons: number | null = null;
      try {
        if (useModel) {
          const a = await analyzeFrame(video, modelRef.current);
          if (a) {
            persons = a.persons;
            phone = a.phone ? phone + 1 : 0;
            if (phone >= 2 || a.phoneConfidence >= 70) void report('PHONE_DETECTED', `${a.phoneType} ${a.phoneConfidence}%`);
          }
        } else {
          persons = await detectFacesNative(video);
        }
      } finally {
        busy = false;
      }
      if (persons === null) return;
      if (persons === 0) {
        if (!absentSince) absentSince = Date.now();
        if (Date.now() - absentSince >= ABSENT_MS) {
          setPresence('absent');
          void report('FACE_ABSENT', useModel ? 'no person in view' : 'no face in view');
        }
      } else {
        absentSince = 0;
        setPresence('present');
        setAlert((x) => (x === 'FACE_ABSENT' ? null : x));
      }
      crowd = persons > 1 ? crowd + 1 : 0;
      if (crowd >= 2) void report('MULTIPLE_PEOPLE', `${persons} people`);
    }, 500);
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
    const clear = answers[idx] === i; // clicking the chosen option again clears it
    setAnswers((a) => a.map((v, j) => (j === idx ? (clear ? -1 : i) : v)));
    void save(q, { answer: clear ? null : i });
  };
  const toggleFlag = () => {
    const q = session.questions[idx];
    const f = !flags[idx];
    setFlags((x) => x.map((v, j) => (j === idx ? f : v)));
    void save(q, { flagged: f });
  };

  const cameraBlocks = session.cameraRequired && camera !== 'on';
  const begin = async () => {
    if (!consent || cameraBlocks) return;
    await document.documentElement.requestFullscreen?.().catch(() => undefined);
    setStarted(true);
  };
  const resume = async () => {
    setAlert(null);
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.().catch(() => undefined);
    if (session.cameraRequired && camera === 'failed') void startCamera();
  };
  const leave = () => {
    setDialog(null);
    leaving.current = true;
    stopCamera();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onLeave();
  };

  const q = session.questions[idx];
  const t = q ? q.texts[lang] ?? { text: q.text, options: q.options } : null;
  const answered = answers.filter((a) => a >= 0).length;
  const unanswered = n - answered;
  const flaggedCount = flags.filter(Boolean).length;
  const urgent = remaining < 300;
  const grid = q?.optionLayout === 'GRID' && q.optionImages.some(Boolean);
  const last = idx >= n - 1;
  const resuming = session.answers.some((a) => a >= 0);

  const proctorPill = !session.cameraRequired ? null : camera === 'failed' ? (
    <span className="k-pill bad"><span className="dot" />{tr('proctorCameraOff')}</span>
  ) : camera !== 'on' ? (
    <span className="k-pill muted"><span className="dot" />{tr('proctorStarting')}</span>
  ) : presence === 'absent' ? (
    <span className="k-pill warn"><span className="dot" />{tr('proctorFaceMissing')}</span>
  ) : (
    <span className="k-pill ok"><span className="dot" />{tr('proctorActive')}</span>
  );

  const statusTone = (s: 'ok' | 'warn' | 'bad' | 'muted', label: string) => <span className={`k-pill ${s}`} style={{ padding: '3px 10px' }}>{label}</span>;

  const body = (
    <div className="kiosk" lang={lang} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--bg)', overflow: 'auto', userSelect: 'none' }}>
      {/* Watermark: discourages photographing the screen. */}
      <div aria-hidden style={{ position: 'fixed', inset: 0, pointerEvents: 'none', opacity: 0.045, fontSize: 22, fontWeight: 800, display: 'flex', flexWrap: 'wrap', gap: 80, padding: 40, transform: 'rotate(-18deg)', overflow: 'hidden', color: 'var(--ink)' }}>
        {Array.from({ length: 30 }, (_, i) => (
          <span key={i}>
            {session.driver?.ndin} · {session.id.slice(0, 8)}
          </span>
        ))}
      </div>
      <div aria-live="polite" role="status" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {announce}
      </div>

      <header style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--panel)', borderBottom: '1px solid var(--line)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ maxWidth: 1240, margin: '0 auto', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              {tr('kioskHeader')} · {tr('categoryLabel', { category: session.category })} · {tr('passMarkLabel', { mark: session.passMark })}
            </div>
            <div style={{ fontSize: 17, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {session.driver?.fullName}
              {(session.attemptNumber ?? 0) > 1 && <span className="attempt-badge">{tr('attempt', { number: session.attemptNumber! })}</span>}
            </div>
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
          {started && proctorPill}
          <div style={{ textAlign: 'center' }}>
            <div className="muted" style={{ fontSize: 11 }}>{tr('answeredLabel')}</div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>
              {answered}/{n}
            </div>
          </div>
          <div style={{ textAlign: 'center' }} title="Proctoring violations recorded / limit before automatic submission">
            <div className="muted" style={{ fontSize: 11 }}>{tr('violations')}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: violations ? 'var(--bad)' : undefined }}>
              {violations}/{session.maxViolations}
            </div>
          </div>
          <div className={`k-timer${urgent ? ' urgent' : ''}`}>
            <div style={{ fontSize: 11 }}>{tr('timeLeft')}</div>
            <div className="mono" style={{ fontSize: 24, fontWeight: 800 }} aria-live="off">
              {fmtClock(remaining)}
            </div>
            {urgent && remaining > 0 && <div className="k-timer-note">{tr('timerWarning')}</div>}
          </div>
        </div>
        <div style={{ height: 4, background: 'var(--line)' }}>
          <div style={{ height: '100%', width: `${n ? (answered / n) * 100 : 0}%`, background: 'var(--brand)', transition: 'width .2s' }} />
        </div>
      </header>

      {!started ? (
        <div style={{ maxWidth: 1040, margin: '32px auto', padding: '0 20px' }}>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>{tr('beforeStart')}</h2>
            <div className={session.cameraRequired ? 'k-preflight' : undefined}>
              <div>
                <ul style={{ lineHeight: 1.7, paddingLeft: 20, marginTop: 0 }}>
                  <li>{tr('ruleQuestions', { count: n, minutes: session.durationMinutes })}</li>
                  <li>{tr('ruleAutosave')}</li>
                  <li>{tr('ruleFullscreen')}</li>
                  <li>{tr('ruleLimit', { max: session.maxViolations })}</li>
                </ul>
                <div className="alert" style={{ marginTop: 12 }}>
                  {session.cameraRequired ? (
                    <>
                      <strong>{tr('cameraProctoring')}.</strong> {tr('cameraOnNotice')}
                    </>
                  ) : (
                    tr('cameraOffNotice')
                  )}
                </div>
              </div>
              {session.cameraRequired && (
                <div className="card" style={{ margin: 0, padding: 14 }}>
                  <video ref={attachVideo} muted playsInline style={{ width: '100%', borderRadius: 10, background: '#111', aspectRatio: '4 / 3', transform: 'scaleX(-1)' }} />
                  <div className="k-status">
                    <div>
                      <span>{tr('cameraStatus')}</span>
                      {camera === 'on' ? statusTone('ok', tr('statusReady')) : camera === 'failed' ? statusTone('bad', tr('statusFailed')) : statusTone('muted', tr('statusConnecting'))}
                    </div>
                    <div>
                      <span>{tr('modelStatus')}</span>
                      {model === 'ready' ? statusTone('ok', tr('statusReady')) : model === 'failed' ? statusTone('warn', tr('statusUnavailable')) : statusTone('muted', tr('statusLoading'))}
                    </div>
                  </div>
                  {camera === 'failed' && (
                    <div style={{ marginTop: 10 }}>
                      <div className="alert bad" style={{ margin: '0 0 8px' }}>{tr('cameraBlocks')}</div>
                      <button type="button" className="secondary" onClick={() => void startCamera()}>
                        {tr('retryCamera')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="k-assure">
              <div>
                <b><Icon name="lock" size={16} /> {tr('assureConfidentialTitle')}</b>
                <p>{tr('assureConfidentialBody')}</p>
              </div>
              <div>
                <b><Icon name="shield" size={16} /> {tr('assureSecureTitle')}</b>
                <p>{tr('assureSecureBody')}</p>
              </div>
              <div>
                <b><Icon name="checkCircle" size={16} /> {tr('assureProtectedTitle')}</b>
                <p>{tr('assureProtectedBody')}</p>
              </div>
            </div>
            <label className="k-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              {tr('conductConfirm')}
            </label>
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button type="button" onClick={begin} disabled={!consent || cameraBlocks}>
                {resuming ? tr('resumeTest') : tr('startTest')}
              </button>
              <button type="button" className="secondary" onClick={leave}>
                {tr('backToConsole')}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ maxWidth: 1240, margin: '0 auto', padding: '20px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 280px', gap: 20, alignItems: 'start' }}>
          <main>
            {session.cameraRequired && camera === 'failed' && (
              <div className="k-banner bad" role="alert">
                <Icon name="alert" /> {tr('cameraDisconnectedBanner')}
                <button type="button" className="secondary" onClick={() => void startCamera()}>
                  {tr('retryCamera')}
                </button>
              </div>
            )}
            {session.cameraRequired && camera === 'on' && presence === 'absent' && (
              <div className="k-banner warn" role="alert">
                <Icon name="user" /> {tr('faceNotDetectedWarning')}
              </div>
            )}
            {q && t ? (
              <div className="card" style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                  <span className="badge">{tr('questionNum', { current: idx + 1, total: n })}</span>
                  {(q.topicName || q.topic) && <span className="badge" style={{ background: 'var(--brand-50)', color: 'var(--brand)' }}>{q.topicName || q.topic}</span>}
                  <span className="badge" style={{ background: 'var(--accent-50)', color: '#8a6420' }}>{q.points === 1 ? tr('onePoint') : tr('points', { points: q.points })}</span>
                  <div style={{ flex: 1 }} />
                  <button type="button" className={flags[idx] ? undefined : 'secondary'} onClick={toggleFlag} style={flags[idx] ? { background: 'var(--warn)', borderColor: 'var(--warn)' } : undefined} aria-pressed={flags[idx]}>
                    {flags[idx] ? `⚑ ${tr('flagged')}` : `⚐ ${tr('flagQuestion')}`}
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
                {answers[idx] >= 0 && (
                  <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                    {tr('clearHint')}
                  </div>
                )}
              </div>
            ) : (
              <div className="card empty">{tr('noQuestions')}</div>
            )}
            {error && <div className="alert bad">{error}</div>}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="secondary" disabled={idx === 0} onClick={() => setIdx((i) => i - 1)}>
                ← {tr('prevQuestion')}
              </button>
              {last ? (
                <button type="button" disabled={submitting} onClick={() => setDialog('submit')}>
                  {tr('finishExam')}
                </button>
              ) : (
                <button type="button" className="secondary" onClick={() => setIdx((i) => i + 1)}>
                  {tr('nextQuestion')} →
                </button>
              )}
              <span className="muted" style={{ fontSize: 13 }}>
                {saveState === 'saving' ? tr('saving') : saveState === 'error' ? <span style={{ color: 'var(--bad)' }}>{tr('saveError')}</span> : tr('saved')}
              </span>
              <div style={{ flex: 1 }} />
              <button type="button" disabled={submitting} onClick={() => setDialog('submit')}>
                {submitting ? tr('submitting') : tr('submitTest')}
              </button>
            </div>
          </main>

          <aside style={{ position: 'sticky', top: 110, display: 'grid', gap: 16 }}>
            <div className="card" style={{ margin: 0 }}>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>{tr('questions')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
                {session.questions.map((qq, i) => {
                  const done = answers[i] >= 0;
                  return (
                    <button
                      type="button"
                      key={qq.id}
                      onClick={() => setIdx(i)}
                      aria-label={`${i + 1}${done ? `, ${tr('answeredLabel')}` : ''}${flags[i] ? `, ${tr('flagged')}` : ''}`}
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
                <span>■ {tr('legendAnswered', { count: answered })} · □ {tr('legendOpen', { count: unanswered })}</span>
                <span style={{ color: flaggedCount ? 'var(--warn)' : undefined }}>● {tr('legendFlagged', { count: flaggedCount })}</span>
              </div>
            </div>
            {session.cameraRequired && (
              <div className="card" style={{ margin: 0 }}>
                <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: camera === 'on' ? (presence === 'absent' ? 'var(--warn)' : 'var(--ok)') : 'var(--bad)' }} />
                  {tr('cameraProctoring')}
                </div>
                <video ref={attachVideo} muted playsInline style={{ width: '100%', borderRadius: 8, background: '#111', aspectRatio: '4 / 3', transform: 'scaleX(-1)' }} />
                <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                  {camera === 'failed' ? tr('cameraDisconnectedBanner') : model === 'loading' ? tr('modelLoadingShort') : model === 'failed' && !hasNativeFaceDetector() ? tr('modelUnavailableShort') : tr('localOnly')}
                </div>
              </div>
            )}
            <button type="button" className="secondary" onClick={() => setDialog('leave')} style={{ fontSize: 12 }}>
              {tr('leaveKiosk')}
            </button>
          </aside>
        </div>
      )}

      {dialog === 'submit' && (
        <div className="k-modal-scrim" role="dialog" aria-modal="true" aria-labelledby="k-submit-title">
          <div className="k-modal">
            <h2 id="k-submit-title">{tr('confirmTitle')}</h2>
            <p style={{ margin: 0 }}>{tr('confirmDescription', { answered, total: n, unanswered })}</p>
            <div className="k-counts">
              <div className="ok"><b>{answered}</b><span>{tr('answeredLabel')}</span></div>
              <div className={unanswered ? 'warn' : ''}><b>{unanswered}</b><span>{tr('unansweredLabel')}</span></div>
              <div className="flag"><b>{flaggedCount}</b><span>{tr('flaggedLabel')}</span></div>
            </div>
            {unanswered > 0 && (
              <div className="k-banner warn" style={{ marginBottom: 0 }}>
                <Icon name="alert" /> {tr('unansweredWarning', { count: unanswered })}
              </div>
            )}
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setDialog(null)} autoFocus>
                {tr('keepWorking')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setDialog(null);
                  void submit();
                }}
              >
                {tr('confirmButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      {dialog === 'leave' && (
        <div className="k-modal-scrim" role="dialog" aria-modal="true" aria-labelledby="k-leave-title">
          <div className="k-modal">
            <h2 id="k-leave-title">{tr('leaveTitle')}</h2>
            <p style={{ margin: 0 }}>{tr('leaveBody')}</p>
            <div className="k-counts">
              <div className="ok"><b>{answered}</b><span>{tr('answeredLabel')}</span></div>
              <div className={unanswered ? 'warn' : ''}><b>{unanswered}</b><span>{tr('unansweredLabel')}</span></div>
              <div className="flag"><b>{flaggedCount}</b><span>{tr('flaggedLabel')}</span></div>
            </div>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setDialog(null)} autoFocus>
                {tr('keepWorking')}
              </button>
              <button type="button" className="danger" onClick={leave}>
                {tr('leaveButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      {alert && started && (
        <div role="alertdialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 6, background: 'rgba(60, 8, 8, 0.86)', display: 'grid', placeItems: 'center', padding: 20 }}>
          <div className="card" style={{ maxWidth: 540, textAlign: 'center', borderTop: '6px solid var(--bad)' }}>
            <div style={{ fontSize: 44, lineHeight: 1 }}>⚠</div>
            <h2 style={{ margin: '8px 0', color: 'var(--bad)' }}>{tr('securityWarningTitle')}</h2>
            <p>{tr(ALERT_KEY[alert])}</p>
            <p style={{ fontWeight: 700 }}>
              {tr('violationsRecorded', { count: violations, max: session.maxViolations })} {violations >= session.maxViolations - 1 ? tr('oneMore') : ''}
            </p>
            {alert === 'FACE_ABSENT' && presence === 'absent' ? (
              <p className="muted">{tr('waitingVisible')}</p>
            ) : alert === 'CAMERA_OFF' && camera !== 'on' ? (
              <button type="button" onClick={() => void startCamera()}>
                {tr('retryCamera')}
              </button>
            ) : (
              <button type="button" onClick={resume}>
                {alert === 'FULLSCREEN_EXIT' ? tr('reenterFullscreen') : tr('returnToTest')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return typeof document === 'undefined' ? null : createPortal(body, document.body);
}
