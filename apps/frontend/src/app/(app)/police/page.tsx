'use client';

import { GLASS_POSITIONS } from '@dms/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { KeyCache, OfflineResult, loadKeyCache, saveKeyCache, verifyOffline } from '@/lib/offline';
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

      {hasRole(user, 'TRAFFIC_POLICE') && (
        <div className="card">
          <h2>Measure glass and record violation</h2>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              void act.run(async () =>
                setViolation(
                  await api('/tint/violations', {
                    body: {
                      plateNumber: f.plateNumber,
                      driverLicenceNumber: f.driverLicenceNumber || undefined,
                      readings: GLASS_POSITIONS.filter((pos) => f[pos]).map((pos) => ({ position: pos, measured: Number(f[pos]) })),
                      meterSerial: f.meterSerial,
                      meterCalibratedAt: f.meterCalibratedAt,
                      place: f.place,
                      notes: f.notes,
                    },
                  }),
                ),
              );
            }}
          >
            <div className="row">
              <Field label={t('plate')}><input name="plateNumber" required /></Field>
              {GLASS_POSITIONS.map((pos) => <Field key={pos} label={`${pos.replace('_', ' ')} %`}><input name={pos} type="number" step="0.1" min={0} max={100} /></Field>)}
            </div>
            <div className="row">
              <Field label="Meter serial"><input name="meterSerial" required /></Field>
              <Field label="Meter calibrated on"><input name="meterCalibratedAt" type="date" required /></Field>
              <Field label="Place"><input name="place" required /></Field>
              <Field label="Notes"><input name="notes" /></Field>
              <Field label="Driver licence no. (adds penalty record)"><input name="driverLicenceNumber" /></Field>
            </div>
            <button disabled={act.busy}>Record</button>
          </form>
          {violation && (
            <div className={`alert ${violation.violation ? 'bad' : 'ok'}`}>
              {violation.results.map((r: any) => `${r.position}: ${r.measured}% (min ${r.required}%) ${r.pass ? 'PASS' : 'FAIL'}`).join('\n')}
              {violation.violation ? `\nViolation recorded — sanction step ${violation.sanctionStep} of 3.` : '\nNo violation.'}
            </div>
          )}
        </div>
      )}
    </>
  );
}
