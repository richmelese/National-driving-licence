'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { confirmDialog, promptDialog } from '@/components/ConfirmDialog';

const BASES = [
  { v: 'REG_362_1961', l: 'Regulation 362/1961 (Table ሀ)' },
  { v: 'PROC_600_2000', l: 'Proclamation 600/2000 (Table ለ)' },
  { v: 'PROC_1074_2010', l: 'Proclamation 1074/2010 (Table ሐ)' },
];

/**
 * Legacy licence conversion (W7): the legacy officer (L4) enters and verifies records and flags
 * suspicious ones; the licensing approver (L2) closes investigations and grants grace; conversion
 * is a LEGACY_CONVERSION application opened by L1, approved by L2 and printed by L3.
 */
export default function LegacyPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const router = useRouter();
  const [status, setStatus] = useState('');
  const list = useApi<any[]>(`/legacy-licences${status ? `?status=${status}` : ''}`);
  const rules = useApi<any[]>('/legacy-licences/conversion-rules');
  const act = useAction();
  const [proposal, setProposal] = useState<{ rec: any; data: any } | null>(null);
  const [convDriver, setConvDriver] = useState<PickedDriver | null>(null);
  const [booking, setBooking] = useState<any | null>(null);
  const l1 = hasRole(user, 'LICENSING_OFFICER');
  const entry = hasRole(user, 'LEGACY_OFFICER', 'LICENSING_OFFICER');
  const approver = hasRole(user, 'LICENSING_APPROVER');
  const scheduler = hasRole(user, 'MOL_REVIEWER', 'LICENSING_SUPERVISOR');
  const slotAdmin = hasRole(user, 'LEGACY_OFFICER', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER');
  const canBook = hasRole(user, 'LEGACY_OFFICER', 'LICENSING_OFFICER');
  const progress = useApi<any>('/legacy-licences/progress');
  const slots = useApi<any[]>(canBook || slotAdmin ? `/legacy-licences/slots${booking ? `?legacyId=${booking.id}` : ''}` : null);
  const { data: me } = useApi<any>(slotAdmin ? '/auth/me' : null);
  const { rows: slotRows, pager: slotPager } = usePagination(slots.data, { label: 'slots' });
  const { rows: listRows, pager: listPager } = usePagination(list.data, { label: 'legacy licences' });
  const { rows: ruleRows, pager: rulePager } = usePagination(rules.data, { label: 'rules' });

  const post = (path: string, body: object, msg: string, after?: () => void) =>
    act.run(async () => {
      const r = await api(path, { body });
      list.reload();
      progress.reload();
      slots.reload();
      after?.();
      return r;
    }, msg);

  return (
    <>
      <h1>{t('legacy')}</h1>
      <p className="sub">Verify legacy licences against registers, then convert them using the Annex 3 tables: no loss of rights and no unearned rights.</p>
      <Feedback error={act.error} message={act.message} />

      {progress.data && (
        <div className="card">
          <div className="card-head">
            <h2>Three-year conversion schedule</h2>
            <span className="total">{progress.data.total} legacy licences entered</span>
          </div>
          <div className="grid cols-4" style={{ gap: 14 }}>
            <div>
              <div className="muted" style={{ fontSize: 12 }}>Entry deadline (3 months)</div>
              <strong style={{ color: new Date(progress.data.deadlines.entryDeadline) < new Date() ? 'var(--bad)' : undefined }}>{fmtDate(progress.data.deadlines.entryDeadline)}</strong>
              {progress.data.enteredAfterEntryDeadline > 0 && <div className="badge warn">{progress.data.enteredAfterEntryDeadline} entered late</div>}
            </div>
            {progress.data.years.map((y: any) => (
              <div key={y.year}>
                <div className="muted" style={{ fontSize: 12 }}>Year {y.year} — ends {fmtDate(y.endsAt)}</div>
                <div className="bar-track" style={{ margin: '6px 0' }}>
                  <div className={`bar-fill ${y.behindSchedule ? 'red' : ''}`} style={{ width: `${y.percentConverted}%` }} />
                </div>
                <span style={{ fontSize: 13 }}>{y.converted}/{y.total} converted ({y.percentConverted}%)</span> {y.behindSchedule && <span className="badge bad">behind</span>}
              </div>
            ))}
          </div>
          <p className="muted" style={{ margin: '14px 0 0', fontSize: 13 }}>
            Overdue investigations: <strong>{progress.data.overdueInvestigations}</strong> · In one-year grace period: <strong>{progress.data.inGrace}</strong> (until {fmtDate(progress.data.deadlines.graceEnds)}) · Professional and expired licences convert in year one.
          </p>
        </div>
      )}

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        {entry && (
          <div className="card">
            <h2>Enter a legacy licence</h2>
            <form onSubmit={(e) => { const f = formData(e); const form = e.currentTarget; void post('/legacy-licences', { ...f, isProfessional: f.isProfessional === 'on', isTanker: f.isTanker === 'on' }, 'Legacy licence entered', () => form.reset()); }}>
              <div className="row">
                <Field label="Legacy licence number"><input name="legacyNumber" required /></Field>
                <Field label="Legal basis"><select name="legalBasis">{BASES.map((b) => <option key={b.v} value={b.v}>{b.l}</option>)}</select></Field>
              </div>
              <div className="row">
                <Field label="Legacy category / grade"><input name="legacyCategory" required /></Field>
                <Field label="Holder name"><input name="holderName" required /></Field>
              </div>
              <div className="row">
                <Field label="Issued"><input name="issuedAt" type="date" /></Field>
                <Field label="Expires"><input name="expiresAt" type="date" /></Field>
                <Field label="Restrictions"><input name="restrictions" /></Field>
              </div>
              <div className="row" style={{ marginBottom: 12 }}>
                <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="isProfessional" style={{ width: 'auto' }} /> Professional licence (→ code 95)</label>
                <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="isTanker" style={{ width: 'auto' }} /> Tanker (→ code T)</label>
              </div>
              <button disabled={act.busy}>{t('save')}</button>
            </form>
          </div>
        )}

        {(slotAdmin || canBook) && (
          <div className="card">
            <h2>Conversion appointments</h2>
            {slotAdmin && (
              <form onSubmit={(e) => { const f = formData(e); const form = e.currentTarget; void post('/legacy-licences/slots', { organizationId: f.organizationId, startsAt: new Date(f.startsAt).toISOString(), capacity: Number(f.capacity), scheduleYear: f.scheduleYear ? Number(f.scheduleYear) : undefined }, 'Slot opened', () => form.reset()); }}>
                <div className="row">
                  <Field label="Starts"><input type="datetime-local" name="startsAt" required /></Field>
                  <Field label="Places"><input type="number" name="capacity" min={1} max={500} defaultValue={10} required /></Field>
                  <Field label="Schedule year"><select name="scheduleYear"><option value="">Any</option>{[1, 2, 3].map((y) => <option key={y} value={y}>{y}</option>)}</select></Field>
                </div>
                <Field label="Licensing office (organization id)"><input name="organizationId" defaultValue={me?.organization?.id ?? ''} key={me?.organization?.id ?? 'none'} required /></Field>
                <button className="secondary" disabled={act.busy}>Open slot</button>
              </form>
            )}
            {booking && (
              <div className="alert ok" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Booking for <strong>{booking.legacyNumber}</strong> ({booking.holderName}, year {booking.scheduleYear}) — pick a slot below.</span>
                <button className="secondary" onClick={() => setBooking(null)}>Done</button>
              </div>
            )}
            <ErrorBox error={slots.error} />
            <table>
              <thead><tr><th>Starts</th><th>Office</th><th>Year</th><th>Free</th><th /></tr></thead>
              <tbody>
                {slots.data?.length === 0 && <tr><td colSpan={5} className="muted">No free slots.</td></tr>}
                {slotRows.map((s) => (
                  <tr key={s.id}>
                    <td>{new Date(s.startsAt).toLocaleString()}</td>
                    <td>{s.organization?.name ?? '—'}</td>
                    <td>{s.scheduleYear ?? 'any'}</td>
                    <td>{s.available}/{s.capacity}</td>
                    <td>{booking && canBook && <button className="secondary" disabled={act.busy} onClick={() => void post(`/legacy-licences/${booking.id}/appointment`, { slotId: s.id }, 'Appointment booked', () => setBooking(null))}>Book</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {slotPager}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row">
          <div className="field" style={{ maxWidth: 220 }}>
            <label>{t('status')}</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {['PENDING', 'VERIFIED', 'SUSPICIOUS', 'FORGED', 'CONVERTED'].map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Number</th><th>Basis</th><th>Category</th><th>Holder</th><th>Year</th><th>{t('status')}</th><th>Actions</th></tr></thead>
          <tbody>
            {listRows.map((r) => (
              <tr key={r.id}>
                <td className="mono">{r.legacyNumber}</td>
                <td>{r.legalBasis}</td>
                <td>{r.legacyCategory}{r.isProfessional && ' · prof.'}{r.isTanker && ' · tanker'}</td>
                <td>{r.driver ? <Link href={`/drivers/${r.driver.id}`}>{r.holderName}</Link> : r.holderName}</td>
                <td>
                  {scheduler ? (
                    <select value={r.scheduleYear} style={{ width: 70 }} onChange={(e) => void post(`/legacy-licences/${r.id}/schedule`, { scheduleYear: Number(e.target.value) }, 'Schedule updated')}>
                      {[1, 2, 3].map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  ) : (
                    r.scheduleYear
                  )}
                </td>
                <td>
                  <Badge value={r.status} />
                  {r.investigationDueAt && r.status === 'SUSPICIOUS' && <div className="muted" style={{ color: new Date(r.investigationDueAt) < new Date() ? 'var(--bad)' : undefined }}>investigate by {fmtDate(r.investigationDueAt)}</div>}
                  {r.appointmentAt && <div className="muted">appointment {new Date(r.appointmentAt).toLocaleString()}</div>}
                  {r.graceUntil && <div className="muted" title={r.graceReason}>grace until {fmtDate(r.graceUntil)}</div>}
                </td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    {canBook && ['PENDING', 'VERIFIED', 'SUSPICIOUS'].includes(r.status) && (
                      <button className="secondary" onClick={() => setBooking(r)}>Appointment</button>
                    )}
                    {approver && ['PENDING', 'VERIFIED', 'SUSPICIOUS'].includes(r.status) && !r.graceUntil && (
                      <button className="secondary" onClick={async () => { const reason = await promptDialog('Grant the one-year grace period?', { detail: 'The holder keeps driving on the legacy licence while it is converted.', label: 'Valid reason', minLength: 3, confirmLabel: 'Grant grace period', tone: 'warn' }); if (reason) void post(`/legacy-licences/${r.id}/grace`, { reason }, 'Grace period granted'); }}>Grace</button>
                    )}
                    {entry && r.status === 'PENDING' && (
                      <>
                        <button className="secondary" onClick={() => void post(`/legacy-licences/${r.id}/verify`, { status: 'VERIFIED' }, 'Verified')}>Verified</button>
                        <button className="secondary" onClick={async () => { const n = await promptDialog('Flag this licence as suspicious?', { detail: 'An investigation is opened (15 working days).', label: 'What looks suspicious?', minLength: 0, confirmLabel: 'Flag as suspicious', tone: 'warn' }); if (n === null) return; const note = n || undefined; void post(`/legacy-licences/${r.id}/verify`, { status: 'SUSPICIOUS', note }, 'Flagged for investigation (15 working days)'); }}>Suspicious</button>
                      </>
                    )}
                    {approver && r.status === 'SUSPICIOUS' && (
                      <button className="secondary" onClick={async () => { const n = await promptDialog('Close the investigation as genuine?', { label: 'Investigation finding', minLength: 0, confirmLabel: 'Close: genuine', tone: 'ok' }); if (n === null) return; const note = n || undefined; void post(`/legacy-licences/${r.id}/verify`, { status: 'VERIFIED', note }, 'Investigation closed: verified'); }}>Close: genuine</button>
                    )}
                    {approver && ['PENDING', 'SUSPICIOUS'].includes(r.status) && (
                      <button className="danger" onClick={async () => { if ((await confirmDialog('Mark as forged? The licence is seized and the regional bureau and Ministry are notified.'))) void post(`/legacy-licences/${r.id}/verify`, { status: 'FORGED' }, 'Marked forged; the regional bureau and the Ministry were notified'); }}>Forged</button>
                    )}
                    {r.status === 'VERIFIED' && hasRole(user, 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'LEGACY_OFFICER') && (
                      <button className="secondary" onClick={() => void act.run(async () => { setConvDriver(r.driver ?? null); setProposal({ rec: r, data: await api(`/legacy-licences/${r.id}/proposal`) }); })}>Conversion proposal</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {listPager}
      </div>

      {proposal && (
        <div className="card">
          <div className="card-head">
            <h2>Conversion proposal — {proposal.data.table}</h2>
            <button className="secondary" onClick={() => setProposal(null)}>Close</button>
          </div>
          <p className="muted">Legacy licence <span className="mono">{proposal.rec.legacyNumber}</span> · {proposal.rec.holderName}</p>
          {proposal.data.warnings.map((w: string) => <div key={w} className="alert bad">{w}</div>)}
          <ul>{proposal.data.categories.map((c: any) => <li key={c.category}><strong>{c.category}</strong> {c.codes.length > 0 && `codes ${c.codes.join(', ')}`}</li>)}</ul>
          {proposal.data.categories.length > 0 && l1 && (
            <>
              <DriverPicker value={convDriver} onChange={setConvDriver} label="Holder's driver record (Fayda-verified)" />
              <button
                disabled={act.busy || !convDriver}
                onClick={() =>
                  void act.run(async () => {
                    const app = await api<any>('/applications', { body: { driverId: convDriver!.id, type: 'LEGACY_CONVERSION', legacyLicenceId: proposal.rec.id } });
                    router.push(`/applications/${app.id}`);
                    return app;
                  }, 'Conversion application opened')
                }
              >
                Open conversion application
              </button>
              <p className="muted" style={{ fontSize: 13 }}>A licensing approver (L2) approves the conversion; the card is then printed and handed over (L3).</p>
            </>
          )}
        </div>
      )}

      <div className="card">
        <h2>Annex 3 conversion tables (master data)</h2>
        <p className="muted">
          Entered from the directive. Rows change only through <Link href="/master-data">master-data change control</Link> (proposal and second approver). Conversion is blocked until a rule exists for the legacy category.
        </p>
        <table>
          <thead><tr><th>Basis</th><th>Legacy</th><th>New</th><th>Restriction</th></tr></thead>
          <tbody>
            {ruleRows.map((r) => <tr key={r.id}><td>{r.legalBasis}</td><td>{r.legacyCategory}</td><td>{r.newCategory}</td><td>{r.restrictionCode ?? '—'}</td></tr>)}
          </tbody>
        </table>
        {rulePager}
      </div>
    </>
  );
}
