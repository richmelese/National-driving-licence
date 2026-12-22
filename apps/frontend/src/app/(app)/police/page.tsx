'use client';

import { GLASS_POSITIONS } from '@dms/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import {
  discardQueued,
  enqueue,
  isNetworkError,
  KeyCache,
  loadKeyCache,
  loadQueue,
  OfflineResult,
  QueuedRecord,
  QueuePath,
  saveKeyCache,
  stamp,
  syncQueue,
  verifyOffline,
} from '@/lib/offline';
import { Badge, Feedback, Field, formData, useAction } from '@/components/ui';
import { VerificationResult } from '@/components/VerificationResult';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

/**
 * Web version of the traffic police verification app (§5.6): scan the licence QR and the windscreen
 * sticker QR, or enter the plate; record VLT measurements and violations.
 */
export default function PolicePage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const act = useAction();
  const [qr, setQr] = useState<any>(null);
  const [plate, setPlate] = useState<any>(null);
  const [licence, setLicence] = useState<any>(null);
  const [violation, setViolation] = useState<any>(null);
  const [cache, setCache] = useState<KeyCache | null>(null);
  const [offline, setOffline] = useState<OfflineResult | null>(null);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedRecord[]>([]);
  const [meters, setMeters] = useState<any[]>([]);
  const isOfficer = hasRole(user, 'TRAFFIC_POLICE');
  const { rows: queueRows, pager: queuePager } = usePagination(queue, { label: 'records' });

  const sync = useCallback(async () => {
    if (!loadQueue().length) return;
    const r = await syncQueue((path: QueuePath, body) => api(path, { body }));
    setQueue(r.remaining);
    if (r.synced || r.refused) void act.run(async () => { if (r.refused) throw new Error(`${r.refused} queued record(s) were refused — see the reason below`); }, `${r.synced} offline record(s) synced`);
  }, [act.run]);

  useEffect(() => {
    setQueue(loadQueue());
    // Registered meters are cached so the officer can still pick one without signal.
    try { setMeters(JSON.parse(localStorage.getItem('dms.meters') ?? '[]')); } catch { /* none cached */ }
    if (navigator.onLine && isOfficer) {
      api<any[]>('/meters').then((m) => { setMeters(m); localStorage.setItem('dms.meters', JSON.stringify(m)); }).catch(() => undefined);
      void sync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOfficer]);

  useEffect(() => {
    const back = () => void sync();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [sync]);

  useEffect(() => {
    setCache(loadKeyCache());
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    // Refresh the public-key cache whenever we are online, so the device can verify later without signal.
    if (navigator.onLine) api<any>('/credentials/keys').then((k) => setCache(saveKeyCache(k))).catch(() => undefined);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);

  return (
    <>
      <h1>{t('police')}</h1>
      <p className="sub">Licence status, categories and codes together with tint permit status, type and permitted VLT.</p>
      <Feedback error={act.error} message={act.message} />

      <div className="card">
        <div className="card-head">
          <h2><Icon name={online ? 'shield' : 'wifiOff'} /> Offline QR check {!online && <span className="badge bad">no connection</span>}</h2>
          <span className="muted">
            {cache ? `${cache.keys.filter((k) => !k.retired).length} trusted key(s), ${cache.keys.filter((k) => k.retired).length} revoked · cached ${fmtDate(cache.fetchedAt)}` : 'No keys cached yet — open this page once while online'}
          </span>
        </div>
        <form onSubmit={(e) => { const f = formData(e); if (cache) void verifyOffline(String(f.token), cache).then(setOffline); }}>
          <div className="row">
            <Field label="QR content or verification link"><input name="token" required /></Field>
          </div>
          <button disabled={!cache}>Verify on this device</button>
          {online && <button type="button" className="secondary" onClick={() => void act.run(async () => setCache(saveKeyCache(await api<any>('/credentials/keys'))), 'Key cache refreshed')}>Refresh keys</button>}
        </form>
        {offline && (
          <div className={`verdict ${offline.valid ? 'ok' : 'bad'}`} style={{ marginTop: 16 }}>
            <div className="v-ico"><Icon name={offline.valid ? 'check' : 'x'} /></div>
            <div>
              <strong>{offline.valid ? 'AUTHENTIC' : 'NOT VALID'}</strong>
              {offline.reference && <> · {offline.kind === 'DL' ? 'Driving licence' : 'Tint permit'} <span className="mono">{offline.reference}</span></>}
              <div>{offline.reason}</div>
              {offline.expiresAt && <div className="muted">Issued {fmtDate(offline.issuedAt!.toISOString())} · QR valid until {fmtDate(offline.expiresAt.toISOString())}</div>}
            </div>
          </div>
        )}
      </div>

      <p className="muted">
        Related: <Link href="/penalties">record a penalty / check points</Link> · <Link href="/foreign">foreign visitor licence check</Link>
        {hasRole(user, 'POLICE_SUPERVISOR') && <> · <Link href="/police/supervisor">supervisor: violations report and police meters</Link></>}
      </p>

      <div className="grid cols-3">
        <div className="card">
          <h2>Scan QR</h2>
          <form onSubmit={(e) => { const f = formData(e); void act.run(async () => setQr(await api('/verify', { body: { token: f.token } }))); }}>
            <Field label="QR content (licence or sticker)"><input name="token" required /></Field>
            <button disabled={act.busy}>{t('verify')}</button>
          </form>
        </div>
        <div className="card">
          <h2>Licence number</h2>
          <form onSubmit={(e) => { const f = formData(e); void act.run(async () => setLicence(await api(`/verify/licence/${encodeURIComponent(f.number)}`))); }}>
            <Field label="Licence number"><input name="number" required /></Field>
            <button disabled={act.busy}>{t('search')}</button>
          </form>
        </div>
        <div className="card">
          <h2>{t('plate')}</h2>
          <form onSubmit={(e) => { const f = formData(e); void act.run(async () => setPlate(await api(`/verify/plate/${encodeURIComponent(f.plate)}`))); }}>
            <Field label={t('plate')}><input name="plate" required /></Field>
            <button disabled={act.busy}>{t('search')}</button>
          </form>
        </div>
      </div>

      {qr && <VerificationResult r={qr} />}
      {licence && <VerificationResult r={licence} />}

      {plate && (
        <div className="card">
          {!plate.found ? (
            <div className="verdict bad">Vehicle {plate.plateNumber} not found</div>
          ) : (
            <>
              <h2>
                <span className="mono">{plate.plateNumber}</span> · {plate.use} {plate.tintExempt && <span className="badge">police exempt</span>}
              </h2>
              <p>ቦሎ valid until {fmtDate(plate.boloValidUntil)} · next sanction step if violated: <strong>{plate.nextSanctionStep}</strong></p>
              {plate.tintPermit ? <VerificationResult r={plate.tintPermit} /> : <p><Badge value="NO PERMIT" /> Limits without permit apply: {Object.entries(plate.permittedVltWithoutPermit).map(([k, v]) => `${k.toLowerCase().replace('_', ' ')} ≥ ${v}%`).join(' · ')}</p>}
              {plate.recentViolations.length > 0 && (
                <p className="muted">Recent violations: {plate.recentViolations.map((v: any) => `${fmtDate(v.at)} step ${v.sanctionStep}`).join(', ')}</p>
              )}
            </>
          )}
        </div>
      )}

      {isOfficer && (
        <div className="card">
          <div className="card-head">
            <h2>Measure glass and record violation</h2>
            {!online && <span className="badge warn">offline — records are queued on this device</span>}
          </div>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const form = e.currentTarget;
              // Device id + capture time: the same record is stored once however many times it is synced.
              const body = stamp({
                plateNumber: f.plateNumber,
                driverLicenceNumber: f.driverLicenceNumber || undefined,
                readings: GLASS_POSITIONS.filter((pos) => f[pos]).map((pos) => ({ position: pos, measured: Number(f[pos]) })),
                meterSerial: f.meterSerial,
                place: f.place,
                notes: f.notes,
              });
              const queueIt = () => {
                setQueue(enqueue('/tint/violations', body));
                setViolation(null);
                form.reset();
              };
              if (!navigator.onLine) {
                queueIt();
                void act.run(async () => undefined, 'Saved on this device — it will be sent when the connection returns');
                return;
              }
              void act.run(async () => {
                try {
                  setViolation(await api('/tint/violations', { body }));
                  form.reset();
                } catch (err) {
                  if (!isNetworkError(err)) throw err;
                  queueIt();
                }
              });
            }}
          >
            <div className="row">
              <Field label={t('plate')}><input name="plateNumber" required /></Field>
              {GLASS_POSITIONS.map((pos) => <Field key={pos} label={`${pos.replace('_', ' ')} %`}><input name={pos} type="number" step="0.1" min={0} max={100} /></Field>)}
            </div>
            <div className="row">
              <Field label="Registered VLT meter">
                <select name="meterSerial" required>
                  <option value="">Select…</option>
                  {meters.map((m) => (
                    <option key={m.serialNumber} value={m.serialNumber} disabled={!m.active || new Date(m.calibrationValidUntil) < new Date()}>
                      {m.serialNumber} — calibrated until {fmtDate(m.calibrationValidUntil)}{!m.active ? ' (withdrawn)' : new Date(m.calibrationValidUntil) < new Date() ? ' (calibration expired)' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Place"><input name="place" required /></Field>
              <Field label="Notes"><input name="notes" /></Field>
              <Field label="Driver licence no. (adds penalty record)"><input name="driverLicenceNumber" /></Field>
            </div>
            {meters.length === 0 && <p className="muted">No registered meter for your unit — the police supervisor registers meters with their National Metrology Institute certificate.</p>}
            <button disabled={act.busy}>{online ? 'Record' : 'Save offline'}</button>
          </form>
          {violation && (
            <div className={`alert ${violation.violation ? 'bad' : 'ok'}`}>
              {violation.results.map((r: any) => `${r.position}: ${r.measured}% (min ${r.required}%) ${r.pass ? 'PASS' : 'FAIL'}`).join('\n')}
              {violation.violation ? `\nViolation recorded — sanction step ${violation.sanctionStep} of 3.` : '\nNo violation.'}
            </div>
          )}
        </div>
      )}

      {isOfficer && queue.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2><Icon name="wifiOff" /> Waiting to sync ({queue.length})</h2>
            <button className="secondary" disabled={!online || act.busy} onClick={() => void sync()}>Sync now</button>
          </div>
          <table>
            <thead><tr><th>Captured</th><th>Type</th><th>Record</th><th>Status</th><th /></tr></thead>
            <tbody>
              {queueRows.map((q) => (
                <tr key={q.clientRef}>
                  <td>{new Date(String(q.body.recordedAt ?? q.queuedAt)).toLocaleString()}</td>
                  <td>{q.path === '/tint/violations' ? 'Tint check' : 'Offence'}</td>
                  <td className="mono">{String(q.body.plateNumber ?? q.body.driver ?? '')} · {String(q.body.place ?? '')}</td>
                  <td>{q.lastError ? <span className="badge bad" title={q.lastError}>refused: {q.lastError.slice(0, 80)}</span> : <span className="badge warn">queued</span>}</td>
                  <td><button className="secondary" onClick={() => setQueue(discardQueued(q.clientRef))}>Discard</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {queuePager}
        </div>
      )}

      {hasRole(user, 'TRAFFIC_POLICE', 'POLICE_SUPERVISOR') && <PinCard />}
    </>
  );
}

/** Police app PIN (W9.1): set once after a full sign-in, then sign in with officer ID + PIN. */
function PinCard() {
  const act = useAction();
  return (
    <div className="card">
      <h2><Icon name="key" /> Police app PIN</h2>
      <p className="muted">After setting a PIN, choose “Police app sign-in” on the login page and use your officer ID and PIN. Sequences (123456) and repeated digits are refused.</p>
      <Feedback error={act.error} message={act.message} />
      <form
        onSubmit={(e) => {
          const f = formData(e);
          const form = e.currentTarget;
          void act.run(async () => {
            if (f.pin !== f.pin2) throw new Error('The two PINs do not match');
            await api('/auth/pin', { body: { officerId: f.officerId, pin: f.pin, currentPassword: f.currentPassword } });
            form.reset();
          }, 'PIN set — you can now use Police app sign-in');
        }}
      >
        <div className="row">
          <Field label="Officer ID"><input name="officerId" required minLength={3} placeholder="AA-POL-0001" /></Field>
          <Field label="New PIN (6 digits)"><input name="pin" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} required /></Field>
          <Field label="Repeat PIN"><input name="pin2" type="password" inputMode="numeric" pattern="\d{6}" maxLength={6} required /></Field>
          <Field label="Current password"><input name="currentPassword" type="password" required autoComplete="current-password" /></Field>
        </div>
        <button disabled={act.busy}>Set PIN</button>
      </form>
    </div>
  );
}
