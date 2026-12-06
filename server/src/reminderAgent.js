import nodemailer from 'nodemailer';
import {
  getActivity,
  listSolvedProblems,
  listProblems,
  getRecentReminderCatUrls,
  recordReminderSent,
  todayStr,
  DEFAULT_USER_ID,
} from './store.js';
import { getTodaysDailySet } from './daily.js';
import { getTopicAnalysis } from './analysis.js';
import { fetchDailyChallenge } from './leetcodeClient.js';
import { aiEnabled, getClient, MODEL } from './aiGenerate.js';

const FALLBACK_JOKES = [
  'Why do cats hate recursion? Because they prefer to land on their base case on the first try.',
  'My cat walked across my keyboard and accidentally wrote a working DP transition. Still refuses to explain the time complexity.',
  'Why did the binary tree go to therapy? It had too many unresolved parent issues.',
  'How many programmers does it take to pet a cat? Just one, unless it is an edge case that bites in O(1) time.',
  'Two pointers walked into an array. One went left, one went right, and the cat still sat on the middle index.',
  'Why do programmers prefer dark mode? Because bugs—and laser pointers—show up way better in the dark.',
  'What is a cat’s favorite sorting algorithm? Purr-ge sort: O(n log n) naps guaranteed.',
];

const FALLBACK_CAPTIONS = [
  'Professor Whiskers is checking if your streak is still alive.',
  'Senior Engineer Mochi approves one more flashcard before nap time.',
  'Today’s emotional support cat says: you totally got this!',
  'Tiny paws, big O(1) energy. Let’s knock out today’s cards!',
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function collectStudyContext({ includeDailyChallenge = true, userId = DEFAULT_USER_ID } = {}) {
  const activity = await getActivity(140, userId);
  const todayActivity = activity.series[activity.series.length - 1] ?? { count: 0, points: 0 };
  const dailySet = await getTodaysDailySet(userId);
  const remainingCards = dailySet.cards.filter((c) => !dailySet.completedSlugs.includes(c.slug));

  const analysis = getTopicAnalysis(await listSolvedProblems(userId));
  const weakestTopics = analysis.importantTopics.slice(0, 3);

  const bookmarked = await listProblems({ bookmark: '__all__' }, userId);
  const featuredBookmark =
    bookmarked.length > 0 ? bookmarked[Math.floor(Math.random() * bookmarked.length)] : null;

  let dailyChallenge = null;
  if (includeDailyChallenge) {
    try {
      dailyChallenge = await fetchDailyChallenge();
    } catch {
      dailyChallenge = null;
    }
  }

  return {
    date: dailySet.date,
    currentStreak: activity.currentStreak,
    longestStreak: activity.longestStreak,
    todayPoints: todayActivity.points,
    totalDailyCards: dailySet.slugs.length,
    completedDailyCards: dailySet.completedSlugs.length,
    remainingCards: remainingCards.map((c) => ({
      slug: c.slug,
      title: c.title,
      difficulty: c.difficulty,
    })),
    weakestTopics,
    bookmarkedCount: bookmarked.length,
    featuredBookmark: featuredBookmark
      ? {
          title: featuredBookmark.title,
          category: featuredBookmark.bookmarkCategory,
        }
      : null,
    dailyChallenge,
  };
}

export async function fetchDailyCatPic({ fetchImpl = fetch, userId = DEFAULT_USER_ID } = {}) {
  const recent = new Set(await getRecentReminderCatUrls(30, userId));

  try {
    const res = await fetchImpl(
      'https://api.thecatapi.com/v1/images/search?limit=10&mime_types=jpg,png'
    );
    if (res.ok) {
      const items = await res.json();
      if (Array.isArray(items) && items.length > 0) {
        const fresh = items.find((item) => item?.url && !recent.has(item.url));
        const picked = fresh ?? items.find((item) => item?.url);
        if (picked?.url) return picked.url;
      }
    }
  } catch {
    // Fall through to Cataas fallback
  }

  try {
    const res = await fetchImpl('https://cataas.com/cat?json=true');
    if (res.ok) {
      const data = await res.json();
      const id = data?._id || data?.id;
      const url = data?.url?.startsWith('http')
        ? data.url
        : id
          ? `https://cataas.com/cat/${id}`
          : null;
      if (url && !recent.has(url)) return url;
      if (url) return url;
    }
  } catch {
    // Offline or blocked — email template handles null catUrl gracefully
  }

  return null;
}

function buildFallbackCopy(context) {
  const daySeed = context.date
    .split('')
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const joke = FALLBACK_JOKES[daySeed % FALLBACK_JOKES.length];
  const catCaption = FALLBACK_CAPTIONS[daySeed % FALLBACK_CAPTIONS.length];

  const remainingCount = context.remainingCards.length;
  const subject =
    remainingCount > 0
      ? `🐾 ${remainingCount} flashcards left + your daily cat & LeetCode!`
      : `✨ Streak ${context.currentStreak}d! Here is your daily cat & LeetCode`;

  const greeting =
    context.currentStreak > 0
      ? `Meowdy! You're on a ${context.currentStreak}-day streak — let's keep those paws moving!`
      : `Meowdy! A brand new streak starts with just one tiny card today.`;

  const weak = context.weakestTopics[0];
  const reminderBody =
    remainingCount > 0
      ? `You have ${remainingCount} of ${context.totalDailyCards} cards left in Today's Work${
          weak ? `, and ${weak.name} (${weak.count} solved) is giving you puppy-dog eyes` : ''
        }. Knock out a couple and treat yourself to a snack!`
      : `You already crushed Today's Work (${context.completedDailyCards}/${context.totalDailyCards})! Try today's LeetCode Daily or review a bookmark for bonus brain sparkles.`;

  return { subject, greeting, reminderBody, joke, catCaption };
}

function parseJsonResponse(text) {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\n?/i, '')
    .replace(/```$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object') return null;
  const { subject, greeting, reminderBody, joke, catCaption } = parsed;
  if (!subject || !greeting || !reminderBody || !joke) return null;
  return {
    subject: String(subject).trim(),
    greeting: String(greeting).trim(),
    reminderBody: String(reminderBody).trim(),
    joke: String(joke).trim(),
    catCaption: String(catCaption || FALLBACK_CAPTIONS[0]).trim(),
  };
}

export async function generateFunnyReminderCopy(context, { apiKey } = {}) {
  const fallback = buildFallbackCopy(context);
  if (!apiKey && !aiEnabled()) return fallback;

  const summary = {
    date: context.date,
    currentStreakDays: context.currentStreak,
    todayPoints: context.todayPoints,
    remainingCards: context.remainingCards.map((c) => `${c.title} (${c.difficulty})`),
    completedCards: context.completedDailyCards,
    totalDailyCards: context.totalDailyCards,
    weakestTopic: context.weakestTopics[0]
      ? `${context.weakestTopics[0].name} (${context.weakestTopics[0].count} solved)`
      : null,
    featuredBookmark: context.featuredBookmark,
    leetcodeDaily: context.dailyChallenge
      ? `${context.dailyChallenge.title} (${context.dailyChallenge.difficulty})`
      : null,
  };

  const systemInstruction =
    'You are an adorable, witty study buddy cat who sends a cute daily email encouraging a software engineer to do their daily LeetCode problem and HaLeeCo flashcards. ' +
    'Tone: warm, playful, funny, encouraging (never mean). ' +
    'Return ONLY valid JSON with these exact string keys: ' +
    '"subject" (under 65 chars, cute + funny), ' +
    '"greeting" (1 short cute opening sentence), ' +
    '"reminderBody" (2-3 playful sentences referencing their real stats, remaining cards, or weak topic), ' +
    '"joke" (1 genuinely funny short coding/LeetCode/cat joke), ' +
    '"catCaption" (1 short cute caption for today’s cat photo).';

  try {
    const response = await getClient(apiKey).models.generateContent({
      model: MODEL,
      contents: `Here is today's study snapshot:\n${JSON.stringify(summary, null, 2)}`,
      config: { systemInstruction },
    });
    const parsed = parseJsonResponse(response.text ?? '');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function renderCuteEmailHtml({ context, copy, catUrl }) {
  const remainingHtml =
    context.remainingCards.length > 0
      ? context.remainingCards
          .map(
            (card) => `
              <tr>
                <td style="padding:8px 12px;border-bottom:1px dashed #f3d5de;font-size:13px;color:#3d2c35;">
                  <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;margin-right:8px;background:${
                    card.difficulty === 'Easy'
                      ? '#d9fbe5;color:#146c3b'
                      : card.difficulty === 'Hard'
                        ? '#ffe0e6;color:#9b1c36'
                        : '#fff1c9;color:#855c00'
                  };">${escapeHtml(card.difficulty)}</span>
                  ${escapeHtml(card.title)}
                </td>
              </tr>`
          )
          .join('')
      : `<tr>
          <td style="padding:14px;text-align:center;font-size:13px;color:#146c3b;background:#ecfdf3;border-radius:12px;">
            All ${context.totalDailyCards} daily flashcards finished! Proud purrs! 🐾
          </td>
        </tr>`;

  const catBlock = catUrl
    ? `<div style="margin:18px 0;padding:12px;background:#fff9fb;border:2px solid #ffd6e4;border-radius:18px;text-align:center;">
         <img src="${escapeHtml(catUrl)}" alt="Daily cute cat" style="max-width:100%;max-height:280px;border-radius:14px;display:block;margin:0 auto;object-fit:cover;" />
         <p style="margin:10px 0 2px;font-size:12px;color:#7a5665;font-style:italic;">🐱 ${escapeHtml(copy.catCaption)}</p>
       </div>`
    : `<div style="margin:18px 0;padding:16px;background:#fff9fb;border:2px dashed #ffd6e4;border-radius:18px;text-align:center;font-size:13px;color:#7a5665;">
         <div style="font-size:28px;margin-bottom:6px;">(=^･ω･^=)</div>
         <div>${escapeHtml(copy.catCaption)}</div>
       </div>`;

  const dailyBlock = context.dailyChallenge
    ? `<div style="margin:18px 0;padding:16px;background:#f3fbf7;border:2px solid #bcefd2;border-radius:16px;">
         <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#1b7a46;text-transform:uppercase;margin-bottom:6px;">
           ✨ Today's LeetCode Daily
         </div>
         <div style="font-size:15px;font-weight:700;color:#23332b;margin-bottom:6px;">
           ${escapeHtml(context.dailyChallenge.questionId ? `${context.dailyChallenge.questionId}. ` : '')}${escapeHtml(context.dailyChallenge.title)}
           <span style="font-size:11px;font-weight:600;color:#527965;">(${escapeHtml(context.dailyChallenge.difficulty)})</span>
         </div>
         <a href="${escapeHtml(context.dailyChallenge.url)}" style="display:inline-block;margin-top:6px;padding:9px 16px;background:#2fbf63;color:#ffffff;text-decoration:none;border-radius:999px;font-size:12px;font-weight:700;">
           Solve Today's Daily →
         </a>
       </div>`
    : '';

  const bookmarkNudge = context.featuredBookmark
    ? `<p style="margin:14px 0 0;font-size:12px;color:#6e5561;">
         ⭐ <strong>Bookmarked pick (${escapeHtml(context.featuredBookmark.category)}):</strong> ${escapeHtml(context.featuredBookmark.title)}
       </p>`
    : '';

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px 12px;background:#fff5f8;font-family:'Segoe UI',Arial,sans-serif;color:#3d2c35;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:2px solid #ffd6e4;border-radius:24px;padding:24px;box-shadow:0 8px 24px rgba(255,160,190,0.15);">
      <div style="text-align:center;margin-bottom:14px;">
        <span style="display:inline-block;padding:5px 14px;background:#e8fdf0;border:1px solid #9be7bc;border-radius:999px;font-size:11px;font-weight:700;color:#147a43;letter-spacing:0.6px;">
          🐾 HALEECO DAILY PURR-ACTICE
        </span>
      </div>

      <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;text-align:center;color:#3a2430;">
        ${escapeHtml(copy.greeting)}
      </h1>

      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;text-align:center;color:#5d4652;">
        ${escapeHtml(copy.reminderBody)}
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:14px 0;">
        <tr>
          <td width="33%" style="padding:4px;">
            <div style="background:#fff4e8;border:1px solid #ffd8b0;border-radius:14px;padding:10px;text-align:center;">
              <div style="font-size:18px;font-weight:800;color:#b85d00;">🔥 ${context.currentStreak}d</div>
              <div style="font-size:11px;color:#8c6239;">Streak</div>
            </div>
          </td>
          <td width="33%" style="padding:4px;">
            <div style="background:#eefaf3;border:1px solid #b8edd0;border-radius:14px;padding:10px;text-align:center;">
              <div style="font-size:18px;font-weight:800;color:#167944;">⭐ ${context.todayPoints}</div>
              <div style="font-size:11px;color:#3d7055;">Pts Today</div>
            </div>
          </td>
          <td width="33%" style="padding:4px;">
            <div style="background:#f5f0ff;border:1px solid #d9c7ff;border-radius:14px;padding:10px;text-align:center;">
              <div style="font-size:18px;font-weight:800;color:#5b35a8;">🃏 ${context.completedDailyCards}/${context.totalDailyCards}</div>
              <div style="font-size:11px;color:#685394;">Cards Done</div>
            </div>
          </td>
        </tr>
      </table>

      ${catBlock}

      <div style="margin:18px 0;padding:14px 16px;background:#fff8ea;border:2px dashed #ffd894;border-radius:16px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#a86200;text-transform:uppercase;margin-bottom:6px;">
          😹 Joke of the Day
        </div>
        <div style="font-size:13px;line-height:1.55;color:#543b19;">
          ${escapeHtml(copy.joke)}
        </div>
      </div>

      ${dailyBlock}

      <div style="margin:18px 0 4px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#8f566e;text-transform:uppercase;margin-bottom:8px;">
          📋 Today's Flashcards (${context.remainingCards.length} remaining)
        </div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fffafc;border:1px solid #f5dce5;border-radius:12px;">
          ${remainingHtml}
        </table>
        ${bookmarkNudge}
      </div>

      <p style="margin:20px 0 0;text-align:center;font-size:11px;color:#9b7d8a;">
        Sent with 🐾 by your local HaLeeCo study agent · ${escapeHtml(context.date)}
      </p>
    </div>
  </body>
</html>`;
}

export function renderCuteEmailText({ context, copy, catUrl }) {
  const lines = [
    `🐾 HaLeeCo Daily Purr-actice (${context.date})`,
    '',
    copy.greeting,
    copy.reminderBody,
    '',
    `Streak: ${context.currentStreak}d (best ${context.longestStreak}d) | Points today: ${context.todayPoints} | Cards: ${context.completedDailyCards}/${context.totalDailyCards}`,
    '',
    `Joke of the day: ${copy.joke}`,
  ];

  if (catUrl) {
    lines.push('', `Daily cat pic: ${catUrl}`, `Caption: ${copy.catCaption}`);
  }
  if (context.dailyChallenge) {
    lines.push(
      '',
      `Today's LeetCode Daily: ${context.dailyChallenge.title} (${context.dailyChallenge.difficulty})`,
      context.dailyChallenge.url
    );
  }
  if (context.remainingCards.length > 0) {
    lines.push('', 'Remaining flashcards today:');
    for (const c of context.remainingCards) {
      lines.push(`- [${c.difficulty}] ${c.title}`);
    }
  }
  if (context.featuredBookmark) {
    lines.push(
      '',
      `Bookmarked pick (${context.featuredBookmark.category}): ${context.featuredBookmark.title}`
    );
  }
  return lines.join('\n');
}

async function deliverEmail({ to, subject, html, text, fetchImpl = fetch, transport }) {
  if (transport) {
    await transport.sendMail({ to, subject, html, text });
    return { provider: 'custom' };
  }

  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();

  if (smtpUser && smtpPass) {
    const transporter = nodemailer.createTransport(
      smtpHost
        ? {
            host: smtpHost,
            port: Number(process.env.SMTP_PORT || 587),
            secure: process.env.SMTP_SECURE === 'true',
            auth: { user: smtpUser, pass: smtpPass },
          }
        : {
            service: 'gmail',
            auth: { user: smtpUser, pass: smtpPass },
          }
    );
    await transporter.sendMail({
      from: process.env.REMINDER_FROM_EMAIL?.trim() || `HaLeeCo Cat <${smtpUser}>`,
      to,
      subject,
      html,
      text,
    });
    return { provider: smtpHost || 'gmail' };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const from = process.env.REMINDER_FROM_EMAIL?.trim() || 'HaLeeCo Cat <onboarding@resend.dev>';
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Resend API failed (${res.status}): ${detail || res.statusText}`);
    }
    return { provider: 'resend' };
  }

  throw new Error(
    'No email transport configured. Set SMTP_USER + SMTP_PASS (Gmail App Password) or RESEND_API_KEY in .env.'
  );
}

export async function runDailyReminder({
  dryRun = false,
  toEmail = process.env.REMINDER_TO_EMAIL?.trim(),
  apiKey,
  fetchImpl = fetch,
  transport,
  userId = DEFAULT_USER_ID,
} = {}) {
  const context = await collectStudyContext({ userId });
  const catUrl = await fetchDailyCatPic({ fetchImpl, userId });
  const copy = await generateFunnyReminderCopy(context, { apiKey });
  const html = renderCuteEmailHtml({ context, copy, catUrl });
  const text = renderCuteEmailText({ context, copy, catUrl });

  if (dryRun) {
    return { sent: false, dryRun: true, to: toEmail || null, subject: copy.subject, html, text, catUrl, context, copy };
  }

  if (!toEmail) {
    throw new Error('REMINDER_TO_EMAIL is required in .env to send reminder emails.');
  }

  const delivery = await deliverEmail({
    to: toEmail,
    subject: copy.subject,
    html,
    text,
    fetchImpl,
    transport,
  });
  await recordReminderSent(todayStr(), catUrl, userId);

  return {
    sent: true,
    dryRun: false,
    provider: delivery.provider,
    to: toEmail,
    subject: copy.subject,
    html,
    text,
    catUrl,
    context,
    copy,
  };
}
