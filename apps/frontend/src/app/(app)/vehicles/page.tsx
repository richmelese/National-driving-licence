'use client';

import { REGIONS } from '@dms/shared';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';

const VEHICLE_USES = ['PRIVATE', 'GOVERNMENT', 'DIPLOMATIC', 'INTERNATIONAL_ORGANIZATION', 'POLICE', 'PUBLIC_TRANSPORT', 'TAXI', 'CONTRACT', 'GOODS'] as const;

interface Vehicle {
  id: string;
  plateNumber: string;
  chassisNumber: string;
  engineNumber: string;
  ownerName: string;
  use: string;
  region?: string | null;
  boloValidUntil?: string | null;
  tintExempt: boolean;
  syncedAt?: string | null;
}

interface TransferClearance {
  plateNumber: string;
  cleared: boolean;
  blockingPermit: { applicationNumber: string; permitNumber?: string | null; status: string } | null;
}

interface BoloClearance {
  plateNumber: string;
  cleared: boolean;
  missingPositions: string[];
  failed: { id: string; position: string; vlt?: number; measuredVlt?: number; measuredAt?: string }[];
  tintExempt: boolean;
}

const isPast = (d?: string | null) => !!d && new Date(d).getTime() < Date.now();

function Verdict({ ok, title, children }: { ok: boolean; title: string; children?: React.ReactNode }) {
  return (
    <div>
      <div className={`verdict ${ok ? 'ok' : 'bad'}`} style={{ fontSize: 18, padding: 18, marginBottom: 10 }}>
        <div className="v-ico" style={{ width: 40, height: 40 }}>
          <Icon name={ok ? 'check' : 'x'} size={22} />
        </div>
        {title}
      </div>
      {children}
    </div>
  );
}

function VehicleDetail({ plate, onChanged }: { plate: string; onChanged: () => void }) {
  const { user } = useAuth();
  const enc = encodeURIComponent(plate);
  const vehicle = useApi<Vehicle>(`/vehicles/${enc}`);
  const canTransfer = hasRole(user, 'INSPECTION_STATION', 'REGIONAL_SCREENER');
  const canBolo = hasRole(user, 'INSPECTION_STATION');
  const canEdit = hasRole(user, 'INSPECTION_STATION');
  const isCommission = user?.role === 'POLICE_COMMISSION' || user?.role === 'MOL_ADMIN';
  const transfer = useApi<TransferClearance>(canTransfer ? `/vehicles/${enc}/transfer-clearance` : null);
  const bolo = useApi<BoloClearance>(canBolo ? `/vehicles/${enc}/bolo-clearance` : null);
  const act = useAction();
  const v = vehicle.data;

  const refresh = () => {
    vehicle.reload();
    transfer.reload();
    bolo.reload();
    onChanged();
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2>
          <Icon name="car" /> Vehicle <span className="mono">{plate}</span>
        </h2>
        <button className="secondary" onClick={refresh} disabled={vehicle.loading}>
          Refresh checks
        </button>
      </div>
      <ErrorBox error={vehicle.error} />
      {vehicle.loading && !v && (
        <div style={{ textAlign: 'center', padding: 20 }}>
          <div className="spinner" />
        </div>
      )}
      {v && (
        <>
          <div className="grid cols-4" style={{ marginBottom: 20 }}>
            <div><div className="muted" style={{ fontSize: 12 }}>Owner</div><strong>{v.ownerName}</strong></div>
            <div><div className="muted" style={{ fontSize: 12 }}>Use</div><Badge value={v.use} /></div>
            <div><div className="muted" style={{ fontSize: 12 }}>Chassis / engine</div><span className="mono">{v.chassisNumber}</span> · <span className="mono">{v.engineNumber}</span></div>
            <div><div className="muted" style={{ fontSize: 12 }}>ቦሎ valid until</div><strong style={{ color: isPast(v.boloValidUntil) ? 'var(--bad)' : undefined }}>{fmtDate(v.boloValidUntil)}</strong>{isPast(v.boloValidUntil) && <div><span className="badge bad">Expired</span></div>}</div>
          </div>

          <div className="grid cols-2">
            <div>
              <h3 style={{ marginTop: 0 }}>Ownership transfer · libre · plate change</h3>
              {!canTransfer ? (
                <p className="muted">Available to inspection stations and regional screeners.</p>
              ) : (
                <>
                  <ErrorBox error={transfer.error} />
                  {transfer.loading && !transfer.data && <div className="spinner" />}
                  {transfer.data && (
                    <Verdict ok={transfer.data.cleared} title={transfer.data.cleared ? 'CLEARED FOR TRANSFER' : 'TRANSFER BLOCKED'}>
                      {transfer.data.blockingPermit ? (
                        <p className="muted">
                          Blocking tint permit <span className="mono">{transfer.data.blockingPermit.permitNumber ?? transfer.data.blockingPermit.applicationNumber}</span> is <Badge value={transfer.data.blockingPermit.status} />. It must be ended (terminated) before ownership transfer, libre replacement or plate change.
                        </p>
                      ) : (
                        <p className="muted">No open or active tint permit is attached to this vehicle.</p>
                      )}
                    </Verdict>
                  )}
                </>
              )}
            </div>
            <div>
              <h3 style={{ marginTop: 0 }}>Annual inspection (ቦሎ) glass clearance</h3>
              {!canBolo ? (
                <p className="muted">Available to inspection stations.</p>
              ) : (
                <>
                  <ErrorBox error={bolo.error} />
                  {bolo.loading && !bolo.data && <div className="spinner" />}
                  {bolo.data && (
                    <Verdict ok={bolo.data.cleared} title={bolo.data.cleared ? 'ቦሎ MAY BE ISSUED' : 'ቦሎ NOT CLEARED'}>
                      {bolo.data.tintExempt && <p className="muted">Vehicle is tint-exempt; no glass measurement is required.</p>}
                      {bolo.data.missingPositions.length > 0 && (
                        <p className="muted">
                          Missing glass measurements in the last 30 days: {bolo.data.missingPositions.map((p) => <span key={p} className="badge warn" style={{ marginRight: 4 }}>{p.replaceAll('_', ' ')}</span>)}
                        </p>
                      )}
                      {bolo.data.failed.length > 0 && (
                        <p className="muted">
                          Failed positions: {bolo.data.failed.map((m) => <span key={m.id} className="badge bad" style={{ marginRight: 4 }}>{m.position.replaceAll('_', ' ')}</span>)}
                        </p>
                      )}
                      {bolo.data.cleared && !bolo.data.tintExempt && <p className="muted">All glass positions measured and passed within the last 30 days.</p>}
                    </Verdict>
                  )}
                </>
              )}
            </div>
          </div>

          <Feedback error={act.error} message={act.message} />

          {canEdit && (
            <form
              style={{ marginTop: 18 }}
              onSubmit={(e) => {
                const f = formData(e);
                const body: Record<string, unknown> = {};
                if (f.ownerName) body.ownerName = f.ownerName;
                if (f.use) body.use = f.use;
                if (f.boloValidUntil) body.boloValidUntil = f.boloValidUntil;
                void act.run(async () => {
                  const r = await api(`/vehicles/${enc}`, { method: 'PATCH', body });
                  refresh();
                  return r;
                }, 'Vehicle updated');
              }}
            >
              <h3>Update vehicle</h3>
              <div className="row">
                <Field label="Owner name"><input name="ownerName" defaultValue={v.ownerName} /></Field>
                <Field label="Use">
                  <select name="use" defaultValue={v.use}>{VEHICLE_USES.map((u) => <option key={u} value={u}>{u.replaceAll('_', ' ')}</option>)}</select>
                </Field>
                <Field label="ቦሎ valid until"><input name="boloValidUntil" type="date" defaultValue={v.boloValidUntil ? fmtDate(v.boloValidUntil) : ''} /></Field>
                <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Save</button></div>
              </div>
            </form>
          )}

          {isCommission && v.use === 'POLICE' && (
            <form
              style={{ marginTop: 18 }}
              onSubmit={(e) => {
                const f = formData(e);
                void act.run(async () => {
                  const r = await api(`/vehicles/${enc}/police-exemption`, { body: { exempt: f.exempt === 'true', decisionRef: f.decisionRef } });
                  refresh();
                  return r;
                }, 'Police commission decision recorded');
              }}
            >
              <h3>Police commission tint exemption</h3>
              <p className="muted">Currently: {v.tintExempt ? <span className="badge ok">Exempt</span> : <span className="badge">Not exempt</span>}</p>
              <div className="row">
                <Field label="Decision">
                  <select name="exempt" defaultValue={v.tintExempt ? 'false' : 'true'}>
                    <option value="true">Grant exemption</option>
                    <option value="false">Withdraw exemption</option>
                  </select>
                </Field>
                <Field label="Commission decision reference"><input name="decisionRef" required minLength={3} placeholder="e.g. FPC/2026/045" /></Field>
                <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Record decision</button></div>
              </div>
            </form>
          )}
          {isCommission && v.use !== 'POLICE' && <p className="muted" style={{ marginTop: 14 }}>Police commission exemptions apply only to vehicles registered for police use.</p>}
        </>
      )}
    </div>
  );
}

export default function VehiclesPage() {
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const list = useApi<Vehicle[]>(`/vehicles${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  const act = useAction();
  const canRegister = hasRole(user, 'INSPECTION_STATION');
  const { rows, pager } = usePagination(list.data, { label: 'vehicles' });

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <h1>Vehicles &amp; ቦሎ</h1>
      <p className="sub">Vehicle registration reference used for tint permits, glass measurement and annual inspection (ቦሎ).</p>

      <div className="card" style={{ borderLeft: '4px solid var(--accent)' }}>
        <h2 style={{ marginTop: 0 }}>Rules (§5.5.3)</h2>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>The annual inspection (ቦሎ) is issued only after the glass light-transmission (VLT) measurement of every glass position passes, unless the vehicle is tint-exempt.</li>
          <li>Ownership transfer, libre replacement and plate change are blocked while any tint permit (open application or active permit) exists on the vehicle; the permit must be ended first.</li>
          <li>Police vehicles may be exempted only by a police commission decision, which is audited.</li>
        </ul>
      </div>

      {canRegister && (
        <div className="card">
          <h2>Register / sync a vehicle</h2>
          <Feedback error={act.error} message={act.message} />
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const form = e.currentTarget;
              const body: Record<string, unknown> = {
                plateNumber: f.plateNumber,
                chassisNumber: f.chassisNumber,
                engineNumber: f.engineNumber,
                ownerName: f.ownerName,
                use: f.use,
                tintExempt: f.tintExempt === 'on',
              };
              if (f.region) body.region = f.region;
              if (f.boloValidUntil) body.boloValidUntil = f.boloValidUntil;
              void act.run(async () => {
                const r = await api<Vehicle>('/vehicles', { body });
                form.reset();
                list.reload();
                setSelected(r.plateNumber);
                return r;
              }, 'Vehicle saved');
            }}
          >
            <div className="row">
              <Field label="Plate number"><input name="plateNumber" required placeholder="AA-3-12345" /></Field>
              <Field label="Chassis number"><input name="chassisNumber" required /></Field>
              <Field label="Engine number"><input name="engineNumber" required /></Field>
            </div>
            <div className="row">
              <Field label="Owner name"><input name="ownerName" required /></Field>
              <Field label="Use">
                <select name="use" required defaultValue="PRIVATE">{VEHICLE_USES.map((u) => <option key={u} value={u}>{u.replaceAll('_', ' ')}</option>)}</select>
              </Field>
              <Field label="Region">
                <select name="region" defaultValue={user?.region ?? ''}>
                  <option value="">—</option>
                  {REGIONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </Field>
              <Field label="ቦሎ valid until"><input name="boloValidUntil" type="date" /></Field>
            </div>
            <div className="row" style={{ alignItems: 'center' }}>
              <label style={{ display: 'flex', gap: 6, fontWeight: 400 }}><input type="checkbox" name="tintExempt" style={{ width: 'auto' }} /> Tint-exempt vehicle</label>
              <div style={{ flex: 1 }} />
              <button disabled={act.busy}>{act.busy ? 'Saving…' : 'Save vehicle'}</button>
            </div>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Vehicle register</h2>
          <span className="total">{list.data ? `${list.data.length} shown` : '…'}</span>
        </div>
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="field" style={{ maxWidth: 420 }}>
            <label>Search plate, chassis or owner</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. AA-3-12345" />
          </div>
        </div>
        <ErrorBox error={list.error} />
        {list.loading && !list.data && (
          <div style={{ textAlign: 'center', padding: 20 }}>
            <div className="spinner" />
          </div>
        )}
        {list.data && list.data.length === 0 && <div className="empty">No vehicles found</div>}
        {list.data && list.data.length > 0 && (
          <table>
            <thead>
              <tr><th>Plate</th><th>Use</th><th>Owner</th><th>Region</th><th>ቦሎ valid until</th><th>Tint</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} style={{ cursor: 'pointer', background: selected === v.plateNumber ? 'var(--brand-50)' : undefined }} onClick={() => setSelected(v.plateNumber)}>
                  <td className="mono"><strong>{v.plateNumber}</strong></td>
                  <td><Badge value={v.use} /></td>
                  <td>{v.ownerName}</td>
                  <td>{v.region ?? '—'}</td>
                  <td style={{ color: isPast(v.boloValidUntil) ? 'var(--bad)' : undefined, fontWeight: isPast(v.boloValidUntil) ? 600 : undefined }}>{fmtDate(v.boloValidUntil)}</td>
                  <td>{v.tintExempt ? <span className="badge ok">Exempt</span> : <span className="muted">—</span>}</td>
                  <td><button className="secondary" onClick={(e) => { e.stopPropagation(); setSelected(v.plateNumber); }}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pager}
      </div>

      {selected && <VehicleDetail key={selected} plate={selected} onChanged={list.reload} />}
    </>
  );
}
