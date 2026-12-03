import { useEffect, useState, useCallback, useRef } from 'react';
import Sidebar from './components/Sidebar';
import FlashCard from './components/FlashCard';
import AddCardsPanel from './components/AddCardsPanel';
import LandingPage from './components/LandingPage';
import AnalysisView from './components/AnalysisView';
import DailyWork from './components/DailyWork';
import ErrorBoundary from './components/ErrorBoundary';
import GeminiKeyModal from './components/GeminiKeyModal';
import { getGeminiKey, setGeminiKey } from './geminiKey';
import {
  fetchProblems,
  fetchTags,
  fetchProblem,
  triggerSync,
  fetchConfig,
  fetchActivity,
  pingActivity,
  updateProblem,
  deleteProblem,
  fetchAuthStatus,
  startLogin,
  fetchLoginStatus,
  fetchCompanies,
  syncCompanyTags,
  fetchBookmarkCategories,
  disconnectLeetCode,
  exportBackupData,
  importBackupData,
} from './api';
import type { ProblemSummary, ProblemDetail, ActivityData, AuthStatus, LoginState } from './api';
import './styles.css';

export default function App() {
  const [entered, setEntered] = useState(false);
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [tag, setTag] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'own' | 'public' | ''>('');
  const [companyFilter, setCompanyFilter] = useState('');
  const [companies, setCompanies] = useState<string[]>([]);
  const [bookmarkFilter, setBookmarkFilter] = useState('');
  const [bookmarkCategories, setBookmarkCategories] = useState<string[]>([]);
  const [companySyncStatus, setCompanySyncStatus] = useState<'idle' | 'running' | 'done' | 'error'>(
    'idle'
  );
  const [companySyncMessage, setCompanySyncMessage] = useState('');
  const [dailyRefreshKey, setDailyRefreshKey] = useState(0);
  const [index, setIndex] = useState(0);
  const [current, setCurrent] = useState<ProblemDetail | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [syncMessage, setSyncMessage] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);
  const [browserLoginSupported, setBrowserLoginSupported] = useState(true);
  const [isolatedStorage, setIsolatedStorage] = useState(false);
  const [geminiKey, setGeminiKeyState] = useState(getGeminiKey());
  const [showKeyModal, setShowKeyModal] = useState(false);
  const effectiveAiEnabled = aiEnabled || !!geminiKey;
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [showAddPanel, setShowAddPanel] = useState(false);
  const pendingSlugRef = useRef<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loginState, setLoginState] = useState<LoginState | null>(null);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [view, setView] = useState<'deck' | 'analysis' | 'daily'>('deck');

  // Reviewing an already-synced/added deck needs zero internet access — only
  // Connect/Sync/Add Cards/AI talk to anything outside localhost. Surface
  // that distinction instead of letting those calls fail with a raw error.
  useEffect(() => {
    function goOnline() {
      setOffline(false);
    }
    function goOffline() {
      setOffline(true);
    }
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const refreshActivity = useCallback(() => {
    fetchActivity()
      .then(setActivity)
      .catch(() => {});
  }, []);

  const loadProblems = useCallback(() => {
    fetchProblems({
      difficulty,
      tag,
      q: search,
      source: sourceFilter,
      company: companyFilter,
      bookmark: bookmarkFilter,
    })
      .then((list) => {
        setProblems(list);
        const pending = pendingSlugRef.current;
        if (pending) {
          pendingSlugRef.current = null;
          const i = list.findIndex((p) => p.slug === pending);
          if (i >= 0) {
            setIndex(i);
            return;
          }
        }
        setIndex((prev) => (list.length === 0 ? 0 : Math.min(prev, list.length - 1)));
      })
      .catch(() => {});
  }, [difficulty, tag, search, sourceFilter, companyFilter, bookmarkFilter]);

  useEffect(() => {
    setIndex(0);
  }, [difficulty, tag, search, sourceFilter, companyFilter, bookmarkFilter]);

  useEffect(() => {
    fetchConfig()
      .then((c) => {
        setAiEnabled(c.aiEnabled);
        setBrowserLoginSupported(c.browserLoginSupported ?? true);
        setIsolatedStorage(!!c.isolatedStorage);
      })
      .catch(() => {});
    refreshActivity();
    fetchAuthStatus()
      .then(setAuthStatus)
      .catch(() => {});
    fetchCompanies()
      .then(setCompanies)
      .catch(() => {});
    fetchBookmarkCategories()
      .then(setBookmarkCategories)
      .catch(() => {});
  }, [refreshActivity]);

  useEffect(() => {
    function onFocusOrVisible() {
      if (document.visibilityState === 'hidden') return;
      refreshActivity();
    }
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshActivity]);

  useEffect(() => {
    fetchTags()
      .then(setTags)
      .catch(() => {});
  }, [syncStatus]);

  useEffect(() => {
    const id = setTimeout(loadProblems, 200);
    return () => clearTimeout(id);
  }, [loadProblems]);

  useEffect(() => {
    setFlipped(false);
    const slug = problems[index]?.slug;
    if (!slug) {
      setCurrent(null);
      return;
    }
    let cancelled = false;
    fetchProblem(slug)
      .then((detail) => {
        if (!cancelled) setCurrent(detail);
      })
      .catch(() => {});
    pingActivity()
      .then((act) => {
        if (!cancelled) setActivity(act);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [problems, index]);

  const goNext = useCallback(() => {
    setIndex((i) => Math.min(i + 1, problems.length - 1));
  }, [problems.length]);

  const goPrev = useCallback(() => {
    setIndex((i) => Math.max(i - 1, 0));
  }, []);

  const shuffle = useCallback(() => {
    if (problems.length === 0) return;
    setIndex(Math.floor(Math.random() * problems.length));
  }, [problems.length]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (view !== 'deck' || showAddPanel || showKeyModal) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLButtonElement
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.code === 'ArrowRight') {
        goNext();
      } else if (e.code === 'ArrowLeft') {
        goPrev();
      } else if (e.code === 'KeyS') {
        shuffle();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, showAddPanel, showKeyModal, goNext, goPrev, shuffle]);

  async function handleSync() {
    setSyncStatus('running');
    setSyncMessage('Pulling accepted submissions from LeetCode…');
    try {
      const summary = await triggerSync(({ totalAccepted, updated, remaining }) => {
        setSyncMessage(
          remaining > 0
            ? `Synced ${updated} new (${remaining} remaining of ${totalAccepted} accepted)…`
            : `Finishing sync (${totalAccepted} accepted)…`
        );
        loadProblems();
      });
      setSyncStatus('done');
      setSyncMessage(
        `Synced ${summary.updated} new/updated, ${summary.skipped} already up to date (of ${summary.totalAccepted} accepted).`
      );
      loadProblems();
      fetchTags()
        .then(setTags)
        .catch(() => {});
      if (summary.updated > 0 || companies.length === 0) {
        handleSyncCompanies();
      }
    } catch (err) {
      setSyncStatus('error');
      setSyncMessage(err instanceof Error ? err.message : 'Sync failed');
    }
  }

  async function handleConnect() {
    try {
      const s = await startLogin();
      setLoginState(s);
    } catch (err) {
      setLoginState({
        status: 'error',
        message: err instanceof Error ? err.message : 'Failed to start login',
      });
    }
  }

  function handleManualConnected(auth: AuthStatus) {
    setAuthStatus(auth);
    setLoginState({ status: 'idle', message: '' });
    if (auth.connected) handleSync();
  }

  // While a browser-assisted login is in progress, poll for it to finish,
  // then refresh auth status and auto-sync — this is the "log in and it
  // just syncs" flow instead of manually pasting cookies.
  useEffect(() => {
    if (loginState?.status !== 'waiting') return;
    const id = setInterval(async () => {
      try {
        const s = await fetchLoginStatus();
        setLoginState(s);
        if (s.status === 'success') {
          const auth = await fetchAuthStatus();
          setAuthStatus(auth);
          if (auth.connected) handleSync();
        }
      } catch {
        // Ignore transient poll errors while waiting for login
      }
    }, 1500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginState?.status]);

  async function handleDisconnect() {
    const auth = await disconnectLeetCode();
    setAuthStatus(auth);
    setSyncStatus('idle');
    setSyncMessage('');
  }

  async function handleExportBackup() {
    try {
      const data = await exportBackupData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `haleeco-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setSyncStatus('error');
      setSyncMessage(err instanceof Error ? err.message : 'Export failed');
    }
  }

  async function handleImportBackup(file: File) {
    try {
      const parsed = JSON.parse(await file.text());
      await importBackupData(parsed);
      loadProblems();
      refreshActivity();
      fetchTags().then(setTags).catch(() => {});
      fetchCompanies().then(setCompanies).catch(() => {});
      fetchBookmarkCategories().then(setBookmarkCategories).catch(() => {});
      setSyncStatus('done');
      setSyncMessage('Backup restored into your browser.');
    } catch (err) {
      setSyncStatus('error');
      setSyncMessage(err instanceof Error ? err.message : 'Import failed');
    }
  }

  function handleSaveGeminiKey(key: string) {
    setGeminiKey(key);
    setGeminiKeyState(key);
  }

  function handleImported(slug: string) {
    setShowAddPanel(false);
    pendingSlugRef.current = slug;
    loadProblems();
    fetchTags()
      .then(setTags)
      .catch(() => {});
    setView('deck');
  }

  async function handleSaveCode(code: string, lang: string) {
    if (!current) return;
    try {
      const updated = await updateProblem(current.slug, { code, lang });
      setCurrent(updated);
    } catch {
      // Preserve editing state / avoid unhandled rejection
    }
  }

  async function handleDeleteProblem(slug: string) {
    try {
      await deleteProblem(slug);
      loadProblems();
      fetchTags()
        .then(setTags)
        .catch(() => {});
      fetchBookmarkCategories()
        .then(setBookmarkCategories)
        .catch(() => {});
    } catch {
      // Avoid unhandled rejection
    }
  }

  async function handleBookmark(slug: string, category: string | null) {
    try {
      const updated = await updateProblem(slug, { bookmarkCategory: category });
      if (current?.slug === slug) setCurrent(updated);
      setProblems((prev) =>
        prev.map((p) =>
          p.slug === slug ? { ...p, bookmarkCategory: updated.bookmarkCategory } : p
        )
      );
      if (bookmarkFilter) loadProblems();
      fetchBookmarkCategories()
        .then(setBookmarkCategories)
        .catch(() => {});
    } catch {
      // Avoid unhandled rejection
    }
  }

  async function handleSyncCompanies() {
    setCompanySyncStatus('running');
    setCompanySyncMessage('Fetching company tags from the public dataset — this can take ~10s…');
    try {
      const result = await syncCompanyTags();
      setCompanySyncStatus('done');
      setCompanySyncMessage(
        `Tagged ${result.tagged} of ${result.totalChecked} LeetCode problems across ${result.companiesFound} companies.`
      );
      fetchCompanies().then(setCompanies);
      loadProblems();
      setDailyRefreshKey((k) => k + 1);
      if (current) {
        fetchProblem(current.slug)
          .then(setCurrent)
          .catch(() => {});
      }
    } catch (err) {
      setCompanySyncStatus('error');
      setCompanySyncMessage(err instanceof Error ? err.message : 'Company sync failed');
    }
  }

  if (!entered) {
    return (
      <LandingPage
        authStatus={authStatus}
        loginState={loginState}
        browserLoginSupported={browserLoginSupported}
        onConnect={handleConnect}
        onContinue={() => setEntered(true)}
        onManualConnected={handleManualConnected}
      />
    );
  }

  return (
    <div className="app">
      {offline && (
        <div className="offline-banner">
          ⚠ OFFLINE — browsing your saved deck still works. Connect / Sync / Add Cards / AI need
          internet.
        </div>
      )}
      <Sidebar
        collapsed={sidebarCollapsed}
        view={view}
        problems={problems}
        tags={tags}
        companies={companies}
        bookmarkCategories={bookmarkCategories}
        search={search}
        difficulty={difficulty}
        tag={tag}
        companyFilter={companyFilter}
        bookmarkFilter={bookmarkFilter}
        sourceFilter={sourceFilter}
        currentSlug={problems[index]?.slug}
        syncStatus={syncStatus}
        syncMessage={syncMessage}
        companySyncStatus={companySyncStatus}
        companySyncMessage={companySyncMessage}
        activity={activity}
        authStatus={authStatus}
        loginState={loginState}
        browserLoginSupported={browserLoginSupported}
        isolatedStorage={isolatedStorage}
        offline={offline}
        onSearchChange={setSearch}
        onDifficultyChange={setDifficulty}
        onTagChange={setTag}
        onCompanyFilterChange={setCompanyFilter}
        onBookmarkFilterChange={setBookmarkFilter}
        onSourceFilterChange={setSourceFilter}
        onSelect={(slug) => {
          setView('deck');
          setIndex(problems.findIndex((p) => p.slug === slug));
        }}
        onSync={handleSync}
        onSyncCompanies={handleSyncCompanies}
        onAddCards={() => setShowAddPanel(true)}
        onConnect={handleConnect}
        onViewChange={setView}
        onManualConnected={handleManualConnected}
        onDisconnect={handleDisconnect}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        hasOwnAiKey={!!geminiKey}
        onOpenAiKey={() => setShowKeyModal(true)}
      />

      <button
        className="sidebar-toggle"
        style={{ left: sidebarCollapsed ? 0 : 340 }}
        onClick={() => setSidebarCollapsed((c) => !c)}
        title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
      >
        {sidebarCollapsed ? '›' : '‹'}
      </button>

      <main className="main">
        <ErrorBoundary key={view}>
          {view === 'analysis' ? (
            <AnalysisView />
          ) : view === 'daily' ? (
            <DailyWork
              onActivityChange={refreshActivity}
              bookmarkCategories={bookmarkCategories}
              onBookmark={handleBookmark}
              refreshKey={dailyRefreshKey}
            />
          ) : current ? (
            <>
              <div className="deck-controls">
                <button onClick={goPrev} disabled={index === 0}>
                  ← Prev
                </button>
                <span className="progress">
                  {index + 1} / {problems.length}
                </span>
                <button onClick={goNext} disabled={index === problems.length - 1}>
                  Next →
                </button>
                <button className="shuffle-btn" onClick={shuffle}>
                  Shuffle
                </button>
              </div>
              <FlashCard
                key={current.slug}
                problem={current}
                flipped={flipped}
                onFlip={() => setFlipped((f) => !f)}
                onSaveCode={handleSaveCode}
                onDelete={handleDeleteProblem}
                bookmarkCategories={bookmarkCategories}
                onBookmark={handleBookmark}
              />
            </>
          ) : (
            <div className="empty-main">
              <p>No flashcards yet.</p>
              <p>Connect LeetCode to sync your own solves, or use "+ Add Cards" for public/AI ones.</p>
            </div>
          )}
        </ErrorBoundary>
      </main>

      {showAddPanel && (
        <AddCardsPanel
          aiEnabled={effectiveAiEnabled}
          onOpenAiKey={() => setShowKeyModal(true)}
          onClose={() => setShowAddPanel(false)}
          onImported={handleImported}
        />
      )}

      {showKeyModal && (
        <GeminiKeyModal
          initialKey={geminiKey}
          onClose={() => setShowKeyModal(false)}
          onSave={handleSaveGeminiKey}
        />
      )}
    </div>
  );
}
