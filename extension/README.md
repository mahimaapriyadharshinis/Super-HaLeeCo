# HaLeeCo Browser Extension (Edge & Chrome)

Captures your **Accepted** LeetCode submissions directly from your logged-in browser session into your HaLeeCo account — no Playwright popups or copying cookies manually. Works identically in **Microsoft Edge** and Google Chrome (Chromium Manifest V3).

## Setup (Microsoft Edge / Chrome)
1. Open HaLeeCo, sign in to your account, and click **`ext token`** in the sidebar to copy your personal `hlc_...` token.
2. Open **`edge://extensions`** (or `chrome://extensions`).
3. Turn **Developer mode** ON (left sidebar in Edge).
4. Click **Load unpacked** -> select this **`extension/`** folder (`c:\Python projects\leetcodefcs\extension`).
5. Click the HaLeeCo extension icon on your toolbar, enter your Server URL (`http://localhost:5174` or your Render `https://...` URL) + `hlc_...` token, and click **Save**.
6. Solve any problem on `leetcode.com/problems/*` — as soon as a submission returns `Accepted`, it is automatically pushed to `POST /api/submissions/capture`.
