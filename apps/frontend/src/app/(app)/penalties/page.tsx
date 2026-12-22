'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { enqueue, isNetworkError, loadQueue, stamp } from '@/lib/offline';

interface Offence {
  description: string;
  points: number;
  serious: boolean;
}

interface OffenceCatalogue {
  offences: Record<string, Offence>;
  threshold: number;
  windowMonths: number;
}

interface PenaltyRecord {
  id: string;
  driverId?: string;
  offenceCode: string;
  description: string;
  points: number;
  serious: boolean;
  place?: string | null;
  source: string;
  at: string;
  plateNumber?: string | null;
  licenceNumber?: string | null;
  driver?: { ndin: string; fullName: string };
}

interface RecordResult {
  record: PenaltyRecord;
  totalPoints: number;
  threshold: number;
  consequences: string[];
}

interface History {
  driver: { id: string; ndin: string; fullName: string; licenceNumber?: string | null; licenceStatus?: string | null; retestRequired: boolean };
  totalPoints: number;
  threshold: number;
  windowMonths: number;
  records: PenaltyRecord[];
}

/** Horizontal meter of points accumulated against the suspension threshold. */
function PointsMeter({ total, threshold, windowMonths }: { total: number; threshold: number; windowMonths?: number }) {
  const pct = threshold > 0 ? Math.min(100, Math.round((total / threshold) * 100)) : 0;
  const tone = pct >= 100 ? 'red' : pct >= 66 ? 'gold' : '';
  const remaining = Math.max(0, threshold - total);
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <span>
          <strong style={{ fontSize: 26, letterSpacing: '-0.03em', color: pct >= 100 ? 'var(--bad)' : undefined }}>{total}</strong>
          <span className="muted"> / {threshold} points</span>
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          {pct >= 100 ? 'Threshold reached' : `${remaining} point${remaining === 1 ? '' : 's'} before suspension`}
          {windowMonths ? ` · last ${windowMonths} months` : ''}
        </span>
      </div>
      <div className="bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={threshold} aria-valuenow={total}>
        <div className={`bar-fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SeriousMark({ serious }: { serious: boolean }) {
  return serious ? <span className="badge bad">Serious</span> : <span className="muted">—</span>;
}

export default function PenaltiesPage() {
  const { user } = useAuth();
  const canRecord = hasRole(user, 'TRAFFIC_POLICE');
  const canView = hasRole(user, 'TRAFFIC_POLICE', 'POLICE_SUPERVISOR', 'LICENSING_OFFICER', 'MOL_REVIEWER');

  const { data: catalogue, error: catError } = useApi<OffenceCatalogue>('/penalties/offences');
  const recent = useApi<PenaltyRecord[]>(canView ? '/penalties' : null);

  const rec = useAction();
  const [offenceCode, setOffenceCode] = useState('');
  const [result, setResult] = useState<RecordResult | null>(null);

  const [lookup, setLookup] = useState('');
  const look = useAction();
  const [history, setHistory] = useState<History | null>(null);

  const offences = catalogue ? Object.entries(catalogue.offences) : [];
  const selected = offenceCode && catalogue ? catalogue.offences[offenceCode] : undefined;
  const threshold = catalogue?.threshold ?? 30;
  const windowMonths = catalogue?.windowMonths ?? 24;
  const { rows: historyRows, pager: historyPager } = usePagination(history?.records, { label: 'offences' });
  const { rows: recentRows, pager: recentPager } = usePagination(recent.data, { label: 'offences' });

  const loadHistory = (ref: string) => {
    const key = ref.trim();
    if (!key) return;
    void look.run(async () => {
      const h = await api<History>(`/penalties?driver=${encodeURIComponent(key)}`);
      setHistory(h);
      return h;
    });
  };

  return (
    <>
      <h1>Penalty points &amp; offences</h1>
      <p className="sub">One national penalty record for licence offences and window-tint violations, shared by traffic police and licensing authorities.</p>

      <div className="grid cols-3">
        <div className="card stat">
          <div className="ico"><Icon name="chart" /></div>
          <div>
            <div className="label">Points window</div>
            <div className="value">{windowMonths} mo</div>
            <div className="muted" style={{ fontSize: 12 }}>Points count for {windowMonths} months from the offence date.</div>
          </div>
        </div>
        <div className="card stat red">
          <div className="ico"><Icon name="lock" /></div>
          <div>
            <div className="label">Suspension threshold</div>
            <div className="value">{threshold} pts</div>
            <div className="muted" style={{ fontSize: 12 }}>Reaching it suspends the licence automatically.</div>
          </div>
        </div>
        <div className="card stat gold">
          <div className="ico"><Icon name="alert" /></div>
          <div>
            <div className="label">Novice period</div>
            <div className="value">2 yrs</div>
            <div className="muted" style={{ fontSize: 12 }}>A serious offence by a novice requires a written and practical re-test.</div>
          </div>
        </div>
      </div>

      <ErrorBox error={catError} />

      {!canView && !canRecord && (
        <div className="card">
          <div className="empty">Penalty records are available to traffic police, licensing officers and Ministry reviewers.</div>
          {catalogue && <OffenceTable offences={offences} />}
        </div>
      )}

      {canRecord && (
        <div className="card">
          <div className="card-head">
            <h2>Record an offence</h2>
            <span className="total">Traffic police</span>
          </div>
          <Feedback error={rec.error} message={rec.message} />
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const form = e.currentTarget;
              const body: Record<string, unknown> = { driver: f.driver, offenceCode: f.offenceCode, place: f.place };
              if (f.plateNumber) body.plateNumber = f.plateNumber;
              if (f.offenceCode === 'OTHER') {
                body.description = f.description;
                if (f.points) body.points = Number(f.points);
              }
              // Stamped with a device id and capture time: if the signal drops it is queued and synced later, once.
              const stamped = stamp(body);
              void rec.run(async () => {
                let r: RecordResult;
                try {
                  r = await api<RecordResult>('/penalties', { body: stamped });
                } catch (err) {
                  if (!isNetworkError(err)) throw err;
                  enqueue('/penalties', stamped);
                  form.reset();
                  setOffenceCode('');
                  throw new Error(`No connection — offence saved on this device (${loadQueue().length} waiting). It will be sent from the Police page when back online.`);
                }
                setResult(r);
                form.reset();
                setOffenceCode('');
                recent.reload();
                if (history && history.driver.id === r.record.driverId) loadHistory(history.driver.ndin);
                return r;
              }, 'Offence recorded and the driver notified by SMS');
            }}
          >
            <div className="row">
              <Field label="Driver (licence number or NDIN)">
                <input name="driver" required placeholder="e.g. AA-B2-000123" className="mono" />
              </Field>
              <Field label="Offence">
                <select name="offenceCode" required value={offenceCode} onChange={(e) => setOffenceCode(e.target.value)}>
                  <option value="">Select an offence…</option>
                  {offences.map(([code, o]) => (
                    <option key={code} value={code}>
                      {o.description} — {code === 'OTHER' ? '1–12' : o.points} pts{o.serious ? ' ⚠ serious' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {selected && (
              <div className={`alert ${selected.serious ? 'bad' : 'ok'}`} style={{ alignItems: 'center' }}>
                <Icon name={selected.serious ? 'alert' : 'check'} />
                <span>
                  <strong>{offenceCode}</strong> · {offenceCode === 'OTHER' ? 'points set by the officer (1–12)' : `${selected.points} points`}
                  {selected.serious && ' · serious offence: a novice driver will be required to re-test'}
                </span>
              </div>
            )}
            {offenceCode === 'OTHER' && (
              <div className="row">
                <Field label="Describe the offence">
                  <input name="description" required minLength={3} />
                </Field>
                <Field label="Points (1–12)">
                  <input name="points" type="number" min={1} max={12} defaultValue={1} required />
                </Field>
              </div>
            )}
            <div className="row">
              <Field label="Place">
                <input name="place" required placeholder="Road, kebele, town" />
              </Field>
              <Field label="Vehicle plate (optional)">
                <input name="plateNumber" className="mono" />
              </Field>
            </div>
            <button disabled={rec.busy || !catalogue}>{rec.busy ? 'Recording…' : 'Record offence'}</button>
          </form>

          {result && (
            <div style={{ marginTop: 20, paddingTop: 18, borderTop: '1px solid var(--line-2)' }}>
              <h3 style={{ marginTop: 0 }}>Result</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                {result.record.description} · <strong>{result.record.points} points</strong> · {fmtDate(result.record.at)}
                {result.record.licenceNumber && <> · licence <span className="mono">{result.record.licenceNumber}</span></>}
              </p>
              <PointsMeter total={result.totalPoints} threshold={result.threshold} windowMonths={windowMonths} />
              {result.consequences.length > 0 ? (
                <div className="alert bad" style={{ marginTop: 14 }}>
                  <Icon name="alert" />
                  <div>
                    <strong>Consequences applied</strong>
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                      {result.consequences.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <div className="alert ok" style={{ marginTop: 14 }}>
                  <Icon name="check" /> No further action: the licence remains valid.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {canView && (
        <div className="card">
          <div className="card-head">
            <h2>Driver penalty history</h2>
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              loadHistory(lookup);
            }}
          >
            <div className="field">
              <label>Licence number or NDIN</label>
              <input value={lookup} onChange={(e) => setLookup(e.target.value)} className="mono" required />
            </div>
            <div className="field" style={{ flex: 0 }}>
              <button disabled={look.busy}>{look.busy ? 'Searching…' : 'Look up'}</button>
            </div>
          </form>
          <ErrorBox error={look.error} />
          {history && (
            <>
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{history.driver.fullName}</div>
                  <div className="muted mono" style={{ fontSize: 13 }}>
                    NDIN {history.driver.ndin}
                    {history.driver.licenceNumber && ` · Licence ${history.driver.licenceNumber}`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {history.driver.licenceStatus ? <Badge value={history.driver.licenceStatus} /> : <span className="badge">No licence</span>}
                  {history.driver.retestRequired ? <span className="badge bad">Re-test required</span> : <span className="badge ok">No re-test</span>}
                </div>
              </div>
              <PointsMeter total={history.totalPoints} threshold={history.threshold} windowMonths={history.windowMonths} />
              <div style={{ marginTop: 18, overflowX: 'auto' }}>
                {history.records.length === 0 ? (
                  <div className="empty">No offences on record for this driver.</div>
                ) : (
                  <table>
                    <thead>
                      <tr><th>Date</th><th>Code</th><th>Offence</th><th>Points</th><th>Serious</th><th>Place</th><th>Plate</th><th>Source</th></tr>
                    </thead>
                    <tbody>
                      {historyRows.map((r) => (
                        <tr key={r.id}>
                          <td>{fmtDate(r.at)}</td>
                          <td className="mono">{r.offenceCode}</td>
                          <td>{r.description}</td>
                          <td><strong>{r.points}</strong></td>
                          <td><SeriousMark serious={r.serious} /></td>
                          <td>{r.place ?? '—'}</td>
                          <td className="mono">{r.plateNumber ?? '—'}</td>
                          <td><span className="badge">{r.source.replaceAll('_', ' ').toLowerCase()}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {historyPager}
              </div>
            </>
          )}
          {!history && !look.busy && !look.error && <div className="empty">Enter a licence number or NDIN to see the driver&apos;s points and offences.</div>}
        </div>
      )}

      {canView && (
        <div className="card">
          <div className="card-head">
            <h2>Recent offences</h2>
            {recent.data && <span className="total">{recent.data.length}</span>}
          </div>
          <ErrorBox error={recent.error} />
          {recent.loading && !recent.data && <div className="empty">Loading…</div>}
          {recent.data && recent.data.length === 0 && <div className="empty">No offences recorded yet.</div>}
          {recent.data && recent.data.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr><th>Date</th><th>Driver</th><th>Offence</th><th>Points</th><th>Serious</th><th>Place</th><th>Source</th></tr>
                </thead>
                <tbody>
                  {recentRows.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDate(r.at)}</td>
                      <td>
                        {r.driver ? (
                          <a
                            href="#"
                            onClick={(e) => {
                              e.preventDefault();
                              setLookup(r.driver!.ndin);
                              loadHistory(r.driver!.ndin);
                            }}
                          >
                            {r.driver.fullName}
                          </a>
                        ) : '—'}
                        {r.driver && <div className="muted mono" style={{ fontSize: 12 }}>{r.driver.ndin}</div>}
                      </td>
                      <td>
                        <span className="mono">{r.offenceCode}</span>
                        <div className="muted" style={{ fontSize: 12 }}>{r.description}</div>
                      </td>
                      <td><strong>{r.points}</strong></td>
                      <td><SeriousMark serious={r.serious} /></td>
                      <td>{r.place ?? '—'}</td>
                      <td><span className="badge">{r.source.replaceAll('_', ' ').toLowerCase()}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {recentPager}
            </div>
          )}
        </div>
      )}

      {canView && catalogue && (
        <div className="card">
          <h2>Offence catalogue</h2>
          <OffenceTable offences={offences} />
        </div>
      )}
    </>
  );
}

function OffenceTable({ offences }: { offences: [string, Offence][] }) {
  const { rows, pager } = usePagination(offences, { label: 'offences' });
  return (
    <>
    <table>
      <thead>
        <tr><th>Code</th><th>Offence</th><th>Points</th><th>Serious</th></tr>
      </thead>
      <tbody>
        {rows.map(([code, o]) => (
          <tr key={code}>
            <td className="mono">{code}</td>
            <td>{o.description}</td>
            <td>{code === 'OTHER' ? '1–12' : o.points}</td>
            <td><SeriousMark serious={o.serious} /></td>
          </tr>
        ))}
      </tbody>
    </table>
    {pager}
    </>
  );
}
