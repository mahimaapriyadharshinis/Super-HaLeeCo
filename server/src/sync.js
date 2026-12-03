import { fetchSubmissionPage, fetchSubmissionDetails } from './leetcodeClient.js';
import { upsertProblem, getSubmissionIdForSlug } from './db.js';

const PAGE_SIZE = 20;
const REQUEST_DELAY_MS = 200;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Walks the user's submission history (newest first) and keeps the most
 * recent Accepted submission per problem slug.
 */
async function collectLatestAcceptedSubmissions(onProgress, credentials) {
  const bySlug = new Map();
  let offset = 0;
  let lastKey = null;
  let hasNext = true;
  let pagesFetched = 0;

  while (hasNext) {
    const page = await fetchSubmissionPage(offset, PAGE_SIZE, lastKey, credentials);
    pagesFetched += 1;
    for (const sub of page.submissions) {
      if (sub.statusDisplay === 'Accepted' && !bySlug.has(sub.titleSlug)) {
        bySlug.set(sub.titleSlug, sub);
      }
    }
    onProgress?.({ phase: 'listing', pagesFetched, foundSoFar: bySlug.size });
    hasNext = page.hasNext;
    lastKey = page.lastKey;
    offset += PAGE_SIZE;
    if (hasNext) await sleep(REQUEST_DELAY_MS);
  }

  return bySlug;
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
  const { onProgress, credentials, knownSubmissions, persist = true } = opts;

  const latestBySlug = await collectLatestAcceptedSubmissions(onProgress, credentials);

  let updated = 0;
  let skipped = 0;
  const syncedProblems = [];
  const toFetch = [];

  let i = 0;
  for (const [slug, sub] of latestBySlug) {
    i += 1;
    const knownSubmissionId = persist
      ? getSubmissionIdForSlug(slug)
      : (knownSubmissions?.[slug] ?? null);
    if (knownSubmissionId === String(sub.id)) {
      skipped += 1;
      onProgress?.({ phase: 'detail', index: i, total: latestBySlug.size, slug, skipped: true });
    } else {
      toFetch.push({ slug, sub, index: i });
    }
  }

  let cursor = 0;
  async function worker() {
    while (cursor < toFetch.length) {
      const item = toFetch[cursor++];
      const details = await fetchSubmissionDetails(item.sub.id, credentials);
      const problem = normalizeSyncedProblem(item.sub, details);

      if (persist) {
        upsertProblem({
          ...problem,
          tags: JSON.stringify(problem.tags),
        });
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

  await Promise.all(Array.from({ length: Math.min(3, toFetch.length) }, worker));

  return {
    totalAccepted: latestBySlug.size,
    updated,
    skipped,
    ...(persist ? {} : { syncedProblems }),
  };
}
