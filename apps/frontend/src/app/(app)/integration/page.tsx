'use client';

import { LICENCE_CATEGORIES, REGIONS } from '@dms/shared';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, formData, useAction, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { hasRole, useAuth } from '@/lib/auth';
import { confirmDialog } from '@/components/ConfirmDialog';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4500/api/v1';
const SCOPES = ['REGIONAL_DMS', 'PENALTY_SYSTEM'] as const;

interface ApiClient {
  id: string;
  name: string;
  region?: string | null;
  organizationId?: string | null;
  keyPrefix: string;
  scopes: string[];
  active: boolean;
  lastUsedAt?: string | null;
  createdAt: string;
}

interface Mapping {
  id: string;
  source: string;
  sourceCode: string;
  nationalCategory: string;
  codes: string[];
  note?: string | null;
}

interface StdResult {
  sourceCode: string;
  nationalCategory: string | null;
  codes: string[];
  mapped: boolean;
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text);
}

function ClientsCard() {
  const clients = useApi<ApiClient[]>('/integration/clients');
  const act = useAction();
  const [created, setCreated] = useState<{ name: string; apiKey: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const clientPage = usePagination(clients.data, { label: 'clients' });

  return (
    <div className="card">
      <div className="card-head">
        <h2><Icon name="lock" /> API clients</h2>
        <span className="total">{clients.data ? `${clients.data.filter((c) => c.active).length} active` : '…'}</span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>Regional driver management systems and the penalty system authenticate with an API key. Only the key&apos;s hash is stored.</p>
      <Feedback error={act.error} message={act.message} />

      {created && (
        <div style={{ border: '2px solid var(--accent)', background: 'var(--accent-50)', borderRadius: 12, padding: 16, marginBottom: 18 }}>
          <strong>New API key for {created.name}</strong>
          <div className="alert bad" style={{ margin: '10px 0' }}>Copy this key now. It will not be shown again — if lost, revoke the client and issue a new key.</div>
          <div className="row" style={{ alignItems: 'center' }}>
            <code className="mono" style={{ flex: 1, background: '#fff', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--line)', wordBreak: 'break-all' }}>{created.apiKey}</code>
            <button type="button" onClick={() => { copy(created.apiKey); setCopied(true); }}>{copied ? 'Copied' : 'Copy key'}</button>
            <button type="button" className="secondary" onClick={() => setCreated(null)}>Done</button>
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => {
          const f = formData(e);
          const form = e.currentTarget;
          const scopes = SCOPES.filter((s) => f[`scope_${s}`] === 'on');
          const body: Record<string, unknown> = { name: f.name, scopes };
          if (f.region) body.region = f.region;
          if (f.organizationId) body.organizationId = f.organizationId;
          void act.run(async () => {
            if (!scopes.length) throw new Error('Select at least one scope');
            const r = await api<{ id: string; name: string; apiKey: string }>('/integration/clients', { body });
            setCreated({ name: r.name, apiKey: r.apiKey });
            setCopied(false);
            form.reset();
            clients.reload();
            return r;
          }, 'API client created');
        }}
      >
        <div className="row">
          <Field label="Client name"><input name="name" required minLength={3} placeholder="e.g. Oromia DMS" /></Field>
          <Field label="Region">
            <select name="region" defaultValue="">
              <option value="">— (national)</option>
              {REGIONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Organization id (optional)"><input name="organizationId" /></Field>
        </div>
        <div className="row" style={{ alignItems: 'center', marginBottom: 6 }}>
          {SCOPES.map((s) => (
            <label key={s} style={{ display: 'flex', gap: 6, fontWeight: 400 }}>
              <input type="checkbox" name={`scope_${s}`} defaultChecked={s === 'REGIONAL_DMS'} style={{ width: 'auto' }} /> {s.replaceAll('_', ' ')}
            </label>
          ))}
          <div style={{ flex: 1 }} />
          <button disabled={act.busy}>{act.busy ? 'Creating…' : 'Create client & issue key'}</button>
        </div>
      </form>

      <ErrorBox error={clients.error} />
      {clients.loading && !clients.data && <div className="spinner" style={{ marginTop: 16 }} />}
      {clients.data && clients.data.length === 0 && <div className="empty">No API clients yet</div>}
      {clients.data && clients.data.length > 0 && (
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>Name</th><th>Region</th><th>Scopes</th><th>Key prefix</th><th>Status</th><th>Last used</th><th></th></tr></thead>
          <tbody>
            {clientPage.rows.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong><div className="muted">created {fmtDate(c.createdAt)}</div></td>
                <td>{c.region ?? 'National'}</td>
                <td>{c.scopes.map((s) => <span key={s} className="badge" style={{ marginRight: 4 }}>{s.replaceAll('_', ' ')}</span>)}</td>
                <td className="mono">{c.keyPrefix}…</td>
                <td>{c.active ? <span className="badge ok">Active</span> : <span className="badge bad">Revoked</span>}</td>
                <td>{c.lastUsedAt ? new Date(c.lastUsedAt).toLocaleString() : <span className="muted">never</span>}</td>
                <td>
                  {c.active && (
                    <button
                      className="danger"
                      disabled={act.busy}
                      onClick={async () => {
                        if (!(await confirmDialog(`Revoke API key for ${c.name}? The system will immediately lose access.`))) return;
                        void act.run(async () => {
                          const r = await api(`/integration/clients/${c.id}/revoke`, { method: 'POST' });
                          clients.reload();
                          return r;
                        }, `${c.name} revoked`);
                      }}
                    >
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {clientPage.pager}
    </div>
  );
}

function MappingsCard({ admin }: { admin: boolean }) {
  const [source, setSource] = useState('');
  const mappings = useApi<Mapping[]>(`/integration/category-mappings${source ? `?source=${encodeURIComponent(source)}` : ''}`);
  const all = useApi<Mapping[]>('/integration/category-mappings');
  const act = useAction();
  const sources = useMemo(() => [...new Set((all.data ?? []).map((m) => m.source))].sort(), [all.data]);
  const grouped = useMemo(() => {
    const g = new Map<string, Mapping[]>();
    for (const m of mappings.data ?? []) g.set(m.source, [...(g.get(m.source) ?? []), m]);
    return [...g.entries()];
  }, [mappings.data]);
  const reloadAll = () => {
    mappings.reload();
    all.reload();
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2><Icon name="globe" /> Category mappings (§5.1)</h2>
        <span className="total">{mappings.data?.length ?? 0} mappings</span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>Regional and foreign licence categories are standardized to the national categories (A1–D3) through these mappings. National category codes always map to themselves.</p>
      <Feedback error={act.error} message={act.message} />

      {admin && (
        <form
          onSubmit={(e) => {
            const f = formData(e);
            const form = e.currentTarget;
            const codes = (f.codes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
            void act.run(async () => {
              const r = await api('/integration/category-mappings', { body: { source: f.source.toUpperCase(), sourceCode: f.sourceCode, nationalCategory: f.nationalCategory, codes, note: f.note } });
              form.reset();
              reloadAll();
              return r;
            }, 'Mapping saved');
          }}
        >
          <div className="row">
            <Field label="Source system">
              <input name="source" required list="mapping-sources" placeholder="OROMIA-DMS, FOREIGN:KENYA" />
            </Field>
            <datalist id="mapping-sources">{sources.map((s) => <option key={s} value={s} />)}</datalist>
            <Field label="Source code"><input name="sourceCode" required placeholder="e.g. 3RD-GRADE" /></Field>
            <Field label="National category">
              <select name="nationalCategory" required>{LICENCE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            </Field>
          </div>
          <div className="row">
            <Field label="Licence codes (comma-separated, optional)"><input name="codes" placeholder="e.g. 78, 95" /></Field>
            <Field label="Note"><input name="note" /></Field>
            <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Add / update mapping</button></div>
          </div>
        </form>
      )}

      <div className="row" style={{ marginTop: 6 }}>
        <div className="field" style={{ maxWidth: 260 }}>
          <label>Filter by source</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All sources</option>
            {sources.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <ErrorBox error={mappings.error} />
      {mappings.loading && !mappings.data && <div className="spinner" />}
      {mappings.data && mappings.data.length === 0 && <div className="empty">No mappings defined</div>}
      {grouped.map(([src, rows]) => (
        <MappingGroup key={src} src={src} rows={rows} admin={admin} act={act} reloadAll={reloadAll} />
      ))}
      <StandardizeTool />
    </div>
  );
}

function MappingGroup({ src, rows: all, admin, act, reloadAll }: { src: string; rows: Mapping[]; admin: boolean; act: ReturnType<typeof useAction>; reloadAll: () => void }) {
  const { rows, pager } = usePagination(all, { label: 'codes' });
  return (
    <div style={{ marginTop: 14 }}>
      <h3 style={{ margin: '0 0 8px' }}><span className="badge">{src}</span> <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{all.length} codes</span></h3>
      <table>
        <thead><tr><th>Source code</th><th>National category</th><th>Codes</th><th>Note</th>{admin && <th></th>}</tr></thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td className="mono">{m.sourceCode}</td>
              <td><span className="badge ok">{m.nationalCategory}</span></td>
              <td>{m.codes.length ? m.codes.join(', ') : <span className="muted">—</span>}</td>
              <td className="muted">{m.note ?? '—'}</td>
              {admin && (
                <td>
                  <button
                    className="secondary"
                    disabled={act.busy}
                    onClick={async () => {
                      if (!(await confirmDialog(`Delete mapping ${m.source} ${m.sourceCode} → ${m.nationalCategory}?`))) return;
                      void act.run(async () => {
                        const r = await api(`/integration/category-mappings/${m.id}`, { method: 'DELETE' });
                        reloadAll();
                        return r;
                      }, 'Mapping deleted');
                    }}
                  >
                    Delete
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {pager}
    </div>
  );
}

function StandardizeTool() {
  const act = useAction();
  const [results, setResults] = useState<StdResult[] | null>(null);
  return (
    <div style={{ marginTop: 26, paddingTop: 18, borderTop: '1px solid var(--line)' }}>
      <h3 style={{ marginTop: 0 }}>Test standardization</h3>
      <form
        onSubmit={(e) => {
          const f = formData(e);
          const codes = (f.codes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
          void act.run(async () => {
            if (!codes.length) throw new Error('Enter at least one code');
            const r = await api<StdResult[]>('/integration/standardize', { body: { source: f.source.toUpperCase(), codes } });
            setResults(r);
            return r;
          });
        }}
      >
        <div className="row">
          <Field label="Source system"><input name="source" required list="mapping-sources" /></Field>
          <Field label="Codes (comma-separated)"><input name="codes" required placeholder="e.g. 3RD-GRADE, B1, TAXI" /></Field>
          <div className="field" style={{ flex: 0 }}><button disabled={act.busy}>Standardize</button></div>
        </div>
      </form>
      <ErrorBox error={act.error} />
      {results && (
        <table>
          <thead><tr><th>Source code</th><th>National category</th><th>Codes</th><th>Result</th></tr></thead>
          <tbody>
            {results.map((r, i) => (
              <tr key={`${r.sourceCode}-${i}`} style={r.mapped ? undefined : { background: 'var(--bad-bg)' }}>
                <td className="mono">{r.sourceCode}</td>
                <td>{r.nationalCategory ? <strong>{r.nationalCategory}</strong> : <span style={{ color: 'var(--bad)' }}>—</span>}</td>
                <td>{r.codes.length ? r.codes.join(', ') : '—'}</td>
                <td>{r.mapped ? <span className="badge ok">Mapped</span> : <span className="badge bad">Unmapped</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const ENDPOINTS: { method: string; path: string; scope: string; desc: string }[] = [
  { method: 'POST', path: '/fayda/verify', scope: 'REGIONAL_DMS', desc: 'Verify a Fayda number {faydaNumber, fullName, dateOfBirth}; returns any existing NDIN.' },
  { method: 'GET', path: '/drivers/status?ndin=|faydaNumber=', scope: 'REGIONAL_DMS', desc: 'National status before issuance: licence, categories, legacy licences, training, tests, medical, penalty points.' },
  { method: 'POST', path: '/drivers', scope: 'REGIONAL_DMS', desc: 'Register a driver (Fayda-verified); returns the NDIN.' },
  { method: 'POST', path: '/licences/issue', scope: 'REGIONAL_DMS', desc: 'Issue a category {driver, category, source?}; regional codes are standardized via the mappings. Returns licence number and signed QR token.' },
  { method: 'POST', path: '/licences/:number/status', scope: 'REGIONAL_DMS', desc: 'Suspend, revoke or reinstate {status, reason, until?}.' },
  { method: 'POST', path: '/licences/:number/renew', scope: 'REGIONAL_DMS', desc: 'Renew a licence.' },
  { method: 'GET', path: '/changes?since=<ISO date>', scope: 'REGIONAL_DMS', desc: 'Licence events since a timestamp for synchronization (own region, max 1000).' },
  { method: 'POST', path: '/legacy-licences/batch', scope: 'REGIONAL_DMS', desc: 'Bulk-enter legacy licences {records: [...]} (max 1000).' },
  { method: 'POST', path: '/penalties', scope: 'PENALTY_SYSTEM', desc: 'Push a penalty {driver, offenceCode, at, points?, plateNumber?, place?}.' },
  { method: 'GET', path: '/changes/penalty-view?since=<ISO date>', scope: 'PENALTY_SYSTEM', desc: 'Real-time licence status and suspension changes for the penalty system.' },
];

function DocsCard() {
  const base = `${API_BASE}/integration/v1`;
  const curl = `curl -X POST "${base}/licences/issue" \\
  -H "x-api-key: dms_xxxxxxxxxxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"driver":"ET-NDIN-0000001","category":"3RD-GRADE","source":"OROMIA-DMS"}'`;
  return (
    <div className="card">
      <div className="card-head">
        <h2><Icon name="settings" /> Regional API reference</h2>
        <span className="total mono">x-api-key</span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Base URL <code className="mono">{base}</code> · every request must carry the <code className="mono">x-api-key</code> header. Calls act as a licensing authority of the client&apos;s region and are audited as <code className="mono">api:&lt;client id&gt;</code>.
      </p>
      <table>
        <thead><tr><th>Method</th><th>Endpoint</th><th>Scope</th><th>Description</th></tr></thead>
        <tbody>
          {ENDPOINTS.map((e) => (
            <tr key={e.method + e.path}>
              <td><span className={`badge ${e.method === 'GET' ? 'ok' : 'warn'}`}>{e.method}</span></td>
              <td className="mono">{e.path}</td>
              <td><span className="badge">{e.scope.replaceAll('_', ' ')}</span></td>
              <td className="muted">{e.desc}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="card-head" style={{ marginTop: 18, marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>Example</h3>
        <button className="secondary" onClick={() => copy(curl)}>Copy</button>
      </div>
      <pre className="mono" style={{ background: '#0f172a', color: '#d7f5e3', padding: 16, borderRadius: 10, overflowX: 'auto', fontSize: 13, margin: 0 }}>{curl}</pre>
    </div>
  );
}

export default function IntegrationPage() {
  const { user } = useAuth();
  const admin = hasRole(user);
  const canView = hasRole(user, 'MOL_REVIEWER', 'LICENSING_OFFICER');

  return (
    <>
      <h1>Regional integration &amp; data standardization</h1>
      <p className="sub">Connect regional driver management systems and the penalty system to the national registry, and keep licence categories standardized.</p>
      {!canView ? (
        <div className="card empty">Your role does not have access to integration settings.</div>
      ) : (
        <>
          {admin && <ClientsCard />}
          <MappingsCard admin={admin} />
          <DocsCard />
        </>
      )}
    </>
  );
}
