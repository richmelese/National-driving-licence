'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

export default function LicenceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const { data: l, error, reload } = useApi<any>(`/licences/${id}`);
  const [card, setCard] = useState<any>(null);
  const act = useAction();
  const router = useRouter();
  const officer = hasRole(user, 'LICENSING_OFFICER');
  const approver = hasRole(user, 'LICENSING_APPROVER');
  const canCard = hasRole(user, 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER');
  const apps = useApi<any[]>(l ? `/applications?driverId=${l.driver.id}` : null);

  /** Renewal and replacement go through an application approved by L2 (W6.6, W6.7). */
  const openApp = (body: object, msg: string) =>
    act.run(async () => {
      const app = await api<any>('/applications', { body: { driverId: l.driver.id, ...body } });
      router.push(`/applications/${app.id}`);
      return app;
    }, msg);

  const post = (path: string, body: object, msg: string) =>
    act.run(async () => {
      const r = await api(path, { body });
      reload();
      setCard(null);
      return r;
    }, msg);

  if (error) return <ErrorBox error={error} />;
  if (!l) return <p className="muted">Loading…</p>;

  return (
    <>
      <h1>
        <span className="mono">{l.licenceNumber}</span> <Badge value={l.status} />
      </h1>
      <p className="sub">
        <Link href={`/drivers/${l.driver.id}`}>{l.driver.fullName}</Link> · NDIN <span className="mono">{l.driver.ndin}</span> · card version {l.cardVersion}
        {l.noviceUntil && new Date(l.noviceUntil) > new Date() && <> · <span className="badge warn">novice until {fmtDate(l.noviceUntil)}</span></>}
      </p>
      <Feedback error={act.error} message={act.message} />
      {l.retestRequired && (
        <div className="alert bad" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <span>
            <strong>Re-test required</strong> — {l.retestReason}. New categories cannot be added until a written (CBT) and a practical test are passed again.
          </span>
          {officer && (
            <button className="secondary" disabled={act.busy} onClick={() => void post(`/licences/${l.id}/clear-retest`, {}, 'Re-test cleared')}>
              Clear after re-test
            </button>
          )}
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <h2>Categories</h2>
          <table>
            <thead><tr><th>Category</th><th>Codes</th><th>Expires</th><th /></tr></thead>
            <tbody>
              {l.categories.map((c: any) => (
                <tr key={c.id}>
                  <td><strong>{c.category}</strong>{c.trailerEndorsement && 'E'}</td>
                  <td>{c.codes.join(', ') || '—'}</td>
                  <td>{fmtDate(c.expiresAt)}</td>
                  <td><Badge value={c.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>Digital card & soft QR</h2>
          {canCard && !card && (
            <button className="secondary" onClick={() => void act.run(async () => setCard(await api(`/licences/${l.id}/card`)))}>
              Generate signed QR
            </button>
          )}
          {card && (
            <div style={{ textAlign: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={card.qr} alt="Licence QR code" width={220} height={220} />
              <p><a href={card.verificationUrl} target="_blank">Open verification page</a></p>
            </div>
          )}
        </div>
      </div>

      {(officer || approver) && (
        <div className="grid cols-2">
          {officer && (
            <div className="card">
              <h2>Renew</h2>
              <p className="muted">Opens a renewal application. Valid medical fitness is required; late renewal requires re-testing. A licensing approver (L2) approves and the card is reprinted.</p>
              <button disabled={act.busy} onClick={() => void openApp({ type: 'RENEWAL' }, 'Renewal application opened')}>Apply for renewal (all categories)</button>
            </div>
          )}
          {officer && (
            <div className="card">
              <h2>Replace a lost, stolen or damaged card</h2>
              <p className="muted">The current card is cancelled immediately when the application is opened: its QR stops verifying.</p>
              <form onSubmit={(e) => { const f = formData(e); if (f.decl !== 'on') { window.alert('The holder must make the declaration.'); return; } void openApp({ type: 'REPLACEMENT', faydaNumber: f.faydaNumber, lossDeclaration: true, replaceReason: f.reason ?? 'LOST' }, 'Replacement application opened; the previous card is cancelled'); }}>
                <div className="row">
                  <Field label="Fayda number (re-verification)"><input name="faydaNumber" required /></Field>
                  <Field label="Reason"><select name="reason"><option value="LOST">Lost</option><option value="STOLEN">Stolen</option><option value="DAMAGED">Damaged</option></select></Field>
                </div>
                <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="decl" style={{ width: 'auto' }} /> Holder declares the card was lost, stolen or damaged</label>
                <button disabled={act.busy}>Open replacement application</button>
              </form>
            </div>
          )}
          {approver && (
            <div className="card">
              <h2>Suspend, reinstate or revoke</h2>
              <p className="muted">Decision of the licensing approver (L2). The status is shared immediately with police verification and the penalty system.</p>
              <form onSubmit={(e) => { const f = formData(e); if (f.action === 'revoke' && !window.confirm('Revoke this licence? This cannot be undone.')) return; void post(`/licences/${l.id}/${f.action}`, { reason: f.reason, until: f.until }, 'Status updated'); }}>
                <div className="row">
                  <Field label="Action">
                    <select name="action"><option value="suspend">Suspend</option><option value="reinstate">Reinstate</option><option value="revoke">Revoke</option></select>
                  </Field>
                  <Field label="Until (suspension)"><input type="date" name="until" /></Field>
                </div>
                <Field label="Reason"><input name="reason" required /></Field>
                <button className="danger" disabled={act.busy}>Apply</button>
              </form>
            </div>
          )}
        </div>
      )}

      {apps.data && apps.data.length > 0 && (
        <div className="card">
          <h2>Applications</h2>
          <table>
            <thead><tr><th>Application</th><th>Type</th><th>Categories</th><th>Opened</th><th>Card</th><th>Status</th></tr></thead>
            <tbody>
              {apps.data.map((a) => (
                <tr key={a.id}>
                  <td className="mono"><Link href={`/applications/${a.id}`}>{a.applicationNumber}</Link></td>
                  <td>{a.type.replaceAll('_', ' ').toLowerCase()}</td>
                  <td>{a.categories.join(', ') || '—'}</td>
                  <td>{fmtDate(a.createdAt)}</td>
                  <td className="mono">{a.cardSerial ? `${a.cardSerial} · v${a.cardVersion}` : '—'}</td>
                  <td><Badge value={a.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h2>History</h2>
        <ul className="timeline">
          {l.events.map((e: any) => (
            <li key={e.id}><strong>{e.type}</strong> · {new Date(e.at).toLocaleString()}{e.reason && <> — {e.reason}</>}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
