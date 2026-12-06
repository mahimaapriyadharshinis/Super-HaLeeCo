# HaLeeCo — Load Test Report

Tooling: `autocannon` (`scripts/loadtest.mjs`) and `k6` (`scripts/k6-loadtest.js`).  
Test configuration: `25` concurrent connections, `5s` per suite against local Node 22 + Express API backed by a 229-problem deck (`server/flashcards.db` copy).

## Results (Before vs After Read-Through Caching)

### Baseline (Uncached `/api/problems` + Cached `/api/analysis`)
| Endpoint | Avg Req/sec | p50 (ms) | p95 (ms) | p99 (ms) | Errors |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `GET /healthz` | 1,406 | 13 | 55 | 64 | 0 |
| `GET /api/problems` (229 cards, SQLite JSON parse) | 148 | 152 | 287 | 320 | 0 |
| `GET /api/analysis` (cached) | 1,334 | 17 | 42 | 53 | 0 |

### After Adding Cache + Mutation Invalidation on `GET /api/problems`
| Endpoint | Avg Req/sec | p50 (ms) | p95 (ms) | p99 (ms) | Errors |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `GET /healthz` | 1,346 | 12 | 64 | 78 | 0 |
| `GET /api/problems` (229 cards, cached) | **392** | **59** | **120** | **167** | **0** |
| `GET /api/analysis` (cached) | **1,414** | **18** | **31** | **38** | **0** |

**Key Takeaway:** Adding read-through caching with write invalidation raised `GET /api/problems` throughput **2.65×** (`148 -> 392 req/s`) and cut `p95` latency by **58%** (`287 ms -> 120 ms`) with zero errors. Notice `/api/problems` still serializes a 229-item JSON array (~30 KB) per response compared to `/api/analysis` (~1.5 KB at `1,414 req/s`, `p95 31 ms`), highlighting pagination as the next optimization at 10x deck size.

## How to Reproduce

```bash
node scripts/loadtest.mjs
```

Or with `k6` against any running server:

```bash
k6 run -e BASE_URL=http://127.0.0.1:5174 scripts/k6-loadtest.js
```

