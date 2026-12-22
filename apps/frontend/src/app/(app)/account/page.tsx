'use client';

import { Icon } from '@/components/Icons';
import { ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { alertDialog } from '@/components/ConfirmDialog';

interface Me {
  fullName: string;
  email: string;
  role: string;
  region?: string | null;
  organization?: { name: string; type: string } | null;
  lastLoginAt?: string | null;
  passwordChangedAt?: string | null;
}

const RULES = [
  { test: (p: string) => p.length >= 10, label: 'At least 10 characters' },
  { test: (p: string) => /[a-z]/.test(p) && /[A-Z]/.test(p), label: 'Upper and lower case letters' },
  { test: (p: string) => /\d/.test(p), label: 'A digit' },
  { test: (p: string) => /[^A-Za-z0-9]/.test(p), label: 'A symbol' },
];

export default function AccountPage() {
  const { t } = useI18n();
  const { data: me, error } = useApi<Me>('/auth/me');
  const pw = useAction();

  return (
    <>
      <h1>{t('account')}</h1>
      <p className="sub">Your profile, sign-in history and password.</p>
      <ErrorBox error={error} />
      <div className="grid cols-2">
        <div className="card">
          <h2>
            <Icon name="user" /> Profile
          </h2>
          {me && (
            <table>
              <tbody>
                <tr><th style={{ width: 160 }}>{t('fullName')}</th><td>{me.fullName}</td></tr>
                <tr><th>{t('email')}</th><td>{me.email}</td></tr>
                <tr><th>Role</th><td><span className="badge">{me.role.replaceAll('_', ' ').toLowerCase()}</span></td></tr>
                <tr><th>{t('region')}</th><td>{me.region ?? t('national')}</td></tr>
                <tr><th>Organization</th><td>{me.organization?.name ?? '—'}</td></tr>
                <tr><th>Last sign-in</th><td>{me.lastLoginAt ? new Date(me.lastLoginAt).toLocaleString() : '—'}</td></tr>
                <tr><th>Password changed</th><td>{me.passwordChangedAt ? new Date(me.passwordChangedAt).toLocaleString() : 'Never — please change the initial password'}</td></tr>
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <h2>
            <Icon name="lock" /> Change password
          </h2>
          <Feedback error={pw.error} message={pw.message} />
          <PasswordForm onSubmit={(f, reset) => void pw.run(async () => { await api('/auth/change-password', { body: f }); reset(); }, 'Password changed')} busy={pw.busy} />
        </div>
      </div>
    </>
  );
}

function PasswordForm({ onSubmit, busy }: { onSubmit: (f: Record<string, string>, reset: () => void) => void; busy: boolean }) {
  return (
    <form
      onSubmit={(e) => {
        const form = e.currentTarget;
        const f = formData(e);
        if (f.newPassword !== f.confirm) {
          void alertDialog('The new passwords do not match', { tone: 'warn', detail: 'Type the same new password in both boxes.' });
          return;
        }
        onSubmit({ currentPassword: f.currentPassword, newPassword: f.newPassword }, () => form.reset());
      }}
      onInput={(e) => {
        const v = (e.currentTarget.elements.namedItem('newPassword') as HTMLInputElement).value;
        e.currentTarget.querySelectorAll<HTMLElement>('[data-rule]').forEach((el, i) => {
          el.className = `badge ${RULES[i].test(v) ? 'ok' : ''}`;
        });
      }}
    >
      <Field label="Current password">
        <input name="currentPassword" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="New password">
        <input name="newPassword" type="password" autoComplete="new-password" required />
      </Field>
      <div className="row" style={{ gap: 6, marginBottom: 12 }}>
        {RULES.map((r) => (
          <span key={r.label} data-rule className="badge">
            {r.label}
          </span>
        ))}
      </div>
      <Field label="Confirm new password">
        <input name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <button disabled={busy}>Change password</button>
    </form>
  );
}
