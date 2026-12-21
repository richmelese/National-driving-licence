'use client';

import { LANGUAGES, LanguageCode, Role } from '@dms/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect } from 'react';
import { hasRole, useAuth } from '@/lib/auth';
import { DictKey, useI18n } from '@/lib/i18n';
import { Icon, IconName, Logo } from './Icons';

const NAV: { href: string; key: DictKey; icon: IconName; roles: Role[] | 'all' }[] = [
  { href: '/dashboard', key: 'dashboard', icon: 'dashboard', roles: 'all' },
  { href: '/drivers', key: 'drivers', icon: 'users', roles: ['LICENSING_OFFICER', 'REGIONAL_SCREENER', 'MOL_REVIEWER', 'TRAINING_INSTITUTION', 'EXAMINER', 'HEALTH_FACILITY'] },
  { href: '/licences', key: 'licences', icon: 'card', roles: ['LICENSING_OFFICER', 'MOL_REVIEWER', 'TRAINING_INSTITUTION', 'EXAMINER', 'HEALTH_FACILITY'] },
  { href: '/training', key: 'training', icon: 'user', roles: ['TRAINING_INSTITUTION', 'LICENSING_OFFICER'] },
  { href: '/testing', key: 'testing', icon: 'book', roles: ['EXAMINER', 'MOL_REVIEWER'] },
  { href: '/legacy', key: 'legacy', icon: 'history', roles: ['LICENSING_OFFICER', 'MOL_REVIEWER'] },
  { href: '/foreign', key: 'foreign', icon: 'plane', roles: ['LICENSING_OFFICER', 'MOL_REVIEWER', 'TRAFFIC_POLICE'] },
  { href: '/tint', key: 'tint', icon: 'car', roles: ['APPLICANT', 'REGIONAL_SCREENER', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'MEDICAL_BOARD', 'TINT_INSTALLER', 'INSPECTION_STATION', 'MOFA_PROTOCOL', 'POLICE_COMMISSION', 'APPOINTING_INSTITUTION'] },
  { href: '/vehicles', key: 'vehicles', icon: 'truck', roles: ['REGIONAL_SCREENER', 'MOL_REVIEWER', 'INSPECTION_STATION', 'TINT_INSTALLER', 'TRAFFIC_POLICE', 'POLICE_COMMISSION'] },
  { href: '/police', key: 'police', icon: 'shield', roles: ['TRAFFIC_POLICE', 'INSPECTION_STATION'] },
  { href: '/penalties', key: 'penalties', icon: 'penalty', roles: ['TRAFFIC_POLICE', 'LICENSING_OFFICER', 'MOL_REVIEWER'] },
  { href: '/complaints', key: 'complaints', icon: 'message', roles: 'all' },
  { href: '/institutions', key: 'institutions', icon: 'check', roles: ['MOL_REVIEWER', 'LICENSING_OFFICER', 'LEAD_EXECUTIVE'] },
  { href: '/master-data', key: 'masterData', icon: 'book', roles: ['MOL_REVIEWER', 'LICENSING_OFFICER'] },
  { href: '/reports', key: 'reports', icon: 'chart', roles: ['MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'LICENSING_OFFICER'] },
  { href: '/verify', key: 'verify', icon: 'qr', roles: 'all' },
  { href: '/integration', key: 'integration', icon: 'plug', roles: [] },
  { href: '/admin', key: 'admin', icon: 'settings', roles: [] },
];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

const humanRole = (r: string) => r.toLowerCase().replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Authenticated application frame with role-based navigation and language switcher. */
export function Shell({ children }: { children: ReactNode }) {
  const { user, loading, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  if (loading || !user)
    return (
      <div className="loading-screen">
        <div>
          <div className="spinner" />
          Loading…
        </div>
      </div>
    );

  const nav = NAV.filter((n) => n.roles === 'all' || hasRole(user, ...n.roles));
  const current = NAV.find((n) => pathname.startsWith(n.href));

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="flag-stripe" />
        <div className="brand-row">
          <div className="logo-mark">
            <Logo size={24} />
          </div>
          <div>
            <div className="brand">{t('appName')}</div>
            <div className="ministry">{t('ministry')}</div>
          </div>
        </div>
        <div className="nav-label">{t('menu')}</div>
        <nav>
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className={pathname.startsWith(n.href) ? 'active' : ''}>
              <Icon name={n.icon} />
              {t(n.key)}
            </Link>
          ))}
        </nav>
        <div className="spacer" />
        <div className="lang">
          <Icon name="globe" size={16} />
          <select value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} aria-label="Language">
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="who">
          <div className="avatar">{initials(user.fullName)}</div>
          <div className="meta">
            <div className="name">{user.fullName}</div>
            <div className="role">
              {humanRole(user.role)}
              {user.region ? ` · ${user.region}` : ''}
            </div>
          </div>
          <Link href="/account" className="icon-btn" title={t('account')} aria-label={t('account')}>
            <Icon name="user" size={18} />
          </Link>
          <button
            type="button"
            className="icon-btn"
            title={t('logout')}
            aria-label={t('logout')}
            onClick={() => {
              logout();
              router.replace('/login');
            }}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div className="crumbs">
            <span>{t('home')}</span>
            <Icon name="chevron" size={14} />
            <strong>{current ? t(current.key) : pathname.startsWith('/account') ? t('account') : ''}</strong>
          </div>
          <div className="today">
            <span className="pill">
              <span className="dot" /> {user.region ?? t('national')}
            </span>
            <Icon name="calendar" size={15} />
            {new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
          </div>
        </header>
        <main className="main" key={pathname}>
          {children}
        </main>
      </div>
    </div>
  );
}
