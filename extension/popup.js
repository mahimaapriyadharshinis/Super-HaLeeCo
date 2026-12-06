const apiUrlEl = document.getElementById('apiUrl');
const tokenEl = document.getElementById('token');
const statusEl = document.getElementById('status');

async function loadState() {
  const { apiUrl = 'https://haleeco.onrender.com', extensionToken = '' } =
    await chrome.storage.sync.get(['apiUrl', 'extensionToken']);
  apiUrlEl.value = apiUrl;
  tokenEl.value = extensionToken;

  const { lastCapture } = await chrome.storage.local.get(['lastCapture']);
  if (lastCapture?.error) {
    statusEl.textContent = `Last error: ${lastCapture.error}`;
    statusEl.style.color = '#ff4d5e';
  } else if (lastCapture?.slug) {
    statusEl.textContent = `Last captured: ${lastCapture.title || lastCapture.slug}`;
  } else {
    statusEl.textContent = 'Ready — submit on LeetCode to auto-capture.';
  }
}

function validateApiBaseUrl(raw) {
  const parsed = new URL(String(raw || '').trim());
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('URL must use HTTPS (or http://localhost for local dev).');
  }
  return parsed.origin;
}

document.getElementById('saveBtn').addEventListener('click', async () => {
  let apiUrl;
  try {
    apiUrl = validateApiBaseUrl(apiUrlEl.value.trim() || 'https://haleeco.onrender.com');
  } catch (err) {
    statusEl.style.color = '#ff4d5e';
    statusEl.textContent = err.message;
    return;
  }
  await chrome.permissions.request({ origins: [`${apiUrl}/*`] }).catch(() => false);
  await chrome.storage.sync.set({
    apiUrl,
    extensionToken: tokenEl.value.trim(),
  });
  statusEl.style.color = '#8dffb8';
  statusEl.textContent = 'Settings saved.';
});

document.getElementById('captureBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'MANUAL_SCRAPE_CURRENT' }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      statusEl.style.color = '#ff4d5e';
      statusEl.textContent = res?.error || 'Open a LeetCode problem page first.';
      return;
    }
    chrome.runtime.sendMessage({ type: 'CAPTURE_SUBMISSION', payload: res.payload }, (up) => {
      if (up?.ok) {
        statusEl.style.color = '#8dffb8';
        statusEl.textContent = `Captured: ${up.saved.title}`;
      } else {
        statusEl.style.color = '#ff4d5e';
        statusEl.textContent = up?.error || 'Capture failed.';
      }
    });
  });
});

loadState();
