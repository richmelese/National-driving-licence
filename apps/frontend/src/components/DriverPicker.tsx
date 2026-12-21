'use client';

import { useState } from 'react';
import { ErrorBox, useAction } from '@/components/ui';
import { api } from '@/lib/api';

export interface PickedDriver {
  id: string;
  ndin: string;
  fullName: string;
  fullNameAm?: string | null;
  identityVerification?: string;
  licence?: { licenceNumber: string; status: string } | null;
}

/** Searches the national driver registry (GET /drivers?q=) and lets the user pick one person. */
export function DriverPicker({ value, onChange, label = 'Driver' }: { value: PickedDriver | null; onChange: (d: PickedDriver | null) => void; label?: string }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PickedDriver[] | null>(null);
  const search = useAction();

  const doSearch = () => {
    if (!q.trim()) return;
    void search.run(async () => {
      const r = await api<PickedDriver[]>(`/drivers?q=${encodeURIComponent(q.trim())}`);
      setResults(r);
      return r;
    });
  };

  if (value) {
    return (
      <div className="field">
        <label>{label}</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', border: '1px solid var(--brand-100)', background: 'var(--brand-50)', borderRadius: 10 }}>
          <div style={{ flex: 1 }}>
            <strong>{value.fullName}</strong> <span className="mono muted">{value.ndin}</span>
            {value.licence && (
              <div className="muted" style={{ fontSize: 12 }}>
                Licence <span className="mono">{value.licence.licenceNumber}</span> · {value.licence.status}
              </div>
            )}
          </div>
          <button type="button" className="secondary" onClick={() => onChange(null)}>
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="field">
      <label>{label} — search by NDIN, name, licence or ID number</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. ET-… or Abebe"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              doSearch();
            }
          }}
        />
        <button type="button" className="secondary" disabled={search.busy || !q.trim()} onClick={doSearch}>
          {search.busy ? 'Searching…' : 'Search'}
        </button>
      </div>
      <ErrorBox error={search.error} />
      {results && (
        <div style={{ marginTop: 8, border: '1px solid var(--line)', borderRadius: 10, maxHeight: 220, overflowY: 'auto' }}>
          {results.length === 0 && <div className="empty" style={{ padding: 12 }}>No driver found. Register the person on the Drivers page first.</div>}
          {results.map((d) => (
            <button
              type="button"
              key={d.id}
              className="secondary"
              onClick={() => {
                onChange(d);
                setResults(null);
                setQ('');
              }}
              style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 12, border: 0, borderBottom: '1px solid var(--line-2)', borderRadius: 0, textAlign: 'left', boxShadow: 'none' }}
            >
              <span>
                {d.fullName} {d.fullNameAm && <span className="muted">· {d.fullNameAm}</span>}
              </span>
              <span className="mono muted">{d.ndin}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
