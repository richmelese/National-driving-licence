'use client';

import { LICENCE_CATEGORIES, Role, TINT_PERMIT_TYPE_INFO, TintPermitType } from '@dms/shared';
import Link from 'next/link';
import { CSSProperties, useEffect, useState } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { ErrorBox, useApi } from '@/components/ui';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

interface Dashboard {
  scope: string;
  generatedAt: string;
  drivers: number;
  licences: { byStatus: Record<string, number>; byRegion: Record<string, number>; activeByCategory: Record<string, number> };
  tint: { byStatus: Record<string, number>; activeByType: Record<string, number>; overdueApplications: number; violationsLast6Months: number };
  legacy: Record<string, number>;
}

const EMBLEM = '/Emblem_of_Ethiopia.svg.webp';
const sum = (o?: Record<string, number>) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const nice = (k: string) => k.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const pct = (v: number, of: number) => (of ? Math.round((v / of) * 100) : 0);

/** Categorical slots 1–5 of the validated reference palette (identity of tint permit types). */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
/** Status colours: reserved for state, always shown with a text label. */
const STATUS: Record<string, string> = {
  ACTIVE: 'var(--ok)', VERIFIED: 'var(--ok)', CONVERTED: '#0f766e',
  SUSPENDED: '#d97706', SUSPICIOUS: '#d97706', PENDING: '#94a3b8',
  REVOKED: 'var(--bad)', FORGED: 'var(--bad)', EXPIRED: '#64748b',
};

/** Animates a number from 0 to its value (skipped when the user prefers reduced motion). */
function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setV(target);
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

// ───────────── KPI tile ─────────────

/** Ring gauge for a share (0–100); the number beside it carries the meaning, the ring only illustrates it. */
function Ring({ ratio, caption }: { ratio: number; caption: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(Math.max(0, Math.min(100, ratio))));
    return () => cancelAnimationFrame(id);
  }, [ratio]);
  return (
    <div className="db-kpi-ring" role="img" aria-label={`${ratio}% ${caption}`}>
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle cx="32" cy="32" r={r} className="track" />
        <circle cx="32" cy="32" r={r} className="fill" strokeDasharray={c} strokeDashoffset={c * (1 - shown / 100)} />
      </svg>
      <span>{ratio}%</span>
    </div>
  );
}

function Kpi({ label, value, icon, tone, sub, href, ratio, ratioCaption = '', cta, status }: {
  label: string; value: number; icon: IconName; tone: string; sub: string; href?: string; ratio?: number; ratioCaption?: string; cta?: string; status?: 'ok' | 'bad';
}) {
  const n = useCountUp(value);
  const body = (
    <>
      <Icon name={icon} size={120} className="db-kpi-mark" />
      <div className="db-kpi-top">
        <span className="db-kpi-ico"><Icon name={icon} size={20} /></span>
        <span className="db-kpi-label">{label}</span>
      </div>
      <div className="db-kpi-mid">
        <div className="db-kpi-value">{n.toLocaleString()}</div>
        {ratio !== undefined && <Ring ratio={ratio} caption={ratioCaption} />}
        {status && (
          <span className={`db-kpi-chip ${status}`}>
            <Icon name={status === 'ok' ? 'checkCircle' : 'alert'} size={13} /> {status === 'ok' ? 'On track' : 'Needs action'}
          </span>
        )}
      </div>
      <div className="db-kpi-sub">{sub}</div>
      {href && (
        <div className="db-kpi-foot">
          <span>{cta ?? 'Open'}</span>
          <Icon name="arrow" size={14} />
        </div>
      )}
    </>
  );
  const style = { '--tone': tone } as CSSProperties;
  return href ? (
    <Link href={href} className="db-kpi" style={style}>{body}</Link>
  ) : (
    <div className="db-kpi" style={style}>{body}</div>
  );
}

// ───────────── Charts ─────────────

function Panel({ title, hint, total, children, className = '' }: { title: string; hint?: string; total?: number; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card db-panel ${className}`}>
      <header className="db-panel-head">
        <div>
          <h2>{title}</h2>
          {hint && <p>{hint}</p>}
        </div>
        {total !== undefined && <span className="total">Total {total.toLocaleString()}</span>}
      </header>
      {children}
    </section>
  );
}

/** Vertical columns, one per category, value labels only on non-zero columns. */
function Columns({ data, labels }: { data: Record<string, number>; labels: string[] }) {
  const max = Math.max(1, ...labels.map((k) => data[k] ?? 0));
  const ticks = [max, Math.round(max / 2), 0];
  return (
    <div className="db-cols">
      <div className="db-cols-axis" aria-hidden>
        {ticks.map((t, i) => <span key={i}>{t}</span>)}
      </div>
      <div className="db-cols-plot" role="list">
        {labels.map((k) => {
          const v = data[k] ?? 0;
          return (
            <div key={k} className={`db-col${v ? '' : ' zero'}`} role="listitem" title={`${k}: ${v} valid licence${v === 1 ? '' : 's'}`}>
              <div className="db-col-bar-wrap">
                {v > 0 && <span className="db-col-val">{v}</span>}
                <div className="db-col-bar" style={{ height: v ? `${Math.max(3, (v / max) * 100)}%` : 3 }} />
              </div>
              <span className="db-col-k">{k}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Donut with a 2px gap between segments, total in the middle and a labelled legend. */
function Donut({ data, labels, colors, centre }: { data: Record<string, number>; labels: string[]; colors: (k: string, i: number) => string; centre: string }) {
  const total = labels.reduce((a, k) => a + (data[k] ?? 0), 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  const gap = total && labels.filter((k) => data[k]).length > 1 ? 2.5 : 0;
  let offset = 0;
  return (
    <div className="db-donut">
      <svg viewBox="0 0 140 140" role="img" aria-label={labels.map((k) => `${nice(k)} ${data[k] ?? 0}`).join(', ')}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="var(--line-2)" strokeWidth="16" />
        {total > 0 &&
          labels.map((k, i) => {
            const v = data[k] ?? 0;
            if (!v) return null;
            const len = (v / total) * C;
            const seg = (
              <circle
                key={k}
                className="db-seg"
                cx="70"
                cy="70"
                r={R}
                fill="none"
                stroke={colors(k, i)}
                strokeWidth="16"
                strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 70 70)"
              >
                <title>{`${nice(k)}: ${v} (${pct(v, total)}%)`}</title>
              </circle>
            );
            offset += len;
            return seg;
          })}
        <text x="70" y="68" textAnchor="middle" className="db-donut-n">{total.toLocaleString()}</text>
        <text x="70" y="86" textAnchor="middle" className="db-donut-l">{centre}</text>
      </svg>
      <ul className="db-legend">
        {labels.map((k, i) => {
          const v = data[k] ?? 0;
          return (
            <li key={k} className={v ? '' : 'zero'}>
              <i style={{ background: colors(k, i) }} />
              <span className="name">{nice(k)}</span>
              <b>{v.toLocaleString()}</b>
              <span className="pct">{pct(v, total)}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Ranked horizontal bars, largest first; zero rows are listed once at the end. */
function Ranked({ data, labels, tone = 'var(--brand)', raw = false }: { data: Record<string, number>; labels?: string[]; tone?: string; raw?: boolean }) {
  const label = raw ? (k: string) => k : nice;
  const keys = (labels ?? Object.keys(data)).slice().sort((a, b) => (data[b] ?? 0) - (data[a] ?? 0));
  const nonZero = keys.filter((k) => data[k]);
  const zero = keys.filter((k) => !data[k]);
  const max = Math.max(1, ...nonZero.map((k) => data[k]!));
  if (!nonZero.length) return <div className="empty">No records yet</div>;
  return (
    <>
      <ol className="db-ranked" style={{ '--tone': tone } as CSSProperties}>
        {nonZero.map((k, i) => (
          <li key={k} title={`${label(k)}: ${data[k]}`}>
            <span className="rank">{i + 1}</span>
            <span className="name">{label(k)}</span>
            <span className="track"><span style={{ width: `${(data[k]! / max) * 100}%` }} /></span>
            <b>{data[k]!.toLocaleString()}</b>
          </li>
        ))}
      </ol>
      {zero.length > 0 && <p className="db-zero">None yet: {zero.map(label).join(', ')}</p>}
    </>
  );
}

/** One segmented bar for a pipeline, with a labelled breakdown below. */
function Pipeline({ data, labels }: { data: Record<string, number>; labels: string[] }) {
  const total = labels.reduce((a, k) => a + (data[k] ?? 0), 0);
  if (!total) return <div className="empty">No legacy licences entered yet</div>;
  return (
    <>
      <div className="db-pipe" role="img" aria-label={labels.map((k) => `${nice(k)} ${data[k] ?? 0}`).join(', ')}>
        {labels.map((k) => (data[k] ? <span key={k} style={{ flexGrow: data[k], background: STATUS[k] }} title={`${nice(k)}: ${data[k]}`} /> : null))}
      </div>
      <ul className="db-pipe-legend">
        {labels.map((k) => (
          <li key={k} className={data[k] ? '' : 'zero'}>
            <i style={{ background: STATUS[k] }} />
            <span>{nice(k)}</span>
            <b>{(data[k] ?? 0).toLocaleString()}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

// ───────────── Page ─────────────

const ACTIONS: { label: string; href: string; icon: IconName; roles: Role[] }[] = [
  { label: 'Register a driver', href: '/drivers', icon: 'users', roles: ['LICENSING_OFFICER', 'REGIONAL_SCREENER', 'TRAINING_INSTITUTION'] },
  { label: 'Licence applications', href: '/applications', icon: 'check', roles: ['LICENSING_OFFICER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR'] },
  { label: 'Tint permits', href: '/tint', icon: 'car', roles: ['REGIONAL_SCREENER', 'MEDICAL_BOARD', 'POLICE_COMMISSION', 'MOFA_PROTOCOL', 'MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'TINT_INSTALLER', 'INSPECTION_STATION'] },
  { label: 'National reports', href: '/reports', icon: 'chart', roles: ['MOL_REVIEWER', 'LEAD_EXECUTIVE', 'MINISTER', 'LICENSING_SUPERVISOR', 'ANALYST', 'AUDITOR', 'REGIONAL_SUPERVISOR'] },
  { label: 'Verify a credential', href: '/verify', icon: 'qr', roles: [] },
];

export default function DashboardPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { data, error } = useApi<Dashboard>('/reports/dashboard');
  const actions = ACTIONS.filter((a) => !a.roles.length || hasRole(user, ...a.roles)).slice(0, 4);

  const licTotal = sum(data?.licences.byStatus);
  const active = data?.licences.byStatus.ACTIVE ?? 0;
  const tintActive = sum(data?.tint.activeByType);
  const tintApps = sum(data?.tint.byStatus);
  const tintTypes = Object.keys(TINT_PERMIT_TYPE_INFO) as TintPermitType[];

  return (
    <>
      <section className="db-hero">
        <div className="db-hero-grid" aria-hidden />
        <div className="db-hero-main">
          <span className="db-emblem">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={EMBLEM} alt="" />
          </span>
          <div>
            <p className="db-eyebrow">{t('dashboard')}</p>
            <h1>
              {greeting()}, <span className="gold">{user?.fullName.split(' ')[0]}</span>
            </h1>
            <p className="db-hero-sub">
              <span className="db-live"><span /> Live</span>
              {data ? `${data.scope} overview · updated ${new Date(data.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Loading the latest figures…'}
            </p>
          </div>
        </div>
        {actions.length > 0 && (
          <nav className="db-actions" aria-label="Quick actions">
            {actions.map((a) => (
              <Link key={a.href} href={a.href}>
                <Icon name={a.icon} size={16} /> {a.label}
              </Link>
            ))}
          </nav>
        )}
        <div className="db-hero-flag" aria-hidden><span /><span /><span /></div>
      </section>

      <ErrorBox error={error} />
      {!data && !error && (
        <div className="db-skeleton" aria-busy="true" aria-label="Loading dashboard">
          {Array.from({ length: 4 }, (_, i) => <div key={i} />)}
        </div>
      )}

      {data && (
        <>
          <div className="db-kpis">
            <Kpi icon="users" tone="#1d5d55" label="Registered drivers" value={data.drivers} sub="One person, one NDIN" href="/drivers" cta="View driver registry" />
            <Kpi
              icon="card"
              tone="#257de0"
              label="Active licences"
              value={active}
              sub={`of ${licTotal.toLocaleString()} licences on record`}
              ratio={pct(active, licTotal)}
              ratioCaption="of licences on record are active"
              href="/licences"
              cta="View licences"
            />
            <Kpi
              icon="car"
              tone="#c9973f"
              label="Active tint permits"
              value={tintActive}
              sub={`from ${tintApps.toLocaleString()} applications in total`}
              ratio={pct(tintActive, tintApps)}
              ratioCaption="of tint applications are active permits"
              href="/tint"
              cta="View tint permits"
            />
            <Kpi
              icon={data.tint.overdueApplications ? 'alert' : 'checkCircle'}
              tone={data.tint.overdueApplications ? '#b42318' : '#117a3d'}
              label="Overdue tint applications"
              value={data.tint.overdueApplications}
              sub={data.tint.overdueApplications ? 'Past their decision deadline' : 'Every application is within its deadline'}
              status={data.tint.overdueApplications ? 'bad' : 'ok'}
              href="/tint"
              cta={data.tint.overdueApplications ? 'Review overdue' : 'View applications'}
            />
          </div>

          <div className="db-grid db-grid-a">
            <Panel title="Valid licences by category" hint="Categories currently valid on a licence" total={sum(data.licences.activeByCategory)}>
              <Columns data={data.licences.activeByCategory} labels={[...LICENCE_CATEGORIES]} />
            </Panel>
            <Panel title="Licences by status" hint="Every licence card on record">
              <Donut data={data.licences.byStatus} labels={['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED']} colors={(k) => STATUS[k]!} centre="licences" />
            </Panel>
          </div>

          <div className="db-grid db-grid-b">
            <Panel title="Active tint permits by type">
              <Donut data={data.tint.activeByType} labels={tintTypes} colors={(_, i) => SERIES[i % SERIES.length]!} centre="permits" />
              <div className="db-callout">
                <Icon name="penalty" size={18} />
                <span><b>{data.tint.violationsLast6Months.toLocaleString()}</b> tint violations recorded at roadside checks in the last 6 months</span>
              </div>
            </Panel>
            <Panel title="Legacy licence conversion" hint="Old regional and paper licences moving to the national licence" total={sum(data.legacy)}>
              <Pipeline data={data.legacy} labels={['PENDING', 'VERIFIED', 'SUSPICIOUS', 'FORGED', 'CONVERTED']} />
            </Panel>
          </div>

          <div className="db-grid db-grid-b">
            <Panel title="Tint applications by status" total={tintApps}>
              <Ranked data={data.tint.byStatus} tone="#c9973f" />
            </Panel>
            <Panel title="Licences by region" total={sum(data.licences.byRegion)}>
              <Ranked data={data.licences.byRegion} raw />
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
