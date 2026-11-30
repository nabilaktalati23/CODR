/* The rules of «Teslim Hazırlığı» (ST-07, ST-10) — docs/decisions.md D-40. A pure function: it only looks at what it is given, so every rule
   can be tested without a database. A project is READY exactly when it gives no reason for «not ready». The share of finished tasks is NOT an
   input: «every task done» alone never makes a project ready, and a project with unfinished tasks is never ready whatever else is ticked.

   Reasons (each is a fact the screen can name):
   - no_tasks      the project has no task at all, so there is nothing to deliver;
   - tasks_open    a module still has tasks that are not «done» (a task is done only after a manager's approval, D-38);
   - no_checklist  not a single REQUIRED checklist item exists — nobody has said what «ready» means for this project;
   - item_missing  a required checklist item is not ticked. */

export const KINDS = ['test', 'document', 'file', 'other'] as const;
export type ChecklistKind = (typeof KINDS)[number];

export type ReadinessTask = { moduleId: string; status: 'todo' | 'in_progress' | 'in_review' | 'done' };
export type ReadinessModule = { id: string; name: string; position: number };
export type ReadinessItem = { id: string; moduleId: string | null; kind: ChecklistKind; title: string; required: boolean; done: boolean };

export type Reason =
  | { code: 'no_tasks' }
  | { code: 'tasks_open'; moduleId: string; moduleName: string; open: number; total: number }
  | { code: 'no_checklist' }
  | { code: 'item_missing'; itemId: string; kind: ChecklistKind; title: string; moduleId: string | null };

export type Readiness = {
  ready: boolean;
  reasons: Reason[];
  tasks: { total: number; done: number };
  requirements: { required: number; requiredDone: number };
};

export function evaluateReadiness(input: { modules: ReadinessModule[]; tasks: ReadinessTask[]; items: ReadinessItem[] }): Readiness {
  const reasons: Reason[] = [];
  const done = input.tasks.filter((t) => t.status === 'done').length;

  if (input.tasks.length === 0) reasons.push({ code: 'no_tasks' });
  for (const module of [...input.modules].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
    const own = input.tasks.filter((t) => t.moduleId === module.id);
    const open = own.filter((t) => t.status !== 'done').length;
    if (open > 0) reasons.push({ code: 'tasks_open', moduleId: module.id, moduleName: module.name, open, total: own.length });
  }

  const required = input.items.filter((i) => i.required);
  if (required.length === 0) reasons.push({ code: 'no_checklist' });
  for (const item of required) if (!item.done) reasons.push({ code: 'item_missing', itemId: item.id, kind: item.kind, title: item.title, moduleId: item.moduleId });

  return { ready: reasons.length === 0, reasons, tasks: { total: input.tasks.length, done }, requirements: { required: required.length, requiredDone: required.filter((i) => i.done).length } };
}
