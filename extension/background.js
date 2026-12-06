function validateApiBaseUrl(raw) {
  const parsed = new URL(String(raw || '').trim());
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('Server URL must use HTTPS (or http://localhost for local dev).');
  }
  return parsed.origin;
}

async function postSubmission(payload) {
  const { apiUrl = 'https://haleeco.onrender.com', extensionToken = '' } =
    await chrome.storage.sync.get(['apiUrl', 'extensionToken']);

  const base = validateApiBaseUrl(apiUrl);
  if (!base || !extensionToken) {
    throw new Error('Configure your HaLeeCo URL and Extension Token in the popup first.');
  }

  const res = await fetch(`${base}/api/submissions/capture`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${extensionToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Upload failed (${res.status})`);
  }

  const saved = await res.json();
  await chrome.storage.local.set({
    lastCapture: {
      slug: saved.slug,
      title: saved.title,
      at: new Date().toISOString(),
      error: null,
    },
  });
  chrome.action.setBadgeText({ text: 'OK' });
  chrome.action.setBadgeBackgroundColor({ color: '#1f6b38' });
  return saved;
}

async function postAttempt(payload) {
  const { apiUrl = 'https://haleeco.onrender.com', extensionToken = '' } =
    await chrome.storage.sync.get(['apiUrl', 'extensionToken']);

  const base = validateApiBaseUrl(apiUrl);
  if (!base || !extensionToken) return null;

  const res = await fetch(`${base}/api/submissions/attempt`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${extensionToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'CAPTURE_SUBMISSION') {
    postSubmission(msg.payload)
      .then((saved) => sendResponse({ ok: true, saved }))
      .catch(async (err) => {
        await chrome.storage.local.set({
          lastCapture: {
            slug: msg.payload?.slug || '',
            at: new Date().toISOString(),
            error: err.message,
          },
        });
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }
  if (msg?.type === 'RECORD_ATTEMPT') {
    postAttempt(msg.payload)
      .then((saved) => sendResponse({ ok: true, saved }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
