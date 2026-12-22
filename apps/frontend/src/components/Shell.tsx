'use client';

import { LANGUAGES, LanguageCode, Role } from '@dms/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasRole, useAuth } from '@/lib/auth';
import { DictKey, useI18n } from '@/lib/i18n';
import { Icon, IconName } from './Icons';

const NAV: { href: string; key: DictKey; icon: IconName; roles: Role[] | 'all' }[] = [
  { href: '/dashboard', key: 'dashboard', icon: 'dashboard', roles: 'all' },
  { href: '/drivers', key: 'drivers', icon: 'users', roles: ['LICENSING_OFFICER', 'REGIONAL_SCREENER', 'MOL_REVIEWER', 'TRAINING_INSTITUTION', 'EXAMINER', 'HEALTH_FACILITY'] },
  { href: '/applications', key: 'applications', icon: 'check', roles: ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER'] },
  { href: '/licences', key: 'licences', icon: 'card', roles: ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'LEGACY_OFFICER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER', 'TRAINING_INSTITUTION', 'EXAMINER', 'HEALTH_FACILITY'] },
  { href: '/my', key: 'myServices', icon: 'user', roles: ['APPLICANT'] },
  { href: '/training', key: 'training', icon: 'user', roles: ['TRAINING_INSTITUTION', 'LICENSING_OFFICER'] },
  { href: '/test-centre', key: 'testCentre', icon: 'calendar', roles: ['TEST_CENTRE_MANAGER', 'INVIGILATOR', 'EXAMINER', 'LICENSING_OFFICER', 'TRAINING_INSTITUTION', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER'] },
  { href: '/testing', key: 'testing', icon: 'book', roles: ['INVIGILATOR', 'EXAMINER', 'MOL_REVIEWER'] },
  { href: '/assessments', key: 'assessments', icon: 'chart', roles: ['TEST_CENTRE_MANAGER', 'EXAMINER', 'INVIGILATOR', 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'LICENSING_SUPERVISOR', 'REGIONAL_SUPERVISOR', 'MOL_REVIEWER', 'ANALYST', 'AUDITOR'] },
  { href: '/question-bank', key: 'questionBank', icon: 'book', roles: ['QUESTION_AUTHOR', 'QUESTION_REVIEWER', 'MASTER_DATA_MANAGER', 'MOL_REVIEWER'] },
  { href: '/legacy', key: 'legacy', icon: 'history', roles: ['LICENSING_OFFICER', 'LEGACY_OFFICER', 'LICENSING_APPROVER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER'] },
  { href: '/foreign', key: 'foreign', icon: 'plane', roles: ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'MOL_REVIEWER', 'TRAFFIC_POLICE'] },
  { href: '/tint', key: 'tint', icon: 'car', roles: ['APPLICANT', 'REGIONAL_SCREENER', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'MEDICAL_BOARD', 'TINT_INSTALLER', 'INSPECTION_STATION', 'MOFA_PROTOCOL', 'POLICE_COMMISSION', 'APPOINTING_INSTITUTION'] },
  { href: '/vehicles', key: 'vehicles', icon: 'truck', roles: ['REGIONAL_SCREENER', 'MOL_REVIEWER', 'INSPECTION_STATION', 'TINT_INSTALLER', 'TRAFFIC_POLICE', 'POLICE_COMMISSION'] },
  { href: '/police', key: 'police', icon: 'shield', roles: ['TRAFFIC_POLICE', 'POLICE_SUPERVISOR', 'INSPECTION_STATION'] },
  { href: '/penalties', key: 'penalties', icon: 'penalty', roles: ['TRAFFIC_POLICE', 'POLICE_SUPERVISOR', 'LICENSING_OFFICER', 'MOL_REVIEWER'] },
  { href: '/complaints', key: 'complaints', icon: 'message', roles: 'all' },
  { href: '/institutions', key: 'institutions', icon: 'check', roles: ['MOL_REVIEWER', 'LICENSING_OFFICER', 'LEAD_EXECUTIVE', 'LICENSING_SUPERVISOR', 'LICENSING_APPROVER', 'REGIONAL_SUPERVISOR', 'AUDITOR', 'ANALYST'] },
  { href: '/master-data', key: 'masterData', icon: 'book', roles: ['MOL_REVIEWER', 'LICENSING_OFFICER', 'MASTER_DATA_MANAGER', 'LICENSING_SUPERVISOR'] },
  { href: '/reports', key: 'reports', icon: 'chart', roles: ['MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'LICENSING_OFFICER', 'LICENSING_APPROVER', 'REGIONAL_SCREENER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR', 'ANALYST', 'AUDITOR'] },
  { href: '/verify', key: 'verify', icon: 'qr', roles: 'all' },
  { href: '/integration', key: 'integration', icon: 'plug', roles: [] },
  { href: '/org-admin', key: 'orgAdmin', icon: 'settings', roles: ['ORG_ADMIN'] },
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
  /** Phones: the menu is a drawer that closes on navigation. */
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  useEffect(() => setMenuOpen(false), [pathname]);

  /**
   * Page hero band: a branded strip drawn behind each page's title (h1 + p.sub). It is sized from the
   * rendered header so every page gets the same look without per-page markup; cards overlap its lower edge.
   * Pages with their own hero (dashboard) or without an h1 are left alone.
   */
  const mainRef = useRef<HTMLElement>(null);
  const [band, setBand] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const h1 = main.querySelector('h1');
        if (!h1 || h1.closest('.db-hero, .no-band, .kiosk, .scorecard-overlay')) {
          main.removeAttribute('data-banded');
          setBand((b) => (b ? null : b));
          return;
        }
        let head: HTMLElement = h1;
        while (head.parentElement && head.parentElement !== main) head = head.parentElement;
        const after = head === h1 ? h1.nextElementSibling : null;
        const sub = after instanceof HTMLElement && after.matches('p.sub') ? after : null;
        main.querySelectorAll('[data-band-head]').forEach((el) => el !== head && el !== sub && el.removeAttribute('data-band-head'));
        head.setAttribute('data-band-head', '');
        sub?.setAttribute('data-band-head', '');
        main.setAttribute('data-banded', '');
        const last = sub ?? head;
        const bottom = last.getBoundingClientRect().bottom - main.getBoundingClientRect().top;
        // Cards may overlap the band's lower edge; tabs, notices and plain text must sit on the light background.
        let following = last.nextElementSibling as HTMLElement | null;
        while (following && following.offsetHeight === 0) following = following.nextElementSibling as HTMLElement | null;
        const cardNext = !!following?.matches('.card, .grid, .db-grid');
        const next = { top: main.offsetTop, height: Math.round(bottom + (cardNext ? 70 : 12)) };
        setBand((b) => (b && b.top === next.top && b.height === next.height ? b : next));
      });
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(main, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
    };
  }, [pathname, loading, user]);

  if (loading || !user)
    return (
      <div className="loading-screen">
        <div>
          <div className="spinner" />
          Loading…
        </div>
      </div>
    );

  // Applicant-only pages (e.g. My services) are hidden from staff, including the administrator.
  const applicantOnly = (n: (typeof NAV)[number]) => Array.isArray(n.roles) && n.roles.length === 1 && n.roles[0] === 'APPLICANT';
  const nav = NAV.filter((n) => (applicantOnly(n) ? user.role === 'APPLICANT' : n.roles === 'all' || hasRole(user, ...n.roles)));
  const current = NAV.find((n) => pathname.startsWith(n.href));

  return (
    <div className="layout">
      {menuOpen && <div className="nav-scrim" onClick={() => setMenuOpen(false)} aria-hidden />}
      <aside className={`sidebar${menuOpen ? ' open' : ''}`}>
        <div className="flag-stripe" />
        <Link href="/" className="brand-row" title={t('home')}>
          <span className="emblem-mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/Emblem_of_Ethiopia.svg.webp" alt="" />
          </span>
          <div>
            <div className="brand">{t('appName')}</div>
            <div className="ministry">{t('ministry')}</div>
          </div>
        </Link>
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
          <button type="button" className="icon-btn menu-btn" aria-label={t('menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <Icon name={menuOpen ? 'x' : 'grid'} size={20} />
          </button>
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
        {band && (
          <div className="page-band" style={{ top: band.top, height: band.height }} aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/Emblem_of_Ethiopia.svg.webp" alt="" />
          </div>
        )}
        <main className="main" key={pathname} ref={mainRef}>
          {children}
        </main>
      </div>
    </div>
  );
}
