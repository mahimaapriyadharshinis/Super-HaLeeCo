import * as sqlite from './db.js';
import * as pgStore from './dbPostgres.js';

export const DEFAULT_USER_ID = sqlite.DEFAULT_USER_ID;

export function isPostgresEnabled() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function backend() {
  return isPostgresEnabled() ? pgStore : sqlite;
}

export async function pingDb() {
  if (isPostgresEnabled()) {
    await pgStore.pingPg();
    return { engine: 'postgres', ok: true };
  }
  sqlite.db.prepare('SELECT 1').get();
  return { engine: 'sqlite', ok: true };
}

export async function createUser(data) {
  return backend().createUser(data);
}
export async function findUserById(id) {
  return backend().findUserById(id);
}
export async function findUserByLogin(login) {
  return backend().findUserByLogin(login);
}
export async function findUserByExtensionTokenHash(hash) {
  return backend().findUserByExtensionTokenHash(hash);
}
export async function setUserExtensionTokenHash(userId, hash) {
  return backend().setUserExtensionTokenHash(userId, hash);
}
export async function setUserLeetCodeCreds(userId, session, csrfToken) {
  return backend().setUserLeetCodeCreds(userId, session, csrfToken);
}

export async function upsertProblem(problem, userId = DEFAULT_USER_ID) {
  return backend().upsertProblem(problem, userId);
}
export async function updateProblemFields(slug, fields, userId = DEFAULT_USER_ID) {
  return backend().updateProblemFields(slug, fields, userId);
}
export async function deleteProblem(slug, userId = DEFAULT_USER_ID) {
  return backend().deleteProblem(slug, userId);
}
export async function getSubmissionIdForSlug(slug, userId = DEFAULT_USER_ID) {
  return backend().getSubmissionIdForSlug(slug, userId);
}
export async function slugExists(slug, userId = DEFAULT_USER_ID) {
  return backend().slugExists(slug, userId);
}
export async function listProblems(filters = {}, userId = DEFAULT_USER_ID) {
  return backend().listProblems(filters, userId);
}
export async function getProblem(slug, userId = DEFAULT_USER_ID) {
  return backend().getProblem(slug, userId);
}
export async function getProblemsBySlugs(slugs, userId = DEFAULT_USER_ID) {
  return backend().getProblemsBySlugs(slugs, userId);
}
export async function listBookmarkCategories(userId = DEFAULT_USER_ID) {
  return backend().listBookmarkCategories(userId);
}
export async function setProblemCompanies(slug, companies, userId = DEFAULT_USER_ID) {
  return backend().setProblemCompanies(slug, companies, userId);
}
export async function getAllLeetCodeSlugs(userId = DEFAULT_USER_ID) {
  return backend().getAllLeetCodeSlugs(userId);
}
export async function listAllCompanies(userId = DEFAULT_USER_ID) {
  return backend().listAllCompanies(userId);
}
export async function listSolvedProblems(userId = DEFAULT_USER_ID) {
  return backend().listSolvedProblems(userId);
}
export async function allTags(userId = DEFAULT_USER_ID) {
  return backend().allTags(userId);
}

export async function pingActivity(userId = DEFAULT_USER_ID) {
  return backend().pingActivity(userId);
}
export async function addPoints(date, amount, countDelta = 0, userId = DEFAULT_USER_ID) {
  return backend().addPoints(date, amount, countDelta, userId);
}
export async function getActivity(days = 140, userId = DEFAULT_USER_ID) {
  return backend().getActivity(days, userId);
}

export async function getCardSrsMap(userId = DEFAULT_USER_ID) {
  return backend().getCardSrsMap(userId);
}
export async function updateCardSrs(slug, srs, date, userId = DEFAULT_USER_ID) {
  return backend().updateCardSrs(slug, srs, date, userId);
}

export async function getDailySet(date, userId = DEFAULT_USER_ID) {
  return backend().getDailySet(date, userId);
}
export async function saveDailySet(date, slugs, userId = DEFAULT_USER_ID) {
  return backend().saveDailySet(date, slugs, userId);
}
export async function appendDailySlugs(date, newSlugs, userId = DEFAULT_USER_ID) {
  return backend().appendDailySlugs(date, newSlugs, userId);
}
export async function markDailyCardComplete(date, slug, userId = DEFAULT_USER_ID) {
  return backend().markDailyCardComplete(date, slug, userId);
}
export async function saveDailyQuiz(date, quiz, userId = DEFAULT_USER_ID) {
  return backend().saveDailyQuiz(date, quiz, userId);
}
export async function saveDailyQuizAnswer(date, slug, correct, userId = DEFAULT_USER_ID) {
  return backend().saveDailyQuizAnswer(date, slug, correct, userId);
}
export async function getCycleSeenSlugs(today = sqlite.todayStr(), userId = DEFAULT_USER_ID) {
  return backend().getCycleSeenSlugs(today, userId);
}
export async function setCycleSeenSlugs(slugs, userId = DEFAULT_USER_ID) {
  return backend().setCycleSeenSlugs(slugs, userId);
}
export async function getPreviousDailySlugs(today = sqlite.todayStr(), userId = DEFAULT_USER_ID) {
  return backend().getPreviousDailySlugs(today, userId);
}

export async function recordReviewEvent(event, userId = DEFAULT_USER_ID) {
  return backend().recordReviewEvent(event, userId);
}
export async function listReviewEvents(userId = DEFAULT_USER_ID) {
  return backend().listReviewEvents(userId);
}
export async function recordSubmissionAttempts(attempts, userId = DEFAULT_USER_ID) {
  return backend().recordSubmissionAttempts(attempts, userId);
}
export async function listSubmissionAttempts(userId = DEFAULT_USER_ID) {
  return backend().listSubmissionAttempts(userId);
}

export async function saveJobRecord(record) {
  return backend().saveJobRecord(record);
}
export async function updateJobRecord(id, patch) {
  return backend().updateJobRecord(id, patch);
}
export async function getJobRecord(id, userId = DEFAULT_USER_ID) {
  return backend().getJobRecord(id, userId);
}

export async function getRecentReminderCatUrls(limit = 30, userId = DEFAULT_USER_ID) {
  return backend().getRecentReminderCatUrls(limit, userId);
}
export async function recordReminderSent(date, catUrl, userId = DEFAULT_USER_ID) {
  return backend().recordReminderSent(date, catUrl, userId);
}

export async function listAllProblemDetails(userId = DEFAULT_USER_ID) {
  return backend().listAllProblemDetails(userId);
}
export async function exportFullBackup(userId = DEFAULT_USER_ID) {
  return backend().exportFullBackup(userId);
}
export async function importFullBackup(backup, userId = DEFAULT_USER_ID) {
  return backend().importFullBackup(backup, userId);
}

export { todayStr, formatLocalDate } from './db.js';
