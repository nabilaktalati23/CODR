import { describe, expect, it } from 'vitest';
import { evaluateReadiness, type ReadinessItem, type ReadinessModule, type ReadinessTask } from './readiness.js';

const modules: ReadinessModule[] = [
  { id: 'm1', name: 'Ödeme', position: 1 },
  { id: 'm2', name: 'Katalog', position: 0 },
];
const task = (moduleId: string, status: ReadinessTask['status'] = 'done'): ReadinessTask => ({ moduleId, status });
const item = (id: string, over: Partial<ReadinessItem> = {}): ReadinessItem => ({ id, moduleId: null, kind: 'test', title: `item ${id}`, required: true, done: true, ...over });
const allDone = [task('m1'), task('m2')];

describe('delivery readiness — pure rules (ST-07 / ST-10)', () => {
  it('is ready only when every task is done AND at least one required item exists AND every required item is ticked', () => {
    const r = evaluateReadiness({ modules, tasks: allDone, items: [item('a'), item('b', { kind: 'document' })] });
    expect(r).toMatchObject({ ready: true, reasons: [], tasks: { total: 2, done: 2 }, requirements: { required: 2, requiredDone: 2 } });
  });

  it('100 % of tasks done is NOT ready by itself: with no checklist the reason is «no_checklist»', () => {
    const r = evaluateReadiness({ modules, tasks: allDone, items: [] });
    expect(r.ready).toBe(false);
    expect(r.reasons).toEqual([{ code: 'no_checklist' }]);
    expect(r.tasks).toEqual({ total: 2, done: 2 });
  });

  it('only optional items do not count as a checklist either', () => {
    const r = evaluateReadiness({ modules, tasks: allDone, items: [item('a', { required: false })] });
    expect(r.reasons).toEqual([{ code: 'no_checklist' }]);
  });

  it('every task done and a required item missing: not ready, and the missing item is named with its kind and module', () => {
    const r = evaluateReadiness({ modules, tasks: allDone, items: [item('a'), item('b', { done: false, kind: 'document', title: 'Devir belgesi', moduleId: 'm1' })] });
    expect(r.ready).toBe(false);
    expect(r.reasons).toEqual([{ code: 'item_missing', itemId: 'b', kind: 'document', title: 'Devir belgesi', moduleId: 'm1' }]);
    expect(r.requirements).toEqual({ required: 2, requiredDone: 1 });
  });

  it('an optional item left unticked never blocks', () => {
    const r = evaluateReadiness({ modules, tasks: allDone, items: [item('a'), item('b', { required: false, done: false })] });
    expect(r.ready).toBe(true);
  });

  it('every required item ticked but a task not done: not ready, per module, in plan order, with counts', () => {
    const r = evaluateReadiness({ modules, tasks: [task('m1', 'in_review'), task('m1'), task('m2', 'todo'), task('m2', 'in_progress'), task('m2')], items: [item('a')] });
    expect(r.ready).toBe(false);
    expect(r.reasons).toEqual([
      { code: 'tasks_open', moduleId: 'm2', moduleName: 'Katalog', open: 2, total: 3 },
      { code: 'tasks_open', moduleId: 'm1', moduleName: 'Ödeme', open: 1, total: 2 },
    ]);
  });

  it('a task waiting for the manager («in_review») is not done', () => {
    expect(evaluateReadiness({ modules, tasks: [task('m1', 'in_review'), task('m2')], items: [item('a')] }).ready).toBe(false);
  });

  it('a project without tasks is not ready, even with a ticked checklist', () => {
    const r = evaluateReadiness({ modules: [], tasks: [], items: [item('a')] });
    expect(r.ready).toBe(false);
    expect(r.reasons).toEqual([{ code: 'no_tasks' }]);
  });

  it('lists every reason at once, so the screen can show all of them', () => {
    const r = evaluateReadiness({ modules, tasks: [task('m1', 'todo')], items: [item('a', { done: false })] });
    expect(r.reasons.map((x) => x.code)).toEqual(['tasks_open', 'item_missing']);
  });

  it('ticking items never changes what the tasks say, and finishing tasks never ticks an item', () => {
    const open = evaluateReadiness({ modules, tasks: [task('m1', 'todo')], items: [item('a')] });
    const finished = evaluateReadiness({ modules, tasks: [task('m1')], items: [item('a', { done: false })] });
    expect(open.reasons.map((x) => x.code)).toEqual(['tasks_open']);
    expect(finished.reasons.map((x) => x.code)).toEqual(['item_missing']);
  });
});
