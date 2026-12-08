import crypto from 'node:crypto';
import pg from 'pg';
import { computeActivitySeries, todayStr, DEFAULT_USER_ID } from './db.js';
import { encryptSecret, decryptSecret } from './auth.js';

const { Pool } = pg;

let pool = null;
let schemaReady = false;

export function buildPgSslConfig(url) {
  const isLocal = /@(localhost|127\.0\.0\.1|postgres)(:|\/)/i.test(url);
  if (process.env.PG_SSL === 'false' || isLocal) return false;
  const rawCa = process.env.PG_SSL_CA?.trim();
  if (rawCa) {
    return { ca: rawCa.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  }
  return {
    rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true',
  };
}

export function getPgPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL || '';
    pool = new Pool({
      connectionString: url,
      ssl: buildPgSslConfig(url),
      max: Number(process.env.PG_POOL_MAX || 5),
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', () => {
      // Idle connection closed by upstream pooler; pool will open a fresh one on demand
    });
  }
  return pool;
}

export const PG_SCHEMA_TABLES = [
  'users',
  'problems',
  'activity',
  'card_reviews',
  'daily_sets',
  'app_meta',
  'review_events',
  'job_logs',
  'reminder_log',
  'submission_attempts',
];

/**
 * Enable PostgreSQL Row Level Security on every app table with no permissive
 * policies (default-deny for Supabase PostgREST anon/authenticated roles) while
 * leaving direct backend connections (table owner / BYPASSRLS) unaffected.
 */
export function buildPgRlsLockdownSql(tables = PG_SCHEMA_TABLES) {
  const enableRls = tables
    .map((table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`)
    .join('\n    ');
  const tableList = tables.join(', ');
  return `
    ${enableRls}

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE ${tableList} FROM anon;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE ${tableList} FROM authenticated;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN NULL;
    END $$;
  `;
}

export async function ensurePgSchema() {
  if (schemaReady) return;
  const p = getPgPool();
  await p.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      extension_token_hash TEXT UNIQUE,
      leetcode_session TEXT,
      leetcode_csrftoken TEXT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS problems (
      user_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      question_id TEXT,
      title TEXT NOT NULL,
      difficulty TEXT,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      content_html TEXT,
      sample_testcase TEXT,
      example_testcases TEXT,
      code TEXT,
      lang TEXT,
      submission_id TEXT,
      submitted_at BIGINT,
      synced_at BIGINT,
      source TEXT NOT NULL DEFAULT 'own',
      platform TEXT NOT NULL DEFAULT 'leetcode',
      source_url TEXT,
      companies JSONB NOT NULL DEFAULT '[]'::jsonb,
      bookmark_category TEXT,
      PRIMARY KEY (user_id, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_problems_user_source ON problems (user_id, source);
    CREATE INDEX IF NOT EXISTS idx_problems_user_diff ON problems (user_id, difficulty);

    CREATE TABLE IF NOT EXISTS activity (
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, date)
    );

    CREATE TABLE IF NOT EXISTS card_reviews (
      user_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      last_reviewed_at TEXT,
      ease_factor DOUBLE PRECISION NOT NULL DEFAULT 2.5,
      interval_days INTEGER NOT NULL DEFAULT 0,
      reps INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      PRIMARY KEY (user_id, slug)
    );

    CREATE TABLE IF NOT EXISTS daily_sets (
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      slugs JSONB NOT NULL DEFAULT '[]'::jsonb,
      completed_slugs JSONB NOT NULL DEFAULT '[]'::jsonb,
      quiz JSONB,
      quiz_results JSONB NOT NULL DEFAULT '{}'::jsonb,
      PRIMARY KEY (user_id, date)
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value JSONB NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE TABLE IF NOT EXISTS review_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      topic TEXT,
      difficulty TEXT,
      correct BOOLEAN NOT NULL,
      error_category TEXT,
      hint_used BOOLEAN NOT NULL DEFAULT FALSE,
      reps_before INTEGER NOT NULL DEFAULT 0,
      interval_before INTEGER NOT NULL DEFAULT 0,
      ease_before DOUBLE PRECISION NOT NULL DEFAULT 2.5,
      days_since_last INTEGER NOT NULL DEFAULT 0,
      past_accuracy DOUBLE PRECISION NOT NULL DEFAULT 0.5,
      reviewed_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_events_user_time ON review_events (user_id, reviewed_at);

    CREATE TABLE IF NOT EXISTS job_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      message TEXT,
      result JSONB,
      error TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminder_log (
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      cat_url TEXT,
      sent_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, date)
    );

    CREATE TABLE IF NOT EXISTS submission_attempts (
      user_id TEXT NOT NULL,
      submission_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      status TEXT NOT NULL,
      accepted BOOLEAN NOT NULL DEFAULT FALSE,
      lang TEXT,
      submitted_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, submission_id)
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_user_slug ON submission_attempts (user_id, slug);
  `);
  await p.query(buildPgRlsLockdownSql());
  schemaReady = true;
}

async function q(text, params = []) {
  await ensurePgSchema();
  return getPgPool().query(text, params);
}

export async function pingPg() {
  await ensurePgSchema();
  await getPgPool().query('SELECT 1');
}

export async function createUser({ id = crypto.randomUUID(), username, email = null, passwordHash }) {
  const now = Math.floor(Date.now() / 1000);
  await q(
    `INSERT INTO users (id, username, email, password_hash, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, username, email || null, passwordHash, now]
  );
  return findUserById(id);
}

function decryptUserRow(row) {
  if (!row) return null;
  return {
    ...row,
    leetcodeSession: decryptSecret(row.leetcodeSession),
    leetcodeCsrfToken: decryptSecret(row.leetcodeCsrfToken),
  };
}

export async function findUserById(id) {
  const { rows } = await q(
    `SELECT id, username, email, password_hash as "passwordHash",
            extension_token_hash as "extensionTokenHash",
            leetcode_session as "leetcodeSession",
            leetcode_csrftoken as "leetcodeCsrfToken",
            created_at as "createdAt"
     FROM users WHERE id = $1`,
    [id]
  );
  return decryptUserRow(rows[0]);
}

export async function findUserByLogin(emailOrUsername) {
  const needle = String(emailOrUsername || '').trim();
  const { rows } = await q(
    `SELECT id, username, email, password_hash as "passwordHash",
            extension_token_hash as "extensionTokenHash",
            leetcode_session as "leetcodeSession",
            leetcode_csrftoken as "leetcodeCsrfToken",
            created_at as "createdAt"
     FROM users WHERE LOWER(username) = LOWER($1) OR (email IS NOT NULL AND LOWER(email) = LOWER($1))`,
    [needle]
  );
  return decryptUserRow(rows[0]);
}

export async function findUserByExtensionTokenHash(tokenHash) {
  const { rows } = await q(
    `SELECT id, username, email, extension_token_hash as "extensionTokenHash",
            leetcode_session as "leetcodeSession",
            leetcode_csrftoken as "leetcodeCsrfToken",
            created_at as "createdAt"
     FROM users WHERE extension_token_hash = $1`,
    [tokenHash]
  );
  return decryptUserRow(rows[0]);
}

export async function setUserExtensionTokenHash(userId, tokenHash) {
  await q('UPDATE users SET extension_token_hash = $1 WHERE id = $2', [tokenHash, userId]);
}

export async function setUserLeetCodeCreds(userId, session, csrfToken) {
  await q('UPDATE users SET leetcode_session = $1, leetcode_csrftoken = $2 WHERE id = $3', [
    session ? encryptSecret(session) : null,
    csrfToken ? encryptSecret(csrfToken) : null,
    userId,
  ]);
}

function parseJsonField(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

export async function upsertProblem(problem, userId = DEFAULT_USER_ID) {
  const uid = problem.userId || userId || DEFAULT_USER_ID;
  const tags = parseJsonField(problem.tags, []);
  await q(
    `INSERT INTO problems (
      user_id, slug, question_id, title, difficulty, tags, content_html,
      sample_testcase, example_testcases, code, lang,
      submission_id, submitted_at, synced_at, source, platform, source_url
    ) VALUES (
      $1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
    )
    ON CONFLICT(user_id, slug) DO UPDATE SET
      question_id = EXCLUDED.question_id,
      title = EXCLUDED.title,
      difficulty = EXCLUDED.difficulty,
      tags = EXCLUDED.tags,
      content_html = EXCLUDED.content_html,
      sample_testcase = EXCLUDED.sample_testcase,
      example_testcases = EXCLUDED.example_testcases,
      code = EXCLUDED.code,
      lang = EXCLUDED.lang,
      submission_id = EXCLUDED.submission_id,
      submitted_at = EXCLUDED.submitted_at,
      synced_at = EXCLUDED.synced_at,
      source = EXCLUDED.source,
      platform = EXCLUDED.platform,
      source_url = EXCLUDED.source_url`,
    [
      uid,
      problem.slug,
      problem.questionId ?? null,
      problem.title,
      problem.difficulty ?? 'Medium',
      JSON.stringify(tags),
      problem.contentHtml ?? '',
      problem.sampleTestcase ?? '',
      problem.exampleTestcases ?? '',
      problem.code ?? '',
      problem.lang ?? 'plaintext',
      problem.submissionId ?? null,
      problem.submittedAt ?? 0,
      problem.syncedAt ?? 0,
      problem.source ?? 'own',
      problem.platform ?? 'leetcode',
      problem.sourceUrl ?? null,
    ]
  );
}

export async function updateProblemFields(slug, fields, userId = DEFAULT_USER_ID) {
  const colMap = {
    title: 'title',
    difficulty: 'difficulty',
    tags: 'tags',
    contentHtml: 'content_html',
    code: 'code',
    lang: 'lang',
    bookmarkCategory: 'bookmark_category',
  };
  const sets = [];
  const params = [];
  let idx = 1;
  for (const [key, col] of Object.entries(colMap)) {
    if (fields[key] === undefined) continue;
    if (key === 'tags') {
      sets.push(`${col} = $${idx++}::jsonb`);
      params.push(JSON.stringify(fields[key]));
    } else if (key === 'bookmarkCategory') {
      sets.push(`${col} = $${idx++}`);
      const cleaned = typeof fields[key] === 'string' ? fields[key].trim() : '';
      params.push(cleaned || null);
    } else {
      sets.push(`${col} = $${idx++}`);
      params.push(fields[key]);
    }
  }
  if (sets.length === 0) return;
  params.push(userId, slug);
  await q(
    `UPDATE problems SET ${sets.join(', ')} WHERE user_id = $${idx++} AND slug = $${idx}`,
    params
  );
}

export async function deleteProblem(slug, userId = DEFAULT_USER_ID) {
  await q('DELETE FROM problems WHERE user_id = $1 AND slug = $2', [userId, slug]);
  await q('DELETE FROM card_reviews WHERE user_id = $1 AND slug = $2', [userId, slug]);
  const { rows } = await q('SELECT * FROM daily_sets WHERE user_id = $1', [userId]);
  for (const row of rows) {
    const slugs = parseJsonField(row.slugs, []).filter((s) => s !== slug);
    const completed = parseJsonField(row.completed_slugs, []).filter((s) => s !== slug);
    const quiz = row.quiz ? parseJsonField(row.quiz, []).filter((item) => item.slug !== slug) : null;
    const quizResults = { ...parseJsonField(row.quiz_results, {}) };
    delete quizResults[slug];
    await q(
      'UPDATE daily_sets SET slugs = $1::jsonb, completed_slugs = $2::jsonb, quiz = $3::jsonb, quiz_results = $4::jsonb WHERE user_id = $5 AND date = $6',
      [
        JSON.stringify(slugs),
        JSON.stringify(completed),
        quiz ? JSON.stringify(quiz) : null,
        JSON.stringify(quizResults),
        userId,
        row.date,
      ]
    );
  }
  const { rows: meta } = await q(
    "SELECT value FROM app_meta WHERE user_id = $1 AND key = 'daily_cycle_seen'",
    [userId]
  );
  if (meta[0]) {
    const filtered = parseJsonField(meta[0].value, []).filter((s) => s !== slug);
    await setCycleSeenSlugs(filtered, userId);
  }
}

export async function getSubmissionIdForSlug(slug, userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT submission_id FROM problems WHERE user_id = $1 AND slug = $2',
    [userId, slug]
  );
  return rows[0]?.submission_id ?? null;
}

export async function slugExists(slug, userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT 1 FROM problems WHERE user_id = $1 AND slug = $2', [
    userId,
    slug,
  ]);
  return rows.length > 0;
}

export async function listProblems(
  { difficulty, tag, q: search, source, platform, company, bookmark } = {},
  userId = DEFAULT_USER_ID
) {
  let sql = `SELECT slug, question_id as "questionId", title, difficulty, tags, lang, submitted_at as "submittedAt",
                    source, platform, companies, bookmark_category as "bookmarkCategory"
             FROM problems WHERE user_id = $1`;
  const params = [userId];
  let idx = 2;
  if (difficulty) {
    sql += ` AND difficulty = $${idx++}`;
    params.push(difficulty);
  }
  if (tag) {
    sql += ` AND tags ? $${idx++}`;
    params.push(tag);
  }
  if (search) {
    sql += ` AND title ILIKE $${idx++}`;
    params.push(`%${search}%`);
  }
  if (source === 'own') {
    sql += " AND source = 'own'";
  } else if (source === 'public') {
    sql += " AND source != 'own'";
  }
  if (platform) {
    sql += ` AND platform = $${idx++}`;
    params.push(platform);
  }
  if (company) {
    sql += ` AND companies ? $${idx++}`;
    params.push(company);
  }
  if (bookmark === '__all__') {
    sql += " AND bookmark_category IS NOT NULL AND bookmark_category != ''";
  } else if (bookmark) {
    sql += ` AND bookmark_category = $${idx++}`;
    params.push(bookmark);
  }
  sql += ' ORDER BY title ASC';
  const { rows } = await q(sql, params);
  return rows.map((row) => ({
    ...row,
    submittedAt: Number(row.submittedAt || 0),
    tags: parseJsonField(row.tags, []),
    companies: parseJsonField(row.companies, []),
    bookmarkCategory: row.bookmarkCategory || null,
  }));
}

function mapProblemRow(row) {
  return {
    slug: row.slug,
    questionId: row.question_id,
    title: row.title,
    difficulty: row.difficulty,
    tags: parseJsonField(row.tags, []),
    contentHtml: row.content_html,
    sampleTestcase: row.sample_testcase,
    exampleTestcases: row.example_testcases,
    code: row.code,
    lang: row.lang,
    submittedAt: Number(row.submitted_at || 0),
    syncedAt: Number(row.synced_at || 0),
    source: row.source,
    platform: row.platform,
    sourceUrl: row.source_url,
    companies: parseJsonField(row.companies, []),
    bookmarkCategory: row.bookmark_category || null,
  };
}

export async function getProblem(slug, userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT * FROM problems WHERE user_id = $1 AND slug = $2', [
    userId,
    slug,
  ]);
  return rows[0] ? mapProblemRow(rows[0]) : null;
}

export async function getProblemsBySlugs(slugs = [], userId = DEFAULT_USER_ID) {
  if (!Array.isArray(slugs) || slugs.length === 0) return [];
  const { rows } = await q(
    'SELECT * FROM problems WHERE user_id = $1 AND slug = ANY($2::text[])',
    [userId, slugs]
  );
  const bySlug = new Map(rows.map((r) => [r.slug, mapProblemRow(r)]));
  return slugs.map((s) => bySlug.get(s)).filter(Boolean);
}

export async function listBookmarkCategories(userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    "SELECT DISTINCT bookmark_category FROM problems WHERE user_id = $1 AND bookmark_category IS NOT NULL AND bookmark_category != '' ORDER BY bookmark_category ASC",
    [userId]
  );
  return rows.map((r) => r.bookmark_category);
}

export async function setProblemCompanies(slug, companies, userId = DEFAULT_USER_ID) {
  await q('UPDATE problems SET companies = $1::jsonb WHERE user_id = $2 AND slug = $3', [
    JSON.stringify(companies),
    userId,
    slug,
  ]);
}

export async function getAllLeetCodeSlugs(userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    "SELECT slug FROM problems WHERE user_id = $1 AND platform = 'leetcode'",
    [userId]
  );
  return rows.map((r) => r.slug);
}

export async function listAllCompanies(userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT companies FROM problems WHERE user_id = $1', [userId]);
  const set = new Set();
  for (const row of rows) {
    for (const c of parseJsonField(row.companies, [])) set.add(c);
  }
  return [...set].sort();
}

export async function listSolvedProblems(userId = DEFAULT_USER_ID) {
  let { rows } = await q(
    "SELECT slug, tags FROM problems WHERE user_id = $1 AND source = 'own'",
    [userId]
  );
  if (rows.length === 0) {
    ({ rows } = await q('SELECT slug, tags FROM problems WHERE user_id = $1', [userId]));
  }
  return rows.map((row) => ({ slug: row.slug, tags: parseJsonField(row.tags, []) }));
}

export async function allTags(userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT tags FROM problems WHERE user_id = $1', [userId]);
  const set = new Set();
  for (const row of rows) {
    for (const t of parseJsonField(row.tags, [])) set.add(t);
  }
  return [...set].sort();
}

export async function pingActivity(userId = DEFAULT_USER_ID) {
  const date = todayStr();
  await q(
    `INSERT INTO activity (user_id, date, count, points) VALUES ($1, $2, 1, 0)
     ON CONFLICT(user_id, date) DO UPDATE SET count = activity.count + 1`,
    [userId, date]
  );
}

export async function addPoints(date, amount, countDelta = 0, userId = DEFAULT_USER_ID) {
  await q(
    `INSERT INTO activity (user_id, date, count, points) VALUES ($1, $2, $3, $4)
     ON CONFLICT(user_id, date) DO UPDATE SET
       count = activity.count + EXCLUDED.count,
       points = activity.points + EXCLUDED.points`,
    [userId, date, countDelta, amount]
  );
}

export async function getActivity(days = 140, userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT date, count, points FROM activity WHERE user_id = $1 ORDER BY date DESC LIMIT $2',
    [userId, days]
  );
  return computeActivitySeries(rows, days);
}

export async function getCardSrsMap(userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT slug, last_reviewed_at, ease_factor, interval_days, reps, due_date FROM card_reviews WHERE user_id = $1',
    [userId]
  );
  return new Map(
    rows.map((r) => [
      r.slug,
      {
        lastReviewedAt: r.last_reviewed_at,
        easeFactor: r.ease_factor,
        intervalDays: r.interval_days,
        reps: r.reps,
        dueDate: r.due_date,
      },
    ])
  );
}

export async function updateCardSrs(slug, srs, date, userId = DEFAULT_USER_ID) {
  await q(
    `INSERT INTO card_reviews (user_id, slug, last_reviewed_at, ease_factor, interval_days, reps, due_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT(user_id, slug) DO UPDATE SET
       last_reviewed_at = EXCLUDED.last_reviewed_at,
       ease_factor = EXCLUDED.ease_factor,
       interval_days = EXCLUDED.interval_days,
       reps = EXCLUDED.reps,
       due_date = EXCLUDED.due_date`,
    [userId, slug, date, srs.easeFactor, srs.intervalDays, srs.reps, srs.dueDate]
  );
}

export async function getDailySet(date, userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT * FROM daily_sets WHERE user_id = $1 AND date = $2', [
    userId,
    date,
  ]);
  const row = rows[0];
  if (!row) return null;
  return {
    date: row.date,
    slugs: parseJsonField(row.slugs, []),
    completedSlugs: parseJsonField(row.completed_slugs, []),
    quiz: row.quiz ? parseJsonField(row.quiz, null) : null,
    quizResults: parseJsonField(row.quiz_results, {}),
  };
}

export async function saveDailySet(date, slugs, userId = DEFAULT_USER_ID) {
  await q(
    `INSERT INTO daily_sets (user_id, date, slugs, completed_slugs, quiz, quiz_results)
     VALUES ($1, $2, $3::jsonb, '[]'::jsonb, NULL, '{}'::jsonb)
     ON CONFLICT(user_id, date) DO UPDATE SET
       slugs = CASE WHEN daily_sets.slugs = '[]'::jsonb THEN EXCLUDED.slugs ELSE daily_sets.slugs END`,
    [userId, date, JSON.stringify(slugs)]
  );
  return getDailySet(date, userId);
}

export async function appendDailySlugs(date, newSlugs, userId = DEFAULT_USER_ID) {
  const set = await getDailySet(date, userId);
  if (!set) return null;
  const merged = [...set.slugs, ...newSlugs];
  await q('UPDATE daily_sets SET slugs = $1::jsonb WHERE user_id = $2 AND date = $3', [
    JSON.stringify(merged),
    userId,
    date,
  ]);
  return getDailySet(date, userId);
}

export async function markDailyCardComplete(date, slug, userId = DEFAULT_USER_ID) {
  const set = await getDailySet(date, userId);
  if (!set) return null;
  if (!set.completedSlugs.includes(slug)) {
    set.completedSlugs.push(slug);
    await q(
      'UPDATE daily_sets SET completed_slugs = $1::jsonb WHERE user_id = $2 AND date = $3',
      [JSON.stringify(set.completedSlugs), userId, date]
    );
  }
  return getDailySet(date, userId);
}

export async function saveDailyQuiz(date, quiz, userId = DEFAULT_USER_ID) {
  await q('UPDATE daily_sets SET quiz = $1::jsonb WHERE user_id = $2 AND date = $3', [
    JSON.stringify(quiz),
    userId,
    date,
  ]);
}

export async function saveDailyQuizAnswer(date, slug, correct, userId = DEFAULT_USER_ID) {
  const set = await getDailySet(date, userId);
  if (!set) return null;
  set.quizResults[slug] = correct;
  await q('UPDATE daily_sets SET quiz_results = $1::jsonb WHERE user_id = $2 AND date = $3', [
    JSON.stringify(set.quizResults),
    userId,
    date,
  ]);
  return getDailySet(date, userId);
}

export async function getCycleSeenSlugs(today = todayStr(), userId = DEFAULT_USER_ID) {
  const hasDaily = (
    await q('SELECT 1 FROM daily_sets WHERE user_id = $1 LIMIT 1', [userId])
  ).rows.length > 0;
  const hasReviews = (
    await q('SELECT 1 FROM card_reviews WHERE user_id = $1 LIMIT 1', [userId])
  ).rows.length > 0;
  if (!hasDaily && !hasReviews) return [];

  const { rows } = await q(
    "SELECT value FROM app_meta WHERE user_id = $1 AND key = 'daily_cycle_seen'",
    [userId]
  );
  if (rows[0]) return parseJsonField(rows[0].value, []);

  const seen = new Set();
  const revRows = (await q('SELECT slug FROM card_reviews WHERE user_id = $1', [userId])).rows;
  for (const r of revRows) seen.add(r.slug);
  const dailyRows = (
    await q('SELECT slugs FROM daily_sets WHERE user_id = $1 AND date < $2', [userId, today])
  ).rows;
  for (const r of dailyRows) {
    for (const s of parseJsonField(r.slugs, [])) seen.add(s);
  }
  return [...seen];
}

export async function setCycleSeenSlugs(slugs, userId = DEFAULT_USER_ID) {
  await q(
    `INSERT INTO app_meta (user_id, key, value) VALUES ($1, 'daily_cycle_seen', $2::jsonb)
     ON CONFLICT(user_id, key) DO UPDATE SET value = EXCLUDED.value`,
    [userId, JSON.stringify(slugs)]
  );
}

export async function getPreviousDailySlugs(today = todayStr(), userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT slugs FROM daily_sets WHERE user_id = $1 AND date < $2 ORDER BY date DESC LIMIT 1',
    [userId, today]
  );
  return rows[0] ? parseJsonField(rows[0].slugs, []) : [];
}

export async function recordReviewEvent(event, userId = DEFAULT_USER_ID) {
  const id = event.id || crypto.randomUUID();
  const now = event.reviewedAt ?? Math.floor(Date.now() / 1000);
  await q(
    `INSERT INTO review_events (
      id, user_id, slug, topic, difficulty, correct, error_category,
      hint_used, reps_before, interval_before, ease_before,
      days_since_last, past_accuracy, reviewed_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      userId,
      event.slug,
      event.topic || 'Untagged',
      event.difficulty || 'Medium',
      !!event.correct,
      event.errorCategory || (event.correct ? 'none' : 'general'),
      !!event.hintUsed,
      event.repsBefore ?? 0,
      event.intervalBefore ?? 0,
      event.easeBefore ?? 2.5,
      event.daysSinceLast ?? 0,
      event.pastAccuracy ?? 0.5,
      now,
    ]
  );
  return id;
}

export async function listReviewEvents(userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT * FROM review_events WHERE user_id = $1 ORDER BY reviewed_at ASC',
    [userId]
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    slug: r.slug,
    topic: r.topic,
    difficulty: r.difficulty,
    correct: !!r.correct,
    errorCategory: r.error_category,
    hintUsed: !!r.hint_used,
    repsBefore: Number(r.reps_before || 0),
    intervalBefore: Number(r.interval_before || 0),
    easeBefore: Number(r.ease_before || 2.5),
    daysSinceLast: Number(r.days_since_last || 0),
    pastAccuracy: Number(r.past_accuracy ?? 0.5),
    reviewedAt: Number(r.reviewed_at || 0),
  }));
}

export async function recordSubmissionAttempts(attempts = [], userId = DEFAULT_USER_ID) {
  if (!Array.isArray(attempts) || attempts.length === 0) return;
  const valid = attempts.filter((a) => Boolean(a?.slug));
  const CHUNK = 100;
  for (let i = 0; i < valid.length; i += CHUNK) {
    const slice = valid.slice(i, i + CHUNK);
    const values = [];
    const params = [];
    let p = 1;
    for (const a of slice) {
      const subId = a.submissionId ? String(a.submissionId) : `attempt-${crypto.randomUUID()}`;
      values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
      params.push(
        userId,
        subId,
        String(a.slug),
        String(a.status || 'Unknown'),
        !!a.accepted,
        a.lang ? String(a.lang) : '',
        Number(a.submittedAt || Math.floor(Date.now() / 1000))
      );
    }
    await q(
      `INSERT INTO submission_attempts (user_id, submission_id, slug, status, accepted, lang, submitted_at)
       VALUES ${values.join(', ')}
       ON CONFLICT(user_id, submission_id) DO NOTHING`,
      params
    );
  }
}

export async function listSubmissionAttempts(userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT * FROM submission_attempts WHERE user_id = $1 ORDER BY submitted_at DESC',
    [userId]
  );
  return rows.map((r) => ({
    submissionId: r.submission_id,
    slug: r.slug,
    status: r.status,
    accepted: !!r.accepted,
    lang: r.lang || '',
    submittedAt: Number(r.submitted_at || 0),
  }));
}

export async function saveJobRecord({
  id,
  userId = DEFAULT_USER_ID,
  type,
  status = 'queued',
  progress = 0,
  message = '',
}) {
  const now = Math.floor(Date.now() / 1000);
  await q(
    `INSERT INTO job_logs (id, user_id, type, status, progress, message, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, userId, type, status, progress, message, now, now]
  );
}

export async function updateJobRecord(id, { status, progress, message, result, error }) {
  const now = Math.floor(Date.now() / 1000);
  await q(
    `UPDATE job_logs SET
       status = COALESCE($1, status),
       progress = COALESCE($2, progress),
       message = COALESCE($3, message),
       result = CASE WHEN $4::jsonb IS NOT NULL THEN $4::jsonb ELSE result END,
       error = COALESCE($5, error),
       updated_at = $6
     WHERE id = $7`,
    [
      status ?? null,
      progress ?? null,
      message ?? null,
      result !== undefined ? JSON.stringify(result) : null,
      error ?? null,
      now,
      id,
    ]
  );
}

export async function getJobRecord(id, userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT * FROM job_logs WHERE id = $1 AND user_id = $2', [id, userId]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    status: row.status,
    progress: Number(row.progress || 0),
    message: row.message || '',
    result: row.result ? parseJsonField(row.result, null) : null,
    error: row.error || null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export async function getRecentReminderCatUrls(limit = 30, userId = DEFAULT_USER_ID) {
  const { rows } = await q(
    'SELECT cat_url FROM reminder_log WHERE user_id = $1 AND cat_url IS NOT NULL ORDER BY sent_at DESC LIMIT $2',
    [userId, limit]
  );
  return rows.map((r) => r.cat_url);
}

export async function recordReminderSent(date, catUrl, userId = DEFAULT_USER_ID) {
  await q(
    `INSERT INTO reminder_log (user_id, date, cat_url, sent_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT(user_id, date) DO UPDATE SET cat_url = EXCLUDED.cat_url, sent_at = EXCLUDED.sent_at`,
    [userId, date, catUrl || null, Math.floor(Date.now() / 1000)]
  );
}

export async function listAllProblemDetails(userId = DEFAULT_USER_ID) {
  const { rows } = await q('SELECT * FROM problems WHERE user_id = $1 ORDER BY title ASC', [
    userId,
  ]);
  return rows.map((row) => ({
    slug: row.slug,
    questionId: row.question_id,
    title: row.title,
    difficulty: row.difficulty,
    tags: parseJsonField(row.tags, []),
    contentHtml: row.content_html,
    sampleTestcase: row.sample_testcase,
    exampleTestcases: row.example_testcases,
    code: row.code,
    lang: row.lang,
    submissionId: row.submission_id ?? null,
    submittedAt: Number(row.submitted_at || 0),
    syncedAt: Number(row.synced_at || 0),
    source: row.source,
    platform: row.platform,
    sourceUrl: row.source_url,
    companies: parseJsonField(row.companies, []),
    bookmarkCategory: row.bookmark_category || null,
  }));
}

export async function exportFullBackup(userId = DEFAULT_USER_ID) {
  const problems = await listAllProblemDetails(userId);
  const activity = (
    await q('SELECT date, count, points FROM activity WHERE user_id = $1 ORDER BY date ASC', [
      userId,
    ])
  ).rows;
  const cardReviews = (
    await q('SELECT * FROM card_reviews WHERE user_id = $1', [userId])
  ).rows.map((r) => ({
    slug: r.slug,
    lastReviewedAt: r.last_reviewed_at,
    easeFactor: r.ease_factor,
    intervalDays: r.interval_days,
    reps: r.reps,
    dueDate: r.due_date,
  }));
  const dailySets = (
    await q('SELECT * FROM daily_sets WHERE user_id = $1', [userId])
  ).rows.map((row) => ({
    date: row.date,
    slugs: parseJsonField(row.slugs, []),
    completedSlugs: parseJsonField(row.completed_slugs, []),
    quiz: row.quiz ? parseJsonField(row.quiz, null) : null,
    quizResults: parseJsonField(row.quiz_results, {}),
  }));
  const cycleRows = (
    await q("SELECT value FROM app_meta WHERE user_id = $1 AND key = 'daily_cycle_seen'", [
      userId,
    ])
  ).rows;
  const cycleSeenSlugs = cycleRows[0] ? parseJsonField(cycleRows[0].value, undefined) : undefined;
  return { version: 1, problems, activity, cardReviews, dailySets, cycleSeenSlugs };
}

export async function importFullBackup(backup, userId = DEFAULT_USER_ID) {
  if (!backup || !Array.isArray(backup.problems)) {
    throw new Error('Invalid backup format.');
  }
  for (const p of backup.problems || []) {
    await upsertProblem(
      {
        slug: p.slug,
        questionId: p.questionId ?? null,
        title: p.title,
        difficulty: p.difficulty || 'Medium',
        tags: Array.isArray(p.tags) ? p.tags : [],
        contentHtml: p.contentHtml || '',
        sampleTestcase: p.sampleTestcase || '',
        exampleTestcases: p.exampleTestcases || '',
        code: p.code || '',
        lang: p.lang || 'plaintext',
        submissionId: p.submissionId ?? null,
        submittedAt: p.submittedAt ?? 0,
        syncedAt: p.syncedAt ?? 0,
        source: p.source || 'manual',
        platform: p.platform || 'leetcode',
        sourceUrl: p.sourceUrl ?? null,
      },
      userId
    );
    if (Array.isArray(p.companies) && p.companies.length > 0) {
      await setProblemCompanies(p.slug, p.companies, userId);
    }
    if (p.bookmarkCategory) {
      await updateProblemFields(p.slug, { bookmarkCategory: p.bookmarkCategory }, userId);
    }
  }
  for (const a of backup.activity || []) {
    await q(
      `INSERT INTO activity (user_id, date, count, points) VALUES ($1, $2, $3, $4)
       ON CONFLICT(user_id, date) DO UPDATE SET
         count = GREATEST(activity.count, EXCLUDED.count),
         points = GREATEST(activity.points, EXCLUDED.points)`,
      [userId, a.date, a.count ?? 0, a.points ?? 0]
    );
  }
  for (const r of backup.cardReviews || []) {
    await updateCardSrs(
      r.slug,
      {
        easeFactor: r.easeFactor ?? 2.5,
        intervalDays: r.intervalDays ?? 0,
        reps: r.reps ?? 0,
        dueDate: r.dueDate ?? null,
      },
      r.lastReviewedAt || todayStr(),
      userId
    );
  }
  for (const d of backup.dailySets || []) {
    await q(
      `INSERT INTO daily_sets (user_id, date, slugs, completed_slugs, quiz, quiz_results)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb)
       ON CONFLICT(user_id, date) DO UPDATE SET
         slugs = EXCLUDED.slugs,
         completed_slugs = EXCLUDED.completed_slugs,
         quiz = EXCLUDED.quiz,
         quiz_results = EXCLUDED.quiz_results`,
      [
        userId,
        d.date,
        JSON.stringify(d.slugs || []),
        JSON.stringify(d.completedSlugs || []),
        d.quiz ? JSON.stringify(d.quiz) : null,
        JSON.stringify(d.quizResults || {}),
      ]
    );
  }
  if (Array.isArray(backup.cycleSeenSlugs)) {
    await setCycleSeenSlugs(backup.cycleSeenSlugs, userId);
  }
}
