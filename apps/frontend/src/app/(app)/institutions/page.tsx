'use client';

import { REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { confirmDialog } from '@/components/ConfirmDialog';

type InstitutionType = 'TEST_CENTRE' | 'TRAINING_INSTITUTION' | 'HEALTH_FACILITY' | 'HOSPITAL_MEDICAL_BOARD';
type Accreditation = 'ACCREDITED' | 'EXPIRING' | 'EXPIRED' | 'NOT_ACCREDITED' | 'SUSPENDED';

const TABS: { type: InstitutionType; label: string; icon: IconName }[] = [
  { type: 'TEST_CENTRE', label: 'Test centres & examiners', icon: 'car' },
  { type: 'TRAINING_INSTITUTION', label: 'Training institutions', icon: 'book' },
  { type: 'HEALTH_FACILITY', label: 'Health facilities', icon: 'shield' },
  { type: 'HOSPITAL_MEDICAL_BOARD', label: 'Hospital medical boards', icon: 'users' },
];

const TYPE_LABEL: Record<string, string> = {
  TEST_CENTRE: 'Test centre',
  TRAINING_INSTITUTION: 'Training institution',
  HEALTH_FACILITY: 'Health facility',
  HOSPITAL_MEDICAL_BOARD: 'Hospital medical board',
};

const STATUS_TONE: Record<Accreditation, 'ok' | 'warn' | 'bad' | ''> = {
  ACCREDITED: 'ok',
  EXPIRING: 'warn',
  EXPIRED: 'bad',
  NOT_ACCREDITED: '',
  SUSPENDED: 'bad',
};

interface Institution {
  id: string;
  name: string;
  type: InstitutionType;
  region?: string | null;
  registrationNumber?: string | null;
  accreditationNo?: string | null;
  accreditedUntil?: string | null;
  accreditationNote?: string | null;
  active: boolean;
  accreditation: Accreditation;
  examiners?: number;
  licensedExaminers?: number;
}

interface Examiner {
  id: string;
  fullName: string;
  email: string;
  active: boolean;
  professionalLicenceNo?: string | null;
  professionalLicenceExpiresAt?: string | null;
  lastLoginAt?: string | null;
  licence: Accreditation;
  examinerApprovedAt?: string | null;
  testsLast12Months: number;
  passRate: number | null;
}

interface InstitutionDetail extends Omit<Institution, 'examiners'> {
  examiners?: Examiner[];
  stats?: Record<string, number | null>;
}

interface Expiring {
  institutions: { id: string; name: string; type: InstitutionType; region?: string | null; accreditedUntil?: string | null; accreditation: Accreditation }[];
  examiners: {
    id: string;
    fullName: string;
    professionalLicenceNo?: string | null;
    professionalLicenceExpiresAt?: string | null;
    licence: Accreditation;
    organization?: { id: string; name: string } | null;
  }[];
}

function StatusBadge({ value }: { value?: string | null }) {
  if (!value) return null;
  const tone = STATUS_TONE[value as Accreditation] ?? '';
  return <span className={`badge ${tone}`}>{value.replaceAll('_', ' ')}</span>;
}

const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n}%`);
const rate = (passed?: number | null, total?: number | null) => (total ? `${Math.round(((passed ?? 0) / total) * 100)}%` : '—');

function Stat({ icon, label, value, note, tone = '' }: { icon: IconName; label: string; value: string | number; note?: string; tone?: '' | 'gold' | 'blue' | 'red' }) {
  return (
    <div className={`card stat ${tone}`}>
      <div className="ico"><Icon name={icon} /></div>
      <div>
        <div className="label">{label}</div>
        <div className="value">{value}</div>
        {note && <div className="muted" style={{ fontSize: 12 }}>{note}</div>}
      </div>
    </div>
  );
}

export default function InstitutionsPage() {
  const { user } = useAuth();
  const canView = hasRole(user, 'MOL_REVIEWER', 'LICENSING_OFFICER', 'LEAD_EXECUTIVE', 'LICENSING_SUPERVISOR', 'LICENSING_APPROVER', 'REGIONAL_SUPERVISOR', 'AUDITOR', 'ANALYST');
  const canEdit = hasRole(user, 'MOL_REVIEWER', 'LICENSING_SUPERVISOR');
  const canApprove = hasRole(user, 'LICENSING_SUPERVISOR');
  const isAdmin = user?.role === 'MOL_ADMIN';

  const [tab, setTab] = useState<InstitutionType>('TEST_CENTRE');
  const [selected, setSelected] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const list = useApi<Institution[]>(canView ? `/institutions?type=${tab}` : null);
  const expiring = useApi<Expiring>(canView ? '/institutions/expiring' : null);
  const detail = useApi<InstitutionDetail>(canView && selected ? `/institutions/${selected}` : null);

  const act = useAction();
  const listPage = usePagination(list.data, { label: 'institutions' });
  const expInst = usePagination(expiring.data?.institutions, { label: 'institutions' });
  const expExam = usePagination(expiring.data?.examiners, { label: 'examiners' });

  const reloadAll = () => {
    list.reload();
    expiring.reload();
    if (selected) detail.reload();
  };

  const open = (id: string, type?: InstitutionType) => {
    if (type && type !== tab) setTab(type);
    setSelected(id);
  };

  if (!canView) {
    return (
      <>
        <h1>Institutions &amp; accreditation</h1>
        <div className="card">
          <div className="empty">Institution records are available to Ministry reviewers, licensing officers and lead executives.</div>
        </div>
      </>
    );
  }

  const exp = expiring.data;
  const alertCount = (exp?.institutions.length ?? 0) + (exp?.examiners.length ?? 0);
  const d = detail.data && detail.data.id === selected ? detail.data : null;

  return (
    <>
      <h1>Institutions &amp; accreditation</h1>
      <p className="sub">
        Test centres and their examiners, training institutions and health facilities. Only accredited institutions may submit training
        records, test results and medical fitness results.
        {user?.role === 'LICENSING_OFFICER' && user.region && <> Showing institutions in <strong>{user.region}</strong>.</>}
      </p>

      <ErrorBox error={expiring.error} />
      {exp && alertCount > 0 && (
        <div className="card" style={{ borderLeft: '4px solid var(--warn)' }}>
          <div className="card-head">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="alert" /> Accreditation &amp; licence alerts</h2>
            <span className="total">{alertCount}</span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>Expired, missing or expiring within 60 days.</p>
          <div className="grid cols-2">
            <div>
              <h3 style={{ marginTop: 0 }}>Institutions</h3>
              {exp.institutions.length === 0 ? (
                <div className="empty">None.</div>
              ) : (
                <table>
                  <thead><tr><th>Institution</th><th>Type</th><th>Valid until</th><th>Status</th></tr></thead>
                  <tbody>
                    {expInst.rows.map((i) => (
                      <tr key={i.id}>
                        <td>
                          <a href="#" onClick={(e) => { e.preventDefault(); open(i.id, i.type); }}>{i.name}</a>
                          {i.region && <div className="muted" style={{ fontSize: 12 }}>{i.region}</div>}
                        </td>
                        <td>{TYPE_LABEL[i.type] ?? i.type}</td>
                        <td>{fmtDate(i.accreditedUntil)}</td>
                        <td><StatusBadge value={i.accreditation} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {expInst.pager}
            </div>
            <div>
              <h3 style={{ marginTop: 0 }}>Examiner licences</h3>
              {exp.examiners.length === 0 ? (
                <div className="empty">None.</div>
              ) : (
                <table>
                  <thead><tr><th>Examiner</th><th>Test centre</th><th>Expires</th><th>Status</th></tr></thead>
                  <tbody>
                    {expExam.rows.map((e) => (
                      <tr key={e.id}>
                        <td>
                          {e.fullName}
                          <div className="muted mono" style={{ fontSize: 12 }}>{e.professionalLicenceNo ?? 'no licence no.'}</div>
                        </td>
                        <td>
                          {e.organization ? (
                            <a href="#" onClick={(ev) => { ev.preventDefault(); open(e.organization!.id, 'TEST_CENTRE'); }}>{e.organization.name}</a>
                          ) : '—'}
                        </td>
                        <td>{fmtDate(e.professionalLicenceExpiresAt)}</td>
                        <td><StatusBadge value={e.licence} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {expExam.pager}
            </div>
          </div>
        </div>
      )}
      {exp && alertCount === 0 && (
        <div className="alert ok"><Icon name="check" /> All accreditations and examiner licences are valid for at least 60 days.</div>
      )}

      <Feedback error={act.error} message={act.message} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }} role="tablist">
        {TABS.map((t) => (
          <button
            key={t.type}
            role="tab"
            aria-selected={tab === t.type}
            className={tab === t.type ? '' : 'secondary'}
            onClick={() => { setTab(t.type); setSelected(null); }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Icon name={t.icon} /> {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{TABS.find((t) => t.type === tab)?.label}</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {list.data && <span className="total">{list.data.length}</span>}
            {canEdit && (
              <button className={showCreate ? 'secondary' : ''} onClick={() => setShowCreate((s) => !s)}>
                {showCreate ? 'Close' : `Add ${TYPE_LABEL[tab].toLowerCase()}`}
              </button>
            )}
          </div>
        </div>

        {canEdit && showCreate && (
          <form
            style={{ marginBottom: 18, paddingBottom: 18, borderBottom: '1px solid var(--line-2)' }}
            onSubmit={(e) => {
              const form = e.currentTarget;
              const f = formData(e);
              void act.run(async () => {
                const r = await api<Institution>('/institutions', { body: { ...f, type: f.type ?? tab } });
                form.reset();
                setShowCreate(false);
                if (r.type && r.type !== tab) setTab(r.type);
                setSelected(r.id);
                reloadAll();
                return r;
              }, 'Institution registered — record its accreditation to let it submit records');
            }}
          >
            <div className="row">
              <Field label="Name"><input name="name" required minLength={3} /></Field>
              <Field label="Type">
                <select name="type" defaultValue={tab}>
                  {TABS.map((t) => <option key={t.type} value={t.type}>{TYPE_LABEL[t.type]}</option>)}
                </select>
              </Field>
            </div>
            <div className="row">
              <Field label="Region">
                <select name="region" required defaultValue="">
                  <option value="" disabled>Select a region…</option>
                  {REGIONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </Field>
              <Field label="Registration number (optional)"><input name="registrationNumber" className="mono" /></Field>
            </div>
            <button disabled={act.busy}>{act.busy ? 'Saving…' : 'Register institution'}</button>
          </form>
        )}

        <ErrorBox error={list.error} />
        {list.loading && !list.data && <div className="empty">Loading…</div>}
        {list.data && list.data.length === 0 && <div className="empty">No institutions of this type registered.</div>}
        {list.data && list.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Name</th><th>Region</th><th>Accreditation no.</th><th>Valid until</th><th>Status</th>
                  {tab === 'TEST_CENTRE' && <th>Examiners (licensed / total)</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {listPage.rows.map((i) => (
                  <tr
                    key={i.id}
                    onClick={() => setSelected(i.id === selected ? null : i.id)}
                    style={{ cursor: 'pointer', background: i.id === selected ? 'var(--brand-50)' : undefined }}
                  >
                    <td>
                      <strong>{i.name}</strong>
                      {i.registrationNumber && <div className="muted mono" style={{ fontSize: 12 }}>{i.registrationNumber}</div>}
                    </td>
                    <td>{i.region ?? '—'}</td>
                    <td className="mono">{i.accreditationNo ?? '—'}</td>
                    <td>{fmtDate(i.accreditedUntil)}</td>
                    <td><StatusBadge value={i.accreditation} /></td>
                    {tab === 'TEST_CENTRE' && (
                      <td>
                        <span style={{ color: (i.licensedExaminers ?? 0) < (i.examiners ?? 0) ? 'var(--warn)' : undefined, fontWeight: 600 }}>
                          {i.licensedExaminers ?? 0}
                        </span>{' '}
                        / {i.examiners ?? 0}
                      </td>
                    )}
                    <td style={{ textAlign: 'right' }}><Icon name="chevron" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {listPage.pager}
      </div>

      {selected && (
        <div className="card">
          <ErrorBox error={detail.error} />
          {!d && detail.loading && <div className="empty">Loading…</div>}
          {d && (
            <InstitutionDetailView
              key={d.id}
              d={d}
              canEdit={canEdit}
              canApprove={canApprove}
              isAdmin={isAdmin}
              act={act}
              onChanged={reloadAll}
              onClose={() => setSelected(null)}
            />
          )}
        </div>
      )}
    </>
  );
}

function InstitutionDetailView({
  d,
  canEdit,
  canApprove,
  isAdmin,
  act,
  onChanged,
  onClose,
}: {
  d: InstitutionDetail;
  canEdit: boolean;
  canApprove: boolean;
  isAdmin: boolean;
  act: ReturnType<typeof useAction>;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [renewing, setRenewing] = useState<string | null>(null);
  const s = d.stats ?? {};
  const examPage = usePagination(d.examiners, { label: 'examiners' });

  return (
    <>
      <div className="card-head">
        <div>
          <h2 style={{ marginBottom: 2 }}>{d.name}</h2>
          <div className="muted" style={{ fontSize: 13 }}>
            {TYPE_LABEL[d.type] ?? d.type} · {d.region ?? 'no region'}
            {d.registrationNumber && <> · reg. <span className="mono">{d.registrationNumber}</span></>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <StatusBadge value={d.accreditation} />
          <button className="secondary" onClick={onClose}>Close</button>
        </div>
      </div>

      <div className="row" style={{ gap: 24, marginBottom: 16, fontSize: 14 }}>
        <div><span className="muted">Accreditation no.</span><div className="mono">{d.accreditationNo ?? '—'}</div></div>
        <div><span className="muted">Valid until</span><div>{fmtDate(d.accreditedUntil)}</div></div>
        <div><span className="muted">Operating</span><div>{d.active ? 'Active' : 'Suspended'}</div></div>
        {d.accreditationNote && <div style={{ flex: 2 }}><span className="muted">Last note</span><div>{d.accreditationNote}</div></div>}
      </div>

      <h3>Activity — last 12 months</h3>
      {d.type === 'TEST_CENTRE' && (
        <div className="grid cols-4">
          <Stat icon="book" label="Written tests" value={s.written ?? 0} note={`Pass rate ${rate(s.writtenPassed, s.written)}`} tone="blue" />
          <Stat icon="car" label="Practical tests" value={s.practical ?? 0} note={`Pass rate ${rate(s.practicalPassed, s.practical)}`} />
          <Stat icon="users" label="Examiners" value={d.examiners?.length ?? 0} note={`${d.examiners?.filter((e) => e.licence === 'ACCREDITED' || e.licence === 'EXPIRING').length ?? 0} with a valid licence`} tone="gold" />
          <Stat icon="chart" label="Tests conducted" value={(s.written ?? 0) + (s.practical ?? 0)} note="Written and practical" tone="red" />
        </div>
      )}
      {d.type === 'TRAINING_INSTITUTION' && (
        <div className="grid cols-4">
          <Stat icon="users" label="Trainees" value={s.trainees ?? 0} note={`${s.records ?? 0} training records`} />
          <Stat icon="book" label="Avg. theory hours" value={s.averageTheoryHours ?? 0} tone="blue" />
          <Stat icon="car" label="Avg. practical hours" value={s.averagePracticalHours ?? 0} tone="gold" />
          <Stat
            icon="chart"
            label="1st-attempt practical pass"
            value={pct(s.practicalFirstAttemptPassRate)}
            note={`${s.practicalFirstAttempts ?? 0} trainees tested at independent test centres`}
            tone="red"
          />
        </div>
      )}
      {(d.type === 'HEALTH_FACILITY' || d.type === 'HOSPITAL_MEDICAL_BOARD') && (
        <div className="grid cols-3">
          <Stat icon="shield" label="Medical results" value={s.medicalResults ?? 0} tone="blue" />
          <Stat icon="check" label="Fit" value={s.fit ?? 0} note={s.medicalResults ? `${rate(s.fit, s.medicalResults)} of results` : undefined} />
          <Stat icon="x" label="Unfit" value={s.unfit ?? 0} note={s.medicalResults ? `${rate(s.unfit, s.medicalResults)} of results` : undefined} tone="red" />
        </div>
      )}

      {d.type === 'TEST_CENTRE' && (
        <>
          <div className="card-head" style={{ marginTop: 20 }}>
            <h3 style={{ margin: 0 }}>Examiners</h3>
            {isAdmin ? (
              <Link href="/admin">Add examiner accounts in Administration →</Link>
            ) : (
              <span className="muted" style={{ fontSize: 12 }}>Examiner accounts are created by the system administrator.</span>
            )}
          </div>
          {!d.examiners?.length ? (
            <div className="empty">No examiners registered at this test centre.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Examiner</th><th>Professional licence</th><th>Expires</th><th>Licence status</th><th>Ministry approval</th>
                    <th>Tests (12 mo)</th><th>Pass rate</th><th>Last login</th>{canEdit && <th />}
                  </tr>
                </thead>
                <tbody>
                  {examPage.rows.map((e) => (
                    <ExaminerRow
                      key={e.id}
                      e={e}
                      canEdit={canEdit}
                      canApprove={canApprove}
                      renewing={renewing === e.id}
                      onRenew={() => setRenewing(renewing === e.id ? null : e.id)}
                      act={act}
                      onDone={() => { setRenewing(null); onChanged(); }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {examPage.pager}
        </>
      )}

      {canEdit && (
        <div className="grid cols-2" style={{ marginTop: 20 }}>
          <div>
            <h3 style={{ marginTop: 0 }}>{d.accreditationNo ? 'Renew accreditation' : 'Accredit'}</h3>
            <form
              onSubmit={(e) => {
                const f = formData(e);
                const body: Record<string, string> = { accreditationNo: f.accreditationNo, accreditedUntil: f.accreditedUntil };
                if (f.note) body.note = f.note;
                void act.run(async () => {
                  const r = await api(`/institutions/${d.id}/accreditation`, { body });
                  onChanged();
                  return r;
                }, `Accreditation recorded for ${d.name}`);
              }}
            >
              <div className="row">
                <Field label="Accreditation no.">
                  <input name="accreditationNo" required minLength={3} defaultValue={d.accreditationNo ?? ''} className="mono" />
                </Field>
                <Field label="Valid until">
                  <input name="accreditedUntil" type="date" required min={new Date(Date.now() + 864e5).toISOString().slice(0, 10)} />
                </Field>
              </div>
              <Field label="Note (optional)"><input name="note" placeholder="Inspection reference, conditions…" /></Field>
              <p className="muted" style={{ fontSize: 12 }}>Recording an accreditation also reinstates a suspended institution.</p>
              <button disabled={act.busy}>{d.accreditationNo ? 'Renew accreditation' : 'Accredit'}</button>
            </form>
          </div>
          <div>
            <h3 style={{ marginTop: 0 }}>{d.active ? 'Suspend institution' : 'Reinstate institution'}</h3>
            <form
              onSubmit={async (e) => {
                const form = e.currentTarget;
                const f = formData(e);
                const next = !d.active;
                if (!next && !(await confirmDialog(`Suspend ${d.name}? It will no longer be able to submit records and its staff will be notified.`))) return;
                void act.run(async () => {
                  const r = await api(`/institutions/${d.id}/status`, { body: { active: next, reason: f.reason } });
                  form.reset();
                  onChanged();
                  return r;
                }, next ? `${d.name} reinstated` : `${d.name} suspended`);
              }}
            >
              <Field label="Reason (shared with the institution's staff)">
                <textarea name="reason" required minLength={5} rows={3} />
              </Field>
              <button className={d.active ? 'danger' : ''} disabled={act.busy}>{d.active ? 'Suspend' : 'Reinstate'}</button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function ExaminerRow({
  e,
  canEdit,
  canApprove,
  renewing,
  onRenew,
  act,
  onDone,
}: {
  e: Examiner;
  canEdit: boolean;
  canApprove: boolean;
  renewing: boolean;
  onRenew: () => void;
  act: ReturnType<typeof useAction>;
  onDone: () => void;
}) {
  return (
    <>
      <tr style={e.active ? undefined : { opacity: 0.6 }}>
        <td>
          {e.fullName}
          <div className="muted" style={{ fontSize: 12 }}>{e.email}</div>
        </td>
        <td className="mono">{e.professionalLicenceNo ?? '—'}</td>
        <td>{fmtDate(e.professionalLicenceExpiresAt)}</td>
        <td><StatusBadge value={e.licence} /></td>
        <td>
          {e.examinerApprovedAt ? (
            <><Badge value="APPROVED" /><div className="muted" style={{ fontSize: 12 }}>{fmtDate(e.examinerApprovedAt)}</div></>
          ) : canApprove ? (
            <button
              disabled={act.busy}
              onClick={async () => {
                if (await confirmDialog(`Approve ${e.fullName} as an independent examiner? They will be able to conduct and record tests.`))
                  void act.run(async () => { const r = await api(`/institutions/examiners/${e.id}/approve`, { method: 'POST' }); onDone(); return r; }, `${e.fullName} approved as examiner`);
              }}
            >
              Approve
            </button>
          ) : (
            <span className="badge">awaiting approval</span>
          )}
        </td>
        <td>{e.testsLast12Months}</td>
        <td>{pct(e.passRate)}</td>
        <td>{fmtDate(e.lastLoginAt)}</td>
        {canEdit && (
          <td>
            <button className="secondary" onClick={onRenew}>{renewing ? 'Cancel' : 'Renew licence'}</button>
          </td>
        )}
      </tr>
      {canEdit && renewing && (
        <tr>
          <td colSpan={9}>
            <form
              className="row"
              style={{ alignItems: 'flex-end' }}
              onSubmit={(ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.currentTarget);
                const body = {
                  professionalLicenceNo: String(fd.get('professionalLicenceNo') ?? '').trim(),
                  professionalLicenceExpiresAt: String(fd.get('professionalLicenceExpiresAt') ?? ''),
                  active: fd.get('active') === 'on',
                };
                void act.run(async () => {
                  const r = await api(`/institutions/examiners/${e.id}`, { method: 'PATCH', body });
                  onDone();
                  return r;
                }, `Licence updated for ${e.fullName}`);
              }}
            >
              <Field label="Professional licence no.">
                <input name="professionalLicenceNo" required minLength={3} defaultValue={e.professionalLicenceNo ?? ''} className="mono" />
              </Field>
              <Field label="Expires">
                <input name="professionalLicenceExpiresAt" type="date" required defaultValue={e.professionalLicenceExpiresAt?.slice(0, 10) ?? ''} />
              </Field>
              <div className="field" style={{ flex: 0, minWidth: 120 }}>
                <label>Account</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  <input type="checkbox" name="active" defaultChecked={e.active} style={{ width: 'auto' }} /> Active
                </label>
              </div>
              <div className="field" style={{ flex: 0 }}>
                <label>&nbsp;</label>
                <button disabled={act.busy}>Save</button>
              </div>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
