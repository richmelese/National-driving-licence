'use client';

import { ROLE_LABELS, Role } from '@dms/shared';
import { useMemo, useState } from 'react';
import { Icon, IconName } from './Icons';

/**
 * Demo sign-in helper for the seeded accounts (apps/backend/prisma/seed.ts).
 * Shown only in development builds, or when NEXT_PUBLIC_DEMO_LOGINS=1 is set for a demo deployment —
 * never in a production build, because the demo password is shared and public.
 */
export const DEMO_LOGINS_ENABLED = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_DEMO_LOGINS === '1';
export const DEMO_PASSWORD = 'Password123!';

type Account = { email: string; role: Role; note?: string };
const GROUPS: { title: string; icon: IconName; accounts: Account[] }[] = [
  {
    title: 'Ministry of Logistics',
    icon: 'shield',
    accounts: [
      { email: 'admin@mol.gov.et', role: 'MOL_ADMIN' },
      { email: 'reviewer@mol.gov.et', role: 'MOL_REVIEWER' },
      { email: 'lead@mol.gov.et', role: 'LEAD_EXECUTIVE' },
      { email: 'minister@mol.gov.et', role: 'MINISTER' },
      { email: 'supervisor@mol.gov.et', role: 'LICENSING_SUPERVISOR' },
      { email: 'masterdata@mol.gov.et', role: 'MASTER_DATA_MANAGER' },
      { email: 'masterdata2@mol.gov.et', role: 'MASTER_DATA_MANAGER', note: 'second approver' },
      { email: 'author@mol.gov.et', role: 'QUESTION_AUTHOR' },
      { email: 'qreviewer@mol.gov.et', role: 'QUESTION_REVIEWER' },
      { email: 'auditor@mol.gov.et', role: 'AUDITOR' },
      { email: 'analyst@mol.gov.et', role: 'ANALYST' },
    ],
  },
  {
    title: 'Licensing authority · Addis Ababa',
    icon: 'card',
    accounts: [
      { email: 'licensing@aa.gov.et', role: 'LICENSING_OFFICER' },
      { email: 'approver@aa.gov.et', role: 'LICENSING_APPROVER' },
      { email: 'printer@aa.gov.et', role: 'CARD_PRINTER' },
      { email: 'legacy@aa.gov.et', role: 'LEGACY_OFFICER' },
      { email: 'regional@aa.gov.et', role: 'REGIONAL_SUPERVISOR' },
    ],
  },
  {
    title: 'Training, testing & health',
    icon: 'book',
    accounts: [
      { email: 'school@demo.et', role: 'TRAINING_INSTITUTION' },
      { email: 'tcmanager@demo.et', role: 'TEST_CENTRE_MANAGER' },
      { email: 'invigilator@demo.et', role: 'INVIGILATOR' },
      { email: 'examiner@demo.et', role: 'EXAMINER' },
      { email: 'health@demo.et', role: 'HEALTH_FACILITY' },
      { email: 'orgadmin@demo.et', role: 'ORG_ADMIN', note: 'test centre' },
    ],
  },
  {
    title: 'Window tint permits',
    icon: 'car',
    accounts: [
      { email: 'screener@aa.gov.et', role: 'REGIONAL_SCREENER' },
      { email: 'board@demo.et', role: 'MEDICAL_BOARD' },
      { email: 'commission@police.gov.et', role: 'POLICE_COMMISSION' },
      { email: 'protocol@mofa.gov.et', role: 'MOFA_PROTOCOL' },
      { email: 'appointing@demo.et', role: 'APPOINTING_INSTITUTION' },
      { email: 'installer@demo.et', role: 'TINT_INSTALLER' },
      { email: 'station@demo.et', role: 'INSPECTION_STATION' },
    ],
  },
  {
    title: 'Traffic police',
    icon: 'shield',
    accounts: [
      { email: 'police@aa.gov.et', role: 'TRAFFIC_POLICE' },
      { email: 'policesup@aa.gov.et', role: 'POLICE_SUPERVISOR' },
    ],
  },
  {
    title: 'Public',
    icon: 'user',
    accounts: [{ email: 'applicant@demo.et', role: 'APPLICANT' }],
  },
];
/** "L2 Licensing approver" → code "L2", name "Licensing approver". */
const describe = (a: Account) => {
  const label = ROLE_LABELS[a.role];
  const i = label.indexOf(' ');
  return { code: label.slice(0, i), name: label.slice(i + 1) + (a.note ? ` (${a.note})` : '') };
};
const TOTAL = GROUPS.reduce((n, g) => n + g.accounts.length, 0);

/** Fills the uncontrolled sign-in inputs the way typing would, so the form submits them as usual. */
function fill(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function DemoAccounts({ onPick }: { onPick?: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return GROUPS;
    return GROUPS.map((g) => ({ ...g, accounts: g.accounts.filter((a) => `${ROLE_LABELS[a.role]} ${a.email}`.toLowerCase().includes(s)) })).filter((g) => g.accounts.length);
  }, [q]);

  if (!DEMO_LOGINS_ENABLED) return null;

  const pick = (a: Account) => {
    onPick?.();
    // The staff form may mount on this tick (when switching from the police form); fill on the next frame.
    requestAnimationFrame(() => {
      fill('email', a.email);
      fill('password', DEMO_PASSWORD);
      (document.querySelector('form .btn-block') as HTMLButtonElement | null)?.focus();
    });
    setPicked(a.email);
  };

  return (
    <div className={`demo-acc${open ? ' open' : ''}`}>
      <button type="button" className="demo-acc-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="demo-acc-ico"><Icon name="users" size={17} /></span>
        <span className="grow">
          Demo accounts <span className="demo-acc-count">{TOTAL} roles</span>
          <small>
            Every account uses the password <code>{DEMO_PASSWORD}</code> — pick one to fill the form
          </small>
        </span>
        <Icon name="chevron" size={16} className="demo-acc-chev" />
      </button>
      {open && (
        <div className="demo-acc-body">
          <div className="demo-acc-search">
            <Icon name="scan" size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search role, code or e-mail" aria-label="Search demo accounts" />
          </div>
          {groups.map((g) => (
            <section key={g.title}>
              <h4><Icon name={g.icon} size={13} /> {g.title}</h4>
              <div className="demo-acc-list">
                {g.accounts.map((a) => { const d = describe(a); return (
                  <button type="button" key={a.email} className={`demo-acc-item${picked === a.email ? ' on' : ''}`} onClick={() => pick(a)} title={`Fill ${a.email}`}>
                    <span className="demo-acc-code">{d.code}</span>
                    <span className="demo-acc-text">
                      <b>{d.name}</b>
                      <small>{a.email}</small>
                    </span>
                    {picked === a.email && <Icon name="check" size={15} />}
                  </button>
                ); })}
              </div>
            </section>
          ))}
          {!groups.length && <p className="muted" style={{ textAlign: 'center', margin: '8px 0' }}>No matching role.</p>}
          <p className="demo-acc-note">
            <Icon name="alert" size={13} /> Development data only. Police officer ID for the police app: <code>AA-POL-0001</code> (set the PIN after signing in as the traffic police officer).
          </p>
        </div>
      )}
    </div>
  );
}
