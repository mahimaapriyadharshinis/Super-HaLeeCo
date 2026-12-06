function sendCapture(payload) {
  chrome.runtime.sendMessage({ type: 'CAPTURE_SUBMISSION', payload }, (resp) => {
    if (chrome.runtime.lastError) return;
    if (resp?.ok) {
      console.info('[HaLeeCo] Captured accepted submission:', payload.slug);
    }
  });
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.type === 'HALEECO_ACCEPTED_SUBMISSION' && event.data.payload) {
    sendCapture(event.data.payload);
  } else if (event.data?.type === 'HALEECO_SUBMISSION_ATTEMPT' && event.data.payload) {
    chrome.runtime.sendMessage({ type: 'RECORD_ATTEMPT', payload: event.data.payload }, () => {
      void chrome.runtime.lastError;
    });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'MANUAL_SCRAPE_CURRENT') return;
  const match = location.pathname.match(/\/problems\/([a-z0-9-]+)/i);
  if (!match) {
    sendResponse({ ok: false, error: 'Open a LeetCode problem page first.' });
    return;
  }
  const slug = match[1].toLowerCase();
  const titleEl = document.querySelector('[data-cy="question-title"], a[href*="/problems/"]');
  const codeLines = Array.from(document.querySelectorAll('.view-lines .view-line'))
    .map((n) => n.textContent || '')
    .join('\n');

  sendResponse({
    ok: true,
    payload: {
      slug,
      title: titleEl?.textContent?.replace(/^\d+\.\s*/, '').trim() || slug,
      code: codeLines,
      lang: 'plaintext',
      submittedAt: Math.floor(Date.now() / 1000),
      platform: 'leetcode',
    },
  });
});
