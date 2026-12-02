import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { runDailyReminder } from './reminderAgent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

const dryRun = process.argv.includes('--dry-run');

try {
  const result = await runDailyReminder({ dryRun });
  if (dryRun) {
    const previewPath = path.join(os.tmpdir(), 'haleeco-reminder-preview.html');
    fs.writeFileSync(previewPath, result.html, 'utf8');
    console.log('DRY RUN — no email sent.');
    console.log(`Subject: ${result.subject}`);
    console.log(`Cat pic: ${result.catUrl || '(offline ASCII cat fallback)'}`);
    console.log(`Preview HTML saved to: ${previewPath}`);
    console.log('\n--- Plain text ---\n' + result.text);
  } else {
    console.log(`Sent daily reminder via ${result.provider} to ${result.to}: "${result.subject}"`);
    if (result.catUrl) console.log(`Cat pic: ${result.catUrl}`);
  }
} catch (err) {
  console.error('Reminder failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
