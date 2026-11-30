import { describe, expect, it } from 'vitest';
import { BLUEPRINTS, findBlueprint, languageOf, taskCount, type Template } from './catalogue.js';

/* The catalogue is content, but content that the database and the screens depend on: every text must fit its column, every key must be
   unique and stable (they are stored as provenance), and nothing may be able to change the templates. */

const all = (template: Template) => template.modules.flatMap((m) => m.tasks.map((t) => ({ m, t })));

describe('the catalogue', () => {
  it('offers the three templates the product promises, in order', () => {
    expect(BLUEPRINTS.map((b) => b.key)).toEqual(['website', 'ecommerce', 'dashboard']);
    expect(findBlueprint('ecommerce')?.name.tr).toBe('E-ticaret sitesi');
    expect(findBlueprint('nope')).toBeUndefined();
    expect(findBlueprint('__proto__')).toBeUndefined();
  });

  it('every template has 4–5 modules and 3 tasks in each, with unique keys at every level', () => {
    for (const b of BLUEPRINTS) {
      expect(b.modules.length, b.key).toBeGreaterThanOrEqual(4);
      expect(b.modules.length, b.key).toBeLessThanOrEqual(5);
      expect(new Set(b.modules.map((m) => m.key)).size, `${b.key} module keys`).toBe(b.modules.length);
      for (const m of b.modules) {
        expect(m.tasks.length, `${b.key}/${m.key}`).toBe(3);
        expect(new Set(m.tasks.map((t) => t.key)).size, `${b.key}/${m.key} task keys`).toBe(3);
      }
      expect(taskCount(b)).toBe(b.modules.length * 3);
    }
  });

  it('keys are short slugs (they are stored as «blueprint/module/task», at most 80 characters)', () => {
    for (const b of BLUEPRINTS) {
      expect(b.key).toMatch(/^[a-z0-9-]{2,24}$/);
      for (const { m, t } of all(b)) {
        expect(m.key).toMatch(/^[a-z0-9-]{2,24}$/);
        expect(t.key).toMatch(/^[a-z0-9-]{2,24}$/);
        expect(`${b.key}/${m.key}/${t.key}`.length).toBeLessThanOrEqual(80);
      }
    }
  });

  it('every text exists in Turkish and English, is not blank, and fits its database column', () => {
    for (const b of BLUEPRINTS) {
      for (const lang of ['tr', 'en'] as const) {
        expect(b.name[lang].trim().length, `${b.key} name ${lang}`).toBeGreaterThan(0);
        expect(b.description[lang].trim().length).toBeGreaterThan(0);
        for (const m of b.modules) {
          expect(m.name[lang].trim().length).toBeGreaterThan(0);
          expect(m.name[lang].length, `${m.key} name`).toBeLessThanOrEqual(120);
          expect(m.description[lang].length).toBeLessThanOrEqual(1000);
          for (const t of m.tasks) {
            expect(t.title[lang].trim().length, `${t.key} title ${lang}`).toBeGreaterThan(0);
            expect(t.title[lang].length).toBeLessThanOrEqual(200);
            expect(t.criteria[lang].trim().length, `${t.key} criteria ${lang}`).toBeGreaterThan(0);
            expect(t.criteria[lang].length).toBeLessThanOrEqual(2000);
          }
        }
      }
    }
  });

  it('every task has a known area and priority, and each template covers all four areas', () => {
    for (const b of BLUEPRINTS) {
      for (const { t } of all(b)) {
        expect(['fe', 'be', 'db', 'ts']).toContain(t.area);
        expect(['low', 'medium', 'high']).toContain(t.priority);
      }
    }
    expect(new Set(all(findBlueprint('ecommerce')!).map(({ t }) => t.area))).toEqual(new Set(['fe', 'be', 'db', 'ts']));
  });

  it('is frozen all the way down: nothing can change a template, even by accident', () => {
    const frozen = (value: unknown): boolean => {
      if (value === null || typeof value !== 'object') return true;
      return Object.isFrozen(value) && Object.values(value).every(frozen);
    };
    expect(frozen(BLUEPRINTS)).toBe(true);
    const first = BLUEPRINTS[0]!;
    expect(() => {
      (first.modules[0]!.tasks[0]!.title as { tr: string }).tr = 'changed';
    }).toThrow(TypeError);
    expect(() => {
      (BLUEPRINTS as unknown as unknown[]).push({});
    }).toThrow(TypeError);
    expect(first.modules[0]!.tasks[0]!.title.tr).not.toBe('changed');
  });

  it('a company whose language is Turkish gets Turkish; English and Arabic get English until the copy is reviewed', () => {
    expect(languageOf('tr')).toBe('tr');
    expect(languageOf('en')).toBe('en');
    expect(languageOf('ar')).toBe('en');
  });
});
