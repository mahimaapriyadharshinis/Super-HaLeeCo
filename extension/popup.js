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

document.getElementById('saveBtn').addEventListener('click', async () => {
  const apiUrl = (apiUrlEl.value.trim() || 'https://haleeco.onrender.com').replace(/\/+$/, '');
  try {
    const origin = new URL(apiUrl).origin;
    await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
  } catch {
    // Ignore invalid URL formatting; handled on request
  }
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
