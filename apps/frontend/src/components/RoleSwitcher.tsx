'use client';

import { ROLE_LABELS, Role } from '@dms/shared';
import { useEffect, useRef, useState } from 'react';
import { api, setToken } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DEMO_LOGINS_ENABLED, DEMO_PASSWORD } from './DemoAccounts';
import { Icon } from './Icons';

/** The accounts a demo walk-through needs most, in workflow order. */
const QUICK: { email: string; role: Role; hint: string }[] = [
  { email: 'licensing@aa.gov.et', role: 'LICENSING_OFFICER', hint: 'Opens applications, takes payment' },
  { email: 'approver@aa.gov.et', role: 'LICENSING_APPROVER', hint: 'Approves or rejects' },
  { email: 'printer@aa.gov.et', role: 'CARD_PRINTER', hint: 'Prints and hands over cards' },
  { email: 'health@demo.et', role: 'HEALTH_FACILITY', hint: 'Records medical results' },
  { email: 'school@demo.et', role: 'TRAINING_INSTITUTION', hint: 'Records training' },
  { email: 'masterdata@mol.gov.et', role: 'MASTER_DATA_MANAGER', hint: 'Proposes fees and rules' },
  { email: 'masterdata2@mol.gov.et', role: 'MASTER_DATA_MANAGER', hint: 'Second person: approves proposals' },
  { email: 'admin@mol.gov.et', role: 'MOL_ADMIN', hint: 'Users, templates, settings' },
];

const DESK: Role[] = ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER'];

/**
 * Demo only (same switch as the demo accounts on the sign-in page): jump to another seeded account in
 * one click instead of signing out and in. Never rendered in a production build.
 */
export function RoleSwitcher() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!DEMO_LOGINS_ENABLED || !user) return null;

  const switchTo = async (a: (typeof QUICK)[number]) => {
    setBusy(a.email);
    setError(null);
    try {
      const r = await api<{ accessToken?: string; otpRequired?: boolean }>('/auth/login', { body: { email: a.email, password: DEMO_PASSWORD } });
      if (!r.accessToken) {
        setError('This account needs a sign-in code — use the sign-in page.');
        return;
      }
      setToken(r.accessToken);
      // Full reload: every page and cached list starts fresh as the new person.
      window.location.assign(DESK.includes(a.role) ? '/tasks' : '/dashboard');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not switch');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="role-switch" ref={ref}>
      <button type="button" className="role-switch-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="users" size={15} />
        <span className="role-switch-label">Demo · switch role</span>
        <Icon name="chevron" size={13} />
      </button>
      {open && (
        <div className="role-switch-menu" role="menu">
          <div className="role-switch-head">Sign in as… <small>password {DEMO_PASSWORD}</small></div>
          {QUICK.map((a) => {
            const label = ROLE_LABELS[a.role];
            const me = user.email === a.email;
            return (
              <button key={a.email} type="button" role="menuitem" className={`role-switch-item${me ? ' me' : ''}`} disabled={me || busy !== null} onClick={() => void switchTo(a)}>
                <span className="role-switch-code">{label.split(' ')[0]}</span>
                <span className="role-switch-text">
                  <b>{label.slice(label.indexOf(' ') + 1)}{me && ' · you'}</b>
                  <small>{busy === a.email ? 'Switching…' : a.hint}</small>
                </span>
              </button>
            );
          })}
          {error && <div className="role-switch-error">{error}</div>}
          <a className="role-switch-more" href="/login">All demo accounts →</a>
        </div>
      )}
    </div>
  );
}
