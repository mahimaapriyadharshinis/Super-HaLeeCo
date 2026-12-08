import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptSecret, decryptSecret } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.HALEECO_DB_PATH || path.join(__dirname, '..', 'flashcards.db');

export const DEFAULT_USER_ID = 'default';

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

function columnNames(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function tableExists(table) {
  return !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    .get(table);
}

// Create new multi-user schema or cleanly migrate legacy single-user tables to user_id-scoped PKs.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    email TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    extension_token_hash TEXT UNIQUE,
    leetcode_session TEXT,
    leetcode_csrftoken TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    slug TEXT NOT NULL,
    topic TEXT,
    difficulty TEXT,
    correct INTEGER NOT NULL,
    error_category TEXT,
    hint_used INTEGER NOT NULL DEFAULT 0,
    reps_before INTEGER NOT NULL DEFAULT 0,
    interval_before INTEGER NOT NULL DEFAULT 0,
    ease_before REAL NOT NULL DEFAULT 2.5,
    days_since_last INTEGER NOT NULL DEFAULT 0,
    past_accuracy REAL NOT NULL DEFAULT 0.5,
    reviewed_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS job_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    result TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

function initOrMigrateScopedTables() {
  const migrate = db.transaction(() => {
    if (!tableExists('problems')) {
      db.exec(`
        CREATE TABLE problems (
          user_id TEXT NOT NULL DEFAULT 'default',
          slug TEXT NOT NULL,
          question_id TEXT,
          title TEXT NOT NULL,
          difficulty TEXT,
          tags TEXT,
          content_html TEXT,
          sample_testcase TEXT,
          example_testcases TEXT,
          code TEXT,
          lang TEXT,
          submission_id TEXT,
          submitted_at INTEGER,
          synced_at INTEGER,
          source TEXT NOT NULL DEFAULT 'own',
          platform TEXT NOT NULL DEFAULT 'leetcode',
          source_url TEXT,
          companies TEXT NOT NULL DEFAULT '[]',
          bookmark_category TEXT,
          PRIMARY KEY (user_id, slug)
        );
      `);
    } else if (!columnNames('problems').includes('user_id')) {
      const cols = columnNames('problems');
      const hasSource = cols.includes('source');
      const hasPlatform = cols.includes('platform');
      const hasSourceUrl = cols.includes('source_url');
      const hasCompanies = cols.includes('companies');
      const hasBookmark = cols.includes('bookmark_category');
      db.exec(`
        CREATE TABLE problems_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          slug TEXT NOT NULL,
          question_id TEXT,
          title TEXT NOT NULL,
          difficulty TEXT,
          tags TEXT,
          content_html TEXT,
          sample_testcase TEXT,
          example_testcases TEXT,
          code TEXT,
          lang TEXT,
          submission_id TEXT,
          submitted_at INTEGER,
          synced_at INTEGER,
          source TEXT NOT NULL DEFAULT 'own',
          platform TEXT NOT NULL DEFAULT 'leetcode',
          source_url TEXT,
          companies TEXT NOT NULL DEFAULT '[]',
          bookmark_category TEXT,
          PRIMARY KEY (user_id, slug)
        );
        INSERT INTO problems_v2 (
          user_id, slug, question_id, title, difficulty, tags, content_html,
          sample_testcase, example_testcases, code, lang, submission_id,
          submitted_at, synced_at, source, platform, source_url, companies, bookmark_category
        )
        SELECT
          'default', slug, question_id, title, difficulty, tags, content_html,
          sample_testcase, example_testcases, code, lang, submission_id,
          submitted_at, synced_at,
          ${hasSource ? 'source' : "'own'"},
          ${hasPlatform ? 'platform' : "'leetcode'"},
          ${hasSourceUrl ? 'source_url' : 'NULL'},
          ${hasCompanies ? 'companies' : "'[]'"},
          ${hasBookmark ? 'bookmark_category' : 'NULL'}
        FROM problems;
        DROP TABLE problems;
        ALTER TABLE problems_v2 RENAME TO problems;
      `);
    }

    if (!tableExists('activity')) {
      db.exec(`
        CREATE TABLE activity (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          points INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, date)
        );
      `);
    } else if (!columnNames('activity').includes('user_id')) {
      const hasPoints = columnNames('activity').includes('points');
      db.exec(`
        CREATE TABLE activity_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          points INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, date)
        );
        INSERT INTO activity_v2 (user_id, date, count, points)
        SELECT 'default', date, count, ${hasPoints ? 'points' : '0'} FROM activity;
        DROP TABLE activity;
        ALTER TABLE activity_v2 RENAME TO activity;
      `);
    }

    if (!tableExists('card_reviews')) {
      db.exec(`
        CREATE TABLE card_reviews (
          user_id TEXT NOT NULL DEFAULT 'default',
          slug TEXT NOT NULL,
          last_reviewed_at TEXT,
          ease_factor REAL NOT NULL DEFAULT 2.5,
          interval_days INTEGER NOT NULL DEFAULT 0,
          reps INTEGER NOT NULL DEFAULT 0,
          due_date TEXT,
          PRIMARY KEY (user_id, slug)
        );
      `);
    } else if (!columnNames('card_reviews').includes('user_id')) {
      const cols = columnNames('card_reviews');
      db.exec(`
        CREATE TABLE card_reviews_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          slug TEXT NOT NULL,
          last_reviewed_at TEXT,
          ease_factor REAL NOT NULL DEFAULT 2.5,
          interval_days INTEGER NOT NULL DEFAULT 0,
          reps INTEGER NOT NULL DEFAULT 0,
          due_date TEXT,
          PRIMARY KEY (user_id, slug)
        );
        INSERT INTO card_reviews_v2 (user_id, slug, last_reviewed_at, ease_factor, interval_days, reps, due_date)
        SELECT
          'default', slug, last_reviewed_at,
          ${cols.includes('ease_factor') ? 'ease_factor' : '2.5'},
          ${cols.includes('interval_days') ? 'interval_days' : '0'},
          ${cols.includes('reps') ? 'reps' : '0'},
          ${cols.includes('due_date') ? 'due_date' : 'NULL'}
        FROM card_reviews;
        DROP TABLE card_reviews;
        ALTER TABLE card_reviews_v2 RENAME TO card_reviews;
      `);
    }

    if (!tableExists('daily_sets')) {
      db.exec(`
        CREATE TABLE daily_sets (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          slugs TEXT NOT NULL,
          completed_slugs TEXT NOT NULL DEFAULT '[]',
          quiz TEXT,
          quiz_results TEXT NOT NULL DEFAULT '{}',
          PRIMARY KEY (user_id, date)
        );
      `);
    } else if (!columnNames('daily_sets').includes('user_id')) {
      db.exec(`
        CREATE TABLE daily_sets_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          slugs TEXT NOT NULL,
          completed_slugs TEXT NOT NULL DEFAULT '[]',
          quiz TEXT,
          quiz_results TEXT NOT NULL DEFAULT '{}',
          PRIMARY KEY (user_id, date)
        );
        INSERT INTO daily_sets_v2 (user_id, date, slugs, completed_slugs, quiz, quiz_results)
        SELECT 'default', date, slugs, completed_slugs, quiz, quiz_results FROM daily_sets;
        DROP TABLE daily_sets;
        ALTER TABLE daily_sets_v2 RENAME TO daily_sets;
      `);
    }

    if (!tableExists('app_meta')) {
      db.exec(`
        CREATE TABLE app_meta (
          user_id TEXT NOT NULL DEFAULT 'default',
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (user_id, key)
        );
      `);
    } else if (!columnNames('app_meta').includes('user_id')) {
      db.exec(`
        CREATE TABLE app_meta_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (user_id, key)
        );
        INSERT INTO app_meta_v2 (user_id, key, value)
        SELECT 'default', key, value FROM app_meta;
        DROP TABLE app_meta;
        ALTER TABLE app_meta_v2 RENAME TO app_meta;
      `);
    }

    if (!tableExists('reminder_log')) {
      db.exec(`
        CREATE TABLE reminder_log (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          cat_url TEXT,
          sent_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, date)
        );
      `);
    } else if (!columnNames('reminder_log').includes('user_id')) {
      db.exec(`
        CREATE TABLE reminder_log_v2 (
          user_id TEXT NOT NULL DEFAULT 'default',
          date TEXT NOT NULL,
          cat_url TEXT,
          sent_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, date)
        );
        INSERT INTO reminder_log_v2 (user_id, date, cat_url, sent_at)
        SELECT 'default', date, cat_url, sent_at FROM reminder_log;
        DROP TABLE reminder_log;
        ALTER TABLE reminder_log_v2 RENAME TO reminder_log;
      `);
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS submission_attempts (
        user_id TEXT NOT NULL DEFAULT 'default',
        submission_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        status TEXT NOT NULL,
        accepted INTEGER NOT NULL DEFAULT 0,
        lang TEXT,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, submission_id)
      );
      CREATE INDEX IF NOT EXISTS idx_attempts_user_slug ON submission_attempts (user_id, slug);
    `);
  });
  migrate();
}

initOrMigrateScopedTables();

// ---- Users / Auth ----

export function createUser({ id = crypto.randomUUID(), username, email = null, passwordHash }) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, username, email || null, passwordHash, now);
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

export function findUserById(id) {
  const row = db
    .prepare(
      `SELECT id, username, email, password_hash as passwordHash,
              extension_token_hash as extensionTokenHash,
              leetcode_session as leetcodeSession,
              leetcode_csrftoken as leetcodeCsrfToken,
              created_at as createdAt
       FROM users WHERE id = ?`
    )
    .get(id);
  return decryptUserRow(row);
}

export function findUserByLogin(emailOrUsername) {
  const needle = String(emailOrUsername || '').trim();
  const row = db
    .prepare(
      `SELECT id, username, email, password_hash as passwordHash,
              extension_token_hash as extensionTokenHash,
              leetcode_session as leetcodeSession,
              leetcode_csrftoken as leetcodeCsrfToken,
              created_at as createdAt
       FROM users WHERE LOWER(username) = LOWER(?) OR (email IS NOT NULL AND LOWER(email) = LOWER(?))`
    )
    .get(needle, needle);
  return decryptUserRow(row);
}

export function findUserByExtensionTokenHash(tokenHash) {
  const row = db
    .prepare(
      `SELECT id, username, email, extension_token_hash as extensionTokenHash,
              leetcode_session as leetcodeSession,
              leetcode_csrftoken as leetcodeCsrfToken,
              created_at as createdAt
       FROM users WHERE extension_token_hash = ?`
    )
    .get(tokenHash);
  return decryptUserRow(row);
}

export function setUserExtensionTokenHash(userId, tokenHash) {
  db.prepare('UPDATE users SET extension_token_hash = ? WHERE id = ?').run(tokenHash, userId);
}

export function setUserLeetCodeCreds(userId, session, csrfToken) {
  db.prepare('UPDATE users SET leetcode_session = ?, leetcode_csrftoken = ? WHERE id = ?').run(
    session ? encryptSecret(session) : null,
    csrfToken ? encryptSecret(csrfToken) : null,
    userId
  );
}

// ---- Problems ----

export function upsertProblem(problem, userId = DEFAULT_USER_ID) {
  const uid = problem.userId || userId || DEFAULT_USER_ID;
  const stmt = db.prepare(`
    INSERT INTO problems (
      user_id, slug, question_id, title, difficulty, tags, content_html,
      sample_testcase, example_testcases, code, lang,
      submission_id, submitted_at, synced_at, source, platform, source_url
    ) VALUES (
      @userId, @slug, @questionId, @title, @difficulty, @tags, @contentHtml,
      @sampleTestcase, @exampleTestcases, @code, @lang,
      @submissionId, @submittedAt, @syncedAt, @source, @platform, @sourceUrl
    )
    ON CONFLICT(user_id, slug) DO UPDATE SET
      question_id = excluded.question_id,
      title = excluded.title,
      difficulty = excluded.difficulty,
      tags = excluded.tags,
      content_html = excluded.content_html,
      sample_testcase = excluded.sample_testcase,
      example_testcases = excluded.example_testcases,
      code = excluded.code,
      lang = excluded.lang,
      submission_id = excluded.submission_id,
      submitted_at = excluded.submitted_at,
      synced_at = excluded.synced_at,
      source = excluded.source,
      platform = excluded.platform,
      source_url = excluded.source_url
  `);
  stmt.run({
    userId: uid,
    questionId: null,
    difficulty: 'Medium',
    tags: '[]',
    contentHtml: '',
    sampleTestcase: '',
    exampleTestcases: '',
    code: '',
    lang: 'plaintext',
    submissionId: null,
    submittedAt: 0,
    syncedAt: 0,
    source: 'own',
    platform: 'leetcode',
    sourceUrl: null,
    ...problem,
  });
}

export function updateProblemFields(slug, fields, userId = DEFAULT_USER_ID) {
  const allowed = ['title', 'difficulty', 'tags', 'contentHtml', 'code', 'lang', 'bookmarkCategory'];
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
  const params = {};
  for (const key of allowed) {
    if (fields[key] === undefined) continue;
    sets.push(`${colMap[key]} = @${key}`);
    if (key === 'tags') {
      params[key] = JSON.stringify(fields[key]);
    } else if (key === 'bookmarkCategory') {
      const cleaned = typeof fields[key] === 'string' ? fields[key].trim() : '';
      params[key] = cleaned || null;
    } else {
      params[key] = fields[key];
    }
  }
  if (sets.length === 0) return;
  params.slug = slug;
  params.userId = userId;
  db.prepare(`UPDATE problems SET ${sets.join(', ')} WHERE user_id = @userId AND slug = @slug`).run(params);
}

export function deleteProblem(slug, userId = DEFAULT_USER_ID) {
  const remove = db.transaction((uid, targetSlug) => {
    db.prepare('DELETE FROM problems WHERE user_id = ? AND slug = ?').run(uid, targetSlug);
    db.prepare('DELETE FROM card_reviews WHERE user_id = ? AND slug = ?').run(uid, targetSlug);
    const dailyRows = db.prepare('SELECT * FROM daily_sets WHERE user_id = ?').all(uid);
    for (const row of dailyRows) {
      const slugs = JSON.parse(row.slugs).filter((s) => s !== targetSlug);
      const completedSlugs = JSON.parse(row.completed_slugs).filter((s) => s !== targetSlug);
      const quiz = row.quiz ? JSON.parse(row.quiz).filter((q) => q.slug !== targetSlug) : null;
      const quizResults = JSON.parse(row.quiz_results);
      delete quizResults[targetSlug];
      db.prepare(
        'UPDATE daily_sets SET slugs = ?, completed_slugs = ?, quiz = ?, quiz_results = ? WHERE user_id = ? AND date = ?'
      ).run(
        JSON.stringify(slugs),
        JSON.stringify(completedSlugs),
        quiz ? JSON.stringify(quiz) : null,
        JSON.stringify(quizResults),
        uid,
        row.date
      );
    }
    const metaRow = db
      .prepare("SELECT value FROM app_meta WHERE user_id = ? AND key = 'daily_cycle_seen'")
      .get(uid);
    if (metaRow) {
      const filtered = JSON.parse(metaRow.value).filter((s) => s !== targetSlug);
      db.prepare("UPDATE app_meta SET value = ? WHERE user_id = ? AND key = 'daily_cycle_seen'").run(
        JSON.stringify(filtered),
        uid
      );
    }
  });
  remove(userId, slug);
}

export function getSubmissionIdForSlug(slug, userId = DEFAULT_USER_ID) {
  const row = db
    .prepare('SELECT submission_id FROM problems WHERE user_id = ? AND slug = ?')
    .get(userId, slug);
  return row?.submission_id ?? null;
}

export function slugExists(slug, userId = DEFAULT_USER_ID) {
  return !!db.prepare('SELECT 1 FROM problems WHERE user_id = ? AND slug = ?').get(userId, slug);
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

export function listProblems(
  { difficulty, tag, q, source, platform, company, bookmark } = {},
  userId = DEFAULT_USER_ID
) {
  let sql = `SELECT slug, question_id as questionId, title, difficulty, tags, lang, submitted_at as submittedAt, source, platform, companies, bookmark_category as bookmarkCategory
             FROM problems WHERE user_id = ?`;
  const params = [userId];
  if (difficulty) {
    sql += ' AND difficulty = ?';
    params.push(difficulty);
  }
  if (tag) {
    sql += " AND tags LIKE ? ESCAPE '\\'";
    params.push(`%"${escapeLike(tag)}"%`);
  }
  if (q) {
    sql += " AND title LIKE ? ESCAPE '\\'";
    params.push(`%${escapeLike(q)}%`);
  }
  if (source === 'own') {
    sql += " AND source = 'own'";
  } else if (source === 'public') {
    sql += " AND source != 'own'";
  }
  if (platform) {
    sql += ' AND platform = ?';
    params.push(platform);
  }
  if (company) {
    sql += " AND companies LIKE ? ESCAPE '\\'";
    params.push(`%"${escapeLike(company)}"%`);
  }
  if (bookmark === '__all__') {
    sql += " AND bookmark_category IS NOT NULL AND bookmark_category != ''";
  } else if (bookmark) {
    sql += ' AND bookmark_category = ?';
    params.push(bookmark);
  }
  sql += ' ORDER BY title ASC';
  return db
    .prepare(sql)
    .all(...params)
    .map((row) => ({
      ...row,
      tags: JSON.parse(row.tags || '[]'),
      companies: JSON.parse(row.companies || '[]'),
      bookmarkCategory: row.bookmarkCategory || null,
    }));
}

function mapProblemRow(row) {
  return {
    slug: row.slug,
    questionId: row.question_id,
    title: row.title,
    difficulty: row.difficulty,
    tags: JSON.parse(row.tags || '[]'),
    contentHtml: row.content_html,
    sampleTestcase: row.sample_testcase,
    exampleTestcases: row.example_testcases,
    code: row.code,
    lang: row.lang,
    submittedAt: row.submitted_at,
    syncedAt: row.synced_at,
    source: row.source,
    platform: row.platform,
    sourceUrl: row.source_url,
    companies: JSON.parse(row.companies || '[]'),
    bookmarkCategory: row.bookmark_category || null,
  };
}

export function getProblem(slug, userId = DEFAULT_USER_ID) {
  const row = db
    .prepare('SELECT * FROM problems WHERE user_id = ? AND slug = ?')
    .get(userId, slug);
  return row ? mapProblemRow(row) : null;
}

export function getProblemsBySlugs(slugs = [], userId = DEFAULT_USER_ID) {
  if (!Array.isArray(slugs) || slugs.length === 0) return [];
  const placeholders = slugs.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM problems WHERE user_id = ? AND slug IN (${placeholders})`)
    .all(userId, ...slugs);
  const bySlug = new Map(rows.map((r) => [r.slug, mapProblemRow(r)]));
  return slugs.map((s) => bySlug.get(s)).filter(Boolean);
}

export function listBookmarkCategories(userId = DEFAULT_USER_ID) {
  return db
    .prepare(
      "SELECT DISTINCT bookmark_category FROM problems WHERE user_id = ? AND bookmark_category IS NOT NULL AND bookmark_category != '' ORDER BY bookmark_category ASC"
    )
    .all(userId)
    .map((r) => r.bookmark_category);
}

export function setProblemCompanies(slug, companies, userId = DEFAULT_USER_ID) {
  db.prepare('UPDATE problems SET companies = ? WHERE user_id = ? AND slug = ?').run(
    JSON.stringify(companies),
    userId,
    slug
  );
}

export function getAllLeetCodeSlugs(userId = DEFAULT_USER_ID) {
  return db
    .prepare("SELECT slug FROM problems WHERE user_id = ? AND platform = 'leetcode'")
    .all(userId)
    .map((r) => r.slug);
}

export function listAllCompanies(userId = DEFAULT_USER_ID) {
  const rows = db
    .prepare("SELECT companies FROM problems WHERE user_id = ? AND companies != '[]'")
    .all(userId);
  const set = new Set();
  for (const row of rows) {
    for (const c of JSON.parse(row.companies || '[]')) set.add(c);
  }
  return [...set].sort();
}

export function listSolvedProblems(userId = DEFAULT_USER_ID) {
  let rows = db
    .prepare("SELECT slug, tags FROM problems WHERE user_id = ? AND source = 'own'")
    .all(userId);
  if (rows.length === 0) {
    rows = db.prepare('SELECT slug, tags FROM problems WHERE user_id = ?').all(userId);
  }
  return rows.map((row) => ({ slug: row.slug, tags: JSON.parse(row.tags || '[]') }));
}

export function allTags(userId = DEFAULT_USER_ID) {
  const rows = db.prepare('SELECT tags FROM problems WHERE user_id = ?').all(userId);
  const set = new Set();
  for (const row of rows) {
    for (const t of JSON.parse(row.tags || '[]')) set.add(t);
  }
  return [...set].sort();
}

export function formatLocalDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayStr() {
  return formatLocalDate(new Date());
}

export function computeActivitySeries(rows, days = 140) {
  const byDate = new Map(rows.map((r) => [r.date, { count: r.count, points: r.points }]));
  const series = [];
  const cursor = new Date();
  for (let i = 0; i < days; i++) {
    const d = formatLocalDate(cursor);
    const entry = byDate.get(d);
    series.push({ date: d, count: entry?.count ?? 0, points: entry?.points ?? 0 });
    cursor.setDate(cursor.getDate() - 1);
  }
  series.reverse();

  const isDayActive = (day) => day.count > 0 || day.points > 0;

  let currentStreak = 0;
  for (let i = series.length - 1; i >= 0; i--) {
    if (isDayActive(series[i])) currentStreak++;
    else break;
  }
  if (currentStreak === 0 && series.length > 1 && !isDayActive(series[series.length - 1])) {
    let i = series.length - 2;
    while (i >= 0 && isDayActive(series[i])) {
      currentStreak++;
      i--;
    }
  }

  let longestStreak = 0;
  let running = 0;
  for (const day of series) {
    if (isDayActive(day)) {
      running++;
      longestStreak = Math.max(longestStreak, running);
    } else {
      running = 0;
    }
  }

  return { series, currentStreak, longestStreak };
}

export function pingActivity(userId = DEFAULT_USER_ID) {
  const date = todayStr();
  db.prepare(
    `INSERT INTO activity (user_id, date, count, points) VALUES (?, ?, 1, 0)
     ON CONFLICT(user_id, date) DO UPDATE SET count = count + 1`
  ).run(userId, date);
}

export function addPoints(date, amount, countDelta = 0, userId = DEFAULT_USER_ID) {
  db.prepare(
    `INSERT INTO activity (user_id, date, count, points) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET
       count = count + excluded.count,
       points = points + excluded.points`
  ).run(userId, date, countDelta, amount);
}

export function getActivity(days = 140, userId = DEFAULT_USER_ID) {
  const rows = db
    .prepare('SELECT date, count, points FROM activity WHERE user_id = ? ORDER BY date DESC LIMIT ?')
    .all(userId, days);
  return computeActivitySeries(rows, days);
}

// ---- Card review / SM-2 state ----

export function getCardSrsMap(userId = DEFAULT_USER_ID) {
  const rows = db
    .prepare(
      'SELECT slug, last_reviewed_at, ease_factor, interval_days, reps, due_date FROM card_reviews WHERE user_id = ?'
    )
    .all(userId);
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

export function updateCardSrs(slug, srs, date, userId = DEFAULT_USER_ID) {
  db.prepare(
    `INSERT INTO card_reviews (user_id, slug, last_reviewed_at, ease_factor, interval_days, reps, due_date)
     VALUES (@userId, @slug, @date, @easeFactor, @intervalDays, @reps, @dueDate)
     ON CONFLICT(user_id, slug) DO UPDATE SET
       last_reviewed_at = excluded.last_reviewed_at,
       ease_factor = excluded.ease_factor,
       interval_days = excluded.interval_days,
       reps = excluded.reps,
       due_date = excluded.due_date`
  ).run({ userId, slug, date, ...srs });
}

// ---- Today's Work ----

export function getDailySet(date, userId = DEFAULT_USER_ID) {
  const row = db
    .prepare('SELECT * FROM daily_sets WHERE user_id = ? AND date = ?')
    .get(userId, date);
  if (!row) return null;
  return {
    date: row.date,
    slugs: JSON.parse(row.slugs),
    completedSlugs: JSON.parse(row.completed_slugs),
    quiz: row.quiz ? JSON.parse(row.quiz) : null,
    quizResults: JSON.parse(row.quiz_results),
  };
}

export function saveDailySet(date, slugs, userId = DEFAULT_USER_ID) {
  db.prepare(
    `INSERT INTO daily_sets (user_id, date, slugs, completed_slugs, quiz, quiz_results)
     VALUES (?, ?, ?, '[]', NULL, '{}')
     ON CONFLICT(user_id, date) DO UPDATE SET
       slugs = CASE WHEN daily_sets.slugs = '[]' THEN excluded.slugs ELSE daily_sets.slugs END`
  ).run(userId, date, JSON.stringify(slugs));
  return getDailySet(date, userId);
}

export function appendDailySlugs(date, newSlugs, userId = DEFAULT_USER_ID) {
  const set = getDailySet(date, userId);
  if (!set) return null;
  const merged = [...set.slugs, ...newSlugs];
  db.prepare('UPDATE daily_sets SET slugs = ? WHERE user_id = ? AND date = ?').run(
    JSON.stringify(merged),
    userId,
    date
  );
  return getDailySet(date, userId);
}

export function markDailyCardComplete(date, slug, userId = DEFAULT_USER_ID) {
  const set = getDailySet(date, userId);
  if (!set) return null;
  if (!set.completedSlugs.includes(slug)) {
    set.completedSlugs.push(slug);
    db.prepare('UPDATE daily_sets SET completed_slugs = ? WHERE user_id = ? AND date = ?').run(
      JSON.stringify(set.completedSlugs),
      userId,
      date
    );
  }
  return getDailySet(date, userId);
}

export function saveDailyQuiz(date, quiz, userId = DEFAULT_USER_ID) {
  db.prepare('UPDATE daily_sets SET quiz = ? WHERE user_id = ? AND date = ?').run(
    JSON.stringify(quiz),
    userId,
    date
  );
}

export function saveDailyQuizAnswer(date, slug, correct, userId = DEFAULT_USER_ID) {
  const set = getDailySet(date, userId);
  if (!set) return null;
  set.quizResults[slug] = correct;
  db.prepare('UPDATE daily_sets SET quiz_results = ? WHERE user_id = ? AND date = ?').run(
    JSON.stringify(set.quizResults),
    userId,
    date
  );
  return getDailySet(date, userId);
}

export function getCycleSeenSlugs(today = todayStr(), userId = DEFAULT_USER_ID) {
  const hasDaily = !!db
    .prepare('SELECT 1 FROM daily_sets WHERE user_id = ? LIMIT 1')
    .get(userId);
  const hasReviews = !!db
    .prepare('SELECT 1 FROM card_reviews WHERE user_id = ? LIMIT 1')
    .get(userId);
  if (!hasDaily && !hasReviews) return [];

  const row = db
    .prepare("SELECT value FROM app_meta WHERE user_id = ? AND key = 'daily_cycle_seen'")
    .get(userId);
  if (row) return JSON.parse(row.value);

  const seen = new Set();
  for (const r of db.prepare('SELECT slug FROM card_reviews WHERE user_id = ?').all(userId)) {
    seen.add(r.slug);
  }
  for (const r of db
    .prepare('SELECT slugs FROM daily_sets WHERE user_id = ? AND date < ?')
    .all(userId, today)) {
    for (const s of JSON.parse(r.slugs || '[]')) seen.add(s);
  }
  return [...seen];
}

export function setCycleSeenSlugs(slugs, userId = DEFAULT_USER_ID) {
  db.prepare(
    `INSERT INTO app_meta (user_id, key, value) VALUES (?, 'daily_cycle_seen', ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
  ).run(userId, JSON.stringify(slugs));
}

export function getPreviousDailySlugs(today = todayStr(), userId = DEFAULT_USER_ID) {
  const row = db
    .prepare(
      'SELECT slugs FROM daily_sets WHERE user_id = ? AND date < ? ORDER BY date DESC LIMIT 1'
    )
    .get(userId, today);
  return row ? JSON.parse(row.slugs || '[]') : [];
}

// ---- Review Events (Mistake Analysis + Retention ML) ----

export function recordReviewEvent(event, userId = DEFAULT_USER_ID) {
  const id = event.id || crypto.randomUUID();
  const now = event.reviewedAt ?? Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO review_events (
      id, user_id, slug, topic, difficulty, correct, error_category,
      hint_used, reps_before, interval_before, ease_before,
      days_since_last, past_accuracy, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    event.slug,
    event.topic || 'Untagged',
    event.difficulty || 'Medium',
    event.correct ? 1 : 0,
    event.errorCategory || (event.correct ? 'none' : 'general'),
    event.hintUsed ? 1 : 0,
    event.repsBefore ?? 0,
    event.intervalBefore ?? 0,
    event.easeBefore ?? 2.5,
    event.daysSinceLast ?? 0,
    event.pastAccuracy ?? 0.5,
    now
  );
  return id;
}

export function listReviewEvents(userId = DEFAULT_USER_ID) {
  return db
    .prepare('SELECT * FROM review_events WHERE user_id = ? ORDER BY reviewed_at ASC')
    .all(userId)
    .map((r) => ({
      id: r.id,
      userId: r.user_id,
      slug: r.slug,
      topic: r.topic,
      difficulty: r.difficulty,
      correct: !!r.correct,
      errorCategory: r.error_category,
      hintUsed: !!r.hint_used,
      repsBefore: r.reps_before,
      intervalBefore: r.interval_before,
      easeBefore: r.ease_before,
      daysSinceLast: r.days_since_last,
      pastAccuracy: r.past_accuracy,
      reviewedAt: r.reviewed_at,
    }));
}

export function recordSubmissionAttempts(attempts = [], userId = DEFAULT_USER_ID) {
  if (!Array.isArray(attempts) || attempts.length === 0) return;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO submission_attempts (user_id, submission_id, slug, status, accepted, lang, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMany = db.transaction((items) => {
    for (const a of items) {
      if (!a?.slug) continue;
      const subId = a.submissionId ? String(a.submissionId) : `attempt-${crypto.randomUUID()}`;
      stmt.run(
        userId,
        subId,
        String(a.slug),
        String(a.status || 'Unknown'),
        a.accepted ? 1 : 0,
        a.lang ? String(a.lang) : '',
        Number(a.submittedAt || Math.floor(Date.now() / 1000))
      );
    }
  });
  insertMany(attempts);
}

export function listSubmissionAttempts(userId = DEFAULT_USER_ID) {
  return db
    .prepare('SELECT * FROM submission_attempts WHERE user_id = ? ORDER BY submitted_at DESC')
    .all(userId)
    .map((r) => ({
      submissionId: r.submission_id,
      slug: r.slug,
      status: r.status,
      accepted: !!r.accepted,
      lang: r.lang || '',
      submittedAt: Number(r.submitted_at || 0),
    }));
}

// ---- Job logs ----

export function saveJobRecord({ id, userId = DEFAULT_USER_ID, type, status = 'queued', progress = 0, message = '' }) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO job_logs (id, user_id, type, status, progress, message, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, userId, type, status, progress, message, now, now);
}

export function updateJobRecord(id, { status, progress, message, result, error }) {
  const now = Math.floor(Date.now() / 1000);
  const existing = db.prepare('SELECT * FROM job_logs WHERE id = ?').get(id);
  if (!existing) return;
  db.prepare(
    `UPDATE job_logs SET status = ?, progress = ?, message = ?, result = ?, error = ?, updated_at = ? WHERE id = ?`
  ).run(
    status ?? existing.status,
    progress ?? existing.progress,
    message ?? existing.message,
    result !== undefined ? JSON.stringify(result) : existing.result,
    error !== undefined ? error : existing.error,
    now,
    id
  );
}

export function getJobRecord(id, userId = DEFAULT_USER_ID) {
  const row = db
    .prepare('SELECT * FROM job_logs WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    status: row.status,
    progress: row.progress,
    message: row.message || '',
    result: row.result ? JSON.parse(row.result) : null,
    error: row.error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---- Daily reminder history ----

export function getRecentReminderCatUrls(limit = 30, userId = DEFAULT_USER_ID) {
  return db
    .prepare(
      'SELECT cat_url FROM reminder_log WHERE user_id = ? AND cat_url IS NOT NULL ORDER BY sent_at DESC LIMIT ?'
    )
    .all(userId, limit)
    .map((r) => r.cat_url);
}

export function recordReminderSent(date, catUrl, userId = DEFAULT_USER_ID) {
  db.prepare(
    `INSERT INTO reminder_log (user_id, date, cat_url, sent_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET cat_url = excluded.cat_url, sent_at = excluded.sent_at`
  ).run(userId, date, catUrl || null, Math.floor(Date.now() / 1000));
}

// ---- Full deck/progress export & restore ----

export function listAllProblemDetails(userId = DEFAULT_USER_ID) {
  return db
    .prepare('SELECT * FROM problems WHERE user_id = ? ORDER BY title ASC')
    .all(userId)
    .map((row) => ({
      slug: row.slug,
      questionId: row.question_id,
      title: row.title,
      difficulty: row.difficulty,
      tags: JSON.parse(row.tags || '[]'),
      contentHtml: row.content_html,
      sampleTestcase: row.sample_testcase,
      exampleTestcases: row.example_testcases,
      code: row.code,
      lang: row.lang,
      submissionId: row.submission_id ?? null,
      submittedAt: row.submitted_at,
      syncedAt: row.synced_at,
      source: row.source,
      platform: row.platform,
      sourceUrl: row.source_url,
      companies: JSON.parse(row.companies || '[]'),
      bookmarkCategory: row.bookmark_category || null,
    }));
}

export function exportFullBackup(userId = DEFAULT_USER_ID) {
  const problems = listAllProblemDetails(userId);
  const activity = db
    .prepare('SELECT date, count, points FROM activity WHERE user_id = ? ORDER BY date ASC')
    .all(userId);
  const cardReviews = db
    .prepare('SELECT * FROM card_reviews WHERE user_id = ?')
    .all(userId)
    .map((r) => ({
      slug: r.slug,
      lastReviewedAt: r.last_reviewed_at,
      easeFactor: r.ease_factor,
      intervalDays: r.interval_days,
      reps: r.reps,
      dueDate: r.due_date,
    }));
  const dailySets = db
    .prepare('SELECT * FROM daily_sets WHERE user_id = ?')
    .all(userId)
    .map((row) => ({
      date: row.date,
      slugs: JSON.parse(row.slugs),
      completedSlugs: JSON.parse(row.completed_slugs),
      quiz: row.quiz ? JSON.parse(row.quiz) : null,
      quizResults: JSON.parse(row.quiz_results),
    }));
  const cycleRow = db
    .prepare("SELECT value FROM app_meta WHERE user_id = ? AND key = 'daily_cycle_seen'")
    .get(userId);
  const cycleSeenSlugs = cycleRow ? JSON.parse(cycleRow.value) : undefined;
  return { version: 1, problems, activity, cardReviews, dailySets, cycleSeenSlugs };
}

export function importFullBackup(backup, userId = DEFAULT_USER_ID) {
  if (!backup || !Array.isArray(backup.problems)) {
    throw new Error('Invalid backup format.');
  }
  const restore = db.transaction((data, uid) => {
    for (const p of data.problems || []) {
      upsertProblem(
        {
          slug: p.slug,
          questionId: p.questionId ?? null,
          title: p.title,
          difficulty: p.difficulty || 'Medium',
          tags: JSON.stringify(Array.isArray(p.tags) ? p.tags : []),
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
        uid
      );
      if (Array.isArray(p.companies) && p.companies.length > 0) {
        setProblemCompanies(p.slug, p.companies, uid);
      }
      if (p.bookmarkCategory) {
        updateProblemFields(p.slug, { bookmarkCategory: p.bookmarkCategory }, uid);
      }
    }
    for (const a of data.activity || []) {
      db.prepare(
        `INSERT INTO activity (user_id, date, count, points) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, date) DO UPDATE SET
           count = MAX(activity.count, excluded.count),
           points = MAX(activity.points, excluded.points)`
      ).run(uid, a.date, a.count ?? 0, a.points ?? 0);
    }
    for (const r of data.cardReviews || []) {
      updateCardSrs(
        r.slug,
        {
          easeFactor: r.easeFactor ?? 2.5,
          intervalDays: r.intervalDays ?? 0,
          reps: r.reps ?? 0,
          dueDate: r.dueDate ?? null,
        },
        r.lastReviewedAt || todayStr(),
        uid
      );
    }
    for (const d of data.dailySets || []) {
      db.prepare(
        `INSERT INTO daily_sets (user_id, date, slugs, completed_slugs, quiz, quiz_results)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date) DO UPDATE SET
           slugs = excluded.slugs,
           completed_slugs = excluded.completed_slugs,
           quiz = excluded.quiz,
           quiz_results = excluded.quiz_results`
      ).run(
        uid,
        d.date,
        JSON.stringify(d.slugs || []),
        JSON.stringify(d.completedSlugs || []),
        d.quiz ? JSON.stringify(d.quiz) : null,
        JSON.stringify(d.quizResults || {})
      );
    }
    if (Array.isArray(data.cycleSeenSlugs)) {
      setCycleSeenSlugs(data.cycleSeenSlugs, uid);
    }
  });
  restore(backup, userId);
}
