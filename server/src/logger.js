import crypto from 'node:crypto';
import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  base: { service: 'haleeco-api' },
});

const MAX_SAMPLES = 2000;
const metrics = {
  startedAt: Date.now(),
  totalRequests: 0,
  errorCount: 0,
  statusBuckets: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
  latenciesMs: [],
  cacheHits: 0,
  cacheMisses: 0,
};

export function recordCacheHit() {
  metrics.cacheHits += 1;
}

export function recordCacheMiss() {
  metrics.cacheMisses += 1;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, idx)] * 100) / 100;
}

export function getMetricsSnapshot() {
  const sorted = [...metrics.latenciesMs].sort((a, b) => a - b);
  const totalCache = metrics.cacheHits + metrics.cacheMisses;
  return {
    uptimeSec: Math.round((Date.now() - metrics.startedAt) / 1000),
    totalRequests: metrics.totalRequests,
    errorCount: metrics.errorCount,
    errorRate:
      metrics.totalRequests > 0
        ? Math.round((metrics.errorCount / metrics.totalRequests) * 10000) / 10000
        : 0,
    statusBuckets: { ...metrics.statusBuckets },
    latencyMs: {
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
    },
    cache: {
      hits: metrics.cacheHits,
      misses: metrics.cacheMisses,
      hitRate: totalCache > 0 ? Math.round((metrics.cacheHits / totalCache) * 10000) / 10000 : 0,
    },
  };
}

export function requestLogger(req, res, next) {
  const requestId = req.get('x-request-id') || crypto.randomUUID();
  const start = process.hrtime.bigint();
  res.setHeader('x-request-id', requestId);

  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    metrics.totalRequests += 1;
    if (res.statusCode >= 500) metrics.errorCount += 1;
    const bucket = `${Math.floor(res.statusCode / 100)}xx`;
    if (Object.prototype.hasOwnProperty.call(metrics.statusBuckets, bucket)) {
      metrics.statusBuckets[bucket] += 1;
    }
    metrics.latenciesMs.push(ms);
    if (metrics.latenciesMs.length > MAX_SAMPLES) {
      metrics.latenciesMs.shift();
    }

    logger.info({
      requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      latencyMs: Math.round(ms * 100) / 100,
      userId: req.user?.id || null,
    });
  });

  next();
}
