const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4500/api/v1';
const TOKEN_KEY = 'dms.token';

export class ApiError extends Error {
  /** Machine-readable error code from the body (e.g. EXAM_SESSION_EXPIRED), when the server sends one. */
  public code?: string;
  /** Extra values for the code (e.g. { minimum: 75 }). */
  public params?: Record<string, unknown>;
  constructor(public status: number, public details: string[], code?: string, params?: Record<string, unknown>) {
    super(details.join('\n'));
    this.code = code;
    this.params = params;
  }
}

/** The error code of an ApiError, or undefined. */
export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function getToken() {
  return typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

const NETWORK_MESSAGE = 'Cannot reach the server. Check your connection — if the server is restarting, try again in a moment.';

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const method = init.method ?? (init.body ? 'POST' : 'GET');
  const send = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  let res: Response;
  try {
    res = await send();
  } catch {
    // The server was unreachable (down, restarting, or no network). A read is safe to repeat once after a
    // short pause, which covers a server restart; a write is never repeated automatically.
    if (method !== 'GET') throw new ApiError(0, [NETWORK_MESSAGE], 'NETWORK');
    await new Promise((r) => setTimeout(r, 1500));
    try {
      res = await send();
    } catch {
      throw new ApiError(0, [NETWORK_MESSAGE], 'NETWORK');
    }
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // An expired, idle-timed-out or disabled session: clear it and return to sign-in.
    handleUnauthorized(res.status, token, path, data?.message);
    const msg = data?.message;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    const params = data?.params && typeof data.params === 'object' ? (data.params as Record<string, unknown>) : undefined;
    throw new ApiError(res.status, Array.isArray(msg) ? msg : [msg ?? res.statusText], code, params);
  }
  return data as T;
}

/** Clears an ended session and returns to sign-in (shared by api() and apiBlob()). */
function handleUnauthorized(status: number, token: string | null, path: string, message?: unknown) {
  if (status === 401 && token && !path.startsWith('/auth/') && typeof window !== 'undefined') {
    setToken(null);
    const reason = encodeURIComponent(String(message ?? 'Session ended'));
    if (!window.location.pathname.startsWith('/login')) window.location.href = `/login?expired=${reason}`;
  }
}

/**
 * Binary request (PDF, image). Returns the body as a Blob with the response headers.
 * On an error status the JSON error body is read out of the response (the server sends
 * { statusCode, message, code, params }) and thrown as an ApiError, like api().
 */
export async function apiBlob(
  path: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<{ blob: Blob; headers: Headers }> {
  const token = getToken();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error)?.name === 'AbortError') throw new ApiError(408, ['The server took too long to respond. Try again.'], 'TIMEOUT');
    throw new ApiError(0, [NETWORK_MESSAGE], 'NETWORK');
  }
  clearTimeout(timer);
  if (!res.ok) {
    let data: any = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON: fall back to the status text
    }
    handleUnauthorized(res.status, token, path, data?.message);
    const msg = data?.message;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    const params = data?.params && typeof data.params === 'object' ? (data.params as Record<string, unknown>) : undefined;
    throw new ApiError(res.status, Array.isArray(msg) ? msg : [msg ?? res.statusText], code, params);
  }
  return { blob: await res.blob(), headers: res.headers };
}

/** A paged list response ({ items, total, page, limit, totalPages }) — or a plain array from an older server. */
export interface Paged<T> {
  items: T[];
  total: number;
  page?: number;
  limit?: number;
  totalPages?: number;
}

/** Normalises a paged or plain-array response; a plain array is sliced client-side with skip/take. */
export function asPage<T>(data: Paged<T> | T[] | null | undefined, skip = 0, take = Infinity): Paged<T> | null {
  if (!data) return null;
  if (Array.isArray(data)) return { items: data.slice(skip, skip + take), total: data.length };
  return { items: data.items ?? [], total: data.total ?? data.items?.length ?? 0, page: data.page, limit: data.limit, totalPages: data.totalPages };
}

export const fmtDate = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
