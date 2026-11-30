import { describe, expect, it } from 'vitest';
import { findCatalogueModule, MODULE_CATALOGUE } from '../blueprints/catalogue.js';
import type { Plan } from '../blueprints/service.js';
import { ApiHttpError } from '../http/errors.js';
import { publishProblems } from './service.js';
import { parseDependencies, parseModuleAdd, parseModulePatch, parseMove, parseTaskCreate, parseTaskPatch } from './validation.js';

const ID = '3f2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5b';
const ID2 = '4a2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5c';
const fieldsOf = (work: () => unknown): Array<{ field: string; code: string }> => {
  try {
    work();
  } catch (error) {
    if (error instanceof ApiHttpError) return (error as unknown as { fields?: Array<{ field: string; code: string }> }).fields ?? [];
    throw error;
  }
  return [];
};

describe('the catalogue of single modules (PR-10)', () => {
  it('offers every module of the three templates plus the extra ones, with unique stable keys', () => {
    expect(MODULE_CATALOGUE.length).toBe(4 + 5 + 4 + 6);
    expect(new Set(MODULE_CATALOGUE.map((m) => m.key)).size).toBe(MODULE_CATALOGUE.length);
    expect(findCatalogueModule('ecommerce/catalog')?.module.name.tr).toBe('Ürün kataloğu');
    expect(findCatalogueModule('extra/auth')?.module.name.en).toBe('Authentication');
    expect(findCatalogueModule('nope')).toBeUndefined();
    expect(findCatalogueModule('__proto__')).toBeUndefined();
  });

  it('every module has three tasks whose texts fit their columns, in both languages, and is frozen', () => {
    for (const entry of MODULE_CATALOGUE) {
      expect(entry.key).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+$/);
      expect(entry.module.tasks.length, entry.key).toBe(3);
      for (const lang of ['tr', 'en'] as const) {
        expect(entry.module.name[lang].length).toBeLessThanOrEqual(120);
        expect(entry.module.description[lang].length).toBeLessThanOrEqual(1000);
        for (const t of entry.module.tasks) {
          expect(t.title[lang].trim().length).toBeGreaterThan(0);
          expect(t.title[lang].length).toBeLessThanOrEqual(200);
          expect(t.criteria[lang].trim().length).toBeGreaterThan(0);
          expect(`${entry.key}/${t.key}`.length).toBeLessThanOrEqual(80);
        }
      }
    }
    expect(Object.isFrozen(MODULE_CATALOGUE)).toBe(true);
    expect(Object.isFrozen(MODULE_CATALOGUE[0]!.module.tasks[0])).toBe(true);
  });
});

describe('validation of a module', () => {
  it('adds either one from the catalogue or a custom one with a name — never both, never neither', () => {
    expect(parseModuleAdd({ catalogueKey: ' extra/auth ' })).toEqual({ catalogueKey: 'extra/auth' });
    expect(parseModuleAdd({ name: '  Ödemeler ', description: ' x ' })).toEqual({ name: 'Ödemeler', description: 'x' });
    expect(parseModuleAdd({ name: 'A' })).toEqual({ name: 'A', description: null });
    expect(fieldsOf(() => parseModuleAdd({}))).toEqual([{ field: '(body)', code: 'choose_one' }]);
    expect(fieldsOf(() => parseModuleAdd({ catalogueKey: 'x', name: 'y' }))).toEqual([{ field: '(body)', code: 'choose_one' }]);
    expect(fieldsOf(() => parseModuleAdd({ catalogueKey: 'x', description: 'y' }))).toEqual([{ field: 'description', code: 'not_allowed' }]);
    expect(fieldsOf(() => parseModuleAdd({ catalogueKey: '  ' }))).toEqual([{ field: 'catalogueKey', code: 'required' }]);
    expect(fieldsOf(() => parseModuleAdd({ name: ' ' }))).toEqual([{ field: 'name', code: 'required' }]);
    expect(fieldsOf(() => parseModuleAdd({ name: 'x'.repeat(121) }))).toEqual([{ field: 'name', code: 'too_long' }]);
    expect(fieldsOf(() => parseModuleAdd({ name: 'A', description: 'x'.repeat(1001) }))).toEqual([{ field: 'description', code: 'too_long' }]);
    for (const body of [null, [], 'x', { name: 'A', companyId: ID }]) expect(() => parseModuleAdd(body)).toThrow(ApiHttpError);
  });

  it('a patch passes only what was sent; null clears the description; empty and unknown keys are refused', () => {
    expect(parseModulePatch({ name: ' Yeni ' })).toEqual({ name: 'Yeni' });
    expect(parseModulePatch({ description: null })).toEqual({ description: null });
    expect(fieldsOf(() => parseModulePatch({}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
    expect(fieldsOf(() => parseModulePatch({ name: ' ' }))).toEqual([{ field: 'name', code: 'required' }]);
    for (const body of [{ position: 3 }, { projectId: ID }]) expect(() => parseModulePatch(body)).toThrow(ApiHttpError);
  });

  it('a move is «up» or «down»', () => {
    expect(parseMove({ direction: 'up' })).toBe('up');
    expect(parseMove({ direction: 'down' })).toBe('down');
    for (const body of [{}, { direction: 'left' }, { direction: 'up', by: 2 }, null]) expect(() => parseMove(body)).toThrow(ApiHttpError);
  });
});

describe('validation of a task', () => {
  it('create: title and area are required; priority defaults to medium; texts are trimmed; empty optionals become null', () => {
    expect(parseTaskCreate({ title: ' Giriş ', area: 'be' })).toEqual({ title: 'Giriş', description: null, priority: 'medium', area: 'be', acceptanceCriteria: null });
    expect(parseTaskCreate({ title: 'T', area: 'fe', priority: 'high', description: ' d ', acceptanceCriteria: '  ' })).toEqual({ title: 'T', description: 'd', priority: 'high', area: 'fe', acceptanceCriteria: null });
    expect(fieldsOf(() => parseTaskCreate({}))).toEqual([{ field: 'title', code: 'required' }, { field: 'area', code: 'required' }]);
    expect(fieldsOf(() => parseTaskCreate({ title: ' ', area: 'fe' }))).toEqual([{ field: 'title', code: 'required' }]);
    expect(fieldsOf(() => parseTaskCreate({ title: 'x'.repeat(201), area: 'fe' }))).toEqual([{ field: 'title', code: 'too_long' }]);
    expect(fieldsOf(() => parseTaskCreate({ title: 'T', area: 'fe', description: 'x'.repeat(2001), acceptanceCriteria: 'y'.repeat(2001) }))).toEqual([
      { field: 'description', code: 'too_long' },
      { field: 'acceptanceCriteria', code: 'too_long' },
    ]);
    for (const body of [{ title: 'T', area: 'qa' }, { title: 'T', area: 'fe', priority: 'urgent' }, { title: 'T', area: 'fe', assigneeId: ID }, { title: 'T', area: 'fe', moduleId: ID }, null, []]) {
      expect(() => parseTaskCreate(body), JSON.stringify(body)).toThrow(ApiHttpError);
    }
  });

  it('patch: only what was sent; null clears; the assignee is a UUID or null', () => {
    expect(parseTaskPatch({ title: ' Yeni ', priority: 'low' })).toEqual({ title: 'Yeni', priority: 'low' });
    expect(parseTaskPatch({ description: null, acceptanceCriteria: null, assigneeId: null })).toEqual({ description: null, acceptanceCriteria: null, assigneeId: null });
    expect(parseTaskPatch({ assigneeId: ID })).toEqual({ assigneeId: ID });
    expect(fieldsOf(() => parseTaskPatch({ assigneeId: 'nope' }))).toEqual([{ field: 'assigneeId', code: 'invalid_id' }]);
    expect(fieldsOf(() => parseTaskPatch({}))).toEqual([{ field: '(body)', code: 'nothing_to_change' }]);
    for (const body of [{ moduleId: ID }, { position: 1 }, { projectId: ID }, { companyId: ID }]) expect(() => parseTaskPatch(body)).toThrow(ApiHttpError);
  });

  it('dependencies: a list of up to ten distinct UUIDs (an empty list clears them)', () => {
    expect(parseDependencies({ dependsOn: [] })).toEqual([]);
    expect(parseDependencies({ dependsOn: [ID, ID2] })).toEqual([ID, ID2]);
    expect(fieldsOf(() => parseDependencies({ dependsOn: [ID, ID] }))).toEqual([{ field: 'dependsOn', code: 'duplicate' }]);
    expect(fieldsOf(() => parseDependencies({ dependsOn: ['nope'] }))).toEqual([{ field: 'dependsOn', code: 'invalid_id' }]);
    expect(fieldsOf(() => parseDependencies({ dependsOn: Array.from({ length: 11 }, (_, i) => `${ID.slice(0, -2)}${String(10 + i)}`) }))).toEqual([{ field: 'dependsOn', code: 'too_many' }]);
    for (const body of [{}, { dependsOn: 'x' }, { dependsOn: [], extra: 1 }, null]) expect(() => parseDependencies(body)).toThrow(ApiHttpError);
  });
});

describe('what stops a plan from being published (PR-14, D-27)', () => {
  const task = (over: Partial<Plan['modules'][number]['tasks'][number]> = {}) => ({ id: 't', title: 'T', description: null, priority: 'medium' as const, area: 'fe' as const, acceptanceCriteria: 'ok', position: 0, assignee: { id: 'u', name: 'U' }, dependsOn: [], ...over });
  const plan = (modules: Plan['modules']): Plan => ({ modules, taskCount: modules.reduce((n, m) => n + m.tasks.length, 0), version: null });
  const mod = (tasks: Array<ReturnType<typeof task>>, id = 'm'): Plan['modules'][number] => ({ id, key: null, name: 'M', description: null, position: 0, tasks });

  it('a complete plan has no problem', () => {
    expect(publishProblems(plan([mod([task()])]))).toEqual([]);
  });

  it('no module, an empty module, a task without acceptance criteria (blank counts), a task without an assignee', () => {
    expect(publishProblems(plan([]))).toEqual([{ code: 'no_modules' }]);
    expect(publishProblems(plan([mod([], 'm1')]))).toEqual([{ code: 'empty_module', moduleId: 'm1' }]);
    expect(publishProblems(plan([mod([task({ id: 'a', acceptanceCriteria: null })], 'm1')]))).toEqual([{ code: 'task_no_criteria', moduleId: 'm1', taskId: 'a' }]);
    expect(publishProblems(plan([mod([task({ id: 'a', acceptanceCriteria: '   ' })], 'm1')]))).toEqual([{ code: 'task_no_criteria', moduleId: 'm1', taskId: 'a' }]);
    expect(publishProblems(plan([mod([task({ id: 'a', assignee: null })], 'm1')]))).toEqual([{ code: 'task_no_assignee', moduleId: 'm1', taskId: 'a' }]);
  });

  it('reports every problem at once, in plan order, and caps the list', () => {
    const problems = publishProblems(plan([mod([task({ id: 'a', assignee: null, acceptanceCriteria: null })], 'm1'), mod([], 'm2')]));
    expect(problems.map((p) => p.code)).toEqual(['task_no_criteria', 'task_no_assignee', 'empty_module']);
    const many = plan([mod(Array.from({ length: 300 }, (_, i) => task({ id: `t${i}`, assignee: null })))]);
    expect(publishProblems(many)).toHaveLength(200);
  });
});
