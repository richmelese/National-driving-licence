'use client';

import { ReactNode, useEffect } from 'react';
import { Icon, IconName } from '@/components/Icons';

export type Tone = '' | 'gold' | 'blue' | 'red';

/** KPI tile in the house style (icon, label, big number, optional note). */
export function Kpi({ icon, label, value, note, tone = '' }: { icon: IconName; label: string; value: ReactNode; note?: ReactNode; tone?: Tone }) {
  return (
    <div className={`card stat ${tone}`}>
      <div className="ico"><Icon name={icon} size={22} /></div>
      <div>
        <div className="label">{label}</div>
        <div className="value">{value ?? '—'}</div>
        {note && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{note}</div>}
      </div>
    </div>
  );
}

/** Slide-over panel for create / edit forms. Closes with Esc or a click outside. */
export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="drawer-scrim" onClick={onClose} aria-hidden />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <div className="muted">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={20} /></button>
        </header>
        <div className="drawer-body">{children}</div>
      </aside>
    </>
  );
}

/** Search box with an icon, for table toolbars. */
export function Search({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="search-box">
      <Icon name="scan" size={16} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {value && <button type="button" className="icon-btn" onClick={() => onChange('')} aria-label="Clear"><Icon name="x" size={14} /></button>}
    </label>
  );
}

/** Client-side pager. */
export function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (pages <= 1) return <div className="pager muted">{total} {total === 1 ? 'record' : 'records'}</div>;
  return (
    <div className="pager">
      <span className="muted">{total} records · page {page + 1} of {pages}</span>
      <button className="secondary" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
      <button className="secondary" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

export const paginate = <T,>(rows: T[], page: number, size = 25) => ({ rows: rows.slice(page * size, page * size + size), pages: Math.max(1, Math.ceil(rows.length / size)) });

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

export const ago = (d?: string | null) => {
  if (!d) return '—';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(d).toLocaleDateString();
};

/** Downloads rows as CSV (UTF-8 with BOM so Excel shows Amharic correctly). */
export function downloadCsv(name: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const blob = new Blob(['\uFEFF' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Readable rendering of a job result object (instead of raw JSON). */
export function ResultList({ value }: { value: unknown }) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return <b>{String(value)}</b>;
  const entries = Object.entries(value as Record<string, unknown>);
  return (
    <dl className="kv">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt>{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt>
          <dd>{Array.isArray(v) ? v.length : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}
