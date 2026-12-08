import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import * as store from './store.js';
import { DEFAULT_USER_ID } from './store.js';
import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  generateExtensionToken,
  hashExtensionToken,
  extractBearerOrCookie,
  setAuthCookie,
  clearAuthCookie,
} from './auth.js';
import {
  buildCompanySlugMap,
  listCompanyCatalog,
  fetchCompanyProblems,
} from './companyTagsClient.js';
import { runSync } from './sync.js';
import {
  searchPublicQuestions,
  fetchRandomPublicQuestion,
  fetchCurrentUsername,
  fetchRandomQuestionByTag,
  fetchPublicQuestion,
} from './leetcodeClient.js';
import {
  fetchRandomCodeforcesProblem,
  fetchRandomCodeforcesProblemByTopic,
} from './codeforcesClient.js';
import { fetchRandomHackerRankChallenge } from './hackerrankClient.js';
import { aiEnabled, generateSocraticHint } from './aiGenerate.js';
import { importPublicProblem } from './importProblem.js';
import { slugify } from './util.js';
import {
  startBrowserLogin,
  getLoginState,
  updateEnvFile,
  browserLoginSupported,
} from './browserLogin.js';
import { getTopicAnalysis, pickWeakTopic } from './analysis.js';
import {
  getTodaysDailySet,
  addMoreDailyCards,
  completeDailyCard,
  getOrGenerateQuiz,
  generateQuizForCards,
  answerQuizQuestion,
} from './daily.js';
import { runDailyReminder } from './reminderAgent.js';
import { logger, requestLogger, getMetricsSnapshot } from './logger.js';
import {
  cacheGet,
  cacheSet,
  cacheInvalidatePrefix,
  pingRedis,
  isRedisConfigured,
} from './cache.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { enqueueJob, getQueueMetrics, initQueueWorker } from './queue.js';
import { analyzeMistakes } from './mistakeAnalysis.js';
import { trainLogisticRegression, predictRetentionProbability } from './ml/retentionModel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const allowedExtensionIds = new Set(
  (process.env.ALLOWED_EXTENSION_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
const connectSrcOrigins = ["'self'", ...allowedOrigins];
if (process.env.RENDER_EXTERNAL_URL?.trim()) {
  connectSrcOrigins.push(process.env.RENDER_EXTERNAL_URL.trim());
}

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https:",
      `connect-src ${connectSrcOrigins.join(' ')}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ')
  );
  next();
});
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (origin.startsWith('chrome-extension://') || origin.startsWith('extension://')) {
        if (allowedExtensionIds.size === 0) return cb(null, true);
        const extId = origin.split('://')[1]?.split('/')[0] || '';
        return cb(null, allowedExtensionIds.has(extId));
      }
      if (
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:') ||
        allowedOrigins.includes(origin) ||
        (process.env.RENDER_EXTERNAL_URL && origin === process.env.RENDER_EXTERNAL_URL)
      ) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
  })
);
const defaultJsonParser = express.json({ limit: '5mb' });
const backupJsonParser = express.json({ limit: '20mb' });
app.use((req, res, next) =>
  req.path === '/api/backup' ? backupJsonParser(req, res, next) : defaultJsonParser(req, res, next)
);
app.use(requestLogger);

function isIsolatedMode() {
  return process.env.DEMO_MODE === 'true';
}

function personalGeminiKey(req) {
  return req.get('x-gemini-key')?.trim() || undefined;
}

function publicErrorMessage(err, fallback = 'Internal server error') {
  if (process.env.NODE_ENV === 'production') return fallback;
  return err?.message || fallback;
}

function personalLeetCodeCreds(req) {
  const session = req.get('x-leetcode-session')?.trim();
  const csrfToken = req.get('x-leetcode-csrftoken')?.trim();
  return session && csrfToken ? { session, csrfToken } : null;
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    email: u.email || null,
    hasExtensionToken: !!u.extensionTokenHash,
  };
}

// Attach authenticated user from JWT cookie / Bearer JWT / Extension Token
async function attachUser(req, _res, next) {
  try {
    const raw = extractBearerOrCookie(req);
    if (!raw) {
      req.user = null;
      return next();
    }
    if (raw.startsWith('hlc_')) {
      const user = await store.findUserByExtensionTokenHash(hashExtensionToken(raw));
      req.user = user || null;
      return next();
    }
    const decoded = await verifyToken(raw);
    if (!decoded?.sub) {
      req.user = null;
      return next();
    }
    req.user = await store.findUserById(decoded.sub);
    next();
  } catch {
    req.user = null;
    next();
  }
}

app.use(attachUser);

function resolveUserId(req) {
  return req.user?.id || DEFAULT_USER_ID;
}

function requireUserIfMultiTenant(req, res, next) {
  const strict =
    store.isPostgresEnabled() || isIsolatedMode() || process.env.REQUIRE_AUTH === 'true';
  if (strict && !req.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  next();
}

function requireUserForNonDemo(req, res, next) {
  const strict =
    (store.isPostgresEnabled() && !isIsolatedMode()) || process.env.REQUIRE_AUTH === 'true';
  if (strict && !req.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  next();
}

function isValidProblemSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9._-]{1,140}$/i.test(slug);
}

// Rate limiters
const apiLimiter = createRateLimiter({ name: 'api', windowMs: 60_000, max: 360 });
const jobPollLimiter = createRateLimiter({ name: 'jobs', windowMs: 60_000, max: 240 });
const authLimiter = createRateLimiter({
  name: 'auth',
  windowMs: 15 * 60_000,
  max: 30,
  keyFn: (req) => req.ip || 'anon',
  message: 'Too many authentication attempts — wait a few minutes.',
});
const aiLimiter = createRateLimiter({
  name: 'ai',
  windowMs: 60 * 60_000,
  max: 40,
  message: 'AI quota rate limit reached for this hour — try again shortly.',
});

// ---- Health checks & Metrics (unthrottled) ----

app.get('/healthz', (_req, res) => {
  res.json({ ok: true, service: 'haleeco-api', uptimeSec: Math.round(process.uptime()) });
});

app.get('/readyz', async (_req, res) => {
  try {
    const dbStatus = await store.pingDb();
    const redisStatus = await pingRedis();
    const ready = dbStatus.ok && (!redisStatus.configured || redisStatus.ok);
    res.status(ready ? 200 : 503).json({ ready, db: dbStatus, redis: redisStatus });
  } catch (err) {
    res.status(503).json({ ready: false, error: err.message });
  }
});

app.get('/api/metrics', requireUserIfMultiTenant, async (_req, res) => {
  res.json({
    ...getMetricsSnapshot(),
    queue: await getQueueMetrics(),
    storageEngine: store.isPostgresEnabled() ? 'postgres' : 'sqlite',
    redisConfigured: isRedisConfigured(),
  });
});

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/jobs/')) return next();
  return apiLimiter(req, res, next);
});

// ---- App Config & Multi-user Authentication ----

app.get('/api/config', (req, res) => {
  res.json({
    aiEnabled: aiEnabled(),
    browserLoginSupported: browserLoginSupported(),
    isolatedStorage: isIsolatedMode() && !req.user,
    multiUserEnabled: true,
    authRequired: store.isPostgresEnabled() && !isIsolatedMode(),
    storageEngine: store.isPostgresEnabled() ? 'postgres' : 'sqlite',
    queueBackend: isRedisConfigured() ? 'bullmq-redis' : 'in-process',
    user: sanitizeUser(req.user),
  });
});

app.post('/api/auth/register', authLimiter, async (req, res) => {
  const { username, email, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  const cleanUser = username.trim();
  const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  if (cleanUser.length < 2 || cleanUser.length > 40 || /[\r\n\0]/.test(cleanUser)) {
    return res.status(400).json({ error: 'Username must be 2–40 characters.' });
  }
  if (cleanEmail && (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  try {
    const existing = await store.findUserByLogin(cleanUser);
    if (existing) return res.status(409).json({ error: 'Username or email is already taken.' });
    if (cleanEmail && (await store.findUserByLogin(cleanEmail))) {
      return res.status(409).json({ error: 'Email is already registered.' });
    }
    const passwordHash = hashPassword(password);
    const user = await store.createUser({ username: cleanUser, email: cleanEmail, passwordHash });
    const token = await signToken({ sub: user.id, username: user.username });
    setAuthCookie(res, token);
    res.status(201).json({ user: sanitizeUser(user), token });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login-account', authLimiter, async (req, res) => {
  const { emailOrUsername, password } = req.body || {};
  if (
    typeof emailOrUsername !== 'string' ||
    typeof password !== 'string' ||
    !emailOrUsername.trim() ||
    password.length > 256
  ) {
    return res.status(401).json({ error: 'Invalid username/email or password.' });
  }
  const user = await store.findUserByLogin(emailOrUsername);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid username/email or password.' });
  }
  const token = await signToken({ sub: user.id, username: user.username });
  setAuthCookie(res, token);
  res.json({ user: sanitizeUser(user), token });
});

app.post('/api/auth/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

app.post('/api/auth/extension-token', async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Sign in to an account first to generate an extension token.' });
  }
  const rawToken = generateExtensionToken();
  await store.setUserExtensionTokenHash(req.user.id, hashExtensionToken(rawToken));
  res.json({ extensionToken: rawToken });
});

// ---- LeetCode Cookie Connect (per-user in multi-user, or local .env fallback) ----

function getEffectiveLeetCodeCreds(req) {
  const headerCreds = personalLeetCodeCreds(req);
  if (headerCreds) return headerCreds;
  if (req.user?.leetcodeSession && req.user?.leetcodeCsrfToken) {
    return { session: req.user.leetcodeSession, csrfToken: req.user.leetcodeCsrfToken };
  }
  if (!req.user && process.env.LEETCODE_SESSION && process.env.LEETCODE_CSRFTOKEN) {
    return { session: process.env.LEETCODE_SESSION, csrfToken: process.env.LEETCODE_CSRFTOKEN };
  }
  return null;
}

app.get('/api/auth/status', async (req, res) => {
  const creds = getEffectiveLeetCodeCreds(req);
  if (!creds) return res.json({ connected: false, username: null });
  let username = null;
  try {
    username = await fetchCurrentUsername(creds);
  } catch {
    username = null;
  }
  res.json({ connected: !!username, username });
});

app.post('/api/auth/login', requireUserIfMultiTenant, (_req, res) => {
  res.json(startBrowserLogin());
});

app.get('/api/auth/login/status', requireUserIfMultiTenant, (_req, res) => {
  res.json(getLoginState());
});

app.post('/api/auth/disconnect', requireUserIfMultiTenant, async (req, res) => {
  if (req.user) {
    await store.setUserLeetCodeCreds(req.user.id, null, null);
  } else if (!isIsolatedMode()) {
    delete process.env.LEETCODE_SESSION;
    delete process.env.LEETCODE_CSRFTOKEN;
    updateEnvFile({ LEETCODE_SESSION: '', LEETCODE_CSRFTOKEN: '' });
  }
  res.json({ connected: false, username: null });
});

app.post('/api/auth/manual', requireUserForNonDemo, async (req, res) => {
  const { session, csrfToken } = req.body || {};
  if (!session || !csrfToken) {
    return res.status(400).json({ error: 'Both session and csrfToken are required' });
  }

  try {
    const username = await fetchCurrentUsername({ session, csrfToken });
    if (!username) {
      return res.status(400).json({
        error:
          'LeetCode says this session is not signed in — double check you copied both values while logged in.',
      });
    }
    if (req.user) {
      await store.setUserLeetCodeCreds(req.user.id, session, csrfToken);
    } else if (!isIsolatedMode()) {
      process.env.LEETCODE_SESSION = session;
      process.env.LEETCODE_CSRFTOKEN = csrfToken;
      updateEnvFile({ LEETCODE_SESSION: session, LEETCODE_CSRFTOKEN: csrfToken });
    }
    res.json({ connected: true, username });
  } catch (err) {
    res.status(400).json({ error: `Couldn't verify session: ${err.message}` });
  }
});

// ---- Chrome Extension Submission Capture ----

app.post('/api/submissions/capture', async (req, res) => {
  if (!req.user && store.isPostgresEnabled()) {
    return res.status(401).json({ error: 'Valid extension Bearer token or session required.' });
  }
  const userId = resolveUserId(req);
  const body = req.body || {};
  const slug = String(body.slug || '').trim().toLowerCase();
  if (!slug || slug.length > 120 || !/^[a-z0-9-]+$/.test(slug)) {
    return res.status(400).json({ error: 'Valid problem slug is required.' });
  }

  try {
    let title = body.title;
    let difficulty = body.difficulty;
    let tags = Array.isArray(body.tags) ? body.tags : null;
    let contentHtml = body.contentHtml;
    let questionId = body.questionId ?? null;
    let sampleTestcase = body.sampleTestcase ?? '';
    let exampleTestcases = body.exampleTestcases ?? '';

    if (!contentHtml || !title || !tags) {
      try {
        const q = await fetchPublicQuestion(slug);
        title = title || q.title;
        difficulty = difficulty || q.difficulty;
        tags = tags || q.topicTags.map((t) => t.name);
        contentHtml = contentHtml || q.content;
        questionId = questionId ?? q.questionId;
        sampleTestcase = sampleTestcase || q.sampleTestCase || '';
        exampleTestcases = exampleTestcases || q.exampleTestcases || '';
      } catch {
        // Proceed with captured payload if public fetch is offline
      }
    }

    const now = Math.floor(Date.now() / 1000);
    await store.upsertProblem(
      {
        slug,
        questionId: questionId ?? null,
        title: title || slug,
        difficulty: difficulty || 'Medium',
        tags: JSON.stringify(tags || []),
        contentHtml: contentHtml || '',
        sampleTestcase,
        exampleTestcases,
        code: body.code || '',
        lang: body.lang || 'plaintext',
        submissionId: body.submissionId ? String(body.submissionId) : null,
        submittedAt: Number(body.submittedAt || now),
        syncedAt: now,
        source: 'own',
        platform: body.platform || 'leetcode',
        sourceUrl: `https://leetcode.com/problems/${slug}/`,
      },
      userId
    );
    await store.recordSubmissionAttempts(
      [
        {
          submissionId: body.submissionId ? String(body.submissionId) : undefined,
          slug,
          status: 'Accepted',
          accepted: true,
          lang: body.lang || 'plaintext',
          submittedAt: Number(body.submittedAt || now),
        },
      ],
      userId
    );
    await cacheInvalidatePrefix(`analysis:${userId}`);
    await cacheInvalidatePrefix(`problems:${userId}`);
    res.status(201).json(await store.getProblem(slug, userId));
  } catch (err) {
    res.status(500).json({ error: publicErrorMessage(err) });
  }
});

app.post('/api/submissions/attempt', async (req, res) => {
  if (!req.user && store.isPostgresEnabled()) {
    return res.status(401).json({ error: 'Valid extension Bearer token or session required.' });
  }
  const userId = resolveUserId(req);
  const body = req.body || {};
  const slug = String(body.slug || '').trim().toLowerCase();
  if (!slug || slug.length > 120 || !/^[a-z0-9-]+$/.test(slug)) {
    return res.status(400).json({ error: 'Valid problem slug is required.' });
  }
  const status = String(body.status || 'Wrong Answer').slice(0, 64);
  const now = Math.floor(Date.now() / 1000);
  await store.recordSubmissionAttempts(
    [
      {
        submissionId: body.submissionId ? String(body.submissionId) : undefined,
        slug,
        status,
        accepted: status === 'Accepted' || body.accepted === true,
        lang: String(body.lang || 'plaintext').slice(0, 40),
        submittedAt: Number(body.submittedAt || now),
      },
    ],
    userId
  );
  await cacheInvalidatePrefix(`analysis:${userId}`);
  res.status(201).json({ ok: true, slug, status });
});

// ---- Problems & Metadata ----

app.get('/api/problems', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  const { difficulty, tag, q, source, company, bookmark } = req.query;
  const filterKey = JSON.stringify({ difficulty, tag, q, source, company, bookmark });
  const cacheKey = `problems:${userId}:${filterKey}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return res.json(cached);
  const list = await store.listProblems({ difficulty, tag, q, source, company, bookmark }, userId);
  await cacheSet(cacheKey, list, 300);
  res.json(list);
});

app.get('/api/bookmarks/categories', requireUserIfMultiTenant, async (req, res) => {
  res.json(await store.listBookmarkCategories(resolveUserId(req)));
});

app.get('/api/companies', requireUserIfMultiTenant, async (req, res) => {
  res.json(await store.listAllCompanies(resolveUserId(req)));
});

app.get('/api/demo-deck', async (_req, res) => {
  if (!isIsolatedMode()) {
    return res.status(403).json({ error: 'Demo deck is only available when DEMO_MODE=true.' });
  }
  res.json(await store.listAllProblemDetails(DEFAULT_USER_ID));
});

app.get('/api/backup', requireUserIfMultiTenant, async (req, res) => {
  if (isIsolatedMode() && !req.user) {
    return res.status(403).json({ error: 'Server backup is disabled in guest demo mode.' });
  }
  res.json(await store.exportFullBackup(resolveUserId(req)));
});

app.post('/api/backup', requireUserIfMultiTenant, async (req, res) => {
  if (isIsolatedMode() && !req.user) {
    return res.status(403).json({ error: 'Server backup restore is disabled in guest demo mode.' });
  }
  try {
    const userId = resolveUserId(req);
    await store.importFullBackup(req.body, userId);
    await cacheInvalidatePrefix(`analysis:${userId}`);
    await cacheInvalidatePrefix(`problems:${userId}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

let companySyncInProgress = false;
app.post('/api/companies/sync', requireUserForNonDemo, async (req, res) => {
  if (companySyncInProgress) {
    return res.status(409).json({ error: 'A company-tag sync is already running.' });
  }
  companySyncInProgress = true;
  try {
    const userId = resolveUserId(req);
    let slugEntries = await cacheGet('companies:slugMap');
    let slugMap;
    if (slugEntries) {
      slugMap = new Map(slugEntries.map(([k, v]) => [k, new Set(v)]));
    } else {
      slugMap = await buildCompanySlugMap();
      await cacheSet(
        'companies:slugMap',
        [...slugMap.entries()].map(([k, v]) => [k, [...v]]),
        3600
      );
    }

    if (isIsolatedMode() && !req.user) {
      const targetSlugs = Array.isArray(req.body?.slugs) ? req.body.slugs : [];
      const companyMap = {};
      let tagged = 0;
      for (const slug of targetSlugs) {
        const companies = slugMap.get(slug);
        if (companies && companies.size > 0) {
          companyMap[slug] = [...companies].sort();
          tagged++;
        }
      }
      return res.json({
        tagged,
        totalChecked: targetSlugs.length,
        companiesFound: slugMap.size,
        companyMap,
      });
    }

    const ourSlugs = await store.getAllLeetCodeSlugs(userId);
    let tagged = 0;
      for (const slug of ourSlugs) {
      const companies = slugMap.get(slug);
      if (companies && companies.size > 0) {
        await store.setProblemCompanies(slug, [...companies].sort(), userId);
        tagged++;
      }
    }
    await cacheInvalidatePrefix(`problems:${userId}`);
    res.json({ tagged, totalChecked: ourSlugs.length, companiesFound: slugMap.size });
  } catch (err) {
    res.status(502).json({ error: err.message });
  } finally {
    companySyncInProgress = false;
  }
});

app.get('/api/companies/catalog', async (_req, res) => {
  try {
    const cached = await cacheGet('companies:catalog');
    if (cached) return res.json(cached);
    const catalog = await listCompanyCatalog();
    await cacheSet('companies:catalog', catalog, 3600);
    res.json(catalog);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/companies/:company/problems', async (req, res) => {
  const company = String(req.params.company || '').trim();
  if (!company || company.length > 80 || /[/\\]/.test(company)) {
    return res.status(400).json({ error: 'Invalid company name.' });
  }
  try {
    const key = `companies:list:${company}`;
    const cached = await cacheGet(key);
    if (cached) return res.json(cached);
    const items = await fetchCompanyProblems(company);
    await cacheSet(key, items, 3600);
    res.json(items);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/problems/:slug/tag-company', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.params.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  const userId = resolveUserId(req);
  const problem = await store.getProblem(req.params.slug, userId);
  if (!problem) return res.status(404).json({ error: 'Not found' });
  const company = req.body?.company;
  if (!company) return res.status(400).json({ error: 'company is required' });
  const merged = Array.from(new Set([...(problem.companies || []), company])).sort();
  await store.setProblemCompanies(req.params.slug, merged, userId);
  await cacheInvalidatePrefix(`problems:${userId}`);
  res.json(await store.getProblem(req.params.slug, userId));
});

app.get('/api/tags', requireUserIfMultiTenant, async (req, res) => {
  res.json(await store.allTags(resolveUserId(req)));
});

app.get('/api/problems/:slug', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.params.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  const problem = await store.getProblem(req.params.slug, resolveUserId(req));
  if (!problem) return res.status(404).json({ error: 'Not found' });
  res.json(problem);
});

app.patch('/api/problems/:slug', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.params.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  const userId = resolveUserId(req);
  if (!(await store.getProblem(req.params.slug, userId))) {
    return res.status(404).json({ error: 'Not found' });
  }
  await store.updateProblemFields(req.params.slug, req.body, userId);
  await cacheInvalidatePrefix(`analysis:${userId}`);
  await cacheInvalidatePrefix(`problems:${userId}`);
  res.json(await store.getProblem(req.params.slug, userId));
});

app.delete('/api/problems/:slug', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.params.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  const userId = resolveUserId(req);
  await store.deleteProblem(req.params.slug, userId);
  await cacheInvalidatePrefix(`analysis:${userId}`);
  await cacheInvalidatePrefix(`problems:${userId}`);
  res.status(204).end();
});

// ---- Background Sync & Job Status ----

app.post('/api/sync', requireUserForNonDemo, async (req, res) => {
  const userId = resolveUserId(req);
  const creds = getEffectiveLeetCodeCreds(req);

  if (isIsolatedMode() && !req.user) {
    if (!creds) {
      return res.status(401).json({
        error: 'Connect LeetCode with your cookies first (saved only in your browser).',
      });
    }
    try {
      const knownSubmissions = req.body?.knownSubmissions || {};
      const excludeSlugs = Array.isArray(req.body?.excludeSlugs) ? req.body.excludeSlugs : [];
      const batchLimit = Number(req.body?.batchLimit) > 0 ? Number(req.body.batchLimit) : 45;
      const summary = await runSync({
        userId,
        credentials: creds,
        knownSubmissions,
        excludeSlugs,
        batchLimit,
        persist: false,
      });
      return res.json(summary);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.query.wait === 'true') {
    const summary = await runSync({ userId, credentials: creds || undefined });
    await cacheInvalidatePrefix(`analysis:${userId}`);
    await cacheInvalidatePrefix(`problems:${userId}`);
    return res.json(summary);
  }

  const headerCreds = personalLeetCodeCreds(req);
  const job = await enqueueJob('sync-submissions', userId, {
    ...(headerCreds ? { credentials: headerCreds } : {}),
    persist: true,
  });
  res.status(202).json(job);
});

app.get('/api/jobs/:id', jobPollLimiter, requireUserIfMultiTenant, async (req, res) => {
  const job = await store.getJobRecord(req.params.id, resolveUserId(req));
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json(job);
});

// ---- Public Browsing & Import ----

app.get('/api/leetcode/search', async (req, res) => {
  try {
    const q = String(req.query.q || '');
    const cacheKey = `lc:search:${q.toLowerCase()}`;
    const cached = await cacheGet(cacheKey);
    if (cached) return res.json(cached);
    const results = await searchPublicQuestions(q, 15);
    await cacheSet(cacheKey, results, 600);
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/random', async (req, res) => {
  const platform = req.query.platform || 'leetcode';
  try {
    if (platform === 'leetcode') {
      const q = await fetchRandomPublicQuestion();
      return res.json({
        platform,
        id: q.titleSlug,
        title: q.title,
        difficulty: q.difficulty,
        tags: q.topicTags.map((t) => t.name),
      });
    }
    if (platform === 'codeforces') {
      const p = await fetchRandomCodeforcesProblem();
      return res.json({
        platform,
        id: `${p.contestId}:${p.index}`,
        title: `${p.contestId}${p.index}. ${p.name}`,
        difficulty: p.difficulty,
        tags: p.rating ? [...p.tags, `rating ${p.rating}`] : p.tags,
      });
    }
    if (platform === 'hackerrank') {
      const c = await fetchRandomHackerRankChallenge();
      return res.json({
        platform,
        id: c.slug,
        title: c.name,
        difficulty: c.difficulty,
        tags: [],
      });
    }
    res.status(400).json({ error: `Unknown platform "${platform}"` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/analysis', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  const key = `analysis:${userId}:topics`;
  const cached = await cacheGet(key);
  if (cached) return res.json(cached);
  const result = getTopicAnalysis(await store.listSolvedProblems(userId));
  await cacheSet(key, result, 300);
  res.json(result);
});

// ---- AI Mistake Analysis, Hints & 7-Day Retention ML ----

app.get('/api/analysis/mistakes', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  const [events, attempts, problems] = await Promise.all([
    store.listReviewEvents(userId),
    store.listSubmissionAttempts(userId),
    store.listProblems({}, userId),
  ]);
  res.json(analyzeMistakes(events, attempts, problems));
});

app.post('/api/hints', requireUserForNonDemo, aiLimiter, async (req, res) => {
  const { slug, title, topic, contentHtml, code, question } = req.body || {};
  let problem = null;
  if (slug && isValidProblemSlug(slug) && !(isIsolatedMode() && !req.user)) {
    problem = await store.getProblem(slug, resolveUserId(req));
  }
  const hint = await generateSocraticHint({
    title: title || problem?.title || slug || 'this problem',
    topic: topic || problem?.tags?.[0] || 'DSA',
    contentHtml: contentHtml ?? problem?.contentHtml ?? '',
    code: code ?? problem?.code ?? '',
    question: question || '',
    apiKey: personalGeminiKey(req),
  });
  res.json({ hint });
});

app.get('/api/ml/retention', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  const events = await store.listReviewEvents(userId);
  const model = trainLogisticRegression(events);
  let cardPredictions = [];
  if (model.trained) {
    const problems = await store.listProblems({}, userId);
    const srsMap = await store.getCardSrsMap(userId);
    const today = store.todayStr();
    cardPredictions = problems.slice(0, 30).map((p) => {
      const srs = srsMap.get(p.slug);
      const slugEv = events.filter((e) => e.slug === p.slug);
      const pastAcc =
        slugEv.length > 0 ? slugEv.filter((e) => e.correct).length / slugEv.length : 0.5;
      const daysSinceLast = srs?.lastReviewedAt
        ? Math.max(
            0,
            Math.round(
              (new Date(`${today}T00:00:00Z`) - new Date(`${srs.lastReviewedAt}T00:00:00Z`)) /
                86400000
            )
          )
        : 7;
      const prob = predictRetentionProbability(model, {
        repsBefore: srs?.reps ?? 0,
        intervalBefore: srs?.intervalDays ?? 0,
        easeBefore: srs?.easeFactor ?? 2.5,
        daysSinceLast,
        pastAccuracy: pastAcc,
        difficulty: p.difficulty,
        hintUsed: false,
      });
      return { slug: p.slug, title: p.title, difficulty: p.difficulty, recallProb7d: prob };
    });
  }
  res.json({ model, cardPredictions });
});

// ---- Today's Work & Verified Quizzes ----

app.get('/api/daily', requireUserIfMultiTenant, async (req, res) => {
  try {
    res.json(await getTodaysDailySet(resolveUserId(req)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/daily/more', requireUserIfMultiTenant, async (req, res) => {
  try {
    res.json(await addMoreDailyCards(resolveUserId(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/complete', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.body?.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  try {
    res.json(await completeDailyCard(req.body.slug, resolveUserId(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/daily/quiz', requireUserIfMultiTenant, aiLimiter, async (req, res) => {
  try {
    res.json(await getOrGenerateQuiz(personalGeminiKey(req), resolveUserId(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/quiz/job', requireUserIfMultiTenant, aiLimiter, async (req, res) => {
  const userId = resolveUserId(req);
  const job = await enqueueJob('generate-quiz', userId, { apiKey: personalGeminiKey(req) });
  res.status(202).json(job);
});

app.post('/api/daily/quiz', requireUserForNonDemo, aiLimiter, async (req, res) => {
  try {
    const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    res.json(await generateQuizForCards(cards, personalGeminiKey(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/quiz/answer', requireUserIfMultiTenant, async (req, res) => {
  if (!isValidProblemSlug(req.body?.slug)) {
    return res.status(400).json({ error: 'Invalid problem slug.' });
  }
  try {
    res.json(
      await answerQuizQuestion(req.body.slug, !!req.body.correct, {
        userId: resolveUserId(req),
        hintUsed: !!req.body.hintUsed,
        errorCategory: req.body.errorCategory,
      })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

async function handleSmartPick(platform, solved) {
  const topic = pickWeakTopic(solved);

  if (platform === 'leetcode') {
    try {
      const q = await fetchRandomQuestionByTag(
        topic.slug,
        solved.map((p) => p.slug)
      );
      return {
        platform,
        id: q.titleSlug,
        title: q.title,
        difficulty: q.difficulty,
        tags: q.topicTags.map((t) => t.name),
        topic: topic.name,
      };
    } catch {
      const q = await fetchRandomPublicQuestion();
      return {
        platform,
        id: q.titleSlug,
        title: q.title,
        difficulty: q.difficulty,
        tags: q.topicTags.map((t) => t.name),
        topic: null,
      };
    }
  }

  if (platform === 'codeforces') {
    const p =
      (await fetchRandomCodeforcesProblemByTopic(topic.slug)) ?? (await fetchRandomCodeforcesProblem());
    return {
      platform,
      id: `${p.contestId}:${p.index}`,
      title: `${p.contestId}${p.index}. ${p.name}`,
      difficulty: p.difficulty,
      tags: p.rating ? [...p.tags, `rating ${p.rating}`] : p.tags,
      topic: topic.name,
    };
  }

  return null;
}

app.get('/api/smart-pick', requireUserIfMultiTenant, async (req, res) => {
  const platform = req.query.platform || 'leetcode';
  try {
    const solved = await store.listSolvedProblems(resolveUserId(req));
    const result = await handleSmartPick(platform, solved);
    if (!result) return res.status(400).json({ error: `Smart Pick isn't available for "${platform}" yet` });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/smart-pick', requireUserForNonDemo, async (req, res) => {
  const platform = req.body?.platform || 'leetcode';
  try {
    const solved = Array.isArray(req.body?.solved)
      ? req.body.solved
      : isIsolatedMode() && !req.user
        ? []
        : await store.listSolvedProblems(resolveUserId(req));
    const result = await handleSmartPick(platform, solved);
    if (!result) return res.status(400).json({ error: `Smart Pick isn't available for "${platform}" yet` });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: publicErrorMessage(err) });
  }
});

app.post('/api/problems/import', requireUserForNonDemo, aiLimiter, async (req, res) => {
  const { platform = 'leetcode', id, generateSolution: wantSolution, language } = req.body;
  const userId = resolveUserId(req);
  const persist = !isIsolatedMode() || !!req.user;
  try {
    const problem = await importPublicProblem(platform, id, {
      wantSolution,
      language,
      apiKey: personalGeminiKey(req),
      persist,
      userId,
    });
    if (persist) {
      await cacheInvalidatePrefix(`analysis:${userId}`);
      await cacheInvalidatePrefix(`problems:${userId}`);
    }
    res.json(problem);
  } catch (err) {
    const isClientErr =
      err.message?.startsWith('Unknown platform') || err.message?.startsWith('Invalid ');
    res.status(isClientErr ? 400 : 500).json({ error: err.message });
  }
});

app.post('/api/problems/manual', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  const { title, difficulty, tags, contentHtml, code, lang } = req.body;
  if (!title) return res.status(400).json({ error: 'title is required' });

  let slug = slugify(title);
  if (!slug) slug = `card-${Date.now()}`;
  let uniqueSlug = slug;
  let i = 2;
  while (await store.slugExists(uniqueSlug, userId)) {
    uniqueSlug = `${slug}-${i++}`;
  }

  await store.upsertProblem(
    {
      slug: uniqueSlug,
      questionId: null,
      title,
      difficulty: difficulty || 'Medium',
      tags: JSON.stringify(tags || []),
      contentHtml: contentHtml || '',
      sampleTestcase: '',
      exampleTestcases: '',
      code: code || '',
      lang: lang || 'plaintext',
      submissionId: null,
      submittedAt: Math.floor(Date.now() / 1000),
      syncedAt: Math.floor(Date.now() / 1000),
      source: 'manual',
      platform: 'manual',
      sourceUrl: null,
    },
    userId
  );
  await cacheInvalidatePrefix(`analysis:${userId}`);
  await cacheInvalidatePrefix(`problems:${userId}`);
  res.status(201).json(await store.getProblem(uniqueSlug, userId));
});

app.post('/api/activity/ping', requireUserIfMultiTenant, async (req, res) => {
  const userId = resolveUserId(req);
  await store.pingActivity(userId);
  res.json(await store.getActivity(140, userId));
});

app.get('/api/activity', requireUserIfMultiTenant, async (req, res) => {
  res.json(await store.getActivity(140, resolveUserId(req)));
});

// ---- Daily Reminder Agent ----

function authorizeReminder(req, res) {
  const secret = process.env.REMINDER_SECRET?.trim();
  if (secret) {
    const header =
      req.get('x-reminder-secret') || req.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    const a = Buffer.from(header);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Invalid reminder secret.' });
      return false;
    }
    return true;
  }
  const prodOrMultiTenant =
    process.env.NODE_ENV === 'production' || (store.isPostgresEnabled() && !isIsolatedMode());
  if (prodOrMultiTenant && !req.user) {
    res.status(401).json({ error: 'Authentication or REMINDER_SECRET is required.' });
    return false;
  }
  return true;
}

app.get('/api/reminder/preview', requireUserIfMultiTenant, async (req, res) => {
  try {
    const result = await runDailyReminder({
      dryRun: true,
      apiKey: personalGeminiKey(req),
      userId: resolveUserId(req),
    });
    res.json({
      subject: result.subject,
      catUrl: result.catUrl,
      text: result.text,
      html: result.html,
    });
  } catch (err) {
    res.status(500).json({ error: publicErrorMessage(err) });
  }
});

app.post('/api/reminder/send', async (req, res) => {
  if (!authorizeReminder(req, res)) return;
  try {
    const hasSecret = Boolean(process.env.REMINDER_SECRET?.trim());
    const requestedTo = typeof req.body?.toEmail === 'string' ? req.body.toEmail.trim() : '';
    if (requestedTo && !hasSecret && req.user && requestedTo !== req.user.email) {
      return res.status(403).json({ error: 'Cannot send reminder to another email without REMINDER_SECRET.' });
    }
    const result = await runDailyReminder({
      dryRun: false,
      toEmail: (hasSecret ? requestedTo : req.user?.email || requestedTo) || undefined,
      apiKey: personalGeminiKey(req),
      userId: resolveUserId(req),
    });
    res.json({
      sent: true,
      provider: result.provider,
      to: result.to,
      subject: result.subject,
      catUrl: result.catUrl,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Static SPA serving
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
app.use(express.static(clientDist));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) next();
  });
});

app.use((err, _req, res, _next) => {
  logger.error({ err: err?.message }, 'Unhandled request error');
  if (res.headersSent) return;
  res.status(err?.status || 500).json({ error: publicErrorMessage(err) });
});

const port = process.env.PORT || 5174;
const host = process.env.HOST || '127.0.0.1';

async function start() {
  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET?.trim()) {
    throw new Error('Refusing to start in production without JWT_SECRET.');
  }
  initQueueWorker();
  if (isIsolatedMode()) {
    const { seedDemoDeck } = await import('./demoSeed.js');
    await seedDemoDeck(DEFAULT_USER_ID).catch((err) =>
      logger.warn({ err: err.message }, 'DEMO_MODE seed failed')
    );
  }
  app.listen(port, host, () => {
    logger.info({ host, port, db: store.isPostgresEnabled() ? 'postgres' : 'sqlite' }, 'Server listening');
  });
}

if (
  process.env.NODE_ENV !== 'test' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
) {
  start();
}
