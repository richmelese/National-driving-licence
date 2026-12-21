'use client';

import { REGIONS, ROLES } from '@dms/shared';
import { useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

const ORG_TYPES = [
  'MINISTRY', 'REGIONAL_BUREAU', 'LICENSING_AUTHORITY', 'TRAINING_INSTITUTION', 'TEST_CENTRE', 'HEALTH_FACILITY',
  'HOSPITAL_MEDICAL_BOARD', 'POLICE_COMMISSION', 'FOREIGN_AFFAIRS_PROTOCOL', 'APPOINTING_INSTITUTION', 'TINT_INSTALLER', 'INSPECTION_STATION',
];

const PASSWORD_HINT = 'At least 10 characters with upper and lower case letters, a digit and a symbol';

export default function AdminPage() {
  const { t } = useI18n();
  const users = useApi<any[]>('/admin/users');
  const orgs = useApi<any[]>('/admin/organizations');
  const audit = useApi<any[]>('/admin/audit?take=50');
  const keys = useApi<any>('/credentials/keys');
  const [channel, setChannel] = useState('');
  const notes = useApi<any[]>(`/admin/notifications?take=100${channel ? `&channel=${channel}` : ''}`);
  const [role, setRole] = useState<string>(ROLES[0]);
  const [editing, setEditing] = useState<any>(null);
  const [jobs, setJobs] = useState<Record<string, unknown>>({});
  const act = useAction();

  const post = (path: string, body: object, msg: string, form: HTMLFormElement) =>
    act.run(async () => {
      const r = await api(path, { body });
      form.reset();
      users.reload();
      orgs.reload();
      return r;
    }, msg);

  const reloadAll = () => { users.reload(); keys.reload(); notes.reload(); };

  return (
    <>
      <h1>{t('admin')}</h1>
      <p className="sub">Users, roles, organizations, signing keys, scheduled jobs, the notification outbox and the audit trail.</p>
      <Feedback error={act.error} message={act.message} />

      <div className="grid cols-2">
        <div className="card">
          <h2>Add user</h2>
          <form onSubmit={(e) => { const f = formData(e); for (const k of Object.keys(f)) if (f[k] === '') delete f[k]; void post('/admin/users', f, 'User created', e.currentTarget); }}>
            <div className="row">
              <Field label={t('fullName')}><input name="fullName" required /></Field>
              <Field label={t('email')}><input name="email" type="email" required /></Field>
            </div>
            <div className="row">
              <Field label="Role"><select name="role" value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
              <Field label={t('region')}><select name="region"><option value="">— national —</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            </div>
            <div className="row">
              <Field label="Organization"><select name="organizationId"><option value="">—</option>{orgs.data?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
              <Field label="Initial password"><input name="password" type="password" minLength={10} required title={PASSWORD_HINT} /></Field>
            </div>
            {role === 'EXAMINER' && (
              <div className="row">
                <Field label="Examiner professional licence no."><input name="professionalLicenceNo" required /></Field>
                <Field label="Professional licence expires"><input name="professionalLicenceExpiresAt" type="date" required /></Field>
              </div>
            )}
            <p className="muted">{PASSWORD_HINT}. Examiners must belong to a TEST_CENTRE organization and hold a valid professional licence.</p>
            <button disabled={act.busy}>Create</button>
          </form>
        </div>
        <div className="card">
          <h2>Add organization</h2>
          <form onSubmit={(e) => { const f = formData(e); for (const k of Object.keys(f)) if (f[k] === '') delete f[k]; void post('/admin/organizations', f, 'Organization created', e.currentTarget); }}>
            <Field label="Name"><input name="name" required /></Field>
            <div className="row">
              <Field label="Type"><select name="type">{ORG_TYPES.map((o) => <option key={o}>{o}</option>)}</select></Field>
              <Field label={t('region')}><select name="region"><option value="">—</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            </div>
            <Field label="Registration number (installers, inspection stations)"><input name="registrationNumber" /></Field>
            <button disabled={act.busy}>Create</button>
          </form>
        </div>
      </div>

      <div className="card">
        <h2>Users</h2>
        <ErrorBox error={users.error} />
        <table>
          <thead><tr><th>Name</th><th>{t('email')}</th><th>Role</th><th>{t('region')}</th><th>Organization</th><th>Last login</th><th>Status</th><th /></tr></thead>
          <tbody>
            {users.data?.map((u) => {
              const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
              return (
                <tr key={u.id}>
                  <td>{u.fullName}{u.professionalLicenceNo && <div className="muted mono">{u.professionalLicenceNo} · exp {fmtDate(u.professionalLicenceExpiresAt)}</div>}</td>
                  <td>{u.email}</td><td>{u.role}</td><td>{u.region ?? '—'}</td><td>{u.organization?.name ?? '—'}</td>
                  <td>{u.lastLoginAt ? fmtDate(u.lastLoginAt) : '—'}</td>
                  <td>{u.active ? <Badge value="ACTIVE" /> : <Badge value="REVOKED" />} {locked && <Badge value="LOCKED" />}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="secondary" onClick={() => setEditing(u)}>Edit</button>{' '}
                    {locked && <button className="secondary" onClick={() => void act.run(async () => { await api(`/admin/users/${u.id}/unlock`, { method: 'POST' }); users.reload(); }, 'Account unlocked')}>Unlock</button>}{' '}
                    <button className={u.active ? 'danger' : 'secondary'} onClick={() => { if (!u.active || confirm(`Revoke access for ${u.fullName}?`)) void act.run(async () => { await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); users.reload(); }, u.active ? 'Access revoked' : 'Access restored'); }}>
                      {u.active ? 'Revoke' : 'Restore'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {editing && (
          <form
            className="card"
            style={{ marginTop: 16 }}
            onSubmit={(e) => {
              const f = formData(e);
              for (const k of Object.keys(f)) if (f[k] === '') delete f[k];
              void act.run(async () => { await api(`/admin/users/${editing.id}`, { method: 'PATCH', body: f }); setEditing(null); users.reload(); }, 'User updated');
            }}
          >
            <h2>Edit {editing.fullName}</h2>
            <div className="row">
              <Field label="Role"><select name="role" defaultValue={editing.role}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
              <Field label={t('region')}><select name="region" defaultValue={editing.region ?? ''}><option value="">— national —</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
              <Field label="Organization"><select name="organizationId" defaultValue={editing.organization?.id ?? editing.organizationId ?? ''}><option value="">—</option>{orgs.data?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
            </div>
            <div className="row">
              <Field label="Professional licence no. (examiners)"><input name="professionalLicenceNo" defaultValue={editing.professionalLicenceNo ?? ''} /></Field>
              <Field label="Professional licence expires"><input name="professionalLicenceExpiresAt" type="date" defaultValue={editing.professionalLicenceExpiresAt?.slice(0, 10) ?? ''} /></Field>
            </div>
            <button disabled={act.busy}>Save</button> <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
          </form>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <div className="card-head">
            <h2>QR signing keys</h2>
            <button
              onClick={() => { if (confirm('Rotate the signing key? New credentials will be signed with a new key; existing QR codes stay valid.')) void act.run(async () => { await api('/credentials/keys/rotate', { method: 'POST' }); keys.reload(); }, 'New signing key active'); }}
            >
              Rotate key
            </button>
          </div>
          <ErrorBox error={keys.error} />
          <table>
            <thead><tr><th>Key id</th><th>Algorithm</th><th>Status</th><th /></tr></thead>
            <tbody>
              {keys.data?.keys.map((k: any) => (
                <tr key={k.kid}>
                  <td className="mono">{k.kid}</td><td>{k.alg}</td>
                  <td>{k.active ? <Badge value="ACTIVE" /> : k.retired ? <Badge value="REVOKED" /> : <span className="badge">verify only</span>}</td>
                  <td>
                    {!k.active && !k.retired && (
                      <button className="danger" onClick={() => { if (confirm(`Revoke key ${k.kid}? Every QR signed with it will fail verification and must be re-issued.`)) void act.run(async () => { await api(`/credentials/keys/${encodeURIComponent(k.kid)}/retire`, { method: 'POST' }); keys.reload(); }, 'Key revoked'); }}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Revoke a key only if it is compromised. In production keys live in an HSM and rotation happens there.</p>
        </div>

        <div className="card">
          <h2>Scheduled jobs</h2>
          <p className="muted">These run automatically every night at 02:00. Run them manually after maintenance or to check results.</p>
          <div className="row">
            <button disabled={act.busy} onClick={() => void act.run(async () => { const r = await api('/licences/jobs/validity', { method: 'POST' }); setJobs((j) => ({ ...j, licences: r })); notes.reload(); }, 'Licence validity job finished')}>Licence validity &amp; reminders</button>
            <button disabled={act.busy} onClick={() => void act.run(async () => { const r = await api('/tint/jobs/daily', { method: 'POST' }); setJobs((j) => ({ ...j, tint: r })); notes.reload(); }, 'Tint maintenance job finished')}>Tint permit expiry &amp; reminders</button>
          </div>
          {Object.keys(jobs).length > 0 && <pre className="mono" style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{JSON.stringify(jobs, null, 2)}</pre>}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Notification outbox (SMS / e-mail)</h2>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} style={{ width: 160 }}>
            <option value="">All channels</option><option value="SMS">SMS</option><option value="EMAIL">E-mail</option>
          </select>
        </div>
        <ErrorBox error={notes.error} />
        {notes.data?.length === 0 && <div className="empty">No notifications sent yet.</div>}
        {!!notes.data?.length && (
          <table>
            <thead><tr><th>When</th><th>Channel</th><th>Recipient</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {notes.data.map((n) => (
                <tr key={n.id}><td>{new Date(n.at).toLocaleString()}</td><td>{n.channel}</td><td className="mono">{n.recipient}</td><td>{n.message}</td><td><Badge value={n.status} /></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h2>Audit trail (latest 50)</h2><button className="secondary" onClick={() => { audit.reload(); reloadAll(); }}>Refresh</button></div>
        <table>
          <thead><tr><th>When</th><th>Role</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>
            {audit.data?.map((a) => (
              <tr key={a.id}><td>{new Date(a.at).toLocaleString()}</td><td>{a.role ?? 'public'}</td><td className="mono">{a.action}</td><td>{a.entity} <span className="mono muted">{a.entityId}</span></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
