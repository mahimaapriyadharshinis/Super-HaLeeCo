import Redis from 'ioredis';
import { logger, recordCacheHit, recordCacheMiss } from './logger.js';

let redisClient = null;
let redisHealthy = false;
const memoryCache = new Map();

export function isRedisConfigured() {
  return Boolean(process.env.REDIS_URL?.trim());
}

export function getRedisClient() {
  if (!isRedisConfigured()) return null;
  if (!redisClient) {
    redisClient = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
    redisClient.on('ready', () => {
      redisHealthy = true;
    });
    redisClient.on('error', (err) => {
      redisHealthy = false;
      logger.warn({ err: err.message }, 'Redis error — falling back to in-memory cache');
    });
    redisClient.connect().catch(() => {
      redisHealthy = false;
    });
  }
  return redisClient;
}

export async function pingRedis() {
  if (!isRedisConfigured()) return { configured: false, ok: false };
  const client = getRedisClient();
  try {
    const res = await client.ping();
    redisHealthy = res === 'PONG';
    return { configured: true, ok: redisHealthy };
  } catch (err) {
    return { configured: true, ok: false, error: err.message };
  }
}

export async function cacheGet(key) {
  if (isRedisConfigured()) {
    const client = getRedisClient();
    if (redisHealthy) {
      try {
        const raw = await client.get(key);
        if (raw !== null) {
          recordCacheHit();
          return JSON.parse(raw);
        }
        recordCacheMiss();
        return null;
      } catch {
        // Fall through to in-memory cache
      }
    }
  }

  const entry = memoryCache.get(key);
  if (!entry || (entry.expiresAt && entry.expiresAt < Date.now())) {
    if (entry) memoryCache.delete(key);
    recordCacheMiss();
    return null;
  }
  recordCacheHit();
  return entry.value;
}

export async function cacheSet(key, value, ttlSec = 300) {
  const expiresAt = ttlSec > 0 ? Date.now() + ttlSec * 1000 : 0;
  memoryCache.set(key, { value, expiresAt });
  if (memoryCache.size > 2000) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }

  if (isRedisConfigured()) {
    const client = getRedisClient();
    if (redisHealthy) {
      try {
        await client.set(key, JSON.stringify(value), 'EX', Math.max(1, ttlSec));
      } catch {
        // Ignore Redis write error; memory fallback updated
      }
    }
  }
}

export async function cacheDel(key) {
  memoryCache.delete(key);
  if (isRedisConfigured()) {
    const client = getRedisClient();
    if (redisHealthy) {
      try {
        await client.del(key);
      } catch {
        // Ignore
      }
    }
  }
}

export async function cacheInvalidatePrefix(prefix) {
  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) memoryCache.delete(k);
  }
  if (isRedisConfigured()) {
    const client = getRedisClient();
    if (redisHealthy) {
      try {
        let cursor = '0';
        do {
          const [nextCursor, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
          cursor = String(nextCursor);
          if (Array.isArray(keys) && keys.length > 0) {
            await client.del(keys);
          }
        } while (cursor !== '0');
      } catch {
        // Ignore
      }
    }
  }
}
