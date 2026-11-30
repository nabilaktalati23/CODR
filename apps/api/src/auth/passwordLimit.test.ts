import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Database } from '../db/database.js';
import { checkPasswordPolicy, existingPassword, hashPassword, MAX_PASSWORD_INPUT, MAX_PASSWORD_LENGTH, passwordLength, verifyPassword } from './password.js';

// The real Argon2 behind a spy: «was the expensive hash paid for?» is what the length rule is about.
vi.mock('@node-rs/argon2', async (importOriginal) => {
  const real = await importOriginal<typeof import('@node-rs/argon2')>();
  return { ...real, hash: vi.fn(real.hash), verify: vi.fn(real.verify) };
});

/* ONE rule for the length of a password, in every layer: the Unicode code points of the NFKC-normalised text, at most 128.
   Before, the sign-in schema (zod's max(128)) counted the code points of the text as typed, BEFORE normalising, while the policy counted
   them AFTER: a password the policy accepts but that arrives spelled in its decomposed form (128 Hangul syllables as jamo = 384 code
   points, «é» as «e» + an accent) was refused at sign-in. No database is touched here. */

const ascii = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(0x21 + (i % 90))).join(''); // 1 code point each
const cjk = (n: number) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(''); // 1 code point each
const arabic = (n: number) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x0621 + (i % 26))).join(''); // 1 code point each
const emoji = (n: number) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x1f300 + i)).join(''); // 1 code point, 2 UTF-16 units each
// Hangul syllables WITH a final consonant (index = (lead × 21 + vowel) × 28 + final): spelled as jamo each is exactly 3 code points, and 1 after NFKC.
const jamo = (n: number) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0xac00 + 28 * i + 1)).join('').normalize('NFD');
const alphabets: Array<[string, (n: number) => string]> = [['ASCII', ascii], ['CJK', cjk], ['Arabic', arabic], ['emoji', emoji], ['Hangul jamo', jamo]];

describe('one length for the policy and the sign-in schema', () => {
  it.each(alphabets)('%s: counts characters, not UTF-16 units', (_name, make) => {
    for (const n of [1, 100, 128, 129]) expect(passwordLength(make(n))).toBe(n);
  });

  it.each(alphabets)('%s: 100 and 128 are accepted by the policy AND the schema, 129 and over are refused by both', (_name, make) => {
    for (const n of [100, 128]) {
      expect(checkPasswordPolicy(make(n)), `${n} in the policy`).not.toContain('too_long');
      expect(existingPassword.safeParse(make(n)).success, `${n} in the schema`).toBe(true);
    }
    for (const n of [129, 130, 200]) {
      expect(checkPasswordPolicy(make(n)), `${n} in the policy`).toContain('too_long');
      expect(existingPassword.safeParse(make(n)).success, `${n} in the schema`).toBe(false);
    }
  });

  it('refuses at 129 with the code too_big on the password, and the answer never carries the password', () => {
    const result = existingPassword.safeParse(ascii(129));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.code)).toEqual(['too_big']);
      expect(JSON.stringify(result.error.issues)).not.toContain(ascii(129));
    }
  });

  it('counts AFTER normalisation: 128 Hangul syllables spelled as jamo (384 code points as typed) are fine — the old schema refused them', () => {
    expect([...jamo(128)]).toHaveLength(384);
    expect(existingPassword.safeParse(jamo(128)).success).toBe(true);
    expect(existingPassword.safeParse(jamo(129)).success).toBe(false);
  });

  it('astral characters count once: 100 and 128 emoji are 200 and 256 UTF-16 units, but 100 and 128 characters', () => {
    expect([emoji(100).length, emoji(128).length]).toEqual([200, 256]);
    expect(existingPassword.safeParse(emoji(100)).success).toBe(true);
    expect(existingPassword.safeParse(emoji(128)).success).toBe(true);
    expect(existingPassword.safeParse(emoji(129)).success).toBe(false);
  });

  it('counts AFTER normalisation the other way too: «ﷺ» is ONE character but becomes 18 — 7 of them (126) pass, 8 (144) do not, in both layers', () => {
    const long = '\u{FDFA}'; // ARABIC LIGATURE SALLALLAHOU ALAYHE WASALLAM
    expect(long.normalize('NFKC')).toHaveLength(18);
    for (const [n, ok] of [[7, true], [8, false]] as const) {
      expect(existingPassword.safeParse(long.repeat(n)).success, `${n} in the schema`).toBe(ok);
      expect(checkPasswordPolicy(long.repeat(n)).includes('too_long'), `${n} in the policy`).toBe(!ok);
    }
  });

  it('is the same text in another Unicode form: it counts the same', () => {
    const composed = '\u{e9}'.repeat(128); // é as one character
    const decomposed = 'e\u{301}'.repeat(128); // é as «e» + a combining accent: 256 code points as typed (the old schema refused it)
    expect(passwordLength(decomposed)).toBe(passwordLength(composed));
    expect(existingPassword.safeParse(composed).success).toBe(true);
    expect(existingPassword.safeParse(decomposed).success).toBe(true);
  });

  it('refuses a huge text (a request body may be 1 MB), also one made of astral characters', () => {
    expect(existingPassword.safeParse('x'.repeat(MAX_PASSWORD_INPUT + 1)).success).toBe(false);
    expect(existingPassword.safeParse('x'.repeat(1_000_000)).success).toBe(false);
    expect(existingPassword.safeParse(emoji(600)).success).toBe(false);
    expect(existingPassword.safeParse('\u{1f600}'.repeat(300_000)).success).toBe(false);
  });

  it('refuses an empty password and anything that is not a string', () => {
    for (const value of ['', undefined, null, 7, ['x'], { length: 3 }]) expect(existingPassword.safeParse(value).success, String(value)).toBe(false);
  });

  it('the raw guard (512 code points = 128 × 4) never refuses a password the rule accepts, even spelled out in full with the longest characters', () => {
    const longest = '\u{1f82}'; // GREEK SMALL LETTER ALPHA WITH PSILI AND VARIA AND YPOGEGRAMMENI: 4 code points when decomposed, 1 after NFKC
    const spelled = (n: number) => longest.repeat(n).normalize('NFD');
    expect([...spelled(128)]).toHaveLength(512);
    expect(passwordLength(spelled(128))).toBe(128);
    expect(existingPassword.safeParse(spelled(128)).success).toBe(true);
    expect(existingPassword.safeParse(spelled(129)).success).toBe(false); // 129 characters: over the rule (and over the guard)
  });
});

describe('hashing and verifying use the same limit (and do not pay for a text no password can be)', () => {
  beforeEach(() => {
    vi.mocked(argonHash).mockClear();
    vi.mocked(argonVerify).mockClear();
  });

  it('hashes 128 characters', async () => {
    const stored = await hashPassword(emoji(128));
    expect(stored.startsWith('$argon2id$')).toBe(true);
    expect(argonHash).toHaveBeenCalledTimes(1);
    expect(await verifyPassword(stored, emoji(128))).toBe(true);
  });

  it('refuses to hash 129 — a rejected promise, and Argon2 never runs', async () => {
    await expect(hashPassword(ascii(129))).rejects.toThrow(RangeError);
    await expect(hashPassword(jamo(129))).rejects.toThrow(RangeError);
    expect(argonHash).not.toHaveBeenCalled();
  });

  it('answers false for 129 without running Argon2, even when the stored hash is real', async () => {
    const stored = await hashPassword(ascii(MAX_PASSWORD_LENGTH));
    vi.mocked(argonVerify).mockClear();
    expect(await verifyPassword(stored, ascii(MAX_PASSWORD_LENGTH + 1))).toBe(false);
    expect(await verifyPassword(stored, 'x'.repeat(100_000))).toBe(false);
    expect(argonVerify).not.toHaveBeenCalled();
    expect(await verifyPassword(stored, ascii(MAX_PASSWORD_LENGTH))).toBe(true); // the real one still verifies
    expect(argonVerify).toHaveBeenCalledTimes(1);
  });
});

// The three doors that take a typed password share the schema: a stub database answers «reached» by throwing, so a request that
// passes validation ends in 500 and counts as a call, while a refused one is a 400 with the database untouched.
describe('the sign-in doors apply it', () => {
  const ORIGIN = 'http://localhost:5173';
  const doors = ['/auth/sign-in', '/auth/login', '/platform/auth/login'];
  let reached = 0;
  const db: Database = { run: async () => { reached += 1; throw new Error('stub: the request got past validation'); }, close: async () => undefined };
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    reached = 0;
    app = await buildApp(loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', LOG_LEVEL: 'silent' }), { db });
  });
  afterEach(async () => {
    await app.close();
  });

  const post = (url: string, password: string) => app.inject({ method: 'POST', url, headers: { origin: ORIGIN }, payload: { email: 'person@example.com', password } });

  it.each(doors)('%s: 100 emoji, 128 characters and 128 jamo get past validation', async (url) => {
    for (const password of [emoji(100), ascii(128), jamo(128)]) {
      reached = 0;
      const res = await post(url, password);
      expect(res.statusCode, `${password.length} units`).not.toBe(400);
      expect(reached, `${password.length} units reached the database`).toBeGreaterThan(0);
    }
  });

  it.each(doors)('%s: 129 characters are refused with the NAME of the field only, before the database', async (url) => {
    for (const password of [ascii(129), emoji(129), jamo(129), 'x'.repeat(2000)]) {
      const res = await post(url, password);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ code: 'validation_failed', fields: [{ field: 'password', code: 'too_big' }] });
      expect(res.body).not.toContain(password.slice(0, 40));
    }
    expect(reached).toBe(0);
  });
});
