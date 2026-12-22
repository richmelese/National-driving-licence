import { LANGUAGES } from '@dms/shared';

export const OTHER_LANGUAGES = LANGUAGES.filter((l) => l.code !== 'en');

export interface Translation {
  text: string;
  options: string[];
  explanation?: string;
}

export interface Question {
  id: string;
  code: string | null;
  category: string | null;
  topic: string;
  text: string;
  textAm: string | null;
  options: string[];
  optionImages: string[];
  optionLayout: 'LIST' | 'GRID';
  explanation: string | null;
  points: number;
  correctIndex: number;
  translations: Record<string, Translation> | null;
  imageUrl: string | null;
  legalSource: string | null;
  status: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'RETIRED';
  active: boolean;
  authorId: string | null;
  reviewerId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  retiredReason: string | null;
  timesShown: number;
  timesCorrect: number;
  correctRate: number | null;
  missingLanguages: string[];
  updatedAt: string;
}

export interface Topic {
  code: string;
  codePrefix: string;
  name: Record<string, string>;
  description: Record<string, string> | null;
  icon: string | null;
  color: string | null;
  order: number;
  active: boolean;
  byStatus: Record<string, number>;
  questions: number;
}

/** Road signs and diagrams shipped with the web app (public/signs). */
export const SIGN_FILES = [
  'diagram-intersection-priority.svg',
  'end-of-restrictions.svg',
  'mandatory-left.svg',
  'mandatory-right.svg',
  'mandatory-straight.svg',
  'no-entry.svg',
  'no-trucks.svg',
  'priority-over-oncoming.svg',
  'roundabout.svg',
  'slippery-road.svg',
  'speed-50.svg',
  'steep-descent.svg',
  'stop-sign.svg',
  'yield-sign.svg',
  'yield-to-oncoming.svg',
].map((f) => `/signs/${f}`);

export const TOPIC_COLORS: Record<string, string> = {
  sky: '#0284c7',
  violet: '#7c3aed',
  amber: '#d97706',
  rose: '#e11d48',
  emerald: '#059669',
  slate: '#475569',
  teal: '#0d9488',
  orange: '#ea580c',
};

export const topicName = (topics: Topic[] | null | undefined, code: string, lang = 'en') => {
  const t = topics?.find((x) => x.code === code);
  return t ? t.name[lang] ?? t.name.en ?? code : code;
};

/** Largest-remainder split: integers proportional to weights adding up to total. */
export function apportion(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (!weights.length || total <= 0 || sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (Math.max(0, w) / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

export function equalShares(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 % n ? 1 : 0));
}

export const letter = (i: number) => String.fromCharCode(65 + i);

/** Languages a question can be shown in (English plus complete translations). */
export const questionLanguages = (q: Question) => ['en', ...OTHER_LANGUAGES.map((l) => l.code).filter((l) => !q.missingLanguages.includes(l))];

export function localized(q: Question, lang: string): Translation {
  if (lang === 'en') return { text: q.text, options: q.options, explanation: q.explanation ?? undefined };
  const t = q.translations?.[lang];
  if (t) return t;
  if (lang === 'am' && q.textAm) return { text: q.textAm, options: q.options, explanation: q.explanation ?? undefined };
  return { text: q.text, options: q.options, explanation: q.explanation ?? undefined };
}
