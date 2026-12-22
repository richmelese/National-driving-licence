'use client';

import { LICENCE_CATEGORIES } from '@dms/shared';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { apportion, equalShares, Topic, TOPIC_COLORS, topicName } from './shared';
import { confirmDialog } from '@/components/ConfirmDialog';

interface Blueprint {
  category: string;
  topics: { topic: string; count: number; percentage: number }[];
  timeMinutes: number;
  passMark: number;
  totalQuestions?: number;
  exists?: boolean;
  satisfied?: boolean;
  updatedAt?: string;
  coverage: { topic: string; required: number; approved: number; byLanguage: Record<string, number>; satisfied: boolean }[];
}

export function BlueprintsTab({ canEdit, topics }: { canEdit: boolean; topics: Topic[] | null }) {
  const { data, error, reload } = useApi<Blueprint[]>('/test-blueprints');
  const [category, setCategory] = useState<string | null>(null);
  const { rows, pager } = usePagination(data, { label: 'blueprints' });
  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Test blueprints — topic quotas</h2>
          {canEdit && (
            <select value={category ?? ''} onChange={(e) => setCategory(e.target.value || null)} style={{ width: 'auto' }}>
              <option value="">Create / edit for category…</option>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          A blueprint fixes each topic&apos;s share of a category&apos;s test (percentage and number of questions), the time allowed and the pass mark. Without a blueprint, 20 random
          approved questions are drawn (45 minutes, pass mark 80%). A blueprint is only accepted when the approved pool can fill it.
        </p>
        <ErrorBox error={error} />
        {data && data.length === 0 && <div className="empty">No blueprints yet.</div>}
        {data && data.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Topic quotas</th>
                <th>Questions</th>
                <th>Time</th>
                <th>Pass mark</th>
                <th>Pool</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.category}>
                  <td className="mono">{b.category}</td>
                  <td>
                    <QuotaBar topics={b.topics} all={topics} />
                    <div style={{ fontSize: 12, marginTop: 4 }}>{b.topics.map((t) => `${t.topic} ${t.percentage}% × ${t.count}`).join(' · ')}</div>
                  </td>
                  <td>{b.totalQuestions}</td>
                  <td>{b.timeMinutes} min</td>
                  <td>{b.passMark}%</td>
                  <td>{b.satisfied ? <span className="badge ok">sufficient</span> : <span className="badge bad">short</span>}</td>
                  <td>
                    {canEdit && (
                      <button type="button" className="secondary" onClick={() => setCategory(b.category)}>
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pager}
      </div>
      {category && <QuotaEditor key={category} category={category} canEdit={canEdit} topics={topics ?? []} onSaved={reload} onClose={() => setCategory(null)} />}
    </>
  );
}

function QuotaBar({ topics, all }: { topics: { topic: string; percentage: number }[]; all: Topic[] | null }) {
  return (
    <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--line)', minWidth: 160 }}>
      {topics.map((t) => (
        <div key={t.topic} title={`${topicName(all, t.topic)} ${t.percentage}%`} style={{ width: `${t.percentage}%`, background: TOPIC_COLORS[all?.find((x) => x.code === t.topic)?.color ?? ''] ?? 'var(--brand)' }} />
      ))}
    </div>
  );
}

type Row = { topic: string; percentage: string; count: string };

function QuotaEditor({ category, canEdit, topics, onSaved, onClose }: { category: string; canEdit: boolean; topics: Topic[]; onSaved: () => void; onClose: () => void }) {
  const { data, reload } = useApi<Blueprint>(`/test-blueprints/${category}`);
  const active = topics.filter((t) => t.active);
  const [mode, setMode] = useState<'percent' | 'count'>('percent');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState('20');
  const [timeMinutes, setTime] = useState('45');
  const [passMark, setPass] = useState('80');
  const save = useAction();

  useEffect(() => {
    if (!data) return;
    if (data.topics.length) {
      setRows(data.topics.map((t) => ({ topic: t.topic, percentage: String(t.percentage), count: String(t.count) })));
      setTotal(String(data.topics.reduce((a, t) => a + t.count, 0)));
    } else {
      const codes = active.slice(0, 4).map((t) => t.code);
      const p = equalShares(codes.length);
      const c = apportion(p, 20);
      setRows(codes.map((topic, i) => ({ topic, percentage: String(p[i]), count: String(c[i]) })));
    }
    setTime(String(data.timeMinutes));
    setPass(String(data.passMark));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const pctSum = rows.reduce((a, r) => a + (Number(r.percentage) || 0), 0);
  const derived = useMemo(() => (mode === 'percent' ? apportion(rows.map((r) => Number(r.percentage) || 0), Number(total) || 0) : rows.map((r) => Number(r.count) || 0)), [mode, rows, total]);
  const countSum = derived.reduce((a, b) => a + b, 0);
  const sharesFromCounts = useMemo(() => (mode === 'count' ? apportion(derived, 100) : rows.map((r) => Number(r.percentage) || 0)), [mode, derived, rows]);
  const coverage = (topic: string) => data?.coverage.find((c) => c.topic === topic);
  const set = (i: number, k: keyof Row, v: string) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const distribute = () => {
    const p = equalShares(rows.length);
    const c = apportion(p, Number(total) || 0);
    setRows(rows.map((r, i) => ({ ...r, percentage: String(p[i]), count: String(c[i]) })));
  };

  const switchMode = (m: 'percent' | 'count') => {
    // Carry the current figures over so nothing jumps when switching.
    setRows(rows.map((r, i) => ({ ...r, count: String(derived[i]), percentage: String(sharesFromCounts[i]) })));
    if (m === 'percent') setTotal(String(countSum || Number(total)));
    setMode(m);
  };

  const ok = mode === 'percent' ? pctSum === 100 && derived.every((c) => c >= 1) : derived.every((c) => c >= 1);

  return (
    <div className="card" style={{ borderColor: 'var(--brand)', borderWidth: 2 }}>
      <div className="card-head">
        <h2>Topic quotas — {category}</h2>
        <button type="button" className="secondary" onClick={onClose} aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </div>
      <Feedback error={save.error} message={save.message} />
      {canEdit && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
          <div className="field" style={{ margin: 0 }}>
            <label>Set quotas</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className={mode === 'percent' ? undefined : 'secondary'} onClick={() => switchMode('percent')}>
                by percentage
              </button>
              <button type="button" className={mode === 'count' ? undefined : 'secondary'} onClick={() => switchMode('count')}>
                by count
              </button>
            </div>
          </div>
          {mode === 'percent' && (
            <div className="field" style={{ margin: 0, width: 160 }}>
              <label>Total questions</label>
              <input type="number" min={10} max={100} value={total} onChange={(e) => setTotal(e.target.value)} />
            </div>
          )}
          <button type="button" className="secondary" onClick={distribute}>
            Distribute equally
          </button>
        </div>
      )}
      <QuotaBar topics={rows.map((r, i) => ({ topic: r.topic, percentage: sharesFromCounts[i] }))} all={topics} />
      <table style={{ marginTop: 10 }}>
        <thead>
          <tr>
            <th>Topic</th>
            <th>Share (%)</th>
            <th>Questions</th>
            <th>Approved in pool</th>
            <th>By language</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const c = coverage(r.topic);
            const short = c ? c.approved < derived[i] : false;
            return (
              <tr key={i}>
                <td>
                  <select value={r.topic} onChange={(e) => set(i, 'topic', e.target.value)} disabled={!canEdit}>
                    {[...new Set([r.topic, ...active.map((t) => t.code)])].map((t) => (
                      <option key={t} value={t}>
                        {topicName(topics, t)} ({t})
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {mode === 'percent' ? (
                    <input type="number" min={0} max={100} value={r.percentage} onChange={(e) => set(i, 'percentage', e.target.value)} style={{ width: 90 }} disabled={!canEdit} />
                  ) : (
                    <span>{sharesFromCounts[i]}%</span>
                  )}
                </td>
                <td>
                  {mode === 'count' ? (
                    <input type="number" min={1} max={100} value={r.count} onChange={(e) => set(i, 'count', e.target.value)} style={{ width: 90 }} disabled={!canEdit} />
                  ) : (
                    <strong style={{ color: derived[i] < 1 ? 'var(--bad)' : undefined }}>{derived[i]}</strong>
                  )}
                </td>
                <td>{c ? <span style={{ color: short ? 'var(--bad)' : 'var(--ok)' }}>{c.approved}</span> : <span className="muted">save to check</span>}</td>
                <td className="muted" style={{ fontSize: 12 }}>
                  {c ? Object.entries(c.byLanguage).map(([l, n]) => `${l} ${n}`).join(' · ') : ''}
                </td>
                <td>
                  {canEdit && (
                    <button type="button" className="secondary" disabled={rows.length <= 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove topic">
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          <tr>
            <td>
              <strong>Total</strong>
            </td>
            <td>
              <strong style={{ color: mode === 'percent' && pctSum !== 100 ? 'var(--bad)' : 'var(--ok)' }}>{mode === 'percent' ? pctSum : 100}%</strong>
              {mode === 'percent' && pctSum !== 100 && <div style={{ color: 'var(--bad)', fontSize: 12 }}>must be 100%</div>}
            </td>
            <td>
              <strong>{countSum}</strong>
            </td>
            <td colSpan={3} />
          </tr>
        </tbody>
      </table>
      {canEdit && (
        <>
          <button
            type="button"
            className="secondary"
            style={{ marginTop: 8 }}
            disabled={rows.length >= active.length}
            onClick={() => {
              const free = active.find((t) => !rows.some((r) => r.topic === t.code));
              if (free) setRows([...rows, { topic: free.code, percentage: '0', count: '1' }]);
            }}
          >
            + Add topic
          </button>
          <div className="row" style={{ marginTop: 12 }}>
            <Field label="Time allowed (minutes)">
              <input type="number" min={10} max={180} value={timeMinutes} onChange={(e) => setTime(e.target.value)} />
            </Field>
            <Field label="Pass mark (%)">
              <input type="number" min={50} max={100} value={passMark} onChange={(e) => setPass(e.target.value)} />
            </Field>
            <div className="field">
              <label>Test</label>
              <strong>{countSum} questions</strong>
            </div>
            <button
              type="button"
              disabled={save.busy || !ok}
              onClick={() =>
                void save.run(async () => {
                  const body =
                    mode === 'percent'
                      ? { topics: rows.map((x) => ({ topic: x.topic, percentage: Number(x.percentage) })), totalQuestions: Number(total), timeMinutes: Number(timeMinutes), passMark: Number(passMark) }
                      : { topics: rows.map((x) => ({ topic: x.topic, count: Number(x.count) })), timeMinutes: Number(timeMinutes), passMark: Number(passMark) };
                  const r = await api(`/test-blueprints/${category}`, { method: 'PUT', body });
                  reload();
                  onSaved();
                  return r;
                }, 'Blueprint saved')
              }
            >
              Save blueprint
            </button>
            {data?.exists && (
              <button
                type="button"
                className="danger"
                disabled={save.busy}
                onClick={async () =>
                  (await confirmDialog(`Delete the ${category} blueprint? Tests fall back to random drawing.`)) &&
                  void save.run(async () => {
                    await api(`/test-blueprints/${category}`, { method: 'DELETE' });
                    onSaved();
                    onClose();
                  })
                }
              >
                Delete
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
