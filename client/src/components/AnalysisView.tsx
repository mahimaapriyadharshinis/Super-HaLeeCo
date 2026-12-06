import { useEffect, useState } from 'react';
import {
  fetchAnalysis,
  fetchMistakeAnalysis,
  fetchRetentionModel,
  type MistakeAnalysis,
  type RetentionModelResponse,
  type TopicAnalysis,
} from '../api';
import PixelLoader from './PixelLoader';

export default function AnalysisView() {
  const [data, setData] = useState<TopicAnalysis | null>(null);
  const [mistakes, setMistakes] = useState<MistakeAnalysis | null>(null);
  const [retention, setRetention] = useState<RetentionModelResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchAnalysis()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load analysis');
      });

    fetchMistakeAnalysis?.()
      ?.then((res) => {
        if (!cancelled) setMistakes(res);
      })
      .catch(() => {});

    fetchRetentionModel?.()
      ?.then((res) => {
        if (!cancelled) setRetention(res);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <div className="analysis-view pixel-panel analysis-loading">{error}</div>;
  }

  if (!data) {
    return (
      <div className="analysis-view pixel-panel analysis-loading">
        <PixelLoader label="LOADING.." />
      </div>
    );
  }

  const maxCount = Math.max(1, ...data.importantTopics.map((t) => t.count));
  const unsolvedCount = data.importantTopics.filter((t) => t.count === 0).length;

  return (
    <div className="analysis-view pixel-panel" tabIndex={0}>
      <div className="analysis-header">
        <h2>TOPIC ANALYSIS</h2>
        <span className="analysis-summary">
          {data.totalSolved} solved &middot; {unsolvedCount} core topics untouched
        </span>
      </div>

      <div className="analysis-bars">
        {data.importantTopics.map((t) => (
          <div key={t.slug} className={`analysis-row ${t.count === 0 ? 'unsolved' : ''}`}>
            <span className="analysis-label">{t.name}</span>
            <div className="analysis-bar-track">
              <div
                className="analysis-bar-fill"
                style={{ width: `${t.count === 0 ? 0 : Math.max(3, (t.count / maxCount) * 100)}%` }}
              />
            </div>
            <span className="analysis-count">{t.count}</span>
          </div>
        ))}
      </div>

      {mistakes && mistakes.totalReviews > 0 && (
        <div className="analysis-subcard">
          <h3 className="analysis-subheading">Mistake Patterns &amp; Hint Impact</h3>
          <div className="analysis-summary">
            {mistakes.totalReviews} quiz reviews &middot;{' '}
            {mistakes.overallAccuracy !== null
              ? `${Math.round(mistakes.overallAccuracy * 100)}% accuracy`
              : '—'}
            {mistakes.hintEvaluation.delta !== null && (
              <>
                {' '}
                &middot; Hint impact:{' '}
                {mistakes.hintEvaluation.delta >= 0 ? '+' : ''}
                {Math.round(mistakes.hintEvaluation.delta * 100)}%
              </>
            )}
          </div>
          {mistakes.patterns.length > 0 ? (
            <ul className="mistake-list">
              {mistakes.patterns.map((p) => (
                <li key={`${p.topic}-${p.errorCategory}`}>{p.summary}</li>
              ))}
            </ul>
          ) : (
            <div className="analysis-summary">No recurring mistake patterns detected yet.</div>
          )}
        </div>
      )}

      {mistakes && mistakes.codingAttempts && mistakes.codingAttempts.totalAttempts > 0 && (
        <div className="analysis-subcard">
          <h3 className="analysis-subheading">Coding Attempts &amp; Struggle Score</h3>
          <div className="analysis-summary">
            {mistakes.codingAttempts.totalAttempts} submissions &middot;{' '}
            {mistakes.codingAttempts.failedAttempts} failed (
            {mistakes.codingAttempts.acceptRate !== null
              ? `${Math.round(mistakes.codingAttempts.acceptRate * 100)}% accepted`
              : '—'}
            )
          </div>
          {mistakes.codingAttempts.topStruggledProblems.length > 0 ? (
            <ul className="mistake-list">
              {mistakes.codingAttempts.topStruggledProblems.slice(0, 5).map((p) => (
                <li key={p.slug}>
                  {p.title}: {p.failedAttempts}/{p.totalAttempts} failed (mostly {p.topStatus})
                </li>
              ))}
            </ul>
          ) : (
            <div className="analysis-summary">No failed attempts recorded yet.</div>
          )}
        </div>
      )}

      {retention && (
        <div className="analysis-subcard">
          <h3 className="analysis-subheading">7-Day Retention Predictor (Logistic Regression)</h3>
          {retention.model.trained && retention.model.metrics ? (
            <>
              <div className="analysis-summary">
                Trained on {retention.model.sampleCount} reviews &middot; Test Acc{' '}
                {Math.round(retention.model.metrics.accuracy * 100)}% (AUC{' '}
                {retention.model.metrics.rocAuc}) vs Majority Baseline{' '}
                {Math.round((retention.model.baselines?.majority.accuracy || 0) * 100)}%
              </div>
              {retention.cardPredictions.length > 0 && (
                <div className="tag-row analysis-all-tags">
                  {retention.cardPredictions.slice(0, 8).map((c) => (
                    <span key={c.slug} className="tag-chip">
                      {c.title}: {c.recallProb7d !== null ? `${Math.round(c.recallProb7d * 100)}%` : '—'}
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="analysis-summary">{retention.model.reason}</div>
          )}
        </div>
      )}

      {data.allTags.length > 0 && (
        <>
          <h3 className="analysis-subheading">Everything you've touched</h3>
          <div className="tag-row analysis-all-tags">
            {data.allTags.map((t) => (
              <span key={t.name} className="tag-chip">
                {t.name} ({t.count})
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
