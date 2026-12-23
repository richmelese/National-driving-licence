'use client';

import { Role } from '@dms/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, ApiError, getToken, setToken } from './api';

export interface SessionUser {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  /** All roles held (primary first). */
  roles?: Role[];
  region?: string | null;
  driverId?: string | null;
  organization?: { id: string; name: string; type: string } | null;
}

type LoginResult = { otpRequired?: false } | { otpRequired: true; sentTo: string };

const AuthContext = createContext<{
  user: SessionUser | null;
  loading: boolean;
  /** Password step; staff may then need a one-time code (verifyOtp). */
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyOtp: (code: string) => Promise<void>;
  /** Traffic police app: officer ID + PIN. */
  officerLogin: (officerId: string, pin: string) => Promise<void>;
  logout: () => void;
}>({
  user: null,
  loading: true,
  login: async () => ({}),
  verifyOtp: async () => undefined,
  officerLogin: async () => undefined,
  logout: () => undefined,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    // A session is dropped only when the server rejects it. If the server cannot be reached (restarting,
    // network down), keep the session and keep trying, so a short outage does not sign everyone out.
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<SessionUser>('/auth/me')
        .then((u) => {
          if (cancelled) return;
          setUser(u);
          setLoading(false);
        })
        .catch((e) => {
          if (cancelled) return;
          if (e instanceof ApiError && e.code === 'NETWORK') {
            timer = setTimeout(load, 3000);
            return;
          }
          setToken(null);
          setLoading(false);
        });
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const [challenge, setChallenge] = useState<string | null>(null);

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const res = await api<{ accessToken?: string; user?: SessionUser; otpRequired?: boolean; challenge?: string; sentTo?: string }>('/auth/login', { body: { email, password } });
    if (res.otpRequired && res.challenge) {
      setChallenge(res.challenge);
      return { otpRequired: true, sentTo: res.sentTo ?? '' };
    }
    setToken(res.accessToken!);
    setUser(res.user!);
    return {};
  }, []);

  const verifyOtp = useCallback(
    async (code: string) => {
      if (!challenge) throw new Error('Enter your password first');
      const res = await api<{ accessToken: string; user: SessionUser }>('/auth/verify-otp', { body: { challenge, code } });
      setChallenge(null);
      setToken(res.accessToken);
      setUser(res.user);
    },
    [challenge],
  );

  const officerLogin = useCallback(async (officerId: string, pin: string) => {
    const res = await api<{ accessToken: string; user: SessionUser }>('/auth/officer-login', { body: { officerId, pin } });
    setToken(res.accessToken);
    setUser(res.user);
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, verifyOtp, officerLogin, logout }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/** First page after sign-in: the licensing desk starts on its to-do list, everyone else on the dashboard. */
export function landingFor(user: SessionUser | null) {
  if (hasRole(user, 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER')) return '/tasks';
  return '/dashboard';
}

/** True when the user holds any of the roles (one person may hold several; MOL_ADMIN holds all). */
export function hasRole(user: SessionUser | null, ...roles: Role[]) {
  if (!user) return false;
  const held = user.roles?.length ? user.roles : [user.role];
  return held.includes('MOL_ADMIN') || roles.some((r) => held.includes(r));
}
