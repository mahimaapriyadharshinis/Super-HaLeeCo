import { describe, it, expect, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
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
const { computeRealQuizReport } = await import('../src/eval/runRealQuizEval.js');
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

    const token = await auth.signToken({ sub: 'user-1', username: 'alice' });
    const decoded = await auth.verifyToken(token);
    expect(decoded.sub).toBe('user-1');
    expect(decoded.username).toBe('alice');
    expect(await auth.verifyToken(`${token}tampered`)).toBeNull();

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
    expect(mlReport.source).toBe('synthetic-sanity-check');
    expect(mlReport.splitStrategy).toBe('chronological-80-20');
    expect(mlReport.trained).toBe(true);
    expect(mlReport.metrics.rocAuc).toBeGreaterThan(0.65);

    const realDbInsufficient = await runMlEvaluation({ fromDb: true });
    expect(realDbInsufficient.trained).toBe(false);
    expect(realDbInsufficient.source).toBe('user-review-events');

    const prob = predictRetentionProbability(mlReport, events[2]);
    expect(prob).toBeGreaterThan(0);
    expect(prob).toBeLessThanOrEqual(1);

    const tooSmall = trainLogisticRegression(events);
    expect(tooSmall.trained).toBe(false);
  });

  it('aggregates failed coding attempts into struggle scores and computes human-graded quiz reports', async () => {
    const attempts = [
      { submissionId: 'a1', slug: 'coin-change', status: 'Wrong Answer', accepted: false },
      { submissionId: 'a2', slug: 'coin-change', status: 'Time Limit Exceeded', accepted: false },
      { submissionId: 'a3', slug: 'coin-change', status: 'Accepted', accepted: true },
      { submissionId: 'a4', slug: 'two-sum', status: 'Accepted', accepted: true },
    ];
    const problems = [
      { slug: 'coin-change', title: 'Coin Change', tags: ['Dynamic Programming'] },
      { slug: 'two-sum', title: 'Two Sum', tags: ['Array'] },
    ];
    const analysis = analyzeMistakes([], attempts, problems);
    expect(analysis.codingAttempts.totalAttempts).toBe(4);
    expect(analysis.codingAttempts.failedAttempts).toBe(2);
    expect(analysis.codingAttempts.topStruggledProblems[0].slug).toBe('coin-change');
    expect(analysis.codingAttempts.struggleByTopic[0].topic).toBe('Dynamic Programming');

    expect(computeRealQuizReport([{ singlePassCorrect: null, verifiedCorrect: null }]).ready).toBe(false);
    const report = computeRealQuizReport([
      { singlePassCorrect: true, verifiedCorrect: true },
      { singlePassCorrect: false, verifiedCorrect: true },
      { singlePassCorrect: false, verifiedCorrect: false },
      { singlePassCorrect: true, verifiedCorrect: true },
    ]);
    expect(report.ready).toBe(true);
    expect(report.gradedCount).toBe(4);
    expect(report.singlePassErrorRatePct).toBe(50);
    expect(report.verifiedErrorRatePct).toBe(25);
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

  it('encrypts stored LeetCode credentials at rest and hardens tokens, cookies, and headers', async () => {
    const enc = auth.encryptSecret('my_secret_session_cookie');
    expect(enc.startsWith('enc:v1:')).toBe(true);
    expect(auth.decryptSecret(enc)).toBe('my_secret_session_cookie');
    expect(auth.decryptSecret(`${enc}tampered`)).toBeNull();
    expect(auth.decryptSecret('legacy-plaintext-cookie')).toBe('legacy-plaintext-cookie');

    const user = await store.createUser({
      username: 'secuser',
      passwordHash: auth.hashPassword('strongpassword99'),
    });
    await store.setUserLeetCodeCreds(user.id, 'lc_sess_val', 'lc_csrf_val');
    const rawRow = db.db
      .prepare('SELECT leetcode_session, leetcode_csrftoken FROM users WHERE id = ?')
      .get(user.id);
    expect(rawRow.leetcode_session.startsWith('enc:v1:')).toBe(true);
    expect(rawRow.leetcode_session).not.toContain('lc_sess_val');
    const loaded = await store.findUserById(user.id);
    expect(loaded.leetcodeSession).toBe('lc_sess_val');
    expect(loaded.leetcodeCsrfToken).toBe('lc_csrf_val');

    expect(() => auth.hashPassword('x'.repeat(300))).toThrow();
    expect(auth.parseCookies({ headers: { cookie: 'bad=%E0%A4%A; ok=yes' } })).toEqual({
      bad: '%E0%A4%A',
      ok: 'yes',
    });

    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: user.id })).toString('base64url');
    expect(await auth.verifyToken(`${algNoneHeader}.${body}.`)).toBeNull();

    const { app } = await import('../src/index.js');
    function invokeApp(method, url) {
      return new Promise((resolve) => {
        const req = Object.assign(new EventEmitter(), {
          method,
          url,
          originalUrl: url,
          headers: { host: 'localhost' },
          socket: { remoteAddress: '127.0.0.1' },
          connection: { remoteAddress: '127.0.0.1' },
        });
        const headers = {};
        let body = '';
        const res = {
          statusCode: 200,
          headersSent: false,
          locals: {},
          setHeader: (k, v) => {
            headers[k.toLowerCase()] = v;
          },
          getHeader: (k) => headers[k.toLowerCase()],
          removeHeader: (k) => {
            delete headers[k.toLowerCase()];
          },
          getHeaders: () => headers,
          hasHeader: (k) => Object.prototype.hasOwnProperty.call(headers, k.toLowerCase()),
          writeHead: (code, hdrs = {}) => {
            res.statusCode = code;
            for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
          },
          write: (chunk) => {
            body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
          },
          end: (chunk) => {
            if (chunk) res.write(chunk);
            res.headersSent = true;
            resolve({ status: res.statusCode, headers, body });
          },
        };
        app(req, res);
      });
    }

    const healthRes = await invokeApp('GET', '/healthz');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['x-frame-options']).toBe('DENY');
    expect(healthRes.headers['x-powered-by']).toBeUndefined();
    expect(healthRes.headers['content-security-policy']).toContain("object-src 'none'");

    const demoRes = await invokeApp('GET', '/api/demo-deck');
    expect(demoRes.status).toBe(403);

    process.env.REMINDER_SECRET = 'top-secret-reminder-key';
    try {
      const unauthRem = await invokeApp('POST', '/api/reminder/send');
      expect(unauthRem.status).toBe(401);
    } finally {
      delete process.env.REMINDER_SECRET;
    }
  }, 30000);

  it('enables PostgreSQL Row Level Security and revokes PostgREST roles for every schema table', async () => {
    const fs = await import('node:fs');
    const { PG_SCHEMA_TABLES, buildPgRlsLockdownSql } = await import('../src/dbPostgres.js');
    const src = fs.readFileSync(new URL('../src/dbPostgres.js', import.meta.url), 'utf8');
    const createdTables = [...src.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/g)].map(
      (m) => m[1]
    );

    expect(createdTables.length).toBeGreaterThan(0);
    expect(new Set(PG_SCHEMA_TABLES)).toEqual(new Set(createdTables));

    const lockdownSql = buildPgRlsLockdownSql();
    for (const table of createdTables) {
      expect(lockdownSql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
    }
    expect(lockdownSql).toContain('FROM anon');
    expect(lockdownSql).toContain('FROM authenticated');
    expect(lockdownSql).not.toMatch(/FORCE ROW LEVEL SECURITY/i);
    expect(lockdownSql).not.toMatch(/CREATE POLICY/i);
  });

  it('encrypts BullMQ job secrets, validates problem slugs/IDs, and enforces DEMO_MODE state guards', async () => {
    const { encryptJobPayload, decryptJobPayload } = await import('../src/queue.js');
    const { buildPgSslConfig } = await import('../src/dbPostgres.js');
    const { importPublicProblem } = await import('../src/importProblem.js');

    const encrypted = encryptJobPayload({
      apiKey: 'AIzaSecretKey123',
      credentials: { session: 'lc_sess_secret', csrfToken: 'lc_csrf_secret' },
      persist: true,
    });
    expect(encrypted.apiKey.startsWith('enc:v1:')).toBe(true);
    expect(encrypted.apiKey).not.toContain('AIzaSecretKey123');
    expect(encrypted.credentials.session.startsWith('enc:v1:')).toBe(true);
    expect(encrypted.credentials.session).not.toContain('lc_sess_secret');
    expect(encrypted.credentials.csrfToken.startsWith('enc:v1:')).toBe(true);

    const decrypted = decryptJobPayload(encrypted);
    expect(decrypted).toEqual({
      apiKey: 'AIzaSecretKey123',
      credentials: { session: 'lc_sess_secret', csrfToken: 'lc_csrf_secret' },
      persist: true,
    });

    process.env.PG_SSL_CA = '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----';
    try {
      const sslWithCa = buildPgSslConfig('postgres://user:pass@aws-0.pooler.supabase.com:5432/postgres');
      expect(sslWithCa.rejectUnauthorized).toBe(true);
      expect(sslWithCa.ca).toContain('\nabc\n');
    } finally {
      delete process.env.PG_SSL_CA;
    }

    await expect(importPublicProblem('codeforces', '../etc:A')).rejects.toThrow(/Invalid Codeforces/);
    await expect(importPublicProblem('leetcode', '../../graphql')).rejects.toThrow(/Invalid LeetCode/);

    const { app } = await import('../src/index.js');
    function invoke(method, url) {
      return new Promise((resolve) => {
        const req = Object.assign(new EventEmitter(), {
          method,
          url,
          originalUrl: url,
          headers: { host: 'localhost' },
          socket: { remoteAddress: '127.0.0.1' },
          connection: { remoteAddress: '127.0.0.1' },
        });
        const res = {
          statusCode: 200,
          headersSent: false,
          locals: {},
          setHeader: () => {},
          getHeader: () => undefined,
          removeHeader: () => {},
          getHeaders: () => ({}),
          hasHeader: () => false,
          writeHead: (code) => {
            res.statusCode = code;
          },
          write: () => {},
          end: () => {
            res.headersSent = true;
            resolve(res.statusCode);
          },
        };
        app(req, res);
      });
    }

    const prevDemo = process.env.DEMO_MODE;
    const prevDbUrl = process.env.DATABASE_URL;
    try {
      delete process.env.DATABASE_URL;
      delete process.env.DEMO_MODE;
      expect(await invoke('GET', '/api/problems/..%2Fsecret')).toBe(400);

      process.env.DEMO_MODE = 'true';
      expect(await invoke('GET', '/api/problems')).toBe(401);
      expect(await invoke('DELETE', '/api/problems/two-sum')).toBe(401);
      expect(await invoke('GET', '/api/demo-deck')).toBe(200);
    } finally {
      if (prevDemo === undefined) delete process.env.DEMO_MODE;
      else process.env.DEMO_MODE = prevDemo;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
    }
  });
});
