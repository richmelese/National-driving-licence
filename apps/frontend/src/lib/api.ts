const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4500/api/v1';
const TOKEN_KEY = 'dms.token';

export class ApiError extends Error {
  constructor(public status: number, public details: string[]) {
    super(details.join('\n'));
  }
}

export function getToken() {
  return typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // An expired, idle-timed-out or disabled session: clear it and return to sign-in.
    if (res.status === 401 && token && !path.startsWith('/auth/') && typeof window !== 'undefined') {
      setToken(null);
      const reason = encodeURIComponent(String(data?.message ?? 'Session ended'));
      if (!window.location.pathname.startsWith('/login')) window.location.href = `/login?expired=${reason}`;
    }
    const msg = data?.message;
    throw new ApiError(res.status, Array.isArray(msg) ? msg : [msg ?? res.statusText]);
  }
  return data as T;
}

export const fmtDate = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
