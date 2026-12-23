'use client';

/**
 * Animated SAMPLE national driving-licence card drawn in pure SVG, laid out like the new national
 * card: bilingual header with ETH code and flag, issuing-authority band, photo, licence number,
 * dates, QR code and the row of licence categories. It carries placeholder bars, never a real
 * person's details, and no signature. The draw → fill → details → QR → shine sequence lives in
 * landing.css under `.idcard-animated` and is switched off for prefers-reduced-motion.
 * With `animated`, the sequence replays `repeatDelay` ms after it finishes.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLandingT } from './landing-i18n';

const NAVY = '#1f3f7a';
const BLUE = '#2f5ea8';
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
const QR_CELL = 2.8;
const QR_X = 426;
const QR_Y = 132;
const QR_PATH = buildQrPath(QR_SIZE, QR_X, QR_Y, QR_CELL);
const FINDERS: Array<[number, number]> = [
  [0, 0],
  [QR_SIZE - 7, 0],
  [0, QR_SIZE - 7],
];

/** Data fields: label key, bar width, column x, row y. */
const FIELDS = [
  ['card.fullName', 150, 140, 136],
  ['card.dob', 74, 140, 178],
  ['card.phone', 84, 250, 178],
  ['card.issue', 74, 140, 218],
  ['card.expiry', 74, 250, 218],
] as const;

type Kind = 'moto' | 'car' | 'truck' | 'bus';
/** The card's category row; `held` ones print dark, the rest are greyed like an unissued class. */
const CATS: { code: string; kind: Kind; held: boolean }[] = [
  { code: 'A1', kind: 'moto', held: false },
  { code: 'A2', kind: 'moto', held: false },
  { code: 'A3', kind: 'moto', held: false },
  { code: 'B1', kind: 'car', held: true },
  { code: 'B2', kind: 'car', held: true },
  { code: 'C1', kind: 'truck', held: true },
  { code: 'C2', kind: 'truck', held: false },
  { code: 'D1', kind: 'bus', held: true },
  { code: 'D2', kind: 'bus', held: true },
  { code: 'D3', kind: 'bus', held: false },
];

/** Tiny vehicle glyphs on a 24×12 box. */
function Glyph({ kind, color }: { kind: Kind; color: string }) {
  if (kind === 'moto')
    return (
      <g fill="none" stroke={color} strokeWidth="1.6">
        <circle cx="5" cy="9" r="3" />
        <circle cx="19" cy="9" r="3" />
        <path d="M5 9 L10 3 H15 L19 9 M10 3 L12 9" />
      </g>
    );
  if (kind === 'car')
    return (
      <g fill={color}>
        <path d="M2 8 L5 3 H17 L21 8 H23 V11 H1 V8Z" />
        <circle cx="6" cy="11" r="2" fill="#fff" stroke={color} />
        <circle cx="18" cy="11" r="2" fill="#fff" stroke={color} />
      </g>
    );
  if (kind === 'truck')
    return (
      <g fill={color}>
        <rect x="1" y="1" width="14" height="9" />
        <path d="M15 4 H20 L23 7 V10 H15Z" />
        <circle cx="5" cy="11" r="2" fill="#fff" stroke={color} />
        <circle cx="19" cy="11" r="2" fill="#fff" stroke={color} />
      </g>
    );
  return (
    <g fill={color}>
      <rect x="1" y="1" width="22" height="9" rx="2" />
      <rect x="3" y="3" width="4" height="3" fill="#fff" />
      <rect x="9" y="3" width="4" height="3" fill="#fff" />
      <rect x="15" y="3" width="4" height="3" fill="#fff" />
      <circle cx="6" cy="11" r="2" fill="#fff" stroke={color} />
      <circle cx="18" cy="11" r="2" fill="#fff" stroke={color} />
    </g>
  );
}

/** Header text may not run into the ETH badge; squeeze it only when it would. */
function fit(text: string, fontSize: number, letterSpacing: number, max: number) {
  const ethiopic = /[\u1200-\u139F]/.test(text);
  const est = text.length * (fontSize * (ethiopic ? 0.95 : 0.66) + letterSpacing);
  return est > max ? { textLength: max, lengthAdjust: 'spacingAndGlyphs' as const } : {};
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
  const title = /[\u1200-\u139F]/.test(licence) ? licence : `የመንጃ ፈቃድ · ${licence}`;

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
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".55" stopColor="#f2f6fc" />
          <stop offset="1" stopColor="#e3ecf8" />
        </linearGradient>
        <linearGradient id={id('band')} x1="0" x2="1">
          <stop offset="0" stopColor={NAVY} />
          <stop offset="1" stopColor={BLUE} />
        </linearGradient>
        <linearGradient id={id('shine')} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".75" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={id('clip')}>
          <rect x="0" y="0" width="520" height="330" rx="18" />
        </clipPath>
      </defs>

      {/* Card body: white-to-blue security background with guilloche lines and a SAMPLE watermark */}
      <g className="ic-body">
        <rect x="0" y="0" width="520" height="330" rx="18" fill={url('bg')} />
        <g clipPath={url('clip')} opacity=".14" fill="none" stroke={BLUE} strokeWidth="1">
          {Array.from({ length: 16 }, (_, i) => (
            <path key={i} d={`M-20 ${96 + i * 13} C 130 ${60 + i * 13}, 300 ${150 + i * 13}, 540 ${86 + i * 13}`} />
          ))}
          <circle cx="330" cy="190" r="70" />
          <circle cx="330" cy="190" r="52" />
          <circle cx="330" cy="190" r="34" />
        </g>
        <text x="330" y="215" fill={BLUE} fillOpacity=".08" fontSize="58" fontWeight="800" textAnchor="middle" letterSpacing="8" transform="rotate(-14 330 190)">
          {t('card.class')}
        </text>
        <rect x="0" y="62" width="520" height="22" fill={url('band')} />
        <g clipPath={url('clip')}>
          <rect x="0" y="321" width="520" height="3" fill="#078930" />
          <rect x="0" y="324" width="520" height="3" fill="#fcdd09" />
          <rect x="0" y="327" width="520" height="3" fill="#da121a" />
        </g>
      </g>

      {/* Outline (drawn first) */}
      <rect className="ic-outline" x="1.5" y="1.5" width="517" height="327" rx="17" fill="none" stroke={BLUE} strokeWidth="3" pathLength={1000} />

      {/* Header: emblem, bilingual title, ETH code + flag, issuing band */}
      <g className="ic-head">
        <circle cx="34" cy="32" r="20" fill="#fff" stroke={BLUE} strokeOpacity=".35" />
        <image href={EMBLEM} x="17" y="15" width="34" height="34" preserveAspectRatio="xMidYMid meet" />
        <text x="64" y="26" fill="#475569" fontSize="9.5" fontWeight="600" letterSpacing="0.6" {...fit(country, 9.5, 0.6, 300)}>
          {country}
        </text>
        <text x="64" y="47" fill={NAVY} fontSize="15" fontWeight="800" letterSpacing="0.6" {...fit(title, 15, 0.6, 300)}>
          {title}
        </text>
        <rect x="392" y="16" width="56" height="30" rx="6" fill="#fff" stroke={NAVY} strokeWidth="2" />
        <text x="420" y="37" fill={NAVY} fontSize="15" fontWeight="800" textAnchor="middle" letterSpacing="1">
          ETH
        </text>
        <g transform="translate(456 16)">
          <rect width="46" height="10" fill="#078930" />
          <rect y="10" width="46" height="10" fill="#fcdd09" />
          <rect y="20" width="46" height="10" fill="#da121a" />
          <circle cx="23" cy="15" r="7" fill="#1d4ed8" />
          <path d="M23 9.5 l1.6 3.6 3.9.4-2.9 2.6.8 3.8-3.4-2-3.4 2 .8-3.8-2.9-2.6 3.9-.4z" fill="#fcdd09" />
          <rect width="46" height="30" fill="none" stroke="#cbd5e1" />
        </g>
        <rect x="14" y="66" width="28" height="14" rx="3" fill="#fff" />
        <text x="28" y="77" fill={NAVY} fontSize="10" fontWeight="800" textAnchor="middle">
          AA
        </text>
        <text x="52" y="77" fill="#fff" fontSize="9.5" fontWeight="500" letterSpacing="0.3">
          {t('card.issued')}
        </text>
      </g>

      {/* Photo */}
      <g className="ic-photo">
        <rect x="20" y="98" width="104" height="132" rx="10" fill="#dbe4f0" stroke={BLUE} strokeOpacity=".35" strokeWidth="1.5" />
        <circle cx="72" cy="146" r="25" fill="#9fb2cc" />
        <path d="M32 230 C 36 190, 108 190, 112 230 Z" fill="#9fb2cc" />
        <text x="72" y="244" fill="#64748b" fontSize="8" fontWeight="600" textAnchor="middle" letterSpacing="1">
          {t('card.class')}
        </text>
      </g>

      {/* Licence number + data fields */}
      <g className="ic-fields">
        <g className="ic-field" style={{ ['--i' as string]: 0 }}>
          <text x="140" y="112" fill="#64748b" fontSize="8.5" fontWeight="700" letterSpacing="1.2">
            {t('card.ndin')}
          </text>
          <text x="140" y="128" fill={NAVY} fontSize="17" fontWeight="800" letterSpacing="1.5">
            ETH 000 000 000
          </text>
        </g>
        {FIELDS.map(([label, w, x, y], i) => (
          <g key={label} className="ic-field" style={{ ['--i' as string]: i + 1 }}>
            <circle cx={x + 3} cy={y + 3} r="3" fill={BLUE} opacity=".7" />
            <text x={x + 10} y={y + 6} fill="#64748b" fontSize="8.5" fontWeight="700" letterSpacing="1.1">
              {t(label)}
            </text>
            <rect className="ic-bar" x={x} y={y + 11} width={w} height="10" rx="5" fill={NAVY} opacity={i === 0 ? 0.85 : 0.5} />
          </g>
        ))}
        {/* second, smaller ghost photo as on the new card */}
        <g opacity=".35">
          <rect x="356" y="130" width="52" height="64" rx="6" fill="none" stroke={BLUE} />
          <circle cx="382" cy="154" r="11" fill={BLUE} />
          <path d="M363 194 C 366 174, 398 174, 401 194 Z" fill={BLUE} />
        </g>
      </g>

      {/* QR code */}
      <g className="ic-qr">
        <rect x="418" y="124" width="86" height="86" rx="8" fill="#fff" stroke={BLUE} strokeOpacity=".5" strokeWidth="1.5" />
        <path d={QR_PATH} fill="#0f172a" />
        {FINDERS.map(([fx, fy]) => (
          <g key={`${fx}-${fy}`}>
            <rect x={QR_X + fx * QR_CELL} y={QR_Y + fy * QR_CELL} width={QR_CELL * 7} height={QR_CELL * 7} fill="#0f172a" />
            <rect x={QR_X + (fx + 1) * QR_CELL} y={QR_Y + (fy + 1) * QR_CELL} width={QR_CELL * 5} height={QR_CELL * 5} fill="#fff" />
            <rect x={QR_X + (fx + 2) * QR_CELL} y={QR_Y + (fy + 2) * QR_CELL} width={QR_CELL * 3} height={QR_CELL * 3} fill="#0f172a" />
          </g>
        ))}
        <text x="461" y="224" fill="#64748b" fontSize="8" fontWeight="700" textAnchor="middle" letterSpacing="1.1">
          {t('card.scan')}
        </text>
      </g>

      {/* Category row */}
      <g className="ic-cats">
        <text x="20" y="262" fill="#64748b" fontSize="8.5" fontWeight="700" letterSpacing="1.2">
          {t('card.categories')}
        </text>
        {CATS.map((c, i) => {
          const x = 20 + i * 48.4;
          const color = c.held ? '#fff' : '#94a3b8';
          return (
            <g key={c.code} transform={`translate(${x} 268)`}>
              <rect width="42" height="44" rx="6" fill={c.held ? NAVY : '#eef2f7'} stroke={c.held ? NAVY : '#cbd5e1'} />
              <g transform="translate(9 7)">
                <Glyph kind={c.kind} color={color} />
              </g>
              <text x="21" y="37" fill={color} fontSize="11" fontWeight="800" textAnchor="middle">
                {c.code}
              </text>
            </g>
          );
        })}
      </g>

      {/* Verified badge */}
      <g transform="translate(500 122)">
        <g className="ic-check">
          <circle r="14" fill="#078930" stroke="#fff" strokeWidth="2.5" />
          <path d="M-6 0 l4 4 l8 -9" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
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
