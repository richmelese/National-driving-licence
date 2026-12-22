import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, QuestionOptionLayout, QuestionStatus, Role } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory, WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { AppException } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { countsFromPercentages, nextCode, withPercentages } from './exam-rules';
import { paged, pageParams } from '../common/paging';
import { QuestionTopicsService } from './question-topics';
import {
  blueprintCoverage,
  blueprintTopics,
  BlueprintTopic,
  DEFAULT_TEST_MINUTES,
  LANGUAGE_NAMES,
  MIN_QUESTIONS_PER_TEST,
  missingLanguages,
  TRANSLATION_LANGUAGES,
  translationsOf,
} from './question-pool';

const TOPIC = /^[A-Z0-9_-]{2,40}$/;
const QCODE = /^Q-[A-Z0-9]+(-[A-Z0-9]+)*$/;
/** Images are served by the platform (/signs/…, /question-images/…) or from an https URL. */
const IMAGE_URL = /^(\/[A-Za-z0-9_\-./]+\.(svg|png|jpe?g|webp|gif)|https:\/\/\S+)$/;
const IMAGE_MSG = 'images must be a site path such as /signs/stop-sign.svg or an https:// URL';

class QuestionDto {
  /** Human code (Q-SIGNS-001); assigned automatically from the topic when omitted. */
  @IsOptional() @IsString() @Matches(QCODE, { message: 'code must look like Q-SIGNS-001' }) @MaxLength(40) code?: string;
  /** Omit for a question that applies to every category. */
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
  @IsOptional() @IsString() @Matches(TOPIC, { message: 'topic must be 2–40 upper-case letters, digits, _ or -' }) topic?: string;
  @IsString() @MinLength(5) @MaxLength(1000) text!: string;
  /** Option texts; an option with an image may have an empty text. */
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(500, { each: true }) options!: string[];
  /** One image per option ('' = none), same order as options. */
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) optionImages?: string[];
  @IsOptional() @IsIn(Object.values(QuestionOptionLayout)) optionLayout?: QuestionOptionLayout;
  @Type(() => Number) @IsInt() @Min(0) @Max(5) correctIndex!: number;
  @IsOptional() @IsString() @MaxLength(500) imageUrl?: string;
  @IsOptional() @IsString() @MaxLength(300) legalSource?: string;
  /** English explanation shown on the scorecard after the test. */
  @IsOptional() @IsString() @MaxLength(2000) explanation?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) points?: number;
  /** Kept for older clients: stored as the Amharic translation text. */
  @IsOptional() @IsString() textAm?: string;
}

class UpdateQuestionDto {
  @IsOptional() @IsString() @Matches(QCODE, { message: 'code must look like Q-SIGNS-001' }) @MaxLength(40) code?: string;
  @IsOptional() @IsIn([...LICENCE_CATEGORIES, '']) category?: LicenceCategory | '';
  @IsOptional() @IsString() @Matches(TOPIC, { message: 'topic must be 2–40 upper-case letters, digits, _ or -' }) topic?: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(1000) text?: string;
  @IsOptional() @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(500, { each: true }) options?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) optionImages?: string[];
  @IsOptional() @IsIn(Object.values(QuestionOptionLayout)) optionLayout?: QuestionOptionLayout;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5) correctIndex?: number;
  @IsOptional() @IsString() @MaxLength(500) imageUrl?: string;
  @IsOptional() @IsString() @MaxLength(300) legalSource?: string;
  @IsOptional() @IsString() @MaxLength(2000) explanation?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) points?: number;
}

class TranslationDto {
  @IsString() @MinLength(2) @MaxLength(1000) text!: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @IsString({ each: true }) options!: string[];
  /** Required when the English question has an explanation. */
  @IsOptional() @IsString() @MaxLength(2000) explanation?: string;
}

class ReviewDto {
  @IsIn(['APPROVE', 'RETURN']) decision!: 'APPROVE' | 'RETURN';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class RetireDto {
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

class SuspendDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class BlueprintTopicDto {
  @IsString() @Matches(TOPIC) topic!: string;
  /** Number of questions; omit when giving percentages with totalQuestions. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) count?: number;
  /** Share of the test in percent (all topics add up to 100). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) percentage?: number;
}

class BlueprintDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => BlueprintTopicDto) topics!: BlueprintTopicDto[];
  /** With percentages: the number of questions in the test; counts are derived (largest remainder). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(100) totalQuestions?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(180) timeMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(50) @Max(100) passMark?: number;
}

/** Thresholds for the item statistics report (unusually hard or easy questions). */
const STATS_MIN_SHOWN = 20;
const STATS_LOW_PCT = 30;
const STATS_HIGH_PCT = 98;

/**
 * National question bank (W10.4): authors write and translate questions, a different reviewer
 * approves them; only approved questions in all six languages enter the live pool.
 */
@Injectable()
export class QuestionBankService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly topicsSvc: QuestionTopicsService,
    private readonly audit: AuditService,
  ) {}

  private async get(id: string) {
    const q = await this.prisma.question.findUnique({ where: { id } });
    if (!q) throw new NotFoundException('Question not found');
    return q;
  }

  private view<T extends { options: string[]; translations: Prisma.JsonValue | null; timesShown: number; timesCorrect: number }>(q: T) {
    return { ...q, missingLanguages: missingLanguages(q), correctRate: q.timesShown ? Math.round((q.timesCorrect / q.timesShown) * 100) : null };
  }

  /**
   * Question list. q searches the code, the English text, the Amharic text and every translation.
   * With paged=1 (page, limit): { items, total, page, limit, totalPages }; otherwise the plain array.
   */
  async list(f: { category?: string; status?: string; topic?: string; q?: string; mine?: string; page?: string; limit?: string; paged?: string }, actor: AuthUser) {
    const where: Prisma.QuestionWhereInput = {};
    const and: Prisma.QuestionWhereInput[] = [];
    if (f.category) and.push({ OR: [{ category: f.category }, { category: null }] });
    if (f.status && f.status in QuestionStatus) where.status = f.status as QuestionStatus;
    if (f.topic) where.topic = f.topic;
    const term = f.q?.trim();
    if (term) {
      // Translations are JSON: matched on their text form (Afaan Oromo, Tigrinya, Af Soomaali, Afaraf, Amharic).
      const inTranslations = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Question" WHERE translations::text ILIKE ${'%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%'} LIMIT 1000`;
      and.push({
        OR: [
          { text: { contains: term, mode: 'insensitive' } },
          { code: { contains: term, mode: 'insensitive' } },
          { textAm: { contains: term, mode: 'insensitive' } },
          ...(inTranslations.length ? [{ id: { in: inTranslations.map((r) => r.id) } }] : []),
        ],
      });
    }
    if (and.length) where.AND = and;
    if (f.mine === '1') where.authorId = actor.id;
    if (f.paged !== '1') {
      const qs = await this.prisma.question.findMany({ where, orderBy: [{ updatedAt: 'desc' }], take: 1000 });
      return qs.map((q) => this.view(q));
    }
    const { page, limit, skip } = pageParams(f.page, f.limit);
    const [qs, total] = await Promise.all([this.prisma.question.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip, take: limit }), this.prisma.question.count({ where })]);
    return paged(
      qs.map((q) => this.view(q)),
      total,
      page,
      limit,
    );
  }

  /** Topic records with question counts per status (compatible shape: { topic, byStatus }). */
  async topics() {
    const list = await this.topicsSvc.list(true);
    return list.map((t) => ({ topic: t.code, byStatus: t.byStatus, name: t.name, active: t.active, codePrefix: t.codePrefix, order: t.order }));
  }

  /** Next free human code for a topic (Q-<prefix>-NNN). */
  async nextCode(topic: string) {
    const t = await this.topicsSvc.get(topic);
    const prefix = `Q-${t.codePrefix}-`;
    const rows = await this.prisma.question.findMany({ where: { code: { startsWith: prefix } }, select: { code: true } });
    return { topic: t.code, code: nextCode(t.codePrefix, rows.map((r) => r.code)) };
  }

  private checkImages(imageUrl: string | null | undefined, optionImages: string[], optionCount: number) {
    if (imageUrl && !IMAGE_URL.test(imageUrl)) throw new BadRequestException(`imageUrl: ${IMAGE_MSG}`);
    if (optionImages.length && optionImages.length !== optionCount) throw new BadRequestException('optionImages must have one entry per option (use "" for an option without image)');
    for (const u of optionImages) if (u && !IMAGE_URL.test(u)) throw new BadRequestException(`optionImages: ${IMAGE_MSG}`);
  }

  private async assignCode(code: string | undefined, topic: string, ownId?: string) {
    if (code) {
      const clash = await this.prisma.question.findUnique({ where: { code } });
      if (clash && clash.id !== ownId) throw new BadRequestException(`Question code ${code} is already used`);
      return code;
    }
    return (await this.nextCode(topic)).code;
  }

  async one(id: string) {
    return this.view(await this.get(id));
  }

  private checkCorrect(options: string[], correctIndex: number, optionImages: string[] = []) {
    if (correctIndex >= options.length) throw new BadRequestException('correctIndex must point to one of the options');
    if (options.some((o, i) => !o.trim() && !optionImages[i]?.trim())) throw new BadRequestException('Every option needs a text or an image');
    const keys = options.map((o, i) => `${o.trim().toLowerCase()}|${optionImages[i]?.trim() ?? ''}`);
    if (new Set(keys).size !== options.length) throw new BadRequestException('Options must be different from each other');
  }

  async create(dto: QuestionDto, actor: AuthUser) {
    const options = dto.options.map((o) => o.trim());
    const optionImages = (dto.optionImages ?? []).map((u) => u.trim());
    this.checkImages(dto.imageUrl, optionImages, options.length);
    this.checkCorrect(options, dto.correctIndex, optionImages);
    const topic = dto.topic ?? 'GENERAL';
    await this.topicsSvc.assertUsable(topic);
    const code = await this.assignCode(dto.code, topic);
    const q = await this.prisma.question.create({
      data: {
        code,
        category: dto.category ?? null,
        topic,
        text: dto.text.trim(),
        options,
        optionImages: optionImages.some(Boolean) ? optionImages : [],
        optionLayout: dto.optionLayout ?? (optionImages.some(Boolean) ? QuestionOptionLayout.GRID : QuestionOptionLayout.LIST),
        explanation: dto.explanation?.trim() || null,
        points: dto.points ?? 1,
        correctIndex: dto.correctIndex,
        imageUrl: dto.imageUrl || null,
        legalSource: dto.legalSource || null,
        textAm: dto.textAm || null,
        status: QuestionStatus.DRAFT,
        active: false,
        authorId: actor.id,
      },
    });
    return this.view(q);
  }

  private assertDraft(q: { status: QuestionStatus }) {
    if (q.status !== QuestionStatus.DRAFT) {
      throw new BadRequestException(`Only draft questions can be changed (this one is ${q.status.replace('_', ' ').toLowerCase()}); retire an approved question and write a new one instead`);
    }
  }

  async update(id: string, dto: UpdateQuestionDto) {
    const q = await this.get(id);
    this.assertDraft(q);
    const options = dto.options?.map((o) => o.trim()) ?? q.options;
    const optionImages = (dto.optionImages ?? (dto.options && dto.options.length !== q.options.length ? [] : q.optionImages)).map((u) => u.trim());
    const correctIndex = dto.correctIndex ?? q.correctIndex;
    this.checkImages(dto.imageUrl === undefined ? q.imageUrl : dto.imageUrl, optionImages, options.length);
    this.checkCorrect(options, correctIndex, optionImages);
    if (dto.topic && dto.topic !== q.topic) await this.topicsSvc.assertUsable(dto.topic);
    const code = dto.code && dto.code !== q.code ? await this.assignCode(dto.code, dto.topic ?? q.topic, q.id) : q.code ?? (await this.assignCode(undefined, dto.topic ?? q.topic, q.id));
    // Changing the number of options invalidates translations with a different count; keep them so translators can adapt them.
    const updated = await this.prisma.question.update({
      where: { id },
      data: {
        code,
        category: dto.category === undefined ? undefined : dto.category || null,
        topic: dto.topic,
        text: dto.text?.trim(),
        options,
        optionImages: optionImages.some(Boolean) ? optionImages : [],
        optionLayout: dto.optionLayout,
        explanation: dto.explanation === undefined ? undefined : dto.explanation.trim() || null,
        points: dto.points,
        correctIndex,
        imageUrl: dto.imageUrl === undefined ? undefined : dto.imageUrl || null,
        legalSource: dto.legalSource === undefined ? undefined : dto.legalSource || null,
      },
    });
    return this.view(updated);
  }

  /** Adds or replaces one translation (am, om, aa, so, ti); the Amharic text column is kept in sync. */
  async translate(id: string, lang: string, dto: TranslationDto) {
    if (!TRANSLATION_LANGUAGES.includes(lang)) throw new BadRequestException(`Language must be one of ${TRANSLATION_LANGUAGES.join(', ')} (English is the question text itself)`);
    const q = await this.get(id);
    this.assertDraft(q);
    const options = dto.options.map((o) => o.trim());
    if (options.length !== q.options.length) throw new BadRequestException(`The ${LANGUAGE_NAMES[lang]} translation needs exactly ${q.options.length} options, in the same order as the English`);
    if (options.some((o, i) => !o && !q.optionImages[i]?.trim())) throw new BadRequestException('Every option must be translated (only image options may be left without text)');
    if (q.explanation && !dto.explanation?.trim()) throw new BadRequestException(`Translate the explanation too: the ${LANGUAGE_NAMES[lang]} scorecard shows it after the test`);
    const translations = { ...translationsOf(q), [lang]: { text: dto.text.trim(), options, ...(dto.explanation?.trim() ? { explanation: dto.explanation.trim() } : {}) } };
    const updated = await this.prisma.question.update({
      where: { id },
      data: { translations: translations as Prisma.InputJsonValue, ...(lang === 'am' ? { textAm: dto.text.trim() } : {}) },
    });
    return this.view(updated);
  }

  /** Author sends a draft for review. Missing translations are reported; the reviewer cannot approve until all six languages are complete. */
  async submit(id: string) {
    const q = await this.get(id);
    this.assertDraft(q);
    this.checkCorrect(q.options, q.correctIndex, q.optionImages);
    await this.topicsSvc.assertUsable(q.topic);
    const updated = await this.prisma.question.update({ where: { id }, data: { status: QuestionStatus.IN_REVIEW, reviewNote: null } });
    return this.view(updated);
  }

  /**
   * Reviewer decision. Rules: the reviewer is never the author; approval needs all six languages
   * (English plus am, om, aa, so, ti) — no override, so every candidate can sit the same question.
   */
  async review(id: string, dto: ReviewDto, actor: AuthUser) {
    const q = await this.get(id);
    if (q.status !== QuestionStatus.IN_REVIEW) throw new BadRequestException('Only questions in review can be approved or returned');
    if (q.authorId === actor.id) throw new ForbiddenException('A question must be reviewed by someone other than its author');
    if (dto.decision === 'RETURN') {
      if (!dto.note?.trim()) throw new BadRequestException('Explain what must be corrected (note) when returning a question');
      const r = await this.prisma.question.update({ where: { id }, data: { status: QuestionStatus.DRAFT, active: false, reviewerId: actor.id, reviewedAt: new Date(), reviewNote: dto.note.trim() } });
      return this.view(r);
    }
    const missing = missingLanguages(q);
    if (missing.length) {
      throw new BadRequestException(`A question can only be approved in all six languages; missing: ${missing.map((l) => LANGUAGE_NAMES[l] ?? l).join(', ')}`);
    }
    const r = await this.prisma.question.update({
      where: { id },
      data: { status: QuestionStatus.APPROVED, active: true, reviewerId: actor.id, reviewedAt: new Date(), reviewNote: dto.note?.trim() || null },
    });
    return this.view(r);
  }

  /** Takes a leaked or faulty question out of the live pool for good; reports blueprints it now leaves short. */
  async retire(id: string, dto: RetireDto, actor: AuthUser) {
    const q = await this.get(id);
    if (q.status === QuestionStatus.RETIRED) throw new BadRequestException('The question is already retired');
    const r = await this.prisma.question.update({ where: { id }, data: { status: QuestionStatus.RETIRED, active: false, retiredReason: dto.reason.trim(), reviewerId: q.reviewerId ?? actor.id } });
    return { ...this.view(r), blueprintShortfalls: await this.shortfalls(q.category) };
  }

  /** Blueprints (of the question's category, or all for a question valid in every category) the approved live pool no longer fills. */
  private async shortfalls(category: string | null) {
    const affected = await this.prisma.testBlueprint.findMany({ where: category ? { category } : undefined });
    const shortfalls: { category: string; topic: string; approved: number; required: number }[] = [];
    for (const bp of affected) {
      for (const c of await blueprintCoverage(this.prisma, bp.category, blueprintTopics(bp.topics))) {
        if (!c.satisfied) shortfalls.push({ category: bp.category, topic: c.topic, approved: c.approved, required: c.required });
      }
    }
    return shortfalls;
  }

  /**
   * Temporarily takes an approved question out of the live pool (suspected leak, under investigation)
   * without retiring it; reinstate puts it back. Reports the blueprints left short, like retire.
   */
  async setSuspended(id: string, suspend: boolean, dto: SuspendDto, actor: AuthUser) {
    const q = await this.get(id);
    if (q.status !== QuestionStatus.APPROVED) throw new BadRequestException(`Only approved questions can be ${suspend ? 'suspended' : 'reinstated'} (this one is ${q.status.replace('_', ' ').toLowerCase()})`);
    if (suspend && !q.active) throw new BadRequestException('The question is already suspended');
    if (!suspend && q.active) throw new BadRequestException('The question is not suspended');
    const r = await this.prisma.question.update({ where: { id }, data: { active: !suspend } });
    await this.audit.log({ actor, action: suspend ? 'QUESTION_SUSPENDED' : 'QUESTION_REINSTATED', entity: 'Question', entityId: id, details: { code: q.code, reason: dto.reason?.trim() || null } });
    return { ...this.view(r), blueprintShortfalls: await this.shortfalls(q.category) };
  }

  /** Deletes a draft that never went live. */
  async remove(id: string, actor: AuthUser) {
    const q = await this.get(id);
    this.assertDraft(q);
    if (q.timesShown > 0) throw new BadRequestException('A question that was shown to candidates cannot be deleted; retire it');
    if (q.authorId && q.authorId !== actor.id && actor.role !== Role.MOL_ADMIN) throw new ForbiddenException('Only the author can delete a draft');
    await this.prisma.question.delete({ where: { id } });
    return { deleted: true };
  }

  /** Item statistics: live questions with unusual correct rates (possible leak, wrong key or faulty wording). */
  async stats(p: { minShown?: string; low?: string; high?: string }) {
    const minShown = Number(p.minShown) || STATS_MIN_SHOWN;
    const low = p.low !== undefined ? Number(p.low) : STATS_LOW_PCT;
    const high = p.high !== undefined ? Number(p.high) : STATS_HIGH_PCT;
    const qs = await this.prisma.question.findMany({
      where: { status: { in: [QuestionStatus.APPROVED, QuestionStatus.RETIRED] }, timesShown: { gt: 0 } },
      select: { id: true, code: true, text: true, category: true, topic: true, status: true, timesShown: true, timesCorrect: true },
      orderBy: { timesShown: 'desc' },
    });
    const rows = qs.map((q) => ({ ...q, correctRate: Math.round((q.timesCorrect / q.timesShown) * 1000) / 10 }));
    const flagged = rows
      .filter((q) => q.status === QuestionStatus.APPROVED && q.timesShown >= minShown && (q.correctRate < low || q.correctRate > high))
      .map((q) => ({ ...q, flag: q.correctRate < low ? 'TOO_HARD_OR_WRONG_KEY' : 'TOO_EASY_OR_LEAKED' }));
    const counts = await this.prisma.question.groupBy({ by: ['status'], _count: { _all: true } });
    return {
      thresholds: { minShown, low, high },
      totals: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      flagged,
      items: rows.slice(0, 200),
    };
  }

  // ─────────── Test blueprints ───────────

  async blueprints() {
    const bps = await this.prisma.testBlueprint.findMany({ orderBy: { category: 'asc' } });
    return Promise.all(
      bps.map(async (bp) => {
        const topics = withPercentages(blueprintTopics(bp.topics));
        const coverage = await blueprintCoverage(this.prisma, bp.category, topics);
        return { ...bp, topics, totalQuestions: topics.reduce((a, t) => a + t.count, 0), coverage, satisfied: coverage.every((c) => c.satisfied) };
      }),
    );
  }

  async blueprint(category: string) {
    if (!(LICENCE_CATEGORIES as readonly string[]).includes(category)) throw AppException.badRequest('EXAM_CATEGORY_NOT_FOUND', 'Unknown category', { category });
    const bp = await this.prisma.testBlueprint.findUnique({ where: { category } });
    if (!bp) return { category, topics: [], timeMinutes: DEFAULT_TEST_MINUTES, passMark: WRITTEN_TEST_PASS_MARK, exists: false, coverage: [] };
    const topics = withPercentages(blueprintTopics(bp.topics));
    const coverage = await blueprintCoverage(this.prisma, category, topics);
    return { ...bp, topics, exists: true, totalQuestions: topics.reduce((a, t) => a + t.count, 0), coverage, satisfied: coverage.every((c) => c.satisfied) };
  }

  /** Creates or replaces the blueprint; refused when the approved pool cannot fill it. */
  async saveBlueprint(category: string, dto: BlueprintDto, actor: AuthUser) {
    if (!(LICENCE_CATEGORIES as readonly string[]).includes(category)) throw AppException.badRequest('EXAM_CATEGORY_NOT_FOUND', 'Unknown category', { category });
    if (new Set(dto.topics.map((t) => t.topic)).size !== dto.topics.length) throw new BadRequestException('Each topic may appear only once');
    for (const t of dto.topics) await this.topicsSvc.assertUsable(t.topic);
    let topics: BlueprintTopic[];
    if (dto.topics.every((t) => t.count !== undefined)) {
      topics = withPercentages(dto.topics.map((t) => ({ topic: t.topic, count: t.count! })));
    } else {
      // Topic quotas given as shares: they must add up to 100 %, counts follow from the test length.
      if (!dto.totalQuestions) throw new BadRequestException('Give a count for every topic, or percentages with totalQuestions');
      if (dto.topics.some((t) => t.percentage === undefined)) throw new BadRequestException('Give a percentage for every topic');
      const sum = dto.topics.reduce((a, t) => a + (t.percentage ?? 0), 0);
      if (sum !== 100) throw new BadRequestException(`Topic shares must add up to 100% (now ${sum}%)`);
      const counts = countsFromPercentages(
        dto.topics.map((t) => t.percentage!),
        dto.totalQuestions,
      );
      if (counts.some((c) => c < 1)) throw new BadRequestException('Every topic needs at least one question; raise its share or the number of questions');
      topics = dto.topics.map((t, i) => ({ topic: t.topic, count: counts[i], percentage: t.percentage }));
    }
    const total = topics.reduce((a, t) => a + t.count, 0);
    if (total < MIN_QUESTIONS_PER_TEST) throw new BadRequestException(`A test needs at least ${MIN_QUESTIONS_PER_TEST} questions (blueprint has ${total})`);
    if (total > 100) throw new BadRequestException('A test can have at most 100 questions');
    const coverage = await blueprintCoverage(this.prisma, category, topics);
    const short = coverage.filter((c) => !c.satisfied);
    if (short.length) {
      throw new BadRequestException(`The approved question pool cannot satisfy this blueprint for ${category}: ${short.map((c) => `${c.topic} needs ${c.required}, ${c.approved} approved`).join('; ')}`);
    }
    const data = { topics: topics as unknown as Prisma.InputJsonValue, timeMinutes: dto.timeMinutes ?? DEFAULT_TEST_MINUTES, passMark: dto.passMark ?? WRITTEN_TEST_PASS_MARK, updatedById: actor.id };
    await this.prisma.testBlueprint.upsert({ where: { category }, update: data, create: { category, ...data } });
    return this.blueprint(category);
  }

  async deleteBlueprint(category: string) {
    await this.prisma.testBlueprint.deleteMany({ where: { category } });
    return { deleted: true, category };
  }
}

const BANK_READERS = [Role.QUESTION_AUTHOR, Role.QUESTION_REVIEWER, Role.MASTER_DATA_MANAGER, Role.MOL_REVIEWER];
const BLUEPRINT_EDITORS = [Role.MASTER_DATA_MANAGER, Role.QUESTION_REVIEWER];

@ApiTags('question-bank')
@ApiBearerAuth()
@Controller()
export class QuestionBankController {
  constructor(private readonly bank: QuestionBankService) {}

  @Roles(...BANK_READERS)
  @Get('question-bank')
  list(@CurrentUser() u: AuthUser, @Query() f: Record<string, string>) {
    return this.bank.list({ category: f.category, status: f.status, topic: f.topic, q: f.q, mine: f.mine, page: f.page, limit: f.limit, paged: f.paged }, u);
  }

  @Roles(...BANK_READERS)
  @Get('question-bank/topics')
  topics() {
    return this.bank.topics();
  }

  @Roles(...BANK_READERS, Role.ANALYST)
  @Get('question-bank/stats')
  stats(@Query('minShown') minShown?: string, @Query('low') low?: string, @Query('high') high?: string) {
    return this.bank.stats({ minShown, low, high });
  }

  @Roles(Role.QUESTION_AUTHOR, Role.QUESTION_REVIEWER)
  @Get('question-bank/next-code')
  nextCode(@Query('topic') topic: string) {
    if (!topic) throw new BadRequestException('topic is required');
    return this.bank.nextCode(topic);
  }

  @Roles(...BANK_READERS)
  @Get('question-bank/:id')
  one(@Param('id') id: string) {
    return this.bank.one(id);
  }

  @Roles(Role.QUESTION_AUTHOR)
  @Post('question-bank')
  create(@Body() dto: QuestionDto, @CurrentUser() u: AuthUser) {
    return this.bank.create(dto, u);
  }

  @Roles(Role.QUESTION_AUTHOR)
  @Patch('question-bank/:id')
  update(@Param('id') id: string, @Body() dto: UpdateQuestionDto) {
    return this.bank.update(id, dto);
  }

  @Roles(Role.QUESTION_AUTHOR)
  @Put('question-bank/:id/translations/:lang')
  translate(@Param('id') id: string, @Param('lang') lang: string, @Body() dto: TranslationDto) {
    return this.bank.translate(id, lang, dto);
  }

  @Roles(Role.QUESTION_AUTHOR)
  @Post('question-bank/:id/submit')
  submit(@Param('id') id: string) {
    return this.bank.submit(id);
  }

  @Roles(Role.QUESTION_REVIEWER)
  @Post('question-bank/:id/review')
  review(@Param('id') id: string, @Body() dto: ReviewDto, @CurrentUser() u: AuthUser) {
    return this.bank.review(id, dto, u);
  }

  @Roles(Role.QUESTION_REVIEWER)
  @Post('question-bank/:id/retire')
  retire(@Param('id') id: string, @Body() dto: RetireDto, @CurrentUser() u: AuthUser) {
    return this.bank.retire(id, dto, u);
  }

  @Roles(Role.QUESTION_REVIEWER)
  @Post('question-bank/:id/suspend')
  suspend(@Param('id') id: string, @Body() dto: SuspendDto, @CurrentUser() u: AuthUser) {
    return this.bank.setSuspended(id, true, dto, u);
  }

  @Roles(Role.QUESTION_REVIEWER)
  @Post('question-bank/:id/reinstate')
  reinstate(@Param('id') id: string, @Body() dto: SuspendDto, @CurrentUser() u: AuthUser) {
    return this.bank.setSuspended(id, false, dto, u);
  }

  @Roles(Role.QUESTION_AUTHOR)
  @Delete('question-bank/:id')
  remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.bank.remove(id, u);
  }

  @Roles(...BANK_READERS, Role.TEST_CENTRE_MANAGER)
  @Get('test-blueprints')
  blueprints() {
    return this.bank.blueprints();
  }

  @Roles(...BANK_READERS, Role.TEST_CENTRE_MANAGER)
  @Get('test-blueprints/:category')
  blueprint(@Param('category') category: string) {
    return this.bank.blueprint(category);
  }

  @Roles(...BLUEPRINT_EDITORS)
  @Put('test-blueprints/:category')
  saveBlueprint(@Param('category') category: string, @Body() dto: BlueprintDto, @CurrentUser() u: AuthUser) {
    return this.bank.saveBlueprint(category, dto, u);
  }

  @Roles(...BLUEPRINT_EDITORS)
  @Delete('test-blueprints/:category')
  deleteBlueprint(@Param('category') category: string) {
    return this.bank.deleteBlueprint(category);
  }
}
