'use client';

import { CATEGORY_DEFINITIONS, EDUCATION_LABELS, EducationLevel, LICENCE_CATEGORIES } from '@dms/shared';
import Link from 'next/link';
import { useState } from 'react';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { usePagination } from '@/components/Pagination';
import { TrainingStatusBar } from '@/components/TrainingStatus';
import { ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

interface CategoryRule {
  category: string;
  vehicles: string;
  minAge: number;
  healthGroup: number;
  minEducation: string;
  minExperienceYears: number;
  requires: string[];
  includes: string[];
  minTheoryHours: number;
  minPracticalHours: number;
  active: boolean;
}

interface TrainingRecord {
  id: string;
  category: string;
  hours: number;
  theoryHours: number;
  practicalHours: number;
  startedAt?: string | null;
  completedAt: string;
  instructorName?: string | null;
  certificateNumber?: string | null;
  driver?: { id: string; ndin: string; fullName: string };
}

const eduLabel = (e?: string | null) => (e ? EDUCATION_LABELS[e as EducationLevel] ?? e : '—');

/** Training institution: trainee training records and learner permits (Driver Licence Directive). */
export default function TrainingPage() {
  const { user } = useAuth();
  const isInstitution = user?.role === 'TRAINING_INSTITUTION';
  const canRecord = hasRole(user, 'TRAINING_INSTITUTION');
  const canPermit = hasRole(user, 'LICENSING_OFFICER', 'TRAINING_INSTITUTION');
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [category, setCategory] = useState<string>('');
  const [refresh, setRefresh] = useState(0);
  const act = useAction();
  const permit = useAction();

  const { data: rules } = useApi<CategoryRule[]>('/master-data/categories');
  // An institution sees its own trainees; other roles must look up one driver.
  const recordsPath = isInstitution ? '/licences/training' : driver ? `/licences/training?driverId=${driver.id}` : null;
  const { data: records, error: recordsError, reload: reloadRecords } = useApi<TrainingRecord[]>(user ? recordsPath : null);
  const { rows: recordRows, pager: recordPager } = usePagination(records, { label: 'records' });
  const bump = () => {
    setRefresh((x) => x + 1);
    reloadRecords();
  };

  const rule = rules?.find((r) => r.category === category);
  const vehicles = (c: string) => rules?.find((r) => r.category === c)?.vehicles ?? CATEGORY_DEFINITIONS[c as keyof typeof CATEGORY_DEFINITIONS]?.vehicles;

  if (user && !hasRole(user, 'TRAINING_INSTITUTION', 'LICENSING_OFFICER')) {
    return <div className="alert bad">This page is for accredited training institutions.</div>;
  }

  return (
    <>
      <h1>Training institution</h1>
      <p className="sub">
        Record theory and practical training hours for trainees and issue learner permits. Trainees must first be registered by the licensing authority on the{' '}
        <Link href="/drivers">Drivers</Link> page.
      </p>

      <div className="card">
        <h2>Trainee and category</h2>
        <div className="row">
          <DriverPicker value={driver} onChange={setDriver} label="Trainee" />
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">— choose —</option>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c} — {vehicles(c)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {rule && (
          <p className="muted">
            Requirements for <strong>{rule.category}</strong>: minimum age {rule.minAge} · minimum education {eduLabel(rule.minEducation)} · health group {rule.healthGroup}
            {rule.requires.length > 0 && <> · requires {rule.requires.join(', ')} held for {rule.minExperienceYears} year(s)</>} · training {rule.minTheoryHours} h theory +{' '}
            {rule.minPracticalHours} h practical
          </p>
        )}
        {driver && category && <TrainingStatusBar driverId={driver.id} category={category} refreshKey={refresh} />}
      </div>

      <div className="grid cols-2">
        {canRecord && (
          <div className="card">
            <h2>Record training</h2>
            <Feedback error={act.error} message={act.message} />
            {!driver || !category ? (
              <p className="muted">Choose a trainee and a category first.</p>
            ) : (
              <form
                onSubmit={(e) => {
                  const f = formData(e);
                  const form = e.currentTarget;
                  void act.run(async () => {
                    const r = await api('/licences/training', {
                      body: {
                        driverId: driver.id,
                        category,
                        theoryHours: Number(f.theoryHours ?? 0),
                        practicalHours: Number(f.practicalHours ?? 0),
                        startedAt: f.startedAt,
                        completedAt: f.completedAt,
                        instructorName: f.instructorName,
                        certificateNumber: f.certificateNumber,
                      },
                    });
                    form.reset();
                    bump();
                    return r;
                  }, 'Training recorded');
                }}
              >
                <div className="row">
                  <Field label={`Theory hours${rule ? ` (min. ${rule.minTheoryHours})` : ''}`}>
                    <input name="theoryHours" type="number" min={0} step={1} required />
                  </Field>
                  <Field label={`Practical hours${rule ? ` (min. ${rule.minPracticalHours})` : ''}`}>
                    <input name="practicalHours" type="number" min={0} step={1} required />
                  </Field>
                </div>
                <div className="row">
                  <Field label="Started on">
                    <input name="startedAt" type="date" />
                  </Field>
                  <Field label="Completed on">
                    <input name="completedAt" type="date" required />
                  </Field>
                </div>
                <div className="row">
                  <Field label="Instructor name">
                    <input name="instructorName" />
                  </Field>
                  <Field label="Certificate number">
                    <input name="certificateNumber" />
                  </Field>
                </div>
                <button disabled={act.busy}>Save training</button>
              </form>
            )}
          </div>
        )}

        {canPermit && (
          <div className="card">
            <h2>Issue learner permit (6 months)</h2>
            <p className="muted">Needs a training record for the category, and the minimum age, education and driving experience for it.</p>
            <Feedback error={permit.error} message={permit.message} />
            {!driver || !category ? (
              <p className="muted">Choose a trainee and a category first.</p>
            ) : (
              <button
                disabled={permit.busy}
                onClick={() =>
                  void permit.run(async () => {
                    const r = await api('/licences/learner-permits', { body: { driverId: driver.id, category } });
                    bump();
                    return r;
                  }, `Learner permit ${category} issued to ${driver.fullName}`)
                }
              >
                Issue learner permit for {category}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2>{isInstitution ? 'Our trainee records' : 'Training records'}</h2>
        <ErrorBox error={recordsError} />
        {!recordsPath ? (
          <p className="muted">Choose a trainee to see their training records.</p>
        ) : records?.length === 0 ? (
          <p className="muted">No training records yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Trainee</th>
                <th>Category</th>
                <th>Theory</th>
                <th>Practical</th>
                <th>Started</th>
                <th>Completed</th>
                <th>Instructor</th>
                <th>Certificate</th>
              </tr>
            </thead>
            <tbody>
              {recordRows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.driver ? (
                      <>
                        <Link href={`/drivers/${r.driver.id}`}>{r.driver.fullName}</Link>
                        <div className="mono muted">{r.driver.ndin}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <strong>{r.category}</strong>
                  </td>
                  {!r.theoryHours && !r.practicalHours && r.hours ? (
                    <td colSpan={2} className="muted">{r.hours} h total — theory/practical split not recorded</td>
                  ) : (
                    <>
                      <td>{r.theoryHours ?? 0} h</td>
                      <td>{r.practicalHours ?? 0} h</td>
                    </>
                  )}
                  <td>{fmtDate(r.startedAt)}</td>
                  <td>{fmtDate(r.completedAt)}</td>
                  <td>{r.instructorName ?? '—'}</td>
                  <td className="mono">{r.certificateNumber ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {recordsPath && recordPager}
      </div>
    </>
  );
}
