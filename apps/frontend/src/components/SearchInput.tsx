'use client';

import { useEffect, useState } from 'react';
import { Icon } from './Icons';
import { useDebounced } from '@/lib/useDebounced';

/**
 * Search-as-you-type box: calls `onSearch` 350 ms after the last key press (Enter searches at once),
 * with a spinner while a search is pending or `busy`, and a clear button.
 */
export function SearchInput({
  id,
  label,
  onSearch,
  busy = false,
  placeholder = 'Start typing to search…',
  hint,
  delay = 350,
}: {
  id: string;
  label: string;
  onSearch: (query: string) => void;
  busy?: boolean;
  placeholder?: string;
  hint?: string;
  delay?: number;
}) {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const typed = useDebounced(q.trim(), delay);
  const apply = (v: string) => {
    if (v === applied) return;
    setApplied(v);
    onSearch(v);
  };
  useEffect(() => {
    apply(typed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  return (
    <div className="field search-field">
      <label htmlFor={id}>{label}</label>
      <div className="search-input">
        <Icon name="search" size={17} />
        <input
          id={id}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply(q.trim());
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
        />
        {(q.trim() !== applied || (busy && !!applied)) && <span className="search-busy" aria-label="Searching" />}
        {q && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQ('');
              apply('');
            }}
          >
            <Icon name="x" size={15} />
          </button>
        )}
      </div>
      {hint !== undefined && <small className="muted search-hint">{hint}</small>}
    </div>
  );
}
