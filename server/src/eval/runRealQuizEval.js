import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  aiEnabled,
  generateQuizQuestion,
  generateVerifiedQuizQuestion,
  validateQuizStructure,
} from '../aiGenerate.js';
import * as store from '../store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.join(__dirname, '..', '..', '..', '.env') });
}

const DEFAULT_OUT_PATH = path.join(__dirname, '..', '..', 'eval', 'real_quiz_review.json');

export function computeRealQuizReport(records = []) {
  const graded = records.filter(
    (r) => typeof r.singlePassCorrect === 'boolean' && typeof r.verifiedCorrect === 'boolean'
  );
  if (graded.length === 0) {
    return {
      gradedCount: 0,
      totalCount: records.length,
      ready: false,
      message:
        'No items have been human-graded yet. Set singlePassCorrect and verifiedCorrect (true/false) in real_quiz_review.json.',
    };
  }

  const singleCorrect = graded.filter((r) => r.singlePassCorrect).length;
  const verifiedCorrect = graded.filter((r) => r.verifiedCorrect).length;
  const n = graded.length;
  const singlePassErrorRatePct = Math.round(((n - singleCorrect) / n) * 1000) / 10;
  const verifiedErrorRatePct = Math.round(((n - verifiedCorrect) / n) * 1000) / 10;

  return {
    ready: true,
    gradedCount: n,
    totalCount: records.length,
    singlePassCorrect: singleCorrect,
    singlePassErrorRatePct,
    singlePassAccuracyPct: Math.round((singleCorrect / n) * 1000) / 10,
    verifiedCorrect,
    verifiedErrorRatePct,
    verifiedAccuracyPct: Math.round((verifiedCorrect / n) * 1000) / 10,
    errorReductionPp: Math.round((singlePassErrorRatePct - verifiedErrorRatePct) * 10) / 10,
    summary: `${singlePassErrorRatePct}% -> ${verifiedErrorRatePct}% error rate on ${n} human-graded Gemini questions`,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateReviewSet({
  limit = 50,
  delayMs = 6000,
  userId = store.DEFAULT_USER_ID,
  outPath = DEFAULT_OUT_PATH,
} = {}) {
  if (!aiEnabled()) {
    throw new Error('GEMINI_API_KEY is required in .env to run real Gemini quiz generation.');
  }

  let items = [];
  if (fs.existsSync(outPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (Array.isArray(existing)) items = existing;
    } catch {
      items = [];
    }
  }
  const seenSlugs = new Set(items.map((it) => it.slug));

  const problems = (await store.listAllProblemDetails(userId))
    .filter((p) => Boolean(p.code?.trim()) && !seenSlugs.has(p.slug))
    .slice(0, Math.max(0, limit - items.length));
  if (problems.length === 0) {
    return {
      outPath,
      generatedCount: items.length,
      addedNow: 0,
      message:
        items.length >= limit
          ? `Already have ${items.length} items saved in ${outPath}.`
          : `No solved problems with code found for user "${userId}".`,
    };
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let addedNow = 0;
  let stoppedReason = null;

  for (const p of problems) {
    try {
      const singlePass = await generateQuizQuestion({
        title: p.title,
        contentHtml: p.contentHtml,
        code: p.code,
        lang: p.lang,
      });
      const verified = await generateVerifiedQuizQuestion({
        title: p.title,
        contentHtml: p.contentHtml,
        code: p.code,
        lang: p.lang,
      });

      items.push({
        slug: p.slug,
        title: p.title,
        lang: p.lang,
        codePreview: p.code.slice(0, 600),
        singlePass: {
          ...singlePass,
          structuralValid: validateQuizStructure(singlePass).valid,
        },
        verified: {
          ...verified,
          structuralValid: validateQuizStructure(verified).valid,
        },
        // Fill both booleans after reviewing code + options by hand:
        singlePassCorrect: null,
        verifiedCorrect: null,
        notes: '',
      });
      addedNow += 1;
      fs.writeFileSync(outPath, JSON.stringify(items, null, 2));
      console.error(`[${items.length}/${limit}] Saved ${p.slug}`);
      if (items.length < limit && delayMs > 0) {
        await sleep(delayMs);
      }
    } catch (err) {
      stoppedReason = err?.message || String(err);
      console.error(`Stopped at ${items.length}/${limit}: ${stoppedReason}`);
      break;
    }
  }

  return {
    outPath,
    generatedCount: items.length,
    addedNow,
    ...(stoppedReason ? { stoppedReason } : {}),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--sqlite')) {
    delete process.env.DATABASE_URL;
  }
  const doGenerate = process.argv.includes('--generate');
  const doReport = process.argv.includes('--report');
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const delayArg = process.argv.find((a) => a.startsWith('--delay='));
  const userArg = process.argv.find((a) => a.startsWith('--user='));
  const fileArg = process.argv.find((a) => a.startsWith('--file='));
  const outPath = fileArg ? path.resolve(fileArg.split('=')[1]) : DEFAULT_OUT_PATH;

  if (doGenerate) {
    const limit = limitArg ? Number(limitArg.split('=')[1]) : 50;
    const delayMs = delayArg ? Number(delayArg.split('=')[1]) : 6000;
    const userId = userArg ? userArg.split('=')[1] : store.DEFAULT_USER_ID;
    const res = await generateReviewSet({ limit, delayMs, userId, outPath });
    console.log(JSON.stringify(res, null, 2));
  } else if (doReport) {
    if (!fs.existsSync(outPath)) {
      console.error(`Review file not found: ${outPath}`);
      process.exitCode = 1;
    } else {
      const records = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      const report = computeRealQuizReport(records);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ready) process.exitCode = 1;
    }
  } else {
    console.log('Usage:\n  node server/src/eval/runRealQuizEval.js --generate --limit=50\n  node server/src/eval/runRealQuizEval.js --report');
  }
}
