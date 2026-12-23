'use client';

import { EDUCATION_LABELS, EDUCATION_LEVELS, EducationLevel, LICENCE_CATEGORIES } from '@dms/shared';
import { Fragment, ReactNode, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

interface CategoryRule {
  category: string;
  vehicles: string;
  minAge: number;
  healthGroup: 1 | 2;
  minEducation: string;
  minExperienceYears: number;
  requires: string[];
  includes: string[];
  allowsTrailerEndorsement: boolean;
  minTheoryHours: number;
  minPracticalHours: number;
  active: boolean;
  updatedAt?: string | null;
}

interface LicenceCode {
  code: string;
  description: string;
  medical: boolean;
  active: boolean;
}

interface Fee {
  code: string;
  description: string;
  amount: number;
  active: boolean;
  updatedAt?: string;
}

interface EducationLevelRow {
  code: string;
  label: string;
}

type Entity = 'CATEGORY_RULE' | 'LICENCE_CODE' | 'FEE' | 'LEGACY_CONVERSION_RULE';
type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'APPLIED';
interface Person {
  id: string;
  fullName: string;
  email: string;
}
interface Change {
  id: string;
  entity: Entity;
  key: string;
  payload: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  reason: string;
  effectiveFrom: string;
  status: Status;
  proposedById: string;
  proposedBy: Person | null;
  decidedBy: Person | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedAt: string | null;
  createdAt: string;
}
interface Version {
  id: string;
  category: string;
  data: Record<string, unknown>;
  validFrom: string;
  validTo: string | null;
  changeId: string | null;
}

const ENTITY_LABEL: Record<Entity, string> = {
  CATEGORY_RULE: 'Category rule',
  LICENCE_CODE: 'Licence code',
  FEE: 'Fee',
  LEGACY_CONVERSION_RULE: 'Conversion table row',
};
const STATUS_TONE: Record<Status, string> = { PENDING: 'warn', APPROVED: '', REJECTED: 'bad', APPLIED: 'ok' };
const LEGAL_BASES = [
  ['REG_362_1961', 'Table ሀ — Regulation 362/1961'],
  ['PROC_600_2000', 'Table ለ — Proclamation 600/2000'],
  ['PROC_1074_2010', 'Table ሐ — Proclamation 1074/2010'],
] as const;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString() : '—');
const show = (v: unknown): string => {
  if (v === undefined) return '—';
  if (v === null) return '(none)';
  if (Array.isArray(v)) return v.length ? v.join(', ') : '(none)';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Only the fields that differ from the current values. */
const changed = (next: Record<string, unknown>, current: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(next).filter(([k, v]) => !same(v, current[k])));

function Chips({ items }: { items: string[] }) {
  if (!items.length) return <span className="muted">—</span>;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {items.map((i) => (
        <span key={i} className="badge mono">{i}</span>
      ))}
    </span>
  );
}

function StatusBadge({ s }: { s: Status }) {
  return <span className={`badge ${STATUS_TONE[s]}`}>{s === 'APPROVED' ? 'SCHEDULED' : s}</span>;
}

function Who({ p, at }: { p: Person | null; at?: string | null }) {
  if (!p) return <span className="muted">—</span>;
  return (
    <span>
      {p.fullName}
      <div className="muted" style={{ fontSize: 11 }}>{p.email}{at ? ` · ${fmtDateTime(at)}` : ''}</div>
    </span>
  );
}

/** Previous vs proposed values of the fields a change touches. */
function Diff({ c }: { c: Change }) {
  const keys = Object.keys(c.payload);
  return (
    <table style={{ fontSize: 12, margin: 0 }}>
      <thead>
        <tr><th>Field</th><th>Previous</th><th>Proposed</th></tr>
      </thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <td className="mono">{k}</td>
            <td style={{ color: 'var(--bad, #b42318)', textDecoration: c.previous ? 'line-through' : undefined }}>{c.previous ? show(c.previous[k]) : '(new)'}</td>
            <td style={{ color: 'var(--ok, #067647)', fontWeight: 600 }}>{show(c.payload[k])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Reason and effective date — required on every proposal. */
function ProposalFooter({ busy, onCancel, label = 'Submit proposal' }: { busy: boolean; onCancel?: () => void; label?: string }) {
  return (
    <>
      <div className="row">
        <Field label="Reason for the change (min. 5 characters)">
          <textarea name="reason" required minLength={5} maxLength={1000} placeholder="Legal basis, directive amendment or decision reference" style={{ minHeight: 56 }} />
        </Field>
        <div className="field" style={{ flex: 0, minWidth: 180 }}>
          <label>Effective from</label>
          <input name="effectiveFrom" type="date" required min={todayIso()} defaultValue={todayIso()} />
        </div>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
        A second master data manager or the licensing supervisor must approve. The change applies from the effective date; past records keep the rule in force at the time.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button disabled={busy}>{busy ? 'Submitting…' : label}</button>
        {onCancel && <button type="button" className="secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </>
  );
}

const footerValues = (fd: FormData) => ({ reason: String(fd.get('reason') ?? '').trim(), effectiveFrom: String(fd.get('effectiveFrom') ?? '') });

function Card({ title, total, children, right }: { title: string; total?: number; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        {total !== undefined && <span className="total">{total}</span>}
        {right && <div style={{ marginLeft: 'auto' }}>{right}</div>}
      </div>
      {children}
    </div>
  );
}

export default function MasterDataPage() {
  const { user } = useAuth();
  const canPropose = hasRole(user, 'MASTER_DATA_MANAGER');
  const canApprove = hasRole(user, 'MASTER_DATA_MANAGER', 'LICENSING_SUPERVISOR');
  const canReadChanges = hasRole(user, 'MASTER_DATA_MANAGER', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER', 'AUDITOR');

  const categories = useApi<CategoryRule[]>('/master-data/categories');
  const codes = useApi<LicenceCode[]>('/master-data/codes');
  const fees = useApi<Fee[]>('/master-data/fees');
  const levels = useApi<EducationLevelRow[]>('/master-data/education-levels');
  const changes = useApi<Change[]>(canReadChanges ? '/master-data/changes' : null);

  const [proposing, setProposing] = useState<string | null>(null); // "<entity>:<key>"
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const act = useAction();

  const reloadAll = () => {
    categories.reload();
    codes.reload();
    fees.reload();
    changes.reload();
  };

  const levelOptions: EducationLevelRow[] =
    levels.data && levels.data.length > 0 ? levels.data : EDUCATION_LEVELS.map((code) => ({ code, label: EDUCATION_LABELS[code] }));
  const educationLabel = (code: string) => levelOptions.find((l) => l.code === code)?.label ?? EDUCATION_LABELS[code as EducationLevel] ?? code;

  const open = (changes.data ?? []).filter((c) => c.status === 'PENDING' || c.status === 'APPROVED');
  const decided = (changes.data ?? []).filter((c) => c.status === 'REJECTED' || c.status === 'APPLIED');
  const openFor = (entity: Entity, key: string) => open.find((c) => c.entity === entity && c.key === key);
  const openPage = usePagination(open, { label: 'changes' });
  const codePage = usePagination(codes.data, { label: 'codes' });
  const feePage = usePagination(fees.data, { label: 'fees' });

  const submit = (entity: Entity, key: string, payload: Record<string, unknown>, fd: FormData, form?: HTMLFormElement) => {
    if (!Object.keys(payload).length) {
      void act.run(async () => {
        throw new Error('Nothing changed — edit at least one value before proposing.');
      });
      return;
    }
    void act.run(async () => {
      const r = await api<Change>('/master-data/changes', { body: { entity, key, payload, ...footerValues(fd) } });
      setProposing(null);
      form?.reset();
      changes.reload();
      return r;
    }, `Change to ${ENTITY_LABEL[entity].toLowerCase()} ${key} proposed — awaiting a second person's approval`);
  };

  const proposeBtn = (entity: Entity, key: string) => {
    if (!canPropose) return null;
    const pending = openFor(entity, key);
    if (pending) return <span className="badge warn" title="An open change exists for this item">{pending.status === 'PENDING' ? 'Change pending' : 'Change scheduled'}</span>;
    return (
      <button className="secondary" disabled={act.busy} title={proposing && proposing !== `${entity}:${key}` ? "Closes the other open form and opens this one" : undefined} onClick={() => setProposing(`${entity}:${key}`)}>
        Propose change
      </button>
    );
  };

  return (
    <>
      <h1>Licence master data (Annex 1 &amp; 2)</h1>
      <p className="sub">
        Licence categories, prerequisites, age, education, experience, health group and training hours, licence codes, fees and the legacy conversion table.
        No single administrator can change these rules alone: a master data manager proposes a change, and a second master data manager or the licensing supervisor approves it with an effective date.
      </p>

      <div className="grid cols-3">
        <div className="card stat">
          <div className="ico"><Icon name="card" /></div>
          <div>
            <div className="label">Categories</div>
            <div className="value">{categories.data ? categories.data.filter((c) => c.active).length : '—'}</div>
            <div className="muted" style={{ fontSize: 12 }}>Active of {categories.data?.length ?? LICENCE_CATEGORIES.length} · {codes.data?.filter((c) => c.active).length ?? 0} active codes · {fees.data?.length ?? 0} fees</div>
          </div>
        </div>
        <div className="card stat blue">
          <div className="ico"><Icon name="history" /></div>
          <div>
            <div className="label">Open changes</div>
            <div className="value">{canReadChanges ? open.length : '—'}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              {canReadChanges ? `${open.filter((c) => c.status === 'PENDING').length} awaiting approval · ${open.filter((c) => c.status === 'APPROVED').length} scheduled` : 'Visible to master data staff'}
            </div>
          </div>
        </div>
        <div className="card stat gold">
          <div className="ico"><Icon name="lock" /></div>
          <div>
            <div className="label">Your access</div>
            <div className="value" style={{ fontSize: 20 }}>{canPropose && canApprove ? 'Propose & approve' : canPropose ? 'Propose' : canApprove ? 'Approve' : 'View only'}</div>
            <div className="muted" style={{ fontSize: 12 }}>You can never approve your own proposal.</div>
          </div>
        </div>
      </div>

      <Feedback error={act.error} message={act.message} />

      {canReadChanges && (
        <Card title="Pending changes" total={open.length}>
          <ErrorBox error={changes.error} />
          {changes.loading && !changes.data && <div className="empty">Loading…</div>}
          {changes.data && open.length === 0 && <div className="empty">No changes awaiting approval or scheduled.</div>}
          {openPage.rows.map((c) => (
            <PendingChange key={c.id} c={c} me={user?.id} canApprove={canApprove} act={act} onDone={reloadAll} />
          ))}
          {openPage.pager}
        </Card>
      )}

      <div className="alert" style={{ alignItems: 'flex-start', background: 'var(--warn-bg)', color: 'var(--warn)' }}>
        <Icon name="alert" />
        <span>
          <strong>Assumption to confirm.</strong> Minimum education, driving experience and training hours are not stated in the concept note.
          The values below are initial defaults and must be confirmed against Annex 1 and 2 of the Driver Licence Directive by the Ministry.
          Minimum age, health group, hierarchy and prerequisites follow §5.4.1–5.4.2.
        </span>
      </div>

      <Card title="Licence categories" total={categories.data?.length}>
        <ErrorBox error={categories.error} />
        {categories.loading && !categories.data && <div className="empty">Loading…</div>}
        {categories.data && categories.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Vehicles</th>
                  <th title="Categories automatically covered by this one (read-only)">Includes</th>
                  <th title="Categories that must be held first">Requires</th>
                  <th>Min age</th>
                  <th>Health group</th>
                  <th>Min education</th>
                  <th>Experience</th>
                  <th>Theory / practical hrs</th>
                  <th>Trailer (E)</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {categories.data.map((c) => (
                  <CategoryRows
                    key={c.category}
                    c={c}
                    educationLabel={educationLabel}
                    actions={
                      <span style={{ display: 'inline-flex', gap: 6, whiteSpace: 'nowrap' }}>
                        {proposeBtn('CATEGORY_RULE', c.category)}
                        <button className="secondary" onClick={() => setHistoryOf(historyOf === c.category ? null : c.category)}>
                          {historyOf === c.category ? 'Hide history' : 'Versions'}
                        </button>
                      </span>
                    }
                    proposing={proposing === `CATEGORY_RULE:${c.category}`}
                    form={
                      <CategoryProposalForm
                        rule={c}
                        levels={levelOptions}
                        busy={act.busy}
                        onCancel={() => setProposing(null)}
                        onSubmit={(payload, fd) => submit('CATEGORY_RULE', c.category, changed(payload, c as unknown as Record<string, unknown>), fd)}
                      />
                    }
                    history={historyOf === c.category ? <VersionHistory category={c.category} educationLabel={educationLabel} /> : null}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ marginBottom: 0 }}>
          <strong>Includes</strong> is the structural hierarchy (holding the category also covers these) and cannot be changed.
          <strong> Requires</strong> lists categories that must already be held; experience years count from when a prerequisite was first granted.
          Every applied change closes the previous version at the effective date, so past applications are judged by the rule then in force.
        </p>
      </Card>

      <Card title="Licence codes" total={codes.data?.length} right={canPropose && proposing !== 'LICENCE_CODE:new' ? <button className="secondary" disabled={act.busy} onClick={() => setProposing('LICENCE_CODE:new')}>Propose new code</button> : null}>
        <ErrorBox error={codes.error} />
        {proposing === 'LICENCE_CODE:new' && (
          <form
            style={{ padding: '8px 0' }}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const key = String(fd.get('code') ?? '').trim().toUpperCase();
              submit('LICENCE_CODE', key, { description: String(fd.get('description') ?? '').trim(), medical: fd.get('medical') === 'on' }, fd, e.currentTarget);
            }}
          >
            <h3 style={{ marginTop: 0 }}>Propose a new licence code</h3>
            <div className="row">
              <Field label="Code (1–4 capital letters or digits)">
                <input name="code" required pattern="[A-Za-z0-9]{1,4}" maxLength={4} className="mono" placeholder="e.g. 96" style={{ textTransform: 'uppercase' }} />
              </Field>
              <Field label="Description">
                <input name="description" required minLength={3} placeholder="What the code restricts or permits" />
              </Field>
              <div className="field" style={{ flex: 0, minWidth: 160 }}>
                <label>Medical</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  <input type="checkbox" name="medical" style={{ width: 'auto' }} /> Medical restriction
                </label>
              </div>
            </div>
            <ProposalFooter busy={act.busy} onCancel={() => setProposing(null)} />
          </form>
        )}
        {codes.data && codes.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Code</th><th>Description</th><th>Medical</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {codePage.rows.map((c) =>
                  proposing === `LICENCE_CODE:${c.code}` ? (
                    <tr key={c.code}>
                      <td className="mono"><strong>{c.code}</strong></td>
                      <td colSpan={4}>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            const next = { description: String(fd.get('description') ?? '').trim(), medical: fd.get('medical') === 'on', active: fd.get('active') === 'on' };
                            submit('LICENCE_CODE', c.code, changed(next, c as unknown as Record<string, unknown>), fd);
                          }}
                        >
                          <div className="row" style={{ alignItems: 'flex-end' }}>
                            <Field label="Description">
                              <input name="description" required minLength={3} defaultValue={c.description} />
                            </Field>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                              <input type="checkbox" name="medical" defaultChecked={c.medical} style={{ width: 'auto' }} /> Medical
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                              <input type="checkbox" name="active" defaultChecked={c.active} style={{ width: 'auto' }} /> Active (may be put on new cards)
                            </label>
                          </div>
                          <ProposalFooter busy={act.busy} onCancel={() => setProposing(null)} />
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={c.code} style={c.active ? undefined : { opacity: 0.6 }}>
                      <td className="mono"><strong>{c.code}</strong></td>
                      <td>{c.description}</td>
                      <td>{c.medical ? <span className="badge warn">Medical</span> : <span className="muted">—</span>}</td>
                      <td>{c.active ? <span className="badge ok">Active</span> : <span className="badge bad">Inactive</span>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{proposeBtn('LICENCE_CODE', c.code)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        {codePage.pager}
        <p className="muted" style={{ marginBottom: 0 }}>
          Codes 10–44 cover adapted vehicles; 79(…) carries a restriction kept from a legacy licence and is entered per licence. Medical codes are set from medical fitness results.
        </p>
      </Card>

      <Card title="Fees" total={fees.data?.length} right={canPropose && proposing !== 'FEE:new' ? <button className="secondary" disabled={act.busy} onClick={() => setProposing('FEE:new')}>Propose new fee</button> : null}>
        <ErrorBox error={fees.error} />
        {proposing === 'FEE:new' && (
          <form
            style={{ padding: '8px 0' }}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const key = String(fd.get('code') ?? '').trim().toUpperCase();
              submit('FEE', key, { description: String(fd.get('description') ?? '').trim(), amount: Number(fd.get('amount')) }, fd, e.currentTarget);
            }}
          >
            <h3 style={{ marginTop: 0 }}>Propose a new fee</h3>
            <div className="row">
              <Field label="Fee code (CAPITALS and _)">
                <input name="code" required pattern="[A-Za-z][A-Za-z0-9_]{2,39}" className="mono" placeholder="e.g. DUPLICATE_CARD" style={{ textTransform: 'uppercase' }} />
              </Field>
              <Field label="Description">
                <input name="description" required minLength={3} />
              </Field>
              <Field label="Amount (ETB)">
                <input name="amount" type="number" min={0} step={1} required />
              </Field>
            </div>
            <ProposalFooter busy={act.busy} onCancel={() => setProposing(null)} />
          </form>
        )}
        {fees.data && fees.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Code</th><th>Description</th><th style={{ textAlign: 'right' }}>Amount (ETB)</th><th>Status</th><th>Updated</th><th /></tr>
              </thead>
              <tbody>
                {feePage.rows.map((f) =>
                  proposing === `FEE:${f.code}` ? (
                    <tr key={f.code}>
                      <td className="mono"><strong>{f.code}</strong></td>
                      <td colSpan={5}>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            const next = { description: String(fd.get('description') ?? '').trim(), amount: Number(fd.get('amount')), active: fd.get('active') === 'on' };
                            submit('FEE', f.code, changed(next, f as unknown as Record<string, unknown>), fd);
                          }}
                        >
                          <div className="row" style={{ alignItems: 'flex-end' }}>
                            <Field label="Description">
                              <input name="description" required minLength={3} defaultValue={f.description} />
                            </Field>
                            <Field label="Amount (ETB)">
                              <input name="amount" type="number" min={0} step={1} required defaultValue={f.amount} />
                            </Field>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                              <input type="checkbox" name="active" defaultChecked={f.active} style={{ width: 'auto' }} /> Active
                            </label>
                          </div>
                          <ProposalFooter busy={act.busy} onCancel={() => setProposing(null)} />
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={f.code} style={f.active ? undefined : { opacity: 0.6 }}>
                      <td className="mono"><strong>{f.code}</strong></td>
                      <td>{f.description}</td>
                      <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{f.amount.toLocaleString()}</td>
                      <td>{f.active ? <span className="badge ok">Active</span> : <span className="badge bad">Inactive</span>}</td>
                      <td className="muted">{fmtDate(f.updatedAt)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{proposeBtn('FEE', f.code)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        {feePage.pager}
      </Card>

      {canPropose && (
        <Card title="Legacy conversion table (Annex 3)">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const key = [fd.get('legalBasis'), String(fd.get('legacyCategory') ?? '').trim(), fd.get('newCategory')].join('|');
              const remove = fd.get('remove') === 'on';
              const payload: Record<string, unknown> = remove ? { remove: true } : {};
              if (!remove) {
                const rc = String(fd.get('restrictionCode') ?? '').trim();
                const note = String(fd.get('note') ?? '').trim();
                if (rc) payload.restrictionCode = rc;
                if (note) payload.note = note;
                if (!rc && !note) payload.note = 'Conversion row';
              }
              submit('LEGACY_CONVERSION_RULE', key, payload, fd, e.currentTarget);
            }}
          >
            <p className="muted" style={{ marginTop: 0 }}>Propose adding, updating or removing a row of the legacy-to-new category conversion table. The current table is shown on the Legacy licences page.</p>
            <div className="row">
              <Field label="Legal basis">
                <select name="legalBasis">
                  {LEGAL_BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Legacy category">
                <input name="legacyCategory" required placeholder="e.g. Taxi 1" />
              </Field>
              <Field label="New category">
                <select name="newCategory">
                  {LICENCE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Restriction code carried over">
                <input name="restrictionCode" placeholder="e.g. 79(…)" />
              </Field>
              <Field label="Note">
                <input name="note" />
              </Field>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500, marginBottom: 8 }}>
              <input type="checkbox" name="remove" style={{ width: 'auto' }} /> Remove this row instead
            </label>
            <ProposalFooter busy={act.busy} />
          </form>
        </Card>
      )}

      {canReadChanges && <ChangeHistory rows={decided} />}
    </>
  );
}

function CategoryRows({
  c,
  educationLabel,
  actions,
  proposing,
  form,
  history,
}: {
  c: CategoryRule;
  educationLabel: (code: string) => string;
  actions: ReactNode;
  proposing: boolean;
  form: ReactNode;
  history: ReactNode;
}) {
  return (
    <>
      <tr style={c.active ? undefined : { opacity: 0.6 }}>
        <td><strong className="mono">{c.category}</strong></td>
        <td>{c.vehicles}</td>
        <td><Chips items={c.includes} /></td>
        <td><Chips items={c.requires} /></td>
        <td>{c.minAge}</td>
        <td><span className={`badge ${c.healthGroup === 2 ? 'warn' : ''}`}>Group {c.healthGroup}</span></td>
        <td>{educationLabel(c.minEducation)}</td>
        <td>{c.minExperienceYears ? `${c.minExperienceYears} yr${c.minExperienceYears === 1 ? '' : 's'}` : '—'}</td>
        <td>{c.minTheoryHours} / {c.minPracticalHours}</td>
        <td>{c.allowsTrailerEndorsement ? <span className="badge ok">Allowed</span> : <span className="badge">No</span>}</td>
        <td>
          {c.active ? <span className="badge ok">Active</span> : <span className="badge bad">Inactive</span>}
          {c.updatedAt && <div className="muted" style={{ fontSize: 11 }}>upd. {fmtDate(c.updatedAt)}</div>}
        </td>
        <td>{actions}</td>
      </tr>
      {proposing && (
        <tr>
          <td colSpan={12}>{form}</td>
        </tr>
      )}
      {history && (
        <tr>
          <td colSpan={12} style={{ background: 'var(--brand-50, #f4f8f6)' }}>{history}</td>
        </tr>
      )}
    </>
  );
}

function PendingChange({
  c,
  me,
  canApprove,
  act,
  onDone,
}: {
  c: Change;
  me?: string;
  canApprove: boolean;
  act: ReturnType<typeof useAction>;
  onDone: () => void;
}) {
  const [note, setNote] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(c.effectiveFrom.slice(0, 10) < todayIso() ? todayIso() : c.effectiveFrom.slice(0, 10));
  const own = c.proposedById === me;
  const decide = (verb: 'approve' | 'reject') => {
    if (verb === 'reject' && note.trim().length < 3) {
      void act.run(async () => {
        throw new Error('Enter a note (at least 3 characters) explaining the rejection.');
      });
      return;
    }
    const body = verb === 'approve' ? { note: note.trim() || undefined, ...(effectiveFrom !== c.effectiveFrom.slice(0, 10) ? { effectiveFrom } : {}) } : { note: note.trim() };
    void act.run(async () => {
      const r = await api<Change>(`/master-data/changes/${c.id}/${verb}`, { body });
      onDone();
      return r;
    }, verb === 'approve' ? `Change to ${c.key} approved` : `Change to ${c.key} ${c.status === 'APPROVED' ? 'withdrawn' : 'rejected'}`);
  };
  return (
    <div style={{ border: '1px solid var(--line, #e4e9e6)', borderRadius: 10, padding: 12, marginBottom: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <StatusBadge s={c.status} />
        <strong>{ENTITY_LABEL[c.entity]}</strong>
        <span className="mono badge">{c.key}</span>
        <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>
          Effective {fmtDate(c.effectiveFrom)}
        </span>
      </div>
      <div className="grid cols-2" style={{ marginTop: 8, gap: 12 }}>
        <div><Diff c={c} /></div>
        <div style={{ fontSize: 13 }}>
          <div><span className="muted">Reason:</span> {c.reason}</div>
          <div style={{ marginTop: 6 }}><span className="muted">Proposed by:</span> <Who p={c.proposedBy} at={c.createdAt} /></div>
          {c.status === 'APPROVED' && (
            <div style={{ marginTop: 6 }}>
              <span className="muted">Approved by:</span> <Who p={c.decidedBy} at={c.decidedAt} />
              <div className="muted" style={{ fontSize: 12 }}>Applied automatically on {fmtDate(c.effectiveFrom)}.{c.decisionNote ? ` Note: ${c.decisionNote}` : ''}</div>
            </div>
          )}
        </div>
      </div>
      {canApprove && (
        <div className="row" style={{ alignItems: 'flex-end', marginTop: 8 }}>
          <Field label={c.status === 'PENDING' ? 'Decision note (required to reject)' : 'Reason for withdrawing'}>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </Field>
          {c.status === 'PENDING' && !own && (
            <div className="field" style={{ flex: 0, minWidth: 170 }}>
              <label>Effective from</label>
              <input type="date" min={todayIso()} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </div>
          )}
          <div className="field" style={{ flex: 0, whiteSpace: 'nowrap' }}>
            <label>&nbsp;</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {c.status === 'PENDING' && !own && <button disabled={act.busy} onClick={() => decide('approve')}>Approve</button>}
              {(c.status === 'APPROVED' || !own) && (
                <button className="danger" disabled={act.busy} onClick={() => decide('reject')}>{c.status === 'APPROVED' ? 'Withdraw' : 'Reject'}</button>
              )}
              {c.status === 'PENDING' && own && (
                <>
                  <span className="muted" style={{ alignSelf: 'center', fontSize: 12 }}>Your proposal — awaiting a second person.</span>
                  <button className="secondary" disabled={act.busy} onClick={() => decide('reject')}>Withdraw</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ChangeHistory({ rows }: { rows: Change[] }) {
  const [entity, setEntity] = useState<Entity | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.filter((r) => !entity || r.entity === entity);
  const page = usePagination(shown, { label: 'changes' });
  return (
    <Card
      title="Change history"
      total={shown.length}
      right={
        <select value={entity} onChange={(e) => setEntity(e.target.value as Entity | '')} style={{ width: 'auto' }}>
          <option value="">All items</option>
          {(Object.keys(ENTITY_LABEL) as Entity[]).map((k) => <option key={k} value={k}>{ENTITY_LABEL[k]}</option>)}
        </select>
      }
    >
      {shown.length === 0 && <div className="empty">No decided changes yet.</div>}
      {shown.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr><th>Item</th><th>Status</th><th>Effective</th><th>Proposed by</th><th>Decided by</th><th>Applied</th><th>Reason / note</th><th /></tr>
            </thead>
            <tbody>
              {page.rows.map((c) => (
                <Fragment key={c.id}>
                  <tr>
                    <td>{ENTITY_LABEL[c.entity]} <span className="mono badge">{c.key}</span></td>
                    <td><StatusBadge s={c.status} /></td>
                    <td>{fmtDate(c.effectiveFrom)}</td>
                    <td><Who p={c.proposedBy} at={c.createdAt} /></td>
                    <td><Who p={c.decidedBy} at={c.decidedAt} /></td>
                    <td>{c.appliedAt ? fmtDateTime(c.appliedAt) : '—'}</td>
                    <td style={{ maxWidth: 280 }}>
                      {c.reason}
                      {c.decisionNote && <div className="muted" style={{ fontSize: 12 }}>Note: {c.decisionNote}</div>}
                    </td>
                    <td><button className="secondary" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide' : 'Diff'}</button></td>
                  </tr>
                  {open === c.id && (
                    <tr key={`${c.id}-diff`}>
                      <td colSpan={8}><Diff c={c} /></td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.pager}
    </Card>
  );
}

function VersionHistory({ category, educationLabel }: { category: string; educationLabel: (code: string) => string }) {
  const versions = useApi<Version[]>(`/master-data/categories/${encodeURIComponent(category)}/versions`);
  const page = usePagination(versions.data, { label: 'versions' });
  return (
    <div style={{ padding: '4px 0' }}>
      <h3 style={{ margin: '0 0 6px' }}>Versions of category <span className="mono">{category}</span></h3>
      <ErrorBox error={versions.error} />
      {versions.loading && !versions.data && <div className="empty">Loading…</div>}
      {versions.data && versions.data.length === 0 && <div className="empty">No versions recorded yet.</div>}
      {versions.data && versions.data.length > 0 && (
        <table style={{ fontSize: 12 }}>
          <thead>
            <tr><th>Valid from</th><th>Valid to</th><th>Min age</th><th>Health</th><th>Education</th><th>Experience</th><th>Requires</th><th>Theory / practical</th><th>Trailer</th><th>Active</th><th>Change</th></tr>
          </thead>
          <tbody>
            {page.rows.map((v) => {
              const d = v.data as unknown as CategoryRule;
              return (
                <tr key={v.id} style={v.validTo ? { opacity: 0.75 } : undefined}>
                  <td>{new Date(v.validFrom).getTime() === 0 ? 'Initial' : fmtDateTime(v.validFrom)}</td>
                  <td>{v.validTo ? fmtDateTime(v.validTo) : <span className="badge ok">In force</span>}</td>
                  <td>{d.minAge}</td>
                  <td>{d.healthGroup}</td>
                  <td>{educationLabel(d.minEducation)}</td>
                  <td>{d.minExperienceYears}</td>
                  <td><Chips items={d.requires ?? []} /></td>
                  <td>{d.minTheoryHours} / {d.minPracticalHours}</td>
                  <td>{show(d.allowsTrailerEndorsement)}</td>
                  <td>{show(d.active)}</td>
                  <td className="mono muted">{v.changeId ? v.changeId.slice(0, 8) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {page.pager}
    </div>
  );
}

function CategoryProposalForm({
  rule,
  levels,
  busy,
  onSubmit,
  onCancel,
}: {
  rule: CategoryRule;
  levels: EducationLevelRow[];
  busy: boolean;
  onSubmit: (payload: Record<string, unknown>, fd: FormData) => void;
  onCancel: () => void;
}) {
  const others = LICENCE_CATEGORIES.filter((c) => c !== rule.category);
  return (
    <form
      style={{ padding: '8px 0' }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        onSubmit(
          {
            vehicles: String(fd.get('vehicles') ?? '').trim(),
            minAge: Number(fd.get('minAge')),
            healthGroup: Number(fd.get('healthGroup')),
            minEducation: String(fd.get('minEducation')),
            minExperienceYears: Number(fd.get('minExperienceYears')),
            minTheoryHours: Number(fd.get('minTheoryHours')),
            minPracticalHours: Number(fd.get('minPracticalHours')),
            requires: fd.getAll('requires').map(String),
            allowsTrailerEndorsement: fd.get('allowsTrailerEndorsement') === 'on',
            active: fd.get('active') === 'on',
          },
          fd,
        );
      }}
    >
      <h3 style={{ marginTop: 0 }}>
        Propose a change to category <span className="mono">{rule.category}</span>
      </h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>Prefilled with the current values; only the fields you change are proposed.</p>
      <div className="row">
        <Field label="Vehicles">
          <input name="vehicles" required minLength={3} defaultValue={rule.vehicles} />
        </Field>
      </div>
      <div className="row">
        <Field label="Minimum age (14–30)">
          <input name="minAge" type="number" min={14} max={30} required defaultValue={rule.minAge} />
        </Field>
        <Field label="Health group">
          <select name="healthGroup" defaultValue={String(rule.healthGroup)}>
            <option value="1">Group 1 (private)</option>
            <option value="2">Group 2 (professional)</option>
          </select>
        </Field>
        <Field label="Minimum education">
          <select name="minEducation" defaultValue={rule.minEducation}>
            {levels.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
        </Field>
      </div>
      <div className="row">
        <Field label="Experience (years holding prerequisite, 0–10)">
          <input name="minExperienceYears" type="number" min={0} max={10} required defaultValue={rule.minExperienceYears} />
        </Field>
        <Field label="Minimum theory hours (0–200)">
          <input name="minTheoryHours" type="number" min={0} max={200} required defaultValue={rule.minTheoryHours} />
        </Field>
        <Field label="Minimum practical hours (0–200)">
          <input name="minPracticalHours" type="number" min={0} max={200} required defaultValue={rule.minPracticalHours} />
        </Field>
      </div>
      <div className="row">
        <div className="field">
          <label>Requires (must already be held, max 5)</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {others.map((c) => (
              <label key={c} style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 500 }}>
                <input type="checkbox" name="requires" value={c} defaultChecked={rule.requires.includes(c)} style={{ width: 'auto' }} />
                <span className="mono">{c}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <label>Includes (hierarchy — read-only)</label>
          <div><Chips items={rule.includes} /></div>
        </div>
      </div>
      <div className="row">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
          <input type="checkbox" name="allowsTrailerEndorsement" defaultChecked={rule.allowsTrailerEndorsement} style={{ width: 'auto' }} />
          Trailer endorsement (E) allowed
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
          <input type="checkbox" name="active" defaultChecked={rule.active} style={{ width: 'auto' }} />
          Active (new applications accepted)
        </label>
      </div>
      <ProposalFooter busy={busy} onCancel={onCancel} />
    </form>
  );
}
