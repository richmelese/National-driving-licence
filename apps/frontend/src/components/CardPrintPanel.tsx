'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from './Icons';
import { Modal } from './Modal';
import { Field, useApi } from './ui';
import { api, ApiError, apiBlob, errorCode, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import {
  cardErrorMessage,
  COLLECTOR_ID_METHODS,
  DRIVER_FIXABLE,
  missingLabel,
  NOTE_REQUIRED,
  REPRINT_REASON_LABEL,
  REPRINT_REASONS,
  ReprintReason,
  showPdf,
  ui,
} from '@/lib/card-print';
import { useI18n } from '@/lib/i18n';

interface Readiness {
  ready: boolean;
  missing: string[];
}

/** Error / success line for the card actions, with the friendly CARD_* wording. */
function CardAlert({ error, message, lang, extra }: { error: unknown; message: string | null; lang: string; extra?: React.ReactNode }) {
  return (
    <>
      {!!error && (
        <div className="alert bad" role="alert">
          <Icon name="alert" size={18} />
          <div>
            {cardErrorMessage(error, lang)}
            {extra}
          </div>
        </div>
      )}
      {message && (
        <div className="alert ok" role="status">
          <Icon name="checkCircle" size={18} /> {message}
        </div>
      )}
    </>
  );
}

/**
 * Physical card printing for one licence application (L3), and the supervisor reprint override.
 * The server issues the card PDF and takes the one-time print lock in the same request, so a
 * successful print uses the card up. The server enforces every rule; this keeps the UI honest.
 */
export function CardPrintPanel({ a, reload }: { a: any; reload: () => void }) {
  const { user } = useAuth();
  const { lang } = useI18n();
  const printer = hasRole(user, 'CARD_PRINTER');
  const reprinter = hasRole(user, 'LICENSING_APPROVER', 'REGIONAL_SUPERVISOR');
  const approved = a.status === 'APPROVED';
  const printed = a.status === 'PRINTED';
  const readiness = useApi<Readiness>(printer && approved ? `/applications/${a.id}/card/readiness` : null);
  // A server without the readiness check (404) does not block printing: the print call still checks.
  const readinessUnknown = readiness.error instanceof ApiError && readiness.error.status === 404;
  const missing = readiness.data?.missing ?? [];
  const ready = readinessUnknown || !!readiness.data?.ready;

  const [busy, setBusy] = useState<'' | 'print' | 'preview' | 'reprint' | 'handover'>('');
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [serial, setSerial] = useState('');
  const [printerId, setPrinterId] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [reprintOpen, setReprintOpen] = useState(false);

  if (!(printer && (approved || printed)) && !(reprinter && printed)) return null;

  const begin = (what: typeof busy) => {
    setBusy(what);
    setError(null);
    setMessage(null);
  };

  const preview = () => {
    // Opened inside the click so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    begin('preview');
    apiBlob(`/applications/${a.id}/card/preview`)
      .then(({ blob }) => showPdf(blob, tab, `${a.applicationNumber}-specimen.pdf`))
      .catch((e) => {
        tab?.close();
        setError(e);
      })
      .finally(() => setBusy(''));
  };

  const print = () => {
    setConfirm(false);
    const tab = window.open('', '_blank');
    begin('print');
    apiBlob(`/applications/${a.id}/print`, { method: 'POST', body: { cardSerial: serial.trim(), ...(printerId.trim() ? { printerId: printerId.trim() } : {}) } })
      .then(({ blob, headers }) => {
        const s = headers.get('X-Card-Serial') ?? serial.trim();
        const v = headers.get('X-Card-Version');
        if (blob.type.includes('pdf')) showPdf(blob, tab, `${a.applicationNumber}-${s}.pdf`);
        else tab?.close(); // an older server records the print without returning the card PDF
        setMessage(`Card ${s}${v ? ` (version ${v})` : ''} printed and recorded. The holder is told by SMS that the card is ready for collection.`);
        setSerial('');
        reload();
      })
      .catch((e) => {
        tab?.close();
        setError(e);
        readiness.reload();
      })
      .finally(() => setBusy(''));
  };

  const serialOk = /^[A-Za-z0-9-]{4,40}$/.test(serial.trim());
  const printedLine = a.printedAt ? `Printed ${fmtDate(a.printedAt)} · ${ui('limitReached', lang)}` : null;
  const stale = errorCode(error) === 'CARD_VERSION_STALE';

  return (
    <div className="card cp-panel">
      <div className="cp-head">
        <div className="cp-ico"><Icon name="card" size={22} /></div>
        <div className="grow">
          <h2 style={{ margin: 0 }}>{ui('title', lang)}</h2>
          <div className="muted" style={{ fontSize: 13 }}>
            {approved ? 'Not printed yet. A card can be printed only once.' : printedLine ?? 'Printed'}
            {a.cardSerial && <> · serial <span className="mono">{a.cardSerial}</span></>}
            {a.cardVersion && <> · card v{a.cardVersion}</>}
            {a.printCount > 1 && <> · printed {a.printCount}×</>}
          </div>
        </div>
        {printer && (
          <button type="button" className="secondary" onClick={preview} disabled={!!busy}>
            <Icon name="scan" size={16} /> {busy === 'preview' ? 'Opening…' : 'Preview specimen'}
          </button>
        )}
      </div>

      <CardAlert
        error={error}
        message={message}
        lang={lang}
        extra={
          stale && (
            <div style={{ marginTop: 6 }}>
              {reprinter ? (
                <button type="button" className="secondary" onClick={() => setReprintOpen(true)}>{ui('authoriseReprint', lang)}</button>
              ) : (
                <>Ask a licensing approver or regional supervisor to authorise the reprint from this page.</>
              )}
            </div>
          )
        }
      />

      {printer && approved && (
        <>
          {readiness.loading && !readiness.data && <p className="muted">Checking the card details…</p>}
          {!readinessUnknown && readiness.data && !readiness.data.ready && (
            <div className="alert warn cp-missing">
              <Icon name="alert" size={18} />
              <div>
                <strong>Complete these details before printing:</strong>
                <ul>
                  {missing.map((f) => <li key={f}>{missingLabel(f, lang)}</li>)}
                </ul>
                {missing.some((f) => DRIVER_FIXABLE.includes(f)) && a.driver && (
                  <Link href={`/drivers/${a.driver.id}#card-capture`}>Open the driver record to capture the photo and signature →</Link>
                )}
              </div>
            </div>
          )}
          {readiness.data?.ready && (
            <div className="alert ok"><Icon name="checkCircle" size={18} /> All card details are complete: photo, signature, names, date of birth, sex, NDIN and an active category.</div>
          )}
          <div className="row">
            <Field label="Card stock serial (printed on the blank card)">
              <input value={serial} onChange={(e) => setSerial(e.target.value.toUpperCase())} placeholder="e.g. ETH-DL-000123" className="mono" autoComplete="off" />
            </Field>
            <Field label="Printer / workstation (optional)">
              <input value={printerId} onChange={(e) => setPrinterId(e.target.value)} placeholder="e.g. AA-PRN-02" />
            </Field>
            <div className="field" style={{ flex: 0 }}>
              <button type="button" disabled={!!busy || !ready || !serialOk} onClick={() => setConfirm(true)} title={!ready ? 'The card details are incomplete' : !serialOk ? 'Enter the card stock serial (4–40 letters, digits or -)' : ''}>
                <Icon name="card" size={16} /> {busy === 'print' ? ui('generating', lang) : 'Print card (one time)'}
              </button>
            </div>
          </div>
        </>
      )}

      {printed && (
        <div className="row" style={{ gap: 8 }}>
          {printer && (
            <button type="button" disabled>
              <Icon name="check" size={16} /> {printedLine ?? 'Printed'}
            </button>
          )}
          {reprinter && (
            <button type="button" className="secondary" onClick={() => setReprintOpen(true)} disabled={!!busy}>
              <Icon name="history" size={16} /> {ui('authoriseReprint', lang)}
            </button>
          )}
        </div>
      )}

      {printer && printed && <Handover a={a} reload={reload} reprinter={reprinter} onReprint={() => setReprintOpen(true)} />}

      {confirm && (
        <Modal
          title={ui('confirmTitle', lang)}
          onClose={() => setConfirm(false)}
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setConfirm(false)}>Cancel</button>
              <button type="button" onClick={print}><Icon name="card" size={16} /> Generate &amp; print</button>
            </>
          }
        >
          <p>
            Card stock <strong className="mono">{serial.trim()}</strong> for <strong>{a.driver?.fullName}</strong>.
          </p>
          <div className="alert warn">
            <Icon name="alert" size={18} />
            <span>This card can be printed only once. Print at actual size (100%) on CR80 card stock. A reprint needs supervisor authorisation.</span>
          </div>
          <p className="muted" style={{ fontSize: 13 }}>The PDF opens in a new tab. If your browser blocks it, it is downloaded instead.</p>
        </Modal>
      )}

      {reprintOpen && (
        <ReprintDialog
          a={a}
          lang={lang}
          onClose={() => setReprintOpen(false)}
          onDone={(msg) => {
            setReprintOpen(false);
            setError(null);
            setMessage(msg);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ReprintDialog({ a, lang, onClose, onDone }: { a: any; lang: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [reason, setReason] = useState<ReprintReason | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const noteRequired = reason !== '' && NOTE_REQUIRED.includes(reason);
  const noteOk = !noteRequired || (note.trim().length >= 3 && note.trim().length <= 500);
  const submit = () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    api<any>(`/applications/${a.id}/reprint-override`, { body: { reasonCode: reason, ...(note.trim() ? { note: note.trim() } : {}) } })
      .then((r) => onDone(`Reprint authorised. Card ${r?.oldSerial ?? a.cardSerial ?? ''} is cancelled; the new card is version ${r?.newCardVersion ?? '—'}. The application is back in the print queue.`))
      .catch(setError)
      .finally(() => setBusy(false));
  };
  return (
    <Modal
      title="Supervisor reprint authorisation"
      tone="bad"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="danger" disabled={!reason || !noteOk || busy} onClick={submit}>
            {busy ? 'Authorising…' : ui('authoriseReprint', lang)}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        The printed card <span className="mono">{a.cardSerial}</span> (version {a.cardVersion ?? '—'}) is cancelled and its QR stops verifying. A new card version is issued and the
        application returns to the print queue for one more print. This decision is recorded in the audit trail.
      </p>
      {!!error && <div className="alert bad"><Icon name="alert" size={18} /> {cardErrorMessage(error, lang)}</div>}
      <Field label={`${ui('reason', lang)} *`}>
        <select value={reason} onChange={(e) => setReason(e.target.value as ReprintReason)}>
          <option value="">{ui('reasonPlaceholder', lang)}</option>
          {REPRINT_REASONS.map((r) => (
            <option key={r} value={r}>{lang === 'am' && REPRINT_REASON_LABEL[r].am ? REPRINT_REASON_LABEL[r].am : REPRINT_REASON_LABEL[r].en}</option>
          ))}
        </select>
      </Field>
      <Field label={`${ui('note', lang)}${noteRequired ? ' *' : ' (optional)'}`}>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
      </Field>
      {noteRequired && !noteOk && <p className="text-bad" style={{ fontSize: 12.5, marginTop: -8 }}>Describe what happened (3–500 characters).</p>}
    </Modal>
  );
}

function Handover({ a, reload, reprinter, onReprint }: { a: any; reload: () => void; reprinter: boolean; onReprint: () => void }) {
  const { lang } = useI18n();
  const [idok, setIdok] = useState(false);
  const [method, setMethod] = useState<string>('FAYDA');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stale = errorCode(error) === 'CARD_VERSION_STALE';
  return (
    <div className="cp-handover">
      <h3><Icon name="user" size={16} /> Hand over the card</h3>
      <CardAlert
        error={error}
        message={message}
        lang={lang}
        extra={
          stale && (
            <div style={{ marginTop: 6 }}>
              {reprinter ? <button type="button" className="secondary" onClick={onReprint}>{ui('authoriseReprint', lang)}</button> : <>Keep the card and ask a licensing approver or regional supervisor to authorise a reprint on this page.</>}
            </div>
          )
        }
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          setMessage(null);
          api(`/applications/${a.id}/handover`, { body: { identityConfirmed: idok, collectorIdMethod: method, ...(note.trim() ? { note: note.trim() } : {}) } })
            .then(() => {
              setMessage('Card handed over.');
              reload();
            })
            .catch(setError)
            .finally(() => setBusy(false));
        }}
      >
        <div className="row">
          <Field label="Collector's identity document">
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {COLLECTOR_ID_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </Field>
          <Field label={method === 'OTHER' ? 'Note (which document) *' : 'Note'}>
            <input value={note} onChange={(e) => setNote(e.target.value)} required={method === 'OTHER'} />
          </Field>
        </div>
        <label className="switch-line" style={{ marginBottom: 12 }}>
          <input type="checkbox" checked={idok} onChange={(e) => setIdok(e.target.checked)} /> I checked the collector&apos;s identity document against the record
        </label>
        <div>
          <button disabled={busy || !idok}>{busy ? 'Recording…' : `Hand over card ${a.cardSerial ?? ''}`}</button>
        </div>
      </form>
    </div>
  );
}
