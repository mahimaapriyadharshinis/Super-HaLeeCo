import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import {
  fetchDailySet,
  addMoreDailyCards,
  completeDailyCard,
  fetchDailyQuiz,
  answerDailyQuiz,
} from '../api';
import type { DailySet, ProblemDetail, QuizItem } from '../api';
import PixelLoader from './PixelLoader';
import BookmarkButton from './BookmarkButton';
import PixelGlitterBurst from './PixelGlitterBurst';

const LANG_ALIASES: Record<string, string> = {
  python3: 'python',
  python: 'python',
  cpp: 'cpp',
  'c++': 'cpp',
  c: 'c',
  java: 'java',
  javascript: 'javascript',
  typescript: 'typescript',
  csharp: 'csharp',
  'c#': 'csharp',
  golang: 'go',
  go: 'go',
  kotlin: 'kotlin',
  swift: 'swift',
  rust: 'rust',
  ruby: 'ruby',
  scala: 'scala',
  php: 'php',
};

function localTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function CompanyChips({ companies }: { companies: string[] }) {
  if (companies.length === 0) return null;
  return (
    <div className="company-row">
      {companies.slice(0, 8).map((c) => (
        <span key={c} className="company-chip">
          {c}
        </span>
      ))}
      {companies.length > 8 && (
        <span className="company-chip company-chip-more">+{companies.length - 8} more</span>
      )}
    </div>
  );
}

function DailyCard({
  problem,
  onDone,
  bookmarkCategories = [],
  onBookmark,
}: {
  problem: ProblemDetail;
  onDone: () => void;
  bookmarkCategories?: string[];
  onBookmark?: (slug: string, category: string | null) => Promise<void> | void;
}) {
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLButtonElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cleanHtml = useMemo(
    () => DOMPurify.sanitize(problem.contentHtml || ''),
    [problem.contentHtml]
  );

  const highlighted = useMemo(() => {
    const lang = LANG_ALIASES[problem.lang?.toLowerCase() ?? ''] ?? undefined;
    try {
      const result = lang
        ? hljs.highlight(problem.code || '', { language: lang })
        : hljs.highlightAuto(problem.code || '');
      return result.value;
    } catch {
      return problem.code || '';
    }
  }, [problem.code, problem.lang]);

  return (
    <div className={`flashcard ${flipped ? 'is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)}>
      <div className="flashcard-inner">
        <div className="flashcard-face flashcard-front">
          <div className="card-header">
            <span className={`difficulty-badge difficulty-${problem.difficulty?.toLowerCase()}`}>
              {problem.difficulty}
            </span>
            <h2>
              {problem.questionId ? `${problem.questionId}. ` : ''}
              {problem.title}
            </h2>
          </div>
          <div className="tag-row">
            {problem.tags.map((t) => (
              <span key={t} className="tag-chip">
                {t}
              </span>
            ))}
            {onBookmark && (
              <BookmarkButton
                slug={problem.slug}
                category={problem.bookmarkCategory}
                existingCategories={bookmarkCategories}
                onSave={onBookmark}
              />
            )}
          </div>
          <CompanyChips companies={problem.companies} />
          <div className="problem-content" dangerouslySetInnerHTML={{ __html: cleanHtml }} />
          <div className="flip-hint">Click card or press space to reveal the code →</div>
        </div>

        <div className="flashcard-face flashcard-back">
          <div className="card-header">
            <h2>
              {problem.questionId ? `${problem.questionId}. ` : ''}
              {problem.title}
            </h2>
            <span className="lang-badge">{problem.lang}</span>
          </div>
          {problem.code ? (
            <pre className="code-block">
              <code
                className={`hljs language-${problem.lang}`}
                dangerouslySetInnerHTML={{ __html: highlighted }}
              />
            </pre>
          ) : (
            <div className="code-block empty-code">No solution saved yet.</div>
          )}
          <div className="back-actions">
            <button
              className="pixel-btn accent"
              onClick={(e) => {
                e.stopPropagation();
                onDone();
              }}
            >
              Mark done → next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function QuizBox({
  item,
  index,
  total,
  onAnswered,
  onAdvance,
  onError,
}: {
  item: QuizItem;
  index: number;
  total: number;
  onAnswered: (slug: string, correct: boolean) => void;
  onAdvance: (nextSet: DailySet) => void;
  onError: (msg: string) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [pendingSet, setPendingSet] = useState<DailySet | null>(null);

  async function handleSelectOption(optionIndex: number) {
    if (selected !== null) return;
    setSelected(optionIndex);
    const correct = optionIndex === item.correctIndex;
    try {
      const updated = await answerDailyQuiz(item.slug, correct);
      setPendingSet(updated);
      onAnswered(item.slug, correct);
    } catch (err) {
      setSelected(null);
      onError(err instanceof Error ? err.message : 'Failed to record answer');
    }
  }

  return (
    <div className="pixel-panel quiz-box">
      <div className="quiz-header">
        <span>
          Question {index + 1} / {total}
        </span>
        <span className="lang-badge">{item.title}</span>
      </div>
      <p className="quiz-question">{item.question}</p>
      <div className="quiz-options">
        {item.options.map((option, i) => {
          let cls = 'quiz-option';
          if (selected !== null) {
            if (i === item.correctIndex) cls += ' correct';
            else if (i === selected) cls += ' incorrect';
          }
          return (
            <button
              key={i}
              className={cls}
              disabled={selected !== null}
              onClick={() => handleSelectOption(i)}
            >
              <span className="quiz-option-letter">{String.fromCharCode(65 + i)}</span>
              {option}
            </button>
          );
        })}
      </div>
      {selected !== null && (
        <>
          <p className="quiz-answer">{item.explanation}</p>
          <button
            className="pixel-btn accent"
            onClick={() => pendingSet && onAdvance(pendingSet)}
            disabled={!pendingSet}
          >
            {pendingSet ? 'Next question' : 'Saving…'}
          </button>
        </>
      )}
    </div>
  );
}

export default function DailyWork({
  onActivityChange,
  bookmarkCategories = [],
  onBookmark,
  refreshKey = 0,
}: {
  onActivityChange?: () => void;
  bookmarkCategories?: string[];
  onBookmark?: (slug: string, category: string | null) => Promise<void> | void;
  refreshKey?: number;
}) {
  const [dailySet, setDailySet] = useState<DailySet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quizLoading, setQuizLoading] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [pendingAnswerSlug, setPendingAnswerSlug] = useState<string | null>(null);
  const [burst, setBurst] = useState<{
    key: number;
    intensity: 'normal' | 'big';
    badge: string;
  }>({ key: 0, intensity: 'normal', badge: '' });

  const quiz = dailySet?.quiz ?? [];
  const quizCoveredSlugs = new Set(quiz.map((q) => q.slug));
  const quizEligibleSlugs = new Set(
    (dailySet?.cards ?? []).filter((c) => Boolean(c.code?.trim())).map((c) => c.slug)
  );
  const pendingQuizSlugs = dailySet
    ? dailySet.completedSlugs.filter(
        (slug) => quizEligibleSlugs.has(slug) && !quizCoveredSlugs.has(slug)
      )
    : [];
  const quizIndex = quiz.findIndex((q) => dailySet?.quizResults[q.slug] === undefined);

  useEffect(() => {
    let cancelled = false;
    fetchDailySet()
      .then((set) => {
        if (!cancelled) setDailySet(set);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    function checkDayRollover() {
      if (document.visibilityState === 'hidden') return;
      if (dailySet && dailySet.date !== localTodayStr()) {
        fetchDailySet()
          .then((fresh) => {
            setDailySet(fresh);
            setPendingAnswerSlug(null);
            onActivityChange?.();
          })
          .catch(() => {});
      }
    }
    window.addEventListener('focus', checkDayRollover);
    document.addEventListener('visibilitychange', checkDayRollover);
    return () => {
      window.removeEventListener('focus', checkDayRollover);
      document.removeEventListener('visibilitychange', checkDayRollover);
    };
  }, [dailySet, onActivityChange]);

  async function handleCardDone(slug: string) {
    setError('');
    try {
      const updated = await completeDailyCard(slug);
      setDailySet(updated);
      onActivityChange?.();
      const allCardsFinished =
        updated.completedSlugs.length >= updated.slugs.length && updated.slugs.length > 0;
      setBurst((prev) => ({
        key: prev.key + 1,
        intensity: allCardsFinished ? 'big' : 'normal',
        badge: '+1 PT!',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark card complete');
    }
  }

  async function handleStartQuiz() {
    setQuizLoading(true);
    setError('');
    try {
      const generated = await fetchDailyQuiz();
      setDailySet((prev) => (prev ? { ...prev, quiz: generated } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate quiz');
    } finally {
      setQuizLoading(false);
    }
  }

  async function handleGiveMeMore() {
    setMoreLoading(true);
    setError('');
    try {
      const updated = await addMoreDailyCards();
      setDailySet(updated);
      setPendingAnswerSlug(null);
      onActivityChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add more cards');
    } finally {
      setMoreLoading(false);
    }
  }

  async function handleCardBookmark(slug: string, category: string | null) {
    if (!onBookmark) return;
    await onBookmark(slug, category);
    setDailySet((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.slug === slug ? { ...c, bookmarkCategory: category } : c
            ),
          }
        : prev
    );
  }

  if (loading) {
    return (
      <div className="empty-main">
        <PixelLoader label="LOADING.." subtext="Building today's set" />
      </div>
    );
  }
  if (error && !dailySet) return <div className="empty-main">{error}</div>;
  if (!dailySet) return null;

  const remaining = dailySet.cards.filter((c) => !dailySet.completedSlugs.includes(c.slug));
  const cardsDone = dailySet.completedSlugs.length >= dailySet.slugs.length && dailySet.slugs.length > 0;

  if (dailySet.slugs.length === 0) {
    return (
      <div className="empty-main">
        <p>No solved problems yet to build today's set from.</p>
        <p>Sync or add some cards first, then come back for Today's Work.</p>
      </div>
    );
  }

  const answeredQuizCount = new Set([
    ...Object.keys(dailySet.quizResults),
    ...(pendingAnswerSlug ? [pendingAnswerSlug] : []),
  ]).size;
  const totalSteps = dailySet.slugs.length + quiz.length;
  const doneSteps = dailySet.completedSlugs.length + answeredQuizCount;
  const progressPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;

  return (
    <>
      <PixelGlitterBurst
        burstKey={burst.key}
        intensity={burst.intensity}
        badgeText={burst.badge}
      />
      <div className="daily-work">
      <div className="daily-progress pixel-panel">
        <div className="daily-progress-header">
          <span className="daily-progress-label">TODAY'S WORK</span>
          <span className="daily-progress-count">
            {dailySet.completedSlugs.length} / {dailySet.slugs.length} cards
            {quiz.length > 0 && (
              <>
                {' '}
                · quiz {answeredQuizCount} / {quiz.length}
              </>
            )}
          </span>
        </div>
        <div
          className="daily-progress-track"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="daily-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      </div>

      {error && <div className="login-message login-error">{error}</div>}

      {!cardsDone && remaining[0] && (
        <DailyCard
          key={remaining[0].slug}
          problem={remaining[0]}
          onDone={() => handleCardDone(remaining[0].slug)}
          bookmarkCategories={bookmarkCategories}
          onBookmark={onBookmark ? handleCardBookmark : undefined}
        />
      )}

      {cardsDone && quizIndex !== -1 && (
        <QuizBox
          key={quiz[quizIndex].slug}
          item={quiz[quizIndex]}
          index={quizIndex}
          total={quiz.length}
          onAnswered={(slug, correct) => {
            setPendingAnswerSlug(slug);
            onActivityChange?.();
            if (correct) {
              setBurst((prev) => ({
                key: prev.key + 1,
                intensity: 'normal',
                badge: '+2 PTS!',
              }));
            }
          }}
          onAdvance={(nextSet) => {
            setPendingAnswerSlug(null);
            setDailySet(nextSet);
          }}
          onError={setError}
        />
      )}

      {cardsDone && quizIndex === -1 && pendingQuizSlugs.length > 0 && (
        <div className="pixel-panel daily-summary">
          {quizLoading ? (
            <PixelLoader label="LOADING.." subtext="Generating hard quiz from your code…" />
          ) : (
            <>
              <p>All {dailySet.slugs.length} cards done for today.</p>
              <p>Next: a hard quiz on the algorithm and code behind each one.</p>
              <button className="pixel-btn accent" onClick={handleStartQuiz}>
                Start quiz
              </button>
            </>
          )}
        </div>
      )}

      {cardsDone && pendingQuizSlugs.length === 0 && quizIndex === -1 && (
        <div className="pixel-panel daily-summary">
          <p>Today's work is complete.</p>
          {quiz.length > 0 && (
            <p>
              {Object.values(dailySet.quizResults).filter(Boolean).length} / {quiz.length} quiz
              questions correct.
            </p>
          )}
          <button className="pixel-btn accent" onClick={handleGiveMeMore} disabled={moreLoading}>
            {moreLoading ? 'Fetching more…' : 'Give me more (+7)'}
          </button>
          <p className="daily-summary-hint">
            Or come back tomorrow for a fresh 7 — nothing repeats within 10 days.
          </p>
        </div>
      )}
      </div>
    </>
  );
}
