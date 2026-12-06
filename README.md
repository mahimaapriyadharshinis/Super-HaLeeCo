<div align="center">

<img src="docs/banner.png" alt="HaLeeCo banner" width="100%">

![Node](https://img.shields.io/badge/node-%3E=18-39FF6A?style=for-the-badge&logo=nodedotjs&logoColor=39FF6A&labelColor=000000)
![React](https://img.shields.io/badge/react-19-39FF6A?style=for-the-badge&logo=react&logoColor=39FF6A&labelColor=000000)
![TypeScript](https://img.shields.io/badge/typescript-6-39FF6A?style=for-the-badge&logo=typescript&logoColor=39FF6A&labelColor=000000)
![Vite](https://img.shields.io/badge/vite-8-39FF6A?style=for-the-badge&logo=vite&logoColor=39FF6A&labelColor=000000)
![Express](https://img.shields.io/badge/express-4-39FF6A?style=for-the-badge&logo=express&logoColor=39FF6A&labelColor=000000)
![SQLite](https://img.shields.io/badge/sqlite-local-39FF6A?style=for-the-badge&logo=sqlite&logoColor=39FF6A&labelColor=000000)
![PostgreSQL](https://img.shields.io/badge/postgresql-multi--user-39FF6A?style=for-the-badge&logo=postgresql&logoColor=39FF6A&labelColor=000000)
![Redis](https://img.shields.io/badge/redis-bullmq%20%2B%20cache-39FF6A?style=for-the-badge&logo=redis&logoColor=39FF6A&labelColor=000000)
![Gemini](https://img.shields.io/badge/gemini-optional-39FF6A?style=for-the-badge&logo=googlegemini&logoColor=39FF6A&labelColor=000000)
![Playwright](https://img.shields.io/badge/playwright-login-39FF6A?style=for-the-badge&logo=playwright&logoColor=39FF6A&labelColor=000000)
![Vitest](https://img.shields.io/badge/vitest-tested-39FF6A?style=for-the-badge&logo=vitest&logoColor=39FF6A&labelColor=000000)
![Docker](https://img.shields.io/badge/docker-ready-39FF6A?style=for-the-badge&logo=docker&logoColor=39FF6A&labelColor=000000)
![License](https://img.shields.io/badge/status-active-39FF6A?style=for-the-badge&labelColor=000000)

A full-stack flashcard deck for coding-interview practice across LeetCode, Codeforces, and
HackerRank — with SM-2 spaced repetition, Socratic AI quizzes & mistake analysis, 7-day
recall prediction, and a zero-cookie browser extension.

</div>

<br>

<div align="center">

| 3 | 28 | SQLite / Postgres | Private |
|:---:|:---:|:---:|:---:|
| judges integrated | DSA topics tracked | local or multi-user DB | per-user isolated decks |

</div>

<br>

## Overview

**HaLeeCo** turns solved problems into flashcards — the question on the front, your code on
the back. Cards come from four places: your own real submissions (synced directly from your
account or captured live via the Chrome/Edge extension), any public problem across LeetCode,
Codeforces, or HackerRank (search, random, or weak-topic-aware **Smart Pick**), company-wise
browse lists, or ones you write in by hand.

Run it **zero-config locally** with SQLite on disk, or deploy it as a **multi-user hosted app**
backed by PostgreSQL (`DATABASE_URL`), optional Redis + BullMQ (`REDIS_URL`), account auth,
and per-user data isolation.

<br>

## Features

**Connecting & syncing your account**
- **Chrome / Edge Extension ([extension/](extension/README.md)):** MV3 extension that
  automatically captures Accepted LeetCode submissions as flashcards over HTTPS using a
  per-user API token (`hlc_...`, stored hashed on the server) — no LeetCode cookies needed
- **Multi-user accounts:** Register/sign in with `scrypt`-hashed passwords and `HttpOnly`
  HMAC-SHA256 JWT cookies so every user's deck, streak, and reviews stay isolated
- **One-click Playwright browser login** (local) + encrypted manual cookie connect fallback
  (stored with AES-256-GCM at rest, wiped on disconnect)
- Incremental background sync (`queue.js`) — only fetches new/changed accepted submissions

**Building the deck**
- Search any public LeetCode problem by title
- Random problem pull from LeetCode, Codeforces, or HackerRank
- Smart Pick — same three judges, biased toward an important topic you're weak on or haven't
  attempted, instead of a uniform random choice
- Company tags — a one-click sync tags every LeetCode problem in your deck with which real
  companies have asked it (sourced live from a public community dataset, never bundled into
  this repo), filterable from the sidebar like any other facet, and shown as chips right on
  the card
- Browse by Company — discover *new* questions a specific company has asked (not just filter
  ones already in your deck), search within them, jump straight to the real LeetCode page to
  solve it there, then add it to your deck when you're done
- Optional AI-generated solutions via Gemini (or bring-your-own browser Gemini key),
  comment-free by default, with an automatic self-correction pass
- Manual entry & full JSON deck Export / Import backup (`/api/backup`)

**Studying & ML Insights**
- **Today's Work** — a daily set of 7 real solves with a live progress bar, scheduled by an
  SM-2 spaced-repetition algorithm: cards you get right come back further apart, cards you
  get wrong come back sooner, and **Give me more (+7)** adds extra batches on demand
- **2-Step Verified AI Quiz + Socratic Hints** — hard MCQs grounded in your actual solution
  code, optional no-spoiler Socratic hints (`/api/hints`), automatic grading, and feedback into
  both SM-2 and mistake tracking
- **Mistake Pattern Analysis & 7-Day Recall Prediction** — aggregates quiz misses by topic
  and error category (`mistakeAnalysis.js`) and trains a logistic-regression retention model
  (`ml/retentionModel.js`) to estimate 7-day recall probability per card
- Bookmarks by category — tag any Deck or Today's Work card under built-in (`Revise`,
  `Tricky`, `Interview`, `Favorites`) or custom categories and filter by them in the sidebar
- Topic Analysis — every core DSA topic plotted against solve counts so gaps stand out
- Streak tracking with a contribution-graph-style heatmap and daily points
- **Daily Cute Reminder Agent** — email agent (`npm run remind`) sending your streak,
  remaining Today's Work cards, today's LeetCode Daily, a Gemini-written joke, and a fresh
  cat photo via Gmail SMTP or Resend (guarded by `REMINDER_SECRET` / auth in production)
- Inline code editor, one-click code download, card deletion, direct problem link, and full
  keyboard navigation

**Engineering & Security**
- Dual storage backend: zero-config local SQLite (`flashcards.db`) or cloud PostgreSQL
  (`DATABASE_URL`) with SSL support + Redis/BullMQ caching & async job queue (`REDIS_URL`)
- Security hardening: CSP & security headers (`X-Frame-Options: DENY`, `nosniff`, HSTS in
  prod), restricted CORS allowlist, 3-tier rate limiting (`api` / `auth` / `ai`), `DOMPurify` +
  escaped code rendering, AES-256-GCM encrypted LeetCode cookies, and HTTPS-enforced extension
  uploads
- Observability: structured Pino logs (`logger.js`) and `/healthz`, `/readyz`, `/api/metrics`
- Automated tests (Vitest, backend + frontend), `oxlint`, Docker, Render Blueprint, and CI on
  every push — see [DEPLOY.md](DEPLOY.md)

<br>

## Screenshots

**Walkthrough**
<img src="docs/screenshots/demo.gif" alt="HaLeeCo animated walkthrough showing landing page, flashcard flip, Today's Work progress, Add Cards, and Topic + ML Analysis">

<br>

<table>
<tr>
<td width="50%">

**Landing**
<img src="docs/screenshots/landing.png" alt="HaLeeCo landing page">

</td>
<td width="50%">

**Today's Work — SM-2 daily set & points**
<img src="docs/screenshots/today-work.png" alt="Today's Work daily flashcard progress and points celebration">

</td>
</tr>
<tr>
<td width="50%">

**Card front — question & company tags**
<img src="docs/screenshots/card-front.png" alt="Flashcard front showing LRU Cache question and company tags">

</td>
<td width="50%">

**Card back — syntax-highlighted solution**
<img src="docs/screenshots/card-back.png" alt="Flashcard back showing syntax-highlighted Python solution">

</td>
</tr>
<tr>
<td width="50%">

**Add Cards — search, random, company, manual**
<img src="docs/screenshots/add-cards.png" alt="Add Cards modal with LeetCode search results">

</td>
<td width="50%">

**Topic Analysis, Mistake Patterns & 7-Day Recall ML**
<img src="docs/screenshots/analysis.png" alt="Topic analysis dashboard, mistake patterns, and 7-day retention ML predictions">

</td>
</tr>
</table>

<br>

## Tech Stack

<div align="center">

![Skills](https://skillicons.dev/icons?i=nodejs,express,sqlite,react,ts,vite,git&theme=dark)

</div>

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, DOMPurify, highlight.js |
| Backend | Node.js, Express, Pino logger, custom rate limiter |
| Storage & Cache | SQLite (`better-sqlite3`, local) or PostgreSQL (`pg`, cloud) + optional Redis & BullMQ |
| Auth & Security | `scrypt` + HMAC-SHA256 JWT (`HttpOnly` cookies), AES-256-GCM cookie encryption, SHA-256 extension tokens, CSP |
| AI & ML | Google Gemini (`@google/genai`) + logistic-regression 7-day retention model |
| Extension | Chrome / Edge MV3 extension (`extension/`) |
| Data sources | LeetCode GraphQL, Codeforces REST + web, HackerRank internal REST, live public company-tag dataset |
| Testing | Vitest + Testing Library (client & server), `oxlint`, GitHub Actions CI |
| Deployment | Docker / Docker Compose, Render (`render.yaml`), optional `DEMO_MODE` — see [DEPLOY.md](DEPLOY.md) |

<br>

## Quick Start

```bash
npm install
npm run setup:browser -w server   # one-time, ~150MB Chromium download for login
cp .env.example .env              # add GEMINI_API_KEY here for AI-generated solutions
npm run dev
# server -> http://localhost:5174 (loopback only)
# client -> http://localhost:5173
```

Open the client and select **Connect LeetCode**. A real browser window opens to LeetCode's
own login page — log in exactly as usual. Once authenticated, the app captures the session,
closes the window, and starts a sync automatically.

LeetCode's login page runs a bot-verification check that can stall indefinitely on a freshly
launched automated browser session — this is a platform-level limitation, not an application
bug. If the popup does not complete, use **"Popup not working? Paste cookies manually"** in
the UI: log into leetcode.com in your normal browser, open DevTools → Application → Cookies,
and paste the `LEETCODE_SESSION` and `csrftoken` values.

For AI-generated solutions, obtain a free key at https://aistudio.google.com/apikey and set
it as `GEMINI_API_KEY` in `.env`. Without it, imported public problems are created with blank
code and an inline editor for you to complete.

For daily reminder emails (`npm run remind`), set `REMINDER_TO_EMAIL` and either Gmail SMTP
(`SMTP_USER` + Gmail App Password in `SMTP_PASS`) or `RESEND_API_KEY` in `.env`. Preview the
generated email without sending via `npm run remind -w server -- --dry-run`.

### Browser Extension (Recommended for Hosted Deploys)

1. Sign in to HaLeeCo, click **`ext token`** in the sidebar, and copy your `hlc_...` token.
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select the [`extension/`](extension/README.md) folder.
3. Click the **HaLeeCo Capture** extension icon, verify the Server URL (`https://haleeco.onrender.com` by default, or `http://localhost:5174` locally), paste your token, and click **Save**.
4. Whenever you get an **Accepted** submission on LeetCode, it is automatically captured as a flashcard into your account.

### Cloud / Multi-user Environment Variables

Leave `DATABASE_URL` and `REDIS_URL` empty in `.env` for local SQLite. For multi-user cloud deploys (Render / Supabase / Docker Compose), set `DATABASE_URL`, a strong `JWT_SECRET`, `DEMO_MODE=false`, and optionally `REDIS_URL` and `REMINDER_SECRET` (see [.env.example](.env.example) and [DEPLOY.md](DEPLOY.md)).

`.env` is gitignored — treat its contents as credentials.

<br>

## Testing

```bash
npm test -w server    # SM-2 scheduling, daily-set rotation, bookmarks, reminders — Vitest
npm test -w client    # component behavior — Vitest + Testing Library
npm run lint -w client # oxlint static checks
```

Both run automatically on every push via GitHub Actions
([.github/workflows/ci.yml](.github/workflows/ci.yml)), alongside a full
client type-check and production build.

<br>

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` | Flip the current card (Deck and Today's Work) |
| `→` | Next card (Deck) |
| `←` | Previous card (Deck) |
| `S` | Shuffle to a random card in the current filtered deck |

<br>

## Architecture

```
  Browser Extension (MV3)       Web Client (React + Vite)      Playwright / Cookie Connect
   (Accepted capture)             (JWT Cookie / BYOK)            (Optional LeetCode Sync)
            \                             |                                /
             v                            v                               v
        [==================== server -- Express API ====================]
          | auth (scrypt + JWT + AES-256-GCM) | rate limit + CSP + CORS |
          | daily SM-2 | verified quiz | mistake ML | sync & reminder jobs|
          +-------------------------------+-------------------------------+
          |                               |                               |
          v                               v                               v
   SQLite / Postgres              Redis + BullMQ                 Judges & Gemini API
  (local or multi-user)       (optional cache/queue)          (LeetCode / CF / HR / AI)
```

`server/` selects SQLite (`db.js`) for zero-config local use or PostgreSQL (`dbPostgres.js`)
when `DATABASE_URL` is configured via `store.js`, with optional Redis caching (`cache.js`) and
BullMQ job queues (`queue.js`).

`client/` is the React and Vite flashcard interface. In multi-user mode, sessions use
`HttpOnly` JWT cookies; in `DEMO_MODE=true` without signing in, guest progress lives in
browser `localStorage` (`localStore.ts`) so visitors don't overwrite each other's decks.

<br>

## Project Structure

```
haleeco/
├── server/
│   ├── src/
│   │   ├── index.js            # Express routes, security headers, CORS, auth wiring
│   │   ├── store.js            # Unified SQLite / Postgres storage router
│   │   ├── db.js               # SQLite schema, encrypted user creds & queries
│   │   ├── dbPostgres.js       # Multi-user PostgreSQL backend (with TLS)
│   │   ├── auth.js             # scrypt, JWT signing/verification, AES-256-GCM secrets
│   │   ├── cache.js            # Optional Redis cache with in-memory fallback
│   │   ├── queue.js            # BullMQ / in-process background sync & quiz jobs
│   │   ├── logger.js           # Structured Pino logs & request metrics
│   │   ├── middleware/
│   │   │   └── rateLimit.js    # Redis / in-memory API, auth & AI rate limiters
│   │   ├── ml/
│   │   │   └── retentionModel.js # 7-day recall logistic regression model
│   │   ├── eval/               # Quiz & ML evaluation datasets and runners
│   │   ├── leetcodeClient.js   # GraphQL - own submissions and public browsing
│   │   ├── codeforcesClient.js # Codeforces API and statement retrieval
│   │   ├── hackerrankClient.js # HackerRank internal REST endpoint
│   │   ├── companyTagsClient.js# Live fetch of the public company-tag dataset
│   │   ├── importProblem.js    # Shared public-problem import (route + demo seed)
│   │   ├── demoSeed.js         # DEMO_MODE no-login sample deck
│   │   ├── browserLogin.js     # Playwright login and manual-cookie fallback
│   │   ├── analysis.js         # Topic coverage and weak-topic selection
│   │   ├── mistakeAnalysis.js  # Mistake pattern aggregation & hint impact
│   │   ├── aiGenerate.js       # Gemini solution, verified quiz & Socratic hints
│   │   ├── daily.js            # Today's Work: SM-2 rotation, quiz batching
│   │   ├── srs.js              # SM-2 spaced-repetition scheduler (pure logic)
│   │   ├── sync.js             # Incremental sync of accepted submissions
│   │   ├── syncCli.js          # Standalone CLI sync runner
│   │   ├── migrateSqliteToPg.js# Migrate local SQLite data to PostgreSQL
│   │   ├── reminderAgent.js    # Daily cute cat email agent (SMTP / Resend)
│   │   ├── reminderCli.js      # Standalone CLI runner (`npm run remind`)
│   │   └── util.js
│   └── test/                   # Vitest — srs, daily, sync, companyTags, reminder, platform/auth/ML
├── client/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── api.ts
│   │   ├── geminiKey.ts
│   │   ├── leetcodeAuth.ts     # Guest-mode local LeetCode header storage
│   │   ├── localStore.ts       # Guest-mode localStorage deck/daily persistence
│   │   └── components/
│   │       ├── LandingPage.tsx
│   │       ├── AuthModal.tsx
│   │       ├── Sidebar.tsx
│   │       ├── FlashCard.tsx
│   │       ├── DailyWork.tsx
│   │       ├── BookmarkButton.tsx
│   │       ├── PixelGlitterBurst.tsx
│   │       ├── PixelLoader.tsx
│   │       ├── ErrorBoundary.tsx
│   │       ├── AddCardsPanel.tsx
│   │       ├── GeminiKeyModal.tsx
│   │       ├── AnalysisView.tsx
│   │       ├── StreakBoard.tsx
│   │       └── ManualConnect.tsx
│   └── test/                   # Vitest + Testing Library
├── extension/                  # Chrome / Edge MV3 auto-capture extension
├── scripts/                    # Load testing helpers (k6 / Node)
├── .github/workflows/ci.yml
├── docs/screenshots/
├── docker-compose.yml
├── Dockerfile
├── docker-entrypoint.sh
├── litestream.yml
├── render.yaml
├── DEPLOY.md
├── .env.example
└── README.md
```

<br>

<div align="center">

Built with Node.js, React, PostgreSQL, and TypeScript.

</div>
