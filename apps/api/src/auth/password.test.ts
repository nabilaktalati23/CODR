import { describe, expect, it } from 'vitest';
import { MAX_PASSWORD_LENGTH, checkPasswordPolicy, createPasswordService, hashPassword, verifyPassword } from './password.js';

describe('hashing', () => {
  it('produces an Argon2id hash with a random salt (the same password never hashes the same twice)', async () => {
    const [a, b] = await Promise.all([hashPassword('correct horse battery'), hashPassword('correct horse battery')]);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=47104,t=2,p=1\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct horse battery');
  });

  it('verifies the right password and refuses a wrong one, also by one character or case', async () => {
    const hash = await hashPassword('Correct-Horse-9');
    expect(await verifyPassword(hash, 'Correct-Horse-9')).toBe(true);
    expect(await verifyPassword(hash, 'Correct-Horse-8')).toBe(false);
    expect(await verifyPassword(hash, 'correct-horse-9')).toBe(false);
    expect(await verifyPassword(hash, '')).toBe(false);
  });

  it('treats the same text in different Unicode forms as the same password (NFKC)', async () => {
    const composed = 'Şifre-çok-güvenli-ö1'; // typed on one system
    const decomposed = composed.normalize('NFD'); // the same letters as base + combining marks, typed on another
    const hash = await hashPassword(composed);
    expect(decomposed).not.toBe(composed);
    expect(await verifyPassword(hash, decomposed)).toBe(true);
    const fullWidth = await hashPassword('ＡＢＣ-password-１２３'); // full-width characters
    expect(await verifyPassword(fullWidth, 'ABC-password-123')).toBe(true);
  });

  it('handles Arabic and emoji passwords', async () => {
    const hash = await hashPassword('كلمة-سر-قوية-١٢٣٤ 🔐');
    expect(await verifyPassword(hash, 'كلمة-سر-قوية-١٢٣٤ 🔐')).toBe(true);
    expect(await verifyPassword(hash, 'كلمة-سر-قوية-١٢٣٤')).toBe(false);
  });

  it('answers false (never throws) for a stored value that is not a hash', async () => {
    for (const junk of ['', 'plaintext', '$argon2id$garbage', '$2b$10$abcdefghijklmnopqrstuv', 'x'.repeat(5000)]) {
      expect(await verifyPassword(junk, 'whatever-password')).toBe(false);
    }
  });

  it('gives a dummy hash that is a valid hash nobody can match', async () => {
    const service = await createPasswordService();
    expect(service.dummyHash).toMatch(/^\$argon2id\$/);
    expect(await service.verify(service.dummyHash, 'anything-at-all-123')).toBe(false);
    expect(await service.verify(service.dummyHash, '')).toBe(false);
  });
});

describe('password policy', () => {
  const ok = 'Mavi-Kedi-Pencere-47';

  it('accepts a good passphrase', () => {
    expect(checkPasswordPolicy(ok)).toEqual([]);
    expect(checkPasswordPolicy('كلمة سر طويلة وجميلة 2026')).toEqual([]);
  });

  it('requires at least 10 characters, counting characters (not bytes)', () => {
    expect(checkPasswordPolicy('Abc-123-x')).toContain('too_short'); // 9
    expect(checkPasswordPolicy('Abc-123-xy')).not.toContain('too_short'); // 10
    expect(checkPasswordPolicy('ءءءءءءءءء')).toContain('too_short'); // 9 Arabic letters = 18 bytes, still too short
  });

  it('refuses more than 128 characters (a cheap way to burn CPU)', () => {
    expect(checkPasswordPolicy('a1-'.repeat(60))).toContain('too_long');
    expect(checkPasswordPolicy(`${'Aa1-'.repeat(32)}`)).not.toContain('too_long'); // exactly 128
    expect(MAX_PASSWORD_LENGTH).toBe(128);
  });

  it.each(['password', 'Password1234', 'QWERTYUIOP', 'sifre123', '1234567890', 'galatasaray', 'Istanbul!2026', 'qwertyuiopasdfghjkl'])('refuses the very common «%s»', (value) => {
    expect(checkPasswordPolicy(value)).toContain('too_common');
  });

  it('refuses passwords made of 3 or fewer different characters', () => {
    expect(checkPasswordPolicy('aaaaaaaaaaaa')).toContain('too_repetitive');
    expect(checkPasswordPolicy('abababababab')).toContain('too_repetitive');
    expect(checkPasswordPolicy('abcdabcdabcd')).not.toContain('too_repetitive');
  });

  it('refuses a password that contains the person\'s e-mail name or their name', () => {
    expect(checkPasswordPolicy('ayse.tan-2026-ok', { email: 'ayse.tan@atlas.example', name: 'Ayşe Tan' })).toContain('contains_identity');
    expect(checkPasswordPolicy('xx-Yildiz-2026-xx', { name: 'Cem Yildiz' })).toContain('contains_identity');
    expect(checkPasswordPolicy(ok, { email: 'ayse.tan@atlas.example', name: 'Ayşe Tan' })).toEqual([]);
    expect(checkPasswordPolicy('xx-ali-2026-xxxx', { email: 'ali@x.example', name: 'Ali' })).toEqual([]); // 3-letter names are too short to forbid
  });

  it('reports every problem at once', () => {
    expect(checkPasswordPolicy('aaa')).toEqual(['too_short', 'too_repetitive']);
  });
});
