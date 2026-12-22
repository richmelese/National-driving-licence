'use client';

import { LICENCE_CATEGORIES } from '@dms/shared';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { usePagination, useServerPagination } from '@/components/Pagination';
import { ErrorBox, Feedback, Field, useAction, useApi } from '@/components/ui';
import { api, asPage, fmtDate, Paged } from '@/lib/api';
import { hasRole, SessionUser, useAuth } from '@/lib/auth';
import { LANGUAGE_NAME, pct, Stat, StatusBadge, Tabs } from '../test-centre/parts';
import { QuestionForm, TranslationEditor } from './editor';
import { PreviewModal, QuestionView } from './preview';
import { BlueprintsTab } from './quota';
import { OTHER_LANGUAGES, Question, Topic, TOPIC_COLORS, topicName } from './shared';
import { TopicsTab } from './topics';
import { confirmDialog } from '@/components/ConfirmDialog';

type TabKey = 'questions' | 'review' | 'topics' | 'blueprints' | 'stats';

export default function QuestionBankPage() {
  const { user } = useAuth();
  const isAuthor = hasRole(user, 'QUESTION_AUTHOR');
  const isReviewer = hasRole(user, 'QUESTION_REVIEWER');
  const canEditTopics = hasRole(user, 'QUESTION_REVIEWER', 'MASTER_DATA_MANAGER');
  const [tab, setTab] = useState<TabKey>(() => {
    const t = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
    if (t && ['questions', 'review', 'topics', 'blueprints', 'stats'].includes(t)) return t as TabKey;
    return isReviewer && !isAuthor ? 'review' : 'questions';
  });
  const { data: topics, reload: reloadTopics } = useApi<Topic[]>('/question-topics');
  const tabs: { key: TabKey; label: string }[] = [{ key: 'questions', label: 'Questions' }];
  if (isReviewer) tabs.push({ key: 'review', label: 'Review queue' });
  tabs.push({ key: 'topics', label: 'Topics' }, { key: 'blueprints', label: 'Blueprints & quotas' }, { key: 'stats', label: 'Item statistics' });

  if (!hasRole(user, 'QUESTION_AUTHOR', 'QUESTION_REVIEWER', 'MASTER_DATA_MANAGER', 'MOL_REVIEWER')) {
    return <div className="card empty">Your role has no access to the question bank.</div>;
  }

  return (
    <>
      <h1>National question bank</h1>
      <p className="sub">
        Authors write questions in English — text or image choices, with an explanation for the scorecard — and translate them into Amharic, Afaan Oromoo, Afaraf, Af Soomaali and
        Tigrinya; a different reviewer approves them. Only approved questions in all six languages enter the live pool. Each category&apos;s test is drawn by its blueprint (topic
        quotas).
      </p>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'questions' && <QuestionsTab user={user} topics={topics} />}
      {tab === 'review' && <QuestionsTab user={user} topics={topics} reviewQueue />}
      {tab === 'topics' && <TopicsTab topics={topics} canEdit={canEditTopics} reload={reloadTopics} />}
      {tab === 'blueprints' && <BlueprintsTab canEdit={canEditTopics} topics={topics} />}
      {tab === 'stats' && <StatsTab topics={topics} />}
    </>
  );
}

// ───────────────────────── Questions ─────────────────────────

function TopicChip({ topics, code }: { topics: Topic[] | null; code: string }) {
  const color = TOPIC_COLORS[topics?.find((t) => t.code === code)?.color ?? ''] ?? 'var(--line)';
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
      <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />
      {topicName(topics, code)}
    </span>
  );
}

function QuestionsTab({ user, topics, reviewQueue }: { user: SessionUser | null; topics: Topic[] | null; reviewQueue?: boolean }) {
  const isAuthor = hasRole(user, 'QUESTION_AUTHOR');
  const [status, setStatus] = useState(reviewQueue ? 'IN_REVIEW' : '');
  const [category, setCategory] = useState('');
  const [topic, setTopic] = useState('');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [selected, setSelected] = useState<string | null>(() => (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('open') : null));
  const [creating, setCreating] = useState(false);
  const [term, setTerm] = useState('');
  const pg = useServerPagination(25);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim().length > 2 ? q.trim() : ''), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => pg.reset(), [status, category, topic, term, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const params = new URLSearchParams({ paged: '1', page: String(pg.page + 1), limit: String(pg.take) });
  if (status) params.set('status', status);
  if (category) params.set('category', category);
  if (topic) params.set('topic', topic);
  if (term) params.set('q', term);
  if (mine) params.set('mine', '1');
  const { data: raw, error, loading, reload } = useApi<Paged<Question> | Question[]>(`/question-bank?${params.toString()}`);
  // Older servers ignore paged=1 and return the whole (filtered) list: slice it here.
  const data = asPage(raw, pg.skip, pg.take);
  const rows = data?.items ?? [];
  const pager = data ? pg.pager(data.total, 'questions') : null;

  return (
    <>
      {isAuthor && !reviewQueue && (
        <div className="card">
          <div className="card-head">
            <h2>Write a question</h2>
            <button type="button" className="secondary" onClick={() => setCreating((c) => !c)}>
              {creating ? 'Hide' : 'New question'}
            </button>
          </div>
          {creating && topics && (
            <QuestionForm
              topics={topics}
              onSaved={(created) => {
                setCreating(false);
                reload();
                setSelected(created.id);
              }}
            />
          )}
        </div>
      )}

      {selected && <QuestionPanel key={selected} id={selected} user={user} topics={topics} onChanged={reload} onClose={() => setSelected(null)} />}

      <div className="card">
        <div className="card-head">
          <h2>{reviewQueue ? 'Questions waiting for review' : 'Questions'}</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {!reviewQueue && (
              <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
                <option value="">Any status</option>
                {['DRAFT', 'IN_REVIEW', 'APPROVED', 'RETIRED'].map((s) => (
                  <option key={s} value={s}>
                    {s.replace('_', ' ')}
                  </option>
                ))}
              </select>
            )}
            <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ width: 'auto' }}>
              <option value="">All categories</option>
              {LICENCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c} (+ general)
                </option>
              ))}
            </select>
            <select value={topic} onChange={(e) => setTopic(e.target.value)} style={{ width: 'auto' }}>
              <option value="">All topics</option>
              {topics?.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name.en ?? t.code} ({t.byStatus.APPROVED ?? 0} approved){t.active ? '' : ' — inactive'}
                </option>
              ))}
            </select>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search text or code" style={{ width: 180 }} />
            {isAuthor && (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={mine} onChange={(e) => setMine(e.target.checked)} /> mine
              </label>
            )}
            {data && <span className="total">{data.total}</span>}
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !data && <div className="empty">Loading…</div>}
        {data && data.total === 0 && <div className="empty">{reviewQueue ? 'Nothing waiting for review.' : 'No questions match.'}</div>}
        {data && rows.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Status</th>
                  <th>Topic / category</th>
                  <th>Question</th>
                  <th>Languages</th>
                  <th>Shown</th>
                  <th>Correct</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} style={{ opacity: x.status === 'RETIRED' || x.active === false ? 0.55 : 1, background: selected === x.id ? 'var(--brand-50)' : undefined }}>
                    <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                      {x.code ?? '—'}
                    </td>
                    <td>
                      <StatusBadge value={x.status} />
                      {x.status === 'APPROVED' && x.active === false && <div style={{ marginTop: 4 }}><span className="badge warn">INACTIVE</span></div>}
                    </td>
                    <td>
                      <TopicChip topics={topics} code={x.topic} />
                      <div className="mono muted" style={{ fontSize: 12 }}>{x.category ?? 'ALL'}</div>
                    </td>
                    <td style={{ maxWidth: 440 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {(x.imageUrl || x.optionImages?.some(Boolean)) && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={x.imageUrl || x.optionImages.find(Boolean)} alt="" style={{ width: 32, height: 32, objectFit: 'contain', background: '#fff', borderRadius: 4, flexShrink: 0 }} />
                        )}
                        <span>{x.text}</span>
                      </div>
                      {x.optionLayout === 'GRID' && <span className="badge" style={{ fontSize: 10, marginTop: 4 }}>image choice</span>}
                      {x.reviewNote && x.status === 'DRAFT' && <div className="alert" style={{ margin: '6px 0 0', padding: '4px 8px', fontSize: 12 }}>Returned: {x.reviewNote}</div>}
                    </td>
                    <td>
                      {x.missingLanguages.length === 0 ? (
                        <span className="badge ok">6 / 6</span>
                      ) : (
                        <span className="badge warn" title={`Missing: ${x.missingLanguages.map((l) => LANGUAGE_NAME[l]).join(', ')}`}>
                          {6 - x.missingLanguages.length} / 6
                        </span>
                      )}
                    </td>
                    <td>{x.timesShown}</td>
                    <td>{x.correctRate === null ? '—' : `${x.correctRate}%`}</td>
                    <td>
                      <button type="button" className="secondary" onClick={() => setSelected(x.id)}>
                        Open
                      </button>
                    </td>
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

function QuestionPanel({ id, user, topics, onChanged, onClose }: { id: string; user: SessionUser | null; topics: Topic[] | null; onChanged: () => void; onClose: () => void }) {
  const { data: q, error, reload } = useApi<Question>(`/question-bank/${id}`);
  const isAuthor = hasRole(user, 'QUESTION_AUTHOR');
  const isReviewer = hasRole(user, 'QUESTION_REVIEWER');
  const [editing, setEditing] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('edit') === '1');
  const [preview, setPreview] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === '1');
  const [note, setNote] = useState('');
  const act = useAction();
  const refresh = () => {
    reload();
    onChanged();
  };
  const run = (fn: () => Promise<unknown>, msg: string) =>
    void act.run(async () => {
      const r = await fn();
      refresh();
      return r;
    }, msg);

  if (!q) return <div className="card">{error ? <ErrorBox error={error} /> : <div className="empty">Loading…</div>}</div>;
  const ownQuestion = q.authorId === user?.id;

  return (
    <div className="card" style={{ borderColor: 'var(--brand)', borderWidth: 2 }}>
      {preview && <PreviewModal q={q} topics={topics} onClose={() => setPreview(false)} />}
      <div className="card-head">
        <h2>
          <span className="mono">{q.code ?? '—'}</span> <StatusBadge value={q.status} /> {q.active === false && <span className="badge warn">INACTIVE</span>} {topicName(topics, q.topic)} · {q.category ?? 'All categories'}
        </h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="secondary" onClick={() => setPreview(true)}>
            Preview
          </button>
          {isAuthor && q.status === 'DRAFT' && (
            <button type="button" className="secondary" onClick={() => setEditing((e) => !e)}>
              {editing ? 'Cancel edit' : 'Edit English'}
            </button>
          )}
          <button type="button" className="secondary" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <Feedback error={act.error} message={act.message} />
      {q.reviewNote && <div className="alert">Reviewer note: {q.reviewNote}</div>}
      {q.retiredReason && <div className="alert bad">Retired: {q.retiredReason}</div>}
      {q.status === 'APPROVED' && q.active === false && <div className="alert">Inactive: this approved question is suspended and is not drawn into new tests until a reviewer reinstates it.</div>}

      {editing && topics ? (
        <QuestionForm
          initial={q}
          topics={topics}
          onSaved={() => {
            setEditing(false);
            refresh();
          }}
        />
      ) : (
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
            ENGLISH (master) · {q.points} {q.points === 1 ? 'point' : 'points'} · {q.optionLayout === 'GRID' ? 'grid layout' : 'list layout'}
          </div>
          <QuestionView q={q} lang="en" showAnswer />
          <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            {q.legalSource && <>Source: {q.legalSource} · </>}
            Shown {q.timesShown}× · correct {q.correctRate === null ? '—' : `${q.correctRate}%`} · updated {fmtDate(q.updatedAt)}
            {q.reviewedAt && <> · reviewed {fmtDate(q.reviewedAt)}</>}
            {!q.explanation && <> · no explanation</>}
          </div>
        </div>
      )}

      <div className="grid cols-2" style={{ marginBottom: 12 }}>
        {OTHER_LANGUAGES.map((l) => (
          <TranslationEditor key={`${l.code}-${q.updatedAt}`} q={q} lang={l.code} onSaved={refresh} />
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        {isAuthor && q.status === 'DRAFT' && (
          <>
            <button type="button" disabled={act.busy} onClick={() => run(() => api(`/question-bank/${q.id}/submit`, { body: {} }), 'Submitted for review')}>
              Submit for review
            </button>
            {q.missingLanguages.length > 0 && (
              <span className="muted">Still missing: {q.missingLanguages.map((l) => LANGUAGE_NAME[l]).join(', ')} — the reviewer cannot approve until all six languages are complete.</span>
            )}
            {ownQuestion && q.timesShown === 0 && (
              <button
                type="button"
                className="danger"
                disabled={act.busy}
                onClick={async () =>
                  (await confirmDialog('Delete this draft?')) &&
                  void act.run(async () => {
                    await api(`/question-bank/${q.id}`, { method: 'DELETE' });
                    onChanged();
                    onClose();
                  })
                }
              >
                Delete draft
              </button>
            )}
          </>
        )}
        {isReviewer && q.status === 'IN_REVIEW' && (
          <>
            {ownQuestion ? (
              <div className="alert">You wrote this question; another reviewer must decide.</div>
            ) : (
              <>
                <Field label="Review note">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Required when returning" style={{ minWidth: 320 }} />
                </Field>
                <button
                  type="button"
                  disabled={act.busy || q.missingLanguages.length > 0}
                  title={q.missingLanguages.length ? 'All six languages are required' : undefined}
                  onClick={() => run(() => api(`/question-bank/${q.id}/review`, { body: { decision: 'APPROVE', note: note.trim() || undefined } }), 'Approved — the question is live')}
                >
                  <Icon name="check" size={14} /> Approve
                </button>
                <button type="button" className="secondary" disabled={act.busy || !note.trim()} onClick={() => run(() => api(`/question-bank/${q.id}/review`, { body: { decision: 'RETURN', note: note.trim() } }), 'Returned to the author')}>
                  Return to author
                </button>
                {q.missingLanguages.length > 0 && <span className="muted">Missing: {q.missingLanguages.map((l) => LANGUAGE_NAME[l]).join(', ')}</span>}
              </>
            )}
          </>
        )}
        {isReviewer && q.status === 'APPROVED' && (
          <>
            {q.active === false ? (
              <button type="button" disabled={act.busy} onClick={() => run(() => api(`/question-bank/${q.id}/reinstate`, { body: {} }), 'Reinstated — the question is back in the live pool')}>
                <Icon name="check" size={14} /> Reinstate
              </button>
            ) : (
              <button
                type="button"
                className="secondary"
                disabled={act.busy}
                title="Temporarily take the question out of the live pool (can be reinstated)"
                onClick={async () => (await confirmDialog('Suspend this question? It is not drawn into new tests until it is reinstated.')) && run(() => api(`/question-bank/${q.id}/suspend`, { body: note.trim() ? { reason: note.trim() } : {} }), 'Suspended — the question is inactive')}
              >
                Suspend
              </button>
            )}
            <Field label="Reason for retiring (leaked, faulty, outdated law)">
              <input value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 320 }} />
            </Field>
            <button
              type="button"
              className="danger"
              disabled={act.busy || note.trim().length < 5}
              onClick={async () =>
                (await confirmDialog('Retire this question? It leaves the live pool for good.')) &&
                void act.run(async () => {
                  const r = await api<{ blueprintShortfalls: { category: string; topic: string; approved: number; required: number }[] }>(`/question-bank/${q.id}/retire`, { body: { reason: note.trim() } });
                  refresh();
                  if (r.blueprintShortfalls.length) throw new Error(`Retired. Blueprints now short: ${r.blueprintShortfalls.map((s) => `${s.category} ${s.topic} ${s.approved}/${s.required}`).join('; ')}`);
                  return r;
                }, 'Retired')
              }
            >
              Retire
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── Item statistics ─────────────────────────

interface Stats {
  thresholds: { minShown: number; low: number; high: number };
  totals: Record<string, number>;
  flagged: { id: string; code?: string | null; text: string; category: string | null; topic: string; timesShown: number; timesCorrect: number; correctRate: number; flag: string }[];
  items: { id: string; text: string; category: string | null; topic: string; status: string; timesShown: number; correctRate: number }[];
}

function StatsTab({ topics }: { topics: Topic[] | null }) {
  const [minShown, setMinShown] = useState('20');
  const [low, setLow] = useState('30');
  const [high, setHigh] = useState('98');
  const { data, error } = useApi<Stats>(`/question-bank/stats?minShown=${minShown}&low=${low}&high=${high}`);
  const flagged = usePagination(data?.flagged, { label: 'questions' });
  return (
    <>
      {data && (
        <div className="grid cols-4">
          <Stat label="Approved" value={data.totals.APPROVED ?? 0} />
          <Stat label="In review" value={data.totals.IN_REVIEW ?? 0} tone="gold" sub={`${data.totals.DRAFT ?? 0} drafts`} />
          <Stat label="Retired" value={data.totals.RETIRED ?? 0} tone="red" />
          <Stat label="Flagged" value={data.flagged.length} tone="blue" sub="unusual correct rate" />
        </div>
      )}
      <div className="card">
        <div className="card-head">
          <h2>Questions with unusual results</h2>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Very low correct rates suggest a wrong answer key or unclear wording; very high rates suggest a leaked or trivial question. Review them and retire if necessary.
        </p>
        <div className="row">
          <Field label="Shown at least">
            <input type="number" min={1} value={minShown} onChange={(e) => setMinShown(e.target.value)} />
          </Field>
          <Field label="Correct below (%)">
            <input type="number" min={0} max={100} value={low} onChange={(e) => setLow(e.target.value)} />
          </Field>
          <Field label="Correct above (%)">
            <input type="number" min={0} max={100} value={high} onChange={(e) => setHigh(e.target.value)} />
          </Field>
        </div>
        <ErrorBox error={error} />
        {data && data.flagged.length === 0 && <div className="empty">No question outside the thresholds.</div>}
        {data && data.flagged.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Question</th>
                <th>Category / topic</th>
                <th>Shown</th>
                <th>Correct</th>
                <th>Signal</th>
              </tr>
            </thead>
            <tbody>
              {flagged.rows.map((f) => (
                <tr key={f.id}>
                  <td style={{ maxWidth: 420 }}>
                    <span className="mono muted" style={{ fontSize: 12 }}>{f.code}</span> {f.text}
                  </td>
                  <td>
                    <span className="mono">{f.category ?? 'ALL'}</span> <span className="muted">{topicName(topics, f.topic)}</span>
                  </td>
                  <td>{f.timesShown}</td>
                  <td>{pct(f.correctRate)}</td>
                  <td>
                    <span className={`badge ${f.flag.startsWith('TOO_HARD') ? 'bad' : 'warn'}`}>{f.flag.replaceAll('_', ' ')}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {flagged.pager}
      </div>
    </>
  );
}
