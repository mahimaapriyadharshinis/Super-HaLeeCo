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
  getCycleSeenSlugs,
  setCycleSeenSlugs,
  getPreviousDailySlugs,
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

function orderCandidates(candidates, today, lastDaySet) {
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

// Picks `count` of your real solved problems for review without repeating any
// question until a full cycle of all solved problems has been completed.
// Within each cycle, brand-new and SM-2 due cards are prioritized and
// interleaved by topic; cards from the previous daily set are pushed to the
// end so cycle boundaries don't repeat back-to-back across days.
// `excludeSlugs` keeps a same-day "give me more" batch from repeating a card
// already handed out today.
function pickDailySlugs(excludeSlugs = [], count = DAILY_SIZE) {
  const today = todayStr();
  const allSolved = listSolvedProblems();
  const srsMap = getCardSrsMap();
  const allMeta = allSolved.map((p) => ({
    slug: p.slug,
    topic: p.tags[0] || 'Untagged',
    dueDate: srsMap.get(p.slug)?.dueDate ?? null,
  }));

  const validSlugs = new Set(allMeta.map((p) => p.slug));
  let cycleSet = new Set(getCycleSeenSlugs(today).filter((s) => validSlugs.has(s)));
  if (cycleSet.size >= validSlugs.size) {
    cycleSet = new Set();
  }

  const excludeSet = new Set(excludeSlugs);
  const lastDaySet = new Set(getPreviousDailySlugs(today));

  const available = allMeta.filter((p) => !excludeSet.has(p.slug));
  const unseen = available.filter((p) => !cycleSet.has(p.slug));
  const picked = orderCandidates(unseen, today, lastDaySet).slice(0, count);
  for (const item of picked) {
    cycleSet.add(item.slug);
  }

  if (picked.length < count) {
    const pickedToday = new Set([...excludeSlugs, ...picked.map((p) => p.slug)]);
    const remainingPool = allMeta.filter((p) => !pickedToday.has(p.slug));
    if (remainingPool.length > 0) {
      // Every problem in the deck has been seen in the completed cycle; start a fresh cycle.
      cycleSet = new Set();
      const recentBlock = new Set([...lastDaySet, ...picked.map((p) => p.slug)]);
      const extra = orderCandidates(remainingPool, today, recentBlock).slice(
        0,
        count - picked.length
      );
      for (const item of extra) {
        cycleSet.add(item.slug);
      }
      picked.push(...extra);
    }
  }

  setCycleSeenSlugs([...cycleSet]);
  return picked.map((c) => c.slug);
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
