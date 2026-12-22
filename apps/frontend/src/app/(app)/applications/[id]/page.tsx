'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

const typeLabel = (t: string) =>
  ({ NEW_CATEGORY: 'New category', RENEWAL: 'Renewal', REPLACEMENT: 'Replacement card', LEGACY_CONVERSION: 'Legacy licence conversion', FOREIGN_CONVERSION: 'Foreign licence conversion' })[t] ?? t;

const STEPS = ['APPLIED', 'ELIGIBLE', 'APPROVED', 'PRINTED', 'COLLECTED'] as const;
const STEP_LABEL: Record<string, string> = {
  APPLIED: 'Applied',
  ELIGIBLE: 'Eligible',
  APPROVED: 'Approved (L2)',
  PRINTED: 'Printed (L3)',
  COLLECTED: 'Collected',
  ELIGIBILITY_CHECK: 'Eligibility check',
  PAID: 'Fee paid',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

/** One application with its eligibility, payment, decision, printing and handover — and the actions the user's role allows. */
export default function ApplicationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const { data: a, error, reload } = useApi<any>(`/applications/${id}`);
  const act = useAction();
  const [order, setOrder] = useState<any>(null);
  const [card, setCard] = useState<any>(null);
  const l1 = hasRole(user, 'LICENSING_OFFICER');
  const l2 = hasRole(user, 'LICENSING_APPROVER');
  const l3 = hasRole(user, 'CARD_PRINTER');
  const applicant = !l1 && hasRole(user, 'APPLICANT');

  const post = (path: string, body: object, msg: string) =>
    act.run(async () => {
      const r = await api(path, { body });
      reload();
      return r;
    }, msg);

  if (error) return <ErrorBox error={error} />;
  if (!a) return <p className="muted">Loading…</p>;

  const open = ['APPLIED', 'ELIGIBLE'].includes(a.status);
  const own = a.openedById === user?.id;
  const stepIndex = STEPS.indexOf(a.status);
  const closed = a.status === 'REJECTED' || a.status === 'CANCELLED';
  const e = a.eligibility ?? { reasons: [] };

  return (
    <>
      <h1>
        <span className="mono">{a.applicationNumber}</span> <Badge value={a.status} />
      </h1>
      <p className="sub">
        {typeLabel(a.type)} · {a.driver ? <Link href={`/drivers/${a.driver.id}`}>{a.driver.fullName}</Link> : '—'} · NDIN <span className="mono">{a.driver?.ndin}</span> · {a.region ?? 'no region'} · opened {fmtDate(a.createdAt)} by {a.openedBy?.fullName ?? '—'}
      </p>
      <Feedback error={act.error} message={act.message} />

      <div className="card">
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {STEPS.map((s, i) => {
            const done = !closed && stepIndex >= i;
            return (
              <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className={`badge ${done ? 'ok' : ''}`} style={{ opacity: done ? 1 : 0.55 }}>
                  {i + 1}. {STEP_LABEL[s]}
                </span>
                {i < STEPS.length - 1 && <span className="muted">→</span>}
              </div>
            );
          })}
          {closed && <span className="badge bad">{STEP_LABEL[a.status]}{a.rejectedReason ? `: ${a.rejectedReason}` : ''}</span>}
        </div>
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2>Application</h2>
          <table>
            <tbody>
              <tr><th>Type</th><td>{typeLabel(a.type)}{a.replaceReason && ` (${a.replaceReason.toLowerCase()})`}</td></tr>
              <tr><th>Categories</th><td>{a.categories.join(', ') || '—'}{a.trailerEndorsement && ' + trailer (E)'}</td></tr>
              <tr><th>Codes</th><td>{a.codes.join(', ') || '—'}</td></tr>
              {a.licence && (
                <tr><th>Licence</th><td><Link href={`/licences/${a.licence.id}`} className="mono">{a.licence.licenceNumber}</Link> · <Badge value={a.licence.status} /> · card v{a.licence.cardVersion}</td></tr>
              )}
              {a.legacyLicence && <tr><th>Legacy licence</th><td className="mono">{a.legacyLicence.legacyNumber} · {a.legacyLicence.legalBasis} · {a.legacyLicence.legacyCategory} <Badge value={a.legacyLicence.status} /></td></tr>}
              {a.foreignLicence && <tr><th>Foreign licence</th><td>{a.foreignLicence.country} <span className="mono">{a.foreignLicence.licenceNumber}</span> ({a.foreignLicence.foreignCategories.join(', ')}) <Badge value={a.foreignLicence.status} /></td></tr>}
              {e.facts?.annex3Table && <tr><th>Annex 3</th><td>{String(e.facts.annex3Table)}</td></tr>}
              {e.facts?.faydaReverifiedAt && <tr><th>Fayda</th><td>Re-verified {new Date(String(e.facts.faydaReverifiedAt)).toLocaleString()} · card v{String(e.facts.cancelledCardVersion)} cancelled</td></tr>}
              <tr><th>Fee</th><td>{a.feeAmount > 0 ? <>{a.feeAmount} ETB · {a.paidAt ? <span className="badge ok">paid {fmtDate(a.paidAt)}</span> : <span className="badge warn">not paid</span>} {a.paymentRef && <span className="mono muted">{a.paymentRef}</span>}</> : 'No fee'}</td></tr>
              {a.approvedBy && <tr><th>{a.status === 'REJECTED' ? 'Rejected by' : 'Approved by'}</th><td>{a.approvedBy.fullName} · {a.approvedAt && new Date(a.approvedAt).toLocaleString()}{e.decision && <span className="muted"> · signed</span>}</td></tr>}
              {a.cardSerial && <tr><th>Card</th><td className="mono">{a.cardSerial} · version {a.cardVersion} · printed by {a.printedBy?.fullName}</td></tr>}
              {a.collectedAt && <tr><th>Handed over</th><td>{new Date(a.collectedAt).toLocaleString()} by {a.handedOverBy?.fullName}{a.handoverNote && ` — ${a.handoverNote}`}</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Eligibility</h2>
            {e.checkedAt && <span className="muted" style={{ fontSize: 12 }}>checked {new Date(e.checkedAt).toLocaleString()}</span>}
          </div>
          {open ? (
            e.eligible ? (
              <div className="alert ok">All requirements are met: identity, minimum age, education, prerequisites and experience, training hours, written and practical tests and medical fitness, as applicable.</div>
            ) : (
              <>
                <div className="alert bad">Not yet eligible — approval is blocked until every requirement is met.</div>
                <ul>{e.reasons.map((r: string) => <li key={r}>{r}</li>)}</ul>
              </>
            )
          ) : (
            <p className="muted">{a.status === 'REJECTED' || a.status === 'CANCELLED' ? 'Closed.' : 'Eligibility was confirmed at approval.'}</p>
          )}
          {open && (l1 || l2) && (
            <button className="secondary" disabled={act.busy} onClick={() => void post(`/applications/${a.id}/check`, {}, 'Eligibility re-checked')}>
              Re-run eligibility check
            </button>
          )}
        </div>
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        {open && a.paymentRequired && (l1 || applicant) && (
          <div className="card">
            <h2>Payment</h2>
            <p className="muted">The fee of {a.feeAmount} ETB must be paid before approval (telebirr or bank).</p>
            {!a.paymentRef && !order && (
              <button disabled={act.busy} onClick={() => void act.run(async () => { const o = await api<any>(`/applications/${a.id}/payment-order`, { method: 'POST' }); setOrder(o); reload(); return o; }, 'Payment order created')}>
                Create payment order
              </button>
            )}
            {(order || a.paymentRef) && (
              <p>
                Payment reference <strong className="mono">{order?.reference ?? a.paymentRef}</strong> — the gateway confirms automatically.
              </p>
            )}
            {l1 && a.paymentRef && (
              <form onSubmit={(ev) => { const f = formData(ev); void post(`/applications/${a.id}/payment-confirmation`, { reference: f.reference }, 'Payment recorded'); }} className="row">
                <Field label="Counter receipt: payment reference"><input name="reference" defaultValue={a.paymentRef} required /></Field>
                <div className="field" style={{ flex: 0 }}><button className="secondary" disabled={act.busy}>Record payment</button></div>
              </form>
            )}
          </div>
        )}

        {l2 && open && (
          <div className="card">
            <h2>Decision (L2)</h2>
            {own ? (
              <div className="alert bad">You opened this application. Two-person control: another licensing approver must decide it.</div>
            ) : (
              <>
                {a.status !== 'ELIGIBLE' && <div className="alert warn">Approval is blocked until the eligibility check passes.</div>}
                {a.paymentRequired && <div className="alert warn">Approval is blocked until the fee is paid.</div>}
                <div className="row" style={{ alignItems: 'flex-end' }}>
                  <button disabled={act.busy || a.status !== 'ELIGIBLE' || a.paymentRequired} onClick={() => void post(`/applications/${a.id}/approve`, {}, 'Approved — the licence was updated and the holder notified by SMS')}>
                    Approve
                  </button>
                </div>
                <form onSubmit={(ev) => { const f = formData(ev); void post(`/applications/${a.id}/reject`, { reason: f.reason }, 'Rejected'); }} className="row" style={{ marginTop: 12 }}>
                  <Field label="Reason for rejection"><input name="reason" minLength={3} required /></Field>
                  <div className="field" style={{ flex: 0 }}><button className="danger" disabled={act.busy}>Reject</button></div>
                </form>
              </>
            )}
          </div>
        )}

        {(l1 || applicant) && open && (
          <div className="card">
            <h2>Withdraw</h2>
            <form onSubmit={(ev) => { const f = formData(ev); if (confirm('Cancel this application?')) void post(`/applications/${a.id}/cancel`, { reason: f.reason }, 'Application cancelled'); }} className="row">
              <Field label="Reason"><input name="reason" /></Field>
              <div className="field" style={{ flex: 0 }}><button className="secondary" disabled={act.busy}>Cancel application</button></div>
            </form>
          </div>
        )}

        {l3 && ['APPROVED', 'PRINTED'].includes(a.status) && (
          <div className="card">
            <h2>{a.status === 'APPROVED' ? 'Print the card (L3)' : 'Hand over the card (L3)'}</h2>
            {!card && (
              <button className="secondary" disabled={act.busy} onClick={() => void act.run(async () => setCard(await api(`/applications/${a.id}/card`)))}>
                Show signed card data
              </button>
            )}
            {card && (
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 12 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={card.qr} alt="Card QR code" width={140} height={140} />
                <div>
                  <div className="mono"><strong>{card.licence.licenceNumber}</strong> · v{card.licence.cardVersion}</div>
                  <div>{card.licence.driver.fullName}</div>
                  <div className="muted">{card.licence.categories.filter((c: any) => c.status === 'ACTIVE').map((c: any) => `${c.category}${c.trailerEndorsement ? 'E' : ''} (${fmtDate(c.expiresAt)})${c.codes.length ? ` ${c.codes.join(',')}` : ''}`).join(' · ')}</div>
                </div>
              </div>
            )}
            {a.status === 'APPROVED' ? (
              <form onSubmit={(ev) => { const f = formData(ev); void post(`/applications/${a.id}/print`, { cardSerial: f.cardSerial }, 'Printed — the holder was told by SMS that the card is ready'); }} className="row">
                <Field label="Card stock serial number"><input name="cardSerial" required pattern="[A-Za-z0-9-]{4,40}" /></Field>
                <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Record print</button></div>
              </form>
            ) : (
              <form onSubmit={(ev) => { const f = formData(ev); void post(`/applications/${a.id}/handover`, { identityConfirmed: f.idok === 'on', note: f.note }, 'Card handed over'); }}>
                <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="idok" style={{ width: 'auto' }} /> I checked the collector&apos;s Fayda ID against the record</label>
                <Field label="Note"><input name="note" /></Field>
                <button disabled={act.busy}>Hand over card {a.cardSerial}</button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2>Timeline</h2>
        <ul className="timeline">
          {a.timeline.map((x: any, i: number) => (
            <li key={i}>
              <strong>{STEP_LABEL[x.step] ?? x.step}</strong> · {new Date(x.at).toLocaleString()}
              {x.by && <> · {x.by.fullName} <span className="muted">({x.by.role.toLowerCase().replaceAll('_', ' ')})</span></>}
              {x.note && <> — {x.note}</>}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
