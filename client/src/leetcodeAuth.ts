const STORAGE_KEY = 'haleeco.leetcodeAuth';

export interface StoredLeetCodeCreds {
  session: string;
  csrfToken: string;
}

export function getStoredLeetCodeCreds(): StoredLeetCodeCreds | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.session && parsed?.csrfToken) {
      return { session: String(parsed.session), csrfToken: String(parsed.csrfToken) };
    }
    return null;
  } catch {
    return null;
  }
}

export function setStoredLeetCodeCreds(session: string, csrfToken: string) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ session, csrfToken }));
  } catch {
    // Ignore private-browsing storage errors
  }
}

export function clearStoredLeetCodeCreds() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function leetCodeAuthHeaders(): Record<string, string> {
  const creds = getStoredLeetCodeCreds();
  return creds
    ? { 'x-leetcode-session': creds.session, 'x-leetcode-csrftoken': creds.csrfToken }
    : {};
}
