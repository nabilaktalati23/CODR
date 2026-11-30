import { z } from 'zod';
import { UUID, fail, id, optionalText, shape, type Issue } from '../projects/validation.js';

/* The rules of the plan editor (modules, tasks, dependencies), with the codes the web app translates. Two steps like everywhere else:
   zod checks the SHAPE (types, no unknown keys, sane lengths), then the VALUES. `null` clears an optional field. */

const required = (field: string, value: string, max: number, issues: Issue[]): string => {
  const trimmed = value.trim();
  if (trimmed === '') issues.push({ field, code: 'required' });
  else if (trimmed.length > max) issues.push({ field, code: 'too_long' });
  return trimmed;
};

export const AREAS = ['fe', 'be', 'db', 'ts'] as const;
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Area = (typeof AREAS)[number];
export type Priority = (typeof PRIORITIES)[number];
export const MAX_DEPENDENCIES = 10;

// ---- modules
export type ModuleAdd = { catalogueKey: string } | { name: string; description: string | null };
export type ModulePatch = { name?: string; description?: string | null };

export function parseModuleAdd(body: unknown): ModuleAdd {
  const input = shape(z.object({ catalogueKey: z.string().max(80).optional(), name: z.string().max(500).optional(), description: z.string().max(5000).nullable().optional() }).strict(), body);
  if ((input.catalogueKey === undefined) === (input.name === undefined)) return fail([{ field: '(body)', code: 'choose_one' }]);
  if (input.catalogueKey !== undefined) {
    if (input.description !== undefined) return fail([{ field: 'description', code: 'not_allowed' }]);
    if (input.catalogueKey.trim() === '') return fail([{ field: 'catalogueKey', code: 'required' }]);
    return { catalogueKey: input.catalogueKey.trim() };
  }
  const issues: Issue[] = [];
  const name = required('name', input.name ?? '', 120, issues);
  const description = optionalText('description', input.description, 1000, issues);
  if (issues.length > 0) fail(issues);
  return { name, description: description ?? null };
}

export function parseModulePatch(body: unknown): ModulePatch {
  const input = shape(z.object({ name: z.string().max(500), description: z.string().max(5000).nullable() }).strict().partial(), body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  const issues: Issue[] = [];
  const out: ModulePatch = {};
  if (input.name !== undefined) out.name = required('name', input.name, 120, issues);
  const description = optionalText('description', input.description, 1000, issues);
  if (description !== undefined) out.description = description;
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseMove(body: unknown): 'up' | 'down' {
  return shape(z.object({ direction: z.enum(['up', 'down']) }).strict(), body).direction;
}

// ---- tasks
export type TaskInput = { title: string; description: string | null; priority: Priority; area: Area; acceptanceCriteria: string | null };
export type TaskPatch = Partial<TaskInput> & { assigneeId?: string | null };

const taskShape = z
  .object({
    title: z.string().max(1000),
    description: z.string().max(5000).nullable(),
    priority: z.enum(PRIORITIES),
    area: z.enum(AREAS),
    acceptanceCriteria: z.string().max(5000).nullable(),
    assigneeId: z.string().max(64).nullable(),
  })
  .strict();

function checkTask(input: Partial<z.infer<typeof taskShape>>): TaskPatch {
  const issues: Issue[] = [];
  const out: TaskPatch = {};
  if (input.title !== undefined) out.title = required('title', input.title, 200, issues);
  const description = optionalText('description', input.description, 2000, issues);
  if (description !== undefined) out.description = description;
  const criteria = optionalText('acceptanceCriteria', input.acceptanceCriteria, 2000, issues);
  if (criteria !== undefined) out.acceptanceCriteria = criteria;
  if (input.priority !== undefined) out.priority = input.priority;
  if (input.area !== undefined) out.area = input.area;
  const assignee = id('assigneeId', input.assigneeId, issues);
  if (assignee !== undefined) out.assigneeId = assignee;
  if (issues.length > 0) fail(issues);
  return out;
}

export function parseTaskCreate(body: unknown): TaskInput {
  const input = shape(taskShape.omit({ assigneeId: true }).partial(), body);
  const issues: Issue[] = [];
  if (input.title === undefined) issues.push({ field: 'title', code: 'required' });
  if (input.area === undefined) issues.push({ field: 'area', code: 'required' });
  if (issues.length > 0) fail(issues);
  const checked = checkTask(input);
  return { title: checked.title!, description: checked.description ?? null, priority: checked.priority ?? 'medium', area: checked.area!, acceptanceCriteria: checked.acceptanceCriteria ?? null };
}

export function parseTaskPatch(body: unknown): TaskPatch {
  const input = shape(taskShape.partial(), body);
  if (Object.keys(input).length === 0) return fail([{ field: '(body)', code: 'nothing_to_change' }]);
  return checkTask(input);
}

export function parseDependencies(body: unknown): string[] {
  const input = shape(z.object({ dependsOn: z.array(z.string().max(64)).max(MAX_DEPENDENCIES + 1) }).strict(), body);
  const issues: Issue[] = [];
  if (input.dependsOn.length > MAX_DEPENDENCIES) issues.push({ field: 'dependsOn', code: 'too_many' });
  if (input.dependsOn.some((value) => !UUID.test(value))) issues.push({ field: 'dependsOn', code: 'invalid_id' });
  if (new Set(input.dependsOn).size !== input.dependsOn.length) issues.push({ field: 'dependsOn', code: 'duplicate' });
  if (issues.length > 0) fail(issues);
  return input.dependsOn;
}
