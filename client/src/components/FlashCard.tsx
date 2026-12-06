import { useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import type { ProblemDetail } from '../api';
import BookmarkButton from './BookmarkButton';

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

const SOURCE_LABEL: Record<string, string> = {
  own: 'YOUR SOLVE',
  manual: 'PASTED',
  ai: 'AI GENERATED',
};

const FILE_EXTENSIONS: Record<string, string> = {
  python3: 'py',
  python: 'py',
  cpp: 'cpp',
  'c++': 'cpp',
  c: 'c',
  java: 'java',
  javascript: 'js',
  typescript: 'ts',
  csharp: 'cs',
  'c#': 'cs',
  golang: 'go',
  go: 'go',
  kotlin: 'kt',
  swift: 'swift',
  rust: 'rs',
  ruby: 'rb',
  scala: 'scala',
  php: 'php',
  mysql: 'sql',
};

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function downloadCode(filenameBase: string, lang: string, code: string) {
  const ext = FILE_EXTENSIONS[lang?.toLowerCase()] ?? 'txt';
  const blob = new Blob([code], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenameBase}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface Props {
  problem: ProblemDetail;
  flipped: boolean;
  onFlip: () => void;
  onSaveCode: (code: string, lang: string) => void;
  onDelete?: (slug: string) => void;
  bookmarkCategories?: string[];
  onBookmark?: (slug: string, category: string | null) => Promise<void> | void;
}

export default function FlashCard({
  problem,
  flipped,
  onFlip,
  onSaveCode,
  onDelete,
  bookmarkCategories = [],
  onBookmark,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draftCode, setDraftCode] = useState(problem.code);
  const [draftLang, setDraftLang] = useState(problem.lang);

  const cleanHtml = useMemo(
    () =>
      DOMPurify.sanitize(problem.contentHtml || '', {
        FORBID_TAGS: ['form', 'iframe', 'object', 'embed'],
      }),
    [problem.contentHtml]
  );

  const safeSourceUrl = useMemo(() => safeHttpUrl(problem.sourceUrl), [problem.sourceUrl]);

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

  function stopFlip(e: React.MouseEvent) {
    e.stopPropagation();
  }

  return (
    <div className={`flashcard ${flipped ? 'is-flipped' : ''}`} onClick={onFlip}>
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
            <span className={`source-badge source-${problem.source}`}>
              {SOURCE_LABEL[problem.source]}
            </span>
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
            {safeSourceUrl && (
              <a
                className="solve-it-link"
                href={safeSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={stopFlip}
              >
                Solve it ↗
              </a>
            )}
          </div>
          {problem.companies.length > 0 && (
            <div className="company-row">
              {problem.companies.slice(0, 8).map((c) => (
                <span key={c} className="company-chip">
                  {c}
                </span>
              ))}
              {problem.companies.length > 8 && (
                <span className="company-chip company-chip-more">
                  +{problem.companies.length - 8} more
                </span>
              )}
            </div>
          )}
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

          {editing ? (
            <div className="code-edit" onClick={stopFlip}>
              <input
                className="lang-input"
                value={draftLang}
                onChange={(e) => setDraftLang(e.target.value)}
                placeholder="language"
              />
              <textarea
                className="code-textarea"
                value={draftCode}
                onChange={(e) => setDraftCode(e.target.value)}
                rows={16}
                autoFocus
              />
              <div className="code-edit-actions">
                <button
                  className="pixel-btn small"
                  onClick={() => {
                    onSaveCode(draftCode, draftLang);
                    setEditing(false);
                  }}
                >
                  Save
                </button>
                <button
                  className="pixel-btn small ghost"
                  onClick={() => {
                    setDraftCode(problem.code);
                    setDraftLang(problem.lang);
                    setEditing(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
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
                {problem.source !== 'own' && (
                  <button
                    className="pixel-btn small edit-code-btn"
                    onClick={(e) => {
                      stopFlip(e);
                      setDraftCode(problem.code);
                      setDraftLang(problem.lang);
                      setEditing(true);
                    }}
                  >
                    {problem.code ? 'Edit code' : '+ Add code'}
                  </button>
                )}
                {problem.code && (
                  <button
                    className="pixel-btn small ghost"
                    onClick={(e) => {
                      stopFlip(e);
                      downloadCode(problem.slug, problem.lang, problem.code);
                    }}
                  >
                    Save code
                  </button>
                )}
                {onDelete &&
                  (confirmDelete ? (
                    <>
                      <button
                        className="pixel-btn small danger-btn"
                        onClick={(e) => {
                          stopFlip(e);
                          onDelete(problem.slug);
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        className="pixel-btn small ghost"
                        onClick={(e) => {
                          stopFlip(e);
                          setConfirmDelete(false);
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      className="pixel-btn small ghost"
                      onClick={(e) => {
                        stopFlip(e);
                        setConfirmDelete(true);
                      }}
                    >
                      Delete
                    </button>
                  ))}
              </div>
              <div className="flip-hint">Click card or press space to go back →</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
