import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../http/errors.js';
import { isLegalPair, mayMove, movesFor, STATUSES, type Status } from './moves.js';
import { parseMoveInput } from './validation.js';

const fieldsOf = (work: () => unknown): Array<{ field: string; code: string }> => {
  try {
    work();
  } catch (error) {
    if (error instanceof ApiHttpError) return (error as unknown as { fields?: Array<{ field: string; code: string }> }).fields ?? [];
    throw error;
  }
  return [];
};
const tos = (moves: Array<{ to: Status }>) => moves.map((m) => m.to).sort();

const ASSIGNEE = { isAssignee: true, isManager: false };
const MANAGER = { isAssignee: false, isManager: true };
const MANAGER_AND_ASSIGNEE = { isAssignee: true, isManager: true };
const BYSTANDER = { isAssignee: false, isManager: false };

describe('the workflow: exactly five moves exist', () => {
  it('lists every legal pair and refuses all the others', () => {
    const legal = STATUSES.flatMap((a) => STATUSES.filter((b) => isLegalPair(a, b)).map((b) => `${a}>${b}`)).sort();
    expect(legal).toEqual(['in_progress>in_review', 'in_progress>todo', 'in_review>done', 'in_review>in_progress', 'todo>in_progress']);
    for (const s of STATUSES) expect(isLegalPair(s, s), `${s}>${s}`).toBe(false);
    expect(isLegalPair('todo', 'done')).toBe(false);
    expect(isLegalPair('todo', 'in_review')).toBe(false);
    expect(isLegalPair('done', 'in_progress')).toBe(false); // an approved task is never reopened here
  });
});

describe('who may make which move (D-28)', () => {
  it('the assignee starts, puts back and submits — and can do nothing else', () => {
    expect(tos(movesFor(ASSIGNEE, 'todo', 0, true))).toEqual(['in_progress']);
    expect(tos(movesFor(ASSIGNEE, 'in_progress', 0, true))).toEqual(['in_review', 'todo']);
    expect(movesFor(ASSIGNEE, 'in_review', 0, true)).toEqual([]); // a developer can never approve or send back
    expect(movesFor(ASSIGNEE, 'done', 0, true)).toEqual([]);
  });

  it('the manager / Owner starts and puts back, approves or sends back with a reason — but does NOT submit somebody else\'s work', () => {
    expect(tos(movesFor(MANAGER, 'todo', 0, true))).toEqual(['in_progress']);
    expect(tos(movesFor(MANAGER, 'in_progress', 0, true))).toEqual(['todo']);
    expect(movesFor(MANAGER, 'in_review', 0, true)).toEqual([
      { to: 'done', reasonRequired: false },
      { to: 'in_progress', reasonRequired: true },
    ]);
    expect(movesFor(MANAGER, 'done', 0, true)).toEqual([]);
  });

  it('a manager who is also the assignee has both sets, except that nobody approves their own work (D-37)', () => {
    expect(tos(movesFor(MANAGER_AND_ASSIGNEE, 'in_progress', 0, true))).toEqual(['in_review', 'todo']);
    expect(tos(movesFor(MANAGER_AND_ASSIGNEE, 'in_review', 0, true))).toEqual(['in_progress']);
    expect(mayMove(MANAGER_AND_ASSIGNEE, 'in_review', 'done')).toBe(false);
  });

  it('somebody else on the project may do nothing at all', () => {
    for (const s of STATUSES) expect(movesFor(BYSTANDER, s, 0, true), s).toEqual([]);
  });

  it('only a send-back asks for a reason', () => {
    for (const who of [ASSIGNEE, MANAGER, MANAGER_AND_ASSIGNEE]) {
      for (const s of STATUSES) for (const m of movesFor(who, s, 0, true)) expect(m.reasonRequired, `${s}>${m.to}`).toBe(s === 'in_review' && m.to === 'in_progress');
    }
  });

  it('an unfinished dependency blocks STARTING and nothing else (D-29)', () => {
    expect(movesFor(ASSIGNEE, 'todo', 1, true)).toEqual([]);
    expect(movesFor(MANAGER, 'todo', 3, true)).toEqual([]);
    expect(tos(movesFor(ASSIGNEE, 'in_progress', 2, true))).toEqual(['in_review', 'todo']);
    expect(tos(movesFor(MANAGER, 'in_review', 2, true))).toEqual(['done', 'in_progress']);
  });

  it('a closed board (a project that is not active) allows nothing, for anybody', () => {
    for (const who of [ASSIGNEE, MANAGER, MANAGER_AND_ASSIGNEE]) for (const s of STATUSES) expect(movesFor(who, s, 0, false), s).toEqual([]);
  });

  it('mayMove agrees with movesFor for every combination (dependencies aside)', () => {
    for (const who of [ASSIGNEE, MANAGER, MANAGER_AND_ASSIGNEE, BYSTANDER]) {
      for (const a of STATUSES) {
        const listed = tos(movesFor(who, a, 0, true));
        const allowed = STATUSES.filter((b) => mayMove(who, a, b)).sort();
        expect(allowed, `${JSON.stringify(who)} ${a}`).toEqual(listed);
      }
    }
  });
});

describe('the body of a move', () => {
  it('needs a known target; the reason is optional here, trimmed, and an empty one is none', () => {
    expect(parseMoveInput({ to: 'in_progress' })).toEqual({ to: 'in_progress', reason: null });
    expect(parseMoveInput({ to: 'in_progress', reason: '  Test eksik  ' })).toEqual({ to: 'in_progress', reason: 'Test eksik' });
    expect(parseMoveInput({ to: 'todo', reason: '   ' })).toEqual({ to: 'todo', reason: null });
    expect(parseMoveInput({ to: 'todo', reason: null })).toEqual({ to: 'todo', reason: null });
  });

  it('refuses an unknown target, a reason over 500, unknown keys and the wrong shape', () => {
    expect(() => parseMoveInput({ to: 'archived' })).toThrow(ApiHttpError);
    expect(() => parseMoveInput({})).toThrow(ApiHttpError);
    expect(fieldsOf(() => parseMoveInput({ to: 'in_progress', reason: 'x'.repeat(501) }))).toEqual([{ field: 'reason', code: 'too_long' }]);
    for (const body of [null, [], 'done', { to: 'done', approvedBy: 'me' }, { to: 'done', status: 'done' }]) expect(() => parseMoveInput(body), JSON.stringify(body)).toThrow(ApiHttpError);
  });
});
