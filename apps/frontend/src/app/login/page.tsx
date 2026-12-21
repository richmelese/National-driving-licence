'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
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

export default function LoginPage() {
  const { login } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const { busy, error, run } = useAction();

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
          <h2>Welcome back</h2>
          <p className="sub">{t('login')} to continue to your workspace.</p>
          <ErrorBox error={error} />
          <form
            onSubmit={(e) => {
              const f = formData(e);
              void run(async () => {
                await login(f.email, f.password);
                router.replace('/dashboard');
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
          <div className="divider">or</div>
          <Link href="/verify" className="link-card">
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
