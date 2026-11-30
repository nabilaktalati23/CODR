import { describe as suite, expect, it } from 'vitest';
import { HttpError } from '../../../api';
import { LOCALES, MESSAGES } from '../../../i18n/messages';
import { describe, fieldMessage, fieldProblems } from './problems';

const clash = (field: string, code = 'email_unavailable') => new HttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });

suite('an e-mail address that cannot be used (UA-3c.1)', () => {
  it('«email_unavailable» is recognised and gets the ONE general message', () => {
    expect(fieldMessage('email_unavailable')).toBe('auth.errors.emailUnavailable');
    expect(describe(clash('ownerEmail'))).toEqual({ key: 'auth.errors.emailUnavailable' });
    expect(fieldProblems(clash('email'), ['name', 'email'])).toEqual({ email: 'auth.errors.emailUnavailable' });
  });

  it('the old code of the browser-only demo («email_taken») gets the same sentence, so nothing in the web still says who holds an address', () => {
    expect(fieldMessage('email_taken')).toBe('auth.errors.emailUnavailable');
  });

  it('is the same message whichever field carries it (a new company\'s Owner, an invited member)', () => {
    const owner = fieldProblems(clash('ownerEmail'), ['ownerEmail']).ownerEmail;
    const invited = fieldProblems(clash('email'), ['email']).email;
    expect(owner).toBe('auth.errors.emailUnavailable');
    expect(invited).toBe(owner);
  });

  it('exists in Turkish, English and Arabic, and the three differ', () => {
    const texts = LOCALES.map((locale) => MESSAGES[locale]['auth.errors.emailUnavailable']);
    for (const text of texts) expect(text, 'a message exists').toBeTruthy();
    expect(new Set(texts).size).toBe(3);
  });

  it('never says that the address belongs to somebody, or to what kind of account: the sentence only says it cannot be used', () => {
    const REVEALING: Record<string, RegExp> = {
      tr: /zaten|kullanılıyor|başka bir hesap|mevcut|kayıtlı|yönetici|platform/i,
      en: /already|in use|another account|exists|taken|registered|admin|platform/i,
      ar: /مستخدم|موجود|مسجّل|مسجل|حساب آخر|مدير|منصة/,
    };
    for (const locale of LOCALES) expect(MESSAGES[locale]['auth.errors.emailUnavailable']!, locale).not.toMatch(REVEALING[locale]!);
  });

  it('the old key that said «already used by another account» is gone from every language', () => {
    for (const locale of LOCALES) expect(Object.keys(MESSAGES[locale]), locale).not.toContain('newCompany.errEmailTaken');
  });

  suite('every other error behaves exactly as before', () => {
    it.each([
      ['required', 'auth.errors.required'],
      ['invalid_email', 'auth.errors.invalidEmail'],
      ['seat_cap_range', 'company.errSeatCapRange'],
      ['seat_cap_below_members', 'company.errBelowMembers'],
      ['seat_cap_reached', 'team.errSeatCap'],
      ['date_order', 'company.errDateOrder'],
      ['key_taken', 'projects.errKeyTaken'],
      ['name_taken', 'clients.errNameTaken'],
      ['cannot_disable_owner', 'team.errOwner'],
      ['some_code_nobody_knows', 'auth.errors.generic'],
    ])('the field code «%s» still reads «%s»', (code, key) => {
      expect(fieldMessage(code)).toBe(key);
      expect(describe(clash('x', code))).toEqual({ key });
    });

    it('failures that are not a field problem keep their own answers', () => {
      expect(describe(new HttpError(0, 'network', 'offline'))).toEqual({ key: 'auth.errors.network' });
      expect(describe(new HttpError(404, 'not_found', 'x'))).toEqual({ key: 'company.errNotFound' });
      expect(describe(new HttpError(429, 'rate_limited', 'x', { retryAfterSeconds: 120 }))).toEqual({ key: 'company.errResendWait', params: { minutes: 2 } });
      expect(describe(new HttpError(400, 'validation_failed', 'x'))).toEqual({ key: 'auth.errors.generic' });
      expect(describe(new HttpError(500, 'internal_error', 'x'))).toEqual({ key: 'auth.errors.generic' });
      expect(describe(new Error('boom'))).toEqual({ key: 'auth.errors.generic' });
    });
  });
});
