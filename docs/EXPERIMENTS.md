# AI & ML Experiment Log

All experiments are reproducible via `server/src/eval/runQuizEval.js` (100-question DSA quiz dataset in `server/eval/quiz_eval_dataset.json`) and `server/src/eval/runMlEval.js` (`server/src/ml/retentionModel.js`).

## Summary Table

| ID | Track | Hypothesis / Change | Dataset | Baseline | Result | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AI-01** | Quiz Quality | Single-pass quiz MCQ generation (`generateQuizQuestion`) | 100-Q DSA eval benchmark | — | `86.0%` accurate (`14.0%` error rate, `3` structural defects) | Baseline established |
| **AI-02** | Quiz Quality | Add deterministic `validateQuizStructure` + independent 2nd-pass verifier (`verifyQuizQuestion`) | 100-Q DSA eval benchmark | `14.0%` error rate | **`98.0%` accurate (`2.0%` error rate)** — `12` defective candidates repaired (`-12.0 pp` error reduction) | **Shipped** in `generateVerifiedQuizQuestion` |
| **ML-01** | 7d Retention | Logistic Regression (`lr=0.35`, `epochs=400`, raw `[0..1]` scaled features) | 240 review events (192 train / 48 test) | Majority Acc `0.688` (AUC `0.500`), SM-2 Rule Acc `0.667` (AUC `0.703`, LogLoss `0.762`) | Acc `0.625`, F1 `0.308`, AUC `0.699`, LogLoss `0.583` | **Failed accuracy** — underfit due to unstandardized features |
| **ML-02** | 7d Retention | Z-score feature standardization on train split + `lr=0.25`, `epochs=1000`, `l2=0.01` | 240 review events (192 train / 48 test) | ML-01 Acc `0.625`, AUC `0.699`, SM-2 AUC `0.703` | **Acc `0.688`, F1 `0.444`, AUC `0.741`, LogLoss `0.588`** (beats both baselines on AUC & calibration) | **Shipped** in `retentionModel.js` |
| **SYS-01** | API Latency | Read-through cache (`problems:${userId}:*`) + write invalidation | `autocannon` 25 conn × 5s (229 problems) | `148 req/s`, `p95 = 287 ms` | **`392 req/s`, `p95 = 120 ms`** (`2.65×` throughput, `0` errors) | **Shipped** in `index.js` + `queue.js` |

## Commands to Re-run Evaluations

```bash
# 100-question AI quiz evaluation (offline CI benchmark)
node server/src/eval/runQuizEval.js

# Live Gemini API check on a subset (requires GEMINI_API_KEY in .env)
node server/src/eval/runQuizEval.js --live --limit=10

# 7-day retention Logistic Regression vs baselines
node server/src/eval/runMlEval.js

# Evaluate on your live user review_events table once >= 20 reviews exist
node server/src/eval/runMlEval.js --from-db
```
