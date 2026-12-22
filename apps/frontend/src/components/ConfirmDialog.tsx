'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon, IconName } from './Icons';

/**
 * App-wide replacement for window.confirm / alert / prompt.
 *
 *   if (!(await confirmDialog('Cancel this application?'))) return;
 *   await alertDialog('The passwords do not match', { tone: 'warn' });
 *   const reason = await promptDialog('Reason for rejection', { minLength: 3 });   // null when cancelled
 *
 * A message such as "Revoke key X? Every QR code … cannot be undone." is split at the first "?":
 * the question becomes the title and the rest the explanation. Tone and button label are inferred
 * from the opening verb (Revoke, Delete, Cancel… → danger) unless given.
 */
export type DialogTone = 'danger' | 'warn' | 'info' | 'ok';

export type DialogOptions = {
  title?: string;
  /** Extra explanation under the title (used instead of the text after the first "?"). */
  detail?: string;
  tone?: DialogTone;
  confirmLabel?: string;
  cancelLabel?: string;
};

export type PromptOptions = DialogOptions & {
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  /** Minimum length once trimmed; 0 allows an empty answer. Default 1. */
  minLength?: number;
  multiline?: boolean;
};

type Kind = 'confirm' | 'alert' | 'prompt';
type Request = {
  id: number;
  kind: Kind;
  title: string;
  detail?: string;
  tone: DialogTone;
  confirmLabel: string;
  cancelLabel: string;
  input?: { label?: string; placeholder?: string; defaultValue?: string; minLength: number; multiline: boolean };
  resolve: (v: boolean | string | null) => void;
};

let queue: Request[] = [];
let notify: ((q: Request[]) => void) | null = null;
let seq = 0;

const DANGER = /^(revoke|delete|remove|cancel|merge|mark as forged|suspend|deactivate|retire|close|reject|terminate|discard)\b/i;
const WARN = /^(rotate|record|send|approve|open|submit|lock)\b/i;

function split(message: string, o: DialogOptions) {
  if (o.title) return { title: o.title, detail: o.detail ?? (message !== o.title ? message : undefined) };
  const i = message.indexOf('?');
  if (i > 0 && i < message.length - 1) return { title: message.slice(0, i + 1).trim(), detail: o.detail ?? message.slice(i + 1).trim() };
  return { title: message, detail: o.detail };
}

function infer(kind: Kind, title: string, o: DialogOptions): { tone: DialogTone; confirmLabel: string } {
  const verb = title.match(/^[A-Za-z]+(?: as [a-z]+)?/)?.[0] ?? '';
  const tone = o.tone ?? (kind === 'alert' ? 'info' : DANGER.test(title) || /cannot be undone/i.test(o.detail ?? '') ? 'danger' : WARN.test(title) ? 'warn' : 'info');
  const confirmLabel = o.confirmLabel ?? (kind === 'alert' ? 'OK' : kind === 'prompt' ? 'Continue' : verb ? `Yes, ${verb.toLowerCase()}` : 'Confirm');
  return { tone, confirmLabel };
}

function open(kind: Kind, message: string, o: PromptOptions = {}): Promise<boolean | string | null> {
  // No host mounted (should not happen inside the app): fall back to the browser dialogs.
  if (!notify) {
    if (kind === 'alert') { window.alert(message); return Promise.resolve(true); }
    if (kind === 'prompt') return Promise.resolve(window.prompt(message, o.defaultValue ?? ''));
    return Promise.resolve(window.confirm(message));
  }
  const { title, detail } = split(message, o);
  const { tone, confirmLabel } = infer(kind, title, { ...o, detail });
  return new Promise((resolve) => {
    queue = [
      ...queue,
      {
        id: ++seq,
        kind,
        title,
        detail,
        tone,
        confirmLabel,
        cancelLabel: o.cancelLabel ?? (kind === 'alert' ? '' : 'Go back'),
        input: kind === 'prompt' ? { label: o.label, placeholder: o.placeholder, defaultValue: o.defaultValue, minLength: o.minLength ?? 1, multiline: o.multiline ?? true } : undefined,
        resolve,
      },
    ];
    notify?.(queue);
  });
}

export const confirmDialog = (message: string, o?: DialogOptions) => open('confirm', message, o) as Promise<boolean>;
export const alertDialog = (message: string, o?: DialogOptions) => open('alert', message, o).then(() => undefined);
export const promptDialog = (message: string, o?: PromptOptions) => open('prompt', message, o) as Promise<string | null>;

const ICON: Record<DialogTone, IconName> = { danger: 'alert', warn: 'info', info: 'info', ok: 'checkCircle' };

/** Mounted once in Providers; shows queued dialogs one at a time. */
export function DialogHost() {
  const [items, setItems] = useState<Request[]>([]);
  useEffect(() => {
    notify = (q) => setItems([...q]);
    return () => {
      notify = null;
    };
  }, []);
  const cur = items[0];
  if (!cur) return null;
  const done = (v: boolean | string | null) => {
    queue = queue.filter((r) => r.id !== cur.id);
    setItems([...queue]);
    cur.resolve(v);
  };
  return <DialogView key={cur.id} req={cur} done={done} />;
}

function DialogView({ req, done }: { req: Request; done: (v: boolean | string | null) => void }) {
  const [value, setValue] = useState(req.input?.defaultValue ?? '');
  const [closing, setClosing] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const tooShort = !!req.input && value.trim().length < req.input.minLength;

  const finish = (v: boolean | string | null) => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(() => done(v), 140);
  };
  const cancel = () => finish(req.kind === 'prompt' ? null : req.kind === 'alert' ? true : false);
  const accept = () => {
    if (req.kind === 'prompt') {
      if (tooShort) return inputRef.current?.focus();
      return finish(value.trim());
    }
    finish(true);
  };

  useEffect(() => {
    // Focus: the input for prompts, "Go back" for destructive actions, otherwise the main button.
    (req.input ? inputRef.current : req.tone === 'danger' && req.kind === 'confirm' ? cancelRef.current : okRef.current)?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`cdlg-scrim${closing ? ' out' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <div
        className={`cdlg ${req.tone}`}
        role={req.kind === 'alert' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`cdlg-t-${req.id}`}
        aria-describedby={req.detail ? `cdlg-d-${req.id}` : undefined}
      >
        <div className="cdlg-glow" aria-hidden />
        <button type="button" className="cdlg-x" onClick={cancel} aria-label="Close">
          <Icon name="x" size={16} />
        </button>
        <div className="cdlg-icon" aria-hidden>
          <span />
          <Icon name={ICON[req.tone]} size={26} />
        </div>
        <h2 id={`cdlg-t-${req.id}`}>{req.title}</h2>
        {req.detail && (
          <p id={`cdlg-d-${req.id}`} className="cdlg-detail">
            {req.detail}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            accept();
          }}
        >
          {req.input && (
            <label className="cdlg-field">
              {req.input.label && <span>{req.input.label}</span>}
              {req.input.multiline ? (
                <textarea
                  ref={inputRef}
                  rows={3}
                  value={value}
                  placeholder={req.input.placeholder}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); accept(); }
                  }}
                />
              ) : (
                <input ref={inputRef} value={value} placeholder={req.input.placeholder} onChange={(e) => setValue(e.target.value)} />
              )}
              {req.input.minLength > 1 && (
                <small className={tooShort && value ? 'bad' : ''}>At least {req.input.minLength} characters.</small>
              )}
            </label>
          )}
          <div className="cdlg-actions">
            {req.cancelLabel && (
              <button type="button" ref={cancelRef} className="cdlg-btn ghost" onClick={cancel}>
                {req.cancelLabel}
              </button>
            )}
            <button type="submit" ref={okRef} className={`cdlg-btn main ${req.tone}`} disabled={tooShort}>
              {req.tone === 'danger' && req.kind !== 'alert' && <Icon name="alert" size={16} />}
              {req.confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
