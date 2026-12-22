'use client';

import { REGIONS, ROLES, ROLE_LABELS, roleConflicts, type Role } from '@dms/shared';
import { useMemo, useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Field, formData, useAction } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Drawer, Kpi, Search, ago, downloadCsv, initials } from './admin-ui';
import { alertDialog, confirmDialog } from '@/components/ConfirmDialog';

const PASSWORD_HINT = 'At least 10 characters with upper and lower case letters, a digit and a symbol';
const label = (r: string) => ROLE_LABELS[r as Role] ?? r;
const roleOption = (r: string) => <option key={r} value={r}>{label(r)}</option>;
const isLocked = (u: any) => !!u.lockedUntil && new Date(u.lockedUntil) > new Date();

/** Chip picker for further roles, with a live segregation-of-duties check. */
function RolePicker({ main, value, onChange }: { main: string; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(value.length > 0);
  const conflicts = roleConflicts([main, ...value]);
  return (
    <div className="field">
      <label>Further roles <span className="muted">(one person may hold several)</span></label>
      <div className="chips">
        {value.map((r) => (
          <button type="button" key={r} className="chip on" onClick={() => onChange(value.filter((x) => x !== r))} title="Remove">
            {label(r)} ×
          </button>
        ))}
        <button type="button" className="chip add" onClick={() => setOpen((o) => !o)}>{open ? 'Done' : '+ Add role'}</button>
      </div>
      {open && (
        <div className="chips pick">
          {ROLES.filter((r) => r !== main && r !== 'APPLICANT' && !value.includes(r)).map((r) => (
            <button type="button" key={r} className="chip" onClick={() => onChange([...value, r])}>{label(r)}</button>
          ))}
        </div>
      )}
      {conflicts.length > 0 && (
        <div className="alert bad" style={{ marginTop: 8 }}>
          Not allowed together (one person could approve their own work): {conflicts.map(([a, b]) => `${label(a)} + ${label(b)}`).join('; ')}
        </div>
      )}
    </div>
  );
}

export function UsersTab({ users, orgs, act }: { users: { data: any[] | null; error: unknown; reload: () => void }; orgs: any[]; act: ReturnType<typeof useAction> }) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [status, setStatus] = useState('');
  const [panel, setPanel] = useState<null | { mode: 'new' } | { mode: 'edit'; user: any } | { mode: 'password'; user: any }>(null);

  const all = users.data ?? [];
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((u) => {
      if (s && !`${u.fullName} ${u.email} ${u.organization?.name ?? ''} ${u.officerId ?? ''}`.toLowerCase().includes(s)) return false;
      if (roleFilter && u.role !== roleFilter && !(u.extraRoles ?? []).includes(roleFilter)) return false;
      if (status === 'active' && !u.active) return false;
      if (status === 'revoked' && u.active) return false;
      if (status === 'locked' && !isLocked(u)) return false;
      if (status === 'examiner' && !(u.role === 'EXAMINER' && !u.examinerApprovedAt)) return false;
      return true;
    });
  }, [all, q, roleFilter, status]);
  const { rows, pager, setPage } = usePagination(filtered, { label: 'users' });

  const done = (msg: string) => async (fn: () => Promise<unknown>) => {
    await act.run(async () => { const r = await fn(); setPanel(null); users.reload(); return r; }, msg);
  };

  return (
    <>
      <div className="grid cols-4">
        <Kpi icon="users" label="User accounts" value={all.length} note={`${all.filter((u) => u.role !== 'APPLICANT').length} staff`} />
        <Kpi icon="check" label="Active" value={all.filter((u) => u.active).length} note={`${all.filter((u) => !u.active).length} revoked or disabled`} tone="blue" />
        <Kpi icon="lock" label="Locked now" value={all.filter(isLocked).length} note="after repeated failed sign-ins" tone="red" />
        <Kpi icon="shield" label="Examiners awaiting approval" value={all.filter((u) => u.role === 'EXAMINER' && !u.examinerApprovedAt).length} note="approved by the Licensing Supervisor" tone="gold" />
      </div>

      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Search name, e-mail, organization, officer ID" />
          <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(0); }} aria-label="Role">
            <option value="">All roles</option>
            {ROLES.map(roleOption)}
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Status">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="revoked">Revoked / disabled</option>
            <option value="locked">Locked</option>
            <option value="examiner">Examiner awaiting approval</option>
          </select>
          <span className="grow" />
          <button className="secondary" onClick={() => downloadCsv('users', ['Name', 'E-mail', 'Role', 'Further roles', 'Region', 'Organization', 'Active', 'Last login'], filtered.map((u) => [u.fullName, u.email, label(u.role), (u.extraRoles ?? []).map(label).join('; '), u.region, u.organization?.name, u.active ? 'yes' : 'no', u.lastLoginAt]))}>Export CSV</button>
          <button onClick={() => setPanel({ mode: 'new' })}>+ Add user</button>
        </div>
        <ErrorBox error={users.error} />
        {users.data && filtered.length === 0 && <div className="empty">No users match these filters.</div>}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>User</th><th>Roles</th><th>{t('region')} · Organization</th><th>Last sign-in</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
            <tbody>
              {rows.map((u) => {
                const locked = isLocked(u);
                return (
                  <tr key={u.id} className={u.active ? '' : 'dim'}>
                    <td>
                      <div className="person">
                        <span className="avatar-sm">{initials(u.fullName)}</span>
                        <div>
                          <b>{u.fullName}</b>
                          <div className="muted">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="role-chip">{label(u.role)}</span>
                      {(u.extraRoles ?? []).map((r: string) => <span key={r} className="role-chip soft">{label(r)}</span>)}
                      {u.officerId && <div className="muted mono" style={{ marginTop: 4 }}>Officer {u.officerId}</div>}
                      {u.role === 'EXAMINER' && (
                        <div className="muted" style={{ marginTop: 4 }}>
                          {u.professionalLicenceNo ?? 'no licence'} · exp {fmtDate(u.professionalLicenceExpiresAt)} · {u.examinerApprovedAt ? <Badge value="APPROVED" /> : <Badge value="PENDING" />}
                        </div>
                      )}
                    </td>
                    <td>{u.region ?? t('national')}<div className="muted">{u.organization?.name ?? '—'}</div></td>
                    <td title={u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : ''}>{ago(u.lastLoginAt)}</td>
                    <td>
                      {u.active ? <Badge value="ACTIVE" /> : <Badge value="REVOKED" />}
                      {locked && <> <Badge value="LOCKED" /></>}
                      {u.failedLogins > 0 && !locked && <div className="muted">{u.failedLogins} failed attempt(s)</div>}
                    </td>
                    <td>
                      <div className="actions">
                        <button className="secondary" onClick={() => setPanel({ mode: 'edit', user: u })}>Edit</button>
                        <button className="secondary" onClick={() => setPanel({ mode: 'password', user: u })}>Reset password</button>
                        {locked && <button className="secondary" onClick={() => void done('Account unlocked')(() => api(`/admin/users/${u.id}/unlock`, { method: 'POST' }))}>Unlock</button>}
                        <button
                          className={u.active ? 'danger' : 'secondary'}
                          onClick={async () => {
                            if (!u.active || (await confirmDialog(`Revoke access for ${u.fullName}? They are signed out at their next request.`)))
                              void done(u.active ? 'Access revoked' : 'Access restored')(() => api(`/admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }));
                          }}
                        >
                          {u.active ? 'Revoke' : 'Restore'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {pager}
      </div>

      {panel?.mode === 'new' && <UserForm orgs={orgs} busy={act.busy} onClose={() => setPanel(null)} onSubmit={(body) => done('User created')(() => api('/admin/users', { body }))} />}
      {panel?.mode === 'edit' && <UserForm orgs={orgs} user={panel.user} busy={act.busy} onClose={() => setPanel(null)} onSubmit={(body) => done('User updated')(() => api(`/admin/users/${panel.user.id}`, { method: 'PATCH', body }))} />}
      {panel?.mode === 'password' && (
        <Drawer title="Reset password" subtitle={`${panel.user.fullName} · ${panel.user.email}`} onClose={() => setPanel(null)}>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              if (f.password !== f.confirm) { void alertDialog('The passwords do not match', { tone: 'warn', detail: 'Type the same password in both boxes.' }); return; }
              void done('Temporary password set; the user must change it at next sign-in')(() => api(`/admin/users/${panel.user.id}/reset-password`, { body: { password: f.password } }));
            }}
          >
            <Field label="Temporary password"><input name="password" type="password" minLength={10} required autoComplete="new-password" title={PASSWORD_HINT} /></Field>
            <Field label="Repeat"><input name="confirm" type="password" minLength={10} required autoComplete="new-password" /></Field>
            <p className="muted">{PASSWORD_HINT}. Any lockout is cleared. Give the password to the user in person or by phone — never by e-mail.</p>
            <div className="drawer-actions"><button type="button" className="secondary" onClick={() => setPanel(null)}>Cancel</button><button disabled={act.busy}>Set password</button></div>
          </form>
        </Drawer>
      )}
    </>
  );
}

function UserForm({ user, orgs, busy, onClose, onSubmit }: { user?: any; orgs: any[]; busy: boolean; onClose: () => void; onSubmit: (body: Record<string, unknown>) => void }) {
  const { t } = useI18n();
  const [role, setRole] = useState<string>(user?.role ?? 'LICENSING_OFFICER');
  const [extra, setExtra] = useState<string[]>(user?.extraRoles ?? []);
  const conflicts = roleConflicts([role, ...extra]);
  const all = [role, ...extra];
  const police = all.includes('TRAFFIC_POLICE') || all.includes('POLICE_SUPERVISOR');
  const examiner = all.includes('EXAMINER');
  return (
    <Drawer title={user ? `Edit ${user.fullName}` : 'Add user'} subtitle={user?.email ?? 'Creates a staff or applicant account'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          const f = formData(e);
          const body: Record<string, unknown> = { ...f };
          for (const k of Object.keys(body)) {
            // Editing: an emptied region / organization means "none"; other empty fields are left unchanged.
            if (body[k] === '') body[k] = user && (k === 'region' || k === 'organizationId') ? null : undefined;
          }
          onSubmit({ ...body, role, extraRoles: extra.filter((r) => r !== role) });
        }}
      >
        {!user && (
          <>
            <Field label={t('fullName')}><input name="fullName" required /></Field>
            <Field label={t('email')}><input name="email" type="email" required /></Field>
          </>
        )}
        <Field label="Main role"><select value={role} onChange={(e) => { setRole(e.target.value); setExtra((x) => x.filter((r) => r !== e.target.value)); }}>{ROLES.map(roleOption)}</select></Field>
        <RolePicker main={role} value={extra} onChange={setExtra} />
        <div className="row">
          <Field label={t('region')}><select name="region" defaultValue={user?.region ?? ''}><option value="">— national —</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
          <Field label="Organization"><select name="organizationId" defaultValue={user?.organization?.id ?? ''}><option value="">—</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
        </div>
        {police && <Field label="Officer ID (badge number, for PIN sign-in)"><input name="officerId" defaultValue={user?.officerId ?? ''} pattern="[A-Z0-9\-]{4,30}" placeholder="AA-POL-0002" /></Field>}
        {examiner && (
          <div className="row">
            <Field label="Professional licence no."><input name="professionalLicenceNo" required={!user} defaultValue={user?.professionalLicenceNo ?? ''} /></Field>
            <Field label="Licence expires"><input name="professionalLicenceExpiresAt" type="date" required={!user} defaultValue={user?.professionalLicenceExpiresAt?.slice(0, 10) ?? ''} /></Field>
          </div>
        )}
        {examiner && <p className="muted">Examiners must belong to a test centre. A new or changed licence number needs the Licensing Supervisor&apos;s approval before the examiner can conduct tests.</p>}
        {!user && (
          <>
            <Field label="Initial password"><input name="password" type="password" minLength={10} required autoComplete="new-password" title={PASSWORD_HINT} /></Field>
            <p className="muted">{PASSWORD_HINT}. The user is asked to change it at first sign-in.</p>
          </>
        )}
        <div className="drawer-actions">
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button disabled={busy || conflicts.length > 0}>{user ? 'Save changes' : 'Create user'}</button>
        </div>
      </form>
    </Drawer>
  );
}
