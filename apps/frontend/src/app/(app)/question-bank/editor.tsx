'use client';

import { LICENCE_CATEGORIES } from '@dms/shared';
import { useState } from 'react';
import { Icon } from '@/components/Icons';
import { Feedback, Field, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { LANGUAGE_NAME } from '../test-centre/parts';
import { letter, Question, SIGN_FILES, Topic, topicName } from './shared';

const thumb = (src: string, size = 40) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" style={{ width: size, height: size, objectFit: 'contain', background: '#fff', border: '1px solid var(--line)', borderRadius: 6, flexShrink: 0 }} />
);

/** Picks an image: one of the national sign files or any https URL. */
function ImagePicker({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative', display: 'flex', gap: 6, alignItems: 'center' }}>
      {value ? thumb(value) : <span style={{ width: 40, height: 40, border: '1px dashed var(--line)', borderRadius: 6, flexShrink: 0 }} />}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} style={{ minWidth: 0 }} aria-label={label} />
      <button type="button" className="secondary" onClick={() => setOpen((o) => !o)} title="Sign library">
        Signs
      </button>
      {value && (
        <button type="button" className="secondary" onClick={() => onChange('')} title="Remove image" style={{ fontSize: 12 }}>
          Clear
        </button>
      )}
      {open && (
        <div style={{ position: 'absolute', zIndex: 20, top: 46, right: 0, width: 360, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, padding: 8, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}>
          {SIGN_FILES.map((f) => (
            <button
              key={f}
              type="button"
              className="secondary"
              title={f.split('/').pop()}
              onClick={() => {
                onChange(f);
                setOpen(false);
              }}
              style={{ padding: 4, outline: value === f ? '2px solid var(--brand)' : undefined }}
            >
              {thumb(f, 52)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Standard closing choices (text from the sister project's question form). */
const QUICK_FILL: Record<'none' | 'all', Record<string, string>> = {
  none: { en: 'None of the above', am: 'ከላይ ከተጠቀሱት አንዱም አይደለም', om: 'Kan armaan olii tokkollee miti', ti: 'ካብዞም ዝተጠቕሱ ሓደኳ ኣይኮነን' },
  all: { en: 'All of the above', am: 'ከላይ የተጠቀሱት በሙሉ', om: 'Kan armaan olii hunda', ti: 'ኩሎም ዝተጠቕሱ' },
};
const quickKind = (text: string | undefined) => (Object.keys(QUICK_FILL) as ('none' | 'all')[]).find((k) => QUICK_FILL[k].en.toLowerCase() === (text ?? '').trim().toLowerCase());

export function OptionsEditor({
  options,
  setOptions,
  correct,
  setCorrect,
  fixedCount,
  images,
  setImages,
  lang = 'en',
  master,
}: {
  options: string[];
  setOptions: (o: string[]) => void;
  correct?: number;
  setCorrect?: (i: number) => void;
  fixedCount?: boolean;
  images?: string[];
  setImages?: (o: string[]) => void;
  /** Language being edited (translation editors) — quick-fill uses its standard wording. */
  lang?: string;
  /** English options (translation editors): standard choices there can be filled in one click. */
  master?: string[];
}) {
  /** Master editor: put the phrase in the first empty text option, or add an option. */
  const quickFill = (kind: 'none' | 'all') => {
    const phrase = QUICK_FILL[kind].en;
    if (options.some((o) => o.trim().toLowerCase() === phrase.toLowerCase())) return;
    const i = options.findIndex((o, j) => !o.trim() && !images?.[j]);
    if (i >= 0) setOptions(options.map((v, j) => (j === i ? phrase : v)));
    else if (options.length < 6) {
      setOptions([...options, phrase]);
      if (setImages && images) setImages([...images, '']);
    }
  };
  const standard = master?.map((m, i) => ({ i, kind: quickKind(m) })).filter((x) => x.kind && QUICK_FILL[x.kind][lang] && !options[x.i]?.trim()) ?? [];
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {options.map((o, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {setCorrect ? (
            <input type="radio" style={{ width: 'auto' }} checked={correct === i} onChange={() => setCorrect(i)} title="Correct answer" />
          ) : (
            correct === i && <Icon name="check" size={13} />
          )}
          <strong style={{ width: 18 }}>{letter(i)}</strong>
          {!setImages && images?.[i] && thumb(images[i])}
          <input
            value={o}
            onChange={(e) => setOptions(options.map((v, j) => (j === i ? e.target.value : v)))}
            placeholder={images?.[i] ? 'text (optional: image option)' : 'option text'}
            style={{ flex: '1 1 220px', borderColor: correct === i ? 'var(--ok)' : undefined }}
          />
          {setImages && images && (
            <div style={{ flex: '1 1 320px' }}>
              <ImagePicker value={images[i] ?? ''} onChange={(v) => setImages(images.map((x, j) => (j === i ? v : x)))} label="image (optional)" />
            </div>
          )}
          {!fixedCount && (
            <button
              type="button"
              className="secondary"
              disabled={options.length <= 2}
              onClick={() => {
                setOptions(options.filter((_, j) => j !== i));
                if (setImages && images) setImages(images.filter((_, j) => j !== i));
                if (setCorrect && correct !== undefined) setCorrect(correct === i ? 0 : correct > i ? correct - 1 : correct);
              }}
              title="Remove option"
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
      ))}
      {!fixedCount && (
        <button
          type="button"
          className="secondary"
          style={{ justifySelf: 'start' }}
          disabled={options.length >= 6}
          onClick={() => {
            setOptions([...options, '']);
            if (setImages && images) setImages([...images, '']);
          }}
        >
          + Add option
        </button>
      )}
      {!fixedCount && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12 }}>Quick fill:</span>
          <button type="button" className="chip add" onClick={() => quickFill('none')}>
            {QUICK_FILL.none.en}
          </button>
          <button type="button" className="chip add" onClick={() => quickFill('all')}>
            {QUICK_FILL.all.en}
          </button>
        </div>
      )}
      {fixedCount && standard.length > 0 && (
        <button
          type="button"
          className="chip add"
          style={{ justifySelf: 'start' }}
          onClick={() => setOptions(options.map((v, j) => {
            const s = standard.find((x) => x.i === j);
            return s?.kind ? QUICK_FILL[s.kind][lang] ?? v : v;
          }))}
        >
          Fill standard choices ({standard.map((x) => QUICK_FILL[x.kind!][lang]).join(' · ')})
        </button>
      )}
    </div>
  );
}

export function QuestionForm({ initial, topics, onSaved }: { initial?: Question; topics: Topic[]; onSaved: (q: Question) => void }) {
  const active = topics.filter((t) => t.active || t.code === initial?.topic);
  const [category, setCategory] = useState(initial?.category ?? '');
  const [topic, setTopic] = useState(initial?.topic ?? active[0]?.code ?? 'GENERAL');
  const [code, setCode] = useState(initial?.code ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const [options, setOptions] = useState<string[]>(initial?.options ?? ['', '', '', '']);
  const [images, setImages] = useState<string[]>(() => (initial?.options ?? ['', '', '', '']).map((_, i) => initial?.optionImages?.[i] ?? ''));
  const [layout, setLayout] = useState<'LIST' | 'GRID'>(initial?.optionLayout ?? 'LIST');
  const [correct, setCorrect] = useState(initial?.correctIndex ?? 0);
  const [points, setPoints] = useState(String(initial?.points ?? 1));
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl ?? '');
  const [legalSource, setLegalSource] = useState(initial?.legalSource ?? '');
  const [explanation, setExplanation] = useState(initial?.explanation ?? '');
  const save = useAction();
  const next = useAction();

  const nextCode = () =>
    void next.run(async () => {
      const r = await api<{ code: string }>(`/question-bank/next-code?topic=${encodeURIComponent(topic)}`);
      setCode(r.code);
      return r;
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void save.run(async () => {
      const filled = options.map((o) => o.trim());
      const imgs = images.map((u) => u.trim());
      if (filled.some((o, i) => !o && !imgs[i])) throw new Error('Every option needs a text or an image (or remove the empty ones)');
      const body = {
        code: code.trim() || undefined,
        category: category || (initial ? '' : undefined),
        topic,
        text: text.trim(),
        options: filled,
        optionImages: imgs.some(Boolean) ? imgs : [],
        optionLayout: layout,
        correctIndex: correct,
        points: Number(points) || 1,
        imageUrl: imageUrl.trim() || undefined,
        legalSource: legalSource.trim() || undefined,
        explanation: initial ? explanation.trim() : explanation.trim() || undefined,
      };
      const r = initial ? await api<Question>(`/question-bank/${initial.id}`, { method: 'PATCH', body }) : await api<Question>('/question-bank', { body });
      onSaved(r);
      return r;
    }, initial ? 'Saved' : 'Draft created — add the translations next');
  };

  return (
    <form onSubmit={submit}>
      <Feedback error={save.error ?? next.error} message={save.message} />
      <div className="row">
        <Field label="Topic">
          <select value={topic} onChange={(e) => setTopic(e.target.value)} required>
            {active.map((t) => (
              <option key={t.code} value={t.code}>
                {topicName(topics, t.code)} ({t.code})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Code">
          <div style={{ display: 'flex', gap: 6 }}>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="automatic, e.g. Q-SIGNS-001" pattern="Q-[A-Z0-9]+(-[A-Z0-9]+)*" className="mono" />
            <button type="button" className="secondary" onClick={nextCode} disabled={next.busy}>
              Next code
            </button>
          </div>
        </Field>
        <Field label="Category">
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {LICENCE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Points">
          <input type="number" min={1} max={10} value={points} onChange={(e) => setPoints(e.target.value)} />
        </Field>
      </div>
      <Field label="Question (English — master text)">
        <textarea value={text} onChange={(e) => setText(e.target.value)} required minLength={5} rows={2} />
      </Field>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Question image (road sign, situation diagram — optional)</label>
          <ImagePicker value={imageUrl} onChange={setImageUrl} label="/signs/… or https://…" />
        </div>
        <Field label="Legal source">
          <input value={legalSource} onChange={(e) => setLegalSource(e.target.value)} placeholder="e.g. Regulation 208/2011 Art. 12" />
        </Field>
      </div>
      <div className="field">
        <label style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>Options — select the correct answer; an option may be an image</span>
          <span style={{ display: 'inline-flex', gap: 6, fontWeight: 400 }}>
            Layout:
            {(['LIST', 'GRID'] as const).map((l) => (
              <label key={l} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontWeight: 400 }}>
                <input type="radio" style={{ width: 'auto' }} checked={layout === l} onChange={() => setLayout(l)} /> {l === 'LIST' ? 'list (one per row)' : 'grid (2 per row, for images)'}
              </label>
            ))}
          </span>
        </label>
        <OptionsEditor options={options} setOptions={setOptions} correct={correct} setCorrect={setCorrect} images={images} setImages={setImages} />
      </div>
      <Field label="Explanation (English — shown on the scorecard after the test, never during it)">
        <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={2} placeholder="Why the correct answer is right" />
      </Field>
      <button disabled={save.busy}>{save.busy ? 'Saving…' : initial ? 'Save changes' : 'Create draft'}</button>
    </form>
  );
}

export function TranslationEditor({ q, lang, onSaved }: { q: Question; lang: string; onSaved: () => void }) {
  const existing = q.translations?.[lang];
  const [text, setText] = useState(existing?.text ?? (lang === 'am' ? q.textAm ?? '' : ''));
  const [options, setOptions] = useState<string[]>(() => q.options.map((_, i) => existing?.options?.[i] ?? ''));
  const [explanation, setExplanation] = useState(existing?.explanation ?? '');
  const save = useAction();
  const editable = q.status === 'DRAFT';
  const imageOnly = (i: number) => !!q.optionImages?.[i];
  const ready = text.trim() && options.every((o, i) => o.trim() || imageOnly(i)) && (!q.explanation || explanation.trim());
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <strong>{LANGUAGE_NAME[lang]}</strong>
        {q.missingLanguages.includes(lang) ? <span className="badge warn">missing</span> : <span className="badge ok">complete</span>}
      </div>
      <Feedback error={save.error} message={save.message} />
      {editable ? (
        <>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Question text" />
          <div style={{ marginTop: 8 }}>
            <OptionsEditor options={options} setOptions={setOptions} correct={q.correctIndex} fixedCount images={q.optionImages} lang={lang} master={q.options} />
          </div>
          {q.explanation && <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={2} placeholder="Explanation (required: the English has one)" style={{ marginTop: 8 }} />}
          <button
            type="button"
            style={{ marginTop: 8 }}
            disabled={save.busy || !ready}
            onClick={() =>
              void save.run(async () => {
                const r = await api(`/question-bank/${q.id}/translations/${lang}`, { method: 'PUT', body: { text: text.trim(), options: options.map((o) => o.trim()), explanation: explanation.trim() || undefined } });
                onSaved();
                return r;
              }, 'Translation saved')
            }
          >
            Save {LANGUAGE_NAME[lang]}
          </button>
        </>
      ) : existing ? (
        <>
          <div>{existing.text}</div>
          <ol type="A" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {existing.options.map((o, i) => (
              <li key={i} style={i === q.correctIndex ? { color: 'var(--ok)', fontWeight: 700 } : undefined}>
                {o || (imageOnly(i) ? <span className="muted">[image]</span> : '')}
              </li>
            ))}
          </ol>
          {existing.explanation && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Explanation: {existing.explanation}</div>}
        </>
      ) : (
        <div className="muted">{lang === 'am' && q.textAm ? q.textAm : 'No translation.'}</div>
      )}
    </div>
  );
}
