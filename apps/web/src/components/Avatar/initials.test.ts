import { describe, expect, it } from 'vitest';
import { hashOf, initialsOf } from './initials';

describe('initialsOf', () => {
  it('takes the first letter of the first and of the last word', () => {
    expect(initialsOf('Ayşe Tan', 'tr')).toBe('AT');
    expect(initialsOf('Cem Yıldız', 'tr')).toBe('CY');
    expect(initialsOf('  mehmet   ali   yılmaz ', 'tr')).toBe('MY');
  });

  it('gives one letter for a single word and nothing for an empty or symbol-only name', () => {
    expect(initialsOf('Nur', 'tr')).toBe('N');
    expect(initialsOf('', 'tr')).toBe('');
    expect(initialsOf('   ', 'tr')).toBe('');
    expect(initialsOf('#3 — 42', 'tr')).toBe('');
  });

  it('upper-cases with the active language: Turkish i/ı become İ/I, English stays I', () => {
    expect(initialsOf('ilker ışık', 'tr')).toBe('İI');
    expect(initialsOf('ilker ışık', 'en')).toBe('II');
  });

  it('ignores words that do not start with a letter', () => {
    expect(initialsOf('(QA) Ali Veli', 'tr')).toBe('AV');
    expect(initialsOf('- Ali', 'tr')).toBe('A');
  });

  it('keeps Arabic letters whole, with or without tashkeel, and has no case to change', () => {
    expect(initialsOf('أحمد علي', 'ar')).toBe('أع');
    expect(initialsOf('مُحَمَّد عَلِيّ', 'ar')).toBe('مُعَ');
  });

  it('keeps an accented letter together with its combining mark', () => {
    expect(initialsOf('Éric Dupont', 'en')).toBe('ÉD');
    expect(initialsOf('Zoë', 'en')).toBe('Z');
  });
});

describe('hashOf', () => {
  it('is stable, ignores case and surrounding spaces, and differs between names', () => {
    expect(hashOf('Ayşe Tan')).toBe(hashOf('  ayşe tan '));
    expect(hashOf('Ayşe Tan')).not.toBe(hashOf('Cem Yıldız'));
    expect(hashOf('Ayşe Tan')).toBeGreaterThanOrEqual(0);
  });
});
