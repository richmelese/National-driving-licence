'use client';

import { DEFAULT_FOREIGN_CATEGORY_MAP, IDP_VALIDITY_MONTHS, VISITOR_VALIDITY_MONTHS } from '@dms/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CountrySelect } from '@/components/CountrySelect';
import { DriverPicker, PickedDriver } from '@/components/DriverPicker';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { confirmDialog, promptDialog } from '@/components/ConfirmDialog';

const STATUSES = ['PENDING', 'VERIFIED', 'REJECTED', 'CONVERTED'] as const;

export default function ForeignPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isOfficer = hasRole(user, 'LICENSING_OFFICER');
  const canList = hasRole(user, 'LICENSING_OFFICER', 'MOL_REVIEWER', 'LICENSING_APPROVER', 'CARD_PRINTER', 'LEGACY_OFFICER', 'REGIONAL_SUPERVISOR', 'LICENSING_SUPERVISOR');
  const canCheck = hasRole(user, 'TRAFFIC_POLICE', 'LICENSING_OFFICER');
  const canSeeIdp = hasRole(user, 'LICENSING_OFFICER', 'MOL_REVIEWER', 'TRAFFIC_POLICE');

  const [status, setStatus] = useState('');
  const list = useApi<any[]>(canList ? `/foreign-licences${status ? `?status=${status}` : ''}` : null);
  const idps = useApi<any[]>(canSeeIdp ? '/foreign-licences/idp' : null);
  const listPage = usePagination(list.data, { label: 'foreign licences' });
  const idpPage = usePagination(idps.data, { label: 'permits' });

  // Register form
  const reg = useAction();
  const [regDriver, setRegDriver] = useState<PickedDriver | null>(null);
  const [kind, setKind] = useState<'CONVERSION' | 'VISITOR'>('CONVERSION');
  const [registered, setRegistered] = useState<any>(null);

  // Row actions
  const rowAct = useAction();

  // Visitor check
  const check = useAction();
  const [checkResult, setCheckResult] = useState<any>(null);

  // IDP
  const idpAct = useAction();
  const [idpDriver, setIdpDriver] = useState<PickedDriver | null>(null);
  const [issuedIdp, setIssuedIdp] = useState<any>(null);

  const verify = async (row: any, verified: boolean) => {
    const note = await promptDialog(verified ? `Verify ${row.licenceNumber}?` : `Reject ${row.licenceNumber}?`, {
      detail: verified ? 'Record how the licence was confirmed with the issuing authority.' : 'The licence cannot be converted once rejected.',
      label: verified ? 'Verification note' : 'Reason for rejecting',
      placeholder: verified ? 'e.g. Confirmed with the issuing authority by e-mail' : 'e.g. Issuing authority has no record of this number',
      minLength: 3,
      confirmLabel: verified ? 'Mark verified' : 'Reject licence',
      tone: verified ? 'ok' : 'danger',
    });
    if (note === null) return;
    void rowAct.run(async () => {
      const r = await api(`/foreign-licences/${row.id}/verify`, { body: { verified, note: note.trim() } });
      list.reload();
      return r;
    }, verified ? `${row.licenceNumber} verified` : `${row.licenceNumber} rejected`);
  };

  /** Conversion goes through a FOREIGN_CONVERSION application: approved by L2, printed by L3 (W6.9). */
  const convert = async (row: any) => {
    if (!(await confirmDialog(`Open a conversion application for ${row.country} licence ${row.licenceNumber} (national categories ${(row.mappedCategories ?? []).join(', ')}) for ${row.driver?.fullName}?`))) return;
    void rowAct.run(async () => {
      const app = await api<any>('/applications', { body: { driverId: row.driverId, type: 'FOREIGN_CONVERSION', foreignLicenceId: row.id } });
      router.push(`/applications/${app.id}`);
      return app;
    }, `Conversion application opened`);
  };

  const mapEntries = Object.entries(DEFAULT_FOREIGN_CATEGORY_MAP);

  return (
    <>
      <h1>Foreign licences &amp; international permits</h1>
      <p className="sub">
        Conversion of foreign licences to national categories, visitor validity ({VISITOR_VALIDITY_MONTHS} months from entry) and International Driving Permits ({IDP_VALIDITY_MONTHS} months).
      </p>

      {isOfficer && (
        <div className="grid cols-2" style={{ alignItems: 'start', marginBottom: 20 }}>
          <div className="card">
            <div className="card-head">
              <h2>Register a foreign licence</h2>
              <Icon name="globe" />
            </div>
            <div className="alert" style={{ background: 'var(--info-bg)', color: 'var(--info)', marginBottom: 14 }}>
              The holder must already be in the national registry. Foreign nationals are registered on the Drivers page using the <strong>manual identity exception</strong> (passport / diplomatic ID).
            </div>
            <Feedback error={reg.error} message={reg.message} />
            {registered && (
              <div className="alert ok" style={{ marginTop: -6 }}>
                Mapped to national categories: <strong>{(registered.mappedCategories ?? []).join(', ') || '—'}</strong>
                {registered.unmapped?.length > 0 && <div>Not mapped (no national equivalent): {registered.unmapped.join(', ')}</div>}
                {registered.visitorValidUntil && <div>Visitor validity until {fmtDate(registered.visitorValidUntil)}</div>}
              </div>
            )}
            <form
              onSubmit={(e) => {
                const f = formData(e);
                const form = e.currentTarget;
                if (!regDriver) return;
                const foreignCategories = (f.foreignCategories ?? '')
                  .split(/[,;\s]+/)
                  .map((c) => c.trim().toUpperCase())
                  .filter(Boolean);
                void reg.run(async () => {
                  const r = await api('/foreign-licences', {
                    body: {
                      driverId: regDriver.id,
                      country: f.country,
                      licenceNumber: f.licenceNumber,
                      foreignCategories,
                      issuedAt: f.issuedAt,
                      expiresAt: f.expiresAt,
                      kind,
                      entryDate: kind === 'VISITOR' ? f.entryDate : undefined,
                    },
                  });
                  setRegistered(r);
                  form.reset();
                  setRegDriver(null);
                  list.reload();
                  return r;
                }, 'Foreign licence registered — pending verification');
              }}
            >
              <DriverPicker value={regDriver} onChange={setRegDriver} label="Holder" />
              <Field label="Purpose">
                <div style={{ display: 'flex', gap: 18 }}>
                  {(['CONVERSION', 'VISITOR'] as const).map((k) => (
                    <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
                      <input type="radio" style={{ width: 'auto' }} checked={kind === k} onChange={() => setKind(k)} />
                      {k === 'CONVERSION' ? 'Conversion to national licence' : 'Visitor (temporary use)'}
                    </label>
                  ))}
                </div>
              </Field>
              <div className="row">
                <Field label="Issuing country">
                  <CountrySelect name="country" required />
                </Field>
                <Field label="Foreign licence number">
                  <input name="licenceNumber" required />
                </Field>
              </div>
              <Field label="Foreign categories (comma-separated)">
                <input name="foreignCategories" required placeholder="e.g. B, C1" />
              </Field>
              <div className="row">
                <Field label="Issued on">
                  <input name="issuedAt" type="date" />
                </Field>
                <Field label="Expires on">
                  <input name="expiresAt" type="date" required />
                </Field>
                {kind === 'VISITOR' && (
                  <Field label="Entry into Ethiopia">
                    <input name="entryDate" type="date" required />
                  </Field>
                )}
              </div>
              <button disabled={reg.busy || !regDriver}>{reg.busy ? 'Registering…' : 'Register'}</button>
            </form>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Default category mapping</h2>
              <span className="total">reference</span>
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              Used when master data has no country-specific mapping. Holders of C or D categories also receive B2 on conversion.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Foreign category</th>
                  <th>National category</th>
                </tr>
              </thead>
              <tbody>
                {mapEntries.map(([k, v]) => (
                  <tr key={k}>
                    <td className="mono">{k}</td>
                    <td className="mono">{v.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canList && (
        <div className="card">
          <div className="card-head">
            <h2>Foreign licences</h2>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
                <option value="">All statuses</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              {list.data && <span className="total">{list.data.length}</span>}
            </div>
          </div>
          <Feedback error={rowAct.error} message={rowAct.message} />
          <ErrorBox error={list.error} />
          {list.loading && !list.data && <div className="empty">Loading…</div>}
          {list.data && list.data.length === 0 && <div className="empty">No foreign licences{status ? ` with status ${status}` : ''}.</div>}
          {list.data && list.data.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Holder</th>
                    <th>Country / number</th>
                    <th>Kind</th>
                    <th>Categories</th>
                    <th>Valid until</th>
                    <th>Status</th>
                    {isOfficer && <th />}
                  </tr>
                </thead>
                <tbody>
                  {listPage.rows.map((r) => {
                    const expired = new Date(r.expiresAt) < new Date();
                    return (
                      <tr key={r.id}>
                        <td>
                          {r.driver?.fullName}
                          <div className="mono muted">{r.driver?.ndin}</div>
                        </td>
                        <td>
                          {r.country}
                          <div className="mono muted">{r.licenceNumber}</div>
                        </td>
                        <td>
                          <span className="badge">{r.kind}</span>
                        </td>
                        <td>
                          <span className="mono">{(r.foreignCategories ?? []).join(', ')}</span>
                          <span className="muted"> → </span>
                          <strong className="mono">{(r.mappedCategories ?? []).join(', ')}</strong>
                        </td>
                        <td>
                          {fmtDate(r.kind === 'VISITOR' ? r.visitorValidUntil ?? r.expiresAt : r.expiresAt)}
                          {expired && <div><span className="badge bad">EXPIRED</span></div>}
                        </td>
                        <td>
                          <Badge value={r.status} />
                          {r.note && <div className="muted" style={{ fontSize: 12, maxWidth: 220 }}>{r.note}</div>}
                        </td>
                        {isOfficer && (
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {r.status === 'PENDING' && (
                              <>
                                <button type="button" disabled={rowAct.busy} onClick={() => verify(r, true)}>
                                  Verify
                                </button>{' '}
                                <button type="button" className="danger" disabled={rowAct.busy} onClick={() => verify(r, false)}>
                                  Reject
                                </button>
                              </>
                            )}
                            {r.status === 'VERIFIED' && r.kind === 'CONVERSION' && (
                              <button type="button" disabled={rowAct.busy || expired} onClick={() => convert(r)} title="Opens a conversion application; L2 approves after a valid medical result">
                                Apply for conversion
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {listPage.pager}
        </div>
      )}

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        {canCheck && (
          <div className="card">
            <div className="card-head">
              <h2>Visitor / foreign licence check</h2>
              <Icon name="shield" />
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              Roadside check: may this foreign licence be used in Ethiopia today?
            </p>
            <form
              onSubmit={(e) => {
                const f = formData(e);
                void check.run(async () => {
                  setCheckResult(null);
                  const r = await api(`/foreign-licences/visitor-check?country=${encodeURIComponent(f.country ?? '')}&licenceNumber=${encodeURIComponent(f.licenceNumber ?? '')}`);
                  setCheckResult(r);
                  return r;
                });
              }}
            >
              <div className="row">
                <Field label="Country">
                  <CountrySelect name="country" required />
                </Field>
                <Field label="Licence number">
                  <input name="licenceNumber" required />
                </Field>
              </div>
              <button disabled={check.busy}>{check.busy ? 'Checking…' : 'Check'}</button>
            </form>
            <ErrorBox error={check.error} />
            {checkResult && (
              <div className={`alert ${checkResult.valid ? 'ok' : 'bad'}`} style={{ marginTop: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 700 }}>
                  <Icon name={checkResult.valid ? 'check' : 'x'} />
                  {checkResult.valid ? 'VALID for driving in Ethiopia' : 'NOT VALID'}
                </div>
                {checkResult.reason && <div>{checkResult.reason}</div>}
                {checkResult.holder && (
                  <div style={{ marginTop: 6 }}>
                    Holder: <strong>{checkResult.holder.fullName}</strong> <span className="mono">{checkResult.holder.ndin}</span>
                  </div>
                )}
                {checkResult.kind && (
                  <div>
                    {checkResult.kind} · {checkResult.status} · valid until {fmtDate(checkResult.validUntil)}
                  </div>
                )}
                {checkResult.categories?.length > 0 && (
                  <div>
                    Categories: <strong className="mono">{checkResult.categories.join(', ')}</strong>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {canSeeIdp && (
          <div className="card">
            <div className="card-head">
              <h2>International Driving Permits</h2>
              {idps.data && <span className="total">{idps.data.length}</span>}
            </div>
            {isOfficer && (
              <>
                <Feedback error={idpAct.error} message={idpAct.message} />
                {issuedIdp && (
                  <div className="alert ok" style={{ marginTop: -6 }}>
                    Permit <strong className="mono">{issuedIdp.permitNumber}</strong> · categories {(issuedIdp.categories ?? []).join(', ')} · expires {fmtDate(issuedIdp.expiresAt)}
                  </div>
                )}
                <DriverPicker value={idpDriver} onChange={setIdpDriver} label="National licence holder" />
                <button
                  type="button"
                  disabled={idpAct.busy || !idpDriver}
                  onClick={() =>
                    void idpAct.run(async () => {
                      const r = await api('/foreign-licences/idp', { body: { driverId: idpDriver!.id } });
                      setIssuedIdp(r);
                      setIdpDriver(null);
                      idps.reload();
                      return r;
                    }, 'International Driving Permit issued')
                  }
                >
                  {idpAct.busy ? 'Issuing…' : 'Issue IDP'}
                </button>
                <p className="muted" style={{ fontSize: 12 }}>
                  Includes all active national categories; valid {IDP_VALIDITY_MONTHS} months or until the earliest category expiry, whichever is sooner.
                </p>
              </>
            )}
            <ErrorBox error={idps.error} />
            {idps.loading && !idps.data && <div className="empty">Loading…</div>}
            {idps.data && idps.data.length === 0 && <div className="empty">No permits issued yet.</div>}
            {idps.data && idps.data.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Permit</th>
                    <th>Holder</th>
                    <th>Categories</th>
                    <th>Issued</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {idpPage.rows.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">{p.permitNumber}</td>
                      <td>
                        {p.driver?.fullName}
                        <div className="mono muted">{p.driver?.ndin}</div>
                      </td>
                      <td className="mono">{(p.categories ?? []).join(', ')}</td>
                      <td>{fmtDate(p.issuedAt)}</td>
                      <td>
                        {fmtDate(p.expiresAt)} {new Date(p.expiresAt) < new Date() && <span className="badge bad">EXPIRED</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {idpPage.pager}
          </div>
        )}
      </div>

      {!isOfficer && canList && (
        <div className="card">
          <h2>Default category mapping</h2>
          <table>
            <tbody>
              {mapEntries.map(([k, v]) => (
                <tr key={k}>
                  <td className="mono">{k}</td>
                  <td className="mono">{v.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!canList && !canCheck && !canSeeIdp && <div className="card empty">Your role has no access to foreign licence services.</div>}
    </>
  );
}
