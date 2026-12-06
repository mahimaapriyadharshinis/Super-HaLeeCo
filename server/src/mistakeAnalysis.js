/**
 * Aggregates quiz review_events to discover recurring mistake patterns per
 * (topic, errorCategory) and evaluate whether hints improve accuracy.
 */
export function analyzeMistakes(events = []) {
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
  };
}
