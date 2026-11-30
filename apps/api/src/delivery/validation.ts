import { z } from 'zod';
import { fail, id, shape, type Issue } from '../projects/validation.js';
import { KINDS, type ChecklistKind } from './readiness.js';

/* A checklist item (ST-08). Two steps like everywhere: zod checks the SHAPE (no unknown keys, an allowed kind), then the VALUES. */

export type ItemInput = { kind: ChecklistKind; title: string; required: boolean; moduleId: string | null };
export type ItemPatch = { kind?: ChecklistKind; title?: string; required?: boolean; moduleId?: string | null; done?: boolean };

const itemShape = z.object({ kind: z.enum(KINDS), title: z.string().max(2000), required: z.boolean(), moduleId: z.string().max(64).nullable(), done: z.boolean() }).strict();

function title(value: string, issues: Issue[]): string {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field: 'title', code: 'required' });
  else if (trimmed.length > 200) issues.push({ field: 'title', code: 'too_long' });
  return trimmed;
}

export function parseItemCreate(body: unknown): ItemInput {
  const input = shape(itemShape.omit({ done: true }).partial({ required: true, moduleId: true }), body);
  const issues: Issue[] = [];
  const out = { kind: input.kind, title: title(input.title, issues), required: input.required ?? true, moduleId: id('moduleId', input.moduleId ?? null, issues) ?? null };
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseItemPatch(body: unknown): ItemPatch {
  const input = shape(itemShape.partial(), body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  const issues: Issue[] = [];
  const out: ItemPatch = {};
  if (input.kind !== undefined) out.kind = input.kind;
  if (input.title !== undefined) out.title = title(input.title, issues);
  if (input.required !== undefined) out.required = input.required;
  if (input.moduleId !== undefined) out.moduleId = id('moduleId', input.moduleId, issues) ?? null;
  if (input.done !== undefined) out.done = input.done;
  if (issues.length > 0) fail(issues);
  return out;
}
