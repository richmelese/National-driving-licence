'use client';

import Link from 'next/link';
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
  const officer = hasRole(user, 'LICENSING_OFFICER');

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
          {officer && !card && (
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

      {officer && (
        <div className="grid cols-2">
          <div className="card">
            <h2>Renew</h2>
            <p className="muted">Requires valid medical fitness; late renewal requires re-testing.</p>
            <button disabled={act.busy} onClick={() => void post(`/licences/${l.id}/renew`, {}, 'Licence renewed')}>Renew all categories</button>
          </div>
          <div className="card">
            <h2>Replace lost card</h2>
            <form onSubmit={(e) => { const f = formData(e); void post(`/licences/${l.id}/replace`, { faydaNumber: f.faydaNumber, lossDeclaration: f.decl === 'on' }, 'Replacement issued; previous card cancelled'); }}>
              <Field label="Fayda number (re-verification)"><input name="faydaNumber" required /></Field>
              <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="decl" style={{ width: 'auto' }} /> Holder declares the card was lost</label>
              <button disabled={act.busy}>Replace</button>
            </form>
          </div>
          <div className="card">
            <h2>Suspend, reinstate or revoke</h2>
            <form onSubmit={(e) => { const f = formData(e); void post(`/licences/${l.id}/${f.action}`, { reason: f.reason, until: f.until }, 'Status updated'); }}>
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
