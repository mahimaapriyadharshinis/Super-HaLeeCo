import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchCompanyFileList } from '../src/companyTagsClient.js';

describe('companyTagsClient', () => {
  const originalGithubToken = process.env.GITHUB_TOKEN;

  beforeEach(() => {
    delete process.env.GITHUB_TOKEN;
  });

  afterEach(() => {
    if (originalGithubToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalGithubToken;
  });

  it('fetches company filenames from github.com HTML without hitting api.github.com rate limits', async () => {
    const fakeFetch = vi.fn(async (url) => {
      expect(String(url)).toContain('https://github.com/');
      return {
        ok: true,
        text: async () =>
          '{"name":"google_alltime.csv"},{"name":"amazon_alltime.csv"},{"name":"google_alltime.csv"}',
      };
    });

    const files = await fetchCompanyFileList({ fetchImpl: fakeFetch, bypassCache: true });
    expect(files).toEqual(['amazon_alltime.csv', 'google_alltime.csv']);
  });

  it('falls back to github.com HTML if authenticated api.github.com returns 403', async () => {
    process.env.GITHUB_TOKEN = 'test-token';
    const fakeFetch = vi.fn(async (url) => {
      if (String(url).includes('api.github.com')) {
        return { ok: false, status: 403 };
      }
      return {
        ok: true,
        text: async () => '<a href="meta_alltime.csv">meta_alltime.csv</a>',
      };
    });

    const files = await fetchCompanyFileList({ fetchImpl: fakeFetch, bypassCache: true });
    expect(files).toEqual(['meta_alltime.csv']);
  });
});
