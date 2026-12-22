'use client';

/**
 * Animated sample national driving-licence card drawn in pure SVG (ported from the sister
 * project's landing page). The draw → fill → details → QR → shine sequence lives in
 * landing.css under `.idcard-animated` and is switched off for prefers-reduced-motion.
 * With `animated`, the sequence replays `repeatDelay` ms after it finishes.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLandingT } from './landing-i18n';

const INK = '#0f3b37';
const EMBLEM = '/Emblem_of_Ethiopia.svg.webp';

/** Deterministic pseudo-QR so server and client render identically. */
function buildQrPath(size: number, x0: number, y0: number, cell: number) {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  let d = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8);
      if (!inFinder && rnd() > 0.52) d += `M${(x0 + c * cell).toFixed(2)} ${(y0 + r * cell).toFixed(2)}h${cell}v${cell}h-${cell}z`;
    }
  }
  return d;
}

const QR_SIZE = 25;
const QR_CELL = 3.92;
const QR_X = 386;
const QR_Y = 162;
const QR_PATH = buildQrPath(QR_SIZE, QR_X, QR_Y, QR_CELL);
const FINDERS: Array<[number, number]> = [
  [0, 0],
  [QR_SIZE - 7, 0],
  [0, QR_SIZE - 7],
];

const FIELDS = [
  ['card.fullName', 170],
  ['card.ndin', 120],
  ['card.category', 70],
  ['card.validUntil', 90],
] as const;

/** Header text may not run into the class pill; squeeze it only when it would. */
const HEAD_MAX = 310;
function fit(text: string, fontSize: number, letterSpacing: number) {
  const ethiopic = /[\u1200-\u139F]/.test(text);
  const est = text.length * (fontSize * (ethiopic ? 0.95 : 0.66) + letterSpacing);
  return est > HEAD_MAX ? { textLength: HEAD_MAX, lengthAdjust: 'spacingAndGlyphs' as const } : {};
}

interface IdCardSvgProps {
  /** Unique prefix for SVG defs when several cards render on one page. */
  idPrefix: string;
  animated?: boolean;
  /** Pause (ms) before the drawing animation replays; null or negative disables replay. */
  repeatDelay?: number | null;
  className?: string;
}

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function IdCardSvg({ idPrefix, animated = false, repeatDelay = 3000, className }: IdCardSvgProps) {
  const t = useLandingT();
  const [cycle, setCycle] = useState(0);
  const [fading, setFading] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleRepeat = useCallback(() => {
    if (!animated || repeatDelay === null || repeatDelay < 0 || reducedMotion()) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (fadeRef.current) clearTimeout(fadeRef.current);
    timeoutRef.current = setTimeout(() => {
      setFading(true);
      fadeRef.current = setTimeout(() => {
        setCycle((c) => c + 1);
        setFading(false);
      }, 250);
    }, repeatDelay);
  }, [animated, repeatDelay]);

  useEffect(() => {
    if (!animated || repeatDelay === null || repeatDelay < 0 || reducedMotion()) return;
    // Fallback in case animationend never fires (background tab etc.): 3.6s is the sequence length.
    fallbackRef.current = setTimeout(scheduleRepeat, 3600);
    return () => {
      for (const r of [fallbackRef, timeoutRef, fadeRef]) if (r.current) clearTimeout(r.current);
    };
  }, [animated, repeatDelay, cycle, scheduleRepeat]);

  const id = (name: string) => `${idPrefix}-${cycle}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;
  const country = t('card.country');
  const licence = t('card.licence');

  return (
    <svg
      key={cycle}
      viewBox="0 0 520 330"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={t('card.aria')}
      onAnimationEnd={(e) => {
        if (e.animationName === 'ic-shine') {
          if (fallbackRef.current) clearTimeout(fallbackRef.current);
          scheduleRepeat();
        }
      }}
      className={`${animated ? 'idcard-animated' : ''} ${className ?? ''}`}
      style={{ width: '100%', height: 'auto', overflow: 'visible', opacity: fading ? 0 : 1, transition: fading ? 'opacity 250ms ease-out' : 'none' }}
    >
      <defs>
        <linearGradient id={id('bg')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbf8ef" />
          <stop offset="1" stopColor="#eef5f2" />
        </linearGradient>
        <linearGradient id={id('band')} x1="0" x2="1">
          <stop offset="0" stopColor={INK} />
          <stop offset="1" stopColor="#1d5d55" />
        </linearGradient>
        <linearGradient id={id('shine')} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".75" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id('chip')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f3d58d" />
          <stop offset="1" stopColor="#c9973f" />
        </linearGradient>
        <clipPath id={id('clip')}>
          <rect x="0" y="0" width="520" height="330" rx="22" />
        </clipPath>
      </defs>

      {/* Card body */}
      <g className="ic-body">
        <rect x="0" y="0" width="520" height="330" rx="22" fill={url('bg')} />
        <g clipPath={url('clip')} opacity=".18" fill="none" stroke="#1d5d55" strokeWidth="1">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M-20 ${120 + i * 14} C 120 ${80 + i * 14}, 260 ${170 + i * 14}, 540 ${110 + i * 14}`} />
          ))}
        </g>
        <path d="M0 22 A22 22 0 0 1 22 0 H498 A22 22 0 0 1 520 22 V76 H0 Z" fill={url('band')} />
        <g clipPath={url('clip')}>
          <rect x="0" y="312" width="520" height="6" fill="#078930" />
          <rect x="0" y="318" width="520" height="6" fill="#fcdd09" />
          <rect x="0" y="324" width="520" height="6" fill="#da121a" />
          <image href={EMBLEM} x="251" y="312" width="18" height="18" preserveAspectRatio="xMidYMid meet" />
        </g>
      </g>

      {/* Gold outline (drawn first) */}
      <rect className="ic-outline" x="1.5" y="1.5" width="517" height="327" rx="21" fill="none" stroke="#e2b863" strokeWidth="3" pathLength={1000} />

      {/* Header: national emblem + title */}
      <g className="ic-head">
        <circle cx="46" cy="38" r="26" fill="#fff" stroke="#e2b863" strokeWidth="2" />
        <image href={EMBLEM} x="24" y="16" width="44" height="44" preserveAspectRatio="xMidYMid meet" />
        <text x="86" y="33" fill="#fff" fontSize="14" fontWeight="700" letterSpacing="0.8" {...fit(country, 14, 0.8)}>
          {country}
        </text>
        <text x="86" y="56" fill="#e2b863" fontSize="13" fontWeight="600" letterSpacing="2.2" {...fit(licence, 13, 2.2)}>
          {licence}
        </text>
        <rect x="410" y="24" width="86" height="28" rx="14" fill="#e2b863" fillOpacity=".18" stroke="#e2b863" />
        <text x="453" y="43" fill="#e2b863" fontSize="11.5" fontWeight="700" textAnchor="middle" letterSpacing="1.5">
          {t('card.class')}
        </text>
      </g>

      {/* Photo + chip */}
      <g className="ic-photo">
        <rect x="28" y="98" width="112" height="140" rx="12" fill="#dfe9e6" stroke="#1d5d55" strokeOpacity=".35" strokeWidth="1.5" />
        <circle cx="84" cy="150" r="26" fill="#9db8b2" />
        <path d="M42 238 C 46 198, 122 198, 126 238 Z" fill="#9db8b2" />
        <rect x="28" y="250" width="112" height="44" rx="10" fill={url('chip')} />
        <path d="M28 272 H140 M66 250 V294 M102 250 V294" stroke="#a87a2c" strokeOpacity=".5" />
      </g>

      {/* Data fields */}
      <g className="ic-fields">
        {FIELDS.map(([label, w], i) => (
          <g key={label} className="ic-field" style={{ ['--i' as string]: i }}>
            <text x="164" y={112 + i * 48} fill="#5f7a75" fontSize="10" fontWeight="600" letterSpacing="1.4">
              {t(label)}
            </text>
            <rect className="ic-bar" x="164" y={120 + i * 48} width={w} height="11" rx="5.5" fill={INK} opacity={i === 0 ? 0.85 : 0.55} />
          </g>
        ))}
      </g>

      {/* QR code */}
      <g className="ic-qr">
        <rect x="374" y="150" width="122" height="122" rx="10" fill="#fff" stroke="#e2b863" strokeWidth="2" />
        <path d={QR_PATH} fill={INK} />
        {FINDERS.map(([fx, fy]) => (
          <g key={`${fx}-${fy}`}>
            <rect x={QR_X + fx * QR_CELL} y={QR_Y + fy * QR_CELL} width={QR_CELL * 7} height={QR_CELL * 7} fill={INK} />
            <rect x={QR_X + (fx + 1) * QR_CELL} y={QR_Y + (fy + 1) * QR_CELL} width={QR_CELL * 5} height={QR_CELL * 5} fill="#fff" />
            <rect x={QR_X + (fx + 2) * QR_CELL} y={QR_Y + (fy + 2) * QR_CELL} width={QR_CELL * 3} height={QR_CELL * 3} fill={INK} />
          </g>
        ))}
        <text x="435" y="294" fill="#5f7a75" fontSize="9.5" fontWeight="600" textAnchor="middle" letterSpacing="1.4">
          {t('card.scan')}
        </text>
      </g>

      {/* Verified badge */}
      <g transform="translate(470 100)">
        <g className="ic-check">
          <circle r="18" fill="#078930" />
          <path d="M-8 0 l5 5 l10 -11" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>

      {/* Shine sweep */}
      {animated && (
        <g clipPath={url('clip')}>
          <g className="ic-shine">
            <rect x="210" y="-60" width="70" height="460" fill={url('shine')} transform="rotate(22 260 165)" opacity=".7" />
          </g>
        </g>
      )}
    </svg>
  );
}
