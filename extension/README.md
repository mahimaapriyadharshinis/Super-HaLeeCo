# HaLeeCo Chrome Extension

Captures your **Accepted** LeetCode submissions directly from your logged-in browser session into your HaLeeCo account — no Playwright popups or copying cookies manually.

## Setup
1. Open HaLeeCo, sign in to your account, and click **Extension Token** in the sidebar to copy your personal `hlc_...` token.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** and click **Load unpacked** -> select this `extension/` folder.
4. Click the HaLeeCo extension icon, paste your Server URL (e.g. `http://localhost:5174` or your deployed URL) and your `hlc_...` token, then click **Save**.
5. Solve any problem on `leetcode.com/problems/*` — as soon as a submission returns `Accepted`, it is automatically pushed to `POST /api/submissions/capture`.
