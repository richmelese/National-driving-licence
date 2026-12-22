'use client';

import { ReactNode, useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

const TONE: Record<string, 'ok' | 'warn' | 'bad' | ''> = {
  ACTIVE: 'ok',
  VERIFIED: 'ok',
  APPROVED: 'ok',
  SENT: 'ok',
  FAILED: 'bad',
  LOCKED: 'bad',
  CONVERTED: 'ok',
  SUSPENDED: 'warn',
  PENDING: 'warn',
  SUSPICIOUS: 'warn',
  AWAITING_MEDICAL_BOARD: 'warn',
  PENDING_SCREENING: 'warn',
  RETURNED_FOR_CORRECTION: 'warn',
  PENDING_REVIEW: 'warn',
  PENDING_DECISION: 'warn',
  AWAITING_PAYMENT: '',
  AWAITING_MEASUREMENT: '',
  REVOKED: 'bad',
  REJECTED: 'bad',
  EXPIRED: 'bad',
  TERMINATED: 'bad',
  FORGED: 'bad',
  VALID: 'ok',
  PRINTED: 'ok',
  COLLECTED: 'ok',
  CARD_REPLACED: 'bad',
  INVALID_SIGNATURE: 'bad',
  REVOKED_KEY: 'bad',
  NOT_FOUND: 'bad',
};

export function Badge({ value }: { value?: string | null }) {
  if (!value) return null;
  return <span className={`badge ${TONE[value] ?? ''}`}>{value.replaceAll('_', ' ')}</span>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.details.join('\n') : error instanceof Error ? error.message : String(error);
  const network = error instanceof ApiError && error.code === 'NETWORK';
  return (
    <div className="alert bad" style={network ? { alignItems: 'center' } : undefined}>
      <span style={{ flex: 1 }}>{msg}</span>
      {network && (
        <button type="button" className="secondary" style={{ padding: '6px 14px' }} onClick={() => window.location.reload()}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
    </div>
  );
}

/** Loads data from the API and exposes a reload function. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(() => {
    if (!path) return;
    setLoading(true);
    api<T>(path)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, [path]);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

/** Wraps a form submission with busy / error / success state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const r = await fn();
      if (success) setMessage(success);
      return r;
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, message, run };
}

export function Feedback({ error, message }: { error: unknown; message: string | null }) {
  return (
    <>
      <ErrorBox error={error} />
      {message && <div className="alert ok">{message}</div>}
    </>
  );
}

/** Reads a form into a plain object; empty strings are dropped. */
export function formData(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const out: Record<string, string> = {};
  new FormData(e.currentTarget).forEach((v, k) => {
    if (typeof v === 'string' && v.trim() !== '') out[k] = v.trim();
  });
  return out;
}
