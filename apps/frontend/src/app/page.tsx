'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CSSProperties, useEffect, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { IdCardSvg } from '@/components/landing/IdCardSvg';
import { EMBLEM, LandingFooter, LandingHeader } from '@/components/landing/LandingHeader';
import { LandingKey, useLandingT } from '@/components/landing/landing-i18n';
import '@/components/landing/landing.css';
import '@/components/landing/landing-v2.css';
import { brandFont } from '@/components/landing/font';
import { api } from '@/lib/api';
import { CountUp, useReveal } from '@/components/Reveal';

/** Public services. Authenticated routes send signed-out visitors to /login first. */
type PhotoCredit = { by: string; lic: string; src: string };

const SERVICES: { key: LandingKey; desc: LandingKey; href: string; icon: IconName; img: string; credit: PhotoCredit }[] = [
  { key: 'services.my', desc: 'svc.my.d', href: '/my', icon: 'card', img: '/landing/photos/svc-my.jpg', credit: { by: 'Oregon Department of Transportation', lic: 'CC BY 2.0', src: 'https://commons.wikimedia.org/wiki/File:Filling_out_a_form_(9787696074).jpg' } },
  { key: 'services.testing', desc: 'svc.testing.d', href: '/testing', icon: 'book', img: '/landing/photos/svc-testing.jpg', credit: { by: 'Bob Adams', lic: 'CC BY-SA 2.0', src: 'https://commons.wikimedia.org/wiki/File:Victoria_Driving_School_Mercedes_Benz_Econoliner_(17227242741).jpg' } },
  { key: 'services.tint', desc: 'svc.tint.d', href: '/tint', icon: 'car', img: '/landing/photos/svc-tint.jpg', credit: { by: 'TuRbO_J', lic: 'CC BY 2.0', src: 'https://www.flickr.com/photos/30474136@N07/16169536741' } },
  { key: 'services.verify', desc: 'svc.verify.d', href: '/verify', icon: 'qr', img: '/landing/photos/svc-verify.jpg', credit: { by: 'Kevin Lim', lic: 'CC BY-SA 4.0', src: 'https://commons.wikimedia.org/wiki/File:How_to_Generate_and_Read_QR_Code.jpg' } },
  { key: 'services.complaints', desc: 'svc.complaints.d', href: '/complaints', icon: 'message', img: '/landing/photos/svc-complaints.jpg', credit: { by: 'Tim Reckmann | a59.de', lic: 'CC BY 2.0', src: 'https://www.flickr.com/photos/115225894@N07/26216738199' } },
  { key: 'services.reports', desc: 'svc.reports.d', href: '/reports', icon: 'chart', img: '/landing/photos/svc-reports.jpg', credit: { by: 'Giustino', lic: 'CC BY 2.0', src: 'https://commons.wikimedia.org/wiki/File:Addis_Abeba,_Ethiopia.jpg' } },
];

const PARTNERS: { key: LandingKey; icon: IconName }[] = [
  { key: 'partners.fayda', icon: 'fingerprint' },
  { key: 'partners.bureaus', icon: 'mapPin' },
  { key: 'partners.police', icon: 'shield' },
  { key: 'partners.health', icon: 'heart' },
  { key: 'partners.schools', icon: 'award' },
  { key: 'partners.mofa', icon: 'globe' },
];

const STEPS: { n: number; icon: IconName }[] = [
  { n: 1, icon: 'award' },
  { n: 2, icon: 'heart' },
  { n: 3, icon: 'book' },
  { n: 4, icon: 'card' },
  { n: 5, icon: 'checkCircle' },
];

const FEATURES: LandingKey[] = ['features.licensing', 'features.registry', 'features.testing', 'features.tint', 'features.qr'];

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

function Eyebrow({ k, light = false }: { k: LandingKey; light?: boolean }) {
  const lt = useLandingT();
  return <span className={`lp-eyebrow${light ? ' light' : ''}`}>{lt(k)}</span>;
}

function HeroArt() {
  const lt = useLandingT();
  return (
    <div className="lp-hero-art">
      <div className="lp-orbit lp-orbit-1" aria-hidden />
      <div className="lp-orbit lp-orbit-2" aria-hidden />
      <div className="lp-hero-card">
        <div className="idcard-float">
          <IdCardSvg idPrefix="hero-card" animated repeatDelay={3000} />
        </div>
      </div>
      <span className="lp-chip lp-chip-1">
        <span className="lp-chip-ico ok">
          <Icon name="check" size={14} strokeWidth={3} />
        </span>
        {lt('hero.chipQr')}
      </span>
      <span className="lp-chip lp-chip-2">
        <span className="lp-chip-ico">
          <Icon name="fingerprint" size={14} />
        </span>
        {lt('hero.chipFayda')}
      </span>
      <span className="lp-chip lp-chip-3">
        <span className="lp-chip-ico gold">
          <Icon name="globe" size={14} />
        </span>
        {lt('hero.chipLang')}
      </span>
    </div>
  );
}

function CheckForm() {
  const lt = useLandingT();
  const router = useRouter();
  const [code, setCode] = useState('');
  return (
    <form
      className="lp-check"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(code.trim() ? `/verify?t=${encodeURIComponent(code.trim())}` : '/verify');
      }}
    >
      <div className="lp-check-ico" aria-hidden>
        <Icon name="qr" size={26} />
      </div>
      <h3>{lt('check.title')}</h3>
      <p>{lt('check.sub')}</p>
      <label htmlFor="lp-code">{lt('check.label')}</label>
      <textarea id="lp-code" rows={3} value={code} onChange={(e) => setCode(e.target.value)} placeholder={lt('check.placeholder')} />
      <button type="submit" className="lp-btn lp-btn-dark lp-btn-block">
        <Icon name="search" size={16} /> {lt('check.cta')}
      </button>
      <Link href="/verify" className="lp-check-scan">
        <Icon name="scan" size={16} /> {lt('check.scan')}
      </Link>
    </form>
  );
}

export default function HomePage() {
  const lt = useLandingT();
  const stats = useStats();
  const [faq, setFaq] = useState(1);
  useReveal();
  const figures: { value: string; count?: number | null; label: LandingKey; icon: IconName }[] = [
    { value: '—', count: stats?.registeredDrivers ?? null, label: 'stats.drivers', icon: 'users' },
    { value: '—', count: stats?.activeLicences ?? null, label: 'stats.licences', icon: 'card' },
    { value: '—', count: stats?.activeTintPermits ?? null, label: 'stats.tint', icon: 'car' },
    { value: '6', count: 6, label: 'stats.languages', icon: 'globe' },
  ];

  return (
    <div id="top" className={`landing lp ${brandFont.variable}`}>
      <LandingHeader />

      {/* ───────── Hero ───────── */}
      <section className="lp-hero">
        <div className="lp-hero-bg" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/landing/hero-road.svg" alt="" className="lp-hero-photo" />
          <span className="lp-hero-shade" />
          <span className="lp-swoosh lp-swoosh-1" />
          <span className="lp-swoosh lp-swoosh-2" />
          <span className="lp-hero-grid" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={EMBLEM} alt="" className="lp-hero-emblem" />
        </div>
        <div className="ld-container lp-hero-inner">
          <div className="lp-hero-copy">
            <span className="lp-hero-badge" data-reveal="up">
              <span className="ld-dot" /> {lt('hero.badge')}
            </span>
            <h1 data-reveal="up" style={{ '--rd': '120ms' } as CSSProperties}>
              {lt('hero.title1')} <span className="gold">{lt('hero.title2')}</span>
            </h1>
            <p className="lp-hero-tag" data-reveal="up" style={{ '--rd': '240ms' } as CSSProperties}>{lt('hero.tagline')}</p>
            <div className="lp-hero-ctas" data-reveal="up" style={{ '--rd': '360ms' } as CSSProperties}>
              <Link href="/login" className="lp-btn lp-btn-gold lp-btn-lg">
                {lt('hero.getStarted')} <Icon name="arrow" size={17} />
              </Link>
              <Link href="/verify" className="lp-btn lp-btn-glass lp-btn-lg">
                <Icon name="scan" size={17} /> {lt('hero.verify')}
              </Link>
            </div>
            <p className="lp-hero-trust" data-reveal="fade" style={{ '--rd': '520ms' } as CSSProperties}>
              <Icon name="shield" size={15} /> {lt('hero.trust')}
            </p>
          </div>
          <div className="lp-hero-art-wrap" data-reveal="zoom" style={{ '--rd': '200ms' } as CSSProperties}>
            <HeroArt />
          </div>
        </div>
        <svg className="lp-hero-wave" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden>
          <path d="M0 70 C 360 130, 720 10, 1080 60 C 1260 85, 1380 80, 1440 70 L1440 120 L0 120Z" fill="#da121a" opacity="0.9" />
          <path d="M0 80 C 360 140, 720 20, 1080 70 C 1260 95, 1380 90, 1440 80 L1440 120 L0 120Z" fill="#fcdd09" />
          <path d="M0 90 C 360 150, 720 30, 1080 80 C 1260 105, 1380 100, 1440 90 L1440 120 L0 120Z" fill="#078930" />
          <path d="M0 100 C 360 160, 720 40, 1080 90 C 1260 115, 1380 110, 1440 100 L1440 120 L0 120Z" fill="#f5f8fa" />
        </svg>
      </section>

      {/* ───────── Partners ───────── */}
      <section className="ld-container lp-partners" aria-label={lt('partners.title')}>
        <span className="lp-partners-title" data-reveal="fade">{lt('partners.title')}</span>
        <div className="lp-partners-row">
          {PARTNERS.map((p, i) => (
            <span key={p.key} className="lp-partner" data-reveal="up" style={{ '--rd': `${i * 80}ms` } as CSSProperties}>
              <Icon name={p.icon} size={20} />
              {lt(p.key)}
            </span>
          ))}
        </div>
      </section>

      {/* ───────── About ───────── */}
      <section id="about" className="ld-container lp-about">
        <div className="lp-about-art" data-reveal="left">
          <div className="lp-about-frame">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/landing/about-office.svg" alt="A licensing office counter with a card printer" className="lp-about-img" />
            <div className="lp-about-seal" aria-hidden>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={EMBLEM} alt="" />
            </div>
          </div>
          <div className="lp-about-badge">
            <b>{lt('about.badgeValue')}</b>
            <span>{lt('about.badge')}</span>
          </div>
          <div className="lp-dots" aria-hidden />
        </div>
        <div className="lp-about-copy" data-reveal="right" style={{ '--rd': '120ms' } as CSSProperties}>
          <Eyebrow k="about.eyebrow" />
          <h2>{lt('about.heading')}</h2>
          <p>{lt('about.body')}</p>
          <ul className="lp-checks">
            {FEATURES.map((f) => (
              <li key={f}>
                <span className="lp-check-dot">
                  <Icon name="check" size={12} strokeWidth={3} />
                </span>
                {lt(f)}
              </li>
            ))}
          </ul>
          <div className="lp-about-actions">
            <Link href="/login" className="lp-btn lp-btn-dark">
              {lt('about.cta')} <Icon name="arrow" size={16} />
            </Link>
            <Link href="/complaints" className="lp-about-help">
              <span className="lp-help-ico">
                <Icon name="message" size={17} />
              </span>
              <span>
                <small>{lt('about.questions')}</small>
                <b>{lt('nav.helpSub')}</b>
              </span>
            </Link>
          </div>
        </div>
      </section>

      {/* ───────── Live figures ───────── */}
      <section className="lp-stats">
        <div className="lp-stats-bg" aria-hidden />
        <div className="ld-container lp-stats-row">
          {figures.map((f, i) => (
            <div key={f.label} className="lp-stat" data-reveal="up" style={{ '--rd': `${i * 110}ms` } as CSSProperties}>
              <span className="lp-stat-ico">
                <Icon name={f.icon} size={26} />
              </span>
              <span>
                <b>{f.count === undefined ? f.value : <CountUp value={f.count} format={compact} />}</b>
                <small>{lt(f.label)}</small>
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ───────── Services ───────── */}
      <section id="services" className="lp-services">
        <div className="ld-container">
          <div className="lp-head center" data-reveal="up">
            <Eyebrow k="svc.eyebrow" />
            <h2>{lt('svc.heading')}</h2>
            <p>{lt('svc.sub')}</p>
          </div>
          <div className="lp-svc-grid">
            {SERVICES.map((s, i) => (
              <Link key={s.href} href={s.href} className="lp-svc" data-reveal="up" style={{ '--rd': `${(i % 3) * 120}ms` } as CSSProperties}>
                <span className="lp-svc-art" aria-hidden>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.img} alt="" />
                  <span className="lp-svc-shade" />
                </span>
                <span className="lp-svc-badge" aria-hidden>
                  <Icon name={s.icon} size={22} />
                </span>
                <span className="lp-svc-body">
                  <small>
                    {lt('svc.tag')} {String(i + 1).padStart(2, '0')}
                  </small>
                  <b>{lt(s.key)}</b>
                  <span>{lt(s.desc)}</span>
                  <em>
                    {lt('svc.open')} <Icon name="arrow" size={14} />
                  </em>
                </span>
              </Link>
            ))}
          </div>
          <p className="lp-credits">
            Photos:{' '}
            {SERVICES.map((s, i) => (
              <span key={s.href}>
                {i > 0 && ' · '}
                <a href={s.credit.src} target="_blank" rel="noopener noreferrer">
                  {s.credit.by}
                </a>{' '}
                ({s.credit.lic})
              </span>
            ))}
          </p>
        </div>
      </section>

      {/* ───────── Why ───────── */}
      <section className="ld-container lp-why">
        <div className="lp-why-top" data-reveal="up">
          <div>
            <Eyebrow k="why.eyebrow" />
            <h2>{lt('why.heading')}</h2>
          </div>
          <p>{lt('why.body')}</p>
        </div>
        <div className="lp-why-grid">
          <div className="lp-why-art" aria-hidden data-reveal="zoom">
            <div className="lp-why-disc">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/landing/why-road.svg" alt="" className="lp-road" />
            </div>
            <span className="lp-why-ring" />
          </div>
          <ul className="lp-why-list">
            {(['why.f1', 'why.f2', 'why.f3'] as const).map((k, i) => (
              <li key={k} data-reveal="right" style={{ '--i': i, '--rd': `${i * 140}ms` } as CSSProperties}>
                <span className="lp-why-ico">
                  <Icon name={(['fingerprint', 'users', 'qr'] as IconName[])[i]!} size={24} />
                </span>
                <span>
                  <b>{lt(`${k}.t` as LandingKey)}</b>
                  <span>{lt(`${k}.d` as LandingKey)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-banner" data-reveal="zoom">
          <div className="lp-banner-pattern" aria-hidden />
          <div className="lp-banner-ico" aria-hidden>
            <Icon name="scan" size={30} />
          </div>
          <div className="lp-banner-text">
            <b>{lt('why.banner.t')}</b>
            <span>{lt('why.banner.d')}</span>
          </div>
          <Link href="/verify" className="lp-btn lp-btn-white">
            {lt('why.banner.cta')} <Icon name="arrow" size={16} />
          </Link>
        </div>
      </section>

      {/* ───────── Process ───────── */}
      <section id="process" className="lp-process">
        <div className="ld-container">
          <div className="lp-head center" data-reveal="up">
            <Eyebrow k="steps.eyebrow" />
            <h2>{lt('steps.heading')}</h2>
            <p>{lt('steps.sub')}</p>
          </div>
          <div className="lp-steps">
            <svg data-reveal="fade" style={{ '--rd': '300ms' } as CSSProperties} className="lp-steps-line" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden>
              <path d="M40 80 C 140 0, 240 0, 300 60 S 460 120, 520 60 S 680 0, 740 60 S 900 120, 960 50" fill="none" stroke="#e2b863" strokeWidth="2.5" strokeDasharray="7 9" />
            </svg>
            {STEPS.map((s) => (
              <div key={s.n} className="lp-step" data-reveal="up" style={{ '--i': s.n, '--rd': `${s.n * 120}ms` } as CSSProperties}>
                <span className="lp-step-ico">
                  <Icon name={s.icon} size={28} />
                  <i>{s.n}</i>
                </span>
                <b>{lt(`steps.${s.n}.t` as LandingKey)}</b>
                <span>{lt(`steps.${s.n}.d` as LandingKey)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ───────── Check a credential ───────── */}
      <section className="lp-checkband">
        <div className="ld-container lp-checkband-inner">
          <div data-reveal="left">
            <CheckForm />
          </div>
          <div className="lp-shows" data-reveal="right" style={{ '--rd': '120ms' } as CSSProperties}>
            <Eyebrow k="shows.eyebrow" light />
            <h2>{lt('shows.heading')}</h2>
            <p>{lt('shows.sub')}</p>
            <ul>
              {(['shows.1', 'shows.2', 'shows.3', 'shows.4'] as const).map((k, i) => (
                <li key={k} data-reveal="up" style={{ '--rd': `${200 + i * 100}ms` } as CSSProperties}>
                  <span className="lp-shows-n">{String(i + 1).padStart(2, '0')}</span>
                  {lt(k)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ───────── FAQ ───────── */}
      <section id="faq" className="ld-container lp-faq">
        <div className="lp-faq-head" data-reveal="left">
          <Eyebrow k="faq.eyebrow" />
          <h2>{lt('faq.heading')}</h2>
          <p>{lt('faq.sub')}</p>
          <Link href="/complaints" className="lp-btn lp-btn-dark">
            <Icon name="message" size={16} /> {lt('nav.helpSub')}
          </Link>
        </div>
        <div className="lp-faq-list">
          {[1, 2, 3, 4, 5].map((n) => {
            const open = faq === n;
            return (
              <div key={n} className={`lp-faq-item${open ? ' open' : ''}`} data-reveal="up" style={{ '--rd': `${n * 80}ms` } as CSSProperties}>
                <button type="button" aria-expanded={open} onClick={() => setFaq(open ? 0 : n)}>
                  <span>{lt(`faq.${n}.q` as LandingKey)}</span>
                  <span className="lp-faq-plus">
                    <Icon name={open ? 'x' : 'plus'} size={16} />
                  </span>
                </button>
                <div className="lp-faq-a" hidden={!open}>
                  {lt(`faq.${n}.a` as LandingKey)}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <LandingFooter />
    </div>
  );
}
