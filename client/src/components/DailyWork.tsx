import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import {
  fetchDailySet,
  addMoreDailyCards,
  completeDailyCard,
  fetchDailyQuiz,
  answerDailyQuiz,
  fetchSocraticHint,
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

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
    () =>
      DOMPurify.sanitize(problem.contentHtml || '', {
        FORBID_TAGS: ['form', 'iframe', 'object', 'embed'],
      }),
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
      return escapeHtml(problem.code || '');
    }
  }, [problem.code, problem.lang]);

  return (
    <div className={`flashcard ${flipped ? 'is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)}>
      <div className="flashcard-inner">
        <div className="flashcard-face flashcard-front" tabIndex={0}>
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

        <div className="flashcard-face flashcard-back" tabIndex={0}>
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
  answeredCorrect,
  selectedChoice,
  allAnswered,
  onSelectAnswer,
  onPrev,
  onNext,
  onFinish,
}: {
  item: QuizItem;
  index: number;
  total: number;
  answeredCorrect: boolean | undefined;
  selectedChoice: number | undefined;
  allAnswered: boolean;
  onSelectAnswer: (item: QuizItem, optionIndex: number, hintUsed?: boolean) => Promise<void>;
  onPrev: () => void;
  onNext: () => void;
  onFinish: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [hint, setHint] = useState('');
  const [hintLoading, setHintLoading] = useState(false);
  const isAnswered = answeredCorrect !== undefined || selectedChoice !== undefined;
  const isLast = index >= total - 1;

  async function handleOptionClick(optionIndex: number) {
    if (isAnswered || submitting) return;
    setSubmitting(true);
    try {
      await onSelectAnswer(item, optionIndex, !!hint);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestHint() {
    if (hintLoading || hint) return;
    setHintLoading(true);
    try {
      const res = await fetchSocraticHint({
        slug: item.slug,
        title: item.title,
        question: item.question,
      });
      setHint(res.hint);
    } catch {
      setHint('Focus on the loop invariant and edge-case inputs before choosing.');
    } finally {
      setHintLoading(false);
    }
  }

  return (
    <div className="pixel-panel quiz-box">
      <div className="quiz-header">
        <span>
          Question {index + 1} / {total}
          {answeredCorrect !== undefined && (
            <span className={`quiz-status-tag ${answeredCorrect ? 'is-correct' : 'is-incorrect'}`}>
              {answeredCorrect ? ' · ✓ CORRECT' : ' · ✗ INCORRECT'}
            </span>
          )}
        </span>
        <span className="lang-badge">{item.title}</span>
      </div>
      <p className="quiz-question">{item.question}</p>
      {!isAnswered && (
        <div className="quiz-hint-bar">
          {hint ? (
            <p className="hint-box">{hint}</p>
          ) : (
            <button
              type="button"
              className="pixel-btn small ghost"
              onClick={handleRequestHint}
              disabled={hintLoading}
            >
              {hintLoading ? 'Thinking…' : 'Get Hint (no spoiler)'}
            </button>
          )}
        </div>
      )}
      <div className="quiz-options">
        {item.options.map((option, i) => {
          let cls = 'quiz-option';
          if (isAnswered) {
            if (i === item.correctIndex) cls += ' correct';
            else if (i === selectedChoice) cls += ' incorrect';
          }
          return (
            <button
              key={i}
              className={cls}
              disabled={isAnswered || submitting}
              onClick={() => handleOptionClick(i)}
            >
              <span className="quiz-option-letter">{String.fromCharCode(65 + i)}</span>
              {option}
            </button>
          );
        })}
      </div>
      {isAnswered && <p className="quiz-answer">{item.explanation}</p>}
      <div className="quiz-nav">
        <button className="pixel-btn" onClick={onPrev} disabled={index === 0}>
          ← Prev
        </button>
        <span className="quiz-nav-pos">
          {index + 1} / {total}
        </span>
        {isLast && allAnswered ? (
          <button className="pixel-btn accent" onClick={onFinish}>
            Finish quiz →
          </button>
        ) : (
          <button className="pixel-btn accent" onClick={onNext} disabled={isLast}>
            Next →
          </button>
        )}
      </div>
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
  const [activeQuizIndex, setActiveQuizIndex] = useState<number | null>(null);
  const [quizFinishedView, setQuizFinishedView] = useState(false);
  const [selectedChoices, setSelectedChoices] = useState<Record<string, number>>({});
  const [burst, setBurst] = useState<{
    key: number;
    intensity: 'normal' | 'big';
    variant: 'celebrate' | 'ohno';
    badge: string;
  }>({ key: 0, intensity: 'normal', variant: 'celebrate', badge: '' });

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
  const firstUnansweredIndex = quiz.findIndex(
    (q) => dailySet?.quizResults[q.slug] === undefined
  );
  const allQuizAnswered = quiz.length > 0 && firstUnansweredIndex === -1;
  const resolvedQuizIndex =
    quiz.length === 0
      ? -1
      : activeQuizIndex !== null
        ? Math.min(Math.max(activeQuizIndex, 0), quiz.length - 1)
        : firstUnansweredIndex !== -1
          ? firstUnansweredIndex
          : 0;
  const showQuizView =
    quiz.length > 0 && (!allQuizAnswered || (activeQuizIndex !== null && !quizFinishedView));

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
            setActiveQuizIndex(null);
            setQuizFinishedView(false);
            setSelectedChoices({});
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
    const prevSet = dailySet;
    const willFinishAll =
      dailySet !== null &&
      dailySet.slugs.length > 0 &&
      dailySet.completedSlugs.length + 1 >= dailySet.slugs.length;
    setDailySet((prev) =>
      prev && !prev.completedSlugs.includes(slug)
        ? { ...prev, completedSlugs: [...prev.completedSlugs, slug] }
        : prev
    );
    setBurst((prev) => ({
      key: prev.key + 1,
      intensity: willFinishAll ? 'big' : 'normal',
      variant: 'celebrate',
      badge: '+1 PT!',
    }));
    try {
      const updated = await completeDailyCard(slug);
      setDailySet((prev) => {
        if (!prev || prev.date !== updated.date) return updated;
        const mergedCompleted = Array.from(
          new Set([...updated.completedSlugs, ...prev.completedSlugs])
        );
        return { ...updated, completedSlugs: mergedCompleted };
      });
      onActivityChange?.();
    } catch (err) {
      setDailySet(prevSet);
      setError(err instanceof Error ? err.message : 'Failed to mark card complete');
    }
  }

  async function handleStartQuiz() {
    setQuizLoading(true);
    setError('');
    try {
      const generated = await fetchDailyQuiz();
      const nextFirst = generated.findIndex((q) => dailySet?.quizResults[q.slug] === undefined);
      setDailySet((prev) => (prev ? { ...prev, quiz: generated } : prev));
      setActiveQuizIndex(nextFirst !== -1 ? nextFirst : 0);
      setQuizFinishedView(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate quiz');
    } finally {
      setQuizLoading(false);
    }
  }

  async function handleAnswerQuiz(item: QuizItem, optionIndex: number, hintUsed = false) {
    setError('');
    const correct = optionIndex === item.correctIndex;
    setSelectedChoices((prev) => ({ ...prev, [item.slug]: optionIndex }));
    setBurst((prev) => ({
      key: prev.key + 1,
      intensity: 'normal',
      variant: correct ? 'celebrate' : 'ohno',
      badge: correct ? '+2 PTS!' : 'OH NO!',
    }));
    try {
      const updated = await answerDailyQuiz(item.slug, correct, { hintUsed });
      setDailySet(updated);
      setActiveQuizIndex((prev) =>
        prev !== null ? prev : quiz.findIndex((q) => q.slug === item.slug)
      );
      setQuizFinishedView(false);
      onActivityChange?.();
    } catch (err) {
      setSelectedChoices((prev) => {
        const copy = { ...prev };
        delete copy[item.slug];
        return copy;
      });
      setError(err instanceof Error ? err.message : 'Failed to record answer');
    }
  }

  async function handleGiveMeMore() {
    setMoreLoading(true);
    setError('');
    try {
      const updated = await addMoreDailyCards();
      setDailySet(updated);
      setActiveQuizIndex(null);
      setQuizFinishedView(false);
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

  const answeredQuizCount = Object.keys(dailySet.quizResults).length;
  const totalSteps = dailySet.slugs.length + quiz.length;
  const doneSteps = dailySet.completedSlugs.length + answeredQuizCount;
  const progressPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;

  return (
    <>
      <PixelGlitterBurst
        burstKey={burst.key}
        intensity={burst.intensity}
        variant={burst.variant}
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

      {cardsDone && showQuizView && resolvedQuizIndex !== -1 && (
        <QuizBox
          key={quiz[resolvedQuizIndex].slug}
          item={quiz[resolvedQuizIndex]}
          index={resolvedQuizIndex}
          total={quiz.length}
          answeredCorrect={dailySet.quizResults[quiz[resolvedQuizIndex].slug]}
          selectedChoice={selectedChoices[quiz[resolvedQuizIndex].slug]}
          allAnswered={allQuizAnswered}
          onSelectAnswer={handleAnswerQuiz}
          onPrev={() => setActiveQuizIndex(Math.max(0, resolvedQuizIndex - 1))}
          onNext={() => setActiveQuizIndex(Math.min(quiz.length - 1, resolvedQuizIndex + 1))}
          onFinish={() => setQuizFinishedView(true)}
        />
      )}

      {cardsDone && !showQuizView && pendingQuizSlugs.length > 0 && (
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

      {cardsDone && pendingQuizSlugs.length === 0 && !showQuizView && (
        <div className="pixel-panel daily-summary">
          <p>Today's work is complete.</p>
          {quiz.length > 0 && (
            <p>
              {Object.values(dailySet.quizResults).filter(Boolean).length} / {quiz.length} quiz
              questions correct.
            </p>
          )}
          <div className="quiz-summary-actions">
            {quiz.length > 0 && (
              <button
                className="pixel-btn"
                onClick={() => {
                  setActiveQuizIndex(0);
                  setQuizFinishedView(false);
                }}
              >
                Review quiz
              </button>
            )}
            <button className="pixel-btn accent" onClick={handleGiveMeMore} disabled={moreLoading}>
              {moreLoading ? 'Fetching more…' : 'Give me more (+7)'}
            </button>
          </div>
          <p className="daily-summary-hint">
            Or come back tomorrow for a fresh 7 — nothing repeats until a full cycle is done.
          </p>
        </div>
      )}
      </div>
    </>
  );
}
