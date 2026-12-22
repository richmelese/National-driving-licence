'use client';

import { LICENCE_CATEGORIES } from '@dms/shared';
import { useState } from 'react';
import { Icon } from '@/components/Icons';
import { LicenceCardView } from '@/components/LicenceCardView';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { confirmDialog } from '@/components/ConfirmDialog';

/** P1 applicant self-service: link the account to a driver record, then follow and start services. */
export default function MyServicesPage() {
  const me = useApi<any>('/me');
  const act = useAction();
  const d = me.data;

  return (
    <>
      <h1>My services</h1>
      <p className="sub">Your licence, applications, test bookings, licence conversion and complaints in one place.</p>
      <Feedback error={act.error} message={act.message} />
      <ErrorBox error={me.error} />
      {d && !d.linked && <LinkForm act={act} onDone={me.reload} />}
      {d?.linked && <Linked d={d} act={act} reload={me.reload} />}
      {d && <Complaints rows={d.complaints} />}
    </>
  );
}

function LinkForm({ act, onDone }: { act: ReturnType<typeof useAction>; onDone: () => void }) {
  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2><Icon name="user" /> Link your driver record</h2>
      <p className="muted">
        To see your licence and apply online, prove who you are with the Fayda number and date of birth recorded when you registered at a
        licensing office or training institution. If you have never registered, visit a licensing office first.
      </p>
      <form
        onSubmit={(e) => {
          const f = formData(e);
          void act.run(async () => { const r = await api('/me/link-driver', { body: f }); onDone(); return r; }, 'Your account is now linked to your driver record');
        }}
      >
        <div className="row">
          <Field label="Fayda number"><input name="faydaNumber" inputMode="numeric" autoComplete="off" required pattern="[0-9 ]{12,20}" /></Field>
          <Field label="Date of birth"><input name="dateOfBirth" type="date" required /></Field>
        </div>
        <button disabled={act.busy}>Link record</button>
      </form>
    </div>
  );
}

function Linked({ d, act, reload }: { d: any; act: ReturnType<typeof useAction>; reload: () => void }) {
  const [form, setForm] = useState<'' | 'RENEWAL' | 'REPLACEMENT' | 'NEW_CATEGORY' | 'BOOK'>('');
  const lic = d.licence;
  const run = (fn: () => Promise<unknown>, msg: string) => void act.run(async () => { const r = await fn(); setForm(''); reload(); return r; }, msg);
  const apps = usePagination<any>(d.applications, { label: 'applications' });
  const bookings = usePagination<any>(d.bookings, { label: 'bookings' });
  const penalties = usePagination<any>(d.penalties.records, { label: 'offences' });

  return (
    <>
      <div className="grid cols-2">
        <div className="card">
          <h2><Icon name="user" /> {d.driver.fullName}</h2>
          <table>
            <tbody>
              <tr><th style={{ width: 180 }}>Driver number (NDIN)</th><td className="mono">{d.driver.ndin}</td></tr>
              <tr><th>Fayda</th><td className="mono">•••• {d.driver.faydaLast4 ?? '—'}</td></tr>
              <tr><th>Date of birth</th><td>{fmtDate(d.driver.dateOfBirth)}</td></tr>
              <tr><th>Penalty points (2 years)</th><td><b>{d.penalties.last2Years}</b></td></tr>
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2><Icon name="card" /> Licence</h2>
          {!lic ? (
            <div className="empty">No licence issued yet.{d.learnerPermits.length > 0 && ` Learner permit valid until ${fmtDate(d.learnerPermits[0].expiresAt)}.`}</div>
          ) : (
            <>
              <p><span className="mono">{lic.licenceNumber}</span> <Badge value={lic.status} /> {lic.retestRequired && <Badge value="RETEST" />}</p>
              <table>
                <thead><tr><th>Category</th><th>Status</th><th>Expires</th></tr></thead>
                <tbody>
                  {lic.categories.map((c: any) => (
                    <tr key={c.id}><td><b>{c.category}</b></td><td><Badge value={c.status ?? 'ACTIVE'} /></td><td>{fmtDate(c.expiresAt)}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {lic && <button className="secondary" onClick={() => setForm('RENEWAL')}>Renew</button>}
            {lic && <button className="secondary" onClick={() => setForm('REPLACEMENT')}>Replace lost / damaged card</button>}
            <button className="secondary" onClick={() => setForm('BOOK')}>Book a test</button>
          </div>
        </div>
      </div>

      {lic && (
        <div className="card">
          <div className="card-head">
            <h2><Icon name="card" /> My licence card</h2>
            <span className="muted" style={{ fontSize: 12.5 }}>Digital view — the printed card carries the signed QR code</span>
          </div>
          <LicenceCardView
            licence={lic}
            driver={d.driver}
            loadImages
            banner={(() => {
              const ready = (d.applications ?? []).find((a: any) => a.status === 'PRINTED');
              const waiting = (d.applications ?? []).find((a: any) => a.status === 'APPROVED');
              if (ready)
                return (
                  <div className="alert ok lc-banner">
                    <Icon name="checkCircle" size={20} />
                    <div>
                      <strong>Your new card is ready for collection.</strong> Collect it at the licensing office{ready.region ? ` (${ready.region})` : ''} — bring your Fayda ID or passport. Application <span className="mono">{ready.applicationNumber}</span>.
                    </div>
                  </div>
                );
              if (waiting)
                return (
                  <div className="alert lc-banner" style={{ background: 'var(--info-bg)', color: 'var(--info)' }}>
                    <Icon name="info" size={20} />
                    <div>Your application <span className="mono">{waiting.applicationNumber}</span> is approved and your card is waiting to be printed. You will get an SMS when it is ready.</div>
                  </div>
                );
              return null;
            })()}
          />
        </div>
      )}

      {(form === 'RENEWAL' || form === 'NEW_CATEGORY' || form === 'REPLACEMENT') && (
        <div className="card">
          <h2>{form === 'RENEWAL' ? 'Renewal request' : form === 'REPLACEMENT' ? 'Replacement card' : 'New category'}</h2>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const body: Record<string, unknown> = { driverId: d.driver.id, type: form };
              if (form !== 'REPLACEMENT') body.categories = [f.category];
              if (form === 'REPLACEMENT') { body.replaceReason = f.replaceReason; body.lossDeclaration = f.lossDeclaration === 'on'; }
              run(() => api('/applications', { body }), 'Application submitted. Pay the fee, then the licensing office checks it.');
            }}
          >
            {form !== 'REPLACEMENT' ? (
              <Field label="Category">
                <select name="category">
                  {(form === 'RENEWAL' ? lic.categories.map((c: any) => c.category) : LICENCE_CATEGORIES).map((c: string) => <option key={c}>{c}</option>)}
                </select>
              </Field>
            ) : (
              <>
                <Field label="Reason"><select name="replaceReason"><option>LOST</option><option>STOLEN</option><option>DAMAGED</option></select></Field>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
                  <input type="checkbox" name="lossDeclaration" required style={{ width: 'auto' }} /> I declare that the information is true. A false declaration is an offence.
                </label>
              </>
            )}
            <button disabled={act.busy}>Submit</button> <button type="button" className="secondary" onClick={() => setForm('')}>Cancel</button>
          </form>
        </div>
      )}

      {form === 'BOOK' && <BookTest driverId={d.driver.id} run={run} busy={act.busy} onCancel={() => setForm('')} />}

      <div className="card">
        <h2>Applications</h2>
        {d.applications.length === 0 ? <div className="empty">No applications yet.</div> : (
          <table>
            <thead><tr><th>Number</th><th>Type</th><th>Categories</th><th>Fee</th><th>Status</th><th /></tr></thead>
            <tbody>
              {apps.rows.map((a: any) => (
                <tr key={a.id}>
                  <td className="mono">{a.applicationNumber}</td>
                  <td>{a.type.replaceAll('_', ' ').toLowerCase()}</td>
                  <td>{a.categories.join(', ') || '—'}</td>
                  <td>{a.feeAmount ? `${a.feeAmount} ETB` : '—'} {a.paidAt && <Badge value="PAID" />}</td>
                  <td><Badge value={a.status} />{a.rejectedReason && <div className="muted">{a.rejectedReason}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {!a.paidAt && a.feeAmount > 0 && ['APPLIED', 'ELIGIBLE'].includes(a.status) && (
                      <button className="secondary" onClick={() => run(() => api(`/applications/${a.id}/payment-order`, { method: 'POST' }), 'Payment order created; pay with the reference shown in Applications')}>Pay</button>
                    )}{' '}
                    {['APPLIED', 'ELIGIBLE'].includes(a.status) && (
                      <button className="danger" onClick={async () => { if (await confirmDialog('Cancel this application?', { detail: 'It leaves the queue for good. To go ahead later, a new application has to be opened.' })) run(() => api(`/applications/${a.id}/cancel`, { method: 'POST', body: {} }), 'Application cancelled'); }}>Cancel</button>
                    )}
                    {a.status === 'PRINTED' && <span className="badge ok">Ready for collection</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {apps.pager}
      </div>

      <div className="card">
        <h2>Test bookings</h2>
        {d.bookings.length === 0 ? <div className="empty">No test bookings.</div> : (
          <table>
            <thead><tr><th>When</th><th>Test</th><th>Category</th><th>Test centre</th><th>Status</th><th /></tr></thead>
            <tbody>
              {bookings.rows.map((b: any) => (
                <tr key={b.id}>
                  <td>{new Date(b.session.startsAt).toLocaleString()}</td>
                  <td>{b.session.type}</td><td>{b.category}</td>
                  <td>{b.testCentre?.name ?? '—'}{b.session.room && <div className="muted">Room {b.session.room}</div>}</td>
                  <td><Badge value={b.status} /></td>
                  <td>
                    {b.status === 'BOOKED' && new Date(b.session.startsAt) > new Date() && (
                      <button className="danger" onClick={async () => { if (await confirmDialog('Cancel this booking?', { detail: 'The seat is released for someone else. You can book another date afterwards.' })) run(() => api(`/test-bookings/${b.id}/cancel`, { method: 'POST', body: {} }), 'Booking cancelled'); }}>Cancel</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {bookings.pager}
        <p className="muted">Bring your Fayda ID. You are identified again at the test centre before the test starts.</p>
      </div>

      {d.legacy.length > 0 && <LegacyConversion rows={d.legacy} run={run} busy={act.busy} />}

      {d.penalties.records.length > 0 && (
        <div className="card">
          <h2>Penalty record (last 2 years)</h2>
          <table>
            <thead><tr><th>Date</th><th>Offence</th><th>Points</th></tr></thead>
            <tbody>
              {penalties.rows.map((p: any) => (
                <tr key={p.id}><td>{fmtDate(p.at)}</td><td><span className="mono">{p.offenceCode}</span> {p.description} {p.serious && <Badge value="SERIOUS" />}</td><td>{p.points}</td></tr>
              ))}
            </tbody>
          </table>
          {penalties.pager}
        </div>
      )}
    </>
  );
}

function BookTest({ driverId, run, busy, onCancel }: { driverId: string; run: (fn: () => Promise<unknown>, msg: string) => void; busy: boolean; onCancel: () => void }) {
  const [category, setCategory] = useState<string>(LICENCE_CATEGORIES[0]);
  const sessions = useApi<any[]>(`/test-sessions?bookable=1&category=${category}`);
  const sess = usePagination(sessions.data, { label: 'sessions' });
  return (
    <div className="card">
      <div className="card-head"><h2>Book a test</h2><button className="secondary" onClick={onCancel}>Close</button></div>
      <Field label="Category">
        <select value={category} onChange={(e) => setCategory(e.target.value)}>{LICENCE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
      </Field>
      <ErrorBox error={sessions.error} />
      {sessions.data?.length === 0 && <div className="empty">No open sessions for this category in the next 60 days.</div>}
      {!!sessions.data?.length && (
        <table>
          <thead><tr><th>When</th><th>Test</th><th>Test centre</th><th>Language</th><th>Free seats</th><th /></tr></thead>
          <tbody>
            {sess.rows.map((s: any) => (
              <tr key={s.id}>
                <td>{new Date(s.startsAt).toLocaleString()}</td><td>{s.type}</td><td>{s.testCentre?.name ?? s.testCentreName ?? '—'}</td><td>{s.language}</td>
                <td>{s.free ?? s.seatsLeft ?? (s.seats - (s.booked ?? 0))}</td>
                <td>
                  <button disabled={busy} onClick={() => run(() => api('/test-bookings', { body: { sessionId: s.id, driverId, category } }), 'Test booked')}>Book</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sess.pager}
      <p className="muted">To add a new category, finish training and pass the tests; the licensing office then opens the application. You can book only when your training, medical certificate and (for practical tests) written test are on record.</p>
    </div>
  );
}

function LegacyConversion({ rows, run, busy }: { rows: any[]; run: (fn: () => Promise<unknown>, msg: string) => void; busy: boolean }) {
  const [picking, setPicking] = useState<string | null>(null);
  const slots = useApi<any[]>(picking ? `/legacy-licences/slots?legacyId=${picking}` : null);
  const legacy = usePagination(rows, { label: 'licences' });
  const slotPage = usePagination(slots.data, { label: 'appointments' });
  return (
    <div className="card">
      <h2><Icon name="history" /> Old licence conversion</h2>
      <table>
        <thead><tr><th>Old licence</th><th>Category</th><th>Status</th><th>Schedule year</th><th>Appointment</th><th /></tr></thead>
        <tbody>
          {legacy.rows.map((l) => (
            <tr key={l.id}>
              <td className="mono">{l.legacyNumber}</td><td>{l.legacyCategory}</td><td><Badge value={l.convertedAt ? 'CONVERTED' : l.status} /></td>
              <td>Year {l.scheduleYear}{l.graceUntil && <div className="muted">Grace until {fmtDate(l.graceUntil)}</div>}</td>
              <td>{l.appointmentAt ? new Date(l.appointmentAt).toLocaleString() : '—'}</td>
              <td>{!l.convertedAt && l.status === 'VERIFIED' && <button className="secondary" onClick={() => setPicking(picking === l.id ? null : l.id)}>{l.appointmentAt ? 'Change' : 'Book'} appointment</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {legacy.pager}
      {picking && (
        <>
          <h3>Available appointments</h3>
          <ErrorBox error={slots.error} />
          {slots.data?.length === 0 && <div className="empty">No free appointments right now. New slots are published regularly.</div>}
          {!!slots.data?.length && (
            <table>
              <thead><tr><th>When</th><th>Office</th><th>Free</th><th /></tr></thead>
              <tbody>
                {slotPage.rows.map((s: any) => (
                  <tr key={s.id}>
                    <td>{new Date(s.startsAt).toLocaleString()}</td><td>{s.organization?.name ?? s.organizationName ?? '—'}</td><td>{s.available ?? s.capacity - s.booked}</td>
                    <td><button disabled={busy} onClick={() => { run(() => api(`/legacy-licences/${picking}/appointment`, { body: { slotId: s.id } }), 'Appointment booked'); setPicking(null); }}>Book</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {slotPage.pager}
        </>
      )}
    </div>
  );
}

function Complaints({ rows }: { rows: any[] }) {
  const page = usePagination(rows, { label: 'complaints' });
  return (
    <div className="card">
      <div className="card-head"><h2><Icon name="message" /> My complaints</h2><a href="/complaints">File a complaint →</a></div>
      {rows.length === 0 ? <div className="empty">You have not filed any complaints.</div> : (
        <table>
          <thead><tr><th>Number</th><th>About</th><th>Level</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>
            {page.rows.map((c) => (
              <tr key={c.id}><td className="mono">{c.number}</td><td>{c.module}</td><td>{c.level.replaceAll('_', ' ').toLowerCase()}</td><td>{fmtDate(c.dueAt)}</td><td><Badge value={c.status} /></td></tr>
            ))}
          </tbody>
        </table>
      )}
      {page.pager}
    </div>
  );
}
