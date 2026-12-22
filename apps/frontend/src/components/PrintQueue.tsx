'use client';

import { LICENCE_CATEGORIES, REGIONS } from '@dms/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icons';
import { useServerPagination } from './Pagination';
import { Field, useApi } from './ui';
import { api, ApiError, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { cardErrorMessage, missingLabel } from '@/lib/card-print';
import { useI18n } from '@/lib/i18n';

const TYPES = ['NEW_CATEGORY', 'RENEWAL', 'REPLACEMENT', 'LEGACY_CONVERSION', 'FOREIGN_CONVERSION'] as const;
const typeLabel = (t: string) =>
  ({ NEW_CATEGORY: 'New category', RENEWAL: 'Renewal', REPLACEMENT: 'Replacement', LEGACY_CONVERSION: 'Legacy conversion', FOREIGN_CONVERSION: 'Foreign conversion' })[t] ?? t;

type Tab = 'APPROVED' | 'PRINTED' | 'STOCK';

const Tick = ({ ok, label }: { ok?: boolean; label: string }) => (
  <span className={`pq-tick ${ok ? 'ok' : 'bad'}`} title={`${label}: ${ok ? 'captured' : 'missing'}`}>
    <Icon name={ok ? 'check' : 'x'} size={11} strokeWidth={3} /> {label}
  </span>
);

/**
 * Card print queue (L3, DL5): approved applications waiting for a card, oldest first, and printed
 * cards waiting for the holder; plus the blank card stock of the office.
 */
export function PrintQueue() {
  const { user } = useAuth();
  const { lang } = useI18n();
  const canStock = hasRole(user, 'LICENSING_SUPERVISOR', 'REGIONAL_SUPERVISOR', 'CARD_PRINTER');
  const [tab, setTab] = useState<Tab>('APPROVED');
  const [category, setCategory] = useState('');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const pg = useServerPagination(25);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (type) p.set('type', type);
    if (query) p.set('q', query);
    return p.toString();
  }, [category, type, query]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => pg.reset(), [params, tab]);

  const status = tab === 'STOCK' ? null : tab;
  const queue = useApi<{ items: any[]; total: number }>(status ? `/applications/print-queue?status=${status}&skip=${pg.skip}&take=${pg.take}${params ? `&${params}` : ''}` : null);
  // A server without the print queue yet: fall back to the plain application list.
  const missingEndpoint = queue.error instanceof ApiError && queue.error.status === 404;
  const fallback = useApi<{ items: any[]; total: number }>(
    status && missingEndpoint ? `/applications?paged=1&status=${status}&skip=${pg.skip}&take=${pg.take}${type ? `&type=${type}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}` : null,
  );
  const list = missingEndpoint ? fallback : queue;
  const counts = useApi<any>('/applications/summary');

  return (
    <div className="card pq">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" className={tab === 'APPROVED' ? 'active' : ''} onClick={() => setTab('APPROVED')}>
          <Icon name="card" size={16} /> To print <span className="count">{counts.data?.counts?.APPROVED ?? '—'}</span>
        </button>
        <button type="button" role="tab" className={tab === 'PRINTED' ? 'active' : ''} onClick={() => setTab('PRINTED')}>
          <Icon name="user" size={16} /> Ready for collection <span className="count">{counts.data?.counts?.PRINTED ?? '—'}</span>
        </button>
        {canStock && (
          <button type="button" role="tab" className={tab === 'STOCK' ? 'active' : ''} onClick={() => setTab('STOCK')}>
            <Icon name="grid" size={16} /> Card stock
          </button>
        )}
      </div>

      {tab === 'STOCK' ? (
        <CardStock />
      ) : (
        <div className="tab-panel">
          <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
            {tab === 'APPROVED'
              ? 'Approved applications, oldest approval first. Open one to check the card details, preview the specimen and print the card once on CR80 stock.'
              : 'Printed cards waiting for the holder. Open one to hand the card over after checking the collector’s identity document.'}
          </p>
          <div className="toolbar">
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {LICENCE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Application type">
              <option value="">All types</option>
              {TYPES.map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
            </select>
            <label className="search-box">
              <Icon name="scan" size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setQuery(q.trim())} placeholder="Application no., NDIN or name" aria-label="Search" />
            </label>
            <button type="button" className="secondary" onClick={() => setQuery(q.trim())}>Search</button>
            {missingEndpoint && <span className="muted" style={{ fontSize: 12 }}>Basic list (print queue service not available)</span>}
          </div>
          {!!list.error && <div className="alert bad"><Icon name="alert" size={18} /> {cardErrorMessage(list.error, lang)}</div>}
          <div className="table-wrap">
            <table style={{ opacity: list.loading ? 0.55 : 1, transition: 'opacity .15s' }}>
              <thead>
                <tr>
                  <th>Applicant</th>
                  <th>Licence / card</th>
                  <th>Categories</th>
                  <th>{tab === 'APPROVED' ? 'Approved' : 'Printed'}</th>
                  <th>Readiness</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data?.items.length === 0 && (
                  <tr><td colSpan={6} className="empty">{tab === 'APPROVED' ? 'No cards waiting to be printed.' : 'No cards waiting for collection.'}</td></tr>
                )}
                {list.data?.items.map((a) => {
                  const r = a.readiness;
                  return (
                    <tr key={a.id}>
                      <td>
                        {a.driver ? <Link href={`/drivers/${a.driver.id}`}>{a.driver.fullName}</Link> : '—'}
                        {a.driver?.fullNameAm && <div style={{ fontSize: 12.5 }}>{a.driver.fullNameAm}</div>}
                        <div className="mono muted" style={{ fontSize: 12 }}>{a.driver?.ndin}</div>
                        {a.driver && 'hasPhoto' in a.driver && (
                          <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                            <Tick ok={a.driver.hasPhoto} label="photo" />
                            <Tick ok={a.driver.hasSignature} label="signature" />
                          </div>
                        )}
                      </td>
                      <td>
                        {a.licence ? <Link href={`/licences/${a.licence.id}`} className="mono">{a.licence.licenceNumber}</Link> : <span className="muted">new licence</span>}
                        {a.licence?.cardVersion && <div className="muted" style={{ fontSize: 12 }}>card v{a.licence.cardVersion}</div>}
                        {a.cardSerial && <div className="mono muted" style={{ fontSize: 12 }}>serial {a.cardSerial}</div>}
                        <div className="muted" style={{ fontSize: 12 }}><span className="mono">{a.applicationNumber}</span> · {typeLabel(a.type)}</div>
                      </td>
                      <td>
                        <span className="chips">{(a.categories ?? []).map((c: string) => <span key={c} className="role-chip soft">{c}</span>)}</span>
                        {a.region && <div className="muted" style={{ fontSize: 12 }}>{a.region}</div>}
                      </td>
                      <td>
                        {tab === 'APPROVED' ? (
                          <>{fmtDate(a.approvedAt)}<div className="muted" style={{ fontSize: 12 }}>{a.approvedBy?.fullName ?? ''}</div></>
                        ) : (
                          <>{fmtDate(a.printedAt)}{a.printCount > 1 && <div className="muted" style={{ fontSize: 12 }}>printed {a.printCount}×</div>}</>
                        )}
                      </td>
                      <td>
                        {!r ? (
                          <span className="muted">—</span>
                        ) : r.ready ? (
                          <span className="badge ok">ready</span>
                        ) : (
                          <span className="badge warn" title={(r.missing ?? []).map((m: string) => missingLabel(m, lang)).join('\n')}>
                            {(r.missing ?? []).length} missing
                          </span>
                        )}
                        {r && !r.ready && <div className="muted" style={{ fontSize: 11.5, maxWidth: 180 }}>{(r.missing ?? []).map((m: string) => missingLabel(m, lang)).join(', ')}</div>}
                      </td>
                      <td>
                        <Link href={`/applications/${a.id}`} className="btn pq-open">
                          {tab === 'APPROVED' ? 'Print' : 'Hand over'} <Icon name="arrow" size={14} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.data && pg.pager(list.data.total, tab === 'APPROVED' ? 'cards to print' : 'cards for collection')}
        </div>
      )}
    </div>
  );
}

/** Blank card stock batches of the region, with use and spoilage, and registration of a new batch (supervisors). */
function CardStock() {
  const { user } = useAuth();
  const { lang } = useI18n();
  const supervisor = hasRole(user, 'LICENSING_SUPERVISOR', 'REGIONAL_SUPERVISOR');
  const [region, setRegion] = useState(user?.region ?? '');
  const stock = useApi<{ items: any[] } | any[]>(`/card-stock/summary${region ? `?region=${encodeURIComponent(region)}` : ''}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const notAvailable = stock.error instanceof ApiError && stock.error.status === 404;
  const rows: any[] = Array.isArray(stock.data) ? stock.data : (stock.data?.items ?? []);
  const tot = rows.reduce((t, b) => ({ total: t.total + (b.total ?? 0), used: t.used + (b.used ?? 0), spoiled: t.spoiled + (b.spoiled ?? 0), remaining: t.remaining + (b.remaining ?? 0) }), { total: 0, used: 0, spoiled: 0, remaining: 0 });

  return (
    <div className="tab-panel">
      <div className="toolbar">
        <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Region" disabled={!!user?.region && !hasRole(user)}>
          <option value="">All regions</option>
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <span className="grow" />
        {supervisor && <button type="button" onClick={() => setOpen(!open)}><Icon name="grid" size={15} /> Register batch</button>}
      </div>
      <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
        Every blank card is counted: a card is <b>used</b> when a card is printed on it and <b>spoiled</b> when a reprint is authorised for it. Only serials from a registered batch can be printed.
      </p>
      {!!error && <div className="alert bad"><Icon name="alert" size={18} /> {cardErrorMessage(error, lang)}</div>}
      {message && <div className="alert ok"><Icon name="checkCircle" size={18} /> {message}</div>}
      {supervisor && open && (
        <form
          className="pq-batch"
          onSubmit={(e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
            // A serial is prefix + running number (e.g. CS-1234): the range is sent as the two numbers.
            const body: Record<string, unknown> = { region: f.region, serialFrom: Number(f.serialFrom), serialTo: Number(f.serialTo) };
            if (f.prefix?.trim()) body.prefix = f.prefix.trim().toUpperCase();
            if (f.note?.trim()) body.note = f.note.trim();
            setBusy(true);
            setError(null);
            setMessage(null);
            api('/card-stock/batches', { body })
              .then(() => {
                setMessage(`Batch ${body.prefix ?? ''}${body.serialFrom}–${body.serialTo} registered for ${body.region}.`);
                setOpen(false);
                stock.reload();
              })
              .catch(setError)
              .finally(() => setBusy(false));
          }}
        >
          <div className="row">
            <Field label="Region">
              <select name="region" defaultValue={user?.region ?? region ?? ''} required>
                <option value="" disabled>Choose…</option>
                {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
            <Field label="Prefix (optional)"><input name="prefix" placeholder="e.g. CS-" pattern="[A-Za-z0-9-]{0,20}" className="mono" /></Field>
            <Field label="First number"><input name="serialFrom" type="number" min={0} step={1} required placeholder="1" className="mono" /></Field>
            <Field label="Last number"><input name="serialTo" type="number" min={0} step={1} required placeholder="5000" className="mono" /></Field>
          </div>
          <Field label="Note (delivery note, supplier)"><input name="note" maxLength={300} /></Field>
          <div className="row" style={{ gap: 8 }}>
            <button disabled={busy}>{busy ? 'Registering…' : 'Register batch'}</button>
            <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {notAvailable ? (
        <div className="empty">Card stock accounting is not available on the server yet.</div>
      ) : (
        <>
          {!!stock.error && <div className="alert bad"><Icon name="alert" size={18} /> {cardErrorMessage(stock.error, lang)}</div>}
          {rows.length > 0 && (
            <div className="kv pq-kv">
              <div><dt>Blank cards received</dt><dd>{tot.total.toLocaleString()}</dd></div>
              <div><dt>Used</dt><dd>{tot.used.toLocaleString()}</dd></div>
              <div><dt>Spoiled</dt><dd className="text-bad">{tot.spoiled.toLocaleString()}</dd></div>
              <div><dt>Remaining</dt><dd>{tot.remaining.toLocaleString()}</dd></div>
            </div>
          )}
          {stock.data && rows.length === 0 && <div className="empty">No card stock batches registered{region ? ` for ${region}` : ''}.</div>}
          <div className="pq-stock">
            {rows.map((b) => {
              const total = Math.max(1, b.total ?? 0);
              const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
              const low = b.remaining / total < 0.1;
              return (
                <div key={b.id} className="pq-batch-row">
                  <div className="pq-batch-name">
                    <strong className="mono">{b.firstSerial ?? b.serialFrom} – {b.lastSerial ?? b.serialTo}</strong>
                    <span className="muted">{b.region} · received {fmtDate(b.receivedAt)}</span>
                  </div>
                  <div className="rp-stack" title={`${b.used} used · ${b.spoiled} spoiled · ${b.remaining} remaining`}>
                    <span style={{ width: pct(b.used) }} />
                    <span className="red" style={{ width: pct(b.spoiled) }} />
                  </div>
                  <div className="pq-batch-nums">
                    <span><b>{(b.used ?? 0).toLocaleString()}</b> used</span>
                    <span className={b.spoiled ? 'text-bad' : ''}><b>{(b.spoiled ?? 0).toLocaleString()}</b> spoiled</span>
                    <span className={low ? 'text-warn' : ''}><b>{(b.remaining ?? 0).toLocaleString()}</b> left of {(b.total ?? 0).toLocaleString()}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {rows.length > 0 && (
            <div className="rp-legend" style={{ marginTop: 10 }}>
              <span><i className="rp-swatch" /> Used</span>
              <span><i className="rp-swatch red" /> Spoiled</span>
              <span><i className="rp-swatch" style={{ background: 'var(--line-2)' }} /> Remaining</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
