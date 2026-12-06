# AI, ML & Systems Experiment Log

> [!IMPORTANT]
> **Measurement honesty note:** The offline quiz check (`runQuizEval.js --ci`) and the synthetic ML benchmark (`runMlEval.js`) are **deterministic engineering sanity checks**, not real-world LLM accuracy or live learner generalization benchmarks. Real-world claims require grading live Gemini outputs (`runRealQuizEval.js`) and running `--from-db` on `>= 200` real chronological user reviews.

## Summary Table

| ID | Track | Experiment / Change | Dataset | Baseline | Observed Result | Status / Scope |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AI-01 / AI-02** | Quiz Verifier (Offline Unit Check) | Deterministic `validateQuizStructure` + verifier flow on **synthetic injected defects** | 100 synthetic MCQ cases (`quiz_eval_dataset.json`, hand-injected defects) | 14% injected defect rate (`3` structural + `11` key defects) | Verifier logic catches structural defects (`3/3`) and recovers simulated defects in unit test | **Sanity check only** — *not* measured Gemini LLM accuracy (see Real Quiz Eval below) |
| **AI-REAL** | Quiz Quality (Live Gemini + Human Grading) | Compare single-pass `generateQuizQuestion` vs 2-step `generateVerifiedQuizQuestion` on real solved problems | 50 real solved problems, human-graded (`real_quiz_review.json`) | Single-pass Gemini error rate (TBD) | *Pending human-graded run* (`node server/src/eval/runRealQuizEval.js --generate --limit=50`) | Use `--report` after manual grading |
| **ML-01** | 7d Retention (Synthetic Sanity Check) | Logistic Regression (`lr=0.35`, `epochs=400`, unstandardized `[0..1]` features) | 240 **synthetic** events (`buildSyntheticReviewDataset`, `192` train / `48` test from known logit formula) | Majority Acc `0.688` (AUC `0.500`), SM-2 Rule Acc `0.667` (AUC `0.703`) | Acc `0.625`, F1 `0.308`, AUC `0.699`, LogLoss `0.583` | **Synthetic sanity check** — underfit before Z-score scaling |
| **ML-02** | 7d Retention (Synthetic Sanity Check) | Z-score feature standardization on train split + `lr=0.25`, `epochs=1000`, `l2=0.01` | 240 **synthetic** events (`192` train / `48` test; small 48-row test split) | ML-01 synthetic AUC `0.699` | Synthetic Acc `0.688`, AUC `0.741`, LogLoss `0.588` | **Training-code sanity check only** — recovers planted synthetic signal; not proof of real-user gain |
| **ML-REAL** | 7d Retention (Live User Reviews) | Chronological train/test split (earlier 80% -> later 20%) on real `review_events` | Real Postgres/SQLite user reviews (`>= 200` recommended) | Majority + SM-2 Rule baselines | *Pending `>= 200` real user reviews* | Run `node server/src/eval/runMlEval.js --from-db` |
| **SYS-01** | API Latency (Local Benchmark) | Read-through Redis cache (`problems:${userId}:*`) + write invalidation | Local `autocannon` 25 conn × 5s (229 problems) | `148 req/s`, `p95 = 287 ms` | **`392 req/s`, `p95 = 120 ms`** (`2.65×` throughput, `0` errors) | Local benchmark (see [LOAD_TEST.md](LOAD_TEST.md)) |

## Commands

```bash
# 1. Offline verifier unit check (CI sanity test with injected defects — NOT LLM accuracy)
node server/src/eval/runQuizEval.js --ci

# 2. Real human-graded Gemini quiz evaluation (recommended: 50 problems)
node server/src/eval/runRealQuizEval.js --generate --limit=50
# -> Open server/eval/real_quiz_review.json and grade singlePassCorrect & verifiedCorrect (true/false)
node server/src/eval/runRealQuizEval.js --report

# 3. Synthetic ML training-loop sanity check (verifies optimization recovers a known signal)
node server/src/eval/runMlEval.js --ci

# 4. Real-user chronological evaluation (once >= 20 real reviews exist; >= 200 recommended)
node server/src/eval/runMlEval.js --from-db
```
