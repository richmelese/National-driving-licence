import { AppException } from '../common/errors';
import { Prisma, QuestionStatus } from '@prisma/client';
import { LANGUAGES, WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

/** The six national test languages (§5.8). English is the master text (Question.text / options). */
export const TEST_LANGUAGES = LANGUAGES.map((l) => l.code) as string[];
export const TRANSLATION_LANGUAGES = TEST_LANGUAGES.filter((l) => l !== 'en');
export const LANGUAGE_NAMES: Record<string, string> = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));

/** ASSUMPTION: without a blueprint a test has 20 random questions (at least 10), 45 minutes. */
export const QUESTIONS_PER_TEST = 20;
export const MIN_QUESTIONS_PER_TEST = 10;
export const DEFAULT_TEST_MINUTES = 45;

export interface Translation {
  text: string;
  options: string[];
  /** Scorecard explanation (required in every language when the English master has one). */
  explanation?: string;
}

/** The parts of a question needed to check and pick its languages. */
export interface Localizable {
  text: string;
  textAm: string | null;
  options: string[];
  optionImages?: string[] | null;
  explanation?: string | null;
  translations: Prisma.JsonValue | null;
}
export type Translations = Partial<Record<string, Translation>>;
export interface BlueprintTopic {
  topic: string;
  count: number;
  percentage?: number;
}

/** Questions that may be drawn for a live test: approved, active, and in an active topic. */
export const LIVE: Prisma.QuestionWhereInput = { status: QuestionStatus.APPROVED, active: true, topicRef: { active: true } };

export function poolWhere(category: string, topic?: string): Prisma.QuestionWhereInput {
  return { ...LIVE, OR: [{ category }, { category: null }], ...(topic ? { topic } : {}) };
}

export function translationsOf(q: { translations: Prisma.JsonValue | null }): Translations {
  const t = q.translations;
  return t && typeof t === 'object' && !Array.isArray(t) ? (t as unknown as Translations) : {};
}

/** True when option i is shown as an image (its text may then be empty). */
export function hasImage(q: { optionImages?: string[] | null }, i: number) {
  return !!q.optionImages?.[i]?.trim();
}

/**
 * A translation is complete when it has text, exactly as many options as the English master (text
 * for every option that has no image) and, when the master has an explanation, a translated one.
 */
export function translationComplete(t: Translation | undefined, q: number | { options: string[]; optionImages?: string[] | null; explanation?: string | null }) {
  const master = typeof q === 'number' ? { options: Array(q).fill('x') as string[], optionImages: [] as string[], explanation: null } : q;
  if (!t || typeof t.text !== 'string' || !t.text.trim() || !Array.isArray(t.options) || t.options.length !== master.options.length) return false;
  if (!t.options.every((o, i) => typeof o === 'string' && (o.trim().length > 0 || hasImage(master, i)))) return false;
  if (master.explanation?.trim() && !(typeof t.explanation === 'string' && t.explanation.trim())) return false;
  return true;
}

/** Languages (other than English) still missing a complete translation. */
export function missingLanguages(q: { options: string[]; optionImages?: string[] | null; explanation?: string | null; translations: Prisma.JsonValue | null }) {
  const t = translationsOf(q);
  return TRANSLATION_LANGUAGES.filter((l) => !translationComplete(t[l], q));
}

/**
 * The question in the session language, or null when it is not available in that language.
 * Older approved questions carry only the Amharic text column (textAm) with English options.
 */
export function localize(q: Localizable, language: string): Translation | null {
  if (!language || language === 'en') return { text: q.text, options: q.options, explanation: q.explanation ?? undefined };
  const t = translationsOf(q)[language];
  if (translationComplete(t, q)) return { text: t!.text, options: t!.options, explanation: t!.explanation };
  if (language === 'am' && q.textAm) return { text: q.textAm, options: q.options, explanation: q.explanation ?? undefined };
  return null;
}

/** Languages a question can be shown in. */
export function availableLanguages(q: Localizable) {
  return TEST_LANGUAGES.filter((l) => !!localize(q, l));
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function blueprintTopics(json: Prisma.JsonValue): BlueprintTopic[] {
  return Array.isArray(json)
    ? (json as unknown as BlueprintTopic[])
        .filter((t) => t && typeof t.topic === 'string' && Number.isInteger(t.count))
        .map((t) => ({ topic: t.topic, count: t.count, ...(Number.isFinite(t.percentage) ? { percentage: t.percentage } : {}) }))
    : [];
}

/** Time limit and pass mark for a category (blueprint, or the national defaults). */
export async function testRules(prisma: PrismaService, category: string) {
  const bp = await prisma.testBlueprint.findUnique({ where: { category } });
  return { blueprint: bp, timeMinutes: bp?.timeMinutes ?? DEFAULT_TEST_MINUTES, passMark: bp?.passMark ?? WRITTEN_TEST_PASS_MARK };
}

/**
 * Draws a written test: per blueprint topic the required number of random approved questions
 * available in the session language; without a blueprint, a random set from the whole pool.
 */
export async function drawQuestions(prisma: PrismaService, category: string, language: string): Promise<string[]> {
  const { blueprint } = await testRules(prisma, category);
  const lang = LANGUAGE_NAMES[language] ?? language;
  const available = async (topic?: string) => {
    const qs = await prisma.question.findMany({ where: poolWhere(category, topic), select: { id: true, text: true, textAm: true, options: true, optionImages: true, explanation: true, translations: true } });
    return qs.filter((q) => localize(q, language)).map((q) => q.id);
  };
  const topics = blueprint ? blueprintTopics(blueprint.topics) : [];
  if (topics.length) {
    const picked: string[] = [];
    const short: string[] = [];
    for (const t of topics) {
      const pool = (await available(t.topic)).filter((id) => !picked.includes(id));
      if (pool.length < t.count) short.push(`${t.topic}: ${pool.length}/${t.count}`);
      else picked.push(...shuffle(pool).slice(0, t.count));
    }
    if (short.length) throw AppException.badRequest('EXAM_NO_QUESTIONS_AVAILABLE', `The approved question pool cannot satisfy the ${category} blueprint in ${lang} (${short.join('; ')})`, { category, language });
    return shuffle(picked);
  }
  const pool = await available();
  if (pool.length < MIN_QUESTIONS_PER_TEST) {
    throw AppException.badRequest('EXAM_NO_QUESTIONS_AVAILABLE', `The question bank has only ${pool.length} approved questions for ${category} in ${lang}; at least ${MIN_QUESTIONS_PER_TEST} are needed`, { category, language, available: pool.length, required: MIN_QUESTIONS_PER_TEST });
  }
  return shuffle(pool).slice(0, QUESTIONS_PER_TEST);
}

/** Per-topic shortfall of the approved pool against a blueprint, for every language. */
export async function blueprintCoverage(prisma: PrismaService, category: string, topics: BlueprintTopic[]) {
  const qs = await prisma.question.findMany({ where: poolWhere(category), select: { id: true, topic: true, text: true, textAm: true, options: true, optionImages: true, explanation: true, translations: true } });
  return topics.map((t) => {
    const inTopic = qs.filter((q) => q.topic === t.topic);
    const byLanguage = Object.fromEntries(TEST_LANGUAGES.map((l) => [l, inTopic.filter((q) => localize(q, l)).length]));
    return { topic: t.topic, required: t.count, approved: inTopic.length, byLanguage, satisfied: inTopic.length >= t.count };
  });
}
