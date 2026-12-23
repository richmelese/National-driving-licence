'use client';

import { LANGUAGES, LanguageCode } from '@dms/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { landingFor, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { LandingKey, useLandingT } from './landing-i18n';

export const EMBLEM = '/Emblem_of_Ethiopia.svg.webp';

const NAV: { label: LandingKey; href: string }[] = [
  { label: 'nav.home', href: '#top' },
  { label: 'nav.about', href: '#about' },
  { label: 'nav.services', href: '#services' },
  { label: 'nav.process', href: '#process' },
  { label: 'nav.faq', href: '#faq' },
  { label: 'nav.verify', href: '/verify' },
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

function LanguagePicker() {
  const lt = useLandingT();
  const { lang, setLang } = useI18n();
  return (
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
  );
}

export function LandingHeader() {
  const lt = useLandingT();
  const { user } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <>
      <div className="lp-topbar">
        <div className="ld-container lp-topbar-inner">
          <span className="lp-top-item">
            <Icon name="clock" size={14} /> {lt('top.hours')}
          </span>
          <span className="lp-top-item lp-top-mid">
            <Icon name="shield" size={14} /> {lt('top.country')}
          </span>
          <div className="lp-top-right">
            <Link href="/complaints" className="lp-top-link">
              {lt('top.help')}
            </Link>
            <LanguagePicker />
          </div>
        </div>
      </div>

      <header className={`lp-header${scrolled ? ' scrolled' : ''}`}>
        <div className="lp-header-flag" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div className="ld-container lp-header-inner">
          <LandingBrand />
          <nav className={`lp-nav${open ? ' open' : ''}`} aria-label="Main" onClick={() => setOpen(false)}>
            {NAV.map(({ label, href }, i) => (
              <Link key={label} href={href} className={i === 0 ? 'active' : ''}>
                {lt(label)}
              </Link>
            ))}
          </nav>
          <div className="lp-header-actions">
            <Link href="/complaints" className="lp-help">
              <span className="lp-help-ico">
                <Icon name="message" size={17} />
              </span>
              <span>
                <small>{lt('nav.help')}</small>
                <b>{lt('nav.helpSub')}</b>
              </span>
            </Link>
            <Link href={user ? landingFor(user) : '/login'} className="lp-btn lp-btn-dark">
              <Icon name={user ? 'dashboard' : 'user'} size={16} /> {user ? lt('nav.dashboard') : lt('nav.login')}
            </Link>
            <button type="button" className="lp-burger" aria-label={lt('nav.menu')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <Icon name={open ? 'x' : 'menu'} size={20} />
            </button>
          </div>
        </div>
      </header>
    </>
  );
}

export function LandingFooter() {
  const lt = useLandingT();
  const { user } = useAuth();
  return (
    <footer id="contact" className="lp-footer">
      <div className="ld-container">
        <div className="lp-footer-cta" data-reveal="up">
          <div className="lp-footer-cta-ico">
            <Icon name="search" size={24} />
          </div>
          <div className="lp-footer-cta-text">
            <b>{lt('cta.title')}</b>
            <span>{lt('cta.sub')}</span>
          </div>
          <Link href={user ? '/my' : '/login'} className="lp-btn lp-btn-gold">
            {lt('cta.button')} <Icon name="arrow" size={16} />
          </Link>
        </div>

        <div className="lp-footer-cols" data-reveal="fade">
          <div className="lp-footer-brand">
            <LandingBrand compact inverted />
            <p>{lt('footer.about')}</p>
            <div className="lp-flagbar" aria-hidden>
              <span />
              <span />
              <span />
            </div>
          </div>
          <div>
            <h4>{lt('footer.services')}</h4>
            <Link href="/my">{lt('services.my')}</Link>
            <Link href="/testing">{lt('services.testing')}</Link>
            <Link href="/tint">{lt('services.tint')}</Link>
            <Link href="/verify">{lt('footer.verify')}</Link>
          </div>
          <div>
            <h4>{lt('footer.staff')}</h4>
            <Link href="/login">{lt('footer.login')}</Link>
            <Link href="/reports">{lt('services.reports')}</Link>
            <Link href="/complaints">{lt('footer.complaints')}</Link>
          </div>
          <div>
            <h4>{lt('footer.contact')}</h4>
            <p className="lp-contact">
              <Icon name="mapPin" size={16} /> {lt('footer.address')}
            </p>
            <p className="lp-contact">
              <Icon name="message" size={16} /> <Link href="/complaints">{lt('footer.support')}</Link>
            </p>
            <p className="lp-contact">
              <Icon name="qr" size={16} /> {lt('footer.online')}
            </p>
          </div>
        </div>
      </div>
      <div className="lp-footer-bottom">
        <div className="ld-container lp-footer-bottom-inner">
          <span>{lt('footer.rights', { year: new Date().getFullYear() })}</span>
          <span className="lp-footer-links">
            <Link href="/verify">{lt('footer.verify')}</Link>
            <Link href="/complaints">{lt('footer.complaints')}</Link>
            <Link href="/login">{lt('footer.login')}</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
