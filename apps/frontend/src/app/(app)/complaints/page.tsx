'use client';

import { COMPLAINT_LEVEL_ROLE, COMPLAINT_LEVELS, COMPLAINT_SLA_WORKING_DAYS, REGIONS } from '@dms/shared';
import type { ComplaintLevel } from '@dms/shared';
import { useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { SessionUser, useAuth } from '@/lib/auth';
import { confirmDialog } from '@/components/ConfirmDialog';

const STATUSES = ['OPEN', 'RESOLVED', 'ESCALATED', 'CLOSED'] as const;
const MODULES: { value: string; label: string }[] = [
  { value: 'LICENCE', label: 'Driving licence' },
  { value: 'TINT', label: 'Window-tint permit' },
  { value: 'LEGACY', label: 'Legacy licence conversion' },
  { value: 'OTHER', label: 'Other' },
];
const LEVEL_LABEL: Record<ComplaintLevel, string> = {
  LICENSING_AUTHORITY: 'Licensing authority',
  REGIONAL_BUREAU: 'Regional bureau',
  MINISTRY: 'Ministry',
};
const STATUS_TONE: Record<string, string> = { OPEN: 'warn', RESOLVED: 'ok', ESCALATED: '', CLOSED: '' };
const MINISTRY_ROLES = ['MOL_ADMIN', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER'];

interface ComplaintEvent {
  id: string;
  level: ComplaintLevel;
  action: string;
  note?: string | null;
  actorId?: string | null;
  at: string;
}

interface Complaint {
  id: string;
  number: string;
  module: string;
  subjectRef?: string | null;
  complainantName: string;
  complainantPhone?: string | null;
  description: string;
  region?: string | null;
  level: ComplaintLevel;
  status: string;
  dueAt: string;
  createdById?: string | null;
  createdAt: string;
  events?: ComplaintEvent[];
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS_TONE[status] ?? ''}`}>{status.toLowerCase()}</span>;
}

const isOverdue = (c: Complaint) => c.status === 'OPEN' && new Date(c.dueAt) < new Date();

/** Mirrors the server's handler check so only actions the user can take are offered. */
function isHandler(c: Complaint, user: SessionUser | null) {
  if (!user) return false;
  if (user.role === 'MOL_ADMIN') return true;
  if (c.level === 'MINISTRY') return MINISTRY_ROLES.includes(user.role);
  if (user.role !== COMPLAINT_LEVEL_ROLE[c.level]) return false;
  return !(user.region && c.region && user.region !== c.region);
}

/** Three-step indicator: Licensing authority → Regional bureau → Ministry. */
function LevelSteps({ level, compact }: { level: ComplaintLevel; compact?: boolean }) {
  const current = COMPLAINT_LEVELS.indexOf(level);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 8, flexWrap: compact ? 'nowrap' : 'wrap' }} title={LEVEL_LABEL[level]}>
      {COMPLAINT_LEVELS.map((l, i) => {
        const done = i < current;
        const active = i === current;
        const color = active ? 'var(--brand)' : done ? 'var(--brand-100)' : 'var(--line)';
        return (
          <div key={l} style={{ display: 'flex', alignItems: 'center', gap: compact ? 4 : 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: compact ? 18 : 24,
                  height: compact ? 18 : 24,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: compact ? 10 : 12,
                  fontWeight: 700,
                  background: color,
                  color: active ? '#fff' : done ? 'var(--brand-700)' : 'var(--muted)',
                  boxShadow: active ? 'var(--ring)' : undefined,
                }}
              >
                {done ? <Icon name="check" size={compact ? 10 : 13} /> : i + 1}
              </span>
              {(!compact || active) && (
                <span style={{ fontSize: compact ? 12 : 13, fontWeight: active ? 700 : 500, color: active ? 'var(--ink)' : 'var(--muted)', whiteSpace: 'nowrap' }}>
                  {LEVEL_LABEL[l]}
                </span>
              )}
            </div>
            {i < COMPLAINT_LEVELS.length - 1 && <span style={{ width: compact ? 10 : 28, height: 2, background: done ? 'var(--brand)' : 'var(--line)', borderRadius: 2 }} />}
          </div>
        );
      })}
    </div>
  );
}

export default function ComplaintsPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [moduleSel, setModule] = useState('LICENCE');
  const [showForm, setShowForm] = useState(false);

  const qs = new URLSearchParams({ ...(status && { status }), ...(overdue && { overdue: 'true' }) }).toString();
  const list = useApi<Complaint[]>(`/complaints${qs ? `?${qs}` : ''}`);
  const detail = useApi<Complaint>(selectedId ? `/complaints/${selectedId}` : null);
  const { rows, pager } = usePagination(list.data, { label: 'complaints' });
  const file = useAction();
  const act = useAction();

  const c = selectedId && detail.data?.id === selectedId ? detail.data : null;
  const handler = c ? isHandler(c, user) : false;
  const complainant = !!c && !!user && c.createdById === user.id;
  const canDecide = !!c && c.status === 'OPEN' && handler;
  const canEscalate = !!c && c.status !== 'CLOSED' && c.level !== 'MINISTRY' && (handler || complainant);
  const canClose = !!c && c.status !== 'CLOSED' && (handler || complainant);

  const afterAction = (form?: HTMLFormElement) => {
    form?.reset();
    detail.reload();
    list.reload();
  };

  const startLevel: ComplaintLevel = moduleSel === 'TINT' ? 'REGIONAL_BUREAU' : 'LICENSING_AUTHORITY';
  const openCount = list.data?.filter((x) => x.status === 'OPEN').length ?? 0;
  const overdueCount = list.data?.filter(isOverdue).length ?? 0;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>Complaints</h1>
          <p className="sub">
            Complaints move up three levels — licensing authority, regional bureau, Ministry — each with a decision deadline in working days. A complainant who disagrees with a decision, or whose
            complaint is overdue, may escalate it.
          </p>
        </div>
        <button onClick={() => setShowForm((v) => !v)} className={showForm ? 'secondary' : undefined}>
          {showForm ? 'Hide form' : 'File a complaint'}
        </button>
      </div>

      <div className="grid cols-3">
        {COMPLAINT_LEVELS.map((l, i) => (
          <div key={l} className={`card stat ${i === 1 ? 'gold' : i === 2 ? 'blue' : ''}`}>
            <div className="ico"><Icon name={i === 0 ? 'card' : i === 1 ? 'globe' : 'shield'} /></div>
            <div>
              <div className="label">Level {i + 1} · {LEVEL_LABEL[l]}</div>
              <div className="value">{COMPLAINT_SLA_WORKING_DAYS[l]} days</div>
              <div className="muted" style={{ fontSize: 12 }}>Working days to decide</div>
            </div>
          </div>
        ))}
      </div>

      {showForm && (
        <div className="card">
          <div className="card-head">
            <h2>File a complaint</h2>
            <span className="total">Starts at: {LEVEL_LABEL[startLevel]}</span>
          </div>
          <Feedback error={file.error} message={file.message} />
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const form = e.currentTarget;
              void file.run(async () => {
                const created = await api<Complaint>('/complaints', { body: f });
                form.reset();
                setModule('LICENCE');
                list.reload();
                setSelectedId(created.id);
                return created;
              }, 'Complaint filed. You will be notified by SMS when a decision is made.');
            }}
          >
            <div className="row">
              <Field label="About">
                <select name="module" value={moduleSel} onChange={(e) => setModule(e.target.value)} required>
                  {MODULES.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Licence, permit or application number (optional)">
                <input name="subjectRef" className="mono" />
              </Field>
              <Field label="Region">
                <select name="region" defaultValue={user?.region ?? ''} required={!user?.region}>
                  <option value="">{user?.region ? `— (${user.region})` : 'Select region…'}</option>
                  {REGIONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="row">
              <Field label="Complainant name">
                <input name="complainantName" defaultValue={user?.fullName ?? ''} required minLength={2} />
              </Field>
              <Field label="Phone (for SMS updates)">
                <input name="complainantPhone" type="tel" placeholder="+251 9…" />
              </Field>
            </div>
            <Field label="Description">
              <textarea name="description" required minLength={10} rows={4} placeholder="What happened, when and where (at least 10 characters)" />
            </Field>
            <button disabled={file.busy}>{file.busy ? 'Submitting…' : 'Submit complaint'}</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Complaints</h2>
          {list.data && (
            <span className="total">
              {list.data.length} shown · {openCount} open{overdueCount > 0 ? ` · ${overdueCount} overdue` : ''}
            </span>
          )}
        </div>
        <div className="row">
          <div className="field">
            <label>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <label style={{ display: 'flex', gap: 6, fontWeight: 400, marginBottom: 20, alignItems: 'center' }}>
            <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} style={{ width: 'auto' }} /> Overdue only
          </label>
        </div>
        <ErrorBox error={list.error} />
        {list.loading && !list.data && <div className="empty">Loading…</div>}
        {list.data && list.data.length === 0 && <div className="empty">No complaints match these filters.</div>}
        {list.data && list.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Number</th><th>About</th><th>Complainant</th><th>Region</th><th>Level</th><th>Status</th><th>Due</th></tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const late = isOverdue(x);
                  return (
                    <tr
                      key={x.id}
                      onClick={() => setSelectedId(x.id)}
                      style={{ cursor: 'pointer', background: x.id === selectedId ? 'var(--brand-50)' : undefined }}
                    >
                      <td className="mono"><a href="#" onClick={(e) => e.preventDefault()}>{x.number}</a></td>
                      <td>
                        {MODULES.find((m) => m.value === x.module)?.label ?? x.module}
                        {x.subjectRef && <div className="muted mono" style={{ fontSize: 12 }}>{x.subjectRef}</div>}
                      </td>
                      <td>{x.complainantName}</td>
                      <td>{x.region ?? '—'}</td>
                      <td><LevelSteps level={x.level} compact /></td>
                      <td><StatusBadge status={x.status} /></td>
                      <td style={{ color: late ? 'var(--bad)' : undefined, fontWeight: late ? 700 : undefined, whiteSpace: 'nowrap' }}>
                        {fmtDate(x.dueAt)}
                        {late && <div style={{ fontSize: 11 }}>Overdue</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pager}
      </div>

      {selectedId && (
        <div className="card">
          <div className="card-head">
            <h2>{c ? `Complaint ${c.number}` : 'Complaint'}</h2>
            <button className="secondary" onClick={() => setSelectedId(null)}>
              <Icon name="x" size={14} /> Close panel
            </button>
          </div>
          <ErrorBox error={detail.error} />
          {!c && detail.loading && <div className="empty">Loading…</div>}
          {c && (
            <>
              <LevelSteps level={c.level} />
              <div className="grid cols-4" style={{ marginTop: 18 }}>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>Status</div>
                  <StatusBadge status={c.status} />
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>Decision due</div>
                  <strong style={{ color: isOverdue(c) ? 'var(--bad)' : undefined }}>
                    {fmtDate(c.dueAt)}
                    {isOverdue(c) && ' · overdue'}
                  </strong>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>About</div>
                  <strong>{MODULES.find((m) => m.value === c.module)?.label ?? c.module}</strong>
                  {c.subjectRef && <div className="mono" style={{ fontSize: 12 }}>{c.subjectRef}</div>}
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>Complainant</div>
                  <strong>{c.complainantName}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {c.complainantPhone ?? 'No phone'} · {c.region ?? '—'}
                  </div>
                </div>
              </div>
              <div style={{ marginTop: 16, padding: '12px 14px', background: 'var(--line-2)', borderRadius: 'var(--radius-sm)', whiteSpace: 'pre-wrap' }}>{c.description}</div>

              <h3 style={{ marginTop: 22 }}>History</h3>
              {c.events && c.events.length > 0 ? (
                <ul className="timeline">
                  {c.events.map((ev) => (
                    <li key={ev.id}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong>{ev.action.replaceAll('_', ' ').toLowerCase().replace(/^./, (s) => s.toUpperCase())}</strong>
                        <span className="badge">{LEVEL_LABEL[ev.level] ?? ev.level}</span>
                        <span className="muted" style={{ fontSize: 12 }}>{new Date(ev.at).toLocaleString()}</span>
                        {user && ev.actorId === user.id && <span className="muted" style={{ fontSize: 12 }}>· you</span>}
                      </div>
                      {ev.note && <div style={{ marginTop: 4 }}>{ev.note}</div>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty">No events yet.</div>
              )}

              <Feedback error={act.error} message={act.message} />

              {canDecide && (
                <form
                  style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line-2)' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fd = new FormData(form);
                    const resolved = fd.get('resolved') === 'true';
                    const decision = String(fd.get('decision') ?? '').trim();
                    void act.run(async () => {
                      const r = await api(`/complaints/${c.id}/decide`, { body: { resolved, decision } });
                      afterAction(form);
                      return r;
                    }, resolved ? 'Decision recorded: complaint resolved' : 'Decision recorded');
                  }}
                >
                  <h3 style={{ marginTop: 0 }}>Record a decision · {LEVEL_LABEL[c.level]}</h3>
                  <Field label="Decision">
                    <textarea name="decision" required minLength={5} rows={3} />
                  </Field>
                  <div className="row" style={{ alignItems: 'center' }}>
                    <label style={{ display: 'flex', gap: 6, fontWeight: 400, alignItems: 'center' }}>
                      <input type="radio" name="resolved" value="true" defaultChecked style={{ width: 'auto' }} /> Resolve the complaint
                    </label>
                    <label style={{ display: 'flex', gap: 6, fontWeight: 400, alignItems: 'center' }}>
                      <input type="radio" name="resolved" value="false" style={{ width: 'auto' }} /> Record decision, keep open
                    </label>
                  </div>
                  <button disabled={act.busy} style={{ marginTop: 12 }}>Save decision</button>
                </form>
              )}

              {canEscalate && (
                <form
                  style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line-2)' }}
                  onSubmit={(e) => {
                    const f = formData(e);
                    const form = e.currentTarget;
                    const next = COMPLAINT_LEVELS[COMPLAINT_LEVELS.indexOf(c.level) + 1];
                    void act.run(async () => {
                      const r = await api(`/complaints/${c.id}/escalate`, { body: { reason: f.reason } });
                      afterAction(form);
                      return r;
                    }, `Escalated to the ${LEVEL_LABEL[next].toLowerCase()}`);
                  }}
                >
                  <h3 style={{ marginTop: 0 }}>
                    Escalate to {LEVEL_LABEL[COMPLAINT_LEVELS[COMPLAINT_LEVELS.indexOf(c.level) + 1]]}
                  </h3>
                  <Field label="Reason">
                    <textarea name="reason" required minLength={5} rows={2} placeholder={complainant ? 'Why you disagree with the decision or delay' : 'Why the next level should decide'} />
                  </Field>
                  <button className="secondary" disabled={act.busy}>
                    <Icon name="arrow" size={14} /> Escalate
                  </button>
                </form>
              )}

              {canClose && (
                <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line-2)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <button
                    className="danger"
                    disabled={act.busy}
                    onClick={async () => {
                      if (!(await confirmDialog(`Close complaint ${c.number}? It can no longer be escalated.`))) return;
                      void act.run(async () => {
                        const r = await api(`/complaints/${c.id}/close`, { method: 'POST' });
                        afterAction();
                        return r;
                      }, 'Complaint closed');
                    }}
                  >
                    Close complaint
                  </button>
                  <span className="muted" style={{ fontSize: 13 }}>Closing ends the process; no further escalation is possible.</span>
                </div>
              )}

              {!canDecide && !canEscalate && !canClose && (
                <div className="empty">{c.status === 'CLOSED' ? 'This complaint is closed.' : 'No actions are available to you at this level.'}</div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
