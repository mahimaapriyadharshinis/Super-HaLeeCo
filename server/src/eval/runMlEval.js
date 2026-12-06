import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { trainLogisticRegression } from '../ml/retentionModel.js';
import * as store from '../store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.join(__dirname, '..', '..', '..', '.env') });
}

// Deterministic pseudo-random generator for reproducible benchmark evaluation
function mulberry32(seed) {
  let a = seed;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSyntheticReviewDataset(count = 240, seed = 42) {
  const rand = mulberry32(seed);
  const difficulties = ['Easy', 'Medium', 'Hard'];
  const events = [];

  for (let i = 0; i < count; i++) {
    const repsBefore = Math.floor(rand() * 7);
    const intervalBefore = repsBefore === 0 ? 0 : Math.min(30, Math.round(Math.pow(2.1, repsBefore)));
    const easeBefore = Math.round((1.5 + rand() * 1.3) * 100) / 100;
    const daysSinceLast = Math.floor(rand() * 21);
    const pastAccuracy = Math.round((0.25 + rand() * 0.72) * 100) / 100;
    const difficulty = difficulties[Math.floor(rand() * difficulties.length)];
    const hintUsed = rand() < 0.28;

    const diffPenalty = difficulty === 'Hard' ? -1.1 : difficulty === 'Medium' ? -0.35 : 0.35;
    const logit =
      -0.4 +
      0.42 * repsBefore -
      0.16 * daysSinceLast +
      1.9 * (pastAccuracy - 0.5) +
      0.55 * (easeBefore - 2.2) +
      diffPenalty +
      (hintUsed ? 0.45 : 0);
    const prob = 1 / (1 + Math.exp(-logit));
    const correct = rand() < prob;

    events.push({
      id: `ml-${i}`,
      slug: `prob-${i % 30}`,
      topic: 'DSA',
      difficulty,
      correct,
      hintUsed,
      repsBefore,
      intervalBefore,
      easeBefore,
      daysSinceLast,
      pastAccuracy,
      reviewedAt: 1700000000 + i * 3600,
    });
  }

  return events;
}

export async function runMlEvaluation({ fromDb = false, userId = store.DEFAULT_USER_ID } = {}) {
  if (fromDb) {
    const real = await store.listReviewEvents(userId);
    if (real.length < 20) {
      return {
        source: 'user-review-events',
        trained: false,
        sampleCount: real.length,
        statisticallyReliable: false,
        reason: `Need at least 20 real review events to run --from-db evaluation (>= 200 recommended; currently ${real.length}).`,
      };
    }
    const result = trainLogisticRegression(real);
    const auc = result.metrics?.rocAuc ?? 0;
    const sm2Auc = result.baselines?.sm2Heuristic?.rocAuc ?? 0;
    return {
      source: 'user-review-events',
      statisticallyReliable: real.length >= 200,
      beatsSm2OnAuc: auc > sm2Auc,
      note:
        real.length < 200
          ? 'Sample size is under 200 reviews — holdout metrics are noisy and should not be treated as conclusive.'
          : auc > sm2Auc
            ? 'Model outperformed SM-2 rule baseline on chronological holdout.'
            : 'Model did not beat SM-2 rule baseline on chronological holdout.',
      ...result,
    };
  }

  const events = buildSyntheticReviewDataset(240, 42);
  const result = trainLogisticRegression(events);
  return {
    source: 'synthetic-sanity-check',
    note: 'Synthetic sanity check only (hardcoded logit data) — verifies training recovers a known signal, not real user generalization.',
    ...result,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fromDb = process.argv.includes('--from-db');
  const userArg = process.argv.find((a) => a.startsWith('--user='));
  const userId = userArg ? userArg.split('=')[1] : store.DEFAULT_USER_ID;
  const report = await runMlEvaluation({ fromDb, userId });
  console.log(JSON.stringify(report, null, 2));
  if (!report.trained) process.exitCode = 1;
}
