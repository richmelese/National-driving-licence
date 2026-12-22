'use client';

import { CATEGORY_DEFINITIONS, LICENCE_CATEGORIES } from '@dms/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { Icon } from '@/components/Icons';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

const STATUSES = ['APPLIED', 'ELIGIBLE', 'APPROVED', 'PRINTED', 'COLLECTED', 'REJECTED', 'CANCELLED'] as const;
const TYPES = ['NEW_CATEGORY', 'RENEWAL', 'REPLACEMENT', 'LEGACY_CONVERSION', 'FOREIGN_CONVERSION'] as const;
const typeLabel = (t: string) =>
  ({ NEW_CATEGORY: 'New category', RENEWAL: 'Renewal', REPLACEMENT: 'Replacement', LEGACY_CONVERSION: 'Legacy conversion', FOREIGN_CONVERSION: 'Foreign conversion' })[t] ?? t;

const QUEUE_LABEL: Record<string, string> = {
  APPLIED: 'Awaiting eligibility',
  ELIGIBLE: 'Approval queue',
  APPROVED: 'Print queue',
  PRINTED: 'Ready for collection',
  COLLECTED: 'Collected',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

/**
 * Licence application queues (W6.5–W6.9, W7). Each role starts on its own queue:
 * L1 registration officer — open applications and resolve eligibility;
 * L2 approver — approval queue; L3 printer — print queue and handover; L10/M4 — read only.
 */
export default function ApplicationsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const router = useRouter();
  const l1 = hasRole(user, 'LICENSING_OFFICER');
  const l2 = hasRole(user, 'LICENSING_APPROVER');
  const l3 = hasRole(user, 'CARD_PRINTER');
  const admin = hasRole(user);
  const defaultStatus = admin ? '' : l2 ? 'ELIGIBLE' : l3 ? 'APPROVED' : l1 ? 'APPLIED' : '';

  const [status, setStatus] = useState<string>(defaultStatus);
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState(false);
  useEffect(() => setStatus(defaultStatus), [defaultStatus]);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (type) p.set('type', type);
    if (query) p.set('q', query);
    if (mine) p.set('mine', 'true');
    return p.toString();
  }, [status, type, query, mine]);
  const list = useApi<any[]>(`/applications${params ? `?${params}` : ''}`);
  const summary = useApi<any>(`/applications/summary${type ? `?type=${type}` : ''}`);
  const fees = useApi<any[]>('/applications/fees');
  const act = useAction();

  const reload = () => {
    list.reload();
    summary.reload();
  };
  const post = (path: string, body: object, msg: string) =>
    act.run(async () => {
      const r = await api(path, { body });
      reload();
      return r;
    }, msg);

  // Open application (L1)
  const [driver, setDriver] = useState<PickedDriver | null>(null);
  const [newType, setNewType] = useState<'NEW_CATEGORY' | 'RENEWAL' | 'REPLACEMENT'>('NEW_CATEGORY');
  const open = useAction();
  const feeOf = (code: string) => fees.data?.find((f) => f.code === code);
  const FEE_CODE: Record<string, string> = { NEW_CATEGORY: 'LICENCE_NEW_CATEGORY', RENEWAL: 'LICENCE_RENEWAL', REPLACEMENT: 'LICENCE_REPLACEMENT' };

  return (
    <>
      <h1>{t('applications')}</h1>
      <p className="sub">
        Applied → eligibility checked by the system → paid (when a fee applies) → approved by a licensing approver (L2) → card printed and handed over (L3). The person who opens an application never approves it.
      </p>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        {STATUSES.slice(0, 5).map((s) => (
          <button
            key={s}
            type="button"
            className={status === s ? '' : 'secondary'}
            onClick={() => setStatus(status === s ? '' : s)}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', padding: '12px 14px', textAlign: 'left' }}
          >
            <span style={{ fontSize: 12, opacity: 0.8 }}>{QUEUE_LABEL[s]}</span>
            <strong style={{ fontSize: 22 }}>{summary.data?.counts?.[s] ?? '—'}</strong>
          </button>
        ))}
      </div>
      {summary.data?.awaitingPayment > 0 && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          <Icon name="alert" /> {summary.data.awaitingPayment} open application(s) are waiting for payment.
        </div>
      )}

      {l1 && (
        <div className="card">
          <div className="card-head">
            <h2>Open an application</h2>
            <span className="muted" style={{ fontSize: 13 }}>
              Legacy and foreign conversions are opened from the <Link href="/legacy">legacy</Link> and <Link href="/foreign">foreign licence</Link> pages.
            </span>
          </div>
          <Feedback error={open.error} message={open.message} />
          <form
            onSubmit={(e) => {
              const f = formData(e);
              if (!driver) return;
              const body: Record<string, unknown> = { driverId: driver.id, type: newType };
              if (newType === 'NEW_CATEGORY') {
                body.categories = [f.category];
                body.trailerEndorsement = f.trailer === 'on';
                if (f.codes) body.codes = f.codes.split(',').map((s) => s.trim()).filter(Boolean);
              }
              if (newType === 'REPLACEMENT') {
                if (f.decl !== 'on') {
                  window.alert('The holder must make the loss declaration.');
                  return;
                }
                Object.assign(body, { faydaNumber: f.faydaNumber, lossDeclaration: true, replaceReason: f.reason });
              }
              void open.run(async () => {
                const app = await api<any>('/applications', { body });
                router.push(`/applications/${app.id}`);
                return app;
              }, 'Application opened');
            }}
          >
            <DriverPicker value={driver} onChange={setDriver} />
            <div className="row">
              <Field label="Application type">
                <select value={newType} onChange={(e) => setNewType(e.target.value as typeof newType)}>
                  <option value="NEW_CATEGORY">New licence / added category</option>
                  <option value="RENEWAL">Renewal</option>
                  <option value="REPLACEMENT">Replacement of a lost, stolen or damaged card</option>
                </select>
              </Field>
              <Field label="Fee">
                <input readOnly value={feeOf(FEE_CODE[newType]) ? `${feeOf(FEE_CODE[newType]).amount} ETB` : '—'} />
              </Field>
            </div>
            {newType === 'NEW_CATEGORY' && (
              <div className="row">
                <Field label="Category">
                  <select name="category" required>
                    {LICENCE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c} — {CATEGORY_DEFINITIONS[c].vehicles}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Additional codes (e.g. 78, 95, T)">
                  <input name="codes" />
                </Field>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
                  <input type="checkbox" name="trailer" style={{ width: 'auto' }} /> Trailer endorsement (E)
                </label>
              </div>
            )}
            {newType === 'RENEWAL' && <p className="muted">All held categories are renewed. Valid medical fitness is required; late renewal requires re-testing.</p>}
            {newType === 'REPLACEMENT' && (
              <>
                <div className="row">
                  <Field label="Fayda number (re-verification)">
                    <input name="faydaNumber" required />
                  </Field>
                  <Field label="Reason">
                    <select name="reason">
                      <option value="LOST">Lost</option>
                      <option value="STOLEN">Stolen</option>
                      <option value="DAMAGED">Damaged</option>
                    </select>
                  </Field>
                </div>
                <label style={{ display: 'flex', gap: 6, fontWeight: 400, marginBottom: 10 }}>
                  <input type="checkbox" name="decl" style={{ width: 'auto' }} /> Holder declares the card was lost, stolen or damaged. The current card is cancelled immediately.
                </label>
              </>
            )}
            <button disabled={open.busy || !driver}>{open.busy ? 'Opening…' : 'Open application'}</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label={t('status')}>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s} — {QUEUE_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Type">
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All</option>
              {TYPES.map((x) => (
                <option key={x} value={x}>
                  {typeLabel(x)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Application no., NDIN or name">
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setQuery(q.trim())} />
          </Field>
          <div className="field" style={{ flex: 0, display: 'flex', gap: 8, alignItems: 'center', flexDirection: 'row' }}>
            <button type="button" className="secondary" onClick={() => setQuery(q.trim())}>
              {t('search')}
            </button>
            {l1 && (
              <label style={{ display: 'flex', gap: 6, fontWeight: 400, whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} style={{ width: 'auto' }} /> Opened by me
              </label>
            )}
          </div>
        </div>
        <Feedback error={act.error} message={act.message} />
        <ErrorBox error={list.error} />
        <table>
          <thead>
            <tr>
              <th>Application</th>
              <th>Driver</th>
              <th>Type</th>
              <th>Categories</th>
              <th>Region</th>
              <th>Fee</th>
              <th>Eligibility</th>
              <th>{t('status')}</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.length === 0 && (
              <tr>
                <td colSpan={9} className="empty">
                  No applications in this queue.
                </td>
              </tr>
            )}
            {list.data?.map((a) => {
              const own = a.openedById === user?.id;
              const unpaid = a.feeAmount > 0 && !a.paidAt;
              return (
                <tr key={a.id}>
                  <td className="mono">
                    <Link href={`/applications/${a.id}`}>{a.applicationNumber}</Link>
                    <div className="muted" style={{ fontSize: 12 }}>{fmtDate(a.createdAt)}</div>
                  </td>
                  <td>
                    {a.driver ? <Link href={`/drivers/${a.driver.id}`}>{a.driver.fullName}</Link> : '—'}
                    <div className="mono muted" style={{ fontSize: 12 }}>{a.driver?.ndin}</div>
                  </td>
                  <td>{typeLabel(a.type)}</td>
                  <td>{a.categories.join(', ') || '—'}{a.trailerEndorsement && ' +E'}</td>
                  <td>{a.region ?? '—'}</td>
                  <td>{a.feeAmount > 0 ? <>{a.feeAmount} ETB {a.paidAt ? <span className="badge ok">paid</span> : <span className="badge warn">unpaid</span>}</> : '—'}</td>
                  <td>
                    {['APPLIED', 'ELIGIBLE'].includes(a.status) ? (
                      a.eligibility?.eligible ? (
                        <span className="badge ok">all met</span>
                      ) : (
                        <span className="badge warn" title={(a.eligibility?.reasons ?? []).join('\n')}>{a.eligibility?.reasons?.length ?? 0} unmet</span>
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <Badge value={a.status} />
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      {l1 && a.status === 'APPLIED' && (
                        <button className="secondary" disabled={act.busy} onClick={() => void post(`/applications/${a.id}/check`, {}, `${a.applicationNumber} re-checked`)}>
                          Re-check
                        </button>
                      )}
                      {l2 && a.status === 'ELIGIBLE' && (
                        <>
                          <button disabled={act.busy || own || unpaid} title={own ? 'You opened this application (two-person control)' : unpaid ? 'Fee not paid' : ''} onClick={() => void post(`/applications/${a.id}/approve`, {}, `${a.applicationNumber} approved`)}>
                            Approve
                          </button>
                          <button
                            className="danger"
                            disabled={act.busy || own}
                            onClick={() => {
                              const reason = prompt('Reason for rejection');
                              if (reason) void post(`/applications/${a.id}/reject`, { reason }, `${a.applicationNumber} rejected`);
                            }}
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {l3 && a.status === 'APPROVED' && (
                        <button
                          disabled={act.busy}
                          onClick={() => {
                            const cardSerial = prompt('Serial number of the card stock used');
                            if (cardSerial) void post(`/applications/${a.id}/print`, { cardSerial }, `${a.applicationNumber} printed`);
                          }}
                        >
                          Record print
                        </button>
                      )}
                      {l3 && a.status === 'PRINTED' && (
                        <button
                          disabled={act.busy}
                          onClick={() => {
                            if (confirm(`Hand over card ${a.cardSerial} to ${a.driver?.fullName}? Confirm you checked the collector's Fayda ID.`)) void post(`/applications/${a.id}/handover`, { identityConfirmed: true }, `${a.applicationNumber} handed over`);
                          }}
                        >
                          Hand over
                        </button>
                      )}
                      <Link href={`/applications/${a.id}`} className="icon-btn" title="Open" aria-label="Open">
                        <Icon name="arrow" size={16} />
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
