import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { csrfMatches, csrfTokenFor, hashToken, isWellFormedToken, newToken } from './tokens.js';

describe('session tokens', () => {
  it('are 256 random bits, URL-safe, and never repeat', () => {
    const tokens = Array.from({ length: 500 }, () => newToken().token);
    expect(new Set(tokens).size).toBe(500);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('store only the SHA-256 of the token, which cannot be turned back into the token', () => {
    const { token, hash } = newToken();
    expect(hash).toHaveLength(32);
    expect(Buffer.from(hash).equals(createHash('sha256').update(token).digest())).toBe(true);
    expect(Buffer.from(hash).toString('base64url')).not.toBe(token);
    expect(Buffer.from(hashToken(token)).equals(Buffer.from(hash))).toBe(true);
  });

  it('accept only the exact shape of a token (junk never reaches the database)', () => {
    const { token } = newToken();
    expect(isWellFormedToken(token)).toBe(true);
    for (const bad of ['', 'x', token + 'a', token.slice(1), `${token.slice(0, 42)}=`, `${token.slice(0, 42)}/`, `${token.slice(0, 42)} `, "' or 1=1 --", undefined, null, 42, {}, [token]]) {
      expect(isWellFormedToken(bad), String(bad)).toBe(false);
    }
  });
});

describe('CSRF token', () => {
  it('is derived from the session token: stable for one session, different for another', () => {
    const a = newToken().token;
    const b = newToken().token;
    expect(csrfTokenFor(a)).toBe(csrfTokenFor(a));
    expect(csrfTokenFor(a)).not.toBe(csrfTokenFor(b));
    expect(csrfTokenFor(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not reveal the session token', () => {
    const { token } = newToken();
    expect(csrfTokenFor(token)).not.toContain(token);
  });

  it('matches only the exact token of THIS session', () => {
    const a = newToken().token;
    const b = newToken().token;
    expect(csrfMatches(a, csrfTokenFor(a))).toBe(true);
    expect(csrfMatches(a, csrfTokenFor(b))).toBe(false);
    for (const bad of [undefined, null, '', 'abc', csrfTokenFor(a).slice(1), `${csrfTokenFor(a)}0`, csrfTokenFor(a).toUpperCase(), ['x'], 123]) {
      expect(csrfMatches(a, bad), String(bad)).toBe(false);
    }
  });
});
