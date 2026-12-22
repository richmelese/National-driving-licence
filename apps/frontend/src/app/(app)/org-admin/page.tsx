'use client';

import { ORG_ASSIGNABLE_ROLES, ROLE_LABELS, roleConflicts, type Role } from '@dms/shared';
import { useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { usePagination } from '@/components/Pagination';
import { api, fmtDate } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { confirmDialog } from '@/components/ConfirmDialog';

const PASSWORD_HINT = 'At least 10 characters with upper and lower case letters, a digit and a symbol';

/** S2: an organization administrator manages the staff accounts of their own organization only. */
export default function OrgAdminPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const users = useApi<any[]>('/org-admin/users');
  const staff = usePagination(users.data, { label: 'staff' });
  const act = useAction();
  const allowed = (ORG_ASSIGNABLE_ROLES[user?.organization?.type ?? ''] ?? []) as Role[];
  const [role, setRole] = useState<string>('');
  const mainRole = role || allowed[0] || '';
  const [extra, setExtra] = useState<string[]>([]);
  const conflicts = roleConflicts([mainRole, ...extra]);

  const label = (r: string) => ROLE_LABELS[r as Role] ?? r;

  return (
    <>
      <h1>Organization users</h1>
      <p className="sub">
        Staff accounts of <b>{user?.organization?.name ?? 'your organization'}</b>. You can grant only the roles that belong to this kind of
        organization; Ministry roles are granted by the national administrator.
      </p>
      <Feedback error={act.error} message={act.message} />

      <div className="card">
        <h2>Add staff member</h2>
        {allowed.length === 0 ? (
          <div className="empty">This organization type has no roles an organization administrator may grant.</div>
        ) : (
          <form
            onSubmit={(e) => {
              const form = e.currentTarget;
              const f = formData(e);
              for (const k of Object.keys(f)) if (f[k] === '') delete f[k];
              void act.run(async () => {
                const r = await api('/org-admin/users', { body: { ...f, role: mainRole, extraRoles: extra } });
                form.reset();
                setExtra([]);
                users.reload();
                return r;
              }, 'Staff account created');
            }}
          >
            <div className="row">
              <Field label={t('fullName')}><input name="fullName" required /></Field>
              <Field label={t('email')}><input name="email" type="email" required /></Field>
            </div>
            <div className="row">
              <Field label="Role">
                <select value={mainRole} onChange={(e) => { setRole(e.target.value); setExtra((x) => x.filter((r) => r !== e.target.value)); }}>
                  {allowed.map((r) => <option key={r} value={r}>{label(r)}</option>)}
                </select>
              </Field>
              <Field label="Initial password"><input name="password" type="password" minLength={10} required title={PASSWORD_HINT} /></Field>
            </div>
            {allowed.length > 1 && (
              <Field label="Further roles (optional)">
                <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
                  {allowed.filter((r) => r !== mainRole).map((r) => (
                    <label key={r} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" checked={extra.includes(r)} onChange={(e) => setExtra((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} style={{ width: 'auto' }} />
                      {label(r)}
                    </label>
                  ))}
                </div>
              </Field>
            )}
            {conflicts.length > 0 && <div className="error">Not allowed together: {conflicts.map(([a, b]) => `${label(a)} + ${label(b)}`).join('; ')}</div>}
            {mainRole === 'EXAMINER' && (
              <div className="row">
                <Field label="Examiner professional licence no."><input name="professionalLicenceNo" required /></Field>
                <Field label="Professional licence expires"><input name="professionalLicenceExpiresAt" type="date" required /></Field>
              </div>
            )}
            <p className="muted">
              {PASSWORD_HINT}.{mainRole === 'EXAMINER' && ' A new examiner cannot conduct tests until the Licensing Supervisor approves them.'}
            </p>
            <button disabled={act.busy || conflicts.length > 0}>Create</button>
          </form>
        )}
      </div>

      <div className="card">
        <h2>Staff</h2>
        <ErrorBox error={users.error} />
        {users.data?.length === 0 && <div className="empty">No staff accounts yet.</div>}
        {!!users.data?.length && (
          <table>
            <thead><tr><th>Name</th><th>{t('email')}</th><th>Roles</th><th>Last login</th><th>Status</th><th /></tr></thead>
            <tbody>
              {staff.rows.map((u) => {
                const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
                const manageable = [u.role, ...(u.extraRoles ?? [])].every((r: Role) => allowed.includes(r));
                return (
                  <tr key={u.id}>
                    <td>{u.fullName}{u.professionalLicenceNo && <div className="muted mono">{u.professionalLicenceNo} · exp {fmtDate(u.professionalLicenceExpiresAt)}</div>}</td>
                    <td>{u.email}</td>
                    <td>
                      {[u.role, ...(u.extraRoles ?? [])].map(label).join(', ')}
                      {u.role === 'EXAMINER' && <div>{u.examinerApprovedAt ? <Badge value="APPROVED" /> : <span className="badge">awaiting Ministry approval</span>}</div>}
                    </td>
                    <td>{u.lastLoginAt ? fmtDate(u.lastLoginAt) : '—'}</td>
                    <td>{u.active ? <Badge value="ACTIVE" /> : <Badge value="REVOKED" />} {locked && <Badge value="LOCKED" />}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {locked && (
                        <button className="secondary" onClick={() => void act.run(async () => { await api(`/org-admin/users/${u.id}/unlock`, { method: 'POST' }); users.reload(); }, 'Account unlocked')}>Unlock</button>
                      )}{' '}
                      {manageable && u.id !== user?.id && (
                        <button
                          className={u.active ? 'danger' : 'secondary'}
                          onClick={async () => {
                            if (!u.active || (await confirmDialog(`Revoke access for ${u.fullName}?`)))
                              void act.run(async () => { await api(`/org-admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); users.reload(); }, u.active ? 'Access revoked' : 'Access restored');
                          }}
                        >
                          {u.active ? 'Revoke' : 'Restore'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {staff.pager}
      </div>
    </>
  );
}
