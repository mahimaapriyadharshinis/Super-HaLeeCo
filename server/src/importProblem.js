import { fetchPublicQuestion } from './leetcodeClient.js';
import { fetchCodeforcesStatement } from './codeforcesClient.js';
import { fetchHackerRankChallengeDetail } from './hackerrankClient.js';
import { getProblem, upsertProblem, DEFAULT_USER_ID } from './store.js';
import { generateSolution, aiEnabled } from './aiGenerate.js';

// Shared by the /api/problems/import route and the demo-mode seed script —
// fetches a public problem from whichever judge and normalizes it into the
// shape upsertProblem expects.
export async function importPublicProblem(
  platform,
  id,
  { wantSolution = false, language, apiKey, persist = true, userId = DEFAULT_USER_ID } = {}
) {
  let slug, title, difficulty, tags, contentHtml, sourceUrl, questionId, sampleTestcase, exampleTestcases;

  if (platform === 'leetcode') {
    const cleanId = String(id || '').trim();
    if (!/^[a-z0-9-]{1,120}$/i.test(cleanId)) {
      throw new Error(`Invalid LeetCode problem slug "${id}"`);
    }
    const q = await fetchPublicQuestion(cleanId);
    slug = q.titleSlug;
    title = q.title;
    difficulty = q.difficulty;
    tags = q.topicTags.map((t) => t.name);
    contentHtml = q.content;
    sourceUrl = `https://leetcode.com/problems/${q.titleSlug}/`;
    questionId = q.questionId;
    sampleTestcase = q.sampleTestCase;
    exampleTestcases = q.exampleTestcases;
  } else if (platform === 'codeforces') {
    const cleanId = String(id || '').trim();
    const match = cleanId.match(/^(\d{1,7}):([A-Za-z0-9]{1,5})$/);
    if (!match) {
      throw new Error(`Invalid Codeforces problem ID "${id}" (expected "<contestId>:<index>")`);
    }
    const [, contestId, index] = match;
    const p = await fetchCodeforcesStatement(contestId, index);
    slug = `cf-${contestId}-${index.toLowerCase()}`;
    title = `${contestId}${index}. ${p.title}`;
    difficulty = 'Medium';
    tags = [];
    contentHtml = p.contentHtml;
    sourceUrl = `https://codeforces.com/problemset/problem/${contestId}/${index}`;
  } else if (platform === 'hackerrank') {
    const cleanId = String(id || '').trim();
    if (!/^[a-z0-9_-]{1,120}$/i.test(cleanId)) {
      throw new Error(`Invalid HackerRank problem slug "${id}"`);
    }
    const c = await fetchHackerRankChallengeDetail(cleanId);
    slug = `hr-${c.slug}`;
    title = c.title;
    difficulty = c.difficulty;
    tags = c.category ? [c.category] : [];
    contentHtml = c.contentHtml;
    sourceUrl = `https://www.hackerrank.com/challenges/${c.slug}/problem`;
  } else {
    throw new Error(`Unknown platform "${platform}"`);
  }

  // Never let an import clobber a real synced solve of yours that happens
  // to share the same slug (e.g. re-importing "two-sum" for an AI answer).
  if (persist) {
    const existing = await getProblem(slug, userId);
    if (existing && existing.source === 'own') return existing;
  }

  let code = '';
  let source = 'manual';
  let lang = language || 'plaintext';

  if (wantSolution && (aiEnabled() || apiKey)) {
    code = await generateSolution({ title, contentHtml, difficulty, language: language || 'Python', apiKey });
    source = 'ai';
    lang = language || 'Python';
  }

  const now = Math.floor(Date.now() / 1000);
  const record = {
    slug,
    questionId: questionId ?? null,
    title,
    difficulty,
    tags,
    contentHtml,
    sampleTestcase: sampleTestcase ?? '',
    exampleTestcases: exampleTestcases ?? '',
    code,
    lang,
    submittedAt: now,
    syncedAt: now,
    source,
    platform,
    sourceUrl,
    companies: [],
    bookmarkCategory: null,
  };

  if (!persist) {
    return record;
  }

  await upsertProblem(
    {
      ...record,
      tags: JSON.stringify(tags),
      submissionId: null,
    },
    userId
  );

  return getProblem(slug, userId);
}
