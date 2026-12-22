'use client';

import { PRACTICAL_CRITERIA, PRACTICAL_CRITICAL_FAULTS, PRACTICAL_PASS_MARK, scorePracticalSheet } from '@dms/shared';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/Icons';
import { ErrorBox, Field, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDateTime } from './parts';

export interface GradingSheet {
  criteria: { code: string; label: string; maxPoints: number; points: number; note?: string }[];
  criticalFaults: { code: string; label: string }[];
  remarks: string | null;
  durationMinutes: number | null;
  vehiclePlate: string | null;
  passMark: number;
  score: number;
  passed: boolean;
  criticalFault: boolean;
  gradedAt?: string;
}

export interface SheetResult {
  id: string;
  score: number;
  passed: boolean;
  evidenceRef?: string | null;
  takenAt?: string;
  gradingSheet?: GradingSheet | null;
}

interface Candidate {
  id: string;
  category: string;
  driver: { fullName: string; ndin: string } | null;
  session?: { startsAt: string; room: string | null };
}

const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  .print-sheet, .print-sheet * { visibility: visible !important; }
  .print-sheet { position: absolute; left: 0; top: 0; width: 100%; border: none !important; box-shadow: none !important; }
  .no-print { display: none !important; }
}`;

function Verdict({ score, passed, criticalFault }: { score: number; passed: boolean; criticalFault: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        padding: '14px 18px',
        borderRadius: 12,
        background: passed ? 'var(--ok-bg)' : 'var(--bad-bg)',
        color: passed ? 'var(--ok)' : 'var(--bad)',
        border: `2px solid ${passed ? 'var(--ok)' : 'var(--bad)'}`,
      }}
    >
      <div style={{ fontSize: 34, fontWeight: 800, minWidth: 90, textAlign: 'center' }}>{score}%</div>
      <div>
        <div style={{ fontSize: 22, fontWeight: 800 }}>{passed ? 'PASS' : 'FAIL'}</div>
        <div style={{ fontSize: 13 }}>
          {criticalFault ? 'Critical fault recorded — automatic fail regardless of the score.' : `Pass mark ${PRACTICAL_PASS_MARK}% of the sheet points, no critical fault.`}
        </div>
      </div>
    </div>
  );
}

/** Examiner grading sheet for a practical test: criteria, critical faults (automatic fail), evidence. */
export function GradingSheetForm({ booking, onClose, onDone }: { booking: Candidate; onClose: () => void; onDone: (r: SheetResult) => void }) {
  const [points, setPoints] = useState<Record<string, number>>(() => Object.fromEntries(PRACTICAL_CRITERIA.map((c) => [c.code, c.maxPoints])));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [faults, setFaults] = useState<string[]>([]);
  const [remarks, setRemarks] = useState('');
  const [plate, setPlate] = useState('');
  const [duration, setDuration] = useState('');
  const [cameraRef, setCameraRef] = useState('');
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const save = useAction();

  const live = useMemo(() => scorePracticalSheet(PRACTICAL_CRITERIA.map((c) => ({ points: points[c.code] ?? 0, maxPoints: c.maxPoints })), faults), [points, faults]);
  const maxTotal = PRACTICAL_CRITERIA.reduce((a, c) => a + c.maxPoints, 0);
  const gotTotal = PRACTICAL_CRITERIA.reduce((a, c) => a + (points[c.code] ?? 0), 0);
  const hasEvidence = !!cameraRef.trim() || !!gps;
  const needsRemarks = !live.passed && !remarks.trim();

  const locate = () => {
    setGpsErr(null);
    if (!navigator.geolocation) return setGpsErr('This device has no GPS');
    navigator.geolocation.getCurrentPosition(
      (p) => setGps({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => setGpsErr(e.message),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.confirm(`Record ${live.passed ? 'PASS' : 'FAIL'} (${live.score}%) for ${booking.driver?.fullName}? The result and the grading sheet go to the national database and cannot be changed.`)) return;
    void save.run(async () => {
      const r = await api<SheetResult>(`/test-bookings/${booking.id}/practical-result`, {
        body: {
          gradingSheet: {
            criteria: PRACTICAL_CRITERIA.map((c) => ({ code: c.code, points: points[c.code] ?? 0, ...(notes[c.code]?.trim() ? { note: notes[c.code].trim() } : {}) })),
            criticalFaults: faults,
            remarks: remarks.trim() || undefined,
            durationMinutes: duration ? Number(duration) : undefined,
            vehiclePlate: plate.trim() || undefined,
          },
          cameraRef: cameraRef.trim() || undefined,
          gpsLat: gps?.lat,
          gpsLng: gps?.lng,
        },
      });
      onDone(r);
      return r;
    });
  };

  return (
    <div className="card" style={{ borderColor: 'var(--brand)', borderWidth: 2 }}>
      <div className="card-head">
        <h2>
          Practical grading sheet — {booking.driver?.fullName} ({booking.category})
        </h2>
        <button type="button" className="secondary" onClick={onClose} aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="muted" style={{ marginTop: -6, marginBottom: 12 }}>
        <span className="mono">{booking.driver?.ndin}</span>
        {booking.session && <> · {fmtDateTime(booking.session.startsAt)}{booking.session.room && <> · {booking.session.room}</>}</>}
      </div>
      <ErrorBox error={save.error} />
      <form onSubmit={submit}>
        <div style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--panel)', paddingBottom: 10 }}>
          <Verdict score={live.score} passed={live.passed} criticalFault={live.criticalFault} />
        </div>

        <h3 style={{ margin: '14px 0 6px' }}>Assessment criteria</h3>
        <table>
          <thead>
            <tr>
              <th>Criterion</th>
              <th style={{ width: 260 }}>Points</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {PRACTICAL_CRITERIA.map((c) => {
              const v = points[c.code] ?? 0;
              return (
                <tr key={c.code}>
                  <td>{c.label}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="range"
                        min={0}
                        max={c.maxPoints}
                        value={v}
                        onChange={(e) => setPoints((p) => ({ ...p, [c.code]: Number(e.target.value) }))}
                        style={{ flex: 1, padding: 0 }}
                        aria-label={`${c.label} points`}
                      />
                      <input
                        type="number"
                        min={0}
                        max={c.maxPoints}
                        value={v}
                        onChange={(e) => setPoints((p) => ({ ...p, [c.code]: Math.min(c.maxPoints, Math.max(0, Number(e.target.value) || 0)) }))}
                        style={{ width: 64 }}
                      />
                      <span className="muted" style={{ whiteSpace: 'nowrap' }}>/ {c.maxPoints}</span>
                    </div>
                  </td>
                  <td>
                    <input value={notes[c.code] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [c.code]: e.target.value }))} placeholder="optional" maxLength={300} />
                  </td>
                </tr>
              );
            })}
            <tr>
              <td>
                <strong>Total</strong>
              </td>
              <td>
                <strong>
                  {gotTotal} / {maxTotal}
                </strong>{' '}
                <span className="muted">({live.score}%)</span>
              </td>
              <td />
            </tr>
          </tbody>
        </table>

        <h3 style={{ margin: '18px 0 6px', color: 'var(--bad)' }}>Critical faults (any one fails the test)</h3>
        <div className="grid cols-2" style={{ gap: 6 }}>
          {PRACTICAL_CRITICAL_FAULTS.map((f) => {
            const on = faults.includes(f.code);
            return (
              <label
                key={f.code}
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'center',
                  fontWeight: 400,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: `1px solid ${on ? 'var(--bad)' : 'var(--line)'}`,
                  background: on ? 'var(--bad-bg)' : undefined,
                  cursor: 'pointer',
                }}
              >
                <input type="checkbox" style={{ width: 'auto' }} checked={on} onChange={(e) => setFaults((x) => (e.target.checked ? [...x, f.code] : x.filter((c) => c !== f.code)))} />
                {f.label}
              </label>
            );
          })}
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <Field label="Vehicle plate">
            <input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="e.g. AA 3-12345" maxLength={80} />
          </Field>
          <Field label="Test duration (minutes)">
            <input type="number" min={0} max={600} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </Field>
        </div>
        <Field label={`Remarks${!live.passed ? ' — required: the reasons for the failure are sent to the candidate' : ' (optional)'}`}>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} maxLength={1000} style={needsRemarks ? { borderColor: 'var(--bad)' } : undefined} />
        </Field>

        <h3 style={{ margin: '14px 0 6px' }}>Evidence</h3>
        <div className="row">
          <Field label="Camera recording reference">
            <input value={cameraRef} onChange={(e) => setCameraRef(e.target.value)} placeholder="in-car camera clip ID" />
          </Field>
          <Field label="GPS position">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input readOnly value={gps ? `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}` : ''} placeholder="not captured" />
              <button type="button" className="secondary" onClick={locate}>
                Capture
              </button>
            </div>
          </Field>
        </div>
        {gpsErr && <div className="alert bad">{gpsErr}</div>}
        <p className="muted" style={{ fontSize: 12 }}>Camera or GPS evidence is mandatory. The score and the decision are computed from the sheet by the server.</p>
        <button disabled={save.busy || !hasEvidence || needsRemarks}>{save.busy ? 'Saving…' : `Record ${live.passed ? 'PASS' : 'FAIL'} — ${live.score}%`}</button>
        {!hasEvidence && <span className="muted" style={{ marginLeft: 10 }}>Add camera or GPS evidence first.</span>}
      </form>
    </div>
  );
}

/** Read-only, printable grading sheet of a recorded practical result. */
export function GradingSheetCard({ result, candidate, onClose }: { result: SheetResult; candidate: Candidate; onClose: () => void }) {
  const g = result.gradingSheet;
  return (
    <div className="card print-sheet" style={{ borderColor: result.passed ? 'var(--ok)' : 'var(--bad)', borderWidth: 2 }}>
      <style>{PRINT_CSS}</style>
      <div className="card-head">
        <h2>
          Practical test result — {candidate.driver?.fullName} ({candidate.category})
        </h2>
        <div className="no-print" style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="secondary" onClick={() => window.print()}>
            Print
          </button>
          <button type="button" className="secondary" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <div className="muted" style={{ marginTop: -6, marginBottom: 12 }}>
        NDIN <span className="mono">{candidate.driver?.ndin}</span>
        {(g?.gradedAt || result.takenAt) && <> · graded {fmtDateTime(g?.gradedAt ?? result.takenAt)}</>}
        {g?.vehiclePlate && <> · vehicle {g.vehiclePlate}</>}
        {g?.durationMinutes ? <> · {g.durationMinutes} min</> : null}
      </div>
      <Verdict score={result.score} passed={result.passed} criticalFault={!!g?.criticalFault} />
      {g ? (
        <>
          <table style={{ marginTop: 14 }}>
            <thead>
              <tr>
                <th>Criterion</th>
                <th>Points</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {g.criteria.map((c) => (
                <tr key={c.code}>
                  <td>{c.label}</td>
                  <td>
                    <strong>{c.points}</strong> / {c.maxPoints}
                  </td>
                  <td className="muted">{c.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 12 }}>
            <strong>Critical faults:</strong>{' '}
            {g.criticalFaults.length ? (
              <span style={{ color: 'var(--bad)' }}>{g.criticalFaults.map((f) => f.label).join('; ')}</span>
            ) : (
              <span className="muted">none</span>
            )}
          </div>
          {g.remarks && (
            <div style={{ marginTop: 8 }}>
              <strong>Remarks:</strong> {g.remarks}
            </div>
          )}
        </>
      ) : (
        <div className="muted" style={{ marginTop: 12 }}>Recorded without a grading sheet.</div>
      )}
      {result.evidenceRef && (
        <div className="muted mono" style={{ fontSize: 12, marginTop: 10 }}>
          Evidence: {result.evidenceRef}
        </div>
      )}
      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Recorded in the national driver database; results cannot be changed.</div>
    </div>
  );
}
