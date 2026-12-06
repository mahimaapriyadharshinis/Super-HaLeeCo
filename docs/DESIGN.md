# HaLeeCo — System Design Document

## 1. Overview & Goals
HaLeeCo is a multi-user spaced-repetition and algorithmic interview prep platform built around a developer's own accepted coding submissions. Instead of generic static decks, it connects your solved problems to:
- **Multi-tenant user isolation** (PostgreSQL in production, SQLite WAL fallback for zero-config local/CI runs, plus IndexedDB guest isolation in hosted `DEMO_MODE`).
- **Asynchronous background jobs** (BullMQ + Redis for long-running submission syncs and AI quiz generation).
- **Zero-cookie Chrome Extension capture** (Manifest V3 `MAIN`-world fetch interceptor pushing accepted solutions directly via Bearer API token).
- **AI evaluation & verification pipeline** (2-step quiz generation + audit, Socratic non-spoiler hints, mistake-pattern clustering, and an L2-regularized Logistic Regression 7-day retention predictor).

## 2. High-Level Architecture

```mermaid
flowchart LR
  User["Web App (React + Vite)"] -->|"HTTPS + HttpOnly JWT"| API["Express API + Rate Limiter + Pino"]
  Ext["Chrome Extension (MV3)"] -->|"Bearer hlc_token"| API
  API -->|"Read / Write (user_id scoped)"| PG["PostgreSQL (or SQLite WAL fallback)"]
  API -->|"Cache + Rate Limit Counters"| Redis["Redis 7 (or In-Memory fallback)"]
  API -->|"Enqueue Jobs (202 jobId)"| Queue["BullMQ Worker"]
  Queue -->|"Incremental GraphQL Sync"| LC["LeetCode GraphQL"]
  Queue -->|"Step 1 Gen -> Step 2 Verify"| Gemini["Gemini API (gemini-3.5-flash-lite)"]
  Queue --> PG
```

## 3. Core Subsystems & Trade-offs

### A. Multi-Tenant Storage (`server/src/store.js`, `dbPostgres.js`, `db.js`)
- **Decision:** Dual-engine async repository (`store.js`) routing to PostgreSQL (`pg.Pool`) when `DATABASE_URL` is configured, and SQLite (`better-sqlite3` WAL) when absent. Legacy single-user tables auto-migrate to `(user_id, slug)` composite keys under `user_id = 'default'`.
- **Trade-off:** Maintaining SQL parity across Postgres (`JSONB`, `$1`) and SQLite (`TEXT`, `?`) adds adapter surface, versus locking tightly to Postgres. The payoff is deterministic fast CI/unit tests without needing Docker running for every unit test, while production scales cleanly on Postgres.

### B. Background Jobs (`server/src/queue.js`)
- **Decision:** Long-running tasks (`sync-submissions`, `generate-quiz`) return `202 Accepted { jobId }` backed by BullMQ + Redis (with in-process async fallback when `REDIS_URL` is unset), updating `job_logs` so clients poll `GET /api/jobs/:id`.
- **Trade-off:** Polling every 600ms is slightly chatty compared to SSE/WebSockets, but works cleanly across proxies, serverless/free PaaS routers, and React state without sticky connections.

### C. Chrome Extension vs Cookie Scraping (`extension/`)
- **Decision:** Manifest V3 extension runs a `MAIN`-world `fetch` observer on `leetcode.com/problems/*` for `/submissions/detail/*/check/` responses with `status_msg === 'Accepted'`, fetches submission details on LeetCode's own origin, and sends them to `POST /api/submissions/capture` using a SHA-256-hashed personal `hlc_...` token.
- **Trade-off:** Eliminates Cloudflare/Playwright friction and cookie pasting for ongoing solves; legacy GraphQL sync remains available for backfilling historical solves.

### D. Caching & Rate Limiting (`cache.js`, `middleware/rateLimit.js`)
- **Decision:** Redis-backed read-through cache (in-memory TTL fallback) on `/api/problems`, `/api/analysis`, `/api/companies/catalog`, and `(slug, codeHash)` quiz/hint outputs, paired with 3 rate-limit tiers (`api`, `auth`, `ai`).
- **Trade-off:** Write-through prefix invalidation (`problems:${userId}`, `analysis:${userId}`) favors fast reads (`392 req/s` vs `148 req/s` uncached on 229 cards) at the cost of clearing per-user cached filter combinations on writes.

## 4. What Breaks at 10x / 100x Scale & Mitigations

| Component | Current Limit / Bottleneck | Breakpoint at 10x–100x Scale | Planned Mitigation |
| :--- | :--- | :--- | :--- |
| **Database Connections** | Single `pg.Pool` (`max: 20`) per Node process | Multiple API replicas exhaust Postgres `max_connections` | Put **PgBouncer** (transaction pooling) in front of Postgres + read replicas for `/api/problems` & `/api/analysis`. |
| **JSONB Payload Size** | `/api/problems` returns full problem list per user | Users with 2,500+ cards cause large JSON payloads & higher latency | Cursor pagination + exclude heavy fields on list queries + gzip/brotli compression middleware. |
| **Job Polling** | Client polls `GET /api/jobs/:id` every 600ms | Thousands of concurrent syncs create excessive DB reads | Serve `GET /api/jobs/:id` from Redis state directly, then push updates via **Server-Sent Events (SSE)**. |
| **Gemini API Quota** | Hourly per-user limiter (`40 req/hr`) + exact hash cache | Spikes across many users hit upstream 429 RPM/TPM limits | Dedicated BullMQ rate-limited AI queue (`limiter: { max, duration }`) + global problem-level canonical quiz bank shared across users solving the same problem. |
| **ML Model Training** | `trainLogisticRegression` fits on request in `GET /api/ml/retention` | Users with 10,000+ review events block the Node event loop | Move model training into a nightly BullMQ worker storing serialized weights in `app_meta` / Redis. |
