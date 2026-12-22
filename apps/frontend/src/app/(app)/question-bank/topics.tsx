'use client';

import { LANGUAGES } from '@dms/shared';
import { useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { Topic, TOPIC_COLORS } from './shared';
import { alertDialog, confirmDialog } from '@/components/ConfirmDialog';

interface Rebalanced {
  category: string;
  topics: { topic: string; count: number; percentage: number }[];
  deleted: boolean;
  shortfalls: { topic: string; approved: number; required: number }[];
}

function describe(r: Rebalanced[]) {
  if (!r.length) return '';
  return (
    ' Blueprints rebalanced: ' +
    r.map((b) => (b.deleted ? `${b.category} (removed: it had only this topic)` : `${b.category} → ${b.topics.map((t) => `${t.topic} ${t.percentage}% × ${t.count}`).join(', ')}${b.shortfalls.length ? ` — pool short: ${b.shortfalls.map((s) => `${s.topic} ${s.approved}/${s.required}`).join(', ')}` : ''}`)).join('; ')
  );
}

export function TopicsTab({ topics, canEdit, reload }: { topics: Topic[] | null; canEdit: boolean; reload: () => void }) {
  const act = useAction();
  const [creating, setCreating] = useState(false);
  const { rows, pager } = usePagination(topics, { label: 'topics' });
  return (
    <>
      {canEdit && (
        <div className="card">
          <div className="card-head">
            <h2>New topic</h2>
            <button type="button" className="secondary" onClick={() => setCreating((c) => !c)}>
              {creating ? 'Hide' : 'New topic'}
            </button>
          </div>
          {creating && (
            <TopicForm
              onSaved={() => {
                setCreating(false);
                reload();
              }}
            />
          )}
        </div>
      )}
      <div className="card">
        <div className="card-head">
          <h2>Exam topics</h2>
          {topics && <span className="total">{topics.length}</span>}
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Questions, blueprints and scorecards are grouped by topic. Deactivating a topic takes its questions out of the live pool and rebalances every blueprint that used it
          (the test keeps its length). A topic with questions cannot be deleted.
        </p>
        <Feedback error={act.error} message={act.message} />
        {!topics && <div className="empty">Loading…</div>}
        {topics && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Topic</th>
                  <th>Names</th>
                  <th>Code prefix</th>
                  <th>Order</th>
                  <th>Questions</th>
                  <th>Status</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.code} style={{ opacity: t.active ? 1 : 0.6 }}>
                    <td>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={{ width: 12, height: 12, borderRadius: 3, background: TOPIC_COLORS[t.color ?? ''] ?? 'var(--line)', flexShrink: 0 }} />
                        <div>
                          <strong>{t.name.en ?? t.code}</strong>
                          <div className="mono muted" style={{ fontSize: 12 }}>{t.code}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ fontSize: 12, maxWidth: 260 }}>
                      {(() => {
                        const others = LANGUAGES.filter((l) => l.code !== 'en');
                        const missing = others.filter((l) => !t.name[l.code]);
                        return (
                          <>
                            {others.filter((l) => t.name[l.code]).map((l) => (
                              <div key={l.code} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={t.name[l.code]}>
                                <span className="muted mono">{l.code}</span> {t.name[l.code]}
                              </div>
                            ))}
                            {missing.length > 0 && (
                              <div className="muted">{missing.map((l) => l.code).join(', ')}: English shown</div>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>Q-{t.codePrefix}-001</td>
                    <td>{t.order}</td>
                    <td style={{ fontSize: 12 }}>
                      <strong>{t.byStatus.APPROVED ?? 0}</strong> approved
                      <div className="muted">
                        {t.byStatus.DRAFT ?? 0} draft · {t.byStatus.IN_REVIEW ?? 0} review · {t.byStatus.RETIRED ?? 0} retired
                      </div>
                    </td>
                    <td>{t.active ? <span className="badge ok">active</span> : <span className="badge">inactive</span>}</td>
                    {canEdit && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          className="secondary"
                          disabled={act.busy}
                          onClick={async () =>
                            (t.active ? (await confirmDialog(`Deactivate ${t.code}? Its questions leave the live pool and blueprints using it are rebalanced.`)) : true) &&
                            void act.run(async () => {
                              const r = await api<{ rebalanced: Rebalanced[] }>(`/question-topics/${t.code}`, { method: 'PATCH', body: { active: !t.active } });
                              reload();
                              return r;
                            }, `${t.code} ${t.active ? 'deactivated' : 'activated'}.`).then((r) => r && r.rebalanced.length && void alertDialog(describe(r.rebalanced)))
                          }
                        >
                          {t.active ? 'Deactivate' : 'Activate'}
                        </button>{' '}
                        <button
                          type="button"
                          className="danger"
                          disabled={act.busy || t.questions > 0}
                          title={t.questions > 0 ? 'Has questions: deactivate instead' : undefined}
                          onClick={async () =>
                            (await confirmDialog(`Delete topic ${t.code}?`)) &&
                            void act.run(async () => {
                              const r = await api(`/question-topics/${t.code}`, { method: 'DELETE' });
                              reload();
                              return r;
                            }, `${t.code} deleted.`)
                          }
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pager}
      </div>
    </>
  );
}

function TopicForm({ onSaved }: { onSaved: () => void }) {
  const save = useAction();
  const [code, setCode] = useState('');
  const [prefix, setPrefix] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [desc, setDesc] = useState('');
  const [color, setColor] = useState('sky');
  const [order, setOrder] = useState('10');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save.run(async () => {
          const r = await api('/question-topics', { body: { code, codePrefix: prefix || undefined, name: names, description: desc.trim() ? { en: desc.trim() } : undefined, color, order: Number(order) } });
          onSaved();
          return r;
        }, 'Topic created');
      }}
    >
      <ErrorBox error={save.error} />
      <div className="row">
        <Field label="Code">
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} placeholder="e.g. FIRST_AID" required pattern="[A-Z][A-Z0-9_]{1,39}" className="mono" />
        </Field>
        <Field label="Question-code prefix (optional)">
          <input value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder={code.replace(/_/g, '').slice(0, 12) || 'AID'} className="mono" />
        </Field>
        <Field label="Colour">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {Object.entries(TOPIC_COLORS).map(([k, v]) => (
              <button key={k} type="button" title={k} onClick={() => setColor(k)} style={{ width: 24, height: 24, padding: 0, borderRadius: 6, background: v, border: color === k ? '3px solid var(--ink, #111)' : '1px solid var(--line)' }} />
            ))}
          </div>
        </Field>
        <Field label="Order">
          <input type="number" min={0} max={999} value={order} onChange={(e) => setOrder(e.target.value)} />
        </Field>
      </div>
      <div className="grid cols-2" style={{ gap: 8 }}>
        {LANGUAGES.map((l) => (
          <Field key={l.code} label={`Name — ${l.name}${l.code === 'en' ? ' (required)' : ''}`}>
            <input value={names[l.code] ?? ''} onChange={(e) => setNames({ ...names, [l.code]: e.target.value })} required={l.code === 'en'} />
          </Field>
        ))}
      </div>
      <Field label="Description (English)">
        <input value={desc} onChange={(e) => setDesc(e.target.value)} />
      </Field>
      <button disabled={save.busy}>{save.busy ? 'Saving…' : 'Create topic'}</button>
    </form>
  );
}
