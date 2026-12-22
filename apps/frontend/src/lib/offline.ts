'use client';

/**
 * Offline credential verification (§5.6 — police must be able to check a QR without connectivity).
 * The public keys from GET /credentials/keys are cached in localStorage; a QR token
 * `base64url(payload).signature` is verified locally with WebCrypto Ed25519.
 * Retired (revoked) keys are cached too so that tokens signed with them are rejected explicitly.
 */

const STORE = 'dms.keys';

export interface CachedKey { kid: string; pem: string; retired: boolean; active: boolean }
export interface KeyCache { fetchedAt: string; active: string; keys: CachedKey[] }

export interface OfflineResult {
  valid: boolean;
  reason: string;
  kind?: 'DL' | 'TP';
  reference?: string;
  issuedAt?: Date;
  expiresAt?: Date;
  kid?: string;
}

export function loadKeyCache(): KeyCache | null {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? (JSON.parse(raw) as KeyCache) : null;
  } catch {
    return null;
  }
}

export function saveKeyCache(data: { active: string; keys: CachedKey[] }): KeyCache {
  const cache = { fetchedAt: new Date().toISOString(), ...data };
  localStorage.setItem(STORE, JSON.stringify(cache));
  return cache;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pemToBytes(pem: string): Uint8Array<ArrayBuffer> {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Accepts a bare token or the full verification URL printed in the QR (…?t=<token>). */
export function extractToken(input: string): string {
  const s = input.trim();
  try {
    const u = new URL(s);
    const t = u.searchParams.get('t');
    if (t) return t;
  } catch {
    /* not a URL */
  }
  return s;
}

export async function verifyOffline(input: string, cache: KeyCache): Promise<OfflineResult> {
  const token = extractToken(input);
  const [body, sig] = token.split('.');
  if (!body || !sig) return { valid: false, reason: 'Not a credential QR code' };
  let payload: { k: 'DL' | 'TP'; r: string; iat: number; exp: number; kid?: string };
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(body)));
  } catch {
    return { valid: false, reason: 'Unreadable QR content' };
  }
  const base = {
    kind: payload.k,
    reference: payload.r,
    issuedAt: new Date(payload.iat * 1000),
    expiresAt: new Date(payload.exp * 1000),
    kid: payload.kid,
  };
  const candidates = payload.kid ? cache.keys.filter((k) => k.kid === payload.kid) : cache.keys;
  if (candidates.length === 0) return { ...base, valid: false, reason: 'Signing key unknown on this device — refresh the key cache when online' };
  if (candidates.every((k) => k.retired)) return { ...base, valid: false, reason: 'Signed with a revoked key — the holder must obtain a re-issued credential' };

  if (!globalThis.crypto?.subtle) return { ...base, valid: false, reason: 'This browser does not support offline signature checks' };
  let ok = false;
  for (const k of candidates.filter((c) => !c.retired)) {
    try {
      const key = await crypto.subtle.importKey('spki', pemToBytes(k.pem), { name: 'Ed25519' }, false, ['verify']);
      if (await crypto.subtle.verify({ name: 'Ed25519' }, key, b64urlToBytes(sig), new TextEncoder().encode(body))) {
        ok = true;
        break;
      }
    } catch {
      return { ...base, valid: false, reason: 'This browser does not support Ed25519 — use the online check' };
    }
  }
  if (!ok) return { ...base, valid: false, reason: 'Signature invalid — possible forgery' };
  if (payload.exp * 1000 < Date.now()) return { ...base, valid: false, reason: 'Credential QR has expired' };
  return {
    ...base,
    valid: true,
    reason: 'Authentic credential. Offline check confirms authenticity and expiry only — suspension or revocation after issue needs the online check.',
  };
}

// ─────────── Offline capture queue (W9.2) ───────────
// Violations and offences recorded without signal are kept on the device with a client-generated
// UUID (`clientRef`) and the capture time (`recordedAt`). The server stores each clientRef once, so a
// record synced twice (e.g. the connection dropped after the server saved it) is never duplicated.

const QUEUE = 'dms.offlineQueue';

export type QueuePath = '/tint/violations' | '/penalties';

export interface QueuedRecord {
  clientRef: string;
  path: QueuePath;
  body: Record<string, unknown>;
  queuedAt: string;
  /** Set when the server refused the record (it stays until the officer discards it). */
  lastError?: string;
}

export function newClientRef(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function loadQueue(): QueuedRecord[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as QueuedRecord[];
  } catch {
    return [];
  }
}

function saveQueue(q: QueuedRecord[]) {
  localStorage.setItem(QUEUE, JSON.stringify(q));
}

/** Adds clientRef and recordedAt to a record so it can be sent now or later with the same identity. */
export function stamp(body: Record<string, unknown>): Record<string, unknown> & { clientRef: string; recordedAt: string } {
  return { ...body, clientRef: newClientRef(), recordedAt: new Date().toISOString() };
}

export function enqueue(path: QueuePath, stamped: Record<string, unknown> & { clientRef: string }): QueuedRecord[] {
  const q = loadQueue().filter((r) => r.clientRef !== stamped.clientRef);
  q.push({ clientRef: stamped.clientRef, path, body: stamped, queuedAt: new Date().toISOString() });
  saveQueue(q);
  return q;
}

export function discardQueued(clientRef: string): QueuedRecord[] {
  const q = loadQueue().filter((r) => r.clientRef !== clientRef);
  saveQueue(q);
  return q;
}

/** True for a failure caused by having no connection (as opposed to the server refusing the record). */
export function isNetworkError(e: unknown): boolean {
  // api() reports an unreachable server as an error with code NETWORK (raw fetch failures are TypeErrors).
  const code = (e as { code?: unknown } | null)?.code;
  return e instanceof TypeError || code === 'NETWORK' || (typeof navigator !== 'undefined' && !navigator.onLine);
}

/**
 * Sends queued records in capture order. Records the server accepts (or already had) leave the
 * queue; refused records stay with the reason; a network failure stops the run.
 */
export async function syncQueue(send: (path: QueuePath, body: Record<string, unknown>) => Promise<unknown>) {
  let synced = 0;
  let refused = 0;
  for (const r of loadQueue()) {
    try {
      await send(r.path, r.body);
      discardQueued(r.clientRef);
      synced++;
    } catch (e) {
      if (isNetworkError(e)) break;
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 429 || (status !== undefined && status >= 500)) break;
      refused++;
      saveQueue(loadQueue().map((x) => (x.clientRef === r.clientRef ? { ...x, lastError: e instanceof Error ? e.message : String(e) } : x)));
    }
  }
  return { synced, refused, remaining: loadQueue() };
}
