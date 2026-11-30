import { hash, verify, type Options } from '@node-rs/argon2';
import { z } from 'zod';

/* Passwords. Argon2id (OWASP: memory-hard) with a per-password random salt kept inside the hash string. The text is NFKC-normalised
   before hashing and verifying, so the same password typed on another keyboard / OS (Turkish dotted i, Arabic presentation forms,
   full-width letters…) always matches. The length is capped: hashing a megabyte would be a cheap way to burn the server's CPU.

   ONE rule for the length, used by every layer (request schemas, the policy, hashing, verifying and the web form): the number of
   Unicode code points of the NFKC-normalised text — what is really hashed — is at most MAX_PASSWORD_LENGTH. */

const OPTIONS: Options = { algorithm: 2 /* Argon2id */, memoryCost: 47_104 /* 46 MiB */, timeCost: 2, parallelism: 1 };

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
/* Only a guard in front of the normaliser (a request body may be 1 MB). Counted in Unicode code points BEFORE normalising, exactly like
   zod's max(), and it loses nothing: 128 × 4 — no character needs more than 4 code points when spelled out in full (checked over all of
   Unicode), so any password that follows the rule above is at most 512 code points in any spelling. */
export const MAX_PASSWORD_INPUT = 512;

const normalize = (plain: string) => plain.normalize('NFKC');

/** THE length of a password: Unicode code points after NFKC, so an emoji, an Arabic letter or a Hangul syllable typed as jamo is one. */
export const passwordLength = (plain: string): number => [...normalize(plain)].length;

/** A password the person TYPES to prove who they are (sign-in, current password). It is only compared, so it is not judged by the
    policy, but a text longer than any password can be is refused before it reaches the expensive hash — by the same count as the policy.
    The issue code is zod's `too_big`, as for any other too long field. */
export const existingPassword = z
  .string()
  .min(1)
  .superRefine((value, ctx) => {
    // A code point is at most 2 UTF-16 units: a text of more than 2 × MAX units is over the guard without even being counted.
    if (value.length > 2 * MAX_PASSWORD_INPUT || [...value].length > MAX_PASSWORD_INPUT || passwordLength(value) > MAX_PASSWORD_LENGTH) {
      ctx.addIssue({ code: 'too_big', origin: 'string', maximum: MAX_PASSWORD_LENGTH, inclusive: true, input: value });
    }
  });

/** Refuses what the policy refuses (more than MAX_PASSWORD_LENGTH): nobody can sign in with such a password, so none is ever stored. */
export function hashPassword(plain: string): Promise<string> {
  if (passwordLength(plain) > MAX_PASSWORD_LENGTH) return Promise.reject(new RangeError('The password is longer than the limit.'));
  return hash(normalize(plain), OPTIONS);
}

/** False for a wrong password AND for a stored value that is not a valid hash — never throws. A password over the limit cannot
    match any stored hash (see hashPassword), so it answers false WITHOUT paying for the 46 MiB hash. */
export async function verifyPassword(stored: string, plain: string): Promise<boolean> {
  if (passwordLength(plain) > MAX_PASSWORD_LENGTH) return false;
  try {
    return await verify(stored, normalize(plain));
  } catch {
    return false;
  }
}

export type PasswordService = {
  hash: (plain: string) => Promise<string>;
  verify: (stored: string, plain: string) => Promise<boolean>;
  /** A valid hash of a random secret nobody knows: verifying against it costs the same as a real check (see login). */
  dummyHash: string;
};

export async function createPasswordService(): Promise<PasswordService> {
  const random = crypto.randomUUID() + crypto.randomUUID();
  return { hash: hashPassword, verify: verifyPassword, dummyHash: await hashPassword(random) };
}

// ---- policy ----------------------------------------------------------------------------------------------------------------

export type PasswordIssue = 'too_short' | 'too_long' | 'too_common' | 'contains_identity' | 'too_repetitive';

/* A SMALL built-in list of the passwords people choose most (English and Turkish). It is a guard against the obvious, NOT a
   check against a breach corpus. */
const COMMON = new Set(
  [
    'password', 'passw0rd', 'parola', 'sifre', 'sifre123', 'parola123', 'qwerty', 'qwertyuiop', 'qwertyuiopasdfghjkl', 'asdfghjkl', 'zxcvbnm',
    'iloveyou', 'welcome', 'letmein', 'admin', 'administrator', 'monkey', 'dragon', 'football', 'baseball', 'master', 'shadow', 'sunshine',
    'princess', 'trustno1', 'changeme', 'default', 'login', 'abc123', 'abcdefghij', 'abcdefghijkl', 'galatasaray', 'fenerbahce', 'besiktas',
    'trabzonspor', 'istanbul', 'ankara', 'turkiye', 'merhaba', 'sevgilim', 'kardesim', 'codr', 'codr2026', 'agency', 'company', 'secret',
    '1234567890', '12345678910', '0123456789', '9876543210', '1q2w3e4r5t', '1qaz2wsx3edc', 'qazwsxedc',
  ].map((p) => p.toLowerCase()),
);

export function checkPasswordPolicy(plain: string, identity: { email?: string; name?: string } = {}): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  const text = normalize(plain);
  const length = passwordLength(plain);
  if (length < MIN_PASSWORD_LENGTH) issues.push('too_short');
  if (length > MAX_PASSWORD_LENGTH) issues.push('too_long');

  const lower = text.toLowerCase();
  const stem = lower.replace(/[\d\W_]{1,6}$/u, ''); // «password1234!» → «password»
  if (COMMON.has(lower) || COMMON.has(stem)) issues.push('too_common');
  if (new Set(lower).size <= 3) issues.push('too_repetitive');

  const parts = new Set<string>();
  if (identity.email) {
    const local = identity.email.split('@')[0]?.toLowerCase() ?? '';
    if (local.length >= 4) parts.add(local);
  }
  for (const word of (identity.name ?? '').toLowerCase().split(/\s+/)) if (word.length >= 4) parts.add(word);
  if ([...parts].some((part) => lower.includes(part))) issues.push('contains_identity');
  return issues;
}
