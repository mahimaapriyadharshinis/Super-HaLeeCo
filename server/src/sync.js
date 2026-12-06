import { fetchSubmissionPage, fetchSubmissionDetails } from './leetcodeClient.js';
import {
  upsertProblem,
  getSubmissionIdForSlug,
  recordSubmissionAttempts,
  DEFAULT_USER_ID,
} from './store.js';

const PAGE_SIZE = 20;
const REQUEST_DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Walks the user's submission history (newest first), keeping the most recent
 * Accepted submission per problem slug for flashcard sync plus all attempts
 * (including Wrong Answer / TLE / Runtime Error) for struggle analysis.
 */
async function collectSubmissions(onProgress, credentials) {
  const bySlug = new Map();
  const allAttempts = [];
  let offset = 0;
  let lastKey = null;
  let hasNext = true;
  let pagesFetched = 0;

  while (hasNext) {
    const page = await fetchSubmissionPage(offset, PAGE_SIZE, lastKey, credentials);
    pagesFetched += 1;
    for (const sub of page.submissions) {
      const status = sub.statusDisplay || 'Unknown';
      const accepted = status === 'Accepted';
      allAttempts.push({
        submissionId: String(sub.id),
        slug: sub.titleSlug,
        status,
        accepted,
        lang: sub.lang || '',
        submittedAt: Number(sub.timestamp || 0),
      });
      if (accepted && !bySlug.has(sub.titleSlug)) {
        bySlug.set(sub.titleSlug, sub);
      }
    }
    onProgress?.({ phase: 'listing', pagesFetched, foundSoFar: bySlug.size });
    hasNext = page.hasNext;
    lastKey = page.lastKey;
    offset += PAGE_SIZE;
    if (hasNext) await sleep(REQUEST_DELAY_MS);
  }

  return { latestBySlug: bySlug, allAttempts };
}

function normalizeSyncedProblem(sub, details) {
  const q = details.question;
  const tags = q.topicTags.map((t) => t.name);
  const now = Math.floor(Date.now() / 1000);
  return {
    slug: q.titleSlug,
    questionId: q.questionId,
    title: q.title,
    difficulty: q.difficulty,
    tags,
    contentHtml: q.content,
    sampleTestcase: q.sampleTestCase,
    exampleTestcases: q.exampleTestcases,
    code: details.code,
    lang: details.lang?.verboseName ?? details.lang?.name ?? sub.lang,
    submissionId: String(sub.id),
    submittedAt: Number(sub.timestamp),
    syncedAt: now,
    source: 'own',
    platform: 'leetcode',
    sourceUrl: `https://leetcode.com/problems/${q.titleSlug}/`,
    companies: [],
    bookmarkCategory: null,
  };
}

export async function runSync(optionsOrProgress) {
  const opts =
    typeof optionsOrProgress === 'function' ? { onProgress: optionsOrProgress } : optionsOrProgress || {};
  const {
    onProgress,
    credentials,
    knownSubmissions,
    excludeSlugs = [],
    batchLimit = Infinity,
    persist = true,
    userId = DEFAULT_USER_ID,
  } = opts;

  const { latestBySlug, allAttempts } = await collectSubmissions(onProgress, credentials);
  if (persist && allAttempts.length > 0) {
    await recordSubmissionAttempts(allAttempts, userId);
  }
  const excluded = new Set(excludeSlugs);

  let updated = 0;
  let skipped = 0;
  const syncedProblems = [];
  const unavailableSlugs = [];
  const toFetch = [];

  let i = 0;
  for (const [slug, sub] of latestBySlug) {
    i += 1;
    const knownSubmissionId = persist
      ? await getSubmissionIdForSlug(slug, userId)
      : (knownSubmissions?.[slug] ?? null);
    if (knownSubmissionId === String(sub.id) || excluded.has(slug)) {
      skipped += 1;
      onProgress?.({ phase: 'detail', index: i, total: latestBySlug.size, slug, skipped: true });
    } else {
      toFetch.push({ slug, sub, index: i });
    }
  }

  const totalPending = toFetch.length;
  const batch = Number.isFinite(batchLimit) ? toFetch.slice(0, batchLimit) : toFetch;

  let cursor = 0;
  async function worker() {
    while (cursor < batch.length) {
      const item = batch[cursor++];
      let details = null;
      try {
        details = await fetchSubmissionDetails(item.sub.id, credentials);
        if (!details?.question) {
          await sleep(800);
          details = await fetchSubmissionDetails(item.sub.id, credentials);
        }
      } catch {
        await sleep(800);
        try {
          details = await fetchSubmissionDetails(item.sub.id, credentials);
        } catch {
          details = null;
        }
      }

      if (!details?.question) {
        unavailableSlugs.push(item.slug);
        skipped += 1;
        continue;
      }

      const problem = normalizeSyncedProblem(item.sub, details);

      if (persist) {
        await upsertProblem(
          {
            ...problem,
            tags: JSON.stringify(problem.tags),
          },
          userId
        );
      } else {
        syncedProblems.push(problem);
      }

      updated += 1;
      onProgress?.({
        phase: 'detail',
        index: item.index,
        total: latestBySlug.size,
        slug: item.slug,
        skipped: false,
      });
      await sleep(REQUEST_DELAY_MS);
    }
  }

  await Promise.all(Array.from({ length: Math.min(2, batch.length) }, worker));

  return {
    totalAccepted: latestBySlug.size,
    totalAttempts: allAttempts.length,
    failedAttempts: allAttempts.filter((a) => !a.accepted).length,
    updated,
    skipped,
    remaining: totalPending - batch.length,
    unavailableSlugs,
    ...(persist ? {} : { syncedProblems, attempts: allAttempts }),
  };
}
