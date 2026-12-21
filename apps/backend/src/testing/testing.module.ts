import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role, TestType } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory, WRITTEN_TEST_PASS_MARK } from '@dms/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { createHash, randomInt } from 'crypto';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { LicencesModule } from '../licences/licences.module';
import { LicencesService } from '../licences/licences.service';
import { PrismaService } from '../prisma/prisma.service';

/** ASSUMPTION: number of questions per test and time allowed; confirm with the national question bank owner. */
const QUESTIONS_PER_TEST = 20;
const MIN_QUESTIONS_PER_TEST = 10;
const TEST_MINUTES = 45;

class QuestionDto {
  @IsOptional() @IsIn(LICENCE_CATEGORIES) category?: LicenceCategory;
  @IsString() @MinLength(5) text!: string;
  @IsOptional() @IsString() textAm?: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @IsString({ each: true }) options!: string[];
  @Type(() => Number) @IsInt() @Min(0) correctIndex!: number;
}

class QuestionStatusDto {
  @IsBoolean() active!: boolean;
}

class StartTestDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
  @IsOptional() @IsString() testCentre?: string;
}

class SubmitTestDto {
  @IsArray() @Type(() => Number) @IsInt({ each: true }) @Min(-1, { each: true }) @Max(5, { each: true }) answers!: number[];
}

@Injectable()
export class TestingService {
  constructor(private readonly prisma: PrismaService, private readonly licences: LicencesService) {}

  questions(category?: string) {
    return this.prisma.question.findMany({ where: category ? { OR: [{ category }, { category: null }] } : undefined, orderBy: { createdAt: 'desc' } });
  }

  addQuestion(dto: QuestionDto) {
    if (dto.correctIndex >= dto.options.length) throw new BadRequestException('correctIndex must point to one of the options');
    return this.prisma.question.create({ data: { ...dto, category: dto.category ?? null } });
  }

  setActive(id: string, active: boolean) {
    return this.prisma.question.update({ where: { id }, data: { active } });
  }

  /**
   * Per-session option order: deterministic (derived from session + question id) so it needs no storage,
   * but different for every candidate, so the position of the correct answer reveals nothing.
   * Returns displayed position → original option index.
   */
  static optionOrder(sessionId: string, questionId: string, n: number): number[] {
    const seed = createHash('sha256').update(`${sessionId}:${questionId}`).digest();
    const order = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) {
      const j = seed[i % seed.length] % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }

  /** Draws a random set of active questions for the category; the answers never leave the server. */
  async start(dto: StartTestDto, actor: AuthUser) {
    await this.licences.assertIndependentExaminer(actor);
    const driver = await this.prisma.driver.findUnique({ where: { id: dto.driverId } });
    if (!driver) throw new NotFoundException('Driver not found');
    const training = await this.prisma.trainingRecord.findFirst({ where: { driverId: driver.id, category: dto.category } });
    if (!training) throw new BadRequestException(`No training record for ${dto.category}; the written test follows training`);
    const open = await this.prisma.writtenTestSession.findFirst({ where: { driverId: driver.id, category: dto.category, submittedAt: null, startedAt: { gte: new Date(Date.now() - TEST_MINUTES * 60_000) } } });
    if (open) throw new BadRequestException('A written test for this category is already in progress');

    const pool = await this.prisma.question.findMany({ where: { active: true, OR: [{ category: dto.category }, { category: null }] }, select: { id: true } });
    if (pool.length < MIN_QUESTIONS_PER_TEST) throw new BadRequestException(`The question bank has only ${pool.length} active questions for ${dto.category}; at least ${MIN_QUESTIONS_PER_TEST} are needed`);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, QUESTIONS_PER_TEST).map((q) => q.id);
    const session = await this.prisma.writtenTestSession.create({ data: { driverId: driver.id, category: dto.category, questionIds: picked, answers: [], examinerId: actor.id, testCentre: dto.testCentre } });
    return this.sessionView(session.id);
  }

  async sessionView(id: string) {
    const s = await this.prisma.writtenTestSession.findUnique({ where: { id }, include: { driver: { select: { ndin: true, fullName: true } } } });
    if (!s) throw new NotFoundException('Test session not found');
    const qs = await this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: { id: true, text: true, textAm: true, options: true } });
    const ordered = s.questionIds
      .map((qid) => qs.find((q) => q.id === qid)!)
      .filter(Boolean)
      .map((q) => ({ ...q, options: TestingService.optionOrder(s.id, q.id, q.options.length).map((i) => q.options[i]) }));
    const deadline = new Date(s.startedAt.getTime() + TEST_MINUTES * 60_000);
    return { ...s, deadline, passMark: WRITTEN_TEST_PASS_MARK, questions: ordered };
  }

  /** Scores the test and records the result directly in the national database. */
  async submit(id: string, dto: SubmitTestDto, actor: AuthUser) {
    const s = await this.prisma.writtenTestSession.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Test session not found');
    if (s.submittedAt) throw new BadRequestException('This test has already been submitted');
    if (s.examinerId !== actor.id && actor.role !== Role.MOL_ADMIN) throw new ForbiddenException('Only the supervising examiner can submit this test');
    if (dto.answers.length !== s.questionIds.length) throw new BadRequestException(`Expected ${s.questionIds.length} answers`);
    const lateBy = Date.now() - (s.startedAt.getTime() + TEST_MINUTES * 60_000);
    const qs = await this.prisma.question.findMany({ where: { id: { in: s.questionIds } }, select: { id: true, correctIndex: true, options: true } });
    // Answers arrive as displayed positions; map them back to the stored option index.
    // Answers after the time limit (plus a one-minute grace) are not counted.
    const answers =
      lateBy > 60_000
        ? dto.answers.map(() => -1)
        : dto.answers.map((a, i) => {
            const q = qs.find((x) => x.id === s.questionIds[i]);
            if (!q || a < 0 || a >= q.options.length) return -1;
            return TestingService.optionOrder(s.id, q.id, q.options.length)[a];
          });
    const correct = s.questionIds.reduce((n, qid, i) => n + (qs.find((q) => q.id === qid)?.correctIndex === answers[i] ? 1 : 0), 0);
    const score = Math.round((correct / s.questionIds.length) * 100);
    const passed = score >= WRITTEN_TEST_PASS_MARK;
    const result = await this.prisma.testResult.create({
      data: { driverId: s.driverId, category: s.category, type: TestType.WRITTEN, score, passed, examinerId: s.examinerId, testCentre: s.testCentre, evidenceRef: `CBT:${s.id}` },
    });
    await this.prisma.writtenTestSession.update({ where: { id }, data: { answers, score, passed, submittedAt: new Date(), testResultId: result.id } });
    return { score, passed, correct, total: s.questionIds.length, passMark: WRITTEN_TEST_PASS_MARK, timedOut: lateBy > 60_000 };
  }

  sessions(driverId?: string) {
    return this.prisma.writtenTestSession.findMany({ where: { driverId }, include: { driver: { select: { ndin: true, fullName: true } } }, orderBy: { startedAt: 'desc' }, take: 100 });
  }
}

@ApiTags('testing')
@ApiBearerAuth()
@Controller()
export class TestingController {
  constructor(private readonly testing: TestingService) {}

  @Roles(Role.MOL_REVIEWER)
  @Get('question-bank')
  questions(@Query('category') category?: string) {
    return this.testing.questions(category);
  }

  @Roles(Role.MOL_REVIEWER)
  @Post('question-bank')
  add(@Body() dto: QuestionDto) {
    return this.testing.addQuestion(dto);
  }

  @Roles(Role.MOL_REVIEWER)
  @Patch('question-bank/:id')
  status(@Param('id') id: string, @Body() dto: QuestionStatusDto) {
    return this.testing.setActive(id, dto.active);
  }

  @Roles(Role.EXAMINER, Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get('written-tests')
  sessions(@Query('driverId') driverId?: string) {
    return this.testing.sessions(driverId);
  }

  @Roles(Role.EXAMINER)
  @Post('written-tests')
  start(@Body() dto: StartTestDto, @CurrentUser() u: AuthUser) {
    return this.testing.start(dto, u);
  }

  @Roles(Role.EXAMINER)
  @Get('written-tests/:id')
  session(@Param('id') id: string) {
    return this.testing.sessionView(id);
  }

  @Roles(Role.EXAMINER)
  @Post('written-tests/:id/submit')
  submit(@Param('id') id: string, @Body() dto: SubmitTestDto, @CurrentUser() u: AuthUser) {
    return this.testing.submit(id, dto, u);
  }
}

@Module({ imports: [LicencesModule], controllers: [TestingController], providers: [TestingService] })
export class TestingModule {}
