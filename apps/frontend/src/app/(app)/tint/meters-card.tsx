'use client';

import { usePagination } from '@/components/Pagination';
import { Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

/**
 * VLT meter register (W10.2): installers, inspection stations and the police supervisor register their
 * meters with the National Metrology Institute calibration certificate; the Ministry reviewer sees all
 * and may register for an organization. Measurements are refused with unregistered or expired meters.
 */
export function MetersCard({ ministry = false, title = 'VLT meter register' }: { ministry?: boolean; title?: string }) {
  const { data: meters, error, reload } = useApi<any[]>('/meters');
  const { data: orgs } = useApi<any[]>(ministry ? '/meters/organizations' : null);
  const act = useAction();
  const measuringOrgs = orgs ?? [];
  const { rows, pager } = usePagination(meters, { label: 'meters' });

  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="muted">Calibration by the National Metrology Institute is valid for at most 12 months</span>
      </div>
      <Feedback error={act.error ?? error} message={act.message} />
      <table>
        <thead>
          <tr><th>Serial</th>{ministry && <th>Organization</th>}<th>Model</th><th>Calibrated</th><th>Valid until</th><th>NMI certificate</th><th>Status</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td className="mono">{m.serialNumber}</td>
              {ministry && <td>{m.organizationName}</td>}
              <td>{m.model ?? '—'}</td>
              <td>{fmtDate(m.calibratedAt)}</td>
              <td style={{ color: m.calibrationValid ? undefined : 'var(--bad)' }}>{fmtDate(m.calibrationValidUntil)}</td>
              <td className="mono">{m.certificateRef}</td>
              <td>{!m.active ? <span className="badge">withdrawn</span> : m.calibrationValid ? <span className="badge ok">usable</span> : <span className="badge bad">calibration expired</span>}</td>
              <td>
                <button className="secondary" disabled={act.busy} onClick={() => void act.run(async () => { await api(`/meters/${encodeURIComponent(m.serialNumber)}/status`, { body: { active: !m.active } }); reload(); }, m.active ? 'Meter withdrawn' : 'Meter back in use')}>
                  {m.active ? 'Withdraw' : 'Reinstate'}
                </button>
              </td>
            </tr>
          ))}
          {meters?.length === 0 && <tr><td colSpan={8} className="muted">No meters registered yet.</td></tr>}
        </tbody>
      </table>
      {pager}
      <h3>Register a meter or record its recalibration</h3>
      <form
        onSubmit={(e) => {
          const f = formData(e);
          const form = e.currentTarget;
          void act.run(async () => {
            await api('/meters', { body: f });
            form.reset();
            reload();
          }, 'Meter registered');
        }}
      >
        <div className="row">
          {ministry && (
            <Field label="Organization">
              <select name="organizationId" required>
                <option value="">Select…</option>
                {measuringOrgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.type.replaceAll('_', ' ').toLowerCase()})</option>)}
              </select>
            </Field>
          )}
          <Field label="Serial number"><input name="serialNumber" required minLength={3} className="mono" /></Field>
          <Field label="Model"><input name="model" /></Field>
          <Field label="Calibrated on"><input name="calibratedAt" type="date" required /></Field>
          <Field label="Valid until (default +12 months)"><input name="calibrationValidUntil" type="date" /></Field>
          <Field label="NMI certificate no."><input name="certificateRef" required minLength={3} /></Field>
        </div>
        <button disabled={act.busy}>Save</button>
      </form>
    </div>
  );
}
