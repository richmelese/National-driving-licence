'use client';

import { EDUCATION_LABELS, EDUCATION_LEVELS, REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icons';
import { Feedback, Field, formData, useAction } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

interface Kyc {
  fullName: string;
  fullNameAm?: string;
  sex: 'MALE' | 'FEMALE';
  dateOfBirth: string;
  phone?: string;
  region?: string;
}
interface Verified {
  faydaToken: string;
  faydaLast4: string;
  identity: Kyc;
  existingDriver: { id: string; ndin: string; fullName: string } | null;
}

const groupFin = (v: string) => v.replace(/\D/g, '').slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 ');

/** Six single-digit boxes; paste of a whole code fills them all. */
function OtpBoxes({ value, onChange, onComplete, disabled }: { value: string; onChange: (v: string) => void; onComplete: (v: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => refs.current[0]?.focus(), []);
  const set = (v: string) => {
    const clean = v.replace(/\D/g, '').slice(0, 6);
    onChange(clean);
    if (clean.length === 6) onComplete(clean);
    refs.current[Math.min(clean.length, 5)]?.focus();
  };
  return (
    <div className="otp-boxes" onPaste={(e) => { e.preventDefault(); set(e.clipboardData.getData('text')); }}>
      {Array.from({ length: 6 }, (_, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={1}
          disabled={disabled}
          value={value[i] ?? ''}
          aria-label={`Digit ${i + 1}`}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '').slice(-1);
            if (!d) return;
            set((value.slice(0, i) + d + value.slice(i + 1)).slice(0, 6));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              const at = value[i] ? i : Math.max(0, i - 1);
              onChange(value.slice(0, at));
              refs.current[at]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}

/** Driver registration: Fayda number → one-time code to the holder's phone → identity filled from Fayda. */
export function RegisterDriver({ onRegistered }: { onRegistered: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const act = useAction();
  const [manual, setManual] = useState(false);
  const [fin, setFin] = useState('');
  const [otpTx, setOtpTx] = useState<{ transactionId: string; maskedPhone: string; expiresAt: number; devOtp?: string } | null>(null);
  const [otp, setOtp] = useState('');
  const [verified, setVerified] = useState<Verified | null>(null);
  const [created, setCreated] = useState<any>(null);
  const [now, setNow] = useState(Date.now());
  const digits = fin.replace(/\D/g, '');
  const finOk = digits.length === 16 || digits.length === 12;
  const step = verified ? 3 : otpTx ? 2 : 1;

  useEffect(() => {
    if (!otpTx) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [otpTx]);
  const left = otpTx ? Math.max(0, Math.round((otpTx.expiresAt - now) / 1000)) : 0;

  const reset = () => { setFin(''); setOtpTx(null); setOtp(''); setVerified(null); };

  const sendOtp = () =>
    void act.run(async () => {
      const r = await api<any>('/drivers/fayda/otp', { body: { faydaNumber: digits } });
      setOtp('');
      setOtpTx({ transactionId: r.transactionId, maskedPhone: r.maskedPhone, expiresAt: Date.now() + r.expiresInSeconds * 1000, devOtp: r.devOtp });
      return r;
    }, 'Code sent to the phone registered with Fayda');

  const verify = (code: string) =>
    void act.run(async () => {
      const r = await api<Verified>('/drivers/fayda/verify', { body: { transactionId: otpTx!.transactionId, otp: code } });
      setVerified(r);
      setOtpTx(null);
      return r;
    }, 'Identity verified by Fayda');

  return (
    <div className="card">
      <div className="card-head">
        <h2>Register a driver</h2>
        <label className="switch-line">
          <input type="checkbox" checked={manual} onChange={(e) => { setManual(e.target.checked); reset(); setCreated(null); }} />
          Manual identity exception (no Fayda)
        </label>
      </div>
      <Feedback error={act.error} message={act.message} />
      {created && (
        <div className="alert ok">
          <Icon name="checkCircle" size={18} /> Registered <b>{created.fullName}</b> — NDIN <b className="mono">{created.ndin}</b>.{' '}
          <Link href={`/drivers/${created.id}`}>Open the record →</Link>
          {created.possibleDuplicates?.length > 0 && <div>Possible duplicates with the same name and date of birth: {created.possibleDuplicates.map((d: any) => d.ndin).join(', ')}</div>}
        </div>
      )}

      {!manual && (
        <>
          <ol className="stepper">
            {['Fayda number', 'One-time code', 'Confirm & register'].map((s, i) => (
              <li key={s} className={step > i + 1 ? 'done' : step === i + 1 ? 'on' : ''}><span>{step > i + 1 ? '✓' : i + 1}</span>{s}</li>
            ))}
          </ol>

          {step === 1 && (
            <form className="fayda-step" onSubmit={(e) => { e.preventDefault(); if (finOk) sendOtp(); }}>
              <Field label="Fayda number (16 digits as printed on the card, or 12-digit FIN)">
                <input value={groupFin(fin)} onChange={(e) => setFin(e.target.value)} inputMode="numeric" className="mono fin-input" placeholder="0000 0000 0000 0000" autoComplete="off" required />
              </Field>
              <button disabled={act.busy || !finOk}><Icon name="shield" size={16} /> Verify with Fayda</button>
              <p className="muted">Fayda sends a one-time code to the phone number registered with this ID. The person enters or reads out the code to approve sharing their data.</p>
            </form>
          )}

          {step === 2 && otpTx && (
            <div className="fayda-step">
              <p>A 6-digit code was sent to <b className="mono">{otpTx.maskedPhone}</b> for Fayda number <span className="mono">•••• {digits.slice(-4)}</span>.</p>
              <OtpBoxes value={otp} onChange={setOtp} onComplete={verify} disabled={act.busy || left === 0} />
              <div className="row" style={{ alignItems: 'center', marginTop: 12 }}>
                <button disabled={act.busy || otp.length !== 6 || left === 0} onClick={() => verify(otp)}>Verify code</button>
                <button className="secondary" disabled={act.busy || left > 240} onClick={sendOtp}>Resend code</button>
                <button className="secondary" onClick={reset}>Change number</button>
                <span className={left < 60 ? 'text-bad' : 'muted'}>{left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Code expired — resend'}</span>
              </div>
              {otpTx.devOtp && <div className="alert" style={{ marginTop: 12 }}><Icon name="info" size={16} /> Development (Fayda mock): the code is <b className="mono">{otpTx.devOtp}</b>. In production it only reaches the holder&apos;s phone.</div>}
            </div>
          )}

          {step === 3 && verified && (
            verified.existingDriver ? (
              <div className="alert bad">
                This person is already registered: <b>{verified.existingDriver.fullName}</b>, NDIN <b className="mono">{verified.existingDriver.ndin}</b>.{' '}
                <Link href={`/drivers/${verified.existingDriver.id}`}>Open the existing record →</Link>{' '}
                <button className="secondary" onClick={reset} style={{ marginLeft: 8 }}>Register someone else</button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  const f = formData(e);
                  void act.run(async () => {
                    const d = await api('/drivers', { body: { identityVerification: 'FAYDA', faydaToken: verified.faydaToken, alternatePhone: f.alternatePhone || undefined, email: f.email || undefined, educationLevel: f.educationLevel || undefined } });
                    setCreated(d);
                    reset();
                    onRegistered();
                    return d;
                  }, 'Driver registered');
                }}
              >
                <div className="kyc-card">
                  <div className="kyc-head">
                    <span className="kyc-badge"><Icon name="checkCircle" size={16} /> Verified by Fayda</span>
                    <span className="muted mono">FIN •••• {verified.faydaLast4}</span>
                  </div>
                  <div className="kyc-grid">
                    <div><label>{t('fullName')}</label><b>{verified.identity.fullName}</b></div>
                    <div><label>ሙሉ ስም</label><b>{verified.identity.fullNameAm ?? '—'}</b></div>
                    <div><label>Sex</label><b>{verified.identity.sex === 'MALE' ? 'Male' : 'Female'}</b></div>
                    <div><label>{t('dateOfBirth')}</label><b>{fmtDate(verified.identity.dateOfBirth)}</b></div>
                    <div><label>Phone (from Fayda)</label><b className="mono">{verified.identity.phone ?? '—'}</b></div>
                    <div><label>{t('region')}</label><b>{verified.identity.region ?? '—'}</b></div>
                  </div>
                  <p className="muted" style={{ margin: '10px 0 0', fontSize: 12 }}>These fields come from Fayda and cannot be edited here. Corrections are made at Fayda.</p>
                </div>
                <div className="row">
                  <Field label="Alternative phone (optional)"><input name="alternatePhone" type="tel" placeholder="+251 9.. or 09.." pattern="\+?[\d\s\-]{9,16}" /></Field>
                  <Field label="E-mail for notifications (optional)"><input name="email" type="email" placeholder="name@example.com" autoComplete="off" /></Field>
                  <Field label="Education (Annex 1 minimum applies)">
                    <select name="educationLevel" defaultValue="">
                      <option value="">— not recorded —</option>
                      {EDUCATION_LEVELS.map((l) => <option key={l} value={l}>{EDUCATION_LABELS[l]}</option>)}
                    </select>
                  </Field>
                </div>
                <div className="row">
                  <button disabled={act.busy}>Register driver</button>
                  <button type="button" className="secondary" onClick={reset}>Cancel</button>
                </div>
              </form>
            )
          )}
        </>
      )}

      {manual && (
        <form
          onSubmit={(e) => {
            const f = formData(e);
            const form = e.currentTarget;
            for (const k of Object.keys(f)) if (f[k] === '') delete f[k];
            void act.run(async () => {
              const d = await api('/drivers', { body: { ...f, identityVerification: 'MANUAL_EXCEPTION' } });
              setCreated(d);
              form.reset();
              onRegistered();
              return d;
            }, 'Driver registered');
          }}
        >
          <div className="alert"><Icon name="info" size={16} /> For foreign residents and diplomats without Fayda. Only licensing or screening officers may record this, and it is reported as a manual identity.</div>
          <div className="row">
            <Field label="Passport / diplomatic ID"><input name="alternateIdNumber" required /></Field>
            <Field label={t('fullName')}><input name="fullName" required /></Field>
            <Field label="ሙሉ ስም (Amharic)"><input name="fullNameAm" /></Field>
          </div>
          <div className="row">
            <Field label={t('dateOfBirth')}><input name="dateOfBirth" type="date" required /></Field>
            <Field label="Sex"><select name="sex" required><option value="MALE">Male</option><option value="FEMALE">Female</option></select></Field>
            <Field label="Phone"><input name="phone" type="tel" /></Field>
            <Field label="Alternative phone"><input name="alternatePhone" type="tel" /></Field>
            <Field label="E-mail (optional)"><input name="email" type="email" /></Field>
          </div>
          <div className="row">
            <Field label={t('region')}><select name="region" defaultValue={user?.region ?? ''}><option value="">—</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            <Field label="Education (Annex 1 minimum applies)">
              <select name="educationLevel" defaultValue=""><option value="">— not recorded —</option>{EDUCATION_LEVELS.map((l) => <option key={l} value={l}>{EDUCATION_LABELS[l]}</option>)}</select>
            </Field>
          </div>
          <button disabled={act.busy}>{t('submit')}</button>
        </form>
      )}
    </div>
  );
}
