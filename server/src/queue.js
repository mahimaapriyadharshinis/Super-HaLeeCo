import crypto from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import * as store from './store.js';
import { encryptSecret, decryptSecret } from './auth.js';
import { runSync } from './sync.js';
import { getOrGenerateQuiz } from './daily.js';
import { cacheInvalidatePrefix } from './cache.js';
import { logger } from './logger.js';

const QUEUE_NAME = 'haleeco-jobs';
let bullQueue = null;
let bullWorker = null;

export function encryptJobPayload(payload = {}) {
  if (!payload || typeof payload !== 'object') return {};
  const out = { ...payload };
  if (typeof out.apiKey === 'string' && out.apiKey) {
    out.apiKey = encryptSecret(out.apiKey);
  }
  if (out.credentials && typeof out.credentials === 'object') {
    out.credentials = {
      session: out.credentials.session ? encryptSecret(out.credentials.session) : undefined,
      csrfToken: out.credentials.csrfToken ? encryptSecret(out.credentials.csrfToken) : undefined,
    };
  }
  return out;
}

export function decryptJobPayload(payload = {}) {
  if (!payload || typeof payload !== 'object') return {};
  const out = { ...payload };
  if (typeof out.apiKey === 'string' && out.apiKey) {
    out.apiKey = decryptSecret(out.apiKey) || undefined;
  }
  if (out.credentials && typeof out.credentials === 'object') {
    const session = out.credentials.session ? decryptSecret(out.credentials.session) : null;
    const csrfToken = out.credentials.csrfToken ? decryptSecret(out.credentials.csrfToken) : null;
    out.credentials = session && csrfToken ? { session, csrfToken } : undefined;
  }
  return out;
}

async function processJobPayload({ jobId, type, userId, payload }) {
  const resolved = decryptJobPayload(payload);
  await store.updateJobRecord(jobId, {
    status: 'active',
    progress: 5,
    message: type === 'sync-submissions' ? 'Connecting to LeetCode…' : 'Generating verified quiz…',
  });

  if (type === 'sync-submissions') {
    let credentials = resolved.credentials;
    if (!credentials && userId) {
      const user = await store.findUserById(userId);
      if (user?.leetcodeSession && user?.leetcodeCsrfToken) {
        credentials = { session: user.leetcodeSession, csrfToken: user.leetcodeCsrfToken };
      }
    }
    const summary = await runSync({
      userId,
      credentials,
      knownSubmissions: resolved.knownSubmissions,
      excludeSlugs: resolved.excludeSlugs,
      batchLimit: resolved.batchLimit ?? Infinity,
      persist: resolved.persist ?? true,
      onProgress: (p) => {
        const pct =
          p.phase === 'detail' && p.total > 0
            ? Math.min(95, Math.max(10, Math.round((p.index / p.total) * 100)))
            : 10;
        const msg =
          p.phase === 'listing'
            ? `Scanning submissions (page ${p.pagesFetched}, ${p.foundSoFar} accepted)…`
            : `[${p.index}/${p.total}] ${p.skipped ? 'up to date' : 'synced'}: ${p.slug}`;
        store.updateJobRecord(jobId, { progress: pct, message: msg }).catch(() => {});
      },
    });
    await cacheInvalidatePrefix(`analysis:${userId}`);
    await cacheInvalidatePrefix(`problems:${userId}`);
    await store.updateJobRecord(jobId, {
      status: 'completed',
      progress: 100,
      message: `Synced ${summary.updated} problems (${summary.totalAccepted} total accepted).`,
      result: summary,
    });
    return summary;
  }

  if (type === 'generate-quiz') {
    const quiz = await getOrGenerateQuiz(resolved.apiKey, userId, (pct, title) => {
      store
        .updateJobRecord(jobId, {
          progress: Math.min(95, Math.max(10, pct)),
          message: `Generating & verifying question for ${title}…`,
        })
        .catch(() => {});
    });
    await store.updateJobRecord(jobId, {
      status: 'completed',
      progress: 100,
      message: `Generated ${quiz.length} verified quiz questions.`,
      result: { quiz },
    });
    return { quiz };
  }

  throw new Error(`Unknown job type: ${type}`);
}

export function initQueueWorker() {
  if (!process.env.REDIS_URL?.trim()) return false;
  if (bullQueue && bullWorker) return true;

  const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
  bullQueue = new Queue(QUEUE_NAME, { connection });
  bullWorker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const { jobId, type, userId, payload } = job.data;
      return processJobPayload({ jobId, type, userId, payload });
    },
    { connection, concurrency: 3 }
  );

  bullWorker.on('failed', (job, err) => {
    const jobId = job?.data?.jobId;
    if (jobId) {
      store
        .updateJobRecord(jobId, {
          status: 'failed',
          error: err?.message || 'Job failed',
          message: err?.message || 'Job failed',
        })
        .catch(() => {});
    }
    logger.warn({ jobId, err: err?.message }, 'BullMQ worker job failed');
  });

  return true;
}

export async function enqueueJob(type, userId, payload = {}) {
  const jobId = crypto.randomUUID();
  await store.saveJobRecord({
    id: jobId,
    userId,
    type,
    status: 'queued',
    progress: 0,
    message: 'Queued in background worker…',
  });

  const encryptedPayload = encryptJobPayload(payload);

  if (process.env.REDIS_URL?.trim()) {
    try {
      initQueueWorker();
      await bullQueue.add(
        type,
        { jobId, type, userId, payload: encryptedPayload },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 100 },
        }
      );
      return { jobId, status: 'queued', backend: 'bullmq-redis' };
    } catch (err) {
      logger.warn({ err: err.message }, 'BullMQ enqueue failed; running in-process fallback');
    }
  }

  // Zero-config in-process async runner when Redis isn't provisioned
  setImmediate(async () => {
    try {
      await processJobPayload({ jobId, type, userId, payload: encryptedPayload });
    } catch (err) {
      await store.updateJobRecord(jobId, {
        status: 'failed',
        error: err?.message || 'Job failed',
        message: err?.message || 'Job failed',
      });
    }
  });

  return { jobId, status: 'queued', backend: 'in-process' };
}

export async function getQueueMetrics() {
  if (!bullQueue) return { backend: 'in-process', waiting: 0, active: 0 };
  try {
    const counts = await bullQueue.getJobCounts('waiting', 'active', 'failed', 'completed');
    return { backend: 'bullmq-redis', ...counts };
  } catch {
    return { backend: 'bullmq-redis', unavailable: true };
  }
}
