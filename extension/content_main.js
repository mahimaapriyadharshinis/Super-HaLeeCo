(() => {
  const ORIGINAL_FETCH = window.fetch;
  const capturedIds = new Set();

  function getSlugFromLocation() {
    const match = location.pathname.match(/\/problems\/([a-z0-9-]+)/i);
    return match ? match[1].toLowerCase() : null;
  }

  async function fetchSubmissionDetails(submissionId) {
    const query = `
      query submissionDetails($submissionId: Int!) {
        submissionDetails(submissionId: $submissionId) {
          code
          timestamp
          lang { name verboseName }
          question {
            questionId
            title
            titleSlug
            content
            difficulty
            topicTags { name }
          }
        }
      }
    `;
    const res = await ORIGINAL_FETCH('https://leetcode.com/graphql', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { submissionId: Number(submissionId) } }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.submissionDetails || null;
  }

  window.fetch = async function (...args) {
    const response = await ORIGINAL_FETCH.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const checkMatch = url.match(/\/submissions\/detail\/(\d+)\/check\//);
      if (checkMatch) {
        const subId = checkMatch[1];
        const cloned = response.clone();
        cloned
          .json()
          .then(async (data) => {
            if (data?.state === 'SUCCESS' && data?.status_msg && !capturedIds.has(subId)) {
              capturedIds.add(subId);
              if (data.status_msg === 'Accepted') {
                const details = await fetchSubmissionDetails(subId);
                const q = details?.question;
                const slug = q?.titleSlug || getSlugFromLocation();
                if (!slug) return;
                window.postMessage(
                  {
                    type: 'HALEECO_ACCEPTED_SUBMISSION',
                    payload: {
                      slug,
                      questionId: q?.questionId ?? null,
                      title: q?.title || slug,
                      difficulty: q?.difficulty || 'Medium',
                      tags: Array.isArray(q?.topicTags) ? q.topicTags.map((t) => t.name) : [],
                      contentHtml: q?.content || '',
                      code: details?.code || data?.code || '',
                      lang: details?.lang?.verboseName || details?.lang?.name || data?.pretty_lang || 'plaintext',
                      submissionId: subId,
                      submittedAt: Number(details?.timestamp || Math.floor(Date.now() / 1000)),
                      platform: 'leetcode',
                    },
                  },
                  window.location.origin
                );
              } else {
                const slug = getSlugFromLocation();
                if (!slug) return;
                window.postMessage(
                  {
                    type: 'HALEECO_SUBMISSION_ATTEMPT',
                    payload: {
                      slug,
                      submissionId: subId,
                      status: String(data.status_msg),
                      accepted: false,
                      lang: data?.pretty_lang || data?.lang || 'plaintext',
                      submittedAt: Math.floor(Date.now() / 1000),
                    },
                  },
                  window.location.origin
                );
              }
            }
          })
          .catch(() => {});
      }
    } catch {
      // Never interfere with LeetCode's own fetch
    }
    return response;
  };
})();
