// Tags problems with which companies have asked them, sourced live from a
// public community dataset (krishnadey30/LeetCode-Questions-CompanyWise).
// That repo carries no license, so nothing from it is vendored into this
// repo — every sync fetches fresh, exactly like the LeetCode/Codeforces/
// HackerRank clients fetch their own data live rather than bundling it.
const REPO_CONTENTS_API =
  'https://api.github.com/repos/krishnadey30/LeetCode-Questions-CompanyWise/contents/';
const REPO_HTML_URL = 'https://github.com/krishnadey30/LeetCode-Questions-CompanyWise';
const RAW_BASE = 'https://raw.githubusercontent.com/krishnadey30/LeetCode-Questions-CompanyWise/master/';

function companyNameFromFile(filename) {
  const base = filename.replace(/_(alltime|6months|1year|2year)\.csv$/i, '');
  return base
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function slugFromCsvLine(line) {
  const match = line.match(/leetcode\.com\/problems\/([a-z0-9-]+)/i);
  return match ? match[1].toLowerCase() : null;
}

function parseCompanyCsvLine(line) {
  const match = line.match(
    /^\d+,(.+?),[\d.]+%,(Easy|Medium|Hard),[\d.]+,\s*https:\/\/leetcode\.com\/problems\/([a-z0-9-]+)/i
  );
  if (!match) return null;
  return { title: match[1].trim(), difficulty: match[2], slug: match[3].toLowerCase() };
}

function githubHeaders() {
  const headers = { 'User-Agent': 'haleeco-app', Accept: 'application/vnd.github+json' };
  // Unauthenticated GitHub API calls are capped at 60/hour per source IP —
  // on a hosted deploy that IP is shared with other tenants, so it's easy
  // to hit a 403 rate limit that never happens on a home network. An
  // optional token (needs no scopes, just public repo read) raises that to
  // 5000/hour. See DEPLOY.md.
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

// The file list rarely changes, so cache it in-memory to keep this app's own
// footprint on the shared rate limit as small as possible regardless of how
// often "Sync Companies" or "Browse by Company" gets used.
let fileListCache = null;
let fileListCacheAt = 0;
const FILE_LIST_TTL_MS = 60 * 60 * 1000;

async function fetchFileListFromHtml(fetchImpl = fetch) {
  const res = await fetchImpl(REPO_HTML_URL, {
    headers: { 'User-Agent': 'haleeco-app', Accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`Could not list company data files (GitHub ${res.status}).`);
  const html = await res.text();
  const names = Array.from(
    new Set(Array.from(html.matchAll(/([a-z0-9-]+_alltime\.csv)/gi), (m) => m[1].toLowerCase()))
  ).sort();
  if (names.length === 0) {
    throw new Error('Could not parse company data file list from GitHub.');
  }
  return names;
}

export async function fetchCompanyFileList({ fetchImpl = fetch, bypassCache = false } = {}) {
  if (!bypassCache && fileListCache && Date.now() - fileListCacheAt < FILE_LIST_TTL_MS) {
    return fileListCache;
  }

  // Prefer the API only when an explicit token is configured; unauthenticated
  // api.github.com calls share a 60/hr IP cap that is quickly exhausted on
  // hosted platforms like Render, whereas github.com HTML is not subject to it.
  let names = null;
  if (process.env.GITHUB_TOKEN) {
    const res = await fetchImpl(REPO_CONTENTS_API, { headers: githubHeaders() });
    if (res.ok) {
      const files = await res.json();
      names = files.filter((f) => f.name.endsWith('_alltime.csv')).map((f) => f.name);
    }
  }

  if (!names) {
    try {
      names = await fetchFileListFromHtml(fetchImpl);
    } catch (htmlErr) {
      const res = await fetchImpl(REPO_CONTENTS_API, { headers: githubHeaders() });
      if (!res.ok) {
        throw new Error(
          `Could not list company data files (GitHub API ${res.status}; fallback failed: ${htmlErr.message}).`
        );
      }
      const files = await res.json();
      names = files.filter((f) => f.name.endsWith('_alltime.csv')).map((f) => f.name);
    }
  }

  fileListCache = names;
  fileListCacheAt = Date.now();
  return fileListCache;
}

async function fetchCompanySlugs(filename) {
  const res = await fetch(RAW_BASE + filename);
  if (!res.ok) return [];
  const text = await res.text();
  return text.split('\n').slice(1).map(slugFromCsvLine).filter(Boolean);
}

async function mapWithConcurrency(items, limit, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const item = items[cursor++];
      await fn(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// The full list of companies in the dataset, for browsing questions that
// aren't in your deck yet — not to be confused with listAllCompanies() in
// db.js, which only lists companies already tagged on your local problems.
export async function listCompanyCatalog() {
  const files = await fetchCompanyFileList();
  return files.map((f) => companyNameFromFile(f)).sort((a, b) => a.localeCompare(b));
}

// All problems the dataset associates with one company, independent of
// whether you already have them in your deck.
export async function fetchCompanyProblems(companyName) {
  const files = await fetchCompanyFileList();
  const file = files.find((f) => companyNameFromFile(f).toLowerCase() === companyName.toLowerCase());
  if (!file) throw new Error(`No data found for "${companyName}".`);

  const res = await fetch(RAW_BASE + file);
  if (!res.ok) throw new Error(`Could not fetch data for "${companyName}" (${res.status}).`);
  const text = await res.text();
  return text.split('\n').slice(1).map(parseCompanyCsvLine).filter(Boolean);
}

let slugMapCache = null;
let slugMapCacheAt = 0;

// Returns Map<leetcodeSlug, Set<companyName>> across every company file.
export async function buildCompanySlugMap() {
  if (slugMapCache && Date.now() - slugMapCacheAt < FILE_LIST_TTL_MS) return slugMapCache;
  const files = await fetchCompanyFileList();
  const slugToCompanies = new Map();

  await mapWithConcurrency(files, 10, async (filename) => {
    const company = companyNameFromFile(filename);
    const slugs = await fetchCompanySlugs(filename);
    for (const slug of slugs) {
      if (!slugToCompanies.has(slug)) slugToCompanies.set(slug, new Set());
      slugToCompanies.get(slug).add(company);
    }
  });

  slugMapCache = slugToCompanies;
  slugMapCacheAt = Date.now();
  return slugToCompanies;
}
