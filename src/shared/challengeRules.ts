/**
 * Challenge constants and code rules, shared by the game and
 * /api/challenges. No imports, so the game can use them without pulling in
 * the server code.
 */
export const MAX_ATTEMPTS = 3;
export const CHALLENGE_DAYS = 7;
/** an attempt is one lap from a standing start */
export const CHALLENGE_LAPS = 1;
/** Consonants without look-alikes (no I, L, O, U or other vowels: no words either). */
export const CODE_LETTERS = 'BCDFGHJKMNPQRSTVWXYZ';
const CODE_RE = new RegExp(`^[${CODE_LETTERS}]{4}$`);

/** "  kqxt " -> "KQXT"; null if it can't be a code. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

export function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return [...bytes].map((b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
}
