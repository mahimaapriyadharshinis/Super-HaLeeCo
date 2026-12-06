import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';

process.env.HALEECO_DB_PATH = path.join(
  os.tmpdir(),
  `haleeco-sync-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);

const mockFetchPage = vi.fn();
const mockFetchDetails = vi.fn();

vi.mock('../src/leetcodeClient.js', () => ({
  fetchSubmissionPage: mockFetchPage,
  fetchSubmissionDetails: mockFetchDetails,
}));

const { runSync } = await import('../src/sync.js');

describe('runSync resilience and batching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchPage.mockResolvedValue({
      hasNext: false,
      lastKey: null,
      submissions: [
        { id: '101', statusDisplay: 'Accepted', lang: 'python3', timestamp: '1000', titleSlug: 'good-one', title: 'Good One' },
        { id: '102', statusDisplay: 'Accepted', lang: 'python3', timestamp: '1001', titleSlug: 'null-one', title: 'Null One' },
      ],
    });
  });

  it('skips submissions whose details return null instead of crashing', async () => {
    mockFetchDetails.mockImplementation(async (id) => {
      if (id === '102') return null;
      return {
        code: 'print(1)',
        lang: { name: 'python3', verboseName: 'Python3' },
        question: {
          questionId: '1',
          title: 'Good One',
          titleSlug: 'good-one',
          content: '<p>hi</p>',
          difficulty: 'Easy',
          exampleTestcases: '',
          sampleTestCase: '',
          topicTags: [{ name: 'Array' }],
        },
      };
    });

    const summary = await runSync({ persist: false });
    expect(summary.totalAccepted).toBe(2);
    expect(summary.updated).toBe(1);
    expect(summary.unavailableSlugs).toEqual(['null-one']);
    expect(summary.syncedProblems.map((p) => p.slug)).toEqual(['good-one']);
  });

  it('respects batchLimit and reports remaining count', async () => {
    mockFetchDetails.mockResolvedValue({
      code: 'print(1)',
      lang: { name: 'python3', verboseName: 'Python3' },
      question: {
        questionId: '1',
        title: 'Good One',
        titleSlug: 'good-one',
        content: '<p>hi</p>',
        difficulty: 'Easy',
        exampleTestcases: '',
        sampleTestCase: '',
        topicTags: [{ name: 'Array' }],
      },
    });

    const summary = await runSync({ persist: false, batchLimit: 1 });
    expect(summary.updated).toBe(1);
    expect(summary.remaining).toBe(1);
  });

  it('retains failed coding attempts alongside Accepted submissions', async () => {
    mockFetchPage.mockResolvedValue({
      hasNext: false,
      lastKey: null,
      submissions: [
        { id: '201', statusDisplay: 'Accepted', lang: 'python3', timestamp: '2002', titleSlug: 'two-sum', title: 'Two Sum' },
        { id: '202', statusDisplay: 'Wrong Answer', lang: 'python3', timestamp: '2001', titleSlug: 'two-sum', title: 'Two Sum' },
        { id: '203', statusDisplay: 'Time Limit Exceeded', lang: 'python3', timestamp: '2000', titleSlug: 'two-sum', title: 'Two Sum' },
      ],
    });
    mockFetchDetails.mockResolvedValue({
      code: 'print(1)',
      lang: { name: 'python3', verboseName: 'Python3' },
      question: {
        questionId: '1',
        title: 'Two Sum',
        titleSlug: 'two-sum',
        content: '<p>sum</p>',
        difficulty: 'Easy',
        exampleTestcases: '',
        sampleTestCase: '',
        topicTags: [{ name: 'Array' }],
      },
    });

    const summary = await runSync({ persist: false });
    expect(summary.totalAccepted).toBe(1);
    expect(summary.totalAttempts).toBe(3);
    expect(summary.failedAttempts).toBe(2);
    expect(summary.attempts.map((a) => a.status)).toEqual([
      'Accepted',
      'Wrong Answer',
      'Time Limit Exceeded',
    ]);
  });
});
