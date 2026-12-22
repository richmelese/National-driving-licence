import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ProctorViolationType, Role } from '@prisma/client';
import { LICENCE_CATEGORIES, LicenceCategory } from '@dms/shared';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { AssessmentsController, AssessmentsService } from './assessments';
import { LicencesModule } from '../licences/licences.module';
import { QuestionBankController, QuestionBankService } from './question-bank';
import { QuestionTopicsController, QuestionTopicsService } from './question-topics';
import { TestCentreController, TestCentreService } from './test-centre';
import { TestingService } from './testing.service';

export { TestingService } from './testing.service';

class StartTestDto {
  @IsString() driverId!: string;
  @IsIn(LICENCE_CATEGORIES) category!: LicenceCategory;
  @IsOptional() @IsString() testCentre?: string;
}

class SubmitTestDto {
  /** Optional: all answers as displayed positions (-1 = none). Without it the autosaved answers are graded. */
  @IsOptional() @IsArray() @Type(() => Number) @IsInt({ each: true }) @Min(-1, { each: true }) @Max(5, { each: true }) answers?: number[];
}

class SaveAnswerDto {
  @IsString() questionId!: string;
  /** Displayed position of the chosen option; null or -1 clears the answer; omit to change only the flag. */
  @IsOptional() @ValidateIf((o) => o.answer !== null) @Type(() => Number) @IsInt() @Min(-1) @Max(5) answer?: number | null;
  @IsOptional() @IsBoolean() flagged?: boolean;
}

class ViolationDto {
  @IsIn(Object.values(ProctorViolationType)) type!: ProctorViolationType;
  @IsOptional() @IsString() @MaxLength(300) detail?: string;
}

@ApiTags('testing')
@ApiBearerAuth()
@Controller()
export class TestingController {
  constructor(private readonly testing: TestingService) {}

  @Roles(Role.EXAMINER, Role.INVIGILATOR, Role.TEST_CENTRE_MANAGER, Role.LICENSING_OFFICER, Role.MOL_REVIEWER)
  @Get('written-tests')
  sessions(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    return this.testing.sessions(u, { driverId: q.driverId, status: q.status, category: q.category, q: q.q, page: q.page, limit: q.limit, paged: q.paged });
  }

  /** Walk-in CBT started by a licensed examiner (compatibility). Scheduled tests: POST /test-bookings/:id/start-cbt (invigilator). */
  @Roles(Role.EXAMINER)
  @Post('written-tests')
  start(@Body() dto: StartTestDto, @CurrentUser() u: AuthUser) {
    return this.testing.start(dto, u);
  }

  /** Ministry administrators: close every expired session now (the sweep also runs every minute). */
  @Roles(Role.MOL_ADMIN)
  @Post('written-tests/sweep')
  sweep() {
    return this.testing.sweepExpired();
  }

  @Roles(Role.EXAMINER, Role.INVIGILATOR)
  @Get('written-tests/:id')
  session(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.testing.sessionView(id, u);
  }

  /** Kiosk autosave: one answer and/or the flag for review. */
  @Roles(Role.EXAMINER, Role.INVIGILATOR)
  @Post('written-tests/:id/answer')
  answer(@Param('id') id: string, @Body() dto: SaveAnswerDto, @CurrentUser() u: AuthUser) {
    return this.testing.saveAnswer(id, dto, u);
  }

  /** Kiosk proctoring: fullscreen exit, tab or blur, phone, face absent, camera off… */
  @Roles(Role.EXAMINER, Role.INVIGILATOR)
  @Post('written-tests/:id/violation')
  violation(@Param('id') id: string, @Body() dto: ViolationDto, @CurrentUser() u: AuthUser) {
    return this.testing.recordViolation(id, dto, u);
  }

  @Roles(Role.EXAMINER, Role.INVIGILATOR)
  @Post('written-tests/:id/submit')
  submit(@Param('id') id: string, @Body() dto: SubmitTestDto, @CurrentUser() u: AuthUser) {
    return this.testing.submit(id, dto.answers, u);
  }

  @Roles(Role.EXAMINER, Role.INVIGILATOR, Role.TEST_CENTRE_MANAGER, Role.LICENSING_OFFICER, Role.MOL_REVIEWER, Role.LICENSING_SUPERVISOR)
  @Get('written-tests/:id/scorecard')
  scorecard(@Param('id') id: string, @CurrentUser() u: AuthUser, @Query('lang') lang?: string) {
    return this.testing.scorecard(id, u, lang);
  }
}

@Module({
  imports: [LicencesModule],
  controllers: [TestingController, QuestionBankController, QuestionTopicsController, TestCentreController, AssessmentsController],
  providers: [TestingService, QuestionBankService, QuestionTopicsService, TestCentreService, AssessmentsService],
  exports: [TestingService],
})
export class TestingModule {}
