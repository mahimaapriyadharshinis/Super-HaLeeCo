import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.HALEECO_DB_PATH || path.join(__dirname, '..', 'flashcards.db');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS problems (
    slug TEXT PRIMARY KEY,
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
    source_url TEXT
  );

  CREATE TABLE IF NOT EXISTS activity (
    date TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS card_reviews (
    slug TEXT PRIMARY KEY,
    last_reviewed_at TEXT,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    interval_days INTEGER NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    due_date TEXT
  );

  CREATE TABLE IF NOT EXISTS daily_sets (
    date TEXT PRIMARY KEY,
    slugs TEXT NOT NULL,
    completed_slugs TEXT NOT NULL DEFAULT '[]',
    quiz TEXT,
    quiz_results TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS reminder_log (
    date TEXT PRIMARY KEY,
    cat_url TEXT,
    sent_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const problemColumns = db.prepare("PRAGMA table_info(problems)").all().map((c) => c.name);
if (!problemColumns.includes('source')) {
  db.exec("ALTER TABLE problems ADD COLUMN source TEXT NOT NULL DEFAULT 'own'");
}
if (!problemColumns.includes('platform')) {
  db.exec("ALTER TABLE problems ADD COLUMN platform TEXT NOT NULL DEFAULT 'leetcode'");
}
if (!problemColumns.includes('source_url')) {
  db.exec('ALTER TABLE problems ADD COLUMN source_url TEXT');
  db.exec(
    "UPDATE problems SET source_url = 'https://leetcode.com/problems/' || slug || '/' WHERE platform = 'leetcode' AND question_id IS NOT NULL"
  );
}
if (!problemColumns.includes('companies')) {
  db.exec("ALTER TABLE problems ADD COLUMN companies TEXT NOT NULL DEFAULT '[]'");
}
if (!problemColumns.includes('bookmark_category')) {
  db.exec('ALTER TABLE problems ADD COLUMN bookmark_category TEXT');
}

const activityColumns = db.prepare('PRAGMA table_info(activity)').all().map((c) => c.name);
if (!activityColumns.includes('points')) {
  db.exec('ALTER TABLE activity ADD COLUMN points INTEGER NOT NULL DEFAULT 0');
}

const cardReviewColumns = db.prepare('PRAGMA table_info(card_reviews)').all().map((c) => c.name);
for (const [col, ddl] of [
  ['ease_factor', 'ALTER TABLE card_reviews ADD COLUMN ease_factor REAL NOT NULL DEFAULT 2.5'],
  ['interval_days', 'ALTER TABLE card_reviews ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 0'],
  ['reps', 'ALTER TABLE card_reviews ADD COLUMN reps INTEGER NOT NULL DEFAULT 0'],
  ['due_date', 'ALTER TABLE card_reviews ADD COLUMN due_date TEXT'],
]) {
  if (!cardReviewColumns.includes(col)) db.exec(ddl);
}

export function upsertProblem(problem) {
  const stmt = db.prepare(`
    INSERT INTO problems (
      slug, question_id, title, difficulty, tags, content_html,
      sample_testcase, example_testcases, code, lang,
      submission_id, submitted_at, synced_at, source, platform, source_url
    ) VALUES (
      @slug, @questionId, @title, @difficulty, @tags, @contentHtml,
      @sampleTestcase, @exampleTestcases, @code, @lang,
      @submissionId, @submittedAt, @syncedAt, @source, @platform, @sourceUrl
    )
    ON CONFLICT(slug) DO UPDATE SET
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
  stmt.run({ source: 'own', submissionId: null, platform: 'leetcode', sourceUrl: null, ...problem });
}

export function updateProblemFields(slug, fields) {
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
  db.prepare(`UPDATE problems SET ${sets.join(', ')} WHERE slug = @slug`).run(params);
}

export function deleteProblem(slug) {
  const remove = db.transaction((targetSlug) => {
    db.prepare('DELETE FROM problems WHERE slug = ?').run(targetSlug);
    db.prepare('DELETE FROM card_reviews WHERE slug = ?').run(targetSlug);
    const dailyRows = db.prepare('SELECT * FROM daily_sets').all();
    for (const row of dailyRows) {
      const slugs = JSON.parse(row.slugs).filter((s) => s !== targetSlug);
      const completedSlugs = JSON.parse(row.completed_slugs).filter((s) => s !== targetSlug);
      const quiz = row.quiz ? JSON.parse(row.quiz).filter((q) => q.slug !== targetSlug) : null;
      const quizResults = JSON.parse(row.quiz_results);
      delete quizResults[targetSlug];
      db.prepare(
        'UPDATE daily_sets SET slugs = ?, completed_slugs = ?, quiz = ?, quiz_results = ? WHERE date = ?'
      ).run(
        JSON.stringify(slugs),
        JSON.stringify(completedSlugs),
        quiz ? JSON.stringify(quiz) : null,
        JSON.stringify(quizResults),
        row.date
      );
    }
    const metaRow = db.prepare("SELECT value FROM app_meta WHERE key = 'daily_cycle_seen'").get();
    if (metaRow) {
      const filtered = JSON.parse(metaRow.value).filter((s) => s !== targetSlug);
      db.prepare("UPDATE app_meta SET value = ? WHERE key = 'daily_cycle_seen'").run(
        JSON.stringify(filtered)
      );
    }
  });
  remove(slug);
}

export function getSubmissionIdForSlug(slug) {
  const row = db.prepare('SELECT submission_id FROM problems WHERE slug = ?').get(slug);
  return row?.submission_id ?? null;
}

export function slugExists(slug) {
  return !!db.prepare('SELECT 1 FROM problems WHERE slug = ?').get(slug);
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

export function listProblems({ difficulty, tag, q, source, platform, company, bookmark } = {}) {
  let sql = `SELECT slug, question_id as questionId, title, difficulty, tags, lang, submitted_at as submittedAt, source, platform, companies, bookmark_category as bookmarkCategory
             FROM problems WHERE 1=1`;
  const params = [];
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
  return db.prepare(sql).all(...params).map((row) => ({
    ...row,
    tags: JSON.parse(row.tags || '[]'),
    companies: JSON.parse(row.companies || '[]'),
    bookmarkCategory: row.bookmarkCategory || null,
  }));
}

export function getProblem(slug) {
  const row = db.prepare('SELECT * FROM problems WHERE slug = ?').get(slug);
  if (!row) return null;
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

export function listBookmarkCategories() {
  return db
    .prepare(
      "SELECT DISTINCT bookmark_category FROM problems WHERE bookmark_category IS NOT NULL AND bookmark_category != '' ORDER BY bookmark_category ASC"
    )
    .all()
    .map((r) => r.bookmark_category);
}

export function setProblemCompanies(slug, companies) {
  db.prepare('UPDATE problems SET companies = ? WHERE slug = ?').run(JSON.stringify(companies), slug);
}

export function getAllLeetCodeSlugs() {
  return db
    .prepare("SELECT slug FROM problems WHERE platform = 'leetcode'")
    .all()
    .map((r) => r.slug);
}

export function listAllCompanies() {
  const rows = db.prepare("SELECT companies FROM problems WHERE companies != '[]'").all();
  const set = new Set();
  for (const row of rows) {
    for (const c of JSON.parse(row.companies || '[]')) set.add(c);
  }
  return [...set].sort();
}

export function listSolvedProblems() {
  let rows = db.prepare("SELECT slug, tags FROM problems WHERE source = 'own'").all();
  if (rows.length === 0) {
    rows = db.prepare('SELECT slug, tags FROM problems').all();
  }
  return rows.map((row) => ({ slug: row.slug, tags: JSON.parse(row.tags || '[]') }));
}

export function allTags() {
  const rows = db.prepare('SELECT tags FROM problems').all();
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

export function pingActivity() {
  const date = todayStr();
  db.prepare(
    `INSERT INTO activity (date, count) VALUES (?, 1)
     ON CONFLICT(date) DO UPDATE SET count = count + 1`
  ).run(date);
}

export function addPoints(date, amount, countDelta = 0) {
  db.prepare(
    `INSERT INTO activity (date, count, points) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       count = count + excluded.count,
       points = points + excluded.points`
  ).run(date, countDelta, amount);
}

export function getActivity(days = 140) {
  const rows = db.prepare('SELECT date, count, points FROM activity ORDER BY date DESC LIMIT ?').all(days);
  const byDate = new Map(rows.map((r) => [r.date, { count: r.count, points: r.points }]));

  // Build the full day-by-day series (including zero days) for the heatmap.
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
  // If today has no activity yet, don't zero out yesterday's ongoing streak.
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

// ---- Card review / SM-2 spaced-repetition state (drives Today's Work rotation) ----

export function getCardSrsMap() {
  const rows = db
    .prepare('SELECT slug, last_reviewed_at, ease_factor, interval_days, reps, due_date FROM card_reviews')
    .all();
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

export function updateCardSrs(slug, srs, date) {
  db.prepare(
    `INSERT INTO card_reviews (slug, last_reviewed_at, ease_factor, interval_days, reps, due_date)
     VALUES (@slug, @date, @easeFactor, @intervalDays, @reps, @dueDate)
     ON CONFLICT(slug) DO UPDATE SET
       last_reviewed_at = excluded.last_reviewed_at,
       ease_factor = excluded.ease_factor,
       interval_days = excluded.interval_days,
       reps = excluded.reps,
       due_date = excluded.due_date`
  ).run({ slug, date, ...srs });
}

// ---- Today's Work ----

export function getDailySet(date) {
  const row = db.prepare('SELECT * FROM daily_sets WHERE date = ?').get(date);
  if (!row) return null;
  return {
    date: row.date,
    slugs: JSON.parse(row.slugs),
    completedSlugs: JSON.parse(row.completed_slugs),
    quiz: row.quiz ? JSON.parse(row.quiz) : null,
    quizResults: JSON.parse(row.quiz_results),
  };
}

export function saveDailySet(date, slugs) {
  db.prepare(
    `INSERT INTO daily_sets (date, slugs, completed_slugs, quiz, quiz_results)
     VALUES (?, ?, '[]', NULL, '{}')
     ON CONFLICT(date) DO UPDATE SET
       slugs = CASE WHEN daily_sets.slugs = '[]' THEN excluded.slugs ELSE daily_sets.slugs END`
  ).run(date, JSON.stringify(slugs));
  return getDailySet(date);
}

export function appendDailySlugs(date, newSlugs) {
  const set = getDailySet(date);
  if (!set) return null;
  const merged = [...set.slugs, ...newSlugs];
  db.prepare('UPDATE daily_sets SET slugs = ? WHERE date = ?').run(JSON.stringify(merged), date);
  return getDailySet(date);
}

export function markDailyCardComplete(date, slug) {
  const set = getDailySet(date);
  if (!set) return null;
  if (!set.completedSlugs.includes(slug)) {
    set.completedSlugs.push(slug);
    db.prepare('UPDATE daily_sets SET completed_slugs = ? WHERE date = ?').run(
      JSON.stringify(set.completedSlugs),
      date
    );
  }
  return getDailySet(date);
}

export function saveDailyQuiz(date, quiz) {
  db.prepare('UPDATE daily_sets SET quiz = ? WHERE date = ?').run(JSON.stringify(quiz), date);
}

export function saveDailyQuizAnswer(date, slug, correct) {
  const set = getDailySet(date);
  if (!set) return null;
  set.quizResults[slug] = correct;
  db.prepare('UPDATE daily_sets SET quiz_results = ? WHERE date = ?').run(
    JSON.stringify(set.quizResults),
    date
  );
  return getDailySet(date);
}

// Tracks which slugs have already been served in the current full-deck cycle
// so nothing repeats until every question in the deck has had a turn.
export function getCycleSeenSlugs(today = todayStr()) {
  const hasDaily = !!db.prepare('SELECT 1 FROM daily_sets LIMIT 1').get();
  const hasReviews = !!db.prepare('SELECT 1 FROM card_reviews LIMIT 1').get();
  if (!hasDaily && !hasReviews) return [];

  const row = db.prepare("SELECT value FROM app_meta WHERE key = 'daily_cycle_seen'").get();
  if (row) return JSON.parse(row.value);

  // First run after upgrading an existing DB: seed with slugs already seen in
  // card_reviews or prior daily_sets so remaining unseen problems go first.
  const seen = new Set();
  for (const r of db.prepare('SELECT slug FROM card_reviews').all()) {
    seen.add(r.slug);
  }
  for (const r of db.prepare('SELECT slugs FROM daily_sets WHERE date < ?').all(today)) {
    for (const s of JSON.parse(r.slugs || '[]')) seen.add(s);
  }
  return [...seen];
}

export function setCycleSeenSlugs(slugs) {
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES ('daily_cycle_seen', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(slugs));
}

export function getPreviousDailySlugs(today = todayStr()) {
  const row = db
    .prepare('SELECT slugs FROM daily_sets WHERE date < ? ORDER BY date DESC LIMIT 1')
    .get(today);
  return row ? JSON.parse(row.slugs || '[]') : [];
}

// ---- Daily reminder history (ensures cat pics don't repeat back-to-back) ----

export function getRecentReminderCatUrls(limit = 30) {
  return db
    .prepare('SELECT cat_url FROM reminder_log WHERE cat_url IS NOT NULL ORDER BY sent_at DESC LIMIT ?')
    .all(limit)
    .map((r) => r.cat_url);
}

export function recordReminderSent(date, catUrl) {
  db.prepare(
    `INSERT INTO reminder_log (date, cat_url, sent_at) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET cat_url = excluded.cat_url, sent_at = excluded.sent_at`
  ).run(date, catUrl || null, Math.floor(Date.now() / 1000));
}

// ---- Full deck/progress export & restore ----

export function listAllProblemDetails() {
  return db
    .prepare('SELECT * FROM problems ORDER BY title ASC')
    .all()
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

export function exportFullBackup() {
  const problems = listAllProblemDetails();
  const activity = db.prepare('SELECT date, count, points FROM activity ORDER BY date ASC').all();
  const cardReviews = db.prepare('SELECT * FROM card_reviews').all().map((r) => ({
    slug: r.slug,
    lastReviewedAt: r.last_reviewed_at,
    easeFactor: r.ease_factor,
    intervalDays: r.interval_days,
    reps: r.reps,
    dueDate: r.due_date,
  }));
  const dailySets = db.prepare('SELECT * FROM daily_sets').all().map((row) => ({
    date: row.date,
    slugs: JSON.parse(row.slugs),
    completedSlugs: JSON.parse(row.completed_slugs),
    quiz: row.quiz ? JSON.parse(row.quiz) : null,
    quizResults: JSON.parse(row.quiz_results),
  }));
  const cycleRow = db.prepare("SELECT value FROM app_meta WHERE key = 'daily_cycle_seen'").get();
  const cycleSeenSlugs = cycleRow ? JSON.parse(cycleRow.value) : undefined;
  return { version: 1, problems, activity, cardReviews, dailySets, cycleSeenSlugs };
}

export function importFullBackup(backup) {
  if (!backup || !Array.isArray(backup.problems)) {
    throw new Error('Invalid backup format.');
  }
  const restore = db.transaction((data) => {
    for (const p of data.problems || []) {
      upsertProblem({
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
      });
      if (Array.isArray(p.companies) && p.companies.length > 0) {
        setProblemCompanies(p.slug, p.companies);
      }
      if (p.bookmarkCategory) {
        updateProblemFields(p.slug, { bookmarkCategory: p.bookmarkCategory });
      }
    }
    for (const a of data.activity || []) {
      db.prepare(
        `INSERT INTO activity (date, count, points) VALUES (?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET
           count = MAX(activity.count, excluded.count),
           points = MAX(activity.points, excluded.points)`
      ).run(a.date, a.count ?? 0, a.points ?? 0);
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
        r.lastReviewedAt || todayStr()
      );
    }
    for (const d of data.dailySets || []) {
      db.prepare(
        `INSERT INTO daily_sets (date, slugs, completed_slugs, quiz, quiz_results)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET
           slugs = excluded.slugs,
           completed_slugs = excluded.completed_slugs,
           quiz = excluded.quiz,
           quiz_results = excluded.quiz_results`
      ).run(
        d.date,
        JSON.stringify(d.slugs || []),
        JSON.stringify(d.completedSlugs || []),
        d.quiz ? JSON.stringify(d.quiz) : null,
        JSON.stringify(d.quizResults || {})
      );
    }
    if (Array.isArray(data.cycleSeenSlugs)) {
      setCycleSeenSlugs(data.cycleSeenSlugs);
    }
  });
  restore(backup);
}

