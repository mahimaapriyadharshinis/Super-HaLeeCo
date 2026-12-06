import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import * as sqlite from './db.js';
import * as pgStore from './dbPostgres.js';
import { hashPassword } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set in .env before running SQLite -> Postgres migration.');
  }

  const targetUsername = process.argv[2] || process.env.MIGRATE_USERNAME || 'default';
  const targetPassword = process.argv[3] || process.env.MIGRATE_PASSWORD || 'haleeco123';

  await pgStore.ensurePgSchema();

  let user = await pgStore.findUserByLogin(targetUsername);
  if (!user) {
    user = await pgStore.createUser({
      id: targetUsername === 'default' ? sqlite.DEFAULT_USER_ID : undefined,
      username: targetUsername,
      email: null,
      passwordHash: hashPassword(targetPassword),
    });
    console.log(`Created Postgres user "${user.username}" (id=${user.id}).`);
  } else {
    console.log(`Using existing Postgres user "${user.username}" (id=${user.id}).`);
  }

  const backup = sqlite.exportFullBackup(sqlite.DEFAULT_USER_ID);
  console.log(
    `Migrating ${backup.problems.length} problems, ${backup.activity.length} activity days, ` +
      `${backup.cardReviews.length} card reviews, and ${backup.dailySets.length} daily sets...`
  );

  await pgStore.importFullBackup(backup, user.id);

  const reviewEvents = sqlite.listReviewEvents(sqlite.DEFAULT_USER_ID);
  for (const ev of reviewEvents) {
    await pgStore.recordReviewEvent(ev, user.id);
  }

  console.log('Migration complete.');
  await pgStore.getPgPool().end();
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exitCode = 1;
});
