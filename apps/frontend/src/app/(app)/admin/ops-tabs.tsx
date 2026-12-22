'use client';

import { ROLE_LABELS, type Role } from '@dms/shared';
import { Fragment, useMemo, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Kpi, ResultList, Search, ago, downloadCsv } from './admin-ui';
import { alertDialog, confirmDialog } from '@/components/ConfirmDialog';

type Act = ReturnType<typeof useAction>;

// ─────────── QR signing keys ───────────

async function fingerprint(pem: string) {
  const der = atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const bytes = Uint8Array.from(der, (c) => c.charCodeAt(0));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}

function KeyFingerprint({ pem }: { pem?: string }) {
  const [fp, setFp] = useState<string | null>(null);
  if (pem && fp === null) void fingerprint(pem).then(setFp).catch(() => setFp(''));
  return <span className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{fp || '—'}</span>;
}

export function KeysTab({ act }: { act: Act }) {
  const keys = useApi<any>('/credentials/keys');
  const list: any[] = keys.data?.keys ?? [];
  const active = list.find((k) => k.active);
  const { rows: keyRows, pager: keyPager } = usePagination(list, { label: 'keys' });
  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => void alertDialog('Public key copied', { tone: 'ok', detail: 'Paste it wherever offline verification needs it.' }));

  return (
    <>
      <div className="grid cols-3">
        <Kpi icon="key" label="Active signing key" value={<span className="mono" style={{ fontSize: 18 }}>{active?.kid ?? '—'}</span>} note={active?.alg ?? ''} />
        <Kpi icon="check" label="Verify-only keys" value={list.filter((k) => !k.active && !k.retired).length} note="older QR codes stay valid" tone="blue" />
        <Kpi icon="x" label="Revoked keys" value={list.filter((k) => k.retired).length} note="QR codes signed with them fail" tone="red" />
      </div>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Signing key ring</h2>
            <p className="muted" style={{ margin: 0 }}>Licences, permits and decisions carry an Ed25519 signature. Police devices cache these public keys for offline checks.</p>
          </div>
          <button
            disabled={act.busy}
            onClick={async () => {
              if (await confirmDialog('Rotate the signing key? New credentials are signed with a new key; existing QR codes stay valid.'))
                void act.run(async () => { const r = await api('/credentials/keys/rotate', { method: 'POST' }); keys.reload(); return r; }, 'New signing key active');
            }}
          >
            Rotate key
          </button>
        </div>
        <ErrorBox error={keys.error} />
        <div className="key-list">
          {keyRows.map((k) => (
            <div key={k.kid} className={`key-item${k.active ? ' active' : ''}${k.retired ? ' retired' : ''}`}>
              <div className="key-ico"><Icon name="key" size={20} /></div>
              <div className="key-main">
                <div><b className="mono">{k.kid}</b> <span className="muted">{k.alg}</span></div>
                <div className="muted" style={{ fontSize: 12 }}>SHA-256 fingerprint: <KeyFingerprint pem={k.pem} /></div>
              </div>
              <div>{k.active ? <Badge value="ACTIVE" /> : k.retired ? <Badge value="REVOKED" /> : <span className="badge">verify only</span>}</div>
              <div className="actions">
                {k.pem && <button className="secondary" onClick={() => copy(k.pem)}>Copy public key</button>}
                {!k.active && !k.retired && (
                  <button
                    className="danger"
                    onClick={async () => {
                      if (await confirmDialog(`Revoke key ${k.kid}? Every QR code signed with it fails verification and must be re-issued. This cannot be undone.`))
                        void act.run(async () => { await api(`/credentials/keys/${encodeURIComponent(k.kid)}/retire`, { method: 'POST' }); keys.reload(); }, 'Key revoked');
                    }}
                  >
                    Revoke
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {keyPager}
        <div className="alert" style={{ marginTop: 14 }}>
          <Icon name="info" size={16} /> Revoke a key only if it is compromised. In production the private keys live in a hardware security module and rotation happens there.
        </div>
      </div>
    </>
  );
}

// ─────────── Scheduled jobs ───────────

const JOBS: { key: string; title: string; icon: IconName; when: string; what: string; path: string }[] = [
  { key: 'validity', title: 'Licence validity & reminders', icon: 'card', when: 'Nightly 02:00', what: 'Expires licences and learner permits, sends 30-day renewal reminders.', path: '/licences/jobs/validity' },
  { key: 'tint', title: 'Tint permit expiry & reminders', icon: 'car', when: 'Nightly 02:00', what: 'Expires permits, closes applications not corrected in time, sends reminders and overdue alerts.', path: '/tint/jobs/daily' },
  { key: 'testreminder', title: 'Test reminders', icon: 'calendar', when: 'Daily 18:00', what: 'Reminds candidates by SMS / e-mail about tests booked for the next day.', path: '/test-sessions/jobs/reminders' },
  { key: 'overdue', title: 'Tint overdue alerts', icon: 'bell', when: 'Hourly', what: 'Alerts the responsible role and its supervisor when a step passes its due date.', path: '/tint/jobs/overdue-alerts' },
  { key: 'masterdata', title: 'Apply due master-data changes', icon: 'book', when: 'Daily 00:00 and at start-up', what: 'Applies approved category, code, fee and Annex 3 changes whose effective date has come.', path: '/master-data/jobs/apply-due' },
  { key: 'inactive', title: 'Disable inactive staff accounts', icon: 'lock', when: 'Nightly 03:00', what: 'Disables staff accounts not used for 90 days (applicants and the national administrator are kept).', path: '/auth/jobs/disable-inactive' },
];

export function JobsTab({ act }: { act: Act }) {
  const [results, setResults] = useState<Record<string, { at: string; result: unknown }>>({});
  const [running, setRunning] = useState<string | null>(null);
  return (
    <div className="job-grid">
      {JOBS.map((j) => (
        <div className="card job" key={j.key}>
          <div className="job-head">
            <div className="ico"><Icon name={j.icon} size={20} /></div>
            <div>
              <h3>{j.title}</h3>
              <span className="pill-soft"><Icon name="calendar" size={12} /> {j.when}</span>
            </div>
          </div>
          <p className="muted">{j.what}</p>
          {results[j.key] && (
            <div className="job-result">
              <div className="muted" style={{ fontSize: 12 }}>Last manual run · {new Date(results[j.key]!.at).toLocaleTimeString()}</div>
              <ResultList value={results[j.key]!.result} />
            </div>
          )}
          <button
            disabled={act.busy}
            onClick={() => {
              setRunning(j.key);
              void act
                .run(async () => {
                  const r = await api(j.path, { method: 'POST' });
                  setResults((x) => ({ ...x, [j.key]: { at: new Date().toISOString(), result: r } }));
                  return r;
                }, `${j.title}: finished`)
                .finally(() => setRunning(null));
            }}
          >
            {running === j.key ? 'Running…' : 'Run now'}
          </button>
        </div>
      ))}
    </div>
  );
}

// ─────────── Notification outbox ───────────

export function OutboxTab({ act }: { act: Act }) {
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ take: '500', ...(channel ? { channel } : {}), ...(status ? { status } : {}), ...(q.trim().length >= 2 ? { q: q.trim() } : {}) });
  const notes = useApi<any[]>(`/admin/notifications?${qs}`);
  const summary = useApi<any>('/admin/notifications/summary');
  const all = notes.data ?? [];
  const { rows, pager, setPage } = usePagination(all, { label: 'messages' });
  const s = summary.data;

  return (
    <>
      <div className="grid cols-4">
        <Kpi icon="message" label="SMS sent" value={s?.byChannel?.SMS ?? 0} />
        <Kpi icon="mail" label="E-mails sent" value={s?.byChannel?.EMAIL ?? 0} tone="blue" />
        <Kpi icon="bell" label="Last 24 hours" value={s?.last24h ?? 0} tone="gold" />
        <Kpi icon="alert" label="Failed" value={s?.byStatus?.FAILED ?? 0} note="retry with Resend" tone="red" />
      </div>
      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Search recipient or message text" />
          <div className="seg">
            {[['', 'All'], ['SMS', 'SMS'], ['EMAIL', 'E-mail']].map(([v, l]) => (
              <button key={v} type="button" className={channel === v ? 'on' : ''} onClick={() => { setChannel(v!); setPage(0); }}>{l}</button>
            ))}
          </div>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Status">
            <option value="">Any status</option>
            {Object.keys(s?.byStatus ?? { SENT: 1 }).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <span className="grow" />
          <button className="secondary" onClick={() => downloadCsv('notifications', ['When', 'Channel', 'Recipient', 'Message', 'Status', 'Entity', 'Record'], all.map((n) => [n.at, n.channel, n.recipient, n.message, n.status, n.entity, n.entityId]))}>Export CSV</button>
          <button className="secondary" onClick={() => { notes.reload(); summary.reload(); }}>Refresh</button>
        </div>
        <ErrorBox error={notes.error} />
        {notes.data && all.length === 0 && <div className="empty">No notifications match.</div>}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>When</th><th>Channel</th><th>Recipient</th><th>Message</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((n) => (
                <tr key={n.id}>
                  <td title={new Date(n.at).toLocaleString()} style={{ whiteSpace: 'nowrap' }}>{ago(n.at)}</td>
                  <td><span className={`chan ${n.channel === 'SMS' ? 'sms' : 'mail'}`}><Icon name={n.channel === 'SMS' ? 'message' : 'mail'} size={14} /> {n.channel === 'SMS' ? 'SMS' : 'E-mail'}</span></td>
                  <td className="mono">{n.recipient}</td>
                  <td style={{ maxWidth: 460 }}>
                    {n.subject && <div style={{ fontWeight: 700, marginBottom: 2 }}>{n.subject}</div>}
                    <div className={open === n.id ? '' : 'clamp'} onClick={() => setOpen(open === n.id ? null : n.id)} style={{ cursor: 'pointer', whiteSpace: open === n.id ? 'pre-wrap' : undefined }}>{n.message}</div>
                    {(n.entity || n.template) && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {n.template && <span className="mono" style={{ marginRight: 8 }}>{n.template}</span>}
                        {n.entity} <span className="mono">{n.entityId?.slice(0, 8)}</span>
                      </div>
                    )}
                  </td>
                  <td><Badge value={n.status} /></td>
                  <td>
                    <button
                      className="secondary"
                      onClick={async () => {
                        if (await confirmDialog(`Send this ${n.channel === 'SMS' ? 'SMS' : 'e-mail'} to ${n.recipient} again?`))
                          void act.run(async () => { const r = await api(`/admin/notifications/${n.id}/resend`, { method: 'POST' }); notes.reload(); summary.reload(); return r; }, 'Message sent again');
                      }}
                    >
                      Resend
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pager}
        <p className="muted" style={{ marginTop: 10 }}>Sign-in codes are included here in development only; in production the SMS gateway and mail provider deliver them and the outbox keeps the record.</p>
      </div>
    </>
  );
}

// ─────────── System health ───────────

export function HealthTab({ users, act }: { users: any[]; act: Act }) {
  const { t } = useI18n();
  const system = useApi<any>('/reports/system');
  const health = useApi<any>('/health/ready');
  const d = system.data;
  const byEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users]);
  const { rows: integRows, pager: integPager } = usePagination<any>(d?.integrations, { label: 'integrations' });
  const { rows: failedRows, pager: failedPager } = usePagination<any>(d?.accountsWithFailedSignIns, { label: 'accounts' });
  const tones: Record<string, string> = { OK: 'ok', IDLE: 'warn', NEVER_USED: '', REVOKED: 'bad' };

  return (
    <>
      <div className="grid cols-4">
        <Kpi icon="user" label="Sign-ins (24 h)" value={d?.signInsLast24h} />
        <Kpi icon="plug" label="API calls (24 h)" value={d?.apiCallsLast24h} tone="blue" />
        <Kpi icon="lock" label="Locked accounts" value={d?.lockedAccounts} tone="red" />
        <Kpi icon="x" label="Disabled accounts" value={d?.disabledAccounts} note="revoked or inactive 90 days" tone="gold" />
      </div>
      <div className="grid cols-2">
        <div className="card">
          <div className="card-head"><h2>Platform</h2><button className="secondary" onClick={() => { system.reload(); health.reload(); }}>Refresh</button></div>
          <ErrorBox error={system.error} />
          <ul className="health-list">
            <li><span className={`dot-status ${health.error ? 'bad' : health.data ? 'ok' : ''}`} /> API {health.error ? 'not reachable' : 'responding'}</li>
            <li><span className={`dot-status ${health.data?.database !== 'ok' && !!health.data ? 'bad' : health.data ? 'ok' : ''}`} /> Database {health.data?.database ?? (health.data ? 'connected' : '…')}</li>
            <li><span className="dot-status ok" /> Scheduled jobs registered (see the Scheduled jobs tab)</li>
          </ul>
          {health.data && <ResultList value={Object.fromEntries(Object.entries(health.data).filter(([, v]) => typeof v !== 'object'))} />}
        </div>
        <div className="card">
          <h2>Integrations</h2>
          {d?.integrations?.length === 0 && <div className="empty">No API clients registered.</div>}
          <div className="integ-list">
            {integRows.map((c: any) => (
              <div key={c.id} className="integ">
                <div className="ico"><Icon name="plug" size={18} /></div>
                <div style={{ flex: 1 }}>
                  <b>{c.name}</b>
                  <div className="muted" style={{ fontSize: 12 }}>{c.region ?? t('national')} · <span className="mono">{c.scopes?.join(', ')}</span></div>
                  <div className="muted" style={{ fontSize: 12 }}>Last call {ago(c.lastUsedAt)}</div>
                </div>
                <span className={`badge ${tones[c.health] ?? ''}`}>{c.health.replaceAll('_', ' ')}</span>
              </div>
            ))}
          </div>
          {integPager}
          <p className="muted" style={{ marginTop: 10 }}>Manage API keys on the Integration page. Idle = no call for 7 days.</p>
        </div>
      </div>
      <div className="card">
        <h2>Failed sign-ins</h2>
        {d?.accountsWithFailedSignIns?.length === 0 && <div className="empty">No failed sign-ins outstanding.</div>}
        {!!d?.accountsWithFailedSignIns?.length && (
          <table>
            <thead><tr><th>Account</th><th>Role</th><th>Failed attempts</th><th>Locked until</th><th /></tr></thead>
            <tbody>
              {failedRows.map((u: any) => {
                const full = byEmail.get(u.email);
                const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
                return (
                  <tr key={u.email}>
                    <td><b>{full?.fullName ?? u.email}</b><div className="muted">{u.email}</div></td>
                    <td>{ROLE_LABELS[u.role as Role] ?? u.role}</td>
                    <td><span className={u.failedLogins >= 3 ? 'text-bad' : ''}>{u.failedLogins}</span></td>
                    <td>{locked ? new Date(u.lockedUntil).toLocaleString() : '—'}</td>
                    <td>
                      {locked && full && (
                        <button className="secondary" onClick={() => void act.run(async () => { await api(`/admin/users/${full.id}/unlock`, { method: 'POST' }); system.reload(); }, 'Account unlocked')}>Unlock</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {failedPager}
        <p className="muted" style={{ marginTop: 10 }}>Five wrong passwords or sign-in codes lock an account for 15 minutes. Repeated failures on one account can mean a guessing attack.</p>
      </div>
    </>
  );
}

// ─────────── Audit trail ───────────

export function AuditTab({ users }: { users: any[] }) {
  const [f, setF] = useState({ action: '', entity: '', actorId: '', from: '', to: '' });
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ take: '500', ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
  const audit = useApi<any[]>(`/admin/audit?${qs}`);
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.fullName])), [users]);
  const all = audit.data ?? [];
  const { rows, pager, setPage } = usePagination(all, { label: 'entries' });
  const set = (k: keyof typeof f) => (v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(0); };

  return (
    <div className="card">
      <div className="toolbar">
        <Search value={f.action} onChange={set('action')} placeholder="Action contains (e.g. APPROVE, LOGIN)" />
        <input value={f.entity} onChange={(e) => set('entity')(e.target.value)} placeholder="Entity (Licence, TintPermit…)" style={{ width: 200 }} aria-label="Entity" />
        <select value={f.actorId} onChange={(e) => set('actorId')(e.target.value)} aria-label="User" style={{ width: 220 }}>
          <option value="">Any user</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </select>
        <input type="date" value={f.from} onChange={(e) => set('from')(e.target.value)} aria-label="From" style={{ width: 150 }} />
        <input type="date" value={f.to} onChange={(e) => set('to')(e.target.value)} aria-label="To" style={{ width: 150 }} />
        <span className="grow" />
        <button className="secondary" onClick={() => downloadCsv('audit-trail', ['When', 'User', 'Role', 'Action', 'Entity', 'Record', 'IP', 'Details'], all.map((a) => [a.at, names.get(a.actorId) ?? a.actorId, a.role, a.action, a.entity, a.entityId, a.ip, a.details ? JSON.stringify(a.details) : '']))}>Export CSV</button>
        <button className="secondary" onClick={() => audit.reload()}>Refresh</button>
      </div>
      <ErrorBox error={audit.error} />
      {audit.data && all.length === 0 && <div className="empty">No audit entries match.</div>}
      {rows.length > 0 && (
        <table>
          <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>IP</th></tr></thead>
          <tbody>
            {rows.map((a) => (
              <Fragment key={a.id}>
                <tr onClick={() => a.details && setOpen(open === a.id ? null : a.id)} style={{ cursor: a.details ? 'pointer' : undefined }}>
                  <td style={{ whiteSpace: 'nowrap' }} title={new Date(a.at).toLocaleString()}>{new Date(a.at).toLocaleString()}</td>
                  <td>{a.actorId ? names.get(a.actorId) ?? <span className="mono muted">{a.actorId.slice(0, 8)}</span> : <span className="muted">system / public</span>}<div className="muted" style={{ fontSize: 12 }}>{a.role ? ROLE_LABELS[a.role as Role] ?? a.role : ''}</div></td>
                  <td><span className={`act-chip ${/REJECT|REVOKE|FAIL|DELETE|FORGED|DISABLE/.test(a.action) ? 'bad' : /APPROVE|ISSUE|CREATE|POST/.test(a.action) ? 'ok' : ''}`}>{a.action}</span>{a.details && <span className="muted"> ▸</span>}</td>
                  <td>{a.entity ?? '—'} <span className="mono muted">{a.entityId?.slice(0, 13)}</span></td>
                  <td className="mono muted">{a.ip ?? '—'}</td>
                </tr>
                {open === a.id && (
                  <tr className="detail-row"><td colSpan={5}><pre>{JSON.stringify(a.details, null, 2)}</pre></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {pager}
      <p className="muted" style={{ marginTop: 10 }}>Every change made through the system is recorded here and cannot be edited or deleted. Showing up to 500 newest entries for the filters.</p>
    </div>
  );
}
