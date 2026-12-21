'use client';

import { LICENCE_CATEGORIES } from '@dms/shared';
import { useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

const BASES = [
  { v: 'REG_362_1961', l: 'Regulation 362/1961 (Table ሀ)' },
  { v: 'PROC_600_2000', l: 'Proclamation 600/2000 (Table ለ)' },
  { v: 'PROC_1074_2010', l: 'Proclamation 1074/2010 (Table ሐ)' },
];

export default function LegacyPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [status, setStatus] = useState('');
  const list = useApi<any[]>(`/legacy-licences${status ? `?status=${status}` : ''}`);
  const rules = useApi<any[]>('/legacy-licences/conversion-rules');
  const act = useAction();
  const [proposal, setProposal] = useState<{ id: string; data: any } | null>(null);
  const officer = hasRole(user, 'LICENSING_OFFICER');
  const reviewer = hasRole(user, 'MOL_REVIEWER');
  const progress = useApi<any>('/legacy-licences/progress');

  const post = (path: string, body: object, msg: string, after?: () => void) =>
    act.run(async () => {
      const r = await api(path, { body });
      list.reload();
      rules.reload();
      progress.reload();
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

      {officer && (
        <div className="card">
          <h2>Enter a legacy licence</h2>
          <form onSubmit={(e) => { const f = formData(e); const form = e.currentTarget; void post('/legacy-licences', { ...f, isProfessional: f.isProfessional === 'on', isTanker: f.isTanker === 'on' }, 'Legacy licence entered', () => form.reset()); }}>
            <div className="row">
              <Field label="Legacy licence number"><input name="legacyNumber" required /></Field>
              <Field label="Legal basis"><select name="legalBasis">{BASES.map((b) => <option key={b.v} value={b.v}>{b.l}</option>)}</select></Field>
              <Field label="Legacy category / grade"><input name="legacyCategory" required /></Field>
            </div>
            <div className="row">
              <Field label="Holder name"><input name="holderName" required /></Field>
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
            {list.data?.map((r) => (
              <tr key={r.id}>
                <td className="mono">{r.legacyNumber}</td>
                <td>{r.legalBasis}</td>
                <td>{r.legacyCategory}{r.isProfessional && ' · prof.'}{r.isTanker && ' · tanker'}</td>
                <td>{r.holderName}</td>
                <td>
                  {reviewer ? (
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
                  {officer && ['PENDING', 'VERIFIED', 'SUSPICIOUS'].includes(r.status) && (
                    <div className="row" style={{ marginBottom: 6 }}>
                      <input type="datetime-local" aria-label="Appointment" style={{ width: 190 }} onChange={(e) => e.target.value && void post(`/legacy-licences/${r.id}/appointment`, { appointmentAt: new Date(e.target.value).toISOString() }, 'Appointment booked')} />
                      {!r.graceUntil && (
                        <button className="secondary" onClick={() => { const reason = prompt('Valid reason for the one-year grace period'); if (reason) void post(`/legacy-licences/${r.id}/grace`, { reason }, 'Grace period granted'); }}>Grace</button>
                      )}
                    </div>
                  )}
                  {officer && (r.status === 'PENDING' || r.status === 'SUSPICIOUS') && (
                    <div className="row">
                      <button className="secondary" onClick={() => void post(`/legacy-licences/${r.id}/verify`, { status: 'VERIFIED' }, 'Verified')}>Verified</button>
                      {r.status === 'PENDING' && <button className="secondary" onClick={() => void post(`/legacy-licences/${r.id}/verify`, { status: 'SUSPICIOUS' }, 'Flagged for investigation (15 working days)')}>Suspicious</button>}
                      <button className="danger" onClick={() => { if (confirm('Mark as forged? The licence is seized and the regional bureau and Ministry are notified.')) void post(`/legacy-licences/${r.id}/verify`, { status: 'FORGED' }, 'Marked forged; the regional bureau and the Ministry were notified'); }}>Forged</button>
                    </div>
                  )}
                  {officer && r.status === 'VERIFIED' && (
                    <button className="secondary" onClick={() => void act.run(async () => setProposal({ id: r.id, data: await api(`/legacy-licences/${r.id}/proposal`) }))}>Propose conversion</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {proposal && (
        <div className="card">
          <h2>Conversion proposal — {proposal.data.table}</h2>
          {proposal.data.warnings.map((w: string) => <div key={w} className="alert bad">{w}</div>)}
          <ul>{proposal.data.categories.map((c: any) => <li key={c.category}><strong>{c.category}</strong> {c.codes.length > 0 && `codes ${c.codes.join(', ')}`}</li>)}</ul>
          {proposal.data.categories.length > 0 && (
            <form onSubmit={(e) => { const f = formData(e); void post(`/legacy-licences/${proposal.id}/convert`, { driverId: f.driverId }, 'Converted to the new categories', () => setProposal(null)); }} className="row">
              <Field label="Driver record id (Fayda-verified)"><input name="driverId" required /></Field>
              <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Convert</button></div>
            </form>
          )}
        </div>
      )}

      <div className="card">
        <h2>Annex 3 conversion tables (master data)</h2>
        <p className="muted">Entered by MoL administrators from the directive. Conversion is blocked until a rule exists for the legacy category.</p>
        {hasRole(user) && (
          <form onSubmit={(e) => { const f = formData(e); void post('/legacy-licences/conversion-rules', f, 'Rule added'); }} className="row">
            <Field label="Legal basis"><select name="legalBasis">{BASES.map((b) => <option key={b.v} value={b.v}>{b.l}</option>)}</select></Field>
            <Field label="Legacy category"><input name="legacyCategory" required /></Field>
            <Field label="New category"><select name="newCategory">{LICENCE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Code 79 restriction"><input name="restrictionCode" placeholder="79(…)" /></Field>
            <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Add</button></div>
          </form>
        )}
        <table>
          <thead><tr><th>Basis</th><th>Legacy</th><th>New</th><th>Restriction</th></tr></thead>
          <tbody>
            {rules.data?.map((r) => <tr key={r.id}><td>{r.legalBasis}</td><td>{r.legacyCategory}</td><td>{r.newCategory}</td><td>{r.restrictionCode ?? '—'}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}
