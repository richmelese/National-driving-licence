import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { AuditService } from '../common/audit';
import { PrismaService } from '../prisma/prisma.service';
import { rebalanceWithout } from './exam-rules';
import { blueprintCoverage, blueprintTopics, TEST_LANGUAGES } from './question-pool';

const CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const PREFIX = /^[A-Z0-9]{2,12}$/;
export const TOPIC_COLORS = ['sky', 'violet', 'amber', 'rose', 'emerald', 'slate', 'teal', 'orange'] as const;

class TopicDto {
  @IsString() @Matches(CODE, { message: 'code must be 2–40 capital letters, digits or _ and start with a letter' }) code!: string;
  /** Prefix of question codes (Q-<prefix>-001); defaults to the code without underscores. */
  @IsOptional() @IsString() @Matches(PREFIX, { message: 'codePrefix must be 2–12 capital letters or digits' }) codePrefix?: string;
  /** { en, am, om, aa, so, ti } — English required. */
  @IsObject() name!: Record<string, string>;
  @IsOptional() @IsObject() description?: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsIn(TOPIC_COLORS) color?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(999) order?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

class UpdateTopicDto {
  @IsOptional() @IsObject() name?: Record<string, string>;
  @IsOptional() @IsObject() description?: Record<string, string> | null;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsIn(TOPIC_COLORS) color?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(999) order?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Keeps only the six national languages, trimmed; English is required for names. */
function cleanText(v: Record<string, string> | null | undefined, requireEnglish: boolean): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  const out: Record<string, string> = {};
  for (const l of TEST_LANGUAGES) if (typeof v[l] === 'string' && v[l].trim()) out[l] = v[l].trim().slice(0, 300);
  if (requireEnglish && !out.en) throw new BadRequestException('The English name is required');
  return out;
}

/**
 * Managed exam topics (W10.4). Question reviewers and master-data managers maintain them; a topic
 * with questions cannot be deleted (deactivate it instead). When a topic leaves (deactivated or
 * deleted) every blueprint using it is rebalanced: its questions are spread over the remaining
 * topics so the test keeps its length.
 */
@Injectable()
export class QuestionTopicsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(includeInactive = true) {
    const [topics, counts] = await Promise.all([
      this.prisma.questionTopic.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ order: 'asc' }, { code: 'asc' }] }),
      this.prisma.question.groupBy({ by: ['topic', 'status'], _count: { _all: true } }),
    ]);
    return topics.map((t) => {
      const byStatus: Record<string, number> = {};
      for (const c of counts.filter((x) => x.topic === t.code)) byStatus[c.status] = c._count._all;
      return { ...t, byStatus, questions: Object.values(byStatus).reduce((a, b) => a + b, 0) };
    });
  }

  async get(code: string) {
    const t = await this.prisma.questionTopic.findUnique({ where: { code } });
    if (!t) throw new NotFoundException(`Unknown topic ${code}`);
    return t;
  }

  /** Throws unless the topic exists and is active (questions and blueprints use active topics only). */
  async assertUsable(code: string) {
    const t = await this.prisma.questionTopic.findUnique({ where: { code } });
    if (!t) throw new BadRequestException(`Unknown topic ${code}; a reviewer or master-data manager must create it first`);
    if (!t.active) throw new BadRequestException(`Topic ${code} is inactive`);
    return t;
  }

  async create(dto: TopicDto, actor: AuthUser) {
    const code = dto.code.trim().toUpperCase();
    const codePrefix = (dto.codePrefix ?? code.replace(/_/g, '').slice(0, 12)).toUpperCase();
    if (await this.prisma.questionTopic.findUnique({ where: { code } })) throw new ConflictException(`Topic ${code} already exists`);
    if (await this.prisma.questionTopic.findUnique({ where: { codePrefix } })) throw new ConflictException(`Question-code prefix ${codePrefix} is already used by another topic`);
    const t = await this.prisma.questionTopic.create({
      data: {
        code,
        codePrefix,
        name: cleanText(dto.name, true)!,
        description: cleanText(dto.description, false),
        icon: dto.icon || null,
        color: dto.color || null,
        order: dto.order ?? 0,
        active: dto.active ?? true,
      },
    });
    await this.audit.log({ actor, action: 'QUESTION_TOPIC_CREATED', entity: 'QuestionTopic', entityId: code });
    // A new topic has no approved questions yet, so it is not added to blueprints automatically:
    // that would leave every blueprint unsatisfiable. Add it in the quota editor once questions are approved.
    return t;
  }

  async update(code: string, dto: UpdateTopicDto, actor: AuthUser) {
    const t = await this.get(code);
    const updated = await this.prisma.questionTopic.update({
      where: { code },
      data: {
        name: dto.name ? cleanText(dto.name, true) : undefined,
        description: dto.description === null ? Prisma.DbNull : cleanText(dto.description, false),
        icon: dto.icon,
        color: dto.color,
        order: dto.order,
        active: dto.active,
      },
    });
    let rebalanced: Awaited<ReturnType<QuestionTopicsService['removeFromBlueprints']>> = [];
    if (t.active && dto.active === false) rebalanced = await this.removeFromBlueprints(code);
    if (dto.active !== undefined && dto.active !== t.active) {
      await this.audit.log({ actor, action: dto.active ? 'QUESTION_TOPIC_ACTIVATED' : 'QUESTION_TOPIC_DEACTIVATED', entity: 'QuestionTopic', entityId: code, details: { rebalanced } as unknown as Prisma.InputJsonValue });
    }
    return { ...updated, rebalanced };
  }

  async remove(code: string, actor: AuthUser) {
    await this.get(code);
    const n = await this.prisma.question.count({ where: { topic: code } });
    if (n > 0) throw new ConflictException(`Topic ${code} has ${n} question(s); move or delete them first, or deactivate the topic`);
    const rebalanced = await this.removeFromBlueprints(code);
    await this.prisma.questionTopic.delete({ where: { code } });
    await this.audit.log({ actor, action: 'QUESTION_TOPIC_DELETED', entity: 'QuestionTopic', entityId: code, details: { rebalanced } as unknown as Prisma.InputJsonValue });
    return { deleted: true, code, rebalanced };
  }

  /** Auto-rebalance: drops the topic from every blueprint, keeping each test's length; reports pool shortfalls. */
  private async removeFromBlueprints(code: string) {
    const out: { category: string; topics: { topic: string; count: number; percentage: number }[]; deleted: boolean; shortfalls: { topic: string; approved: number; required: number }[] }[] = [];
    for (const bp of await this.prisma.testBlueprint.findMany()) {
      const topics = blueprintTopics(bp.topics);
      if (!topics.some((t) => t.topic === code)) continue;
      const next = rebalanceWithout(topics, code);
      if (!next.length) {
        // The blueprint had only this topic: tests fall back to random drawing from the whole pool.
        await this.prisma.testBlueprint.delete({ where: { category: bp.category } });
        out.push({ category: bp.category, topics: [], deleted: true, shortfalls: [] });
        continue;
      }
      await this.prisma.testBlueprint.update({ where: { category: bp.category }, data: { topics: next as unknown as Prisma.InputJsonValue } });
      const cov = await blueprintCoverage(this.prisma, bp.category, next);
      out.push({ category: bp.category, topics: next, deleted: false, shortfalls: cov.filter((c) => !c.satisfied).map((c) => ({ topic: c.topic, approved: c.approved, required: c.required })) });
    }
    return out;
  }
}

const TOPIC_EDITORS = [Role.QUESTION_REVIEWER, Role.MASTER_DATA_MANAGER];
const TOPIC_READERS = [Role.QUESTION_AUTHOR, Role.QUESTION_REVIEWER, Role.MASTER_DATA_MANAGER, Role.MOL_REVIEWER, Role.TEST_CENTRE_MANAGER, Role.INVIGILATOR, Role.EXAMINER, Role.ANALYST];

@ApiTags('question-bank')
@ApiBearerAuth()
@Controller('question-topics')
export class QuestionTopicsController {
  constructor(private readonly topics: QuestionTopicsService) {}

  @Roles(...TOPIC_READERS)
  @Get()
  list(@Query('active') active?: string) {
    return this.topics.list(active !== '1');
  }

  @Roles(...TOPIC_EDITORS)
  @Post()
  create(@Body() dto: TopicDto, @CurrentUser() u: AuthUser) {
    return this.topics.create(dto, u);
  }

  @Roles(...TOPIC_EDITORS)
  @Patch(':code')
  update(@Param('code') code: string, @Body() dto: UpdateTopicDto, @CurrentUser() u: AuthUser) {
    return this.topics.update(code, dto, u);
  }

  @Roles(...TOPIC_EDITORS)
  @Delete(':code')
  remove(@Param('code') code: string, @CurrentUser() u: AuthUser) {
    return this.topics.remove(code, u);
  }
}
