'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DemoAccounts } from '@/components/DemoAccounts';
import { Icon, IconName } from '@/components/Icons';
import { IdCardSvg } from '@/components/landing/IdCardSvg';
import { EMBLEM } from '@/components/landing/LandingHeader';
import { poppins } from '@/components/landing/font';
import { useLandingT } from '@/components/landing/landing-i18n';
import '@/components/landing/landing.css';
import { ErrorBox, formData, useAction } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'fingerprint', title: 'One driver, one NDIN', text: 'Fayda-verified national driver registry' },
  { icon: 'card', title: 'Full licence lifecycle', text: 'Training, tests, medical, issuance and renewal' },
  { icon: 'car', title: 'Window tint permits', text: 'Screening, decision, VLT measurement, e-certificate' },
  { icon: 'qr', title: 'Signed QR credentials', text: 'Instant roadside and public verification' },
];

type Mode = 'staff' | 'otp' | 'officer';

export default function LoginPage() {
  const { login, verifyOtp, officerLogin } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<Mode>('staff');
  const [sentTo, setSentTo] = useState('');
  const [expired, setExpired] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  const lt = useLandingT();

  // Reason the previous session ended (idle timeout, disabled account), set by lib/api.ts on 401.
  useEffect(() => {
    setExpired(new URLSearchParams(window.location.search).get('expired'));
  }, []);

  const done = () => router.replace(mode === 'officer' ? '/police' : '/dashboard');

  return (
    <div className={`auth auth-fancy ${poppins.variable}`}>
      <section className="auth-art">
        <div className="grid-bg" />
        <div className="auth-flag" aria-hidden>
          <span /><span /><span />
        </div>
        <div className="top">
          <Link href="/" className="auth-brand">
            <span className="auth-emblem">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={EMBLEM} alt="Emblem of Ethiopia" />
            </span>
            <span>
              <strong>{t('ministry')}</strong>
              <small>Federal Democratic Republic of Ethiopia</small>
            </span>
          </Link>
        </div>

        <div className="auth-hero">
          <span className="auth-badge">
            <span className="dot" /> {lt('hero.badge')}
          </span>
          <h1>
            {lt('hero.title1')}
            <br />
            <span className="gold">{lt('hero.title2')}</span>
          </h1>
          <div className="auth-rule" />
          <p className="lead">{lt('hero.tagline')}</p>

          <div className="auth-card-wrap" aria-hidden>
            <div className="idcard-float">
              <IdCardSvg idPrefix="login-card" />
            </div>
          </div>

          <div className="feature-list">
            {FEATURES.map((f) => (
              <div className="feature" key={f.title}>
                <div className="f-ico">
                  <Icon name={f.icon} size={18} />
                </div>
                <div>
                  <strong>{f.title}</strong>
                  <span>{f.text}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="foot">© {new Date().getFullYear()} {t('ministry')} · Authorised use only</div>
        <svg className="auth-ribbons" viewBox="0 0 800 70" preserveAspectRatio="none" aria-hidden>
          <path d="M0 28 C 160 56, 300 66, 470 70 L0 70Z" fill="#078930" />
          <path d="M0 44 C 150 62, 270 68, 400 70 L0 70Z" fill="#fcdd09" />
          <path d="M0 58 C 120 68, 220 70, 320 70 L0 70Z" fill="#da121a" />
        </svg>
      </section>

      <section className="auth-form">
        <Link href="/" className="auth-back">
          <Icon name="arrow" size={15} style={{ transform: 'rotate(180deg)' }} /> Back to home
        </Link>
        <div className="box auth-box">
          <div className="auth-box-emblem" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={EMBLEM} alt="" />
          </div>
          <h2>{mode === 'officer' ? 'Police app sign-in' : 'Welcome back'}</h2>
          <p className="sub">{mode === 'officer' ? 'Traffic police: sign in with your officer ID and 6-digit PIN.' : `${t('login')} to continue to your workspace.`}</p>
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
              <button className="btn-block" disabled={busy} style={{ marginTop: 8 }}>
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
              <button className="btn-block" disabled={busy} style={{ marginTop: 8 }}>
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
              <button className="btn-block" disabled={busy} style={{ marginTop: 8 }}>
                {busy ? 'Signing in…' : 'Sign in to police app'}
                {!busy && <Icon name="arrow" size={17} />}
              </button>
              <p className="muted" style={{ fontSize: 13 }}>First time? Sign in with your e-mail and password, then set your PIN on the Police page.</p>
            </form>
          )}

          {mode !== 'otp' && <DemoAccounts onPick={() => setMode('staff')} />}

          <div className="divider">or</div>
          {mode === 'officer' ? (
            <button type="button" className="link-card" style={{ width: '100%' }} onClick={() => setMode('staff')}>
              <div className="f-ico">
                <Icon name="mail" size={18} />
              </div>
              <div className="grow">
                Staff sign-in
                <small>E-mail and password</small>
              </div>
              <Icon name="chevron" size={16} />
            </button>
          ) : (
            <button type="button" className="link-card" style={{ width: '100%' }} onClick={() => setMode('officer')}>
              <div className="f-ico">
                <Icon name="shield" size={18} />
              </div>
              <div className="grow">
                Police app sign-in
                <small>Officer ID and PIN</small>
              </div>
              <Icon name="chevron" size={16} />
            </button>
          )}
          <Link href="/verify" className="link-card" style={{ marginTop: 10 }}>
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
