import { useEffect, useRef, useState } from 'react';

const DEFAULT_CATEGORIES = ['Revise', 'Tricky', 'Interview', 'Favorites'];

interface Props {
  slug: string;
  category: string | null;
  existingCategories: string[];
  onSave: (slug: string, category: string | null) => Promise<void> | void;
}

export default function BookmarkButton({ slug, category, existingCategories, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choices = Array.from(new Set([...existingCategories, ...DEFAULT_CATEGORIES]));

  async function applyCategory(next: string | null) {
    setSaving(true);
    try {
      await onSave(slug, next);
      setOpen(false);
      setCustom('');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bookmark-wrap" ref={wrapRef} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`bookmark-btn ${category ? 'is-bookmarked' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title={category ? `Bookmarked under "${category}"` : 'Bookmark this problem under a category'}
      >
        {category ? `★ ${category}` : '☆ Bookmark'}
      </button>

      {open && (
        <div className="pixel-panel bookmark-popover">
          <div className="bookmark-popover-title">BOOKMARK CATEGORY</div>
          <div className="bookmark-choices">
            {choices.map((c) => (
              <button
                key={c}
                type="button"
                className={`filter-chip ${category === c ? 'active' : ''}`}
                disabled={saving}
                onClick={() => applyCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <form
            className="bookmark-custom-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (custom.trim()) applyCategory(custom.trim());
            }}
          >
            <input
              className="search-input"
              placeholder="Custom category..."
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              disabled={saving}
              autoFocus
            />
            <button
              type="submit"
              className="pixel-btn small"
              disabled={saving || !custom.trim()}
            >
              Save
            </button>
          </form>
          {category && (
            <button
              type="button"
              className="pixel-btn small ghost bookmark-remove"
              disabled={saving}
              onClick={() => applyCategory(null)}
            >
              Remove bookmark
            </button>
          )}
        </div>
      )}
    </div>
  );
}
