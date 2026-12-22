'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

export const PAGE_SIZES = [10, 25, 50, 100];

/** Page numbers to show: always the first and last, the current one with a neighbour each side, gaps as null. */
function pageWindow(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i);
  const set = new Set([0, pages - 1, page - 1, page, page + 1].filter((p) => p >= 0 && p < pages));
  if (page <= 3) [1, 2, 3, 4].forEach((p) => set.add(p));
  if (page >= pages - 4) [pages - 5, pages - 4, pages - 3, pages - 2].forEach((p) => set.add(p));
  const sorted = [...set].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1]! > 1) out.push(null);
    out.push(p);
  });
  return out;
}

export interface PaginationProps {
  /** Zero-based page. */
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  /** Show even when everything fits on one page. */
  always?: boolean;
  label?: string;
}

/** Page control: range summary, numbered pages, rows-per-page. Renders nothing when the list fits one small page. */
export function Pagination({ page, pageSize, total, onPage, onPageSize, always, label = 'records' }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (!always && total <= Math.min(pageSize, PAGE_SIZES[0]!)) return null;
  const from = total ? page * pageSize + 1 : 0;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <nav className="pagination" aria-label="Pagination">
      <span className="pg-range">
        {from.toLocaleString()}–{to.toLocaleString()} of <b>{total.toLocaleString()}</b> {label}
      </span>
      {onPageSize && (
        <label className="pg-size">
          Rows
          <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
            {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      )}
      {pages > 1 && (
        <div className="pg-pages">
          <button type="button" className="pg-btn" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
          {pageWindow(page, pages).map((p, i) =>
            p === null ? (
              <span key={`gap${i}`} className="pg-gap">…</span>
            ) : (
              <button type="button" key={p} className={`pg-btn${p === page ? ' active' : ''}`} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)}>
                {p + 1}
              </button>
            ),
          )}
          <button type="button" className="pg-btn" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
        </div>
      )}
    </nav>
  );
}

/**
 * Client-side pagination for a list already in memory.
 *   const { rows, pager } = usePagination(filtered);
 *   rows.map(...) ... {pager}
 * Goes back to the first page when the list's contents change size (e.g. a filter was applied).
 */
export function usePagination<T>(items: readonly T[] | null | undefined, opts: { pageSize?: number; label?: string } = {}) {
  const list = items ?? [];
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(opts.pageSize ?? PAGE_SIZES[0]!);
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  useEffect(() => setPage(0), [list.length]);
  const current = Math.min(page, pages - 1);
  const rows = useMemo(() => list.slice(current * pageSize, current * pageSize + pageSize), [list, current, pageSize]);
  const pager: ReactNode = (
    <Pagination
      page={current}
      pageSize={pageSize}
      total={list.length}
      label={opts.label}
      onPage={setPage}
      onPageSize={(s) => {
        setPageSize(s);
        setPage(0);
      }}
    />
  );
  return { rows, pager, page: current, pages, setPage, pageSize, offset: current * pageSize };
}

/**
 * Server-side pagination state. Gives skip/take for the request; pass the response total to `pager(total)`.
 * Call `reset()` when the filters change.
 */
export function useServerPagination(initialSize = 25) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(initialSize);
  return {
    page,
    pageSize,
    skip: page * pageSize,
    take: pageSize,
    reset: () => setPage(0),
    pager: (total: number, label?: string) => (
      <Pagination
        page={page}
        pageSize={pageSize}
        total={total}
        label={label}
        onPage={setPage}
        onPageSize={(s) => {
          setPageSize(s);
          setPage(0);
        }}
      />
    ),
  };
}
