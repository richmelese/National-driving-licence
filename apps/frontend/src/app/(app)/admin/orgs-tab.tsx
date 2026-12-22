'use client';

import { REGIONS } from '@dms/shared';
import { useMemo, useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { Badge, ErrorBox, Field, formData, useAction } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Drawer, Kpi, Search, downloadCsv } from './admin-ui';
import { confirmDialog } from '@/components/ConfirmDialog';

export const ORG_TYPES = [
  'MINISTRY', 'REGIONAL_BUREAU', 'LICENSING_AUTHORITY', 'TRAINING_INSTITUTION', 'TEST_CENTRE', 'HEALTH_FACILITY',
  'HOSPITAL_MEDICAL_BOARD', 'POLICE_COMMISSION', 'FOREIGN_AFFAIRS_PROTOCOL', 'APPOINTING_INSTITUTION', 'TINT_INSTALLER', 'INSPECTION_STATION',
];
const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const ACCREDITED = ['TRAINING_INSTITUTION', 'TEST_CENTRE', 'HEALTH_FACILITY'];

export function OrgsTab({ orgs, act }: { orgs: { data: any[] | null; error: unknown; reload: () => void }; act: ReturnType<typeof useAction> }) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [panel, setPanel] = useState<null | { org?: any }>(null);
  const all = orgs.data ?? [];

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((o) => (!type || o.type === type) && (!s || `${o.name} ${o.region ?? ''} ${o.registrationNumber ?? ''} ${o.accreditationNo ?? ''}`.toLowerCase().includes(s)));
  }, [all, q, type]);
  const { rows, pager, setPage } = usePagination(filtered, { label: 'organizations' });
  const soon = Date.now() + 60 * 864e5;

  const save = (body: Record<string, unknown>) =>
    void act.run(async () => {
      const r = panel?.org ? await api(`/admin/organizations/${panel.org.id}`, { method: 'PATCH', body }) : await api('/admin/organizations', { body });
      setPanel(null);
      orgs.reload();
      return r;
    }, panel?.org ? 'Organization updated' : 'Organization created');

  return (
    <>
      <div className="grid cols-4">
        <Kpi icon="grid" label="Organizations" value={all.length} note={`${all.filter((o) => o.active !== false).length} active`} />
        <Kpi icon="card" label="Licensing authorities" value={all.filter((o) => o.type === 'LICENSING_AUTHORITY' || o.type === 'REGIONAL_BUREAU').length} note="incl. regional bureaus" tone="blue" />
        <Kpi icon="book" label="Training & test centres" value={all.filter((o) => o.type === 'TRAINING_INSTITUTION' || o.type === 'TEST_CENTRE').length} tone="gold" />
        <Kpi icon="alert" label="Accreditation expiring" value={all.filter((o) => o.accreditedUntil && new Date(o.accreditedUntil).getTime() < soon).length} note="within 60 days or expired" tone="red" />
      </div>
      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="Search name, region, registration or accreditation no." />
          <select value={type} onChange={(e) => { setType(e.target.value); setPage(0); }} aria-label="Type">
            <option value="">All types</option>
            {ORG_TYPES.map((o) => <option key={o} value={o}>{nice(o)}</option>)}
          </select>
          <span className="grow" />
          <button className="secondary" onClick={() => downloadCsv('organizations', ['Name', 'Type', 'Region', 'Registration', 'Accreditation', 'Accredited until', 'Users', 'Active'], filtered.map((o) => [o.name, o.type, o.region, o.registrationNumber, o.accreditationNo, o.accreditedUntil, o._count?.users, o.active === false ? 'no' : 'yes']))}>Export CSV</button>
          <button onClick={() => setPanel({})}>+ Add organization</button>
        </div>
        <ErrorBox error={orgs.error} />
        {orgs.data && filtered.length === 0 && <div className="empty">No organizations match.</div>}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>Organization</th><th>Type</th><th>{t('region')}</th><th>Accreditation</th><th>Users</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
            <tbody>
              {rows.map((o) => {
                const exp = o.accreditedUntil ? new Date(o.accreditedUntil) : null;
                return (
                  <tr key={o.id} className={o.active === false ? 'dim' : ''}>
                    <td><b>{o.name}</b>{o.registrationNumber && <div className="muted mono">Reg. {o.registrationNumber}</div>}</td>
                    <td><span className="role-chip soft">{nice(o.type)}</span></td>
                    <td>{o.region ?? t('national')}</td>
                    <td>
                      {ACCREDITED.includes(o.type) ? (
                        exp ? (
                          <>
                            <span className="mono">{o.accreditationNo ?? '—'}</span>
                            <div className={exp.getTime() < Date.now() ? 'text-bad' : exp.getTime() < soon ? 'text-warn' : 'muted'}>until {fmtDate(o.accreditedUntil)}</div>
                          </>
                        ) : <span className="muted">not accredited</span>
                      ) : <span className="muted">n/a</span>}
                    </td>
                    <td>{o._count?.users ?? 0}</td>
                    <td>{o.active === false ? <Badge value="REVOKED" /> : <Badge value="ACTIVE" />}</td>
                    <td>
                      <div className="actions">
                        <button className="secondary" onClick={() => setPanel({ org: o })}>Edit</button>
                        <button
                          className={o.active === false ? 'secondary' : 'danger'}
                          onClick={async () => {
                            if (o.active === false || (await confirmDialog(`Deactivate ${o.name}? Its users keep their accounts but the organization can no longer submit records.`)))
                              void act.run(async () => { await api(`/admin/organizations/${o.id}`, { method: 'PATCH', body: { active: o.active === false } }); orgs.reload(); }, o.active === false ? 'Organization reactivated' : 'Organization deactivated');
                          }}
                        >
                          {o.active === false ? 'Reactivate' : 'Deactivate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {pager}
        <p className="muted" style={{ marginTop: 10 }}>Accreditation numbers and validity are managed on the Institutions &amp; accreditation page.</p>
      </div>

      {panel && (
        <Drawer title={panel.org ? `Edit ${panel.org.name}` : 'Add organization'} subtitle={panel.org ? nice(panel.org.type) : 'Ministry, bureau, authority, school, centre, facility or partner'} onClose={() => setPanel(null)}>
          <form
            onSubmit={(e) => {
              const f = formData(e);
              const body: Record<string, unknown> = { ...f };
              for (const k of Object.keys(body)) if (body[k] === '') body[k] = panel.org ? null : undefined;
              if (panel.org) delete body.type;
              save(body);
            }}
          >
            <Field label="Name"><input name="name" required minLength={2} defaultValue={panel.org?.name ?? ''} /></Field>
            {!panel.org && <Field label="Type"><select name="type">{ORG_TYPES.map((o) => <option key={o} value={o}>{nice(o)}</option>)}</select></Field>}
            <Field label={t('region')}><select name="region" defaultValue={panel.org?.region ?? ''}><option value="">— national —</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            <Field label="Registration number (tint installers, inspection stations)"><input name="registrationNumber" defaultValue={panel.org?.registrationNumber ?? ''} /></Field>
            <div className="drawer-actions">
              <button type="button" className="secondary" onClick={() => setPanel(null)}>Cancel</button>
              <button disabled={act.busy}>{panel.org ? 'Save changes' : 'Create organization'}</button>
            </div>
          </form>
        </Drawer>
      )}
    </>
  );
}
