/**
 * Pure-JS L2-regularized Logistic Regression model trained on per-user review
 * history to predict: "Will I remember this card on a review within 7 days?"
 * Compares directly against a baseline (majority class + simple SM-2 interval rule).
 */

const DIFFICULTY_SCORE = { Easy: 0, Medium: 0.5, Hard: 1.0 };

export const FEATURE_NAMES = [
  'repsBefore',
  'intervalBefore',
  'easeBefore',
  'daysSinceLast',
  'pastAccuracy',
  'difficultyScore',
  'hintUsed',
];

export function extractFeatures(event) {
  const diff = DIFFICULTY_SCORE[event.difficulty] ?? 0.5;
  return [
    Math.min(10, Number(event.repsBefore || 0)) / 10,
    Math.min(30, Number(event.intervalBefore || 0)) / 30,
    Math.max(0, Number(event.easeBefore ?? 2.5) - 1.3) / 1.7,
    Math.min(30, Number(event.daysSinceLast || 0)) / 30,
    Number(event.pastAccuracy ?? 0.5),
    diff,
    event.hintUsed ? 1 : 0,
  ];
}

function sigmoid(z) {
  if (z > 35) return 1 - 1e-15;
  if (z < -35) return 1e-15;
  return 1 / (1 + Math.exp(-z));
}

function dot(w, x) {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * x[i];
  return s;
}

export function computeBinaryMetrics(yTrue, yProb, threshold = 0.5) {
  const n = yTrue.length;
  if (n === 0) {
    return { count: 0, accuracy: 0, precision: 0, recall: 0, f1: 0, logLoss: 0, rocAuc: 0.5 };
  }
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let lossSum = 0;

  for (let i = 0; i < n; i++) {
    const y = yTrue[i];
    const p = Math.min(1 - 1e-12, Math.max(1e-12, yProb[i]));
    lossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    const pred = p >= threshold ? 1 : 0;
    if (pred === 1 && y === 1) tp++;
    else if (pred === 1 && y === 0) fp++;
    else if (pred === 0 && y === 1) fn++;
    else tn++;
  }

  const accuracy = (tp + tn) / n;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // Mann-Whitney U ROC-AUC across all (positive, negative) pairs
  const pos = [];
  const neg = [];
  for (let i = 0; i < n; i++) {
    if (yTrue[i] === 1) pos.push(yProb[i]);
    else neg.push(yProb[i]);
  }
  let rocAuc = 0.5;
  if (pos.length > 0 && neg.length > 0) {
    let wins = 0;
    for (const pp of pos) {
      for (const np of neg) {
        if (pp > np) wins += 1;
        else if (pp === np) wins += 0.5;
      }
    }
    rocAuc = wins / (pos.length * neg.length);
  }

  return {
    count: n,
    accuracy: Math.round(accuracy * 1000) / 1000,
    precision: Math.round(precision * 1000) / 1000,
    recall: Math.round(recall * 1000) / 1000,
    f1: Math.round(f1 * 1000) / 1000,
    logLoss: Math.round((lossSum / n) * 1000) / 1000,
    rocAuc: Math.round(rocAuc * 1000) / 1000,
  };
}

export function trainLogisticRegression(events, { lr = 0.25, epochs = 1000, l2 = 0.01 } = {}) {
  if (!Array.isArray(events) || events.length < 10) {
    return {
      trained: false,
      reason: `Need at least 10 review events to train (currently ${events?.length || 0}).`,
      sampleCount: events?.length || 0,
    };
  }

  const chronological = [...events].sort(
    (a, b) => Number(a.reviewedAt || 0) - Number(b.reviewedAt || 0)
  );
  const rawRows = chronological.map((ev) => ({
    x: extractFeatures(ev),
    y: ev.correct ? 1 : 0,
    intervalBefore: Number(ev.intervalBefore || 0),
  }));

  const splitIdx = Math.max(6, Math.floor(rawRows.length * 0.8));
  const rawTrain = rawRows.slice(0, splitIdx);
  const rawTest = rawRows.slice(splitIdx);

  const dim = FEATURE_NAMES.length;
  const means = new Array(dim).fill(0);
  const stds = new Array(dim).fill(1);
  for (const r of rawTrain) {
    for (let j = 0; j < dim; j++) means[j] += r.x[j] / rawTrain.length;
  }
  for (let j = 0; j < dim; j++) {
    let varSum = 0;
    for (const r of rawTrain) varSum += (r.x[j] - means[j]) ** 2;
    stds[j] = Math.sqrt(varSum / rawTrain.length) || 1;
  }

  const standardize = (vec) => vec.map((v, j) => (v - means[j]) / stds[j]);
  const train = rawTrain.map((r) => ({ ...r, x: standardize(r.x) }));
  const evalSet = (rawTest.length >= 2 ? rawTest : rawTrain).map((r) => ({
    ...r,
    x: standardize(r.x),
  }));

  const weights = new Array(dim).fill(0);
  let bias = 0;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = new Array(dim).fill(0);
    let gradB = 0;

    for (const row of train) {
      const p = sigmoid(dot(weights, row.x) + bias);
      const err = p - row.y;
      gradB += err;
      for (let j = 0; j < dim; j++) {
        gradW[j] += err * row.x[j];
      }
    }

    const invN = 1 / train.length;
    bias -= lr * gradB * invN;
    for (let j = 0; j < dim; j++) {
      weights[j] -= lr * (gradW[j] * invN + l2 * weights[j]);
    }
  }

  const yTrue = evalSet.map((r) => r.y);
  const yProb = evalSet.map((r) => sigmoid(dot(weights, r.x) + bias));

  // Baseline 1: majority class from training split
  const trainPosRate = train.filter((r) => r.y === 1).length / train.length;
  const majorityProb = trainPosRate >= 0.5 ? Math.max(0.51, trainPosRate) : Math.min(0.49, trainPosRate);
  const majorityBaseline = computeBinaryMetrics(
    yTrue,
    yTrue.map(() => majorityProb)
  );

  // Baseline 2: naive SM-2 interval rule (interval >= 6 => likely remember, else low)
  const sm2RuleProbs = evalSet.map((r) => (r.intervalBefore >= 6 ? 0.8 : 0.4));
  const sm2Baseline = computeBinaryMetrics(yTrue, sm2RuleProbs);

  const modelMetrics = computeBinaryMetrics(yTrue, yProb);

  return {
    trained: true,
    splitStrategy: 'chronological-80-20',
    sampleCount: rawRows.length,
    trainCount: train.length,
    testCount: evalSet.length,
    means: means.map((m) => Math.round(m * 1000) / 1000),
    stds: stds.map((s) => Math.round(s * 1000) / 1000),
    weights: Object.fromEntries(FEATURE_NAMES.map((name, idx) => [name, Math.round(weights[idx] * 1000) / 1000])),
    bias: Math.round(bias * 1000) / 1000,
    metrics: modelMetrics,
    baselines: {
      majority: majorityBaseline,
      sm2Heuristic: sm2Baseline,
    },
  };
}

export function predictRetentionProbability(trainedModel, sampleEvent) {
  if (!trainedModel?.trained) return null;
  const raw = extractFeatures(sampleEvent);
  const standardized = raw.map((v, j) => {
    const mean = trainedModel.means?.[j] ?? 0;
    const std = trainedModel.stds?.[j] || 1;
    return (v - mean) / std;
  });
  const w = FEATURE_NAMES.map((name) => trainedModel.weights[name] ?? 0);
  return Math.round(sigmoid(dot(w, standardized) + trainedModel.bias) * 1000) / 1000;
}
