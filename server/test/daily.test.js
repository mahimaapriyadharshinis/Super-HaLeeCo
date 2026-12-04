import { describe, it, expect, beforeEach, vi } from 'vitest';
import path from 'node:path';
import os from 'node:os';

process.env.HALEECO_DB_PATH = path.join(
  os.tmpdir(),
  `haleeco-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);

vi.mock('../src/aiGenerate.js', () => ({
  generateQuizQuestion: vi.fn(async ({ title }) => ({
    question: `stub question about ${title}`,
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 0,
    explanation: 'stub explanation',
  })),
}));

const db = await import('../src/db.js');
const daily = await import('../src/daily.js');

function seedSolved(slug, title) {
  db.upsertProblem({
    slug,
    questionId: '1',
    title,
    difficulty: 'Easy',
    tags: JSON.stringify(['Array']),
    contentHtml: '<p>desc</p>',
    sampleTestcase: '',
    exampleTestcases: '',
    code: 'print(1)',
    lang: 'python3',
    submittedAt: Date.now(),
    syncedAt: Date.now(),
    source: 'own',
  });
}

function resetAll() {
  db.db.exec('DELETE FROM problems; DELETE FROM daily_sets; DELETE FROM card_reviews; DELETE FROM activity; DELETE FROM app_meta;');
}

describe('getTodaysDailySet', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetAll();
    for (let i = 0; i < 10; i++) seedSolved(`problem-${i}`, `Problem ${i}`);
  });

  it('returns exactly 7 cards for a fresh day', () => {
    const set = daily.getTodaysDailySet();
    expect(set.slugs.length).toBe(7);
    expect(set.cards.length).toBe(7);
  });

  it('returns the same set on a second call the same day', () => {
    const first = daily.getTodaysDailySet();
    const second = daily.getTodaysDailySet();
    expect(second.slugs).toEqual(first.slugs);
  });
});

describe('addMoreDailyCards', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetAll();
    for (let i = 0; i < 10; i++) seedSolved(`problem-${i}`, `Problem ${i}`);
  });

  it('throws before the current batch is completed', () => {
    daily.getTodaysDailySet();
    expect(() => daily.addMoreDailyCards()).toThrow(/finish/i);
  });

  it('appends more cards without repeating ones already given today', () => {
    const first = daily.getTodaysDailySet();
    for (const slug of first.slugs) daily.completeDailyCard(slug);

    const more = daily.addMoreDailyCards();
    const firstBatch = more.slugs.slice(0, 7);
    const secondBatch = more.slugs.slice(7);
    expect(secondBatch.length).toBeGreaterThan(0);
    expect(secondBatch.some((s) => firstBatch.includes(s))).toBe(false);
  });

  it('errors once the whole solved deck has been handed out for the day', () => {
    const first = daily.getTodaysDailySet();
    for (const slug of first.slugs) daily.completeDailyCard(slug);
    const more = daily.addMoreDailyCards();
    for (const slug of more.slugs.slice(7)) daily.completeDailyCard(slug);

    expect(() => daily.addMoreDailyCards()).toThrow(/no more solved problems/i);
  });
});

describe('quiz flow and points', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetAll();
    for (let i = 0; i < 7; i++) seedSolved(`problem-${i}`, `Problem ${i}`);
  });

  it('awards a point per completed card and 2 points per correct quiz answer, exactly once each', async () => {
    const set = daily.getTodaysDailySet();
    for (const slug of set.slugs) daily.completeDailyCard(slug);
    // Repeating a completion shouldn't double-award.
    daily.completeDailyCard(set.slugs[0]);

    const quiz = await daily.getOrGenerateQuiz();
    expect(quiz.length).toBe(7);

    daily.answerQuizQuestion(quiz[0].slug, true);
    // Repeating an answer shouldn't double-award either.
    daily.answerQuizQuestion(quiz[0].slug, true);
    daily.answerQuizQuestion(quiz[1].slug, false);

    const activity = db.getActivity(1);
    const today = activity.series[activity.series.length - 1];
    // 7 cards * 1pt + 1 correct answer * 2pt = 9
    expect(today.points).toBe(9);
    expect(today.count).toBe(7);
    expect(activity.currentStreak).toBe(1);
  });
});

describe('edge cases and cleanup', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetAll();
  });

  it('rebuilds today set if problems are added after an empty initial check', () => {
    const emptySet = daily.getTodaysDailySet();
    expect(emptySet.slugs).toEqual([]);

    seedSolved('two-sum', 'Two Sum');
    const populated = daily.getTodaysDailySet();
    expect(populated.slugs).toEqual(['two-sum']);
  });

  it('falls back to non-own cards when no own solves exist', () => {
    db.upsertProblem({
      slug: 'demo-card',
      questionId: '1',
      title: 'Demo Card',
      difficulty: 'Easy',
      tags: JSON.stringify(['Array']),
      contentHtml: '<p>desc</p>',
      sampleTestcase: '',
      exampleTestcases: '',
      code: 'print(1)',
      lang: 'python3',
      submittedAt: Date.now(),
      syncedAt: Date.now(),
      source: 'ai',
    });

    const set = daily.getTodaysDailySet();
    expect(set.slugs).toEqual(['demo-card']);
  });

  it('cleans up daily_sets and card_reviews when deleting a problem', () => {
    seedSolved('keep-me', 'Keep Me');
    seedSolved('delete-me', 'Delete Me');
    const set = daily.getTodaysDailySet();
    expect(set.slugs.length).toBe(2);

    db.updateCardSrs('delete-me', { easeFactor: 2.5, intervalDays: 1, reps: 1, dueDate: '2026-03-02' }, '2026-03-01');
    db.deleteProblem('delete-me');

    const after = daily.getTodaysDailySet();
    expect(after.slugs).toEqual(['keep-me']);
    expect(db.getCardSrsMap().has('delete-me')).toBe(false);
  });

  it('bookmarks problems by category, filters by category, and preserves bookmarks on upsert', () => {
    seedSolved('two-sum', 'Two Sum');
    seedSolved('valid-parentheses', 'Valid Parentheses');

    db.updateProblemFields('two-sum', { bookmarkCategory: 'Revise' });
    db.updateProblemFields('valid-parentheses', { bookmarkCategory: 'Tricky' });

    expect(db.listBookmarkCategories()).toEqual(['Revise', 'Tricky']);
    expect(db.listProblems({ bookmark: '__all__' }).map((p) => p.slug).sort()).toEqual([
      'two-sum',
      'valid-parentheses',
    ]);
    expect(db.listProblems({ bookmark: 'Revise' }).map((p) => p.slug)).toEqual(['two-sum']);

    // Re-syncing the problem should not wipe its bookmark category
    seedSolved('two-sum', 'Two Sum');
    expect(db.getProblem('two-sum').bookmarkCategory).toBe('Revise');

    db.updateProblemFields('two-sum', { bookmarkCategory: null });
    expect(db.listBookmarkCategories()).toEqual(['Tricky']);
  });

  it('exports and imports full backup cleanly', () => {
    seedSolved('two-sum', 'Two Sum');
    db.updateProblemFields('two-sum', { bookmarkCategory: 'Interview' });
    db.addPoints('2026-12-02', 5, 3);

    const backup = db.exportFullBackup();
    expect(backup.problems.length).toBe(1);
    expect(backup.activity.length).toBe(1);

    resetAll();
    expect(db.listProblems({}).length).toBe(0);

    db.importFullBackup(backup);
    expect(db.getProblem('two-sum').bookmarkCategory).toBe('Interview');
  });
});

describe('SM-2 rotation over multiple days', () => {
  beforeEach(() => {
    resetAll();
    for (let i = 0; i < 7; i++) seedSolved(`problem-${i}`, `Problem ${i}`);
  });

  it('keeps offering a full daily set even once every card has a future due date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));

    let set = daily.getTodaysDailySet();
    expect(set.slugs.length).toBe(7);
    for (const slug of set.slugs) daily.completeDailyCard(slug);
    const quiz = await daily.getOrGenerateQuiz();
    for (const q of quiz) daily.answerQuizQuestion(q.slug, true);

    // First correct rep -> 1-day interval. The very next day it's due again.
    vi.setSystemTime(new Date('2026-03-02T12:00:00Z'));
    set = daily.getTodaysDailySet();
    expect(set.slugs.length).toBe(7);
    for (const slug of set.slugs) daily.completeDailyCard(slug);
    const quiz2 = await daily.getOrGenerateQuiz();
    for (const q of quiz2) daily.answerQuizQuestion(q.slug, true);

    // Second correct rep -> 6-day interval, due 2026-03-08. With only 7
    // cards total and none due, pickDailySlugs should still fall back to a
    // full 7-card set instead of coming up short.
    vi.setSystemTime(new Date('2026-03-03T12:00:00Z'));
    set = daily.getTodaysDailySet();
    expect(set.slugs.length).toBe(7);

    vi.useRealTimers();
  });

  it('never repeats any question until a full cycle of the entire deck is done, even after wrong quiz answers', async () => {
    resetAll();
    // 17 questions -> Cycle 1 needs 7 + 7 + 3 = 17 distinct questions before any repeat.
    for (let i = 0; i < 17; i++) seedSolved(`cycle-${i}`, `Cycle ${i}`);

    vi.useFakeTimers();

    // Day 1: 7 cards, all answered WRONG in quiz (due immediately on Day 2 under SM-2)
    vi.setSystemTime(new Date('2026-04-01T12:00:00Z'));
    const day1 = daily.getTodaysDailySet();
    expect(day1.slugs.length).toBe(7);
    for (const slug of day1.slugs) daily.completeDailyCard(slug);
    const quiz1 = await daily.getOrGenerateQuiz();
    for (const q of quiz1) daily.answerQuizQuestion(q.slug, false);

    // Day 2: 7 completely different cards (no repeats from Day 1 despite Day 1 being due)
    vi.setSystemTime(new Date('2026-04-02T12:00:00Z'));
    const day2 = daily.getTodaysDailySet();
    expect(day2.slugs.length).toBe(7);
    const seen = new Set(day1.slugs);
    for (const slug of day2.slugs) {
      expect(seen.has(slug)).toBe(false);
      seen.add(slug);
    }

    // Day 3: first 3 cards MUST be the final 3 unseen problems to finish Cycle 1 (17/17),
    // and only the remaining 4 slots start Cycle 2 (without repeating any of Day 3's own cards).
    vi.setSystemTime(new Date('2026-04-03T12:00:00Z'));
    const day3 = daily.getTodaysDailySet();
    expect(day3.slugs.length).toBe(7);
    const remainingForCycle1 = day3.slugs.slice(0, 3);
    for (const slug of remainingForCycle1) {
      expect(seen.has(slug)).toBe(false);
      seen.add(slug);
    }
    expect(seen.size).toBe(17);

    // Cycle 2 starts with the 4 overflow cards from Day 3, and Day 4 + Day 5 finish the
    // remaining 13 cards of Cycle 2 with zero repeats within Cycle 2.
    const cycle2Seen = new Set(day3.slugs.slice(3));
    expect(cycle2Seen.size).toBe(4);

    vi.setSystemTime(new Date('2026-04-04T12:00:00Z'));
    const day4 = daily.getTodaysDailySet();
    expect(day4.slugs.length).toBe(7);
    for (const slug of day4.slugs) {
      expect(cycle2Seen.has(slug)).toBe(false);
      cycle2Seen.add(slug);
    }
    expect(cycle2Seen.size).toBe(11);

    vi.setSystemTime(new Date('2026-04-05T12:00:00Z'));
    const day5 = daily.getTodaysDailySet();
    expect(day5.slugs.length).toBe(7);
    for (const slug of day5.slugs.slice(0, 6)) {
      expect(cycle2Seen.has(slug)).toBe(false);
      cycle2Seen.add(slug);
    }
    expect(cycle2Seen.size).toBe(17);

    vi.useRealTimers();
  });
});
