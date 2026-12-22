'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon, IconName, Logo } from '@/components/Icons';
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

  // Reason the previous session ended (idle timeout, disabled account), set by lib/api.ts on 401.
  useEffect(() => {
    setExpired(new URLSearchParams(window.location.search).get('expired'));
  }, []);

  const done = () => router.replace(mode === 'officer' ? '/police' : '/dashboard');

  return (
    <div className="auth">
      <section className="auth-art">
        <div className="grid-bg" />
        <div className="top">
          <div className="logo-mark">
            <Logo size={24} />
          </div>
          <div>
            <strong style={{ display: 'block' }}>{t('ministry')}</strong>
            <span style={{ opacity: 0.65, fontSize: 13 }}>Federal Democratic Republic of Ethiopia</span>
          </div>
        </div>
        <div>
          <h1>{t('appName')}</h1>
          <p className="lead">One national platform for driver licensing and vehicle window tint permits — secure, auditable and verifiable anywhere.</p>
          <div className="feature-list">
            {FEATURES.map((f) => (
              <div className="feature" key={f.title}>
                <div className="f-ico">
                  <Icon name={f.icon} size={19} />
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
      </section>

      <section className="auth-form">
        <div className="box">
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
                  <input id="password" name="password" type="password" autoComplete="current-password" placeholder="••••••••" required />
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
        </div>
      </section>
    </div>
  );
}
