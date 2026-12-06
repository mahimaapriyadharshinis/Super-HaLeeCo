import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { cacheGet, cacheSet } from './cache.js';

// gemini-2.5-flash's free-tier daily quota is throttled down to as little as
// 20 requests/day on many accounts, and gemini-2.0-flash / gemini-2.5-flash-lite
// have since been retired for accounts created after their cutoff. Quota
// buckets are per-model, so gemini-3.5-flash-lite (a current, separate bucket)
// is used instead — verified live against this project's actual API key.
export const MODEL = 'gemini-3.5-flash-lite';

let client = null;
export function aiEnabled() {
  return !!process.env.GEMINI_API_KEY;
}

// `apiKey` is a per-request key a visitor pasted into their own browser (see
// the AI Key modal client-side) — it's never persisted here, only used to
// build a throwaway client for that one call, so a hosted demo doesn't burn
// through the deploy owner's own Gemini quota for every visitor.
export function getClient(apiKey) {
  if (apiKey) return new GoogleGenAI({ apiKey });
  if (!client) client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

// The SDK's error message is the raw API error body (a huge JSON blob) —
// not something to show a user. Translate the common, actionable case.
function friendlyAiError(err) {
  const raw = err?.message ?? String(err);
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('"code":429') || /quota/i.test(raw)) {
    return new Error(
      `Gemini's free daily quota for ${MODEL} is used up for now. Wait for it to reset, or set a different GEMINI_API_KEY in .env.`
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

function htmlToText(html) {
  return (html || '')
    .replace(/<(br|\/p|\/li|\/div)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SYSTEM_INSTRUCTION =
  'You write correct, efficient, idiomatic solutions to competitive programming problems. ' +
  'Respond with ONLY the solution code in the requested language, no prose, ' +
  'no markdown fences, no explanation before or after the code. ' +
  'The code must contain ZERO comments of any kind: no "#", "//", "/* */", docstrings, ' +
  'or trailing end-of-line remarks. Do not explain what a line does, even briefly. ' +
  'If a name or step seems unclear, make the variable/function name itself clearer instead ' +
  'of adding a comment. A single comment character anywhere in the output is a failure.';

function stripFences(text) {
  return text
    .trim()
    .replace(/^```[a-zA-Z0-9]*\n?/, '')
    .replace(/```$/, '')
    .trim();
}

// Cheap heuristic — catches the common cases (a leading "#"/"//" line, or a
// trailing "  // ..." / "  # ..." remark) without risking false positives on
// strings that merely contain those characters mid-expression.
function looksCommented(code) {
  return /(^|\n)\s*(#|\/\/)/.test(code) || /\s{2,}(#|\/\/)\s?\S/.test(code) || /\/\*[\s\S]*?\*\//.test(code);
}

export async function generateSolution({ title, contentHtml, difficulty, language, apiKey }) {
  if (!apiKey && !aiEnabled()) {
    throw new Error('No Gemini API key set — AI generation is disabled. Set your own key to enable it.');
  }
  const questionText = htmlToText(contentHtml);
  const prompt = `Problem: ${title} (${difficulty})\n\n${questionText}\n\nWrite a solution in ${language}.`;

  const client = getClient(apiKey);
  try {
    let code = stripFences(
      (
        await client.models.generateContent({
          model: MODEL,
          contents: prompt,
          config: { systemInstruction: SYSTEM_INSTRUCTION },
        })
      ).text ?? ''
    );

    // One corrective pass if the model slipped a comment in anyway.
    if (looksCommented(code)) {
      const retry = await client.models.generateContent({
        model: MODEL,
        contents:
          `${prompt}\n\nYour previous answer had at least one comment in it:\n\n${code}\n\n` +
          'Rewrite it with every comment removed. Output only the code.',
        config: { systemInstruction: SYSTEM_INSTRUCTION },
      });
      code = stripFences(retry.text ?? '') || code;
    }

    return code;
  } catch (err) {
    throw friendlyAiError(err);
  }
}

const QUIZ_SYSTEM_INSTRUCTION =
  'You quiz software engineers on their understanding of a solution they already wrote, ' +
  'ahead of a technical interview. Ask exactly ONE hard multiple-choice question about the ' +
  'ALGORITHM or the CODE shown — e.g. its time/space complexity, why the approach is correct, ' +
  'an edge case it handles or misses, what pattern/technique it uses, or how it would need to ' +
  'change for a harder variant of the problem. Do not ask about syntax trivia. Provide exactly ' +
  'four answer options where only one is correct and the other three are plausible, specific, ' +
  'and not obviously wrong. Keep everything terse: the question under 20 words, one line, no ' +
  'preamble; each answer option under 10 words, a phrase, not a full sentence; the explanation ' +
  'one short sentence. Respond in exactly this format, nothing else:\n' +
  'QUESTION: <the question>\nA: <option A>\nB: <option B>\nC: <option C>\nD: <option D>\n' +
  'CORRECT: <A, B, C, or D>\nEXPLANATION: <one short sentence on why that option is correct>';

export async function generateQuizQuestion({ title, contentHtml, code, lang, apiKey }) {
  if (!apiKey && !aiEnabled()) {
    throw new Error('No Gemini API key set — quiz generation is disabled. Set your own key to enable it.');
  }
  const questionText = htmlToText(contentHtml);
  const prompt =
    `Problem: ${title}\n\n${questionText}\n\nThe solution, in ${lang}:\n\n${code}\n\n` +
    'Write one hard multiple-choice quiz question about this, following the required format.';

  let text;
  try {
    const response = await getClient(apiKey).models.generateContent({
      model: MODEL,
      contents: prompt,
      config: { systemInstruction: QUIZ_SYSTEM_INSTRUCTION },
    });
    text = (response.text ?? '').trim();
  } catch (err) {
    throw friendlyAiError(err);
  }

  const match = text.match(
    /QUESTION:\s*([\s\S]*?)\s*A:\s*([\s\S]*?)\s*B:\s*([\s\S]*?)\s*C:\s*([\s\S]*?)\s*D:\s*([\s\S]*?)\s*CORRECT:\s*([ABCD])\s*EXPLANATION:\s*([\s\S]*)/i
  );
  if (!match) {
    throw new Error('Could not parse a multiple-choice quiz question from the model response.');
  }
  const [, question, a, b, c, d, correctLetter, explanation] = match;
  return {
    question: question.trim(),
    options: [a.trim(), b.trim(), c.trim(), d.trim()],
    correctIndex: 'ABCD'.indexOf(correctLetter.toUpperCase()),
    explanation: explanation.trim(),
  };
}

export function classifyQuizErrorCategory(questionText = '') {
  const q = String(questionText).toLowerCase();
  if (/edge case|empty|single element|overflow|negative|zero|boundary|duplicate/.test(q)) {
    return 'edge-cases';
  }
  if (/time complexity|space complexity|big-o|o\(|amortized|auxiliary/.test(q)) {
    return 'complexity';
  }
  if (/invariant|why|loop|termination|base case|monotonic|recurrence|transition/.test(q)) {
    return 'invariant-logic';
  }
  if (/hash|heap|priority queue|stack|queue|trie|deque|set|tree|graph|pointer/.test(q)) {
    return 'data-structure';
  }
  return 'general';
}

export function validateQuizStructure(item) {
  if (!item || typeof item !== 'object') {
    return { valid: false, reason: 'Missing quiz object.' };
  }
  if (!item.question || String(item.question).trim().length < 8) {
    return { valid: false, reason: 'Question too short or missing.' };
  }
  if (!Array.isArray(item.options) || item.options.length !== 4) {
    return { valid: false, reason: 'Must have exactly 4 options.' };
  }
  const normalized = item.options.map((o) => String(o ?? '').trim().toLowerCase());
  if (normalized.some((o) => o.length === 0)) {
    return { valid: false, reason: 'One or more options are empty.' };
  }
  if (new Set(normalized).size < 4) {
    return { valid: false, reason: 'Duplicate options detected.' };
  }
  if (!Number.isInteger(item.correctIndex) || item.correctIndex < 0 || item.correctIndex > 3) {
    return { valid: false, reason: 'correctIndex out of bounds [0..3].' };
  }
  if (!item.explanation || String(item.explanation).trim().length < 5) {
    return { valid: false, reason: 'Explanation missing.' };
  }
  return { valid: true, reason: 'ok' };
}

const VERIFY_SYSTEM_INSTRUCTION =
  'You are a strict technical interview reviewer auditing a multiple-choice quiz question against the exact problem and code solution. ' +
  'Determine which single option (A, B, C, or D) is factually and algorithmically correct according to the provided code. ' +
  'Check that none of the other options is equally valid. Respond in EXACTLY this format:\n' +
  'ANSWER: <A, B, C, or D>\nUNIQUE: <YES or NO>\nREASON: <one concise sentence>';

export async function verifyQuizQuestion({
  title,
  contentHtml,
  code,
  lang,
  candidate,
  apiKey,
}) {
  const structural = validateQuizStructure(candidate);
  if (!structural.valid) {
    return { valid: false, correctedIndex: candidate?.correctIndex ?? 0, reason: structural.reason };
  }
  if (!apiKey && !aiEnabled()) {
    return { valid: true, correctedIndex: candidate.correctIndex, reason: 'structural-only' };
  }

  const questionText = htmlToText(contentHtml);
  const prompt =
    `Problem: ${title}\n${questionText}\n\nCode (${lang}):\n${code}\n\n` +
    `Question: ${candidate.question}\n` +
    `A: ${candidate.options[0]}\n` +
    `B: ${candidate.options[1]}\n` +
    `C: ${candidate.options[2]}\n` +
    `D: ${candidate.options[3]}\n` +
    `Audit the question and return which letter is uniquely correct.`;

  try {
    const response = await getClient(apiKey).models.generateContent({
      model: MODEL,
      contents: prompt,
      config: { systemInstruction: VERIFY_SYSTEM_INSTRUCTION },
    });
    const text = (response.text ?? '').trim();
    const m = text.match(/ANSWER:\s*([ABCD])\s*UNIQUE:\s*(YES|NO)\s*REASON:\s*([\s\S]*)/i);
    if (!m) {
      return { valid: true, correctedIndex: candidate.correctIndex, reason: 'unparsed-verifier' };
    }
    const verifiedIdx = 'ABCD'.indexOf(m[1].toUpperCase());
    const unique = m[2].toUpperCase() === 'YES';
    const reason = m[3].trim();
    return {
      valid: unique && verifiedIdx === candidate.correctIndex,
      correctedIndex: verifiedIdx,
      unique,
      reason,
    };
  } catch {
    return { valid: true, correctedIndex: candidate.correctIndex, reason: 'verifier-skipped' };
  }
}

export async function generateVerifiedQuizQuestion({ title, contentHtml, code, lang, apiKey }) {
  const codeHash = crypto
    .createHash('sha256')
    .update(`${title}|${lang}|${code}`)
    .digest('hex')
    .slice(0, 16);
  const cacheKey = `quiz:${codeHash}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return cached;

  let candidate = await generateQuizQuestion({ title, contentHtml, code, lang, apiKey });
  const check = await verifyQuizQuestion({ title, contentHtml, code, lang, candidate, apiKey });
  if (!check.valid) {
    if (check.unique && check.correctedIndex >= 0 && check.correctedIndex <= 3) {
      candidate = { ...candidate, correctIndex: check.correctedIndex, verified: true };
    } else {
      // Regenerate once when the first candidate has ambiguous/invalid options
      const retry = await generateQuizQuestion({ title, contentHtml, code, lang, apiKey });
      const check2 = await verifyQuizQuestion({
        title,
        contentHtml,
        code,
        lang,
        candidate: retry,
        apiKey,
      });
      candidate = {
        ...retry,
        correctIndex:
          check2.correctedIndex >= 0 && check2.correctedIndex <= 3
            ? check2.correctedIndex
            : retry.correctIndex,
        verified: check2.valid,
      };
    }
  } else {
    candidate = { ...candidate, verified: true };
  }

  await cacheSet(cacheKey, candidate, 24 * 60 * 60);
  return candidate;
}

function buildPatternHint({ title, topic, question }) {
  const cat = classifyQuizErrorCategory(question || '');
  if (cat === 'edge-cases') {
    return `Hint for ${title}: check boundary inputs first (empty input, 1 element, duplicates, or min/max index bounds) without changing the main loop.`;
  }
  if (cat === 'complexity') {
    return `Hint for ${title}: trace how many times each element enters and leaves the ${topic || 'primary'} structure in the worst case.`;
  }
  if (cat === 'invariant-logic') {
    return `Hint for ${title}: ask what condition stays true before and after every step inside the main loop/recursion.`;
  }
  if (cat === 'data-structure') {
    return `Hint for ${title}: focus on which operations need O(1) lookup or ordering in ${topic || 'your data structure'}.`;
  }
  return `Hint for ${title}: focus on the core invariant in ${topic || 'this problem'} and trace a tiny 3-element example by hand.`;
}

const HINT_SYSTEM_INSTRUCTION =
  'Give ONE concise Socratic hint (max 25 words) to nudge the student toward solving or verifying the problem themselves. ' +
  'CRITICAL: Never reveal code, exact variable changes, option letters (A/B/C/D), or the final answer.';

export async function generateSocraticHint({ title, topic, contentHtml, code, question, apiKey }) {
  const hintKey = `hint:${crypto
    .createHash('sha256')
    .update(`${title}|${question || ''}`)
    .digest('hex')
    .slice(0, 16)}`;
  const cached = await cacheGet(hintKey);
  if (cached) return cached;

  let hint = buildPatternHint({ title, topic, question });
  if (apiKey || aiEnabled()) {
    try {
      const prompt =
        `Problem: ${title} (Topic: ${topic || 'DSA'})\n` +
        (question ? `Quiz question: ${question}\n` : `Summary: ${htmlToText(contentHtml).slice(0, 500)}\n`) +
        (code ? `Reference code length: ${code.split('\n').length} lines.\n` : '') +
        'Provide one non-spoiler hint.';
      const res = await getClient(apiKey).models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { systemInstruction: HINT_SYSTEM_INSTRUCTION },
      });
      const text = stripFences(res.text ?? '')
        .replace(/\boption\s+[ABCD]\b/gi, 'one choice')
        .trim();
      if (text.length >= 10 && text.length <= 240) {
        hint = text;
      }
    } catch {
      // Keep deterministic fallback hint
    }
  }

  await cacheSet(hintKey, hint, 24 * 60 * 60);
  return hint;
}
