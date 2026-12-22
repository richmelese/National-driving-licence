'use client';

import { useMemo } from 'react';
import { usePagination } from '@/components/Pagination';
import { Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

/** W10.2: the Ministry tint reviewer (M1) manages members of the designated hospital medical boards. */
export function BoardsCard() {
  const { data: boards, error, reload } = useApi<any[]>('/tint/medical-boards');
  const act = useAction();
  // One row per member (or one placeholder row for a board with no members), paginated together.
  const flat = useMemo(() => (boards ?? []).flatMap((b) => (b.members.length ? b.members.map((m: any) => ({ b, m })) : [{ b, m: null }])), [boards]);
  const { rows, pager } = usePagination(flat, { label: 'members' });
  return (
    <div className="card">
      <div className="card-head">
        <h2>Designated hospital medical boards</h2>
        <span className="muted">Members confirm medical tint applications directly in the system</span>
      </div>
      <Feedback error={act.error ?? error} message={act.message} />
      <table>
        <thead><tr><th>Board</th><th>Member</th><th>E-mail</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
        <tbody>
          {rows.map(({ b, m }) =>
            m
              ? (
                  <tr key={m.id}>
                    <td>{b.name}</td>
                    <td>{m.fullName}</td>
                    <td>{m.email}</td>
                    <td>{fmtDate(m.lastLoginAt)}</td>
                    <td>{m.active ? <span className="badge ok">active</span> : <span className="badge bad">disabled</span>}</td>
                    <td>
                      <button className="secondary" disabled={act.busy} onClick={() => void act.run(async () => { await api(`/tint/medical-boards/members/${m.id}/status`, { body: { active: !m.active } }); reload(); }, m.active ? 'Member disabled' : 'Member enabled')}>
                        {m.active ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                )
              : <tr key={b.id}><td>{b.name}</td><td colSpan={5} className="muted">No members yet</td></tr>,
          )}
        </tbody>
      </table>
      {pager}
      <h3>Register a board member</h3>
      <form
        onSubmit={(e) => {
          const f = formData(e);
          const form = e.currentTarget;
          void act.run(async () => {
            await api('/tint/medical-boards/members', { body: f });
            form.reset();
            reload();
          }, 'Board member registered');
        }}
      >
        <div className="row">
          <Field label="Hospital medical board">
            <select name="organizationId" required>
              <option value="">Select…</option>
              {boards?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Full name"><input name="fullName" required minLength={3} /></Field>
          <Field label="E-mail"><input name="email" type="email" required /></Field>
          <Field label="Initial password (10+ chars, upper, lower, digit, symbol)"><input name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
        </div>
        <button disabled={act.busy}>Register member</button>
      </form>
    </div>
  );
}
