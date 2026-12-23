'use client';

import { REGIONS, TINT_PERMIT_TYPE_INFO, TINT_PERMIT_TYPES, TINT_SUBMITTER_ROLES, TintPermitType } from '@dms/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Feedback, Field, formData, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function NewTintApplication() {
  const router = useRouter();
  const { user } = useAuth();
  // Each permit type is submitted by its legal submitter (§5.5.1).
  const allowed = TINT_PERMIT_TYPES.filter((t) => user?.role === 'MOL_ADMIN' || TINT_SUBMITTER_ROLES[t].includes(user?.role ?? ''));
  const [type, setType] = useState<TintPermitType>(allowed[0] ?? 'MEDICAL');
  const act = useAction();
  const info = TINT_PERMIT_TYPE_INFO[type];

  return (
    <>
      <h1>New tint permit application</h1>
      <p className="sub">The holder and every authorized driver must be in the national driver registry with a valid licence.</p>
      <Feedback error={act.error} message={act.message} />
      <div className="card">
        <form
          onSubmit={(e) => {
            const f = formData(e);
            void act.run(async () => {
              const p = await api<any>('/tint/permits', {
                body: {
                  type,
                  plateNumber: f.plateNumber,
                  holder: f.holder,
                  authorizedLicenceNumbers: f.drivers.split(/[\s,]+/).filter(Boolean),
                  justification: f.justification,
                  groundEndsAt: f.groundEndsAt,
                  region: f.region,
                  securityAssessment: f.securityAssessment,
                  institutionRequestRef: f.institutionRequestRef,
                  faydaNumber: f.faydaNumber,
                },
              });
              router.push(`/tint/${p.id}`);
            });
          }}
        >
          <div className="row">
            <Field label="Permit type">
              <select value={type} onChange={(e) => setType(e.target.value as TintPermitType)}>
                {allowed.map((t) => <option key={t} value={t}>{TINT_PERMIT_TYPE_INFO[t].label} — {TINT_PERMIT_TYPE_INFO[t].labelAm}</option>)}
              </select>
            </Field>
            <Field label="Region">
              <select name="region" defaultValue={user?.region ?? 'Addis Ababa'}>
                {REGIONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </Field>
          </div>
          <p className="muted">
            Submitted by: {info.submittedBy}. Decided by: {info.approverRole === 'MINISTER' ? 'Minister or State Minister only' : 'Lead Executive'}.
            {type === 'MEDICAL' && ' A designated hospital medical board must confirm before screening.'}
          </p>
          <div className="row">
            <Field label="Plate number"><input name="plateNumber" placeholder="AA3-A12345" required /></Field>
            <Field label="Holder NDIN"><input name="holder" placeholder="ETH0000000018" required /></Field>
          </div>
          <Field label="Authorized drivers' licence numbers (comma separated)"><input name="drivers" required /></Field>
          <Field label="Justification"><textarea name="justification" minLength={10} required /></Field>
          {(type === 'APPOINTEE' || type === 'SECURITY' || type === 'DIPLOMATIC') && (
            <Field label={type === 'APPOINTEE' ? 'End of appointment' : type === 'SECURITY' ? 'End of security assessment' : 'End of accreditation'}>
              <input name="groundEndsAt" type="date" required={type !== 'DIPLOMATIC'} />
            </Field>
          )}
          {(type === 'APPOINTEE' || type === 'DIPLOMATIC') && (
            <Field label={type === 'APPOINTEE' ? 'Appointment notice reference' : 'MoFA protocol request reference'}>
              <input name="institutionRequestRef" required />
            </Field>
          )}
          {type === 'SECURITY' && (
            <Field label="Signed threat assessment (encrypted; never shown to traffic police)">
              <textarea name="securityAssessment" minLength={20} required />
            </Field>
          )}
          {type === 'SPECIAL_CASE' && (
            <Field label="Holder's Fayda number (re-verification for special cases)">
              <input name="faydaNumber" inputMode="numeric" required />
            </Field>
          )}
          {allowed.length === 0 && <div className="alert bad">Your role cannot submit tint permit applications.</div>}
          <button disabled={act.busy || allowed.length === 0}>Submit application</button>
        </form>
      </div>
    </>
  );
}
