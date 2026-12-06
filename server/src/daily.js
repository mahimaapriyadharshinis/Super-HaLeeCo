import * as store from './store.js';
import { DEFAULT_USER_ID } from './store.js';
import { generateVerifiedQuizQuestion, classifyQuizErrorCategory } from './aiGenerate.js';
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

async function pickDailySlugs(excludeSlugs = [], count = DAILY_SIZE, userId = DEFAULT_USER_ID) {
  const today = store.todayStr();
  const allSolved = await store.listSolvedProblems(userId);
  const srsMap = await store.getCardSrsMap(userId);
  const allMeta = allSolved.map((p) => ({
    slug: p.slug,
    topic: p.tags[0] || 'Untagged',
    dueDate: srsMap.get(p.slug)?.dueDate ?? null,
  }));

  const validSlugs = new Set(allMeta.map((p) => p.slug));
  let cycleSet = new Set(
    (await store.getCycleSeenSlugs(today, userId)).filter((s) => validSlugs.has(s))
  );
  if (cycleSet.size >= validSlugs.size) {
    cycleSet = new Set();
  }

  const excludeSet = new Set(excludeSlugs);
  const lastDaySet = new Set(await store.getPreviousDailySlugs(today, userId));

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

  await store.setCycleSeenSlugs([...cycleSet], userId);
  return picked.map((c) => c.slug);
}

async function hydrate(set, userId = DEFAULT_USER_ID) {
  const cards = (await Promise.all(set.slugs.map((slug) => store.getProblem(slug, userId)))).filter(
    Boolean
  );
  const validSlugs = new Set(cards.map((c) => c.slug));
  return {
    ...set,
    slugs: set.slugs.filter((slug) => validSlugs.has(slug)),
    completedSlugs: set.completedSlugs.filter((slug) => validSlugs.has(slug)),
    cards,
  };
}

export async function getTodaysDailySet(userId = DEFAULT_USER_ID) {
  const today = store.todayStr();
  let set = await store.getDailySet(today, userId);
  if (!set || set.slugs.length === 0) {
    const slugs = await pickDailySlugs([], DAILY_SIZE, userId);
    set = await store.saveDailySet(today, slugs, userId);
  }
  return hydrate(set, userId);
}

export async function addMoreDailyCards(userId = DEFAULT_USER_ID) {
  const today = store.todayStr();
  const existing = await store.getDailySet(today, userId);
  if (!existing) throw new Error("No daily set for today yet — load Today's Work first.");
  if (existing.completedSlugs.length < existing.slugs.length) {
    throw new Error("Finish today's current cards first.");
  }

  const more = await pickDailySlugs(existing.slugs, EXTRA_BATCH_SIZE, userId);
  if (more.length === 0) {
    throw new Error('No more solved problems available to add right now.');
  }

  const updated = await store.appendDailySlugs(today, more, userId);
  return hydrate(updated, userId);
}

export async function completeDailyCard(slug, userId = DEFAULT_USER_ID) {
  const today = store.todayStr();
  const existing = await store.getDailySet(today, userId);
  if (!existing) throw new Error("No daily set for today yet — load Today's Work first.");
  if (!existing.slugs.includes(slug)) throw new Error("That card isn't part of today's set.");

  const alreadyDone = existing.completedSlugs.includes(slug);
  const updated = await store.markDailyCardComplete(today, slug, userId);
  if (!alreadyDone) {
    await store.addPoints(today, POINTS_PER_CARD, 1, userId);
    const problem = await store.getProblem(slug, userId);
    if (!problem?.code) {
      const srsMap = await store.getCardSrsMap(userId);
      await store.updateCardSrs(slug, applySm2(srsMap.get(slug), true, today), today, userId);
    }
  }
  return hydrate(updated, userId);
}

export async function generateQuizForCards(problems, apiKey, onProgress) {
  const newItems = [];
  let lastError = null;
  let idx = 0;
  for (const problem of problems) {
    idx += 1;
    if (!problem?.code) continue;
    try {
      const q = await generateVerifiedQuizQuestion({
        title: problem.title,
        contentHtml: problem.contentHtml,
        code: problem.code,
        lang: problem.lang,
        apiKey,
      });
      newItems.push({ slug: problem.slug, title: problem.title, ...q });
      onProgress?.(Math.round((idx / Math.max(1, problems.length)) * 100), problem.title);
    } catch (err) {
      lastError = err;
    }
  }
  if (newItems.length === 0) {
    throw lastError ?? new Error('No quiz questions could be generated.');
  }
  return newItems;
}

export async function getOrGenerateQuiz(apiKey, userId = DEFAULT_USER_ID, onProgress) {
  const today = store.todayStr();
  const set = await store.getDailySet(today, userId);
  if (!set) throw new Error("No daily set for today yet — load Today's Work first.");
  if (set.completedSlugs.length < set.slugs.length) {
    throw new Error("Finish all of today's cards before starting the quiz.");
  }

  const existingQuiz = set.quiz ?? [];
  const covered = new Set(existingQuiz.map((q) => q.slug));
  const pending = set.slugs.filter((slug) => !covered.has(slug));
  if (pending.length === 0) return existingQuiz;

  const problems = (
    await Promise.all(pending.map((slug) => store.getProblem(slug, userId)))
  ).filter(Boolean);
  const newItems = await generateQuizForCards(problems, apiKey, onProgress);
  const quiz = [...existingQuiz, ...newItems];
  await store.saveDailyQuiz(today, quiz, userId);
  return quiz;
}

function daysBetween(olderIso, newerIso) {
  if (!olderIso || !newerIso) return 0;
  const a = new Date(`${olderIso}T00:00:00Z`).getTime();
  const b = new Date(`${newerIso}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((b - a) / (24 * 60 * 60 * 1000)));
}

export async function answerQuizQuestion(
  slug,
  correct,
  { userId = DEFAULT_USER_ID, hintUsed = false, errorCategory } = {}
) {
  const today = store.todayStr();
  const before = await store.getDailySet(today, userId);
  if (!before) throw new Error('No daily set for today yet.');
  const alreadyAnswered = Object.prototype.hasOwnProperty.call(before.quizResults, slug);

  const updated = await store.saveDailyQuizAnswer(today, slug, correct, userId);
  if (!alreadyAnswered) {
    if (correct) await store.addPoints(today, POINTS_PER_CORRECT_ANSWER, 0, userId);
    const srsMap = await store.getCardSrsMap(userId);
    const prevSrs = srsMap.get(slug);
    const problem = await store.getProblem(slug, userId);
    const history = await store.listReviewEvents(userId);
    const slugHistory = history.filter((e) => e.slug === slug);
    const pastAccuracy =
      slugHistory.length > 0
        ? slugHistory.filter((e) => e.correct).length / slugHistory.length
        : 0.5;
    const quizItem = (before.quiz ?? []).find((q) => q.slug === slug);
    const derivedCategory = correct
      ? 'none'
      : errorCategory || classifyQuizErrorCategory(quizItem?.question || '');

    await store.recordReviewEvent(
      {
        slug,
        topic: problem?.tags?.[0] || 'Untagged',
        difficulty: problem?.difficulty || 'Medium',
        correct: !!correct,
        errorCategory: derivedCategory,
        hintUsed: !!hintUsed,
        repsBefore: prevSrs?.reps ?? 0,
        intervalBefore: prevSrs?.intervalDays ?? 0,
        easeBefore: prevSrs?.easeFactor ?? 2.5,
        daysSinceLast: daysBetween(prevSrs?.lastReviewedAt, today),
        pastAccuracy,
      },
      userId
    );

    await store.updateCardSrs(slug, applySm2(prevSrs, correct, today), today, userId);
  }
  return hydrate(updated, userId);
}
