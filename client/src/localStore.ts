import type {
  ActivityData,
  ActivityDay,
  DailySet,
  ProblemDetail,
  ProblemSummary,
  QuizItem,
  TopicAnalysis,
} from './api';

export interface StoredProblem extends ProblemDetail {
  submissionId?: string | null;
}

export interface CardSrs {
  lastReviewedAt: string;
  easeFactor: number;
  intervalDays: number;
  reps: number;
  dueDate: string | null;
}

export interface StoredDailySet {
  date: string;
  slugs: string[];
  completedSlugs: string[];
  quiz: QuizItem[] | null;
  quizResults: Record<string, boolean>;
}

export interface StoreSnapshot {
  version: 1;
  seeded: boolean;
  problems: Record<string, StoredProblem>;
  activity: Record<string, { count: number; points: number }>;
  cardReviews: Record<string, CardSrs>;
  dailySets: Record<string, StoredDailySet>;
  cycleSeenSlugs?: string[];
}

const DB_NAME = 'haleeco-browser-store';
const STORE_NAME = 'snapshot';
const KEY = 'main';
const LS_FALLBACK_KEY = 'haleeco.storeSnapshot';

const DAILY_SIZE = 7;
const EXTRA_BATCH_SIZE = 7;
const POINTS_PER_CARD = 1;
const POINTS_PER_CORRECT_ANSWER = 2;

const IMPORTANT_TOPICS = [
  { slug: 'array', name: 'Array' },
  { slug: 'string', name: 'String' },
  { slug: 'hash-table', name: 'Hash Table' },
  { slug: 'two-pointers', name: 'Two Pointers' },
  { slug: 'sliding-window', name: 'Sliding Window' },
  { slug: 'stack', name: 'Stack' },
  { slug: 'queue', name: 'Queue' },
  { slug: 'linked-list', name: 'Linked List' },
  { slug: 'binary-search', name: 'Binary Search' },
  { slug: 'sorting', name: 'Sorting' },
  { slug: 'recursion', name: 'Recursion' },
  { slug: 'divide-and-conquer', name: 'Divide and Conquer' },
  { slug: 'tree', name: 'Tree' },
  { slug: 'binary-tree', name: 'Binary Tree' },
  { slug: 'binary-search-tree', name: 'Binary Search Tree' },
  { slug: 'heap-priority-queue', name: 'Heap (Priority Queue)' },
  { slug: 'trie', name: 'Trie' },
  { slug: 'graph', name: 'Graph' },
  { slug: 'breadth-first-search', name: 'Breadth-First Search' },
  { slug: 'depth-first-search', name: 'Depth-First Search' },
  { slug: 'union-find', name: 'Union Find' },
  { slug: 'topological-sort', name: 'Topological Sort' },
  { slug: 'dynamic-programming', name: 'Dynamic Programming' },
  { slug: 'greedy', name: 'Greedy' },
  { slug: 'backtracking', name: 'Backtracking' },
  { slug: 'bit-manipulation', name: 'Bit Manipulation' },
  { slug: 'math', name: 'Math' },
  { slug: 'matrix', name: 'Matrix' },
];

function emptySnapshot(): StoreSnapshot {
  return {
    version: 1,
    seeded: false,
    problems: {},
    activity: {},
    cardReviews: {},
    dailySets: {},
  };
}

let memoryCache: StoreSnapshot | null = null;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readSnapshot(): Promise<StoreSnapshot> {
  if (memoryCache) return memoryCache;

  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openIdb();
      const loaded = await new Promise<StoreSnapshot | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(KEY);
        req.onsuccess = () => resolve(req.result as StoreSnapshot | undefined);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (loaded && typeof loaded === 'object') {
        const snap: StoreSnapshot = { ...emptySnapshot(), ...loaded };
        memoryCache = snap;
        return snap;
      }
    } catch {
      // Fall through to localStorage
    }
  }

  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (raw) {
      const snap: StoreSnapshot = { ...emptySnapshot(), ...JSON.parse(raw) };
      memoryCache = snap;
      return snap;
    }
  } catch {
    // Ignore
  }

  const snap = emptySnapshot();
  memoryCache = snap;
  return snap;
}

async function writeSnapshot(snapshot: StoreSnapshot): Promise<void> {
  memoryCache = snapshot;
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openIdb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(snapshot, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return;
    } catch {
      // Fall back to localStorage
    }
  }
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota errors
  }
}

export function resetLocalStoreCache() {
  memoryCache = null;
}

export function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function applySm2(current: CardSrs | undefined, correct: boolean, today: string) {
  const easeFactor0 = current?.easeFactor ?? 2.5;
  const reps0 = current?.reps ?? 0;
  const prevInterval = current?.intervalDays ?? 0;
  const quality = correct ? 5 : 2;

  let reps: number;
  let intervalDays: number;
  if (quality < 3) {
    reps = 0;
    intervalDays = 1;
  } else {
    reps = reps0 + 1;
    if (reps === 1) intervalDays = 1;
    else if (reps === 2) intervalDays = 6;
    else intervalDays = Math.round((prevInterval || 6) * easeFactor0);
  }

  const easeFactor = Math.max(
    1.3,
    easeFactor0 + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
  );

  return {
    easeFactor: Math.round(easeFactor * 100) / 100,
    intervalDays,
    reps,
    dueDate: addDays(today, intervalDays),
  };
}

function normalizeTagName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
}

function toSummary(p: StoredProblem): ProblemSummary {
  return {
    slug: p.slug,
    questionId: p.questionId,
    title: p.title,
    difficulty: p.difficulty,
    tags: p.tags,
    lang: p.lang,
    submittedAt: p.submittedAt,
    source: p.source,
    platform: p.platform,
    companies: p.companies,
    bookmarkCategory: p.bookmarkCategory,
  };
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function interleaveByTopic<T extends { topic: string }>(items: T[]): T[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const list = buckets.get(item.topic) ?? [];
    list.push(item);
    buckets.set(item.topic, list);
  }
  const queues = [...buckets.values()];
  const result: T[] = [];
  let remaining = items.length;
  while (remaining > 0) {
    for (const queue of queues) {
      if (queue.length > 0) {
        const next = queue.shift();
        if (next) {
          result.push(next);
          remaining--;
        }
      }
    }
  }
  return result;
}

function orderCycleCandidates<T extends { slug: string; topic: string; dueDate: string | null }>(
  candidates: T[],
  today: string,
  lastDaySet: Set<string>
): T[] {
  const notYesterday = candidates.filter((p) => !lastDaySet.has(p.slug));
  const fromYesterday = candidates.filter((p) => lastDaySet.has(p.slug));

  const fresh = notYesterday.filter((p) => p.dueDate === null);
  const due = notYesterday.filter((p) => p.dueDate !== null && p.dueDate <= today);
  const later = notYesterday.filter((p) => p.dueDate !== null && p.dueDate > today);

  return [
    ...interleaveByTopic(shuffle(fresh)),
    ...interleaveByTopic(shuffle(due)),
    ...interleaveByTopic(shuffle(later)),
    ...interleaveByTopic(shuffle(fromYesterday)),
  ];
}

export async function ensureSeeded(fetchDemoDeck: () => Promise<StoredProblem[]>): Promise<void> {
  const snap = await readSnapshot();
  if (snap.seeded || Object.keys(snap.problems).length > 0) {
    if (!snap.seeded) {
      snap.seeded = true;
      await writeSnapshot(snap);
    }
    return;
  }
  try {
    const demo = await fetchDemoDeck();
    for (const p of demo) {
      snap.problems[p.slug] = {
        ...p,
        tags: p.tags || [],
        companies: p.companies || [],
        bookmarkCategory: p.bookmarkCategory ?? null,
      };
    }
    snap.seeded = true;
    await writeSnapshot(snap);
  } catch {
    // Offline on first load — skip seeding silently
  }
}

export async function listLocalProblems(params: {
  difficulty?: string;
  tag?: string;
  q?: string;
  source?: 'own' | 'public' | '';
  company?: string;
  bookmark?: string;
}): Promise<ProblemSummary[]> {
  const snap = await readSnapshot();
  let list = Object.values(snap.problems);
  if (params.difficulty) list = list.filter((p) => p.difficulty === params.difficulty);
  if (params.tag) list = list.filter((p) => p.tags.includes(params.tag!));
  if (params.q) {
    const needle = params.q.toLowerCase();
    list = list.filter((p) => p.title.toLowerCase().includes(needle));
  }
  if (params.source === 'own') list = list.filter((p) => p.source === 'own');
  else if (params.source === 'public') list = list.filter((p) => p.source !== 'own');
  if (params.company) list = list.filter((p) => p.companies.includes(params.company!));
  if (params.bookmark === '__all__') list = list.filter((p) => !!p.bookmarkCategory);
  else if (params.bookmark) list = list.filter((p) => p.bookmarkCategory === params.bookmark);

  list.sort((a, b) => a.title.localeCompare(b.title));
  return list.map(toSummary);
}

export async function getLocalProblem(slug: string): Promise<ProblemDetail> {
  const snap = await readSnapshot();
  const found = snap.problems[slug];
  if (!found) throw new Error('Not found');
  return found;
}

export async function updateLocalProblem(
  slug: string,
  fields: Partial<ProblemDetail>
): Promise<ProblemDetail> {
  const snap = await readSnapshot();
  const existing = snap.problems[slug];
  if (!existing) throw new Error('Not found');
  const next: StoredProblem = { ...existing };
  if (fields.title !== undefined) next.title = fields.title;
  if (fields.difficulty !== undefined) next.difficulty = fields.difficulty;
  if (fields.tags !== undefined) next.tags = fields.tags;
  if (fields.contentHtml !== undefined) next.contentHtml = fields.contentHtml;
  if (fields.code !== undefined) next.code = fields.code;
  if (fields.lang !== undefined) next.lang = fields.lang;
  if (fields.bookmarkCategory !== undefined) {
    const trimmed = typeof fields.bookmarkCategory === 'string' ? fields.bookmarkCategory.trim() : '';
    next.bookmarkCategory = trimmed || null;
  }
  snap.problems[slug] = next;
  await writeSnapshot(snap);
  return next;
}

export async function deleteLocalProblem(slug: string): Promise<void> {
  const snap = await readSnapshot();
  delete snap.problems[slug];
  delete snap.cardReviews[slug];
  for (const set of Object.values(snap.dailySets)) {
    set.slugs = set.slugs.filter((s) => s !== slug);
    set.completedSlugs = set.completedSlugs.filter((s) => s !== slug);
    if (set.quiz) set.quiz = set.quiz.filter((q) => q.slug !== slug);
    delete set.quizResults[slug];
  }
  if (Array.isArray(snap.cycleSeenSlugs)) {
    snap.cycleSeenSlugs = snap.cycleSeenSlugs.filter((s) => s !== slug);
  }
  await writeSnapshot(snap);
}

export async function upsertLocalProblems(items: StoredProblem[]): Promise<void> {
  const snap = await readSnapshot();
  for (const p of items) {
    const prev = snap.problems[p.slug];
    snap.problems[p.slug] = {
      ...p,
      companies: prev?.companies?.length ? prev.companies : p.companies || [],
      bookmarkCategory: prev?.bookmarkCategory ?? p.bookmarkCategory ?? null,
    };
  }
  snap.seeded = true;
  await writeSnapshot(snap);
}

export async function getKnownSubmissionMap(): Promise<Record<string, string>> {
  const snap = await readSnapshot();
  const map: Record<string, string> = {};
  for (const p of Object.values(snap.problems)) {
    if (p.submissionId) map[p.slug] = p.submissionId;
  }
  return map;
}

export async function getAllLeetCodeSlugsLocal(): Promise<string[]> {
  const snap = await readSnapshot();
  return Object.values(snap.problems)
    .filter((p) => p.platform === 'leetcode')
    .map((p) => p.slug);
}

export async function applyCompanyMapLocal(companyMap: Record<string, string[]>): Promise<void> {
  const snap = await readSnapshot();
  for (const [slug, companies] of Object.entries(companyMap)) {
    if (snap.problems[slug]) {
      snap.problems[slug] = { ...snap.problems[slug], companies };
    }
  }
  await writeSnapshot(snap);
}

export async function tagLocalProblemCompany(slug: string, company: string): Promise<ProblemDetail> {
  const snap = await readSnapshot();
  const p = snap.problems[slug];
  if (!p) throw new Error('Not found');
  const merged = Array.from(new Set([...(p.companies || []), company])).sort();
  snap.problems[slug] = { ...p, companies: merged };
  await writeSnapshot(snap);
  return snap.problems[slug];
}

export async function createLocalManualProblem(params: {
  title: string;
  difficulty: string;
  tags: string[];
  contentHtml: string;
  code: string;
  lang: string;
}): Promise<ProblemDetail> {
  const snap = await readSnapshot();
  let slug = params.title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!slug) slug = `card-${Date.now()}`;
  let uniqueSlug = slug;
  let i = 2;
  while (snap.problems[uniqueSlug]) {
    uniqueSlug = `${slug}-${i++}`;
  }
  const now = Math.floor(Date.now() / 1000);
  const record: StoredProblem = {
    slug: uniqueSlug,
    questionId: null,
    title: params.title,
    difficulty: params.difficulty || 'Medium',
    tags: params.tags || [],
    contentHtml: params.contentHtml || '',
    sampleTestcase: '',
    exampleTestcases: '',
    code: params.code || '',
    lang: params.lang || 'plaintext',
    submissionId: null,
    submittedAt: now,
    syncedAt: now,
    source: 'manual',
    platform: 'manual',
    sourceUrl: null,
    companies: [],
    bookmarkCategory: null,
  };
  snap.problems[uniqueSlug] = record;
  await writeSnapshot(snap);
  return record;
}

export async function listLocalTags(): Promise<string[]> {
  const snap = await readSnapshot();
  const set = new Set<string>();
  for (const p of Object.values(snap.problems)) {
    for (const t of p.tags) set.add(t);
  }
  return [...set].sort();
}

export async function listLocalCompanies(): Promise<string[]> {
  const snap = await readSnapshot();
  const set = new Set<string>();
  for (const p of Object.values(snap.problems)) {
    for (const c of p.companies || []) set.add(c);
  }
  return [...set].sort();
}

export async function listLocalBookmarkCategories(): Promise<string[]> {
  const snap = await readSnapshot();
  const set = new Set<string>();
  for (const p of Object.values(snap.problems)) {
    if (p.bookmarkCategory) set.add(p.bookmarkCategory);
  }
  return [...set].sort();
}

function buildActivityData(snap: StoreSnapshot, days = 140): ActivityData {
  const series: ActivityDay[] = [];
  const cursor = new Date();
  for (let i = 0; i < days; i++) {
    const d = formatLocalDate(cursor);
    const entry = snap.activity[d];
    series.push({ date: d, count: entry?.count ?? 0, points: entry?.points ?? 0 });
    cursor.setDate(cursor.getDate() - 1);
  }
  series.reverse();

  const isDayActive = (day: ActivityDay) => day.count > 0 || day.points > 0;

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

export async function getLocalActivity(): Promise<ActivityData> {
  return buildActivityData(await readSnapshot());
}

export async function pingLocalActivity(): Promise<ActivityData> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  const prev = snap.activity[today] ?? { count: 0, points: 0 };
  snap.activity[today] = { count: prev.count + 1, points: prev.points };
  await writeSnapshot(snap);
  return buildActivityData(snap);
}

export async function getLocalSolvedList(): Promise<{ slug: string; tags: string[] }[]> {
  const snap = await readSnapshot();
  const all = Object.values(snap.problems);
  const own = all.filter((p) => p.source === 'own');
  const pool = own.length > 0 ? own : all;
  return pool.map((p) => ({ slug: p.slug, tags: p.tags }));
}

export async function getLocalAnalysis(): Promise<TopicAnalysis> {
  const solved = await getLocalSolvedList();
  const counts = new Map<string, number>();
  for (const p of solved) {
    for (const tag of p.tags) {
      const key = normalizeTagName(tag);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const importantTopics = IMPORTANT_TOPICS.map((t) => ({
    slug: t.slug,
    name: t.name,
    count: counts.get(normalizeTagName(t.name)) ?? 0,
  })).sort((a, b) => a.count - b.count);

  const allTags = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  return { totalSolved: solved.length, importantTopics, allTags };
}

function getInitialLocalCycleSeen(snap: StoreSnapshot, today: string): string[] {
  if (Array.isArray(snap.cycleSeenSlugs)) return snap.cycleSeenSlugs;
  const seen = new Set<string>(Object.keys(snap.cardReviews));
  for (const set of Object.values(snap.dailySets)) {
    if (set.date < today) {
      for (const s of set.slugs) seen.add(s);
    }
  }
  return [...seen];
}

function getPreviousLocalDailySlugs(snap: StoreSnapshot, today: string): Set<string> {
  let prevDate = '';
  let prevSlugs: string[] = [];
  for (const set of Object.values(snap.dailySets)) {
    if (set.date < today && set.date > prevDate) {
      prevDate = set.date;
      prevSlugs = set.slugs;
    }
  }
  return new Set(prevSlugs);
}

function pickLocalDailySlugs(snap: StoreSnapshot, excludeSlugs: string[] = [], count = DAILY_SIZE) {
  const all = Object.values(snap.problems);
  const own = all.filter((p) => p.source === 'own');
  const pool = own.length > 0 ? own : all;
  const today = formatLocalDate();

  const allMeta = pool.map((p) => ({
    slug: p.slug,
    topic: p.tags[0] || 'Untagged',
    dueDate: snap.cardReviews[p.slug]?.dueDate ?? null,
  }));

  const validSlugs = new Set(allMeta.map((p) => p.slug));
  let cycleSet = new Set(
    getInitialLocalCycleSeen(snap, today).filter((s) => validSlugs.has(s))
  );
  if (cycleSet.size >= validSlugs.size) {
    cycleSet = new Set();
  }

  const excludeSet = new Set(excludeSlugs);
  const lastDaySet = getPreviousLocalDailySlugs(snap, today);

  const available = allMeta.filter((p) => !excludeSet.has(p.slug));
  const unseen = available.filter((p) => !cycleSet.has(p.slug));
  const picked = orderCycleCandidates(unseen, today, lastDaySet).slice(0, count);
  for (const item of picked) {
    cycleSet.add(item.slug);
  }

  if (picked.length < count) {
    const pickedToday = new Set([...excludeSlugs, ...picked.map((p) => p.slug)]);
    const remainingPool = allMeta.filter((p) => !pickedToday.has(p.slug));
    if (remainingPool.length > 0) {
      cycleSet = new Set();
      const recentBlock = new Set([...lastDaySet, ...picked.map((p) => p.slug)]);
      const extra = orderCycleCandidates(remainingPool, today, recentBlock).slice(
        0,
        count - picked.length
      );
      for (const item of extra) {
        cycleSet.add(item.slug);
      }
      picked.push(...extra);
    }
  }

  snap.cycleSeenSlugs = [...cycleSet];
  return picked.map((c) => c.slug);
}

function hydrateDailySet(snap: StoreSnapshot, set: StoredDailySet): DailySet {
  const cards = set.slugs.map((s) => snap.problems[s]).filter(Boolean);
  const valid = new Set(cards.map((c) => c.slug));
  return {
    ...set,
    slugs: set.slugs.filter((s) => valid.has(s)),
    completedSlugs: set.completedSlugs.filter((s) => valid.has(s)),
    cards,
  };
}

export async function getLocalTodaysDailySet(): Promise<DailySet> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  let set = snap.dailySets[today];
  if (!set || set.slugs.length === 0) {
    set = {
      date: today,
      slugs: pickLocalDailySlugs(snap),
      completedSlugs: [],
      quiz: null,
      quizResults: {},
    };
    snap.dailySets[today] = set;
    await writeSnapshot(snap);
  }
  return hydrateDailySet(snap, set);
}

export async function addMoreLocalDailyCards(): Promise<DailySet> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  const set = snap.dailySets[today];
  if (!set) throw new Error("No daily set for today yet — load Today's Work first.");
  if (set.completedSlugs.length < set.slugs.length) {
    throw new Error("Finish today's current cards first.");
  }
  const more = pickLocalDailySlugs(snap, set.slugs, EXTRA_BATCH_SIZE);
  if (more.length === 0) {
    throw new Error('No more solved problems available to add right now.');
  }
  set.slugs = [...set.slugs, ...more];
  await writeSnapshot(snap);
  return hydrateDailySet(snap, set);
}

export async function completeLocalDailyCard(slug: string): Promise<DailySet> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  const set = snap.dailySets[today];
  if (!set) throw new Error("No daily set for today yet — load Today's Work first.");
  if (!set.slugs.includes(slug)) throw new Error("That card isn't part of today's set.");

  if (!set.completedSlugs.includes(slug)) {
    set.completedSlugs.push(slug);
    const prevAct = snap.activity[today] ?? { count: 0, points: 0 };
    snap.activity[today] = {
      count: prevAct.count + 1,
      points: prevAct.points + POINTS_PER_CARD,
    };
    const problem = snap.problems[slug];
    if (!problem?.code) {
      const srs = applySm2(snap.cardReviews[slug], true, today);
      snap.cardReviews[slug] = { ...srs, lastReviewedAt: today };
    }
    await writeSnapshot(snap);
  }
  return hydrateDailySet(snap, set);
}

export async function getPendingQuizCardsLocal(): Promise<{
  existingQuiz: QuizItem[];
  pendingCards: ProblemDetail[];
}> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  const set = snap.dailySets[today];
  if (!set) throw new Error("No daily set for today yet — load Today's Work first.");
  if (set.completedSlugs.length < set.slugs.length) {
    throw new Error("Finish all of today's cards before starting the quiz.");
  }
  const existingQuiz = set.quiz ?? [];
  const covered = new Set(existingQuiz.map((q) => q.slug));
  const pendingCards = set.slugs
    .filter((s) => !covered.has(s))
    .map((s) => snap.problems[s])
    .filter(Boolean);
  return { existingQuiz, pendingCards };
}

export async function saveLocalDailyQuiz(quiz: QuizItem[]): Promise<void> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  if (snap.dailySets[today]) {
    snap.dailySets[today].quiz = quiz;
    await writeSnapshot(snap);
  }
}

export async function answerLocalDailyQuiz(slug: string, correct: boolean): Promise<DailySet> {
  const snap = await readSnapshot();
  const today = formatLocalDate();
  const set = snap.dailySets[today];
  if (!set) throw new Error('No daily set for today yet.');
  const alreadyAnswered = Object.prototype.hasOwnProperty.call(set.quizResults, slug);
  set.quizResults[slug] = correct;
  if (!alreadyAnswered) {
    if (correct) {
      const prevAct = snap.activity[today] ?? { count: 0, points: 0 };
      snap.activity[today] = {
        count: prevAct.count,
        points: prevAct.points + POINTS_PER_CORRECT_ANSWER,
      };
    }
    const srs = applySm2(snap.cardReviews[slug], correct, today);
    snap.cardReviews[slug] = { ...srs, lastReviewedAt: today };
  }
  await writeSnapshot(snap);
  return hydrateDailySet(snap, set);
}

export async function exportLocalBackup() {
  const snap = await readSnapshot();
  return {
    version: 1,
    problems: Object.values(snap.problems),
    activity: Object.entries(snap.activity).map(([date, val]) => ({
      date,
      count: val.count,
      points: val.points,
    })),
    cardReviews: Object.entries(snap.cardReviews).map(([slug, srs]) => ({
      slug,
      ...srs,
    })),
    dailySets: Object.values(snap.dailySets),
    cycleSeenSlugs: snap.cycleSeenSlugs,
  };
}

export async function importLocalBackup(backup: {
  problems?: StoredProblem[];
  activity?: { date: string; count: number; points: number }[];
  cardReviews?: (CardSrs & { slug: string })[];
  dailySets?: StoredDailySet[];
  cycleSeenSlugs?: string[];
}): Promise<void> {
  if (!backup || !Array.isArray(backup.problems)) {
    throw new Error('Invalid backup file.');
  }
  const snap = await readSnapshot();
  for (const p of backup.problems) {
    const prev = snap.problems[p.slug];
    snap.problems[p.slug] = {
      ...p,
      tags: Array.isArray(p.tags) ? p.tags : [],
      companies: Array.isArray(p.companies) ? p.companies : prev?.companies || [],
      bookmarkCategory: p.bookmarkCategory ?? prev?.bookmarkCategory ?? null,
    };
  }
  for (const a of backup.activity || []) {
    const prev = snap.activity[a.date] ?? { count: 0, points: 0 };
    snap.activity[a.date] = {
      count: Math.max(prev.count, a.count ?? 0),
      points: Math.max(prev.points, a.points ?? 0),
    };
  }
  for (const r of backup.cardReviews || []) {
    snap.cardReviews[r.slug] = {
      lastReviewedAt: r.lastReviewedAt || formatLocalDate(),
      easeFactor: r.easeFactor ?? 2.5,
      intervalDays: r.intervalDays ?? 0,
      reps: r.reps ?? 0,
      dueDate: r.dueDate ?? null,
    };
  }
  for (const d of backup.dailySets || []) {
    snap.dailySets[d.date] = {
      date: d.date,
      slugs: d.slugs || [],
      completedSlugs: d.completedSlugs || [],
      quiz: d.quiz ?? null,
      quizResults: d.quizResults || {},
    };
  }
  if (Array.isArray(backup.cycleSeenSlugs)) {
    snap.cycleSeenSlugs = [...backup.cycleSeenSlugs];
  }
  snap.seeded = true;
  await writeSnapshot(snap);
}
