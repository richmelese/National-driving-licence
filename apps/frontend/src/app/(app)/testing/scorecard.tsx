'use client';

/**
 * Written-test scorecard (ported from the sister project's exam-scorecard): score ring, pass/fail,
 * per-topic breakdown, every question with the candidate's choice and the correct option, and the
 * explanation for wrong answers. Printable. Also the candidate's attempt history.
 */

import { useState } from 'react';
import { usePagination } from '@/components/Pagination';
import { ErrorBox, useApi } from '@/components/ui';
import { fmtDate } from '@/lib/api';
import { examT, ExamKey } from '@/lib/exam-i18n';

const LETTERS = 'ABCDEF';
type EndCode = 'SUBMITTED' | 'TIMED_OUT' | 'TERMINATED' | 'VOID';
const END_KEY: Record<EndCode, ExamKey> = { SUBMITTED: 'endSUBMITTED', TIMED_OUT: 'endTIMED_OUT', TERMINATED: 'endTERMINATED', VOID: 'endVOID' };

/** The end state: the server's endCode, or (older servers) the session status. */
function endCodeOf(s: { endCode?: string | null; status?: string | null }): EndCode | null {
  const c = (s.endCode ?? s.status ?? '') as EndCode;
  return c in END_KEY ? c : null;
}

export function Scorecard({ id, onClose }: { id: string; onClose: () => void }) {
  const [lang, setLang] = useState('');
  const [onlyWrong, setOnlyWrong] = useState(false);
  const { data: s, error } = useApi<any>(`/written-tests/${id}/scorecard${lang ? `?lang=${lang}` : ''}`);
  const items: any[] = (s?.items ?? []).filter((i: any) => !onlyWrong || !i.isCorrect);
  const tr = examT(lang || s?.language);
  const end = s ? endCodeOf(s) : null;

  return (
    <div className="scorecard-overlay" role="dialog" aria-modal="true" aria-label={tr('scorecardTitle')}>
      <div className="scorecard" lang={lang || s?.language}>
        <ErrorBox error={error} />
        {!s && !error && <div className="empty">{tr('loadingScorecard')}</div>}
        {s && (
          <>
            <header className={`sc-head ${s.passed ? 'pass' : 'fail'}`}>
              <div className="ring" style={{ ['--p' as string]: `${s.score ?? 0}` }} title={tr('finalScore')}>
                <span>{s.score ?? 0}%</span>
              </div>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div className="eyebrow">
                  {tr('writtenScorecard')} · {tr('categoryLabel', { category: s.category })}
                  {s.attemptNumber ? <> · <span className="attempt-badge">{tr('attempt', { number: s.attemptNumber })}</span></> : null}
                </div>
                <h2>{s.passed ? tr('passOutcome') : tr('failOutcome')}</h2>
                <div>
                  <b>{s.driver?.fullName}</b> {s.driver?.fullNameAm && <span className="muted">· {s.driver.fullNameAm}</span>} · <span className="mono">{s.driver?.ndin}</span>
                </div>
                <div className="muted">
                  {tr('correctOf', { correct: s.correct, total: s.total })} · {tr('passMarkLabel', { mark: s.passMark })} · {s.testCentre ?? 'test centre'} · {fmtDate(s.submittedAt ?? s.startedAt)}
                </div>
                <div style={{ marginTop: 4 }}>
                  <span className={`badge ${end === 'SUBMITTED' ? 'ok' : end === 'TIMED_OUT' ? 'warn' : end ? 'bad' : ''}`}>{end ? tr(END_KEY[end]) : String(s.status ?? '').replaceAll('_', ' ')}</span>
                  {s.endReason && <span className="muted"> · {String(s.endReason).replaceAll('_', ' ').toLowerCase()}</span>}
                  {s.violationCount ? <span className="muted"> · {tr('violationsLogged')}: {s.violationCount}</span> : null}
                </div>
              </div>
              <div className="sc-actions no-print">
                {s.languages?.length > 1 && (
                  <select value={lang || s.language} onChange={(e) => setLang(e.target.value)} aria-label="Language">
                    {s.languages.map((l: any) => <option key={l.code} value={l.code}>{l.name}</option>)}
                  </select>
                )}
                <button type="button" className="secondary" onClick={() => window.print()}>{tr('print')}</button>
                <button type="button" onClick={onClose}>{tr('close')}</button>
              </div>
            </header>

            <h3 style={{ margin: '0 0 10px' }}>{tr('topicBreakdown')}</h3>
            <section className="sc-topics">
              {s.topics.map((t: any) => (
                <div key={t.topic} className="sc-topic">
                  <div className="row-between"><b>{t.name}</b><span className="mono">{t.correct}/{t.total}</span></div>
                  <div className="bar-track"><div className={`bar-fill ${t.percent >= s.passMark ? '' : 'red'}`} style={{ width: `${t.percent}%`, minWidth: t.percent ? 6 : 0 }} /></div>
                  <div className="muted" style={{ fontSize: 12 }}>{t.percent}%</div>
                </div>
              ))}
            </section>

            {s.violations?.length > 0 && (
              <section className="card" style={{ margin: '0 0 16px' }}>
                <h3 style={{ marginTop: 0 }}>{tr('violationsLogged')}</h3>
                <ul className="sc-violations">
                  {s.violations.map((v: any, i: number) => (
                    <li key={i}><span className="mono">{new Date(v.occurredAt).toLocaleTimeString()}</span> {v.type.replaceAll('_', ' ').toLowerCase()}{v.detail ? ` — ${v.detail}` : ''}</li>
                  ))}
                </ul>
              </section>
            )}

            <div className="row-between no-print" style={{ margin: '6px 0 10px' }}>
              <h3 style={{ margin: 0 }}>{tr('questions')}</h3>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 500 }}>
                <input type="checkbox" checked={onlyWrong} onChange={(e) => setOnlyWrong(e.target.checked)} style={{ width: 'auto' }} /> {tr('onlyWrong')}
              </label>
            </div>
            <div className="sc-items">
              {items.map((q) => (
                <article key={q.questionId} className={`sc-item ${q.isCorrect ? 'ok' : 'bad'}`}>
                  <div className="row-between">
                    <span className="muted">Q{q.number} · {q.code ?? ''} · {q.topic}</span>
                    <span className={`badge ${q.isCorrect ? 'ok' : 'bad'}`}>{q.isCorrect ? tr('correct') : q.chosen < 0 ? tr('notAnswered') : tr('wrong')}</span>
                  </div>
                  <p className="sc-q">{q.text}</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {q.imageUrl && <img src={q.imageUrl} alt="" className="sc-img" />}
                  <ol className={`sc-opts ${q.optionLayout === 'GRID' ? 'grid' : ''}`}>
                    {q.options.map((o: string, i: number) => (
                      <li key={i} className={i === q.correct ? 'correct' : i === q.chosen ? 'chosen' : ''}>
                        <b>{LETTERS[i]}.</b>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {q.optionImages?.[i] && <img src={q.optionImages[i]} alt="" />}
                        <span>{o}</span>
                        {i === q.correct && <em>{tr('correctTag')}</em>}
                        {i === q.chosen && i !== q.correct && <em>{tr('chosenTag')}</em>}
                      </li>
                    ))}
                  </ol>
                  {q.explanation && <div className="sc-expl"><b>{tr('why')}</b> {q.explanation}</div>}
                </article>
              ))}
              {items.length === 0 && <div className="empty">{tr('noWrong')}</div>}
            </div>
            <p className="muted" style={{ marginTop: 14 }}>{tr('recordNote', { id: s.testResultId ?? s.id })}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** A candidate's written-test attempts (any supervisor). */
export function AttemptHistory({ driverId, onOpen }: { driverId: string; onOpen: (id: string) => void }) {
  const { data, error } = useApi<any[]>(`/written-tests?driverId=${driverId}`);
  const { rows, pager } = usePagination(data, { label: 'attempts' });
  return (
    <div>
      <ErrorBox error={error} />
      {data?.length === 0 && <div className="empty">No previous attempts.</div>}
      {!!data?.length && (
        <table>
          <thead><tr><th>Date</th><th>Category</th><th>Attempt</th><th>Result</th><th /></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{fmtDate(s.startedAt)}</td>
                <td className="mono">{s.category}</td>
                <td>{s.attemptNumber ? <span className="attempt-badge">Attempt {s.attemptNumber}</span> : '—'}</td>
                <td>{s.status === 'IN_PROGRESS' ? <span className="badge warn">IN PROGRESS</span> : s.score != null ? <><span className={`badge ${s.passed ? 'ok' : 'bad'}`}>{s.passed ? 'PASSED' : 'FAILED'}</span> <b>{s.score}%</b></> : <span className="badge">{s.status}</span>}</td>
                <td>{s.status !== 'IN_PROGRESS' && s.status !== 'VOID' && <button className="secondary" onClick={() => onOpen(s.id)}>Scorecard</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pager}
    </div>
  );
}
