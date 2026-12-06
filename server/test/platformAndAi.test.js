import { describe, it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';

delete process.env.DATABASE_URL;
delete process.env.REDIS_URL;
process.env.HALEECO_DB_PATH = path.join(
  os.tmpdir(),
  `haleeco-platform-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.NODE_ENV = 'test';

const db = await import('../src/db.js');
const store = await import('../src/store.js');
const auth = await import('../src/auth.js');
const { createRateLimiter } = await import('../src/middleware/rateLimit.js');
const { cacheSet, cacheGet, cacheInvalidatePrefix } = await import('../src/cache.js');
const { enqueueJob } = await import('../src/queue.js');
const { analyzeMistakes } = await import('../src/mistakeAnalysis.js');
const { trainLogisticRegression, predictRetentionProbability } = await import('../src/ml/retentionModel.js');
const { validateQuizStructure } = await import('../src/aiGenerate.js');
const { runQuizEvaluation } = await import('../src/eval/runQuizEval.js');
const { runMlEvaluation } = await import('../src/eval/runMlEval.js');

describe('Multi-user isolation, auth, caching, rate limits, queues, and AI/ML', () => {
  beforeEach(() => {
    db.db.exec(
      'DELETE FROM users; DELETE FROM problems; DELETE FROM daily_sets; DELETE FROM card_reviews; DELETE FROM activity; DELETE FROM app_meta; DELETE FROM review_events; DELETE FROM job_logs;'
    );
  });

  it('hashes passwords securely and signs/verifies JWT & extension tokens', async () => {
    const hash = auth.hashPassword('supersecret123');
    expect(auth.verifyPassword('supersecret123', hash)).toBe(true);
    expect(auth.verifyPassword('wrongpass', hash)).toBe(false);

    const token = auth.signToken({ sub: 'user-1', username: 'alice' });
    const decoded = auth.verifyToken(token);
    expect(decoded.sub).toBe('user-1');
    expect(decoded.username).toBe('alice');
    expect(auth.verifyToken(`${token}tampered`)).toBeNull();

    const ext = auth.generateExtensionToken();
    expect(ext.startsWith('hlc_')).toBe(true);
    const u = await store.createUser({ username: 'alice', email: 'a@test.com', passwordHash: hash });
    await store.setUserExtensionTokenHash(u.id, auth.hashExtensionToken(ext));
    const found = await store.findUserByExtensionTokenHash(auth.hashExtensionToken(ext));
    expect(found?.id).toBe(u.id);
  });

  it('isolates problems and activity completely between different users', async () => {
    const alice = await store.createUser({
      username: 'alice',
      passwordHash: auth.hashPassword('password123'),
    });
    const bob = await store.createUser({
      username: 'bob',
      passwordHash: auth.hashPassword('password123'),
    });

    await store.upsertProblem(
      {
        slug: 'two-sum',
        title: 'Two Sum',
        difficulty: 'Easy',
        tags: JSON.stringify(['Array']),
        contentHtml: '<p>sum</p>',
        code: 'print(1)',
        lang: 'python3',
      },
      alice.id
    );

    expect((await store.listProblems({}, alice.id)).map((p) => p.slug)).toEqual(['two-sum']);
    expect(await store.listProblems({}, bob.id)).toEqual([]);
  });

  it('caches entries with prefix invalidation and enforces rate limits', async () => {
    await cacheSet('problems:u1:all', [{ slug: 'two-sum' }], 60);
    expect(await cacheGet('problems:u1:all')).toEqual([{ slug: 'two-sum' }]);
    await cacheInvalidatePrefix('problems:u1');
    expect(await cacheGet('problems:u1:all')).toBeNull();

    const limiter = createRateLimiter({
      name: `test-${Date.now()}`,
      windowMs: 10000,
      max: 2,
      keyFn: () => 'client-1',
    });

    const runReq = () =>
      new Promise((resolve) => {
        const headers = {};
        let status = 200;
        const res = {
          setHeader: (k, v) => {
            headers[k] = v;
          },
          status: (s) => {
            status = s;
            return res;
          },
          json: (body) => resolve({ status, headers, body }),
        };
        limiter({ ip: '1.2.3.4' }, res, () => resolve({ status: 200, headers }));
      });

    expect((await runReq()).status).toBe(200);
    expect((await runReq()).status).toBe(200);
    const third = await runReq();
    expect(third.status).toBe(429);
    expect(third.headers['Retry-After']).toBeDefined();
  });

  it('queues background jobs and tracks status in job_logs', async () => {
    const enqueued = await enqueueJob('unknown-test-job', 'u1', {});
    expect(enqueued.jobId).toBeTruthy();
    await new Promise((r) => setTimeout(r, 40));
    const record = await store.getJobRecord(enqueued.jobId, 'u1');
    expect(record?.status).toBe('failed');
    expect(record?.error).toMatch(/unknown job type/i);
  });

  it('aggregates mistake patterns, evaluates hint impact, and trains 7-day retention ML', async () => {
    const events = [
      { slug: 'a', topic: 'Binary Search', difficulty: 'Medium', correct: false, errorCategory: 'edge-cases', hintUsed: false, repsBefore: 0, intervalBefore: 0, easeBefore: 2.5, daysSinceLast: 5, pastAccuracy: 0.2 },
      { slug: 'b', topic: 'Binary Search', difficulty: 'Medium', correct: false, errorCategory: 'edge-cases', hintUsed: false, repsBefore: 1, intervalBefore: 1, easeBefore: 2.3, daysSinceLast: 6, pastAccuracy: 0.3 },
      { slug: 'c', topic: 'Binary Search', difficulty: 'Easy', correct: true, errorCategory: 'none', hintUsed: true, repsBefore: 2, intervalBefore: 6, easeBefore: 2.5, daysSinceLast: 2, pastAccuracy: 0.8 },
    ];
    const analysis = analyzeMistakes(events);
    expect(analysis.patterns[0].topic).toBe('Binary Search');
    expect(analysis.patterns[0].errorCategory).toBe('edge-cases');
    expect(analysis.hintEvaluation.delta).toBe(1);

    const mlReport = await runMlEvaluation();
    expect(mlReport.trained).toBe(true);
    expect(mlReport.metrics.rocAuc).toBeGreaterThan(0.65);

    const prob = predictRetentionProbability(mlReport, events[2]);
    expect(prob).toBeGreaterThan(0);
    expect(prob).toBeLessThanOrEqual(1);

    const tooSmall = trainLogisticRegression(events);
    expect(tooSmall.trained).toBe(false);
  });

  it('validates MCQ quiz structure and verifies 2-step reduces errors on 100-question eval', async () => {
    expect(
      validateQuizStructure({
        question: 'Why does binary search terminate?',
        options: ['A', 'A', 'C', 'D'],
        correctIndex: 0,
        explanation: 'Loop shrinks.',
      }).valid
    ).toBe(false);

    const report = await runQuizEvaluation({ limit: 100 });
    expect(report.totalQuestions).toBe(100);
    expect(report.twoStepErrorRatePct).toBeLessThan(report.singlePassErrorRatePct);
  });
});
