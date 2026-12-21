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
