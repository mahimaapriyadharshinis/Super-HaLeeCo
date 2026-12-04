import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  resetLocalStoreCache,
  upsertLocalProblems,
  listLocalProblems,
  updateLocalProblem,
  deleteLocalProblem,
  getLocalTodaysDailySet,
  completeLocalDailyCard,
  answerLocalDailyQuiz,
  getLocalActivity,
  exportLocalBackup,
  importLocalBackup,
  type StoredProblem,
} from '../src/localStore';

function makeProblem(slug: string, title: string): StoredProblem {
  return {
    slug,
    questionId: '1',
    title,
    difficulty: 'Easy',
    tags: ['Array'],
    lang: 'python3',
    submittedAt: 0,
    syncedAt: 0,
    source: 'own',
    platform: 'leetcode',
    contentHtml: '<p>desc</p>',
    sampleTestcase: '',
    exampleTestcases: '',
    code: 'print(1)',
    sourceUrl: 'https://leetcode.com/problems/' + slug,
    companies: [],
    bookmarkCategory: null,
  };
}

describe('localStore (browser-isolated persistence)', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLocalStoreCache();
  });

  it('persists problems, bookmarks, daily progress, and streaks in browser storage', async () => {
    await upsertLocalProblems([makeProblem('two-sum', 'Two Sum'), makeProblem('add-two', 'Add Two')]);

    await updateLocalProblem('two-sum', { bookmarkCategory: 'Revise' });
    const bookmarked = await listLocalProblems({ bookmark: 'Revise' });
    expect(bookmarked.map((p) => p.slug)).toEqual(['two-sum']);

    const daily = await getLocalTodaysDailySet();
    expect(daily.slugs.length).toBe(2);

    await completeLocalDailyCard('two-sum');
    const act = await getLocalActivity();
    expect(act.currentStreak).toBe(1);
    expect(act.series[act.series.length - 1].points).toBe(1);
  });

  it('cleans up daily sets when deleting a problem and supports export/import backup', async () => {
    await upsertLocalProblems([makeProblem('a', 'A'), makeProblem('b', 'B')]);
    await getLocalTodaysDailySet();
    await completeLocalDailyCard('a');

    const backup = await exportLocalBackup();
    expect(backup.problems.length).toBe(2);

    await deleteLocalProblem('b');
    expect((await getLocalTodaysDailySet()).slugs).toEqual(['a']);

    localStorage.clear();
    resetLocalStoreCache();
    await importLocalBackup(backup);
    expect((await listLocalProblems({})).length).toBe(2);
    expect((await getLocalActivity()).currentStreak).toBe(1);
  });

  it('does not repeat any daily question until a full cycle of all questions is done', async () => {
    const deck = Array.from({ length: 15 }, (_, i) => makeProblem(`p-${i}`, `Problem ${i}`));
    await upsertLocalProblems(deck);

    vi.useFakeTimers();

    vi.setSystemTime(new Date('2026-05-01T12:00:00Z'));
    const day1 = await getLocalTodaysDailySet();
    expect(day1.slugs.length).toBe(7);
    for (const slug of day1.slugs) {
      await completeLocalDailyCard(slug);
      await answerLocalDailyQuiz(slug, false);
    }

    vi.setSystemTime(new Date('2026-05-02T12:00:00Z'));
    const day2 = await getLocalTodaysDailySet();
    expect(day2.slugs.length).toBe(7);
    const seen = new Set(day1.slugs);
    for (const slug of day2.slugs) {
      expect(seen.has(slug)).toBe(false);
      seen.add(slug);
    }

    vi.setSystemTime(new Date('2026-05-03T12:00:00Z'));
    const day3 = await getLocalTodaysDailySet();
    expect(day3.slugs.length).toBe(7);
    expect(seen.has(day3.slugs[0])).toBe(false);
    seen.add(day3.slugs[0]);
    expect(seen.size).toBe(15);

    vi.useRealTimers();
  });
});
