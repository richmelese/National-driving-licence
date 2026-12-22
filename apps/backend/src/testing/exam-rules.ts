/**
 * Pure exam rules (no database): topic quotas, grading and scorecards. Kept free of Prisma so they
 * can be unit tested and reused by the kiosk, the sweep and the question bank.
 */

export interface QuotaTopic {
  topic: string;
  count: number;
  percentage?: number;
}

/** Splits 100 % equally over n topics (the first ones get the remainder): 3 → [34, 33, 33]. */
export function allocateEqually(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(100 / n);
  const rest = 100 % n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

/** Largest-remainder rounding: integer parts proportional to `weights` that add up to exactly `total`. */
export function apportion(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (!weights.length || total <= 0) return weights.map(() => 0);
  if (sum <= 0) return apportion(weights.map(() => 1), total);
  const exact = weights.map((w) => (Math.max(0, w) / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

/** Question counts from shares in percent (must add up to 100) for a test of `total` questions. */
export function countsFromPercentages(percentages: number[], total: number): number[] {
  return apportion(percentages, total);
}

/**
 * Adds the share of every topic (percent of the total, adding up to exactly 100). Shares already set
 * by the quota editor (adding up to 100) are kept; otherwise they follow from the counts.
 */
export function withPercentages(topics: QuotaTopic[]): Required<QuotaTopic>[] {
  if (topics.length && topics.every((t) => Number.isFinite(t.percentage)) && topics.reduce((a, t) => a + (t.percentage ?? 0), 0) === 100) {
    return topics.map((t) => ({ topic: t.topic, count: t.count, percentage: t.percentage! }));
  }
  const pcts = apportion(
    topics.map((t) => t.count),
    100,
  );
  return topics.map((t, i) => ({ topic: t.topic, count: t.count, percentage: topics.reduce((a, x) => a + x.count, 0) ? pcts[i] : 0 }));
}

/**
 * Auto-rebalance when a topic leaves (deactivated or deleted): its questions are spread over the
 * remaining topics in proportion to their counts, so the test keeps its length; shares are recomputed.
 */
export function rebalanceWithout(topics: QuotaTopic[], removed: string): Required<QuotaTopic>[] {
  const gone = topics.find((t) => t.topic === removed);
  const rest = topics.filter((t) => t.topic !== removed);
  if (!gone || !rest.length) return withPercentages(rest);
  const total = topics.reduce((a, t) => a + t.count, 0);
  const counts = apportion(
    rest.map((t) => t.count),
    total,
  );
  return withPercentages(rest.map((t, i) => ({ topic: t.topic, count: Math.max(1, counts[i]) })));
}

/** Equal shares over the given topics for a test of `total` questions. */
export function equalQuota(topicCodes: string[], total: number): Required<QuotaTopic>[] {
  const pcts = allocateEqually(topicCodes.length);
  const counts = countsFromPercentages(pcts, total);
  return topicCodes.map((topic, i) => ({ topic, count: counts[i], percentage: pcts[i] }));
}

// ───────────── Grading ─────────────

export interface GradeItem {
  questionId: string;
  topic: string;
  correctIndex: number;
  points: number;
  /** Original option index chosen, or -1 / null when unanswered. */
  selected: number | null;
}

export interface TopicScore {
  total: number;
  correct: number;
  points: number;
  earned: number;
}

export interface GradeResult {
  correct: number;
  total: number;
  /** Percentage of the available points, rounded. */
  score: number;
  passed: boolean;
  right: boolean[];
  topicBreakdown: Record<string, TopicScore>;
}

/** Scores a test: each question is worth its points; the score is the percentage of points earned. */
export function grade(items: GradeItem[], passMark: number): GradeResult {
  const topicBreakdown: Record<string, TopicScore> = {};
  let earned = 0;
  let available = 0;
  const right = items.map((it) => {
    const pts = Math.max(1, it.points || 1);
    const ok = it.selected !== null && it.selected >= 0 && it.selected === it.correctIndex;
    const t = (topicBreakdown[it.topic] ??= { total: 0, correct: 0, points: 0, earned: 0 });
    t.total++;
    t.points += pts;
    available += pts;
    if (ok) {
      t.correct++;
      t.earned += pts;
      earned += pts;
    }
    return ok;
  });
  const score = available ? Math.round((earned / available) * 100) : 0;
  return { correct: right.filter(Boolean).length, total: items.length, score, passed: score >= passMark, right, topicBreakdown };
}

/** Outcome of recording a proctoring violation against the configured limit. */
export function violationOutcome(countAfter: number, maxViolations: number) {
  const limit = Math.max(1, maxViolations);
  return { violationCount: countAfter, maxViolations: limit, remaining: Math.max(0, limit - countAfter), terminate: countAfter >= limit };
}

/** Seconds of grace after expiry during which a late autosave or submit still counts (network latency). */
export const SUBMIT_GRACE_SECONDS = 30;

export function isExpired(expiresAt: Date, now = new Date(), graceSeconds = 0) {
  return now.getTime() > expiresAt.getTime() + graceSeconds * 1000;
}

/** Next free human code for a prefix, e.g. Q-SIGNS-007; only codes of the form PREFIX-<digits> count. */
export function nextCode(prefix: string, existing: (string | null)[]): string {
  const base = `Q-${prefix}-`;
  const re = new RegExp(`^${base.replace(/[-]/g, '\\-')}(\\d+)$`);
  let max = 0;
  for (const c of existing) {
    const m = c ? re.exec(c) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${base}${String(max + 1).padStart(3, '0')}`;
}
