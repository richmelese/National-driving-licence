'use client';

import { LANGUAGES } from '@dms/shared';
import { ReactNode } from 'react';

export const LANGUAGE_NAME: Record<string, string> = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));

const TONES: Record<string, string> = {
  SCHEDULED: '',
  OPEN: 'ok',
  CLOSED: '',
  CANCELLED: 'bad',
  BOOKED: '',
  CHECKED_IN: 'warn',
  COMPLETED: 'ok',
  NO_SHOW: 'bad',
  DRAFT: '',
  IN_REVIEW: 'warn',
  APPROVED: 'ok',
  RETIRED: 'bad',
};

export function StatusBadge({ value }: { value?: string | null }) {
  if (!value) return null;
  return <span className={`badge ${TONES[value] ?? ''}`}>{value.replaceAll('_', ' ')}</span>;
}

export function fmtDateTime(d?: string | null) {
  if (!d) return '—';
  const x = new Date(d);
  return `${x.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })} ${x.toTimeString().slice(0, 5)}`;
}

export function fmtTime(d: string) {
  return new Date(d).toTimeString().slice(0, 5);
}

/** Local date/time for a datetime-local input. */
export function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }} role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={value === t.key ? undefined : 'secondary'} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count !== undefined && <span style={{ marginLeft: 6, opacity: 0.8 }}>({t.count})</span>}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, tone, sub }: { label: string; value: ReactNode; tone?: 'gold' | 'blue' | 'red'; sub?: ReactNode }) {
  return (
    <div className={`card stat ${tone ?? ''}`}>
      <div>
        <div className="label">{label}</div>
        <div className="value">{value}</div>
        {sub && <div className="muted" style={{ fontSize: 12 }}>{sub}</div>}
      </div>
    </div>
  );
}

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
