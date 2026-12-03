import {
  listSolvedProblems,
  getCardSrsMap,
  updateCardSrs,
  getDailySet,
  saveDailySet,
  appendDailySlugs,
  markDailyCardComplete,
  saveDailyQuiz,
  saveDailyQuizAnswer,
  addPoints,
  todayStr,
  getProblem,
} from './db.js';
import { generateQuizQuestion } from './aiGenerate.js';
import { applySm2 } from './srs.js';

const DAILY_SIZE = 7;
const EXTRA_BATCH_SIZE = 7;
const POINTS_PER_CARD = 1;
const POINTS_PER_CORRECT_ANSWER = 2;

function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Groups items by topic and round-robins across the groups, so consecutive
// picks rarely share a topic instead of clustering on whichever topic you
// happen to have solved the most of.
function interleaveByTopic(items) {
  const buckets = new Map();
  for (const item of items) {
    if (!buckets.has(item.topic)) buckets.set(item.topic, []);
    buckets.get(item.topic).push(item);
  }
  const queues = [...buckets.values()];
  const result = [];
  let remaining = items.length;
  while (remaining > 0) {
    for (const queue of queues) {
      if (queue.length > 0) {
        result.push(queue.shift());
        remaining--;
      }
    }
  }
  return result;
}

// Merges two already-ordered lists by alternating between them, so the
// result isn't all of `a` followed by all of `b`.
function alternate(a, b) {
  const result = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (i < a.length) result.push(a[i]);
    if (i < b.length) result.push(b[i]);
  }
  return result;
}

// Picks `count` of your real solved problems for review. Candidates are
// split into "new" (never reviewed) and "old" (previously reviewed and due
// again) pools, each shuffled and interleaved by topic, then alternated
// together — so a daily set mixes topics and old/new questions instead of
// clustering on whatever you solved most recently. Falls back to
// not-yet-due cards if the deck doesn't have enough due today.
// `excludeSlugs` keeps a same-day "give me more" batch from repeating a
// card already handed out today.
function pickDailySlugs(excludeSlugs = [], count = DAILY_SIZE) {
  const solved = listSolvedProblems().filter((p) => !excludeSlugs.includes(p.slug));
  const srsMap = getCardSrsMap();
  const today = todayStr();

  const withMeta = solved.map((p) => ({
    slug: p.slug,
    topic: p.tags[0] || 'Untagged',
    dueDate: srsMap.get(p.slug)?.dueDate ?? null,
  }));

  const brandNew = withMeta.filter((p) => p.dueDate === null);
  const dueAgain = withMeta.filter((p) => p.dueDate !== null && p.dueDate <= today);
  const notYetDue = withMeta.filter((p) => p.dueDate !== null && p.dueDate > today);

  const orderedNew = interleaveByTopic(shuffle(brandNew));
  const orderedOld = interleaveByTopic(shuffle(dueAgain));
  const primary = alternate(orderedNew, orderedOld);
  const fallback = interleaveByTopic(shuffle(notYetDue));

  return [...primary, ...fallback].slice(0, count).map((c) => c.slug);
}

function hydrate(set) {
  const cards = set.slugs.map((slug) => getProblem(slug)).filter(Boolean);
  const validSlugs = new Set(cards.map((c) => c.slug));
  return {
    ...set,
    slugs: set.slugs.filter((slug) => validSlugs.has(slug)),
    completedSlugs: set.completedSlugs.filter((slug) => validSlugs.has(slug)),
    cards,
  };
}

export function getTodaysDailySet() {
  const today = todayStr();
  let set = getDailySet(today);
  if (!set || set.slugs.length === 0) {
    const slugs = pickDailySlugs();
    set = saveDailySet(today, slugs);
  }
  return hydrate(set);
}

export function addMoreDailyCards() {
  const today = todayStr();
  const existing = getDailySet(today);
  if (!existing) throw new Error("No daily set for today yet — load Today's Work first.");
  if (existing.completedSlugs.length < existing.slugs.length) {
    throw new Error("Finish today's current cards first.");
  }

  const more = pickDailySlugs(existing.slugs, EXTRA_BATCH_SIZE);
  if (more.length === 0) {
    throw new Error('No more solved problems available to add right now.');
  }

  const updated = appendDailySlugs(today, more);
  return hydrate(updated);
}

export function completeDailyCard(slug) {
  const today = todayStr();
  const existing = getDailySet(today);
  if (!existing) throw new Error("No daily set for today yet — load Today's Work first.");
  if (!existing.slugs.includes(slug)) throw new Error("That card isn't part of today's set.");

  const alreadyDone = existing.completedSlugs.includes(slug);
  const updated = markDailyCardComplete(today, slug);
  if (!alreadyDone) {
    addPoints(today, POINTS_PER_CARD, 1);
    // Cards with no saved code never get a quiz question (nothing to ask
    // about), so their SM-2 schedule would otherwise never advance past
    // "always due". Bump it here as a neutral pass; everything else gets
    // scheduled by its actual quiz answer in answerQuizQuestion instead.
    const problem = getProblem(slug);
    if (!problem?.code) {
      const srsMap = getCardSrsMap();
      updateCardSrs(slug, applySm2(srsMap.get(slug), true, today), today);
    }
  }
  return hydrate(updated);
}

export async function generateQuizForCards(problems, apiKey) {
  const newItems = [];
  let lastError = null;
  for (const problem of problems) {
    if (!problem?.code) continue;
    try {
      const q = await generateQuizQuestion({
        title: problem.title,
        contentHtml: problem.contentHtml,
        code: problem.code,
        lang: problem.lang,
        apiKey,
      });
      newItems.push({ slug: problem.slug, title: problem.title, ...q });
    } catch (err) {
      // One problem's quiz question failing shouldn't sink the whole quiz —
      // but if every single one failed (e.g. API quota exhausted), don't
      // silently save an empty quiz that reads as "already finished, 0/0".
      lastError = err;
    }
  }
  if (newItems.length === 0) {
    throw lastError ?? new Error('No quiz questions could be generated.');
  }
  return newItems;
}

export async function getOrGenerateQuiz(apiKey) {
  const today = todayStr();
  const set = getDailySet(today);
  if (!set) throw new Error("No daily set for today yet — load Today's Work first.");
  if (set.completedSlugs.length < set.slugs.length) {
    throw new Error("Finish all of today's cards before starting the quiz.");
  }

  // Quiz questions accumulate across "give me more" batches within the same
  // day — only generate for slugs that don't already have a question, so an
  // earlier batch's questions (and any answers already given) are untouched.
  const existingQuiz = set.quiz ?? [];
  const covered = new Set(existingQuiz.map((q) => q.slug));
  const pending = set.slugs.filter((slug) => !covered.has(slug));
  if (pending.length === 0) return existingQuiz;

  const problems = pending.map((slug) => getProblem(slug)).filter(Boolean);
  const newItems = await generateQuizForCards(problems, apiKey);
  const quiz = [...existingQuiz, ...newItems];
  saveDailyQuiz(today, quiz);
  return quiz;
}

export function answerQuizQuestion(slug, correct) {
  const today = todayStr();
  const before = getDailySet(today);
  if (!before) throw new Error('No daily set for today yet.');
  const alreadyAnswered = Object.prototype.hasOwnProperty.call(before.quizResults, slug);

  const updated = saveDailyQuizAnswer(today, slug, correct);
  if (!alreadyAnswered) {
    if (correct) addPoints(today, POINTS_PER_CORRECT_ANSWER);
    const srsMap = getCardSrsMap();
    updateCardSrs(slug, applySm2(srsMap.get(slug), correct, today), today);
  }
  return hydrate(updated);
}
