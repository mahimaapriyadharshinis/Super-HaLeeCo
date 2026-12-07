<div align="center">

<img src="docs/banner.png" alt="HaLeeCo banner" width="100%">

[![CI](https://github.com/mahimaapriyadharshinis/Super-HaLeeCo/actions/workflows/ci.yml/badge.svg)](https://github.com/mahimaapriyadharshinis/Super-HaLeeCo/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-39FF6A?style=for-the-badge&labelColor=000000)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E=18-39FF6A?style=for-the-badge&logo=nodedotjs&logoColor=39FF6A&labelColor=000000)
![React](https://img.shields.io/badge/react-19-39FF6A?style=for-the-badge&logo=react&logoColor=39FF6A&labelColor=000000)
![TypeScript](https://img.shields.io/badge/typescript-6-39FF6A?style=for-the-badge&logo=typescript&logoColor=39FF6A&labelColor=000000)
![Express](https://img.shields.io/badge/express-4-39FF6A?style=for-the-badge&logo=express&logoColor=39FF6A&labelColor=000000)
![Storage](https://img.shields.io/badge/db-SQLite%20%2F%20PostgreSQL-39FF6A?style=for-the-badge&logo=postgresql&logoColor=39FF6A&labelColor=000000)

Flashcard spaced-repetition platform for coding-interview practice across LeetCode, Codeforces, and HackerRank — with SM-2 scheduling, verified AI quizzes, coding struggle analysis, and a zero-cookie browser extension.

</div>

<br>

<div align="center">

| 3 | 28 | SM-2 | 53 |
|:---:|:---:|:---:|:---:|
| judges integrated | DSA topics tracked | spaced-repetition scheduling | automated Vitest checks |

</div>

<br>

> **Live deployment:** https://haleeco.onrender.com  
> Hosted on Render's free tier, so the first load after an idle spin-down can take **30–60 seconds**. You can register an isolated account (or deploy with `DEMO_MODE=true` for a no-login seeded sample deck). Account sync via the Playwright popup only runs locally; on hosted deploys, use the Chrome/Edge extension (`ext token`) or encrypted manual cookie connect.

<br>

## Walkthrough

<img src="docs/screenshots/demo.gif" alt="HaLeeCo animated walkthrough showing landing page, flashcard flip, Today's Work progress, Add Cards, and Topic + ML Analysis" width="100%">

<br>

## Overview

**HaLeeCo** (hosted in this `Super-HaLeeCo` repository) turns coding problems into flashcards — the problem statement on the front and your solution code on the back. It is a **local-first** Node/Express + React/TypeScript app backed by SQLite by default, with an optional hosted multi-user mode (PostgreSQL + Redis/BullMQ) and a `DEMO_MODE=true` seeded demo container.

Cards come from your own synced or extension-captured submissions, public problems imported from LeetCode, Codeforces, or HackerRank, company-wise browse lists, or manual entry.

<br>

## Features

**Core**
- **Account Sync & MV3 Extension ([extension/](extension/README.md)):** Incremental LeetCode submission sync capturing both Accepted solves and failed coding attempts (`Wrong Answer`, `TLE`, `Runtime Error`), plus an HTTPS Chrome/Edge extension authenticated with a hashed `hlc_...` API token (no cookies required)
- **Deck Building Across 3 Judges:** Search LeetCode problems, pull random or weak-topic **Smart Pick** problems across LeetCode/Codeforces/HackerRank, tag deck cards by company from a live public dataset, **Browse by Company**, or add cards manually with optional Gemini-generated solutions (or bring-your-own browser Gemini key)
- **Today's Work (SM-2 + Verified Quiz):** Daily 7-card review queue driven by SM-2 (`srs.js`) with **+7** expansion batches, 2-step verified multiple-choice quizzes (`aiGenerate.js`), non-spoiler Socratic hints, and quiz scores feeding back into SM-2 intervals
- **Topic, Struggle & Retention Analysis:** 28-topic coverage bar chart, streak heatmap + daily points, coding-attempt struggle scores (`mistakeAnalysis.js`), and a chronological 7-day recall logistic regression model (`ml/retentionModel.js`)

**Extras:** Category bookmarks (`Revise`, `Tricky`, `Interview`, `Favorites`, or custom), inline code editor & file download, JSON backup export/import (`/api/backup`), and a standalone daily email reminder CLI (`npm run remind` via Gmail SMTP or Resend).

<br>

## Screenshots

<table>
<tr>
<td width="50%">

**Today's Work — SM-2 daily set & points**
<img src="docs/screenshots/today-work.png" alt="Today's Work daily flashcard progress and points celebration">

</td>
<td width="50%">

**AI Quiz & Socratic Hint**
<img src="docs/screenshots/quiz.png" alt="Verified MCQ quiz with Socratic non-spoiler hint in Today's Work">

</td>
</tr>
<tr>
<td width="50%">

**Deck — Streak heatmap, front card & company tags**
<img src="docs/screenshots/card-front.png" alt="Flashcard front showing LRU Cache question, streak heatmap, and company tags">

</td>
<td width="50%">

**Browse by Company**
<img src="docs/screenshots/browse-company.png" alt="Browse LeetCode problems by company in Add Cards modal">

</td>
</tr>
<tr>
<td width="50%">

**Card back — syntax-highlighted solution**
<img src="docs/screenshots/card-back.png" alt="Flashcard back showing syntax-highlighted Python solution">

</td>
<td width="50%">

**Add Cards — search, random, Smart Pick, manual**
<img src="docs/screenshots/add-cards.png" alt="Add Cards modal with LeetCode search results">

</td>
</tr>
<tr>
<td width="50%">

**Topic, Struggle & 7-Day Recall Analysis**
<img src="docs/screenshots/analysis.png" alt="Topic analysis dashboard, mistake patterns, and 7-day retention ML predictions">

</td>
<td width="50%">

**Landing Portal**
<img src="docs/screenshots/landing.png" alt="HaLeeCo landing page">

</td>
</tr>
</table>

<br>

## Design Decisions & Challenges

- **Why SM-2 with quiz-grade feedback:** Simple "flip and mark done" decks invite passive recognition. HaLeeCo schedules cards with SM-2 (`srs.js`), and once you complete the daily cards, quiz answers (`correct` / `wrong`) feed directly back into `easeFactor`, `intervalDays`, and `dueDate` (`daily.js`).
- **Incremental sync + failed attempt tracking:** `sync.js` walks submissions newest-first and compares `submissionId` against stored problems so unchanged cards are skipped, while persisting non-Accepted submissions (`submission_attempts`) for problem/topic struggle analysis instead of throwing failures away.
- **Playwright login vs cookie fallback vs MV3 extension:** LeetCode has no official OAuth API. Local installs use a Playwright Chromium window so passwords never enter HaLeeCo; because automated browser logins often hit bot checks or fail on headless hosts, the app falls back to AES-256-GCM encrypted manual cookies and a Chrome/Edge MV3 extension using per-user Bearer tokens.
- **Unified SQLite / PostgreSQL + Redis/BullMQ adapter (`store.js` / `queue.js`):** Runs zero-config locally on a single SQLite file (or with Litestream S3 replication) and switches to multi-user PostgreSQL + Redis/BullMQ automatically when `DATABASE_URL` and `REDIS_URL` are configured.
- **Two-step Gemini quiz verification & honest evaluation:** Single-pass LLM MCQs occasionally emit duplicate options or mis-keyed answers, so `generateVerifiedQuizQuestion` runs `validateQuizStructure` plus an independent audit pass (`verifyQuizQuestion`). Because offline defect-injection tests are unit sanity checks rather than measured LLM accuracy, `runRealQuizEval.js` supports generating real pairs for blind human grading (`--report`). See [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) and [docs/DESIGN.md](docs/DESIGN.md).

<br>

## Limitations & Disclaimers

- **Unofficial endpoints:** Sync, public browsing, and company tagging rely on unofficial or internal endpoints (LeetCode GraphQL, HackerRank internal REST, public GitHub company CSVs) that can break without notice and may conflict with site terms of service. Use responsibly on your own account.
- **No affiliation:** HaLeeCo is not affiliated with, endorsed by, or sponsored by LeetCode, Codeforces, or HackerRank.
- **AI output accuracy:** Gemini-generated solutions, quizzes, and Socratic hints can contain bugs or ambiguities — verify them independently before relying on them for interviews.
- **How sessions, cookies & tokens are stored:**
  - App logins issue `HttpOnly; SameSite=Lax` (`Secure` in production) HS256 JWTs signed via `jose` (`server/src/auth.js`), backed by `scrypt`-salted passwords.
  - If you paste `LEETCODE_SESSION` and `csrftoken`, they are encrypted at rest with **AES-256-GCM** (`enc:v1:...` derived from `COOKIE_ENCRYPTION_KEY` or `JWT_SECRET`) before storing in SQLite/PostgreSQL, and wiped from the database when you click Disconnect.
  - Using the MV3 browser extension avoids sending LeetCode cookies to the server completely; it sends only a per-user `hlc_...` token over HTTPS (hashed with SHA-256 on the server).

<br>

## Quick Start

### Option 1: Docker Demo (Fastest — No Login Required)

```bash
docker build -t haleeco .
docker run -p 5174:5174 -e DEMO_MODE=true haleeco
```

Open http://localhost:5174 — the container builds both client and server and seeds a small sample deck (`demoSeed.js`) stored per visitor in `localStorage`. See [DEPLOY.md](DEPLOY.md) for Render Blueprint, Litestream, and PostgreSQL setup.

### Option 2: Local Development (Node.js 18+)

Requires **Node.js 18+**. Installing Playwright downloads a ~150 MB Chromium binary used only for local LeetCode popup login:

```bash
npm install
npm run setup:browser -w server   # one-time ~150 MB Chromium download for local login
cp .env.example .env              # optional: add GEMINI_API_KEY, DATABASE_URL, REDIS_URL
npm run dev
# server -> http://localhost:5174 (loopback only)
# client -> http://localhost:5173
```

Select **Connect LeetCode** in the UI to sign in via the Playwright window. LeetCode's login may stall in automated browsers; use the manual cookie fallback (`LEETCODE_SESSION` + `csrftoken`) in the UI or install the browser extension below.

### Option 3: Chrome / Edge Browser Extension (Recommended for Hosted Deploys)

1. Sign in to HaLeeCo, click **`ext token`** in the sidebar, and copy your `hlc_...` token.
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select [`extension/`](extension/README.md).
3. Open the extension popup, confirm the Server URL (`https://haleeco.onrender.com` or `http://localhost:5174`), paste your token, and click **Save**. Accepted and failed LeetCode submissions are captured automatically over HTTPS.

For optional AI generation, add a free key from https://aistudio.google.com/apikey to `.env` as `GEMINI_API_KEY` (or paste a browser-only key in **SET AI KEY**). `.env` is gitignored — treat its contents as secrets.

<br>

## Testing

```bash
npm test -w server     # 36 Vitest checks across 6 test files
npm test -w client     # 17 Vitest + Testing Library checks across 3 test files
npm run lint -w client # oxlint static analysis (26 files)
npm run build -w client# TypeScript type-check (tsc -b) + Vite production bundle
```

- **What IS covered (53 automated tests):** SM-2 interval math (`srs.test.js`), Today's Work rotation & bookmark persistence (`daily.test.js`), reminder email formatting & mocked SMTP/cat transport (`reminder.test.js`), mocked `sync.js` resilience & failed-attempt retention (`sync.test.js`), mocked `companyTagsClient` HTML fallback (`companyTags.test.js`), `scrypt`/`jose` JWT/AES-256-GCM/multi-user isolation/rate limits/security headers/struggle analysis (`platformAndAi.test.js`), and React UI tests (`DailyWork`, `StreakBoard`, `localStore`).
- **What is NOT covered in unit tests:** Live LeetCode/Codeforces/HackerRank network requests, Playwright browser login flows, live PostgreSQL/Redis integration, and live Gemini accuracy (measured separately via `server/src/eval/runRealQuizEval.js` and `runMlEval.js --from-db`).

All checks above run on every push via [ci.yml](.github/workflows/ci.yml).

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

<img src="docs/architecture.png" alt="HaLeeCo system architecture diagram" width="100%">

<br>

- **Local mode:** `server/` runs Express + SQLite (`server/flashcards.db`), uses Playwright for popup login or the extension for capture, and calls judges/Gemini directly without Redis.
- **Hosted / Multi-user & Demo modes:** `store.js` switches to PostgreSQL (`DATABASE_URL`) with per-user row isolation (`user_id`), optional Redis/BullMQ (`REDIS_URL`) caching & queues, and HTTPS extension capture (`DEMO_MODE=true` isolates guest state into browser `localStorage`).

<br>

## Project Structure

```
Super-HaLeeCo/                  # Repository root (app name: HaLeeCo)
├── server/
│   ├── src/
│   │   ├── index.js            # Express routes, security headers, CORS, auth wiring
│   │   ├── store.js            # Unified SQLite / Postgres storage router
│   │   ├── db.js               # SQLite schema, encrypted user creds & queries
│   │   ├── dbPostgres.js       # Multi-user PostgreSQL backend (with TLS)
│   │   ├── auth.js             # scrypt, jose HS256 JWT, AES-256-GCM secrets
│   │   ├── cache.js            # Optional Redis cache with in-memory fallback
│   │   ├── queue.js            # BullMQ / in-process background sync & quiz jobs
│   │   ├── logger.js           # Structured Pino logs & request metrics
│   │   ├── middleware/
│   │   │   └── rateLimit.js    # Redis / in-memory API, auth & AI rate limiters
│   │   ├── ml/
│   │   │   └── retentionModel.js # 7-day recall logistic regression model
│   │   ├── eval/               # Offline verifier check, ML sanity check & human-graded eval
│   │   ├── leetcodeClient.js   # GraphQL - own submissions and public browsing
│   │   ├── codeforcesClient.js # Codeforces API and statement retrieval
│   │   ├── hackerrankClient.js # HackerRank internal REST endpoint
│   │   ├── companyTagsClient.js# Live fetch of the public company-tag dataset
│   │   ├── importProblem.js    # Shared public-problem import (route + demo seed)
│   │   ├── demoSeed.js         # DEMO_MODE no-login sample deck
│   │   ├── browserLogin.js     # Playwright login and manual-cookie fallback
│   │   ├── analysis.js         # Topic coverage and weak-topic selection
│   │   ├── mistakeAnalysis.js  # Quiz mistakes, hint impact & coding struggle scores
│   │   ├── aiGenerate.js       # Gemini solution, verified quiz & Socratic hints
│   │   ├── daily.js            # Today's Work: SM-2 rotation, quiz batching
│   │   ├── srs.js              # SM-2 spaced-repetition scheduler
│   │   ├── sync.js             # Incremental sync of accepted + failed submissions
│   │   ├── syncCli.js          # Standalone CLI sync runner
│   │   ├── migrateSqliteToPg.js# Migrate local SQLite data to PostgreSQL
│   │   ├── reminderAgent.js    # Daily study reminder agent (SMTP / Resend)
│   │   ├── reminderCli.js      # Standalone CLI runner (`npm run remind`)
│   │   └── util.js
│   └── test/                   # 6 Vitest files (36 tests)
├── client/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── api.ts
│   │   ├── geminiKey.ts
│   │   ├── leetcodeAuth.ts     # Guest-mode local LeetCode header storage
│   │   ├── localStore.ts       # Guest-mode localStorage deck/daily persistence
│   │   └── components/         # Landing, AuthModal, Sidebar, FlashCard, DailyWork, AnalysisView...
│   └── test/                   # 3 Vitest + Testing Library files (17 tests)
├── extension/                  # Chrome / Edge MV3 auto-capture extension
├── scripts/                    # Load testing helpers (k6 / Node)
├── .github/workflows/ci.yml
├── docs/
│   ├── architecture.png
│   ├── banner.png
│   ├── DESIGN.md
│   ├── EXPERIMENTS.md
│   ├── LOAD_TEST.md
│   └── screenshots/
├── docker-compose.yml
├── Dockerfile
├── docker-entrypoint.sh
├── litestream.yml
├── render.yaml
├── DEPLOY.md
├── LICENSE
├── .env.example
└── README.md
```

<br>

## Known Issues & Roadmap

- **Cold starts on Render free tier:** Services spin down after 15 minutes of inactivity, causing a 30–60s wake delay on the first request.
- **Pending real AI/ML benchmarks:** Real-world Gemini quiz grading (`runRealQuizEval.js`, currently 13/50 generated) and chronological 7-day recall evaluation (`runMlEval.js --from-db`, needing `>= 200` real user reviews) are still in progress; see [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md).
- **Large-deck pagination (`10x` bottleneck):** `GET /api/problems` currently returns the full list (30+ KB at ~230 cards); cursor/limit pagination is documented as a next scaling step in [docs/DESIGN.md](docs/DESIGN.md) and [docs/LOAD_TEST.md](docs/LOAD_TEST.md).
- **Server-side UTC vs client timezone:** Daily set date keys currently use the server clock (`todayStr()`), so late-night/early-morning sessions between local midnight and 00:00 UTC follow UTC day boundaries.

<br>

## License

Released under the [MIT License](LICENSE).

## Author & Contact

Built by **Mahimaa** — [GitHub (@mahimaapriyadharshinis)](https://github.com/mahimaapriyadharshinis) · *(add your LinkedIn URL here)*
