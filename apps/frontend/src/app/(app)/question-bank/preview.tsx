'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icons';
import { LANGUAGE_NAME } from '../test-centre/parts';
import { letter, localized, Question, questionLanguages, Topic, topicName } from './shared';

/** One option as the candidate sees it: letter, optional image, text. */
export function OptionTile({ i, text, image, grid, state }: { i: number; text: string; image?: string | null; grid: boolean; state?: 'correct' | 'selected' | 'wrong' | null }) {
  const border = state === 'correct' ? 'var(--ok)' : state === 'wrong' ? 'var(--bad)' : state === 'selected' ? 'var(--brand)' : 'var(--line)';
  const bg = state === 'correct' ? 'var(--ok-bg)' : state === 'wrong' ? 'var(--bad-bg)' : state === 'selected' ? 'var(--brand-50)' : 'var(--panel)';
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: grid ? 'column' : 'row',
        alignItems: grid ? 'stretch' : 'center',
        gap: grid ? 8 : 12,
        padding: grid ? 10 : '12px 14px',
        borderRadius: 10,
        border: `2px solid ${border}`,
        background: bg,
      }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--line)', fontWeight: 700, fontSize: 13, flexShrink: 0 }}>{letter(i)}</span>
        {grid && text && <span>{text}</span>}
        {state === 'correct' && <Icon name="check" size={14} />}
      </div>
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={`Option ${letter(i)}`} style={{ height: grid ? 120 : 56, width: grid ? '100%' : 56, objectFit: 'contain', background: '#fff', borderRadius: 8 }} />
      )}
      {!grid && <span>{text}</span>}
    </div>
  );
}

export function QuestionView({ q, lang, showAnswer }: { q: Question; lang: string; showAnswer?: boolean }) {
  const t = localized(q, lang);
  const grid = q.optionLayout === 'GRID';
  return (
    <div>
      <div style={{ fontSize: 18, fontWeight: 600 }}>{t.text}</div>
      {q.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={q.imageUrl} alt="" style={{ display: 'block', maxWidth: '100%', maxHeight: 260, margin: '12px 0 0', borderRadius: 8, background: '#fff' }} />
      )}
      <div style={{ display: 'grid', gridTemplateColumns: grid ? 'repeat(2, minmax(0, 1fr))' : '1fr', gap: 10, marginTop: 16 }}>
        {t.options.map((o, i) => (
          <OptionTile key={i} i={i} text={o} image={q.optionImages[i] || null} grid={grid} state={showAnswer && i === q.correctIndex ? 'correct' : null} />
        ))}
      </div>
      {showAnswer && t.explanation && (
        <div className="alert ok" style={{ marginTop: 14 }}>
          <strong>Explanation (scorecard only): </strong>
          {t.explanation}
        </div>
      )}
    </div>
  );
}

/** Candidate view of a question in any language it is complete in; staff may reveal the answer. */
export function PreviewModal({ q, topics, onClose }: { q: Question; topics: Topic[] | null; onClose: () => void }) {
  const langs = questionLanguages(q);
  const [lang, setLang] = useState('en');
  const [showAnswer, setShowAnswer] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Rendered in <body>: the page container is animated (transform), which would trap position: fixed.
  if (!mounted) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(15,23,42,.55)', display: 'grid', placeItems: 'center', padding: 20 }} onClick={onClose}>
      <div className="card" style={{ width: 'min(820px, 100%)', maxHeight: '90vh', overflowY: 'auto', margin: 0 }} onClick={(e) => e.stopPropagation()}>
        <div className="card-head">
          <h2>Preview — as the candidate sees it</h2>
          <button type="button" className="secondary" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          {langs.map((l) => (
            <button key={l} type="button" className={l === lang ? undefined : 'secondary'} onClick={() => setLang(l)} style={{ padding: '4px 10px' }}>
              {LANGUAGE_NAME[l] ?? l}
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={showAnswer} onChange={(e) => setShowAnswer(e.target.checked)} /> show answer + explanation
          </label>
        </div>
        {langs.length < 6 && <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>Not yet available in: {q.missingLanguages.map((l) => LANGUAGE_NAME[l] ?? l).join(', ')}</div>}
        <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 18, background: 'var(--bg)' }}>
          <div className="muted" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
            Question 1 · {topicName(topics, q.topic, lang)} · {q.points} {q.points === 1 ? 'point' : 'points'}
          </div>
          <QuestionView q={q} lang={lang} showAnswer={showAnswer} />
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>In a live test the options are shuffled per candidate; the explanation appears only on the scorecard after submission.</p>
      </div>
    </div>,
    document.body,
  );
}
