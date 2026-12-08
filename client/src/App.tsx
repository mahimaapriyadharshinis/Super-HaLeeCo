import { useEffect, useState, useCallback, useRef } from 'react';
import Sidebar from './components/Sidebar';
import FlashCard from './components/FlashCard';
import AddCardsPanel from './components/AddCardsPanel';
import LandingPage from './components/LandingPage';
import AnalysisView from './components/AnalysisView';
import DailyWork from './components/DailyWork';
import ErrorBoundary from './components/ErrorBoundary';
import GeminiKeyModal from './components/GeminiKeyModal';
import AuthModal from './components/AuthModal';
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
  authLogout,
} from './api';
import type {
  ProblemSummary,
  ProblemDetail,
  ActivityData,
  AuthStatus,
  LoginState,
  AppUser,
} from './api';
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
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const effectiveAiEnabled = aiEnabled || !!geminiKey;
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [showAddPanel, setShowAddPanel] = useState(false);
  const pendingSlugRef = useRef<string | null>(null);
  const shuffleSeenRef = useRef<Set<string>>(new Set());
  const problemCacheRef = useRef<Map<string, ProblemDetail>>(new Map());
  const lastPingRef = useRef<number>(0);
  const lastScrollZoneRef = useRef<'sidebar' | 'main'>('main');
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loginState, setLoginState] = useState<LoginState | null>(null);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 768
  );
  const [view, setView] = useState<'deck' | 'analysis' | 'daily'>('deck');

  function closeMobileDrawer() {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setSidebarCollapsed(true);
    }
  }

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

  const reloadAllUserState = useCallback(() => {
    problemCacheRef.current.clear();
    fetchConfig()
      .then((c) => {
        setAiEnabled(c.aiEnabled);
        setBrowserLoginSupported(c.browserLoginSupported ?? true);
        setIsolatedStorage(!!c.isolatedStorage);
        setAppUser(c.user ?? null);
        setAuthRequired(!!c.authRequired);
        if (c.authRequired && !c.user) {
          setShowAuthModal(true);
        }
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
    fetchTags()
      .then(setTags)
      .catch(() => {});
    loadProblems();
    setDailyRefreshKey((k) => k + 1);
  }, [refreshActivity, loadProblems]);

  useEffect(() => {
    fetchConfig()
      .then((c) => {
        setAiEnabled(c.aiEnabled);
        setBrowserLoginSupported(c.browserLoginSupported ?? true);
        setIsolatedStorage(!!c.isolatedStorage);
        setAppUser(c.user ?? null);
        setAuthRequired(!!c.authRequired);
        if (c.authRequired && !c.user) {
          setShowAuthModal(true);
        }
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
    const cached = problemCacheRef.current.get(slug);
    if (cached) {
      setCurrent(cached);
    } else {
      fetchProblem(slug)
        .then((detail) => {
          problemCacheRef.current.set(slug, detail);
          if (!cancelled) setCurrent(detail);
        })
        .catch(() => {});
    }

    // Prefetch adjacent cards in the background so NEXT / PREV renders instantaneously
    for (const neighborIdx of [index + 1, index + 2, index - 1]) {
      const neighborSlug = problems[neighborIdx]?.slug;
      if (neighborSlug && !problemCacheRef.current.has(neighborSlug)) {
        fetchProblem(neighborSlug)
          .then((detail) => {
            problemCacheRef.current.set(neighborSlug, detail);
          })
          .catch(() => {});
      }
    }

    const now = Date.now();
    if (now - lastPingRef.current > 30_000) {
      lastPingRef.current = now;
      pingActivity()
        .then((act) => {
          if (!cancelled) setActivity(act);
        })
        .catch(() => {});
    }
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
    if (problems.length === 1) {
      setIndex(0);
      return;
    }
    const validSlugs = new Set(problems.map((p) => p.slug));
    const seen = shuffleSeenRef.current;
    for (const s of seen) {
      if (!validSlugs.has(s)) seen.delete(s);
    }
    const currentSlug = problems[index]?.slug;
    if (currentSlug) seen.add(currentSlug);

    let candidates = problems
      .map((p, i) => ({ slug: p.slug, i }))
      .filter((item) => !seen.has(item.slug));

    if (candidates.length === 0) {
      seen.clear();
      if (currentSlug) seen.add(currentSlug);
      candidates = problems
        .map((p, i) => ({ slug: p.slug, i }))
        .filter((item) => item.slug !== currentSlug);
    }

    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    seen.add(pick.slug);
    setIndex(pick.i);
  }, [problems, index]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>('.main')?.scrollTo({ top: 0 });
  }, [view, current?.slug]);

  useEffect(() => {
    function canScroll(el: HTMLElement | null, dir: 1 | -1): el is HTMLElement {
      if (!el || el.scrollHeight - el.clientHeight <= 1) return false;
      if (dir > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      return el.scrollTop > 1;
    }

    function firstScrollable(
      candidates: (HTMLElement | null)[],
      dir: 1 | -1
    ): HTMLElement | null {
      for (const el of candidates) {
        if (canScroll(el, dir)) return el;
      }
      return (
        candidates.find((el): el is HTMLElement => Boolean(el && el.scrollHeight - el.clientHeight > 1)) ??
        null
      );
    }

    function updateZone(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('.main')) {
        lastScrollZoneRef.current = 'main';
      } else if (
        target.closest('.sidebar') &&
        !target.closest('.view-tabs') &&
        !target.closest('.problem-list li')
      ) {
        lastScrollZoneRef.current = 'sidebar';
      }
    }

    function resolveScrollTarget(target: EventTarget | null, dir: 1 | -1): HTMLElement | null {
      if (showAddPanel) {
        return firstScrollable(
          [
            document.querySelector<HTMLElement>('.add-panel .public-results'),
            document.querySelector<HTMLElement>('.add-panel'),
          ],
          dir
        );
      }
      if (
        lastScrollZoneRef.current === 'sidebar' &&
        target instanceof HTMLElement &&
        target.closest('.sidebar')
      ) {
        return firstScrollable(
          [
            document.querySelector<HTMLElement>('.problem-list'),
            document.querySelector<HTMLElement>('.sidebar'),
          ],
          dir
        );
      }
      const mainEl = document.querySelector<HTMLElement>('.main');
      const docEl = (document.scrollingElement as HTMLElement | null) || document.documentElement;
      if (view === 'analysis') {
        return firstScrollable([document.querySelector<HTMLElement>('.analysis-view'), mainEl, docEl], dir);
      }
      const flippedCard = document.querySelector<HTMLElement>(
        '.main .flashcard.is-flipped .flashcard-back'
      );
      if (flippedCard) {
        return firstScrollable(
          [
            flippedCard.querySelector<HTMLElement>('.code-block'),
            flippedCard,
            view === 'daily' ? document.querySelector<HTMLElement>('.daily-work') : null,
            mainEl,
            docEl,
          ],
          dir
        );
      }
      const frontCard = document.querySelector<HTMLElement>(
        '.main .flashcard:not(.is-flipped) .flashcard-front'
      );
      if (frontCard) {
        return firstScrollable(
          [
            frontCard,
            view === 'daily' ? document.querySelector<HTMLElement>('.daily-work') : null,
            mainEl,
            docEl,
          ],
          dir
        );
      }
      if (view === 'daily') {
        return firstScrollable([document.querySelector<HTMLElement>('.daily-work'), mainEl, docEl], dir);
      }
      return firstScrollable([mainEl, docEl], dir);
    }

    function onPointerOrWheel(e: Event) {
      updateZone(e.target);
    }

    function onKey(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (
        e.code === 'ArrowDown' ||
        e.code === 'ArrowUp' ||
        e.code === 'PageDown' ||
        e.code === 'PageUp' ||
        e.code === 'Home' ||
        e.code === 'End'
      ) {
        const dir: 1 | -1 =
          e.code === 'ArrowDown' || e.code === 'PageDown' || e.code === 'End' ? 1 : -1;
        const el = resolveScrollTarget(e.target, dir);
        if (el) {
          e.preventDefault();
          const step = 64;
          const page = Math.max(160, Math.round(el.clientHeight * 0.85));
          if (e.code === 'ArrowDown') el.scrollBy({ top: step, behavior: 'auto' });
          else if (e.code === 'ArrowUp') el.scrollBy({ top: -step, behavior: 'auto' });
          else if (e.code === 'PageDown') el.scrollBy({ top: page, behavior: 'smooth' });
          else if (e.code === 'PageUp') el.scrollBy({ top: -page, behavior: 'smooth' });
          else if (e.code === 'Home') el.scrollTo({ top: 0, behavior: 'smooth' });
          else if (e.code === 'End') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
          return;
        }
      }

      if (view !== 'deck' || showAddPanel || showKeyModal) return;
      if (e.target instanceof HTMLButtonElement) return;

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
    window.addEventListener('pointerdown', onPointerOrWheel, { passive: true });
    window.addEventListener('wheel', onPointerOrWheel, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerOrWheel);
      window.removeEventListener('wheel', onPointerOrWheel);
      window.removeEventListener('keydown', onKey);
    };
  }, [view, showAddPanel, showKeyModal, goNext, goPrev, shuffle]);

  async function handleSync() {
    setSyncStatus('running');
    setSyncMessage('Pulling accepted submissions from LeetCode…');
    try {
      const summary = await triggerSync(({ totalAccepted, updated, remaining, message }) => {
        setSyncMessage(
          message ||
            (remaining > 0
              ? `Synced ${updated} new (${remaining} remaining of ${totalAccepted} accepted)…`
              : `Finishing sync (${totalAccepted} accepted)…`)
        );
        loadProblems();
      });
      setSyncStatus('done');
      setSyncMessage(
        `Synced ${summary.updated} new/updated, ${summary.skipped} already up to date (of ${summary.totalAccepted} accepted).`
      );
      problemCacheRef.current.clear();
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
      problemCacheRef.current.clear();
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
      problemCacheRef.current.set(updated.slug, updated);
      setCurrent(updated);
    } catch {
      // Preserve editing state / avoid unhandled rejection
    }
  }

  async function handleDeleteProblem(slug: string) {
    try {
      await deleteProblem(slug);
      problemCacheRef.current.delete(slug);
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
      problemCacheRef.current.set(updated.slug, updated);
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
      {!sidebarCollapsed && (
        <div
          className="mobile-drawer-backdrop"
          onClick={() => setSidebarCollapsed(true)}
          aria-hidden="true"
        />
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
          lastScrollZoneRef.current = 'main';
          if (
            document.activeElement instanceof HTMLElement &&
            document.activeElement.closest('.sidebar')
          ) {
            document.activeElement.blur();
          }
          setView('deck');
          setIndex(problems.findIndex((p) => p.slug === slug));
          closeMobileDrawer();
        }}
        onSync={handleSync}
        onSyncCompanies={handleSyncCompanies}
        onAddCards={() => {
          setShowAddPanel(true);
          closeMobileDrawer();
        }}
        onConnect={handleConnect}
        onViewChange={(v) => {
          lastScrollZoneRef.current = 'main';
          if (
            document.activeElement instanceof HTMLElement &&
            document.activeElement.closest('.sidebar')
          ) {
            document.activeElement.blur();
          }
          setView(v);
          closeMobileDrawer();
        }}
        onManualConnected={handleManualConnected}
        onDisconnect={handleDisconnect}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        appUser={appUser}
        onOpenAccount={() => {
          setShowAuthModal(true);
          closeMobileDrawer();
        }}
        onSignOutAccount={async () => {
          await authLogout();
          setAppUser(null);
          reloadAllUserState();
        }}
        hasOwnAiKey={!!geminiKey}
        onOpenAiKey={() => {
          setShowKeyModal(true);
          closeMobileDrawer();
        }}
        onCloseMobile={() => setSidebarCollapsed(true)}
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
        <div className="mobile-topbar">
          <button
            type="button"
            className="pixel-btn small"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label="Open menu"
          >
            ☰ MENU
          </button>
          <span className="mobile-topbar-title">HaLeeCo</span>
          <div className="mobile-topbar-tabs">
            <button
              type="button"
              className={view === 'deck' ? 'active' : ''}
              onClick={() => setView('deck')}
            >
              Deck
            </button>
            <button
              type="button"
              className={view === 'daily' ? 'active' : ''}
              onClick={() => setView('daily')}
            >
              Daily
            </button>
            <button
              type="button"
              className={view === 'analysis' ? 'active' : ''}
              onClick={() => setView('analysis')}
            >
              Stats
            </button>
          </div>
        </div>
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

      {showAuthModal && (
        <AuthModal
          user={appUser}
          required={authRequired && !appUser}
          onAuthenticated={(user) => {
            setAppUser(user);
            reloadAllUserState();
          }}
          onClose={() => setShowAuthModal(false)}
        />
      )}
    </div>
  );
}
