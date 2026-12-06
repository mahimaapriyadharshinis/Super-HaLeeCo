import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire('c:\\Python projects\\leetcodefcs\\server\\package.json');
const autocannon = require('autocannon');

const port = 5199;
const baseUrl = `http://127.0.0.1:${port}`;
const tmpDb = path.join(os.tmpdir(), `haleeco-load-${Date.now()}.db`);

// Seed from flashcards.db if present so /api/problems & /api/analysis reflect real deck size
const srcDb = path.join(process.cwd(), 'server', 'flashcards.db');
if (fs.existsSync(srcDb)) {
  fs.copyFileSync(srcDb, tmpDb);
}

const server = spawn('node', ['server/src/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    HALEECO_DB_PATH: tmpDb,
    DISABLE_RATE_LIMIT: 'true',
    LOG_LEVEL: 'error',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server failed to start within timeout');
}

function runSuite(title, opts) {
  return new Promise((resolve, reject) => {
    const inst = autocannon({ duration: 5, connections: 25, ...opts }, (err, result) => {
      if (err) return reject(err);
      resolve({
        title,
        requestsPerSecAvg: Math.round(result.requests.average),
        requestsTotal: result.requests.total,
        latencyMs: {
          p50: result.latency.p50,
          p95: result.latency.p97_5 ?? result.latency.p90,
          p99: result.latency.p99,
          max: result.latency.max,
        },
        errors: result.errors + result.timeouts,
        non2xx: result.non2xx,
      });
    });
    autocannon.track(inst, { renderProgressBar: false, renderResultsTable: false });
  });
}

try {
  await waitReady();
  const s1 = await runSuite('GET /healthz', { url: `${baseUrl}/healthz` });
  const s2 = await runSuite('GET /api/problems (229 cards SQLite)', { url: `${baseUrl}/api/problems` });
  const s3 = await runSuite('GET /api/analysis (cached)', { url: `${baseUrl}/api/analysis` });
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), results: [s1, s2, s3] }, null, 2));
} finally {
  server.kill('SIGKILL');
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${tmpDb}${suffix}`);
    } catch {
      // ignore
    }
  }
}
process.exit(0);
