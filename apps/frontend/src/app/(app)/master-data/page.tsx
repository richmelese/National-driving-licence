'use client';

import { EDUCATION_LABELS, EDUCATION_LEVELS, EducationLevel, LICENCE_CATEGORIES } from '@dms/shared';
import { useState } from 'react';
import { Icon } from '@/components/Icons';
import { ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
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

interface EducationLevelRow {
  code: string;
  label: string;
}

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

function YesNo({ value, yes = 'Yes', no = 'No' }: { value: boolean; yes?: string; no?: string }) {
  return value ? <span className="badge ok">{yes}</span> : <span className="badge">{no}</span>;
}

export default function MasterDataPage() {
  const { user } = useAuth();
  const canEdit = hasRole(user, 'MOL_REVIEWER');

  const categories = useApi<CategoryRule[]>('/master-data/categories');
  const codes = useApi<LicenceCode[]>('/master-data/codes');
  const levels = useApi<EducationLevelRow[]>('/master-data/education-levels');

  const [editing, setEditing] = useState<string | null>(null);
  const catAct = useAction();

  const [editingCode, setEditingCode] = useState<string | null>(null);
  const codeAct = useAction();

  const levelOptions: EducationLevelRow[] =
    levels.data && levels.data.length > 0
      ? levels.data
      : EDUCATION_LEVELS.map((code) => ({ code, label: EDUCATION_LABELS[code] }));
  const educationLabel = (code: string) =>
    levelOptions.find((l) => l.code === code)?.label ?? EDUCATION_LABELS[code as EducationLevel] ?? code;

  const activeCodes = codes.data?.filter((c) => c.active).length ?? 0;
  const medicalCodes = codes.data?.filter((c) => c.medical).length ?? 0;

  const saveCategory = (category: string, e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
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
    };
    void catAct.run(async () => {
      const r = await api(`/master-data/categories/${encodeURIComponent(category)}`, { method: 'PATCH', body });
      setEditing(null);
      categories.reload();
      return r;
    }, `Category ${category} updated`);
  };

  return (
    <>
      <h1>Licence master data (Annex 1 &amp; 2)</h1>
      <p className="sub">
        Licence categories, their hierarchy and prerequisites, minimum age, education, experience, health group and training hours,
        and the codes a licence card can carry. Changes take effect immediately for new applications.
      </p>

      <div className="grid cols-3">
        <div className="card stat">
          <div className="ico"><Icon name="card" /></div>
          <div>
            <div className="label">Categories</div>
            <div className="value">{categories.data ? categories.data.filter((c) => c.active).length : '—'}</div>
            <div className="muted" style={{ fontSize: 12 }}>Active of {categories.data?.length ?? LICENCE_CATEGORIES.length} defined</div>
          </div>
        </div>
        <div className="card stat blue">
          <div className="ico"><Icon name="book" /></div>
          <div>
            <div className="label">Licence codes</div>
            <div className="value">{codes.data ? activeCodes : '—'}</div>
            <div className="muted" style={{ fontSize: 12 }}>Active of {codes.data?.length ?? 0} · {medicalCodes} medical</div>
          </div>
        </div>
        <div className="card stat gold">
          <div className="ico"><Icon name="lock" /></div>
          <div>
            <div className="label">Your access</div>
            <div className="value" style={{ fontSize: 20 }}>{canEdit ? 'Edit' : 'View only'}</div>
            <div className="muted" style={{ fontSize: 12 }}>Ministry reviewers maintain master data.</div>
          </div>
        </div>
      </div>

      <div className="alert" style={{ alignItems: 'flex-start', background: 'var(--warn-bg)', color: 'var(--warn)' }}>
        <Icon name="alert" />
        <span>
          <strong>Assumption to confirm.</strong> Minimum education, driving experience and training hours are not stated in the concept note.
          The values below are initial defaults and must be confirmed against Annex 1 and 2 of the Driver Licence Directive by the Ministry.
          Minimum age, health group, hierarchy and prerequisites follow §5.4.1–5.4.2.
        </span>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Licence categories</h2>
          {categories.data && <span className="total">{categories.data.length}</span>}
        </div>
        <Feedback error={catAct.error} message={catAct.message} />
        <ErrorBox error={categories.error} />
        {categories.loading && !categories.data && <div className="empty">Loading…</div>}
        {categories.data && categories.data.length === 0 && <div className="empty">No categories defined.</div>}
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
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {categories.data.map((c) =>
                  editing === c.category ? (
                    <tr key={c.category}>
                      <td colSpan={canEdit ? 12 : 11}>
                        <CategoryEditForm
                          rule={c}
                          levels={levelOptions}
                          busy={catAct.busy}
                          onSubmit={(e) => saveCategory(c.category, e)}
                          onCancel={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={c.category} style={c.active ? undefined : { opacity: 0.6 }}>
                      <td><strong className="mono">{c.category}</strong></td>
                      <td>{c.vehicles}</td>
                      <td><Chips items={c.includes} /></td>
                      <td><Chips items={c.requires} /></td>
                      <td>{c.minAge}</td>
                      <td>
                        <span className={`badge ${c.healthGroup === 2 ? 'warn' : ''}`}>Group {c.healthGroup}</span>
                      </td>
                      <td>{educationLabel(c.minEducation)}</td>
                      <td>{c.minExperienceYears ? `${c.minExperienceYears} yr${c.minExperienceYears === 1 ? '' : 's'}` : '—'}</td>
                      <td>{c.minTheoryHours} / {c.minPracticalHours}</td>
                      <td><YesNo value={c.allowsTrailerEndorsement} yes="Allowed" no="No" /></td>
                      <td>
                        {c.active ? <span className="badge ok">Active</span> : <span className="badge bad">Inactive</span>}
                        {c.updatedAt && <div className="muted" style={{ fontSize: 11 }}>upd. {fmtDate(c.updatedAt)}</div>}
                      </td>
                      {canEdit && (
                        <td>
                          <button className="secondary" disabled={catAct.busy || (editing !== null && editing !== c.category)} onClick={() => setEditing(c.category)}>
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ marginBottom: 0 }}>
          <strong>Includes</strong> is the structural hierarchy (holding the category also covers these) and cannot be changed here.
          <strong> Requires</strong> lists categories that must already be held; experience years count from when a prerequisite was first granted.
          Health group 1 licences are valid 5 years (2 after age 65); group 2 licences 2 years (1 after age 60).
        </p>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Licence codes</h2>
          {codes.data && <span className="total">{codes.data.length}</span>}
        </div>
        <Feedback error={codeAct.error} message={codeAct.message} />
        <ErrorBox error={codes.error} />

        {canEdit && (
          <form
            onSubmit={(e) => {
              const form = e.currentTarget;
              const f = formData(e);
              const body = { code: (f.code ?? '').toUpperCase(), description: f.description, medical: f.medical === 'on' };
              void codeAct.run(async () => {
                const r = await api('/master-data/codes', { body });
                form.reset();
                codes.reload();
                return r;
              }, `Code ${body.code} added`);
            }}
          >
            <div className="row">
              <Field label="Code (1–4 capital letters or digits)">
                <input name="code" required pattern="[A-Za-z0-9]{1,4}" maxLength={4} className="mono" placeholder="e.g. 96" style={{ textTransform: 'uppercase' }} />
              </Field>
              <Field label="Description">
                <input name="description" required minLength={3} placeholder="What the code restricts or permits" />
              </Field>
              <div className="field" style={{ flex: 0, minWidth: 140 }}>
                <label>Medical</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  <input type="checkbox" name="medical" style={{ width: 'auto' }} /> Medical restriction
                </label>
              </div>
              <div className="field" style={{ flex: 0 }}>
                <label>&nbsp;</label>
                <button disabled={codeAct.busy}>{codeAct.busy ? 'Saving…' : 'Add code'}</button>
              </div>
            </div>
          </form>
        )}

        {codes.loading && !codes.data && <div className="empty">Loading…</div>}
        {codes.data && codes.data.length === 0 && <div className="empty">No codes defined.</div>}
        {codes.data && codes.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Code</th><th>Description</th><th>Medical</th><th>Status</th>{canEdit && <th />}</tr>
              </thead>
              <tbody>
                {codes.data.map((c) =>
                  editingCode === c.code ? (
                    <tr key={c.code}>
                      <td className="mono"><strong>{c.code}</strong></td>
                      <td colSpan={canEdit ? 4 : 3}>
                        <form
                          className="row"
                          style={{ alignItems: 'flex-end' }}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            const body = { description: String(fd.get('description') ?? '').trim(), medical: fd.get('medical') === 'on' };
                            void codeAct.run(async () => {
                              const r = await api(`/master-data/codes/${encodeURIComponent(c.code)}`, { method: 'PATCH', body });
                              setEditingCode(null);
                              codes.reload();
                              return r;
                            }, `Code ${c.code} updated`);
                          }}
                        >
                          <Field label="Description">
                            <input name="description" required minLength={3} defaultValue={c.description} />
                          </Field>
                          <div className="field" style={{ flex: 0, minWidth: 140 }}>
                            <label>Medical</label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                              <input type="checkbox" name="medical" defaultChecked={c.medical} style={{ width: 'auto' }} /> Medical
                            </label>
                          </div>
                          <div className="field" style={{ flex: 0, whiteSpace: 'nowrap' }}>
                            <label>&nbsp;</label>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button disabled={codeAct.busy}>Save</button>
                              <button type="button" className="secondary" onClick={() => setEditingCode(null)}>Cancel</button>
                            </div>
                          </div>
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={c.code} style={c.active ? undefined : { opacity: 0.6 }}>
                      <td className="mono"><strong>{c.code}</strong></td>
                      <td>{c.description}</td>
                      <td>{c.medical ? <span className="badge warn">Medical</span> : <span className="muted">—</span>}</td>
                      <td>{c.active ? <span className="badge ok">Active</span> : <span className="badge bad">Inactive</span>}</td>
                      {canEdit && (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button className="secondary" disabled={codeAct.busy} onClick={() => setEditingCode(c.code)}>Edit</button>{' '}
                          <button
                            className={c.active ? 'danger' : 'secondary'}
                            disabled={codeAct.busy}
                            onClick={() => {
                              if (c.active && !confirm(`Deactivate code ${c.code}? It can no longer be added to new licence cards.`)) return;
                              void codeAct.run(async () => {
                                const r = await api(`/master-data/codes/${encodeURIComponent(c.code)}`, { method: 'PATCH', body: { active: !c.active } });
                                codes.reload();
                                return r;
                              }, c.active ? `Code ${c.code} deactivated` : `Code ${c.code} activated`);
                            }}
                          >
                            {c.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ marginBottom: 0 }}>
          Codes 10–44 cover adapted vehicles; 79(…) carries a restriction kept from a legacy licence and is entered per licence. Medical codes are set from medical fitness results.
        </p>
      </div>
    </>
  );
}

function CategoryEditForm({
  rule,
  levels,
  busy,
  onSubmit,
  onCancel,
}: {
  rule: CategoryRule;
  levels: EducationLevelRow[];
  busy: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const others = LICENCE_CATEGORIES.filter((c) => c !== rule.category);
  return (
    <form onSubmit={onSubmit} style={{ padding: '8px 0' }}>
      <h3 style={{ marginTop: 0 }}>
        Edit category <span className="mono">{rule.category}</span>
      </h3>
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
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
