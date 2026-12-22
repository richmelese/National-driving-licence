'use client';

import { CATEGORY_DEFINITIONS, EDUCATION_LABELS, EDUCATION_LEVELS, EducationLevel, LICENCE_CATEGORIES, LicenceCategory, REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { CardCapture } from '@/components/CardCapture';
import { usePagination } from '@/components/Pagination';
import { TrainingStatusBar } from '@/components/TrainingStatus';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, ApiError, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { confirmDialog } from '@/components/ConfirmDialog';

function CategorySelect() {
  return (
    <select name="category" required>
      {LICENCE_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {c} — {CATEGORY_DEFINITIONS[c].vehicles}
        </option>
      ))}
    </select>
  );
}

const eduLabel = (e?: string | null) => (e ? EDUCATION_LABELS[e as EducationLevel] ?? e : 'not recorded');

/** Driver record with the licensing lifecycle steps for each authorized role. */
export default function DriverDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const router = useRouter();
  const { data: d, error, reload } = useApi<any>(`/drivers/${id}`);
  const canSeeApps = hasRole(user, 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'LEGACY_OFFICER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER');
  const apps = useApi<any[]>(canSeeApps ? `/applications?driverId=${id}` : null);
  const act = useAction();
  const [dupQuery, setDupQuery] = useState('');
  const { data: dupResults } = useApi<any[]>(dupQuery ? `/drivers?q=${encodeURIComponent(dupQuery)}` : null);

  const [refreshKey, setRefreshKey] = useState(0);
  const appPage = usePagination(apps.data, { label: 'applications' });
  const trainingPage = usePagination<any>(d?.trainings, { label: 'trainings' });
  const penaltyPage = usePagination<any>(d?.penalties, { label: 'offences' });

  const post = (path: string, body: object, msg: string) =>
    act.run(async () => {
      const r = await api(path, { body });
      reload();
      setRefreshKey((k) => k + 1);
      return r;
    }, msg);

  if (error) return <ErrorBox error={error} />;
  if (!d) return <p className="muted">Loading…</p>;
  const trainedCategories: string[] = Array.from(new Set<string>((d.trainings ?? []).map((x: any) => x.category)));

  return (
    <>
      <h1>{d.fullName}</h1>
      <p className="sub">
        NDIN <strong className="mono">{d.ndin}</strong> · {d.fullNameAm} · born {fmtDate(d.dateOfBirth)} · {d.sex} ·{' '}
        {d.faydaLast4 ? `Fayda ••••${d.faydaLast4}` : d.identityVerification}
        {d.faydaKycAt && <span className="badge ok" style={{ marginLeft: 6 }}>Fayda eKYC {fmtDate(d.faydaKycAt)}</span>} · phone {d.phone ?? '—'}
        {d.alternatePhone && <> · alt. {d.alternatePhone}</>}{d.email && <> · {d.email}</>} · education: {eduLabel(d.educationLevel)}
      </p>
      <Feedback error={act.error} message={act.message} />
      {d.mergedIntoId && (
        <div className="alert bad">
          This record was merged into <Link href={`/drivers/${d.mergedIntoId}`}>another record</Link> as a duplicate and is read-only.
        </div>
      )}
      {d.licence?.retestRequired && (
        <div className="alert bad">
          Re-test required: {d.licence.retestReason}. The driver must pass a new written (CBT) and practical test; then clear the flag on the{' '}
          <Link href={`/licences/${d.licence.id}`}>licence page</Link>.
        </div>
      )}

      <div className="card">
        <h2>
          Licence{' '}
          {d.licence && (
            <>
              <Link className="mono" href={`/licences/${d.licence.id}`}>
                {d.licence.licenceNumber}
              </Link>{' '}
              <Badge value={d.licence.status} />
            </>
          )}
        </h2>
        {d.licence ? (
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Codes</th>
                <th>Issued</th>
                <th>Expires</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {d.licence.categories.map((c: any) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.category}</strong>
                    {c.trailerEndorsement && 'E'}
                  </td>
                  <td>{c.codes.join(', ') || '—'}</td>
                  <td>{fmtDate(c.issuedAt)}</td>
                  <td>{fmtDate(c.expiresAt)}</td>
                  <td>
                    <Badge value={c.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No licence issued yet.</p>
        )}
      </div>

      {hasRole(user, 'LICENSING_OFFICER', 'CARD_PRINTER', 'LICENSING_APPROVER', 'LICENSING_SUPERVISOR', 'REGIONAL_SUPERVISOR') && (
        <CardCapture d={d} canEdit={hasRole(user, 'LICENSING_OFFICER') && !d.mergedIntoId} onSaved={reload} />
      )}

      <div className="grid cols-2">
        {hasRole(user, 'TRAINING_INSTITUTION') && (
          <div className="card">
            <h2>Record training</h2>
            <form
              onSubmit={(e) => {
                const f = formData(e);
                const form = e.currentTarget;
                void post(
                  '/licences/training',
                  {
                    driverId: d.id,
                    category: f.category,
                    theoryHours: Number(f.theoryHours ?? 0),
                    practicalHours: Number(f.practicalHours ?? 0),
                    startedAt: f.startedAt,
                    completedAt: f.completedAt,
                    instructorName: f.instructorName,
                    certificateNumber: f.certificateNumber,
                  },
                  'Training recorded',
                ).then((r) => r && form.reset());
              }}
            >
              <Field label="Category"><CategorySelect /></Field>
              <div className="row">
                <Field label="Theory hours"><input name="theoryHours" type="number" min={0} step={1} required /></Field>
                <Field label="Practical hours"><input name="practicalHours" type="number" min={0} step={1} required /></Field>
              </div>
              <div className="row">
                <Field label="Started on"><input name="startedAt" type="date" /></Field>
                <Field label="Completed on"><input name="completedAt" type="date" required /></Field>
              </div>
              <div className="row">
                <Field label="Instructor name"><input name="instructorName" /></Field>
                <Field label="Certificate number"><input name="certificateNumber" /></Field>
              </div>
              <button disabled={act.busy}>Save</button>
            </form>
          </div>
        )}

        {hasRole(user, 'LICENSING_OFFICER', 'TRAINING_INSTITUTION') && (
          <div className="card">
            <h2>Issue learner permit (6 months)</h2>
            <p className="muted">Needs a training record for the category and the minimum age, education and driving experience.</p>
            <form onSubmit={(e) => { const f = formData(e); void post('/licences/learner-permits', { driverId: d.id, ...f }, 'Learner permit issued'); }}>
              <Field label="Category"><CategorySelect /></Field>
              <button disabled={act.busy}>Issue</button>
            </form>
          </div>
        )}

        {hasRole(user, 'EXAMINER') && (
          <div className="card">
            <h2>Record practical test</h2>
            <p className="muted">
              Written tests are computer-based from the national question bank: <Link href="/testing">start a written test</Link>. The practical test needs a passed written test,
              a valid learner permit and camera or GPS evidence.
            </p>
            <PracticalForm driverId={d.id} categorySelect={<CategorySelect />} onDone={() => { reload(); setRefreshKey((k) => k + 1); }} />
          </div>
        )}

        {hasRole(user, 'HEALTH_FACILITY') && (
          <div className="card">
            <h2>Submit medical fitness result</h2>
            <form onSubmit={(e) => { const f = formData(e); void post('/licences/medical', { driverId: d.id, healthGroup: Number(f.healthGroup), fit: f.fit === 'true', validUntil: f.validUntil, codes: f.codes ? f.codes.split(',').map((s) => s.trim()) : [] }, 'Medical result submitted'); }}>
              <div className="row">
                <Field label="Health group"><select name="healthGroup"><option value="1">Group 1</option><option value="2">Group 2</option></select></Field>
                <Field label="Result"><select name="fit"><option value="true">Fit</option><option value="false">Not fit</option></select></Field>
              </div>
              <div className="row">
                <Field label="Medical codes (e.g. 01, 02)"><input name="codes" /></Field>
                <Field label="Valid until"><input name="validUntil" type="date" required /></Field>
              </div>
              <button disabled={act.busy}>Submit</button>
            </form>
          </div>
        )}

        {hasRole(user, 'LICENSING_OFFICER') && !d.mergedIntoId && (
          <div className="card">
            <h2>Apply for a category</h2>
            <p className="muted">
              Opens a licence application. The system checks identity, age, education, prerequisites and experience, training hours, both tests and medical fitness; a licensing approver (L2) then approves it and the card is printed (L3).
            </p>
            <form
              onSubmit={(e) => {
                const f = formData(e);
                void act.run(async () => {
                  const app = await api<any>('/applications', { body: { driverId: d.id, type: 'NEW_CATEGORY', categories: [f.category as LicenceCategory], trailerEndorsement: f.trailer === 'on', codes: f.codes ? f.codes.split(',').map((s) => s.trim()).filter(Boolean) : undefined } });
                  router.push(`/applications/${app.id}`);
                  return app;
                }, 'Application opened');
              }}
            >
              <Field label="Category"><CategorySelect /></Field>
              <div className="row">
                <Field label="Additional codes (e.g. 78, 95, T)"><input name="codes" /></Field>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}><input type="checkbox" name="trailer" style={{ width: 'auto' }} /> Trailer endorsement (E)</label>
              </div>
              <button disabled={act.busy}>Open application</button>
            </form>
          </div>
        )}
      </div>

      {apps.data && apps.data.length > 0 && (
        <div className="card">
          <h2>Licence applications</h2>
          <table>
            <thead><tr><th>Application</th><th>Type</th><th>Categories</th><th>Opened</th><th>Status</th></tr></thead>
            <tbody>
              {appPage.rows.map((a) => (
                <tr key={a.id}>
                  <td className="mono"><Link href={`/applications/${a.id}`}>{a.applicationNumber}</Link></td>
                  <td>{a.type.replaceAll('_', ' ').toLowerCase()}</td>
                  <td>{a.categories.join(', ') || '—'}</td>
                  <td>{fmtDate(a.createdAt)}</td>
                  <td><Badge value={a.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {appPage.pager}
        </div>
      )}
      <div>
      </div>

      {!d.mergedIntoId && hasRole(user, 'LICENSING_OFFICER', 'REGIONAL_SCREENER') && (
        <div className="grid cols-2">
          <div className="card">
            <h2>Update record</h2>
            <p className="muted">Changing the name or date of birth of a Fayda-verified person requires their Fayda number for re-verification.</p>
            <form onSubmit={(e) => { const f = formData(e); void act.run(async () => { await api(`/drivers/${d.id}`, { method: 'PATCH', body: f }); reload(); }, 'Record updated'); }}>
              <div className="row">
                <Field label="Full name"><input name="fullName" defaultValue={d.fullName} /></Field>
                <Field label="ሙሉ ስም (Amharic)"><input name="fullNameAm" defaultValue={d.fullNameAm ?? ''} /></Field>
              </div>
              <div className="row">
                <Field label="Date of birth"><input name="dateOfBirth" type="date" defaultValue={fmtDate(d.dateOfBirth)} /></Field>
                <Field label="Phone"><input name="phone" defaultValue={d.phone ?? ''} /></Field>
                <Field label="Alternative phone"><input name="alternatePhone" type="tel" defaultValue={d.alternatePhone ?? ''} /></Field>
                <Field label="E-mail (for notifications)"><input name="email" type="email" defaultValue={d.email ?? ''} /></Field>
              </div>
              <div className="row">
                <Field label="Region">
                  <select name="region" defaultValue={d.region ?? ''}>
                    <option value="">—</option>
                    {REGIONS.map((r) => <option key={r}>{r}</option>)}
                  </select>
                </Field>
                <Field label="Fayda number (only for identity changes)"><input name="faydaNumber" inputMode="numeric" /></Field>
              </div>
              <div className="row">
                <Field label="Education (Annex 1 minimum applies)">
                  <select name="educationLevel" defaultValue={d.educationLevel ?? ''}>
                    <option value="">— not recorded —</option>
                    {EDUCATION_LEVELS.map((l) => <option key={l} value={l}>{EDUCATION_LABELS[l]}</option>)}
                  </select>
                </Field>
              </div>
              <button disabled={act.busy}>Save changes</button>
            </form>
          </div>
          {hasRole(user, 'LICENSING_OFFICER', 'MOL_REVIEWER') && (
            <div className="card">
              <h2>Merge a duplicate into this record</h2>
              <p className="muted">One person, one NDIN. The duplicate&apos;s history moves here and it becomes read-only. If both records hold a licence, revoke the duplicate card first.</p>
              <div className="field">
                <label>Find the duplicate (NDIN or name)</label>
                <input value={dupQuery} onChange={(e) => setDupQuery(e.target.value)} placeholder="ET…" />
              </div>
              {dupResults?.filter((x) => x.id !== d.id).map((x) => (
                <form
                  key={x.id}
                  className="row"
                  style={{ alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 10 }}
                  onSubmit={async (e) => {
                    const f = formData(e);
                    if (!(await confirmDialog(`Merge ${x.ndin} (${x.fullName}) into ${d.ndin}? This cannot be undone.`))) return;
                    void post('/drivers/merge', { primaryId: d.id, duplicateId: x.id, reason: f.reason }, `Merged ${x.ndin} into ${d.ndin}`);
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <strong className="mono">{x.ndin}</strong> {x.fullName} · {fmtDate(x.dateOfBirth)} {x.licence && <Badge value={x.licence.status} />}
                  </div>
                  <input name="reason" placeholder="Reason (min. 10 characters)" minLength={10} required style={{ flex: 1 }} />
                  <button className="danger" disabled={act.busy}>Merge</button>
                </form>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <h2>Training & learner permits</h2>
          {d.trainings.length > 0 ? (
            <table>
              <thead><tr><th>Category</th><th>Theory</th><th>Practical</th><th>Period</th><th>Instructor / certificate</th></tr></thead>
              <tbody>
                {trainingPage.rows.map((x: any) => (
                  <tr key={x.id}>
                    <td><strong>{x.category}</strong></td>
                    {!x.theoryHours && !x.practicalHours && x.hours ? (
                      <td colSpan={2} className="muted">{x.hours} h total — theory/practical split not recorded</td>
                    ) : (
                      <>
                        <td>{x.theoryHours ?? 0} h</td>
                        <td>{x.practicalHours ?? 0} h</td>
                      </>
                    )}
                    <td>{x.startedAt ? `${fmtDate(x.startedAt)} → ` : ''}{fmtDate(x.completedAt)}</td>
                    <td>{x.instructorName ?? '—'}{x.certificateNumber && <div className="mono muted">{x.certificateNumber}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No training recorded.</p>
          )}
          {trainingPage.pager}
          {trainedCategories.length > 0 && hasRole(user, 'TRAINING_INSTITUTION', 'LICENSING_OFFICER', 'EXAMINER', 'MOL_REVIEWER') && (
            <>
              <h3 style={{ marginTop: 12 }}>Hours vs. minimum (Annex 1)</h3>
              {trainedCategories.map((c) => <TrainingStatusBar key={c} driverId={d.id} category={c} refreshKey={refreshKey} />)}
            </>
          )}
          <ul>
            {d.learnerPermits.map((x: any) => <li key={x.id}>Learner permit {x.category}, until {fmtDate(x.expiresAt)}</li>)}
          </ul>
        </div>
        <div className="card">
          <h2>Tests & medical</h2>
          <ul>
            {d.tests.map((x: any) => <li key={x.id}>{x.category} {x.type.toLowerCase()}: {x.score}% {x.passed ? <span className="badge ok">passed</span> : <span className="badge bad">failed</span>} {fmtDate(x.takenAt)}</li>)}
            {d.medicals.map((x: any) => <li key={x.id}>Health Group {x.healthGroup}: {x.fit ? 'fit' : 'not fit'}{x.codes.length ? ` (codes ${x.codes.join(', ')})` : ''}, valid until {fmtDate(x.validUntil)}</li>)}
          </ul>
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h2>Penalty record</h2>
          {d.penalties?.length ? (
            <table>
              <thead><tr><th>Date</th><th>Offence</th><th>Points</th><th>Source</th></tr></thead>
              <tbody>
                {penaltyPage.rows.map((p: any) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.at)}</td>
                    <td>{p.description} {p.serious && <span className="badge bad">serious</span>}</td>
                    <td><strong>{p.points}</strong></td>
                    <td className="muted">{p.source.toLowerCase().replace('_', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No offences recorded.</p>
          )}
          {penaltyPage.pager}
        </div>
        <div className="card">
          <h2>Foreign licences & international permits</h2>
          <ul>
            {d.foreignLicences?.map((x: any) => <li key={x.id}>{x.country} {x.licenceNumber} ({x.kind.toLowerCase()}) → {x.mappedCategories.join(', ')} <Badge value={x.status} /></li>)}
            {d.idps?.map((x: any) => <li key={x.id}>IDP <span className="mono">{x.permitNumber}</span>: {x.categories.join(', ')}, until {fmtDate(x.expiresAt)}</li>)}
          </ul>
          {!d.foreignLicences?.length && !d.idps?.length && <p className="muted">None.</p>}
          <Link href="/foreign">Foreign licences & IDP →</Link>
        </div>
      </div>

      {d.heldPermits?.length > 0 && (
        <div className="card">
          <h2>Tint permits held</h2>
          <ul>
            {d.heldPermits.map((p: any) => <li key={p.id}><Link href={`/tint/${p.id}`}>{p.permitNumber ?? p.applicationNumber}</Link> — {p.type} <Badge value={p.status} /></li>)}
          </ul>
        </div>
      )}
    </>
  );
}

const PRACTICAL_ERROR_HINT: Record<string, string> = {
  EXAM_PASS_BELOW_MINIMUM: 'The score is below the pass mark — record a fail or correct the score.',
  EXAM_NOTES_REQUIRED: 'Remarks are required when recording a fail or an incomplete test.',
  EXAM_PASS_ALREADY_LOCKED: 'This candidate already has a locked pass for this category.',
  EXAM_SEPARATION_OF_DUTIES: 'Separation of duties: you cannot grade this candidate.',
  EXAM_CANDIDATE_INELIGIBLE: 'The candidate is not eligible for the practical test yet.',
};

/** Manual practical result (examiner): validation errors are shown next to the form. */
function PracticalForm({ driverId, categorySelect, onDone }: { driverId: string; categorySelect: React.ReactNode; onDone: () => void }) {
  const act = useAction();
  const [decision, setDecision] = useState<'PASS' | 'FAIL' | 'INCOMPLETE'>('PASS');
  const code = act.error instanceof ApiError ? act.error.code : undefined;
  return (
    <form
      onSubmit={(e) => {
        const f = formData(e);
        const form = e.currentTarget;
        void act
          .run(
            () =>
              api('/licences/tests', {
                body: {
                  driverId,
                  category: f.category,
                  type: 'PRACTICAL',
                  ...(decision === 'INCOMPLETE' ? { outcome: 'INCOMPLETE', ...(f.score ? { score: Number(f.score) } : {}) } : { score: Number(f.score), passed: decision === 'PASS' }),
                  evidenceRef: f.evidenceRef,
                  testCentre: f.testCentre,
                  remarks: f.remarks,
                },
              }),
            'Practical test recorded',
          )
          .then((r) => {
            if (r) {
              form.reset();
              setDecision('PASS');
              onDone();
            }
          });
      }}
    >
      <div className="row">
        <Field label="Category">{categorySelect}</Field>
        <Field label={decision === 'INCOMPLETE' ? 'Score (%) — optional' : 'Score (%)'}>
          <input name="score" type="number" min={0} max={100} required={decision !== 'INCOMPLETE'} />
        </Field>
        <Field label="Decision">
          <select value={decision} onChange={(e) => setDecision(e.target.value as 'PASS' | 'FAIL' | 'INCOMPLETE')}>
            <option value="PASS">Passed</option>
            <option value="FAIL">Failed</option>
            <option value="INCOMPLETE">Incomplete (test could not be completed)</option>
          </select>
        </Field>
      </div>
      <div className="row">
        <Field label="Camera / GPS evidence reference"><input name="evidenceRef" required={decision !== 'INCOMPLETE'} placeholder="GPS:9.03,38.74;CAM:clip-001" /></Field>
        <Field label="Test centre"><input name="testCentre" /></Field>
      </div>
      <Field label={decision === 'PASS' ? 'Remarks (optional)' : 'Remarks — required (the candidate receives the reasons)'}>
        <textarea name="remarks" rows={2} maxLength={1000} required={decision !== 'PASS'} />
      </Field>
      {act.error ? (
        <div className="alert bad" role="alert">
          {code && PRACTICAL_ERROR_HINT[code] && <strong style={{ display: 'block' }}>{PRACTICAL_ERROR_HINT[code]}</strong>}
          {act.error instanceof ApiError ? (
            act.error.details.length > 1 ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{act.error.details.map((m, i) => <li key={i}>{m}</li>)}</ul> : act.error.details[0]
          ) : (
            String(act.error)
          )}
        </div>
      ) : null}
      {act.message && <div className="alert ok">{act.message}</div>}
      <button disabled={act.busy}>{act.busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
