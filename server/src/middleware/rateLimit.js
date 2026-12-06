import { getRedisClient, isRedisConfigured } from '../cache.js';

const memBuckets = new Map();

export function createRateLimiter({
  name = 'api',
  windowMs = 60_000,
  max = 120,
  keyFn = (req) => req.user?.id || req.ip || 'anon',
  message = 'Too many requests — please slow down and try again shortly.',
} = {}) {
  return async function rateLimitMiddleware(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === 'true') return next();
    const id = keyFn(req);
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    const bucketKey = `rl:${name}:${id}`;

    let count = 0;
    let ttlSec = windowSec;

    if (isRedisConfigured()) {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        try {
          count = await redis.incr(bucketKey);
          if (count === 1) {
            await redis.expire(bucketKey, windowSec);
          } else {
            const remainingTtl = await redis.ttl(bucketKey);
            if (remainingTtl > 0) ttlSec = remainingTtl;
          }
        } catch {
          count = 0;
        }
      }
    }

    if (count === 0) {
      const now = Date.now();
      let entry = memBuckets.get(bucketKey);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
      }
      entry.count += 1;
      memBuckets.set(bucketKey, entry);
      if (memBuckets.size > 5000) {
        const first = memBuckets.keys().next().value;
        if (first) memBuckets.delete(first);
      }
      count = entry.count;
      ttlSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    }

    const remaining = Math.max(0, max - count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (count > max) {
      res.setHeader('Retry-After', String(ttlSec));
      return res.status(429).json({ error: message });
    }

    next();
  };
}
