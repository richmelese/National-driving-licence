'use client';

import Link from 'next/link';
import { CSSProperties, useEffect, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { IdCardSvg } from '@/components/landing/IdCardSvg';
import { EMBLEM, LandingFooter, LandingHeader } from '@/components/landing/LandingHeader';
import { LandingKey, useLandingT } from '@/components/landing/landing-i18n';
import '@/components/landing/landing.css';
import { poppins } from '@/components/landing/font';
import { api } from '@/lib/api';

/** Public service tiles. Authenticated routes send signed-out visitors to /login first. */
const SERVICES: { key: LandingKey; href: string; icon: IconName; color: string; tint: string }[] = [
  { key: 'services.my', href: '/my', icon: 'card', color: '#0f3b37', tint: '#d9ebe7' },
  { key: 'services.testing', href: '/testing', icon: 'book', color: '#2563eb', tint: '#dde8fd' },
  { key: 'services.tint', href: '/tint', icon: 'car', color: '#b0812b', tint: '#f8ecd2' },
  { key: 'services.verify', href: '/verify', icon: 'qr', color: '#c2660a', tint: '#fbe6cf' },
  { key: 'services.complaints', href: '/complaints', icon: 'message', color: '#04946b', tint: '#d5f2e8' },
  { key: 'services.reports', href: '/reports', icon: 'chart', color: '#475569', tint: '#e5e9ef' },
];

interface PublicStats {
  registeredDrivers: number;
  activeLicences: number;
  activeTintPermits: number;
}

/** 950 → "950", 12 400 → "12K+", 1 250 000 → "1.2M+". */
const compact = (n: number) => (n < 1000 ? n.toLocaleString() : n < 1e6 ? `${Math.floor(n / 1000)}K+` : `${(Math.floor(n / 1e5) / 10).toString()}M+`);

/** Live headline figures from GET /public/stats (aggregate counts, cached server-side). */
function useStats() {
  const [stats, setStats] = useState<PublicStats | null>(null);
  useEffect(() => {
    api<PublicStats>('/public/stats').then(setStats).catch(() => setStats(null));
  }, []);
  return stats;
}

const FEATURES: LandingKey[] = ['features.licensing', 'features.registry', 'features.testing', 'features.tint', 'features.qr'];

function HeroArt() {
  return (
    <div className="ld-hero-art">
      <div className="ld-dash ld-dash-1" aria-hidden />
      <div className="ld-dash ld-dash-2" aria-hidden />
      <div className="ld-hero-card">
        <div className="idcard-float">
          <IdCardSvg idPrefix="hero-card" animated repeatDelay={3000} />
        </div>
      </div>
      <span className="landing-glow-dot ld-dot-1" aria-hidden />
      <span className="landing-glow-dot ld-dot-2" aria-hidden />
    </div>
  );
}

function HeroRibbons() {
  return (
    <svg className="ld-ribbons" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden>
      <path d="M0 40 C 200 70, 330 80, 470 90 L0 90Z" fill="#078930" />
      <path d="M0 58 C 180 80, 300 86, 420 90 L0 90Z" fill="#fcdd09" />
      <path d="M0 74 C 140 86, 240 90, 340 90 L0 90Z" fill="#da121a" />
      <path d="M1440 20 C 1240 70, 1060 82, 900 90 L1440 90Z" fill="#078930" />
      <path d="M1440 44 C 1260 80, 1110 86, 980 90 L1440 90Z" fill="#fcdd09" />
      <path d="M1440 66 C 1300 86, 1180 90, 1060 90 L1440 90Z" fill="#da121a" />
    </svg>
  );
}

export default function HomePage() {
  const lt = useLandingT();
  const stats = useStats();
  const facts: { value: string; label: LandingKey }[] = [
    { value: stats ? compact(stats.registeredDrivers) : '—', label: 'impact.drivers' },
    { value: stats ? compact(stats.activeLicences) : '—', label: 'impact.licences' },
    { value: '24/7', label: 'impact.secure' },
  ];
  return (
    <div className={`landing ${poppins.variable}`}>
      <LandingHeader />

      {/* ───────── Hero ───────── */}
      <section className="ld-hero">
        <div className="ld-hero-grid" aria-hidden />
        <HeroRibbons />
        <div className="ld-container ld-hero-inner">
          <div className="ld-hero-copy">
            <span className="ld-hero-badge">
              <span className="ld-dot" /> {lt('hero.badge')}
            </span>
            <h1>
              {lt('hero.title1')}
              <br />
              <span className="gold">{lt('hero.title2')}</span>
            </h1>
            <div className="ld-hero-rule" />
            <p className="ld-tagline">{lt('hero.tagline')}</p>
            <div className="ld-hero-ctas">
              <Link href="/login" className="ld-btn-gold">
                <Icon name="arrow" size={16} /> {lt('hero.getStarted')}
              </Link>
              <Link href="/verify" className="ld-btn-ghost">
                <Icon name="scan" size={16} /> {lt('hero.verify')}
              </Link>
            </div>
          </div>
          <div className="ld-hero-art-wrap">
            <HeroArt />
          </div>
        </div>
      </section>

      {/* National emblem on the border between the hero and the page, and on each ribbon */}
      <div className="ld-emblems" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EMBLEM} alt="" className="ld-emblem-main" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EMBLEM} alt="" className="ld-emblem-side left" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={EMBLEM} alt="" className="ld-emblem-side right" />
      </div>

      {/* ───────── Services ───────── */}
      <section id="services" className="ld-container ld-services">
        <div className="ld-section-head">
          <span className="ld-section-title">
            <Icon name="grid" size={16} /> {lt('services.title')}
          </span>
          <i className="ld-section-sub">{lt('services.subtitle')}</i>
          <span className="ld-quick">
            <Icon name="zap" size={14} /> {lt('services.quickAccess')}
          </span>
        </div>

        <div className="ld-tiles">
          {SERVICES.map(({ key, href, icon, color, tint }) => (
            <Link key={href} href={href} className="ld-tile" style={{ '--c': color, '--t': tint } as CSSProperties}>
              <span className="ld-tile-glow" aria-hidden />
              <span className="ld-tile-ico">
                <Icon name={icon} size={28} style={{ color }} />
              </span>
              <b>{lt(key)}</b>
              <span className="ld-tile-go">
                <Icon name="arrow" size={14} />
              </span>
            </Link>
          ))}

          <div className="ld-panel ld-staff">
            <h3>
              <Icon name="lock" size={20} /> {lt('services.staffTitle')}
            </h3>
            <p>{lt('services.staffBody')}</p>
            <Link href="/login" className="ld-btn-gold sm">
              {lt('services.loginToPortal')} <Icon name="arrow" size={14} />
            </Link>
          </div>
        </div>
      </section>

      {/* ───────── Impact · Features · About ───────── */}
      <section className="ld-container ld-info">
        <div className="ld-panel ld-impact">
          <h3>
            <Icon name="chart" size={20} /> {lt('impact.title')}
          </h3>
          <div className="ld-facts">
            {facts.map(({ value, label }) => (
              <div key={label} className="ld-fact">
                <b>{value}</b>
                <span>{lt(label)}</span>
              </div>
            ))}
          </div>
        </div>

        <div id="features" className="ld-features">
          <div className="ld-features-list">
            <h3>
              <Icon name="star" size={20} /> {lt('features.title')}
            </h3>
            <ul>
              {FEATURES.map((f) => (
                <li key={f}>
                  <span className="ld-check">
                    <Icon name="check" size={12} strokeWidth={3} />
                  </span>
                  {lt(f)}
                </li>
              ))}
            </ul>
          </div>
          <div className="ld-features-card">
            <IdCardSvg idPrefix="feature-card" />
          </div>
        </div>

        <div id="about" className="ld-panel ld-about">
          <h3>
            <Icon name="info" size={20} /> {lt('about.title')}
          </h3>
          <p>{lt('about.body')}</p>
          <a href="#services" className="ld-btn-outline">
            {lt('about.learnMore')} <Icon name="arrow" size={14} />
          </a>
        </div>
      </section>

      <LandingFooter />
    </div>
  );
}
