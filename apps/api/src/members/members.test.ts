import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../http/errors.js';
import { memberInviteMail } from '../mail/templates.js';
import { can } from '../auth/policy.js';
import type { Principal } from '../auth/principal.js';
import { INVITABLE_ROLES, parseInvite } from './validation.js';

const fieldsOf = (body: unknown): Array<{ field: string; code: string }> => {
  try {
    parseInvite(body);
  } catch (error) {
    if (error instanceof ApiHttpError) return (error as unknown as { fields: Array<{ field: string; code: string }> }).fields ?? [];
    throw error;
  }
  return [];
};

describe('parseInvite', () => {
  it('accepts a PM and a developer, trims, and lower-cases the e-mail', () => {
    expect(parseInvite({ name: '  Selin Demir ', email: '  Selin@Agency.EXAMPLE ', role: 'developer' })).toEqual({ name: 'Selin Demir', email: 'selin@agency.example', role: 'developer' });
    expect(parseInvite({ name: 'Mert', email: 'mert@a.co', role: 'pm' }).role).toBe('pm');
  });

  it('only PM and developer are invitable', () => {
    expect([...INVITABLE_ROLES]).toEqual(['pm', 'developer']);
    for (const role of ['owner', 'admin', 'PM', '', 'root']) expect(fieldsOf({ name: 'A', email: 'a@b.co', role })).toEqual([{ field: 'role', code: 'invalid_role' }]);
  });

  it('reports every problem at once, by field and code', () => {
    expect(fieldsOf({ name: ' ', email: 'x', role: 'owner' })).toEqual([
      { field: 'name', code: 'required' },
      { field: 'email', code: 'invalid_email' },
      { field: 'role', code: 'invalid_role' },
    ]);
  });

  it('limits: name 120, e-mail 254', () => {
    expect(fieldsOf({ name: 'x'.repeat(120), email: 'a@b.co', role: 'pm' })).toEqual([]);
    expect(fieldsOf({ name: 'x'.repeat(121), email: 'a@b.co', role: 'pm' })).toEqual([{ field: 'name', code: 'too_long' }]);
    expect(fieldsOf({ name: 'A', email: `${'a'.repeat(246)}@b.co`, role: 'pm' })).toEqual([]);
    expect(fieldsOf({ name: 'A', email: `${'a'.repeat(250)}@b.co`, role: 'pm' })).toEqual([{ field: 'email', code: 'invalid_email' }]);
  });

  it.each([[null], [undefined], ['text'], [5], [[]], [{}], [{ name: 'A', email: 'a@b.co', role: 'pm', extra: 1 }], [{ name: 5, email: 'a@b.co', role: 'pm' }]])('refuses the wrong shape %j', (body) => {
    expect(() => parseInvite(body)).toThrow(ApiHttpError);
  });
});

describe('the member invitation e-mail', () => {
  const input = { name: 'Mert', company: 'Atlas', inviter: 'Ayşe Tan', role: 'pm' as const, link: 'https://app.example/activate#token=' + 'A'.repeat(43), ttlHours: 72 };

  it.each(['tr', 'en', 'ar'] as const)('in %s: names the inviter, the company and the role, carries the link on its own line, never a password', (language) => {
    const mail = memberInviteMail(language, 'mert@atlas.example', input);
    expect(mail.to).toBe('mert@atlas.example');
    expect(mail.subject).toContain('Atlas');
    expect(mail.text).toContain('Ayşe Tan');
    expect(mail.text.split('\n')).toContain(input.link);
    expect(mail.text).not.toMatch(/password\s*[:=]|parola\s*[:=]|şifre\s*[:=]/i);
    expect(mail.text).toContain('72');
  });

  it('shows the role in the reader\'s language', () => {
    expect(memberInviteMail('tr', 'a@b.co', input).text).toContain('PM / Takım lideri');
    expect(memberInviteMail('en', 'a@b.co', { ...input, role: 'developer' }).text).toContain('Developer');
    expect(memberInviteMail('ar', 'a@b.co', { ...input, role: 'developer' }).text).toContain('مطوّر');
  });

  it('keeps a hostile name or company on ONE line (no header / line injection)', () => {
    const mail = memberInviteMail('en', 'a@b.co', { ...input, name: 'Mert\r\nBcc: evil@x.co', company: 'At\nlas', inviter: 'Ay\r\nşe' });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text.split('\n').filter((line) => line.startsWith('Bcc:'))).toEqual([]);
  });
});

describe('the policy behind the routes', () => {
  const user = (role: 'owner' | 'pm' | 'developer'): Principal => ({ kind: 'user', sessionId: 's', userId: 'u', role, name: 'N', email: 'e@x.co', company: { id: 'c', name: 'C', language: 'tr' } });
  const admin: Principal = { kind: 'platform_admin', sessionId: 's', adminId: 'a', name: 'N', email: 'e@x.co' };

  it('the Owner/Admin and PMs may list (a developer may not: D-44); only the Owner/Admin may invite or disable; a platform administrator may do none of it', () => {
    for (const role of ['owner', 'pm'] as const) expect(can(user(role), 'members.list')).toBe(true);
    expect(can(user('developer'), 'members.list')).toBe(false);
    expect(can(user('owner'), 'members.invite')).toBe(true);
    expect(can(user('owner'), 'members.disable')).toBe(true);
    for (const role of ['pm', 'developer'] as const) {
      expect(can(user(role), 'members.invite')).toBe(false);
      expect(can(user(role), 'members.disable')).toBe(false);
    }
    for (const action of ['members.list', 'members.invite', 'members.disable'] as const) expect(can(admin, action)).toBe(false);
  });
});
