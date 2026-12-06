/**
 * Aggregates quiz review_events AND real coding submission_attempts to discover
 * recurring mistake patterns, hint impact, and per-problem struggle scores.
 */
export function summarizeCodingAttempts(attempts = [], problems = []) {
  const byProblem = new Map(problems.map((p) => [p.slug, p]));
  const statusMap = new Map();
  const slugMap = new Map();
  const topicMap = new Map();

  let failedAttempts = 0;
  for (const a of attempts) {
    const status = a.status || (a.accepted ? 'Accepted' : 'Wrong Answer');
    if (!a.accepted) {
      failedAttempts += 1;
      statusMap.set(status, (statusMap.get(status) || 0) + 1);
    }

    const pEntry = slugMap.get(a.slug) || { slug: a.slug, total: 0, failed: 0, statuses: new Map() };
    pEntry.total += 1;
    if (!a.accepted) {
      pEntry.failed += 1;
      pEntry.statuses.set(status, (pEntry.statuses.get(status) || 0) + 1);
    }
    slugMap.set(a.slug, pEntry);

    const prob = byProblem.get(a.slug);
    for (const tag of prob?.tags || []) {
      const tEntry = topicMap.get(tag) || { topic: tag, total: 0, failed: 0 };
      tEntry.total += 1;
      if (!a.accepted) tEntry.failed += 1;
      topicMap.set(tag, tEntry);
    }
  }

  const totalAttempts = attempts.length;
  const topStruggledProblems = [...slugMap.values()]
    .filter((p) => p.failed > 0)
    .map((p) => {
      const topStatus = [...p.statuses.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Wrong Answer';
      const prob = byProblem.get(p.slug);
      return {
        slug: p.slug,
        title: prob?.title || p.slug,
        totalAttempts: p.total,
        failedAttempts: p.failed,
        failRate: Math.round((p.failed / p.total) * 1000) / 1000,
        topStatus,
        struggleScore: Math.round((p.failed * (1 + p.failed / p.total)) * 100) / 100,
      };
    })
    .sort((a, b) => b.struggleScore - a.struggleScore)
    .slice(0, 8);

  const struggleByTopic = [...topicMap.values()]
    .filter((t) => t.failed > 0)
    .map((t) => ({
      ...t,
      failRate: Math.round((t.failed / t.total) * 1000) / 1000,
    }))
    .sort((a, b) => b.failed - a.failed || b.failRate - a.failRate)
    .slice(0, 8);

  return {
    totalAttempts,
    failedAttempts,
    acceptRate:
      totalAttempts > 0 ? Math.round(((totalAttempts - failedAttempts) / totalAttempts) * 1000) / 1000 : null,
    byStatus: [...statusMap.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count),
    topStruggledProblems,
    struggleByTopic,
  };
}

export function analyzeMistakes(events = [], attempts = [], problems = []) {
  const totalReviews = events.length;
  const totalWrong = events.filter((e) => !e.correct).length;

  const bucketMap = new Map();
  const topicMap = new Map();
  const categoryMap = new Map();

  let withHintTotal = 0;
  let withHintCorrect = 0;
  let noHintTotal = 0;
  let noHintCorrect = 0;

  for (const ev of events) {
    const topic = ev.topic || 'Untagged';
    const cat = ev.correct ? 'none' : ev.errorCategory || 'general';

    if (ev.hintUsed) {
      withHintTotal += 1;
      if (ev.correct) withHintCorrect += 1;
    } else {
      noHintTotal += 1;
      if (ev.correct) noHintCorrect += 1;
    }

    const tStat = topicMap.get(topic) || { topic, total: 0, wrong: 0, accuracy: 1 };
    tStat.total += 1;
    if (!ev.correct) tStat.wrong += 1;
    tStat.accuracy = Math.round(((tStat.total - tStat.wrong) / tStat.total) * 1000) / 1000;
    topicMap.set(topic, tStat);

    if (!ev.correct) {
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + 1);
      const key = `${topic}:::${cat}`;
      const b = bucketMap.get(key) || { topic, errorCategory: cat, missed: 0, topicTotal: 0 };
      b.missed += 1;
      bucketMap.set(key, b);
    }
  }

  const patterns = [...bucketMap.values()]
    .map((b) => {
      const topicTotal = topicMap.get(b.topic)?.total || b.missed;
      const missRate = Math.round((b.missed / topicTotal) * 1000) / 1000;
      return {
        topic: b.topic,
        errorCategory: b.errorCategory,
        missed: b.missed,
        topicTotal,
        missRate,
        summary: `You miss ${Math.round(missRate * 100)}% of ${b.errorCategory} questions in ${b.topic} (${b.missed}/${topicTotal}).`,
      };
    })
    .sort((a, b) => b.missed - a.missed || b.missRate - a.missRate)
    .slice(0, 8);

  const hintStats = {
    withHintTotal,
    withHintAccuracy: withHintTotal > 0 ? Math.round((withHintCorrect / withHintTotal) * 1000) / 1000 : null,
    noHintTotal,
    noHintAccuracy: noHintTotal > 0 ? Math.round((noHintCorrect / noHintTotal) * 1000) / 1000 : null,
    delta:
      withHintTotal > 0 && noHintTotal > 0
        ? Math.round((withHintCorrect / withHintTotal - noHintCorrect / noHintTotal) * 1000) / 1000
        : null,
  };

  return {
    totalReviews,
    totalWrong,
    overallAccuracy:
      totalReviews > 0 ? Math.round(((totalReviews - totalWrong) / totalReviews) * 1000) / 1000 : null,
    patterns,
    byCategory: [...categoryMap.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    byTopic: [...topicMap.values()].sort((a, b) => a.accuracy - b.accuracy || b.total - a.total),
    hintEvaluation: hintStats,
    codingAttempts: summarizeCodingAttempts(attempts, problems),
  };
}
