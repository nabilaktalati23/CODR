import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/* Session tokens (the cookie value). 256 random bits from the operating system's CSPRNG. The server stores ONLY the SHA-256 of a
   token, so a database leak (or a backup) contains nothing that can be replayed as a login. */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 bytes in base64url, no padding

export function newToken(): { token: string; hash: Uint8Array<ArrayBuffer> } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}

/** Cheap shape check done BEFORE any database work, so junk in a cookie never reaches a query. */
export function isWellFormedToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

// ---- CSRF token ----------------------------------------------------------------------------------------------------------------
// Derived from the session token (which only the browser's HttpOnly cookie and the server know), so a page on another site cannot
// compute it. The single-page app receives it in the login / session response and sends it back in the `X-CSRF-Token` header.

export function csrfTokenFor(sessionToken: string): string {
  return createHash('sha256').update(`codr-csrf-v1:${sessionToken}`, 'utf8').digest('hex');
}

export function csrfMatches(sessionToken: string, presented: unknown): boolean {
  if (typeof presented !== 'string') return false;
  const expected = Buffer.from(csrfTokenFor(sessionToken), 'utf8');
  const given = Buffer.from(presented, 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
