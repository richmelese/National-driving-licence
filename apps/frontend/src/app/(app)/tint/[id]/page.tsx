'use client';

import { GLASS_POSITIONS } from '@dms/shared';
import { use, useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { Icon } from '@/components/Icons';
import { hasRole, useAuth } from '@/lib/auth';
import { printCertificate, printSticker } from './certificate-print';

/** Tint permit file: shows the workflow and the action available to the signed-in role at the current step. */
export default function TintDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const { data: p, error, reload } = useApi<any>(`/tint/permits/${id}`);
  const act = useAction();
  const [order, setOrder] = useState<any>(null);
  const [cert, setCert] = useState<any>(null);
  const [measure, setMeasure] = useState<any>(null);
  const isMeasurer = hasRole(user, 'TINT_INSTALLER', 'INSPECTION_STATION');
  const { data: meters } = useApi<any[]>(isMeasurer ? '/meters' : null);
  const { rows: measurementRows, pager: measurementPager } = usePagination<any>(p?.measurements, { label: 'measurements' });

  const post = (path: string, body: object, msg: string) =>
    act.run(async () => {
      const r = await api(path, { body });
      reload();
      return r;
    }, msg);

  if (error) return <ErrorBox error={error} />;
  if (!p) return <p className="muted">Loading…</p>;
  const s = p.status as string;

  return (
    <>
      <h1>
        <span className="mono">{p.permitNumber ?? p.applicationNumber}</span> <Badge value={s} />
      </h1>
      <p className="sub">
        {p.type} · plate <strong className="mono">{p.vehicle.plateNumber}</strong> ({p.vehicle.use}) · {p.region}
        {p.dueAt && <> · step due {fmtDate(p.dueAt)}</>}
        {p.migratedFromPaper && <> · migrated from paper {p.paperPermitRef}</>}
      </p>
      <Feedback error={act.error} message={act.message} />

      {s === 'RETURNED_FOR_CORRECTION' && p.correctionNote && (
        <div className="alert bad">
          Returned for correction by the regional screener: {p.correctionNote}
          {p.dueAt && `\nCorrect and resubmit by ${fmtDate(p.dueAt)}, otherwise the application lapses.`}
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <h2>Application</h2>
          <p><strong>Holder:</strong> {p.holder.fullName} · <span className="mono">{p.holder.ndin}</span></p>
          <p><strong>Justification:</strong> {p.justification}</p>
          {p.groundEndsAt && <p><strong>Ground ends:</strong> {fmtDate(p.groundEndsAt)}</p>}
          {p.medicalConfirmation && <p><strong>Medical board:</strong> {p.medicalConfirmation.confirmed ? 'confirmed' : 'not confirmed'}{p.hasMedicalFindings && <span className="muted"> · confidential findings on file</span>}</p>}
          {p.hasSecurityAssessment && <p><strong>Police threat assessment:</strong> <span className="muted">on file (confidential)</span></p>}
          {p.documents?.length > 0 && <p><strong>Documents:</strong> {p.documents.map((d: any) => `${d.kind} (${d.fileName})`).join(', ')}</p>}
          {p.screeningNote && <p><strong>Regional screening:</strong> {p.screeningNote}</p>}
          {p.recommendation && <p><strong>Recommendation:</strong> {p.recommendation}</p>}
          {p.decidedAt && <p><strong>Decision:</strong> {fmtDate(p.decidedAt)} {p.decisionReason} <span className="badge ok">signed</span></p>}
          {p.expiresAt && <p><strong>Valid:</strong> {fmtDate(p.issuedAt)} → {fmtDate(p.expiresAt)}</p>}
          <h2>Authorized drivers</h2>
          <ul>
            {p.drivers.map((d: any) => (
              <li key={d.driver.id}>{d.driver.fullName} — <span className="mono">{d.driver.licence?.licenceNumber}</span> <Badge value={d.driver.licence?.status} /></li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h2>Workflow</h2>
          <ul className="timeline">
            {p.events.map((e: any) => (
              <li key={e.id}><Badge value={e.toStatus} /> {new Date(e.at).toLocaleString()}{e.note && <div className="muted">{e.note}</div>}</li>
            ))}
          </ul>
        </div>
      </div>

      {s === 'AWAITING_MEDICAL_BOARD' && hasRole(user, 'MEDICAL_BOARD') && (
        <div className="card">
          <h2>Medical board confirmation</h2>
          <p className="muted">Findings are encrypted and never shown to traffic police.</p>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/medical-confirmation`, { confirmed: f.confirmed === 'true', findings: f.findings, validUntil: f.validUntil }, 'Submitted'); }}>
            <div className="row">
              <Field label="Board decision"><select name="confirmed"><option value="true">Confirmed</option><option value="false">Not confirmed</option></select></Field>
              <Field label="Medical certificate valid until"><input type="date" name="validUntil" /></Field>
            </div>
            <Field label="Findings (confidential)"><textarea name="findings" /></Field>
            <button disabled={act.busy}>Submit</button>
          </form>
        </div>
      )}

      {s === 'PENDING_SCREENING' && hasRole(user, 'REGIONAL_SCREENER') && (
        <div className="card">
          <h2>Regional screening (3 working days)</h2>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/screening`, { documentsMatchOriginals: f.ok === 'true', note: f.note }, 'Screening recorded'); }}>
            <div className="row">
              <Field label="Documents checked against originals"><select name="ok"><option value="true">Match — forward to Ministry</option><option value="false">Do not match — reject</option></select></Field>
            </div>
            <Field label="Note"><textarea name="note" required /></Field>
            <button disabled={act.busy}>Submit</button>
          </form>
          <h3>Return for correction</h3>
          <p className="muted">Send the application back to the submitter (notified by e-mail and SMS) to correct documents or fields. Screening restarts when it is resubmitted.</p>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/return`, { note: f.note }, 'Returned to the submitter for correction'); }}>
            <Field label="What must be corrected"><textarea name="note" required minLength={5} /></Field>
            <button className="secondary" disabled={act.busy}>Return for correction</button>
          </form>
        </div>
      )}

      {s === 'RETURNED_FOR_CORRECTION' && hasRole(user, 'APPLICANT', 'REGIONAL_SCREENER', 'MOFA_PROTOCOL', 'POLICE_COMMISSION', 'APPOINTING_INSTITUTION') && (
        <div className="card">
          <h2>Correct and resubmit</h2>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              void act.run(async () => {
                if (f.docKind && f.docFile) await api(`/tint/permits/${p.id}/documents`, { body: { kind: f.docKind, fileName: f.docFile, storageRef: f.docRef ?? `uploads/${p.id}/${f.docFile}` } });
                await api(`/tint/permits/${p.id}/resubmit`, {
                  body: {
                    note: f.note,
                    justification: f.justification,
                    institutionRequestRef: f.institutionRequestRef,
                    groundEndsAt: f.groundEndsAt,
                    authorizedLicenceNumbers: f.authorizedLicenceNumbers ? f.authorizedLicenceNumbers.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
                  },
                });
                reload();
              }, 'Resubmitted for regional screening');
            }}
          >
            <div className="row">
              <Field label="Corrected document — kind"><input name="docKind" placeholder="e.g. PROTOCOL_REQUEST" /></Field>
              <Field label="File name"><input name="docFile" /></Field>
              <Field label="Document store reference"><input name="docRef" /></Field>
            </div>
            <Field label="Justification (leave empty to keep)"><textarea name="justification" minLength={10} /></Field>
            <div className="row">
              <Field label="Request / appointment reference"><input name="institutionRequestRef" /></Field>
              <Field label="Ground ends"><input name="groundEndsAt" type="date" /></Field>
              <Field label="Authorized licence numbers (comma separated)"><input name="authorizedLicenceNumbers" /></Field>
            </div>
            <Field label="What was corrected"><textarea name="note" required minLength={5} /></Field>
            <button disabled={act.busy}>Resubmit</button>
          </form>
        </div>
      )}

      {((p.hasMedicalFindings && hasRole(user, 'MEDICAL_BOARD', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER')) ||
        (p.hasSecurityAssessment && hasRole(user, 'POLICE_COMMISSION', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER'))) && <SensitivePanel permit={p} />}

      {s === 'PENDING_REVIEW' && hasRole(user, 'MOL_REVIEWER') && (
        <div className="card">
          <h2>Ministry review and recommendation (2 working days)</h2>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/recommendation`, f, 'Recommendation recorded'); }}>
            <Field label="Recommendation"><select name="recommendation"><option>APPROVE</option><option>REJECT</option></select></Field>
            <Field label="Note"><textarea name="note" required /></Field>
            <button disabled={act.busy}>Submit</button>
          </form>
        </div>
      )}

      {s === 'PENDING_DECISION' && hasRole(user, p.type === 'SPECIAL_CASE' ? 'MINISTER' : 'LEAD_EXECUTIVE') && (
        <div className="card">
          <h2>Decision {p.type === 'SPECIAL_CASE' ? '(Minister or State Minister — 10 working days)' : '(Lead Executive — 3 working days)'}</h2>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/decision`, f, 'Decision signed and recorded'); }}>
            <Field label="Decision"><select name="decision"><option>APPROVE</option><option>REJECT</option></select></Field>
            <Field label={p.type === 'SPECIAL_CASE' ? 'Written reason (required)' : 'Reason'}><textarea name="reason" required={p.type === 'SPECIAL_CASE'} /></Field>
            <button disabled={act.busy}>Sign decision</button>
          </form>
        </div>
      )}

      {s === 'AWAITING_PAYMENT' && hasRole(user, 'APPLICANT', 'REGIONAL_SCREENER') && (
        <div className="card">
          <h2>Payment (7 days)</h2>
          {!order ? (
            <button onClick={() => void act.run(async () => { setOrder(await api(`/tint/permits/${p.id}/payment-order`, { method: 'POST' })); reload(); })}>Create payment order</button>
          ) : (
            <>
              <p>Reference <strong className="mono">{order.reference}</strong> · {order.amount} ETB · {order.channels.join(' / ')}</p>
              <button onClick={() => void post(`/tint/permits/${p.id}/payment-confirmation`, { reference: order.reference }, 'Payment confirmed')}>Confirm payment (test)</button>
            </>
          )}
        </div>
      )}

      {s === 'AWAITING_MEASUREMENT' && hasRole(user, 'TINT_INSTALLER', 'INSPECTION_STATION') && (
        <div className="card">
          <h2>Film installation and VLT measurement (30 days)</h2>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              void act.run(async () => {
                const r = await api('/tint/measurements', {
                  body: {
                    plateNumber: p.vehicle.plateNumber,
                    readings: GLASS_POSITIONS.map((pos) => ({ position: pos, measured: Number(f[pos]) })),
                    meterSerial: f.meterSerial,
                    place: f.place,
                  },
                });
                setMeasure(r);
                reload();
              });
            }}
          >
            <div className="row">
              {GLASS_POSITIONS.map((pos) => <Field key={pos} label={`${pos.replace('_', ' ')} VLT %`}><input name={pos} type="number" step="0.1" min={0} max={100} required /></Field>)}
            </div>
            <div className="row">
              <Field label="Registered VLT meter">
                <select name="meterSerial" required>
                  <option value="">Select…</option>
                  {meters?.map((m) => (
                    <option key={m.serialNumber} value={m.serialNumber} disabled={!m.usable}>
                      {m.serialNumber} · NMI {m.certificateRef} · valid until {fmtDate(m.calibrationValidUntil)}{m.usable ? '' : ' (not usable)'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Place"><input name="place" required /></Field>
            </div>
            <button disabled={act.busy}>Record measurement</button>
          </form>
          {measure && (
            <div className={`alert ${measure.allPass ? 'ok' : 'bad'}`}>
              {measure.results.map((r: any) => `${r.position}: ${r.measured}% (min ${r.required}%) ${r.pass ? 'PASS' : 'FAIL'}`).join('\n')}
              {measure.issuedPermit && `\nCertificate ${measure.issuedPermit.permitNumber} issued.`}
            </div>
          )}
        </div>
      )}

      {s === 'ACTIVE' && (
        <div className="card">
          <h2>Electronic certificate and windscreen sticker</h2>
          {!cert ? (
            <button className="secondary" onClick={() => void act.run(async () => setCert(await api(`/tint/permits/${p.id}/certificate`)))}>Show certificate QR</button>
          ) : (
            <div className="row" style={{ alignItems: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cert.qr} alt="Tint permit QR" width={200} height={200} />
              <div>
                <p><strong className="mono">{cert.permitNumber}</strong> · {cert.typeLabel.label} ({cert.typeLabel.labelAm})</p>
                <p>Holder {cert.holder.fullName} · Fayda ••••{cert.holder.faydaLast4 ?? '—'}</p>
                <p>Valid until {fmtDate(cert.expiresAt)}</p>
                <a href={cert.verificationUrl} target="_blank">Open verification page</a>
                <div className="row" style={{ gap: 8, marginTop: 12 }}>
                  <button type="button" onClick={() => printCertificate(cert)}>
                    <Icon name="card" size={16} /> Print certificate (A5)
                  </button>
                  <button type="button" className="secondary" onClick={() => printSticker(cert)}>
                    <Icon name="qr" size={16} /> Print windscreen sticker
                  </button>
                </div>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Print the sticker on tamper-evident security film (85 × 85 mm, actual size). Both carry the same signed QR, so a scan always shows the live permit status.</p>
              </div>
            </div>
          )}
          {hasRole(user, 'APPLICANT', 'REGIONAL_SCREENER') && (
            <p><button className="secondary" onClick={() => void post(`/tint/permits/${p.id}/renew`, {}, 'Renewal application created')}>Apply for renewal</button></p>
          )}
        </div>
      )}

      {['RETURNED_FOR_CORRECTION', 'PENDING_SCREENING', 'PENDING_REVIEW', 'PENDING_DECISION', 'AWAITING_PAYMENT', 'AWAITING_MEASUREMENT', 'ACTIVE'].includes(s) && hasRole(user, 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER') && (
        <div className="card">
          <h2>End permit</h2>
          <form onSubmit={(e) => { const f = formData(e); void post(`/tint/permits/${p.id}/terminate`, f, 'Permit ended'); }} className="row">
            <Field label="Reason"><input name="reason" required minLength={5} /></Field>
            <div className="field" style={{ flex: 0 }}><button className="danger" disabled={act.busy}>End</button></div>
          </form>
        </div>
      )}

      {p.measurements.length > 0 && (
        <div className="card">
          <h2>VLT measurements</h2>
          <table>
            <thead><tr><th>When</th><th>Glass</th><th>Measured</th><th>Required</th><th>Result</th><th>Meter</th><th>Place</th></tr></thead>
            <tbody>
              {measurementRows.map((m: any) => (
                <tr key={m.id}>
                  <td>{fmtDate(m.measuredAt)}</td><td>{m.position}</td><td>{m.measured}%</td><td>{m.required}%</td>
                  <td>{m.pass ? <span className="badge ok">pass</span> : <span className="badge bad">fail</span>}</td>
                  <td className="mono">{m.meterSerial} (cal. {fmtDate(m.meterCalibratedAt)})</td><td>{m.place}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {measurementPager}
        </div>
      )}
    </>
  );
}

/**
 * Medical findings and threat assessments (§12): revealed only after the viewer states a reason;
 * every view is written to the audit log.
 */
function SensitivePanel({ permit }: { permit: any }) {
  const { user } = useAuth();
  const act = useAction();
  const [shown, setShown] = useState<Record<string, string>>({});
  const fields: { key: 'medicalFindings' | 'securityAssessment'; label: string }[] = [];
  if (permit.hasMedicalFindings && hasRole(user, 'MEDICAL_BOARD', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER')) fields.push({ key: 'medicalFindings', label: 'Medical board findings' });
  if (permit.hasSecurityAssessment && hasRole(user, 'POLICE_COMMISSION', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER')) fields.push({ key: 'securityAssessment', label: 'Police threat assessment' });
  return (
    <div className="card">
      <h2>Confidential information</h2>
      <p className="muted">State why you need to see it. Your name, the reason and the time are recorded in the audit trail.</p>
      <Feedback error={act.error} message={act.message} />
      {fields.map((fl) =>
        shown[fl.key] ? (
          <div key={fl.key} className="alert ok"><strong>{fl.label}:</strong> {shown[fl.key]}</div>
        ) : (
          <form
            key={fl.key}
            className="row"
            onSubmit={(e) => {
              const f = formData(e);
              void act.run(async () => {
                const r = await api<{ value: string }>(`/tint/permits/${permit.id}/sensitive`, { body: { field: fl.key, reason: f.reason } });
                setShown((s) => ({ ...s, [fl.key]: r.value }));
              }, 'View recorded in the audit trail');
            }}
          >
            <Field label={`${fl.label} — reason for viewing`}><input name="reason" required minLength={5} placeholder="e.g. decision on this application" /></Field>
            <div className="field" style={{ flex: 0 }}><button className="secondary" disabled={act.busy}>Reveal</button></div>
          </form>
        ),
      )}
    </div>
  );
}
