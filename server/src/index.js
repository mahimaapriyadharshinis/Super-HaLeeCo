import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import {
  listProblems,
  getProblem,
  allTags,
  upsertProblem,
  updateProblemFields,
  deleteProblem,
  slugExists,
  pingActivity,
  getActivity,
  listSolvedProblems,
  setProblemCompanies,
  listAllCompanies,
  getAllLeetCodeSlugs,
  listBookmarkCategories,
  listAllProblemDetails,
  exportFullBackup,
  importFullBackup,
} from './db.js';
import { buildCompanySlugMap, listCompanyCatalog, fetchCompanyProblems } from './companyTagsClient.js';
import { runSync } from './sync.js';
import {
  searchPublicQuestions,
  fetchRandomPublicQuestion,
  fetchCurrentUsername,
  fetchRandomQuestionByTag,
} from './leetcodeClient.js';
import {
  fetchRandomCodeforcesProblem,
  fetchRandomCodeforcesProblemByTopic,
} from './codeforcesClient.js';
import { fetchRandomHackerRankChallenge } from './hackerrankClient.js';
import { aiEnabled } from './aiGenerate.js';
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

function isIsolatedMode() {
  return process.env.DEMO_MODE === 'true';
}

app.get('/api/config', (_req, res) => {
  res.json({
    aiEnabled: aiEnabled(),
    browserLoginSupported: browserLoginSupported(),
    isolatedStorage: isIsolatedMode(),
  });
});

// A visitor's own Gemini key, sent per-request from their browser's AI Key
// modal — read here and threaded through to aiGenerate.js, never logged or
// persisted server-side. Lets a hosted demo offer AI features without every
// visitor sharing the deploy owner's quota.
function personalGeminiKey(req) {
  return req.get('x-gemini-key')?.trim() || undefined;
}

function personalLeetCodeCreds(req) {
  const session = req.get('x-leetcode-session')?.trim();
  const csrfToken = req.get('x-leetcode-csrftoken')?.trim();
  return session && csrfToken ? { session, csrfToken } : null;
}

// ---- LeetCode login (browser-assisted, no passwords touch this app) ----

app.get('/api/auth/status', async (req, res) => {
  if (isIsolatedMode()) {
    const creds = personalLeetCodeCreds(req);
    if (!creds) return res.json({ connected: false, username: null });
    let username = null;
    try {
      username = await fetchCurrentUsername(creds);
    } catch {
      username = null;
    }
    return res.json({ connected: !!username, username });
  }

  const connected = !!(process.env.LEETCODE_SESSION && process.env.LEETCODE_CSRFTOKEN);
  let username = null;
  if (connected) {
    try {
      username = await fetchCurrentUsername();
    } catch {
      username = null;
    }
  }
  res.json({ connected: connected && !!username, username });
});

app.post('/api/auth/login', (_req, res) => {
  res.json(startBrowserLogin());
});

app.get('/api/auth/login/status', (_req, res) => {
  res.json(getLoginState());
});

// Fallback for when the browser-popup flow can't complete (LeetCode's
// Cloudflare check reliably stalls on a fresh automated browser profile —
// this is a known, structural limitation, not a fluke). You paste the two
// cookie values yourself from a normal logged-in browser tab.
app.post('/api/auth/manual', async (req, res) => {
  const { session, csrfToken } = req.body;
  if (!session || !csrfToken) {
    return res.status(400).json({ error: 'Both session and csrfToken are required' });
  }

  if (isIsolatedMode()) {
    try {
      const username = await fetchCurrentUsername({ session, csrfToken });
      if (!username) {
        return res.status(400).json({
          error:
            'LeetCode says this session is not signed in — double check you copied both values while logged in.',
        });
      }
      return res.json({ connected: true, username });
    } catch (err) {
      return res.status(400).json({ error: `Couldn't verify session: ${err.message}` });
    }
  }

  process.env.LEETCODE_SESSION = session;
  process.env.LEETCODE_CSRFTOKEN = csrfToken;
  updateEnvFile({ LEETCODE_SESSION: session, LEETCODE_CSRFTOKEN: csrfToken });

  try {
    const username = await fetchCurrentUsername();
    if (!username) {
      return res.status(400).json({ error: 'Those values were saved, but LeetCode says this session is not signed in — double check you copied both values while logged in.' });
    }
    res.json({ connected: true, username });
  } catch (err) {
    res.status(400).json({ error: `Saved, but couldn't verify it: ${err.message}` });
  }
});

app.get('/api/problems', (req, res) => {
  const { difficulty, tag, q, source, company, bookmark } = req.query;
  res.json(listProblems({ difficulty, tag, q, source, company, bookmark }));
});

app.get('/api/bookmarks/categories', (_req, res) => {
  res.json(listBookmarkCategories());
});

app.get('/api/companies', (_req, res) => {
  res.json(listAllCompanies());
});

app.get('/api/demo-deck', (_req, res) => {
  res.json(listAllProblemDetails());
});

app.get('/api/backup', (_req, res) => {
  if (isIsolatedMode()) {
    return res.status(403).json({ error: 'Server backup is disabled in hosted mode.' });
  }
  res.json(exportFullBackup());
});

app.post('/api/backup', (req, res) => {
  if (isIsolatedMode()) {
    return res.status(403).json({ error: 'Server backup restore is disabled in hosted mode.' });
  }
  try {
    importFullBackup(req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

let companySyncInProgress = false;
app.post('/api/companies/sync', async (req, res) => {
  if (companySyncInProgress) {
    return res.status(409).json({ error: 'A company-tag sync is already running.' });
  }
  companySyncInProgress = true;
  try {
    const slugMap = await buildCompanySlugMap();
    if (isIsolatedMode()) {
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

    const ourSlugs = getAllLeetCodeSlugs();
    let tagged = 0;
    for (const slug of ourSlugs) {
      const companies = slugMap.get(slug);
      if (companies && companies.size > 0) {
        setProblemCompanies(slug, [...companies].sort());
        tagged++;
      }
    }
    res.json({ tagged, totalChecked: ourSlugs.length, companiesFound: slugMap.size });
  } catch (err) {
    res.status(502).json({ error: err.message });
  } finally {
    companySyncInProgress = false;
  }
});

// Full dataset catalog — for browsing/searching questions by company that
// aren't in your deck yet, as opposed to /api/companies which only lists
// companies already tagged on problems you have.
app.get('/api/companies/catalog', async (_req, res) => {
  try {
    res.json(await listCompanyCatalog());
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/companies/:company/problems', async (req, res) => {
  try {
    res.json(await fetchCompanyProblems(req.params.company));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/problems/:slug/tag-company', (req, res) => {
  const problem = getProblem(req.params.slug);
  if (!problem) return res.status(404).json({ error: 'Not found' });
  const company = req.body?.company;
  if (!company) return res.status(400).json({ error: 'company is required' });
  const merged = Array.from(new Set([...(problem.companies || []), company])).sort();
  setProblemCompanies(req.params.slug, merged);
  res.json(getProblem(req.params.slug));
});

app.get('/api/tags', (_req, res) => {
  res.json(allTags());
});

app.get('/api/problems/:slug', (req, res) => {
  const problem = getProblem(req.params.slug);
  if (!problem) return res.status(404).json({ error: 'Not found' });
  res.json(problem);
});

app.patch('/api/problems/:slug', (req, res) => {
  if (!getProblem(req.params.slug)) return res.status(404).json({ error: 'Not found' });
  updateProblemFields(req.params.slug, req.body);
  res.json(getProblem(req.params.slug));
});

app.delete('/api/problems/:slug', (req, res) => {
  deleteProblem(req.params.slug);
  res.status(204).end();
});

let syncInProgress = false;

app.post('/api/sync', async (req, res) => {
  if (isIsolatedMode()) {
    const creds = personalLeetCodeCreds(req);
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

  if (syncInProgress) {
    return res.status(409).json({ error: 'A sync is already running' });
  }
  syncInProgress = true;
  try {
    const summary = await runSync();
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    syncInProgress = false;
  }
});

// ---- Public LeetCode browsing (not tied to your own submissions) ----

app.get('/api/leetcode/search', async (req, res) => {
  try {
    const results = await searchPublicQuestions(req.query.q || '', 15);
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Grab a random problem from whichever platform. Returns a normalized
// summary; the `id` is opaque and gets passed straight back to /import.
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

// Topic coverage across your own solved problems, for the Analysis view.
app.get('/api/analysis', (_req, res) => {
  res.json(getTopicAnalysis(listSolvedProblems()));
});

// ---- Today's Work: a daily set of 5 real solves + a completion quiz, ----
// ---- extendable in +5 batches via "give me more" ----

app.get('/api/daily', (_req, res) => {
  try {
    res.json(getTodaysDailySet());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/daily/more', (_req, res) => {
  try {
    res.json(addMoreDailyCards());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/complete', (req, res) => {
  try {
    res.json(completeDailyCard(req.body.slug));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/daily/quiz', async (req, res) => {
  try {
    res.json(await getOrGenerateQuiz(personalGeminiKey(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/quiz', async (req, res) => {
  try {
    const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    res.json(await generateQuizForCards(cards, personalGeminiKey(req)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/daily/quiz/answer', (req, res) => {
  try {
    res.json(answerQuizQuestion(req.body.slug, !!req.body.correct));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Like /api/random, but biased toward important topics you haven't solved
// (or have solved the least) instead of picking uniformly at random.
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

app.get('/api/smart-pick', async (req, res) => {
  const platform = req.query.platform || 'leetcode';
  try {
    const solved = listSolvedProblems();
    const result = await handleSmartPick(platform, solved);
    if (!result) return res.status(400).json({ error: `Smart Pick isn't available for "${platform}" yet` });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/smart-pick', async (req, res) => {
  const platform = req.body?.platform || 'leetcode';
  try {
    const solved = Array.isArray(req.body?.solved) ? req.body.solved : listSolvedProblems();
    const result = await handleSmartPick(platform, solved);
    if (!result) return res.status(400).json({ error: `Smart Pick isn't available for "${platform}" yet` });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Import a problem from any platform as a flashcard. If generateSolution is
// true and a Gemini API key is configured, a solution is written by Gemini;
// otherwise the card is created with empty code for you to fill in yourself.
app.post('/api/problems/import', async (req, res) => {
  const { platform = 'leetcode', id, generateSolution: wantSolution, language } = req.body;
  try {
    const problem = await importPublicProblem(platform, id, {
      wantSolution,
      language,
      apiKey: personalGeminiKey(req),
      persist: !isIsolatedMode(),
    });
    res.json(problem);
  } catch (err) {
    res.status(err.message?.startsWith('Unknown platform') ? 400 : 500).json({ error: err.message });
  }
});

// Create a fully hand-written card (paste your own question/answer from
// wherever — a book, a blog, ChatGPT, whatever).
app.post('/api/problems/manual', (req, res) => {
  const { title, difficulty, tags, contentHtml, code, lang } = req.body;
  if (!title) return res.status(400).json({ error: 'title is required' });

  let slug = slugify(title);
  if (!slug) slug = `card-${Date.now()}`;
  let uniqueSlug = slug;
  let i = 2;
  while (slugExists(uniqueSlug)) {
    uniqueSlug = `${slug}-${i++}`;
  }

  upsertProblem({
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
  });

  res.status(201).json(getProblem(uniqueSlug));
});

// ---- Streak tracking ----

app.post('/api/activity/ping', (_req, res) => {
  pingActivity();
  res.json(getActivity());
});

app.get('/api/activity', (_req, res) => {
  res.json(getActivity());
});

// ---- Cute daily reminder agent ----

function authorizeReminder(req, res) {
  const secret = process.env.REMINDER_SECRET?.trim();
  if (!secret) return true;
  const header = req.get('x-reminder-secret') || req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (header !== secret) {
    res.status(401).json({ error: 'Invalid reminder secret.' });
    return false;
  }
  return true;
}

app.get('/api/reminder/preview', async (req, res) => {
  try {
    const result = await runDailyReminder({ dryRun: true, apiKey: personalGeminiKey(req) });
    res.json({ subject: result.subject, catUrl: result.catUrl, text: result.text, html: result.html });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/reminder/send', async (req, res) => {
  if (!authorizeReminder(req, res)) return;
  try {
    const result = await runDailyReminder({
      dryRun: false,
      toEmail: req.body?.toEmail || undefined,
      apiKey: personalGeminiKey(req),
    });
    res.json({ sent: true, provider: result.provider, to: result.to, subject: result.subject, catUrl: result.catUrl });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// In local dev, Vite serves the client separately and only proxies /api/*
// here — this block is inert then. It only matters for a single-container
// deploy (Docker/hosted demo), where this same server also serves the
// already-built client bundle and its SPA routes.
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
app.use(express.static(clientDist));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) next();
  });
});

const port = process.env.PORT || 5174;
// Bind to loopback only by default (see README) — a hosted deploy sets
// HOST=0.0.0.0 explicitly so the platform's router can reach the container.
const host = process.env.HOST || '127.0.0.1';

async function start() {
  if (process.env.DEMO_MODE === 'true') {
    const { seedDemoDeck } = await import('./demoSeed.js');
    await seedDemoDeck().catch((err) => console.error('DEMO_MODE seed failed:', err));
  }
  app.listen(port, host, () => {
    console.log(`Server listening on http://${host}:${port}`);
  });
}

start();
