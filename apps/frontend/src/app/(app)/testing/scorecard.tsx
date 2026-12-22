'use client';

/**
 * Written-test scorecard (ported from the sister project's exam-scorecard): score ring, pass/fail,
 * per-topic breakdown, every question with the candidate's choice and the correct option, and the
 * explanation for wrong answers. Printable. Also the candidate's attempt history.
 */

import { useState } from 'react';
import { ErrorBox, useApi } from '@/components/ui';
import { fmtDate } from '@/lib/api';

const LETTERS = 'ABCDEF';
const END_REASON: Record<string, string> = {
  SUBMITTED: 'Submitted by the candidate',
  TIME_UP: 'Time ran out — submitted automatically',
  TIMED_OUT: 'Time ran out — submitted automatically',
  VIOLATION_LIMIT: 'Ended automatically at the violation limit',
  EXPIRED: 'Closed by the expiry sweep',
};

export function Scorecard({ id, onClose }: { id: string; onClose: () => void }) {
  const [lang, setLang] = useState('');
  const [onlyWrong, setOnlyWrong] = useState(false);
  const { data: s, error } = useApi<any>(`/written-tests/${id}/scorecard${lang ? `?lang=${lang}` : ''}`);
  const items: any[] = (s?.items ?? []).filter((i: any) => !onlyWrong || !i.isCorrect);

  return (
    <div className="scorecard-overlay" role="dialog" aria-modal="true" aria-label="Scorecard">
      <div className="scorecard">
        <ErrorBox error={error} />
        {!s && !error && <div className="empty">Loading scorecard…</div>}
        {s && (
          <>
            <header className={`sc-head ${s.passed ? 'pass' : 'fail'}`}>
              <div className="ring" style={{ ['--p' as string]: `${s.score ?? 0}` }}>
                <span>{s.score ?? 0}%</span>
              </div>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div className="eyebrow">Written test scorecard · Category {s.category}</div>
                <h2>{s.passed ? 'PASSED' : 'NOT PASSED'}</h2>
                <div>
                  <b>{s.driver?.fullName}</b> {s.driver?.fullNameAm && <span className="muted">· {s.driver.fullNameAm}</span>} · <span className="mono">{s.driver?.ndin}</span>
                </div>
                <div className="muted">
                  {s.correct} of {s.total} correct · pass mark {s.passMark}% · {s.testCentre ?? 'test centre'} · {fmtDate(s.submittedAt ?? s.startedAt)}
                </div>
                <div className="muted">{END_REASON[s.endReason] ?? END_REASON[s.status] ?? s.status}{s.violationCount ? ` · ${s.violationCount} proctoring violation(s)` : ''}</div>
              </div>
              <div className="sc-actions no-print">
                {s.languages?.length > 1 && (
                  <select value={lang || s.language} onChange={(e) => setLang(e.target.value)} aria-label="Language">
                    {s.languages.map((l: any) => <option key={l.code} value={l.code}>{l.name}</option>)}
                  </select>
                )}
                <button type="button" className="secondary" onClick={() => window.print()}>Print</button>
                <button type="button" onClick={onClose}>Close</button>
              </div>
            </header>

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
                <h3 style={{ marginTop: 0 }}>Proctoring log</h3>
                <ul className="sc-violations">
                  {s.violations.map((v: any, i: number) => (
                    <li key={i}><span className="mono">{new Date(v.occurredAt).toLocaleTimeString()}</span> {v.type.replaceAll('_', ' ').toLowerCase()}{v.detail ? ` — ${v.detail}` : ''}</li>
                  ))}
                </ul>
              </section>
            )}

            <div className="row-between no-print" style={{ margin: '6px 0 10px' }}>
              <h3 style={{ margin: 0 }}>Questions</h3>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 500 }}>
                <input type="checkbox" checked={onlyWrong} onChange={(e) => setOnlyWrong(e.target.checked)} style={{ width: 'auto' }} /> Only wrong answers
              </label>
            </div>
            <div className="sc-items">
              {items.map((q) => (
                <article key={q.questionId} className={`sc-item ${q.isCorrect ? 'ok' : 'bad'}`}>
                  <div className="row-between">
                    <span className="muted">Q{q.number} · {q.code ?? ''} · {q.topic}</span>
                    <span className={`badge ${q.isCorrect ? 'ok' : 'bad'}`}>{q.isCorrect ? 'Correct' : q.chosen < 0 ? 'Not answered' : 'Wrong'}</span>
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
                        {i === q.correct && <em>correct</em>}
                        {i === q.chosen && i !== q.correct && <em>chosen</em>}
                      </li>
                    ))}
                  </ol>
                  {q.explanation && <div className="sc-expl"><b>Why:</b> {q.explanation}</div>}
                </article>
              ))}
              {items.length === 0 && <div className="empty">No wrong answers.</div>}
            </div>
            <p className="muted" style={{ marginTop: 14 }}>The result is recorded in the national database and cannot be changed. Record {s.testResultId ?? s.id}.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** A candidate's written-test attempts (any supervisor). */
export function AttemptHistory({ driverId, onOpen }: { driverId: string; onOpen: (id: string) => void }) {
  const { data, error } = useApi<any[]>(`/written-tests?driverId=${driverId}`);
  return (
    <div>
      <ErrorBox error={error} />
      {data?.length === 0 && <div className="empty">No previous attempts.</div>}
      {!!data?.length && (
        <table>
          <thead><tr><th>Date</th><th>Category</th><th>Result</th><th /></tr></thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.id}>
                <td>{fmtDate(s.startedAt)}</td>
                <td className="mono">{s.category}</td>
                <td>{s.status === 'IN_PROGRESS' ? <span className="badge warn">IN PROGRESS</span> : s.score != null ? <><span className={`badge ${s.passed ? 'ok' : 'bad'}`}>{s.passed ? 'PASSED' : 'FAILED'}</span> <b>{s.score}%</b></> : <span className="badge">{s.status}</span>}</td>
                <td>{s.status !== 'IN_PROGRESS' && s.status !== 'VOID' && <button className="secondary" onClick={() => onOpen(s.id)}>Scorecard</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
