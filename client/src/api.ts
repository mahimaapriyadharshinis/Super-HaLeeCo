import { geminiKeyHeaders } from './geminiKey';
import {
  clearStoredLeetCodeCreds,
  leetCodeAuthHeaders,
  setStoredLeetCodeCreds,
} from './leetcodeAuth';
import {
  addMoreLocalDailyCards,
  answerLocalDailyQuiz,
  applyCompanyMapLocal,
  completeLocalDailyCard,
  createLocalManualProblem,
  deleteLocalProblem,
  ensureSeeded,
  exportLocalBackup,
  getAllLeetCodeSlugsLocal,
  getKnownSubmissionMap,
  getLocalActivity,
  getLocalAnalysis,
  getLocalProblem,
  getLocalSolvedList,
  getLocalTodaysDailySet,
  getPendingQuizCardsLocal,
  importLocalBackup,
  listLocalBookmarkCategories,
  listLocalCompanies,
  listLocalProblems,
  listLocalTags,
  pingLocalActivity,
  saveLocalDailyQuiz,
  tagLocalProblemCompany,
  updateLocalProblem,
  upsertLocalProblems,
  type StoredProblem,
} from './localStore';

export type Source = 'own' | 'manual' | 'ai';
export type Platform = 'leetcode' | 'codeforces' | 'hackerrank';

export interface ProblemSummary {
  slug: string;
  questionId: string | null;
  title: string;
  difficulty: string;
  tags: string[];
  lang: string;
  submittedAt: number;
  source: Source;
  platform: Platform | 'manual';
  companies: string[];
  bookmarkCategory: string | null;
}

export interface ProblemDetail extends ProblemSummary {
  contentHtml: string;
  sampleTestcase: string;
  exampleTestcases: string;
  code: string;
  syncedAt: number;
  sourceUrl: string | null;
}

export interface SyncSummary {
  totalAccepted: number;
  updated: number;
  skipped: number;
  remaining?: number;
  unavailableSlugs?: string[];
  syncedProblems?: StoredProblem[];
}

export interface PublicQuestion {
  questionFrontendId: string;
  title: string;
  titleSlug: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  isPaidOnly: boolean;
  topicTags: { name: string }[];
}

export interface RandomResult {
  platform: Platform;
  id: string;
  title: string;
  difficulty: string;
  tags: string[];
  topic?: string | null;
}

export interface TopicStat {
  slug: string;
  name: string;
  count: number;
}

export interface TagStat {
  name: string;
  count: number;
}

export interface TopicAnalysis {
  totalSolved: number;
  importantTopics: TopicStat[];
  allTags: TagStat[];
}

export interface ActivityDay {
  date: string;
  count: number;
  points: number;
}

export interface ActivityData {
  series: ActivityDay[];
  currentStreak: number;
  longestStreak: number;
}

export interface AppUser {
  id: string;
  username: string;
  email: string | null;
  hasExtensionToken?: boolean;
}

export interface AppConfig {
  aiEnabled: boolean;
  browserLoginSupported?: boolean;
  isolatedStorage?: boolean;
  multiUserEnabled?: boolean;
  authRequired?: boolean;
  storageEngine?: 'postgres' | 'sqlite';
  queueBackend?: 'bullmq-redis' | 'in-process';
  user?: AppUser | null;
}

export interface JobStatus<T = unknown> {
  id: string;
  type: string;
  status: 'queued' | 'active' | 'completed' | 'failed';
  progress: number;
  message: string;
  result: T | null;
  error: string | null;
}

export interface MistakePattern {
  topic: string;
  errorCategory: string;
  missed: number;
  topicTotal: number;
  missRate: number;
  summary: string;
}

export interface MistakeAnalysis {
  totalReviews: number;
  totalWrong: number;
  overallAccuracy: number | null;
  patterns: MistakePattern[];
  byCategory: { category: string; count: number }[];
  byTopic: { topic: string; total: number; wrong: number; accuracy: number }[];
  hintEvaluation: {
    withHintTotal: number;
    withHintAccuracy: number | null;
    noHintTotal: number;
    noHintAccuracy: number | null;
    delta: number | null;
  };
  codingAttempts?: {
    totalAttempts: number;
    failedAttempts: number;
    acceptRate: number | null;
    byStatus: { status: string; count: number }[];
    topStruggledProblems: {
      slug: string;
      title: string;
      totalAttempts: number;
      failedAttempts: number;
      failRate: number;
      topStatus: string;
      struggleScore: number;
    }[];
    struggleByTopic: { topic: string; total: number; failed: number; failRate: number }[];
  };
}

export interface RetentionMetrics {
  count: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  logLoss: number;
  rocAuc: number;
}

export interface RetentionModelResponse {
  model: {
    trained: boolean;
    reason?: string;
    sampleCount: number;
    trainCount?: number;
    testCount?: number;
    metrics?: RetentionMetrics;
    baselines?: {
      majority: RetentionMetrics;
      sm2Heuristic: RetentionMetrics;
    };
  };
  cardPredictions: {
    slug: string;
    title: string;
    difficulty: string;
    recallProb7d: number | null;
  }[];
}

export interface AuthStatus {
  connected: boolean;
  username: string | null;
}

export interface LoginState {
  status: 'idle' | 'waiting' | 'success' | 'error';
  message: string;
}

export interface CompanySyncResult {
  tagged: number;
  totalChecked: number;
  companiesFound: number;
  companyMap?: Record<string, string[]>;
}

export interface CompanyProblem {
  slug: string;
  title: string;
  difficulty: string;
}

export interface DailySet {
  date: string;
  slugs: string[];
  completedSlugs: string[];
  quiz: QuizItem[] | null;
  quizResults: Record<string, boolean>;
  cards: ProblemDetail[];
}

export interface QuizItem {
  slug: string;
  title: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed: ${res.status}`);
  }
  return res.json();
}

let configPromise: Promise<AppConfig> | null = null;
let seedPromise: Promise<void> | null = null;

function getConfig(): Promise<AppConfig> {
  if (!configPromise) {
    configPromise = fetch('/api/config')
      .then((r) => json<AppConfig>(r))
      .catch(() => ({
        aiEnabled: false,
        browserLoginSupported: true,
        isolatedStorage: false,
      }));
  }
  return configPromise;
}

async function isIsolated(): Promise<boolean> {
  const cfg = await getConfig();
  if (!cfg.isolatedStorage) return false;
  if (!seedPromise) {
    seedPromise = ensureSeeded(() =>
      fetch('/api/demo-deck').then((r) => json<StoredProblem[]>(r))
    );
  }
  await seedPromise;
  return true;
}

export function resetConfigCache() {
  configPromise = null;
}

export function fetchConfig() {
  return getConfig();
}

export async function authRegister(params: {
  username: string;
  email?: string;
  password: string;
}) {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  }).then((r) => json<{ user: AppUser; token: string }>(r));
  resetConfigCache();
  return res;
}

export async function authLoginAccount(params: { emailOrUsername: string; password: string }) {
  const res = await fetch('/api/auth/login-account', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  }).then((r) => json<{ user: AppUser; token: string }>(r));
  resetConfigCache();
  return res;
}

export async function authLogout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  resetConfigCache();
}

export async function generateExtensionToken() {
  return fetch('/api/auth/extension-token', { method: 'POST' }).then((r) =>
    json<{ extensionToken: string }>(r)
  );
}

export async function pollJob<T>(
  jobId: string,
  onProgress?: (job: JobStatus<T>) => void
): Promise<T> {
  while (true) {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    const job = await json<JobStatus<T>>(res);
    onProgress?.(job);
    if (job.status === 'completed') return job.result as T;
    if (job.status === 'failed') {
      throw new Error(job.error || 'Background job failed');
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export async function fetchProblems(params: {
  difficulty?: string;
  tag?: string;
  q?: string;
  source?: 'own' | 'public' | '';
  company?: string;
  bookmark?: string;
}) {
  if (await isIsolated()) {
    return listLocalProblems(params);
  }
  const search = new URLSearchParams();
  if (params.difficulty) search.set('difficulty', params.difficulty);
  if (params.tag) search.set('tag', params.tag);
  if (params.q) search.set('q', params.q);
  if (params.source) search.set('source', params.source);
  if (params.company) search.set('company', params.company);
  if (params.bookmark) search.set('bookmark', params.bookmark);
  return fetch(`/api/problems?${search}`).then((r) => json<ProblemSummary[]>(r));
}

export async function fetchBookmarkCategories() {
  if (await isIsolated()) return listLocalBookmarkCategories();
  return fetch('/api/bookmarks/categories').then((r) => json<string[]>(r));
}

export async function fetchCompanies() {
  if (await isIsolated()) return listLocalCompanies();
  return fetch('/api/companies').then((r) => json<string[]>(r));
}

export async function syncCompanyTags() {
  if (await isIsolated()) {
    const slugs = await getAllLeetCodeSlugsLocal();
    const res = await fetch('/api/companies/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slugs }),
    }).then((r) => json<CompanySyncResult>(r));
    if (res.companyMap) {
      await applyCompanyMapLocal(res.companyMap);
    }
    return res;
  }
  return fetch('/api/companies/sync', { method: 'POST' }).then((r) => json<CompanySyncResult>(r));
}

export function fetchCompanyCatalog() {
  return fetch('/api/companies/catalog').then((r) => json<string[]>(r));
}

export function fetchCompanyProblemList(company: string) {
  return fetch(`/api/companies/${encodeURIComponent(company)}/problems`).then((r) =>
    json<CompanyProblem[]>(r)
  );
}

export async function tagProblemWithCompany(slug: string, company: string) {
  if (await isIsolated()) return tagLocalProblemCompany(slug, company);
  return fetch(`/api/problems/${slug}/tag-company`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ company }),
  }).then((r) => json<ProblemDetail>(r));
}

export async function fetchTags() {
  if (await isIsolated()) return listLocalTags();
  return fetch('/api/tags').then((r) => json<string[]>(r));
}

export async function fetchProblem(slug: string) {
  if (await isIsolated()) return getLocalProblem(slug);
  return fetch(`/api/problems/${slug}`).then((r) => json<ProblemDetail>(r));
}

export async function updateProblem(slug: string, fields: Partial<ProblemDetail>) {
  if (await isIsolated()) return updateLocalProblem(slug, fields);
  return fetch(`/api/problems/${slug}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  }).then((r) => json<ProblemDetail>(r));
}

export async function deleteProblem(slug: string) {
  if (await isIsolated()) {
    await deleteLocalProblem(slug);
    return;
  }
  await fetch(`/api/problems/${slug}`, { method: 'DELETE' });
}

export async function triggerSync(
  onProgress?: (info: {
    totalAccepted: number;
    updated: number;
    remaining: number;
    message?: string;
  }) => void
): Promise<SyncSummary> {
  if (await isIsolated()) {
    let totalAccepted = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    const excludeSlugs: string[] = [];

    while (true) {
      const knownSubmissions = await getKnownSubmissionMap();
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...leetCodeAuthHeaders() },
        body: JSON.stringify({ knownSubmissions, excludeSlugs, batchLimit: 45 }),
      }).then((r) => json<SyncSummary>(r));

      totalAccepted = res.totalAccepted;
      totalUpdated += res.updated;
      if (res.syncedProblems?.length) {
        await upsertLocalProblems(res.syncedProblems);
      }
      if (res.unavailableSlugs?.length) {
        excludeSlugs.push(...res.unavailableSlugs);
      }
      const remaining = res.remaining ?? 0;
      totalSkipped = Math.max(0, totalAccepted - totalUpdated);
      onProgress?.({ totalAccepted, updated: totalUpdated, remaining });
      if (remaining <= 0 || (res.updated === 0 && !res.unavailableSlugs?.length)) {
        break;
      }
    }

    return { totalAccepted, updated: totalUpdated, skipped: totalSkipped };
  }
  const resp = await fetch('/api/sync', { method: 'POST' }).then((r) =>
    json<SyncSummary & { jobId?: string }>(r)
  );
  if (resp.jobId) {
    return pollJob<SyncSummary>(resp.jobId, (job) => {
      onProgress?.({
        totalAccepted: 0,
        updated: job.progress,
        remaining: 100 - job.progress,
        message: job.message,
      });
    });
  }
  return resp;
}

export function searchLeetCode(q: string) {
  const search = new URLSearchParams({ q });
  return fetch(`/api/leetcode/search?${search}`).then((r) => json<PublicQuestion[]>(r));
}

export function fetchRandom(platform: Platform) {
  const search = new URLSearchParams({ platform });
  return fetch(`/api/random?${search}`).then((r) => json<RandomResult>(r));
}

export async function importProblem(params: {
  platform: Platform;
  id: string;
  generateSolution: boolean;
  language?: string;
}) {
  const isolated = await isIsolated();
  const problem = await fetch('/api/problems/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...geminiKeyHeaders() },
    body: JSON.stringify(params),
  }).then((r) => json<ProblemDetail>(r));
  if (isolated) {
    await upsertLocalProblems([problem]);
  }
  return problem;
}

export async function createManualProblem(params: {
  title: string;
  difficulty: string;
  tags: string[];
  contentHtml: string;
  code: string;
  lang: string;
}) {
  if (await isIsolated()) return createLocalManualProblem(params);
  return fetch('/api/problems/manual', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  }).then((r) => json<ProblemDetail>(r));
}

export async function pingActivity() {
  if (await isIsolated()) return pingLocalActivity();
  return fetch('/api/activity/ping', { method: 'POST' }).then((r) => json<ActivityData>(r));
}

export async function fetchAuthStatus() {
  const cfg = await getConfig();
  if (cfg.isolatedStorage) {
    return fetch('/api/auth/status', { headers: leetCodeAuthHeaders() }).then((r) =>
      json<AuthStatus>(r)
    );
  }
  return fetch('/api/auth/status').then((r) => json<AuthStatus>(r));
}

export function startLogin() {
  return fetch('/api/auth/login', { method: 'POST' }).then((r) => json<LoginState>(r));
}

export function fetchLoginStatus() {
  return fetch('/api/auth/login/status').then((r) => json<LoginState>(r));
}

export async function submitManualLogin(session: string, csrfToken: string) {
  const cfg = await getConfig();
  const auth = await fetch('/api/auth/manual', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, csrfToken }),
  }).then((r) => json<AuthStatus>(r));
  if (cfg.isolatedStorage && auth.connected) {
    setStoredLeetCodeCreds(session, csrfToken);
  }
  return auth;
}

export async function disconnectLeetCode() {
  clearStoredLeetCodeCreds();
  if (!(await isIsolated())) {
    await fetch('/api/auth/disconnect', { method: 'POST' }).catch(() => {});
  }
  return { connected: false, username: null } as AuthStatus;
}

export async function fetchActivity() {
  if (await isIsolated()) return getLocalActivity();
  return fetch('/api/activity').then((r) => json<ActivityData>(r));
}

export async function fetchAnalysis() {
  if (await isIsolated()) return getLocalAnalysis();
  return fetch('/api/analysis').then((r) => json<TopicAnalysis>(r));
}

export async function fetchMistakeAnalysis() {
  if (await isIsolated()) return null;
  return fetch('/api/analysis/mistakes').then((r) => json<MistakeAnalysis>(r));
}

export async function fetchRetentionModel() {
  if (await isIsolated()) return null;
  return fetch('/api/ml/retention').then((r) => json<RetentionModelResponse>(r));
}

export async function fetchSocraticHint(params: {
  slug?: string;
  title?: string;
  topic?: string;
  question?: string;
}) {
  return fetch('/api/hints', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...geminiKeyHeaders() },
    body: JSON.stringify(params),
  }).then((r) => json<{ hint: string }>(r));
}

export async function fetchSmartPick(platform: Platform) {
  if (await isIsolated()) {
    const solved = await getLocalSolvedList();
    return fetch('/api/smart-pick', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ platform, solved }),
    }).then((r) => json<RandomResult>(r));
  }
  const search = new URLSearchParams({ platform });
  return fetch(`/api/smart-pick?${search}`).then((r) => json<RandomResult>(r));
}

export async function fetchDailySet() {
  if (await isIsolated()) return getLocalTodaysDailySet();
  return fetch('/api/daily').then((r) => json<DailySet>(r));
}

export async function addMoreDailyCards() {
  if (await isIsolated()) return addMoreLocalDailyCards();
  return fetch('/api/daily/more', { method: 'POST' }).then((r) => json<DailySet>(r));
}

export async function completeDailyCard(slug: string) {
  if (await isIsolated()) return completeLocalDailyCard(slug);
  return fetch('/api/daily/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug }),
  }).then((r) => json<DailySet>(r));
}

export async function fetchDailyQuiz() {
  if (await isIsolated()) {
    const { existingQuiz, pendingCards } = await getPendingQuizCardsLocal();
    if (pendingCards.length === 0) return existingQuiz;
    const newItems = await fetch('/api/daily/quiz', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...geminiKeyHeaders() },
      body: JSON.stringify({ cards: pendingCards }),
    }).then((r) => json<QuizItem[]>(r));
    const combined = [...existingQuiz, ...newItems];
    await saveLocalDailyQuiz(combined);
    return combined;
  }
  return fetch('/api/daily/quiz', { headers: geminiKeyHeaders() }).then((r) => json<QuizItem[]>(r));
}

export async function answerDailyQuiz(
  slug: string,
  correct: boolean,
  opts?: { hintUsed?: boolean }
) {
  if (await isIsolated()) return answerLocalDailyQuiz(slug, correct);
  return fetch('/api/daily/quiz/answer', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug, correct, hintUsed: !!opts?.hintUsed }),
  }).then((r) => json<DailySet>(r));
}

export async function exportBackupData() {
  if (await isIsolated()) return exportLocalBackup();
  return fetch('/api/backup').then((r) => json<unknown>(r));
}

export async function importBackupData(backup: unknown) {
  if (await isIsolated()) {
    await importLocalBackup(backup as Parameters<typeof importLocalBackup>[0]);
    return { ok: true };
  }
  return fetch('/api/backup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(backup),
  }).then((r) => json<{ ok: boolean }>(r));
}
