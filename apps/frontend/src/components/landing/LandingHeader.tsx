'use client';

import { LANGUAGES, LanguageCode } from '@dms/shared';
import Link from 'next/link';
import { Icon } from '@/components/Icons';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { LandingKey, useLandingT } from './landing-i18n';

export const EMBLEM = '/Emblem_of_Ethiopia.svg.webp';

const NAV: { label: LandingKey; href: string; home?: boolean }[] = [
  { label: 'nav.home', href: '/', home: true },
  { label: 'nav.services', href: '#services' },
  { label: 'nav.features', href: '#features' },
  { label: 'nav.about', href: '#about' },
  { label: 'nav.verify', href: '/verify' },
  { label: 'nav.contact', href: '#contact' },
];

/** National emblem in a gold ring + ministry / system name. */
export function LandingBrand({ compact = false, inverted = false }: { compact?: boolean; inverted?: boolean }) {
  const { t } = useI18n();
  return (
    <Link href="/" className={`ld-brand${compact ? ' compact' : ''}${inverted ? ' inverted' : ''}`}>
      <span className="ld-brand-mark">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EMBLEM} alt="" />
      </span>
      <span className="ld-brand-text">
        <b>{t('ministry')}</b>
        <small>{t('appName')}</small>
      </span>
    </Link>
  );
}

export function LandingHeader() {
  const lt = useLandingT();
  const { lang, setLang } = useI18n();
  const { user } = useAuth();
  return (
    <>
      <div className="ld-topstrip">
        <div className="ld-container ld-topstrip-inner">
          <span className="ld-top-country">
            <Icon name="shield" size={14} /> {lt('top.country')}
          </span>
          <i className="ld-top-motto">{lt('top.motto')}</i>
          <div className="ld-top-right">
            <Link href="/complaints" className="ld-top-link">
              {lt('top.help')}
            </Link>
            <a href="#contact" className="ld-top-link">
              {lt('top.contact')}
            </a>
            <label className="ld-lang" title={LANGUAGES.find((l) => l.code === lang)?.name}>
              <Icon name="globe" size={14} />
              <select value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} aria-label={lt('top.language')}>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code.toUpperCase()} · {l.name}
                  </option>
                ))}
              </select>
              <span className="ld-lang-code" aria-hidden>
                {lang.toUpperCase()}
              </span>
              <Icon name="chevron" size={12} className="ld-lang-chev" />
            </label>
          </div>
        </div>
        <div className="ld-top-flag" aria-hidden>
          <span style={{ background: '#078930' }} />
          <span style={{ background: '#fcdd09' }} />
          <span style={{ background: '#da121a' }} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={EMBLEM} alt="" />
        </div>
      </div>

      <header className="ld-header">
        <div className="ld-container ld-header-inner">
          <LandingBrand />
          <nav className="ld-nav" aria-label="Main">
            {NAV.map(({ label, href, home }) => (
              <Link key={label} href={href} className={home ? 'active' : ''}>
                {home && <Icon name="home" size={16} />}
                {lt(label)}
              </Link>
            ))}
          </nav>
          {user ? (
            <Link href="/dashboard" className="ld-login">
              <Icon name="dashboard" size={16} /> {lt('nav.dashboard')}
            </Link>
          ) : (
            <Link href="/login" className="ld-login">
              <Icon name="user" size={16} /> {lt('nav.login')}
            </Link>
          )}
        </div>
      </header>
    </>
  );
}

export function LandingFooter() {
  const lt = useLandingT();
  return (
    <footer id="contact" className="ld-footer">
      <div className="ld-footer-gold" aria-hidden />
      <div className="ld-container ld-footer-inner">
        <LandingBrand compact inverted />
        <div className="ld-footer-links">
          <Link href="/verify">{lt('footer.verify')}</Link>
          <span aria-hidden>|</span>
          <Link href="/complaints">{lt('footer.complaints')}</Link>
          <span aria-hidden>|</span>
          <Link href="/login">{lt('footer.login')}</Link>
        </div>
        <div>{lt('footer.rights', { year: new Date().getFullYear() })}</div>
      </div>
    </footer>
  );
}
