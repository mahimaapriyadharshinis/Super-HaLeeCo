import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import DailyWork from '../src/components/DailyWork';
import * as api from '../src/api';
import type { DailySet, ProblemDetail } from '../src/api';

vi.mock('../src/api');

function buildProblem(slug: string, title: string, companies: string[] = []): ProblemDetail {
  return {
    slug,
    questionId: '1',
    title,
    difficulty: 'Easy',
    tags: ['Array'],
    lang: 'python3',
    submittedAt: 0,
    source: 'own',
    platform: 'leetcode',
    contentHtml: `<p>Solve: ${title}</p>`,
    sampleTestcase: '',
    exampleTestcases: '',
    code: 'print(1)',
    syncedAt: 0,
    sourceUrl: 'https://leetcode.com/problems/' + slug,
    companies,
    bookmarkCategory: null,
  };
}

function buildSet(overrides: Partial<DailySet> = {}): DailySet {
  const cards = [buildProblem('a', 'Problem A'), buildProblem('b', 'Problem B')];
  return {
    date: '2026-08-25',
    slugs: cards.map((c) => c.slug),
    completedSlugs: [],
    quiz: null,
    quizResults: {},
    cards,
    ...overrides,
  };
}

describe('DailyWork', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('shows the first uncompleted card once loaded', async () => {
    vi.mocked(api.fetchDailySet).mockResolvedValue(buildSet());
    render(<DailyWork />);

    expect(await screen.findByText('Solve: Problem A')).toBeInTheDocument();
  });

  it('marks a card done, updates progress bar, notifies activity, and advances', async () => {
    const onActivityChange = vi.fn();
    vi.mocked(api.fetchDailySet).mockResolvedValue(buildSet());
    vi.mocked(api.completeDailyCard).mockResolvedValue(buildSet({ completedSlugs: ['a'] }));
    render(<DailyWork onActivityChange={onActivityChange} />);

    await screen.findByText('Solve: Problem A');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');

    fireEvent.click(screen.getByText('Mark done → next'));

    await waitFor(() => expect(api.completeDailyCard).toHaveBeenCalledWith('a'));
    expect(onActivityChange).toHaveBeenCalled();
    expect(await screen.findByText('Solve: Problem B')).toBeInTheDocument();
    expect(screen.getByText('+1 PT!')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  });

  it('finishes gracefully when completed cards have no saved code for quiz', async () => {
    const codeless = { ...buildProblem('a', 'Problem A'), code: '' };
    vi.mocked(api.fetchDailySet).mockResolvedValue(
      buildSet({ slugs: ['a'], completedSlugs: ['a'], cards: [codeless] })
    );
    render(<DailyWork />);

    expect(await screen.findByText("Today's work is complete.")).toBeInTheDocument();
    expect(screen.getByText('Give me more (+7)')).toBeInTheDocument();
  });

  it('offers to start the quiz once every card is completed', async () => {
    vi.mocked(api.fetchDailySet).mockResolvedValue(
      buildSet({ completedSlugs: ['a', 'b'] })
    );
    render(<DailyWork />);

    expect(await screen.findByText('Start quiz')).toBeInTheDocument();
  });

  it('shows an empty-deck message when there are no solved problems yet', async () => {
    vi.mocked(api.fetchDailySet).mockResolvedValue(
      buildSet({ slugs: [], completedSlugs: [], cards: [] })
    );
    render(<DailyWork />);

    expect(await screen.findByText(/No solved problems yet/)).toBeInTheDocument();
  });

  it('shows company chips when the card has companies', async () => {
    const cards = [buildProblem('a', 'Problem A', ['Google', 'Meta'])];
    vi.mocked(api.fetchDailySet).mockResolvedValue(
      buildSet({ slugs: cards.map((c) => c.slug), cards })
    );
    render(<DailyWork />);

    expect(await screen.findByText('Google')).toBeInTheDocument();
    expect(screen.getByText('Meta')).toBeInTheDocument();
  });

  it('shows the pixel LOADING.. indicator while quiz questions are generating', async () => {
    vi.mocked(api.fetchDailySet).mockResolvedValue(
      buildSet({ completedSlugs: ['a', 'b'] })
    );
    let resolveQuiz!: (q: api.QuizItem[]) => void;
    vi.mocked(api.fetchDailyQuiz).mockImplementation(
      () => new Promise<api.QuizItem[]>((res) => { resolveQuiz = res; })
    );
    render(<DailyWork />);

    fireEvent.click(await screen.findByText('Start quiz'));
    expect(await screen.findByRole('status', { name: 'LOADING..' })).toBeInTheDocument();
    expect(screen.getByText('LOADING..')).toBeInTheDocument();

    resolveQuiz([
      {
        slug: 'a',
        title: 'Problem A',
        question: 'What complexity?',
        options: ['O(1)', 'O(n)', 'O(n log n)', 'O(n^2)'],
        correctIndex: 1,
        explanation: 'Single pass.',
      },
      {
        slug: 'b',
        title: 'Problem B',
        question: 'Which structure?',
        options: ['Stack', 'Queue', 'Heap', 'Trie'],
        correctIndex: 0,
        explanation: 'LIFO order.',
      },
    ]);
    expect(await screen.findByText('What complexity?')).toBeInTheDocument();
  });
});
