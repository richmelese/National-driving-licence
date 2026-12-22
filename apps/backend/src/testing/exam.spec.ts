import { ProctorViolationType, Role, WrittenTestStatus } from '@prisma/client';
import { scorePracticalSheet } from '@dms/shared';
import { allocateEqually, countsFromPercentages, equalQuota, grade, nextCode, rebalanceWithout, violationOutcome, withPercentages } from './exam-rules';
import { localize, missingLanguages, translationComplete } from './question-pool';
import { TestingService } from './testing.service';

const supervisor = { id: 'inv-1', role: Role.INVIGILATOR, roles: [Role.INVIGILATOR] } as any;

function session(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'ws-1',
    driverId: 'd-1',
    category: 'B2',
    questionIds: ['q1', 'q2'],
    answers: [],
    score: null,
    passed: null,
    examinerId: 'inv-1',
    testCentre: 'AA Test Centre',
    startedAt: new Date(Date.now() - 10 * 60_000),
    submittedAt: null,
    testResultId: null,
    status: WrittenTestStatus.IN_PROGRESS,
    language: 'en',
    durationMinutes: 45,
    expiresAt: new Date(Date.now() + 35 * 60_000),
    passMark: 80,
    cameraRequired: true,
    maxViolations: 3,
    violationCount: 0,
    topicBreakdown: null,
    endReason: null,
    ...over,
  };
}

const questions = [
  { id: 'q1', topic: 'ROAD_SIGNS', points: 1, text: 'Which sign means stop?', textAm: null, options: ['Stop', 'Go', 'Yield', 'Park'], optionImages: [], optionLayout: 'LIST', explanation: 'SECRET-EXPLANATION-1', translations: null, imageUrl: null, correctIndex: 0, code: 'Q-SIGNS-001' },
  { id: 'q2', topic: 'TRAFFIC_RULES', points: 2, text: 'Who has priority?', textAm: null, options: ['Right', 'Left', 'Fastest'], optionImages: ['', '', ''], optionLayout: 'LIST', explanation: 'SECRET-EXPLANATION-2', translations: null, imageUrl: null, correctIndex: 2, code: 'Q-RULES-001' },
];

function fakePrisma(s: ReturnType<typeof session>) {
  const state = { session: s, violations: [] as any[] };
  const prisma: any = {
    writtenTestSession: {
      findUnique: jest.fn(async () => ({ ...state.session })),
      findMany: jest.fn(async () => []),
      update: jest.fn(async ({ data }: any) => {
        if (data.violationCount?.increment) state.session.violationCount += data.violationCount.increment;
        return { ...state.session };
      }),
    },
    writtenTestViolation: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: any) => state.violations.push(data)),
    },
    writtenTestAnswer: { findMany: jest.fn(async () => []) },
    driver: { findUnique: jest.fn(async () => ({ ndin: 'ET-1', fullName: 'Candidate One', fullNameAm: null })) },
    // Returns full rows on purpose (correct answers included): the view must not pass them on.
    question: { findMany: jest.fn(async () => questions) },
    testBooking: { findFirst: jest.fn(async () => null) },
    testResult: { count: jest.fn(async () => 0) },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  return { prisma, state };
}

function service(prisma: any) {
  return new TestingService(prisma, {} as any, { sms: jest.fn() } as any);
}

describe('exam rules: grading', () => {
  it('scores by points, per topic, against the pass mark', () => {
    const g = grade(
      [
        { questionId: 'a', topic: 'ROAD_SIGNS', correctIndex: 0, points: 1, selected: 0 },
        { questionId: 'b', topic: 'ROAD_SIGNS', correctIndex: 1, points: 1, selected: 2 },
        { questionId: 'c', topic: 'TRAFFIC_RULES', correctIndex: 3, points: 2, selected: 3 },
        { questionId: 'd', topic: 'TRAFFIC_RULES', correctIndex: 0, points: 1, selected: null },
      ],
      60,
    );
    expect(g.correct).toBe(2);
    expect(g.total).toBe(4);
    expect(g.score).toBe(60); // 3 of 5 points
    expect(g.passed).toBe(true);
    expect(g.right).toEqual([true, false, true, false]);
    expect(g.topicBreakdown).toEqual({ ROAD_SIGNS: { total: 2, correct: 1, points: 2, earned: 1 }, TRAFFIC_RULES: { total: 2, correct: 1, points: 3, earned: 2 } });
    expect(grade([{ questionId: 'a', topic: 'X', correctIndex: 0, points: 1, selected: -1 }], 80)).toMatchObject({ score: 0, passed: false });
  });

  it('fails a practical grading sheet with a critical fault whatever the score', () => {
    const crit = [{ points: 10, maxPoints: 10 }, { points: 9, maxPoints: 10 }];
    expect(scorePracticalSheet(crit, [])).toEqual({ score: 95, passed: true, criticalFault: false });
    expect(scorePracticalSheet(crit, ['COLLISION'])).toEqual({ score: 95, passed: false, criticalFault: true });
    expect(scorePracticalSheet([{ points: 6, maxPoints: 10 }], [])).toMatchObject({ score: 60, passed: false });
  });
});

describe('exam rules: topic quotas', () => {
  it('splits 100 % and test lengths exactly', () => {
    expect(allocateEqually(3)).toEqual([34, 33, 33]);
    expect(countsFromPercentages([50, 30, 20], 25)).toEqual([13, 7, 5]);
    expect(countsFromPercentages([34, 33, 33], 40).reduce((a, b) => a + b, 0)).toBe(40);
    expect(equalQuota(['A', 'B', 'C', 'D'], 30)).toEqual([
      { topic: 'A', count: 8, percentage: 25 },
      { topic: 'B', count: 8, percentage: 25 },
      { topic: 'C', count: 7, percentage: 25 },
      { topic: 'D', count: 7, percentage: 25 },
    ]);
    expect(withPercentages([{ topic: 'A', count: 1 }, { topic: 'B', count: 2 }]).map((t) => t.percentage)).toEqual([33, 67]);
  });

  it('rebalances a blueprint when a topic leaves, keeping the test length', () => {
    const r = rebalanceWithout(
      [
        { topic: 'ROAD_SIGNS', count: 10 },
        { topic: 'TRAFFIC_RULES', count: 6 },
        { topic: 'FIRST_AID', count: 4 },
      ],
      'FIRST_AID',
    );
    expect(r.map((t) => t.topic)).toEqual(['ROAD_SIGNS', 'TRAFFIC_RULES']);
    expect(r.reduce((a, t) => a + t.count, 0)).toBe(20);
    expect(r.reduce((a, t) => a + t.percentage, 0)).toBe(100);
    expect(r[0].count).toBeGreaterThan(r[1].count);
    expect(rebalanceWithout([{ topic: 'A', count: 5 }], 'A')).toEqual([]);
    expect(rebalanceWithout([{ topic: 'A', count: 5 }], 'Z')).toEqual([{ topic: 'A', count: 5, percentage: 100 }]);
  });

  it('numbers question codes per topic prefix', () => {
    expect(nextCode('SIGNS', ['Q-SIGNS-001', 'Q-SIGNS-007', 'Q-SIGNS-IMG-099', null, 'Q-RULES-050'])).toBe('Q-SIGNS-008');
    expect(nextCode('AID', [])).toBe('Q-AID-001');
  });

  it('lets image options go without text but still needs every language', () => {
    const master = { options: ['', '', 'None of the above'], optionImages: ['/signs/a.svg', '/signs/b.svg', ''], explanation: 'Because' };
    expect(translationComplete({ text: 'x', options: ['', '', 'y'], explanation: 'z' }, master)).toBe(true);
    expect(translationComplete({ text: 'x', options: ['', '', ''], explanation: 'z' }, master)).toBe(false);
    expect(translationComplete({ text: 'x', options: ['', '', 'y'] }, master)).toBe(false);
    expect(missingLanguages({ ...master, translations: { am: { text: 'x', options: ['', '', 'y'], explanation: 'z' } } })).toEqual(['om', 'aa', 'so', 'ti']);
    expect(localize({ text: 'q', textAm: null, ...master, translations: null }, 'om')).toBeNull();
  });
});

describe('CBT kiosk (TestingService)', () => {
  it('never sends the correct answer or the explanation to the kiosk', async () => {
    const { prisma } = fakePrisma(session());
    const view = await service(prisma).sessionView('ws-1', supervisor);
    const json = JSON.stringify(view);
    expect(json).not.toContain('correctIndex');
    expect(json).not.toContain('SECRET-EXPLANATION');
    expect(view.questions).toHaveLength(2);
    for (const q of view.questions) expect(Object.keys(q).sort()).toEqual(['id', 'imageUrl', 'number', 'optionImages', 'optionLayout', 'options', 'points', 'text', 'textAm', 'texts', 'topic'].sort());
    // Options are shuffled per session but still the same set.
    expect([...view.questions[0].options].sort()).toEqual(['Go', 'Park', 'Stop', 'Yield']);
    expect(view.answers).toEqual([-1, -1]);
    expect(view.score).toBeNull();
    expect(view.attemptNumber).toBe(1);
    expect(view.endCode).toBeNull();
  });

  it('submits automatically when the violation limit is reached', async () => {
    const { prisma, state } = fakePrisma(session({ maxViolations: 2 }));
    const svc = service(prisma);
    const finalize = jest.spyOn(svc, 'finalize').mockResolvedValue({ status: WrittenTestStatus.TERMINATED } as any);
    const first = await svc.recordViolation('ws-1', { type: ProctorViolationType.TAB_HIDDEN }, supervisor);
    expect(first).toMatchObject({ recorded: true, violationCount: 1, remaining: 1, terminate: false });
    expect(finalize).not.toHaveBeenCalled();
    const second = await svc.recordViolation('ws-1', { type: ProctorViolationType.PHONE_DETECTED, detail: 'cell phone 71%' }, supervisor);
    expect(second).toMatchObject({ recorded: true, status: WrittenTestStatus.TERMINATED, violationCount: 2, terminate: true });
    expect(finalize).toHaveBeenCalledWith('ws-1', WrittenTestStatus.TERMINATED, expect.stringContaining('violation limit'));
    expect(state.violations.map((v) => v.type)).toEqual(['TAB_HIDDEN', 'PHONE_DETECTED']);
    expect(violationOutcome(5, 5)).toMatchObject({ terminate: true, remaining: 0 });
  });

  it('ignores camera-off when the session does not require the camera', async () => {
    const { prisma, state } = fakePrisma(session({ cameraRequired: false }));
    const r = await service(prisma).recordViolation('ws-1', { type: ProctorViolationType.CAMERA_OFF }, supervisor);
    expect(r).toMatchObject({ recorded: false });
    expect(state.violations).toHaveLength(0);
  });

  it('refuses violations and answers from someone other than the supervisor', async () => {
    const { prisma } = fakePrisma(session());
    const other = { id: 'inv-2', role: Role.INVIGILATOR, roles: [Role.INVIGILATOR] } as any;
    await expect(service(prisma).recordViolation('ws-1', { type: ProctorViolationType.TAB_HIDDEN }, other)).rejects.toThrow('supervising');
    await expect(service(prisma).saveAnswer('ws-1', { questionId: 'q1', answer: 0 }, other)).rejects.toThrow('supervising');
  });

  it('expiry sweep closes only sessions past their deadline (plus grace)', async () => {
    const { prisma } = fakePrisma(session());
    prisma.writtenTestSession.findMany = jest.fn(async () => [{ id: 'old-1' }, { id: 'old-2' }]);
    const svc = service(prisma);
    const finalize = jest.spyOn(svc, 'finalize').mockImplementation(async (id: string) => (id === 'old-2' ? null : ({ status: 'TIMED_OUT' } as any)));
    const r = await svc.sweepExpired();
    const where = prisma.writtenTestSession.findMany.mock.calls[0][0].where;
    expect(where.status).toBe(WrittenTestStatus.IN_PROGRESS);
    expect(where.expiresAt.lt.getTime()).toBeLessThan(Date.now() - 29_000);
    expect(finalize).toHaveBeenCalledWith('old-1', WrittenTestStatus.TIMED_OUT, expect.any(String));
    // old-2 had been closed concurrently (finalize returned null): not counted.
    expect(r).toEqual({ swept: 1, sessionIds: ['old-1'] });
  });

  it('grades an expired session when the kiosk reloads it', async () => {
    const { prisma } = fakePrisma(session({ expiresAt: new Date(Date.now() - 5 * 60_000) }));
    const svc = service(prisma);
    const finalize = jest.spyOn(svc, 'finalize').mockResolvedValue({} as any);
    await svc.sessionView('ws-1', supervisor);
    expect(finalize).toHaveBeenCalledWith('ws-1', WrittenTestStatus.TIMED_OUT, 'Time limit reached');
  });
});
