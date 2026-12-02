import { describe, it, expect, beforeEach, vi } from 'vitest';
import path from 'node:path';
import os from 'node:os';

process.env.HALEECO_DB_PATH = path.join(
  os.tmpdir(),
  `haleeco-reminder-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);

vi.mock('../src/leetcodeClient.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchDailyChallenge: vi.fn(async () => ({
      date: '2026-12-02',
      url: 'https://leetcode.com/problems/two-sum/',
      questionId: '1',
      title: 'Two Sum',
      slug: 'two-sum',
      difficulty: 'Easy',
      tags: ['Array', 'Hash Table'],
    })),
  };
});

const db = await import('../src/db.js');
const agent = await import('../src/reminderAgent.js');

function seedProblem(slug, title, difficulty = 'Easy') {
  db.upsertProblem({
    slug,
    questionId: '1',
    title,
    difficulty,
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

describe('reminderAgent', () => {
  beforeEach(() => {
    db.db.exec(
      'DELETE FROM problems; DELETE FROM daily_sets; DELETE FROM card_reviews; DELETE FROM activity; DELETE FROM reminder_log;'
    );
  });

  it('picks a different cat pic from recent history', async () => {
    db.recordReminderSent('2026-12-01', 'https://cats.example/old.jpg');

    const fakeFetch = vi.fn(async () => ({
      ok: true,
      json: async () => [
        { url: 'https://cats.example/old.jpg' },
        { url: 'https://cats.example/fresh.jpg' },
      ],
    }));

    const picked = await agent.fetchDailyCatPic({ fetchImpl: fakeFetch });
    expect(picked).toBe('https://cats.example/fresh.jpg');
  });

  it('falls back to Cataas if TheCatAPI fails', async () => {
    const fakeFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ _id: 'abc123' }),
      });

    const picked = await agent.fetchDailyCatPic({ fetchImpl: fakeFetch });
    expect(picked).toBe('https://cataas.com/cat/abc123');
  });

  it('builds a cute dry-run email with escaped HTML, joke, cat pic, and LeetCode daily', async () => {
    seedProblem('angle-card', 'Sum <Left & Right>', 'Medium');
    db.updateProblemFields('angle-card', { bookmarkCategory: 'Revise' });

    const fakeFetch = vi.fn(async () => ({
      ok: true,
      json: async () => [{ url: 'https://cats.example/cute.jpg' }],
    }));

    const result = await agent.runDailyReminder({ dryRun: true, fetchImpl: fakeFetch });

    expect(result.sent).toBe(false);
    expect(result.dryRun).toBe(true);
    expect(result.catUrl).toBe('https://cats.example/cute.jpg');
    expect(result.html).toContain('HALEECO DAILY PURR-ACTICE');
    expect(result.html).toContain('Joke of the Day');
    expect(result.html).toContain('https://cats.example/cute.jpg');
    expect(result.html).toContain('Sum &lt;Left &amp; Right&gt;');
    expect(result.html).toContain("Today's LeetCode Daily");
    expect(result.html).toContain('https://leetcode.com/problems/two-sum/');
    expect(db.getRecentReminderCatUrls(5)).toEqual([]);
  });

  it('sends via transport and logs the cat pic so it will not repeat tomorrow', async () => {
    seedProblem('two-sum', 'Two Sum');
    const sendMail = vi.fn(async () => ({}));
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      json: async () => [{ url: 'https://cats.example/today.jpg' }],
    }));

    const result = await agent.runDailyReminder({
      dryRun: false,
      toEmail: 'coder@example.com',
      fetchImpl: fakeFetch,
      transport: { sendMail },
    });

    expect(result.sent).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(db.getRecentReminderCatUrls(5)).toEqual(['https://cats.example/today.jpg']);
  });
});
