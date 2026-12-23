'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CSSProperties, useEffect, useState } from 'react';
import { DemoAccounts } from '@/components/DemoAccounts';
import { Icon, IconName } from '@/components/Icons';
import { IdCardSvg } from '@/components/landing/IdCardSvg';
import { EMBLEM } from '@/components/landing/LandingHeader';
import { brandFont } from '@/components/landing/font';
import { useLandingT } from '@/components/landing/landing-i18n';
import '@/components/landing/landing.css';
import '@/components/landing/landing-v2.css';
import { ErrorBox, formData, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { CountUp, useReveal } from '@/components/Reveal';
import { useAuth, landingFor } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'fingerprint', title: 'One driver, one NDIN', text: 'Fayda-verified national registry' },
  { icon: 'card', title: 'Full licence lifecycle', text: 'Training, tests, issuance, renewal' },
  { icon: 'car', title: 'Window tint permits', text: 'Screening, decision, e-certificate' },
  { icon: 'qr', title: 'Signed QR credentials', text: 'Roadside and public verification' },
];

type Mode = 'staff' | 'otp' | 'officer';

interface PublicStats {
  registeredDrivers: number;
  activeLicences: number;
  activeTintPermits: number;
}

export default function LoginPage() {
  const { login, verifyOtp, officerLogin, user } = useAuth();
  const [finished, setFinished] = useState(false);
  const { t } = useI18n();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<Mode>('staff');
  const [sentTo, setSentTo] = useState('');
  const [expired, setExpired] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const lt = useLandingT();
  useReveal();

  // Reason the previous session ended (idle timeout, disabled account), set by lib/api.ts on 401.
  useEffect(() => {
    setExpired(new URLSearchParams(window.location.search).get('expired'));
    api<PublicStats>('/public/stats').then(setStats).catch(() => setStats(null));
  }, []);

  // Wait for the session user so the licensing desk can land on its to-do list.
  useEffect(() => {
    if (finished && user) router.replace(mode === 'officer' ? '/police' : landingFor(user));
  }, [finished, user, mode, router]);
  const done = () => setFinished(true);

  const figures = [
    { value: stats?.registeredDrivers, label: lt('stats.drivers') },
    { value: stats?.activeLicences, label: lt('stats.licences') },
    { value: stats?.activeTintPermits, label: lt('stats.tint') },
  ];

  return (
    <div className={`lg ${brandFont.variable}`}>
      <section className="lg-art">
        <div className="lp-hero-bg" aria-hidden>
          <span className="lp-swoosh lp-swoosh-1" />
          <span className="lp-swoosh lp-swoosh-2" />
          <span className="lp-hero-grid" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={EMBLEM} alt="" className="lp-hero-emblem" />
        </div>
        <div className="lg-flag" aria-hidden>
          <span />
          <span />
          <span />
        </div>

        <Link href="/" className="lg-brand" data-reveal="fade">
          <span className="lg-emblem">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={EMBLEM} alt="Emblem of Ethiopia" />
          </span>
          <span>
            <strong>{t('ministry')}</strong>
            <small>Federal Democratic Republic of Ethiopia</small>
          </span>
        </Link>

        <div className="lg-hero">
          <span className="lp-hero-badge" data-reveal="up">
            <span className="ld-dot" /> {lt('hero.badge')}
          </span>
          <h1 data-reveal="up" style={{ '--rd': '100ms' } as CSSProperties}>
            {lt('hero.title1')} <span className="gold">{lt('hero.title2')}</span>
          </h1>
          <p className="lg-lead" data-reveal="up" style={{ '--rd': '200ms' } as CSSProperties}>{lt('hero.tagline')}</p>

          <div className="lg-card" aria-hidden data-reveal="zoom" style={{ '--rd': '250ms' } as CSSProperties}>
            <div className="idcard-float">
              <IdCardSvg idPrefix="login-card" />
            </div>
            <span className="lp-chip lg-chip-1">
              <span className="lp-chip-ico ok">
                <Icon name="check" size={14} strokeWidth={3} />
              </span>
              {lt('hero.chipQr')}
            </span>
            <span className="lp-chip lg-chip-2">
              <span className="lp-chip-ico">
                <Icon name="fingerprint" size={14} />
              </span>
              {lt('hero.chipFayda')}
            </span>
          </div>

          <div className="lg-stats">
            {figures.map((f, i) => (
              <div key={f.label} className="lg-stat" data-reveal="up" style={{ '--rd': `${300 + i * 100}ms` } as CSSProperties}>
                <b>
                  <CountUp value={f.value} />
                </b>
                <span>{f.label}</span>
              </div>
            ))}
          </div>

          <ul className="lg-features">
            {FEATURES.map((f, i) => (
              <li key={f.title} data-reveal="up" style={{ '--rd': `${500 + i * 90}ms` } as CSSProperties}>
                <span className="lg-f-ico">
                  <Icon name={f.icon} size={17} />
                </span>
                <span>
                  <strong>{f.title}</strong>
                  <small>{f.text}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg-foot">© {new Date().getFullYear()} {t('ministry')} · Authorised use only</div>
      </section>

      <section className="lg-side">
        <div className="lg-side-top">
          <Link href="/" className="lg-back">
            <Icon name="arrow" size={15} style={{ transform: 'rotate(180deg)' }} /> Back to home
          </Link>
          <Link href="/verify" className="lg-back ghost">
            <Icon name="qr" size={15} /> {t('verify')}
          </Link>
        </div>

        <div className="lg-box" data-reveal="up" style={{ '--rd': '150ms' } as CSSProperties}>
          <div className="lg-box-emblem" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={EMBLEM} alt="" />
          </div>
          <h2>{mode === 'officer' ? 'Police app sign-in' : mode === 'otp' ? 'Check your phone' : 'Welcome back'}</h2>
          <p className="lg-sub">
            {mode === 'officer'
              ? 'Traffic police: sign in with your officer ID and 6-digit PIN.'
              : mode === 'otp'
                ? 'Enter the 6-digit code we just sent you.'
                : `${t('login')} to continue to your workspace.`}
          </p>

          {mode !== 'otp' && (
            <div className="lg-tabs" role="tablist" aria-label="Sign-in type">
              <button type="button" role="tab" aria-selected={mode === 'staff'} className={mode === 'staff' ? 'on' : ''} onClick={() => setMode('staff')}>
                <Icon name="mail" size={16} /> Staff &amp; applicants
              </button>
              <button type="button" role="tab" aria-selected={mode === 'officer'} className={mode === 'officer' ? 'on' : ''} onClick={() => setMode('officer')}>
                <Icon name="shield" size={16} /> Police officer
              </button>
              <span className={`lg-tabs-pill${mode === 'officer' ? ' right' : ''}`} aria-hidden />
            </div>
          )}

          {expired && (
            <div className="alert" style={{ background: 'var(--warn-bg, #fff7e6)', border: '1px solid #f3d9a4' }}>
              <Icon name="alert" size={17} /> {expired}
            </div>
          )}
          <ErrorBox error={error} />

          {mode === 'staff' && (
            <form
              onSubmit={(e) => {
                const f = formData(e);
                void run(async () => {
                  const r = await login(f.email, f.password);
                  if (r.otpRequired) {
                    setSentTo(r.sentTo);
                    setMode('otp');
                    return;
                  }
                  done();
                });
              }}
            >
              <div className="field">
                <label htmlFor="email">{t('email')}</label>
                <div className="input-icon">
                  <Icon name="mail" size={17} />
                  <input id="email" name="email" type="email" autoComplete="username" placeholder="name@mol.gov.et" required />
                </div>
              </div>
              <div className="field">
                <label htmlFor="password">{t('password')}</label>
                <div className="input-icon">
                  <Icon name="lock" size={17} />
                  <input id="password" name="password" type={showPw ? 'text' : 'password'} autoComplete="current-password" placeholder="••••••••" required />
                  <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>
                    {showPw ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              <button className="btn-block lg-submit" disabled={busy}>
                {busy ? 'Signing in…' : t('login')}
                {!busy && <Icon name="arrow" size={17} />}
              </button>
            </form>
          )}

          {mode === 'otp' && (
            <form
              onSubmit={(e) => {
                const f = formData(e);
                void run(async () => {
                  await verifyOtp(f.code);
                  done();
                });
              }}
            >
              <div className="alert ok">We sent a sign-in code to {sentTo}</div>
              <div className="field">
                <label htmlFor="code">Sign-in code</label>
                <div className="input-icon">
                  <Icon name="key" size={17} />
                  <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="6-digit code" required autoFocus />
                </div>
              </div>
              <button className="btn-block lg-submit" disabled={busy}>
                {busy ? 'Checking…' : 'Verify code'}
                {!busy && <Icon name="arrow" size={17} />}
              </button>
              <button type="button" className="secondary btn-block" style={{ marginTop: 8 }} onClick={() => setMode('staff')}>
                Back to password
              </button>
            </form>
          )}

          {mode === 'officer' && (
            <form
              onSubmit={(e) => {
                const f = formData(e);
                void run(async () => {
                  await officerLogin(f.officerId, f.pin);
                  done();
                });
              }}
            >
              <div className="field">
                <label htmlFor="officerId">Officer ID</label>
                <div className="input-icon">
                  <Icon name="shield" size={17} />
                  <input id="officerId" name="officerId" autoComplete="username" placeholder="AA-POL-0001" required />
                </div>
              </div>
              <div className="field">
                <label htmlFor="pin">PIN</label>
                <div className="input-icon">
                  <Icon name="lock" size={17} />
                  <input id="pin" name="pin" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="current-password" placeholder="••••••" required />
                </div>
              </div>
              <button className="btn-block lg-submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in to police app'}
                {!busy && <Icon name="arrow" size={17} />}
              </button>
              <p className="muted" style={{ fontSize: 13 }}>First time? Sign in with your e-mail and password, then set your PIN on the Police page.</p>
            </form>
          )}

          {mode !== 'otp' && <DemoAccounts onPick={() => setMode('staff')} />}

          <Link href="/verify" className="link-card lg-verify">
            <div className="f-ico">
              <Icon name="qr" size={18} />
            </div>
            <div className="grow">
              {t('verify')}
              <small>No account needed — scan or paste a QR code</small>
            </div>
            <Icon name="chevron" size={16} />
          </Link>
          <p className="auth-secure">
            <Icon name="lock" size={13} /> Secured connection · every sign-in is recorded in the audit trail
          </p>
        </div>
      </section>
    </div>
  );
}
