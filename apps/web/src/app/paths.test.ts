import { describe, expect, it } from 'vitest';
import type { Session } from '../api';
import { PATHS, homeFor, landingFor, safeMemberTarget, safePlatformTarget } from './paths';

describe('safePlatformTarget (where to go after signing in)', () => {
  it.each(['/platform', '/platform/sirketler', '/platform/sirketler/abc-123', '/platform/sirketler?durum=donduruldu', '/platform/denetim?limit=20&action=company.updated'])('accepts «%s»', (path) => {
    expect(safePlatformTarget(path)).toBe(path);
  });

  it.each([
    ['another site', 'https://evil.example/platform'],
    ['a protocol-relative address', '//evil.example'],
    ['a protocol-relative address after the area', '/platform//evil.example'],
    ['a path outside the platform area', '/baska'],
    ['the area name as a prefix of another word', '/platformx'],
    ['a parent-directory trick', '/platform/../auth'],
    ['a script', 'javascript:alert(1)'],
    ['a backslash trick', '/platform\\evil'],
    ['a fragment', '/platform#x'],
    ['spaces / controls', '/platform/a b'],
    ['an empty string', ''],
    ['a number', 42],
    ['nothing', undefined],
    ['null', null],
    ['an object', { from: '/platform' }],
  ])('falls back to the platform home for %s', (_label, candidate) => {
    expect(safePlatformTarget(candidate)).toBe(PATHS.platformHome);
  });

  it('never sends the person back to the old platform sign-in address (it only forwards to the one sign-in page)', () => {
    for (const path of [PATHS.legacyPlatformLogin, `${PATHS.legacyPlatformLogin}?x=1`, `${PATHS.legacyPlatformLogin}/`]) expect(safePlatformTarget(path)).toBe(PATHS.platformHome);
  });
});

describe('safeMemberTarget (where a company member goes after signing in)', () => {
  it.each(['/panel', '/panel/projeler', '/panel/projeler/abc-123', '/panel/ekip?durum=aktif'])('accepts «%s»', (path) => {
    expect(safeMemberTarget(path)).toBe(path);
  });

  it.each([
    ['another site', 'https://evil.example/panel'],
    ['a protocol-relative address', '//evil.example'],
    ['a protocol-relative address after the area', '/panel//evil.example'],
    ['the platform area (not theirs)', '/platform'],
    ['the area name as a prefix of another word', '/panelx'],
    ['a parent-directory trick', '/panel/../auth'],
    ['a script', 'javascript:alert(1)'],
    ['a backslash trick', '/panel\evil'],
    ['a fragment', '/panel#x'],
    ['spaces / controls', '/panel/a b'],
    ['the sign-in page', '/giris'],
    ['an empty string', ''],
    ['a number', 42],
    ['nothing', undefined],
    ['null', null],
    ['an object', { from: '/panel' }],
  ])('falls back to the workspace home for %s', (_label, candidate) => {
    expect(safeMemberTarget(candidate)).toBe(PATHS.memberHome);
  });
});

const person = (role: 'owner' | 'pm' | 'developer'): Session => ({ kind: 'user', user: { id: 'u', name: 'N', email: 'n@x.example', role }, company: { id: 'c', name: 'C', language: 'tr' } });
const BOSS: Session = { kind: 'platform_admin', admin: { id: 'a', name: 'Boss', email: 'boss@platform.example' } };

describe('homeFor (the home of each kind of account, from the session the server answered with)', () => {
  it('Platform Admin → platform dashboard, Owner → company dashboard, PM → project management, Developer → their tasks', () => {
    expect(homeFor(BOSS)).toBe('/platform');
    expect(homeFor(person('owner'))).toBe('/panel');
    expect(homeFor(person('pm'))).toBe('/panel/projeler');
    expect(homeFor(person('developer'))).toBe('/panel/gorevlerim');
  });
});

describe('landingFor (after signing in, or when the sign-in page is opened while signed in)', () => {
  it('goes to the home of the account when there is no specific place, or only the generic workspace home', () => {
    for (const from of [undefined, null, 42, '/panel', '/platform/giris']) expect(landingFor(person('pm'), from)).toBe('/panel/projeler');
    expect(landingFor(person('developer'), '/panel')).toBe('/panel/gorevlerim');
    expect(landingFor(person('owner'), undefined)).toBe('/panel');
    expect(landingFor(BOSS, undefined)).toBe('/platform');
  });

  it('goes back to a specific place the person was heading to — but only inside THEIR OWN space', () => {
    expect(landingFor(person('developer'), '/panel/projeler/abc/gorevler?x=1')).toBe('/panel/projeler/abc/gorevler?x=1');
    expect(landingFor(BOSS, '/platform/sirketler?durum=a')).toBe('/platform/sirketler?durum=a');
    expect(landingFor(person('owner'), '/platform/sirketler')).toBe('/panel'); // a company account never lands in the platform area
    expect(landingFor(BOSS, '/panel/projeler')).toBe('/platform'); // and the platform administrator never lands in a company workspace
  });

  it('ignores every unsafe destination', () => {
    for (const from of ['https://evil.example/', '//evil.example', '/baska', '/panel/../auth', 'javascript:alert(1)']) {
      expect(landingFor(person('pm'), from)).toBe('/panel/projeler');
      expect(landingFor(BOSS, from)).toBe('/platform');
    }
  });
});
