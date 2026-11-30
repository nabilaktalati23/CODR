import { Prisma } from '../generated/prisma/client.js';
import { findCatalogueModule, languageOf, MODULE_CATALOGUE, type Lang } from '../blueprints/catalogue.js';
import { planOf, type Plan } from '../blueprints/service.js';
import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import type { ModuleAdd, ModulePatch, TaskInput, TaskPatch } from './validation.js';

/* The plan EDITOR (docs/decisions.md D-24…D-27): modules and tasks of a project that is still a DRAFT, who a task is given to, what it
   depends on, and finally PUBLISHING the plan.
   Every change is by the project's manager or the Owner/Admin only, runs in ONE transaction that first locks the project row (so two
   people editing at once are served one after the other: positions and the «no cycles» rule can never be raced), is audited, and
   answers with the whole plan. A project somebody may not see is «not found». The database refuses the same things on its own
   (plan_locked, assignee_not_on_team, dependency_cycle…); this layer only gives them precise answers. */

const MAX_MODULES = 40;
const MAX_TASKS = 400;
const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;
const uuid = (value: string) => {
  if (!UUID.test(value)) throw notFound();
  return value;
};

export type PublishProblem = { code: 'no_modules' | 'empty_module' | 'task_no_criteria' | 'task_no_assignee'; moduleId?: string; taskId?: string };
export type PublishCheck = { ready: boolean; problems: PublishProblem[]; modules: number; tasks: number };

/** What would stop this plan from being published (D-27). Pure: the same function answers the check and guards the publish. */
export function publishProblems(plan: Plan): PublishProblem[] {
  const problems: PublishProblem[] = [];
  if (plan.modules.length === 0) problems.push({ code: 'no_modules' });
  for (const module of plan.modules) {
    if (module.tasks.length === 0) problems.push({ code: 'empty_module', moduleId: module.id });
    for (const task of module.tasks) {
      if (!task.acceptanceCriteria || task.acceptanceCriteria.trim() === '') problems.push({ code: 'task_no_criteria', moduleId: module.id, taskId: task.id });
      if (!task.assignee) problems.push({ code: 'task_no_assignee', moduleId: module.id, taskId: task.id });
    }
  }
  return problems.slice(0, 200);
}

/** What the database says that becomes a precise field answer. */
function translate(error: unknown): never {
  const text = pgMessage(error);
  if (text.includes('plan_locked')) throw invalid('project', 'plan_locked');
  if (text.includes('assignee_not_on_team')) throw invalid('assigneeId', 'assignee_not_on_team');
  if (text.includes('assignee_disabled')) throw invalid('assigneeId', 'assignee_disabled');
  if (text.includes('dependency_cycle')) throw invalid('dependsOn', 'dependency_cycle');
  if (text.includes('too_many_dependencies')) throw invalid('dependsOn', 'too_many');
  throw error;
}

export function createPlanService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  const audit = (tx: Tx, principal: UserPrincipal, action: string, projectId: string, details: Record<string, unknown> = {}) =>
    tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action, targetKind: 'project', targetId: projectId, details: details as object }, select: { id: true } });

  /** Runs `work` for a project this person may change, with the project row locked. `draftOnly`: the plan must still be editable. */
  async function editing<T>(principal: UserPrincipal, projectId: string, draftOnly: boolean, work: (tx: Tx) => Promise<T>): Promise<T> {
    uuid(projectId);
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await tx.project.findFirst({ where: { id: projectId, ...visible(principal) }, select: { id: true, managerId: true } });
        if (!project) throw notFound();
        if (!mayManage(principal, project)) throw forbidden();
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "projects" WHERE "id" = ${projectId}::uuid FOR UPDATE`);
        if (draftOnly) {
          const fresh = await tx.project.findFirst({ where: { id: projectId }, select: { status: true, publishedAt: true } });
          if (!fresh) throw notFound();
          if (fresh.status === 'archived') throw invalid('project', 'archived');
          if (fresh.status !== 'draft' || fresh.publishedAt) throw invalid('project', 'plan_locked');
        }
        return work(tx);
      });
    } catch (error) {
      return translate(error);
    }
  }
  const moduleIn = async (tx: Tx, projectId: string, moduleId: string) => {
    const found = await tx.projectModule.findFirst({ where: { id: uuid(moduleId), projectId } });
    if (!found) throw notFound();
    return found;
  };
  const taskIn = async (tx: Tx, projectId: string, taskId: string) => {
    const found = await tx.projectTask.findFirst({ where: { id: uuid(taskId), projectId } });
    if (!found) throw notFound();
    return found;
  };
  const taskTotals = async (tx: Tx, projectId: string) => ({
    modules: await tx.projectModule.count({ where: { projectId } }),
    tasks: await tx.projectTask.count({ where: { projectId } }),
  });

  // ------------------------------------------------------------------------------------------------------------- the catalogue of single modules
  function catalogue(principal: UserPrincipal) {
    const lang: Lang = languageOf(principal.company.language);
    return {
      modules: MODULE_CATALOGUE.map((entry) => ({
        key: entry.key,
        group: entry.group[lang],
        name: entry.module.name[lang],
        description: entry.module.description[lang],
        taskCount: entry.module.tasks.length,
        tasks: entry.module.tasks.map((t) => ({ title: t.title[lang], area: t.area, priority: t.priority })),
      })),
    };
  }

  // ------------------------------------------------------------------------------------------------------------- modules
  async function addModule(principal: UserPrincipal, projectId: string, input: ModuleAdd): Promise<Plan> {
    const picked = 'catalogueKey' in input ? findCatalogueModule(input.catalogueKey) : undefined;
    if ('catalogueKey' in input && !picked) throw invalid('catalogueKey', 'unknown_module');
    const lang: Lang = languageOf(principal.company.language);
    return editing(principal, projectId, true, async (tx) => {
      const totals = await taskTotals(tx, projectId);
      if (totals.modules >= MAX_MODULES) throw invalid('project', 'too_many_modules');
      if (totals.tasks + (picked?.module.tasks.length ?? 0) > MAX_TASKS) throw invalid('project', 'too_many_tasks');
      const last = await tx.projectModule.findFirst({ where: { projectId }, orderBy: { position: 'desc' }, select: { position: true } });
      const created = await tx.projectModule.create({
        data: picked
          ? { companyId: principal.company.id, projectId, name: picked.module.name[lang], description: picked.module.description[lang], position: (last?.position ?? -1) + 1, sourceKey: picked.key }
          : { companyId: principal.company.id, projectId, name: (input as { name: string }).name, description: (input as { description: string | null }).description, position: (last?.position ?? -1) + 1 },
        select: { id: true },
      });
      if (picked) {
        await tx.projectTask.createMany({
          data: picked.module.tasks.map((t, position) => ({ companyId: principal.company.id, projectId, moduleId: created.id, title: t.title[lang], priority: t.priority, area: t.area, acceptanceCriteria: t.criteria[lang], position, sourceKey: `${picked.key}/${t.key}` })),
        });
      }
      await audit(tx, principal, 'plan.module_added', projectId, picked ? { catalogueKey: picked.key, tasks: picked.module.tasks.length } : { custom: true });
      return planOf(tx, projectId);
    });
  }

  async function updateModule(principal: UserPrincipal, projectId: string, moduleId: string, patch: ModulePatch): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await moduleIn(tx, projectId, moduleId);
      const changed = (Object.keys(patch) as Array<keyof ModulePatch>).filter((k) => patch[k] !== current[k]);
      if (changed.length > 0) {
        await tx.projectModule.update({ where: { id: current.id }, data: patch, select: { id: true } });
        await audit(tx, principal, 'plan.module_updated', projectId, { moduleId, changed });
      }
      return planOf(tx, projectId);
    });
  }

  async function moveModule(principal: UserPrincipal, projectId: string, moduleId: string, direction: 'up' | 'down'): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const all = await tx.projectModule.findMany({ where: { projectId }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, position: true } });
      const index = all.findIndex((m) => m.id === uuid(moduleId));
      if (index < 0) throw notFound();
      const other = all[direction === 'up' ? index - 1 : index + 1];
      if (!other) throw invalid('direction', 'at_edge');
      const mine = all[index]!;
      await tx.projectModule.update({ where: { id: mine.id }, data: { position: other.position }, select: { id: true } });
      await tx.projectModule.update({ where: { id: other.id }, data: { position: mine.position }, select: { id: true } });
      await audit(tx, principal, 'plan.module_moved', projectId, { moduleId, direction });
      return planOf(tx, projectId);
    });
  }

  async function removeModule(principal: UserPrincipal, projectId: string, moduleId: string): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await moduleIn(tx, projectId, moduleId);
      const ids = (await tx.projectTask.findMany({ where: { moduleId: current.id }, select: { id: true } })).map((t) => t.id);
      await tx.projectTaskDependency.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { dependsOnId: { in: ids } }] } });
      await tx.projectTask.deleteMany({ where: { moduleId: current.id } });
      await tx.projectModule.delete({ where: { id: current.id } });
      await audit(tx, principal, 'plan.module_removed', projectId, { moduleId, tasks: ids.length });
      return planOf(tx, projectId);
    });
  }

  // ------------------------------------------------------------------------------------------------------------- tasks
  async function addTask(principal: UserPrincipal, projectId: string, moduleId: string, input: TaskInput): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const parent = await moduleIn(tx, projectId, moduleId);
      if ((await tx.projectTask.count({ where: { projectId } })) >= MAX_TASKS) throw invalid('project', 'too_many_tasks');
      const last = await tx.projectTask.findFirst({ where: { moduleId: parent.id }, orderBy: { position: 'desc' }, select: { position: true } });
      const created = await tx.projectTask.create({
        data: { companyId: principal.company.id, projectId, moduleId: parent.id, ...input, position: (last?.position ?? -1) + 1 },
        select: { id: true },
      });
      await audit(tx, principal, 'plan.task_added', projectId, { moduleId, taskId: created.id });
      return planOf(tx, projectId);
    });
  }

  async function updateTask(principal: UserPrincipal, projectId: string, taskId: string, patch: TaskPatch): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await taskIn(tx, projectId, taskId);
      if (patch.assigneeId) {
        // a task is given by hand to somebody on THIS project's team who can still sign in (D-26)
        const person = await tx.user.findFirst({ where: { id: patch.assigneeId }, select: { id: true, state: true } });
        if (!person) throw invalid('assigneeId', 'unknown_user');
        if (person.state === 'disabled') throw invalid('assigneeId', 'assignee_disabled');
        const project = await tx.project.findFirst({ where: { id: projectId }, select: { managerId: true, members: { select: { userId: true } } } });
        if (project?.managerId !== person.id && !project?.members.some((m) => m.userId === person.id)) throw invalid('assigneeId', 'assignee_not_on_team');
      }
      const changed = (Object.keys(patch) as Array<keyof TaskPatch>).filter((k) => patch[k] !== current[k]);
      if (changed.length > 0) {
        await tx.projectTask.update({ where: { id: current.id }, data: patch, select: { id: true } });
        await audit(tx, principal, 'plan.task_updated', projectId, { taskId, changed });
      }
      return planOf(tx, projectId);
    });
  }

  async function moveTask(principal: UserPrincipal, projectId: string, taskId: string, direction: 'up' | 'down'): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await taskIn(tx, projectId, taskId);
      const all = await tx.projectTask.findMany({ where: { moduleId: current.moduleId }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, position: true } });
      const index = all.findIndex((t) => t.id === current.id);
      const other = all[direction === 'up' ? index - 1 : index + 1];
      if (!other) throw invalid('direction', 'at_edge');
      const mine = all[index]!;
      await tx.projectTask.update({ where: { id: mine.id }, data: { position: other.position }, select: { id: true } });
      await tx.projectTask.update({ where: { id: other.id }, data: { position: mine.position }, select: { id: true } });
      await audit(tx, principal, 'plan.task_moved', projectId, { taskId, direction });
      return planOf(tx, projectId);
    });
  }

  async function removeTask(principal: UserPrincipal, projectId: string, taskId: string): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await taskIn(tx, projectId, taskId);
      await tx.projectTaskDependency.deleteMany({ where: { OR: [{ taskId: current.id }, { dependsOnId: current.id }] } });
      await tx.projectTask.delete({ where: { id: current.id } });
      await audit(tx, principal, 'plan.task_removed', projectId, { taskId });
      return planOf(tx, projectId);
    });
  }

  /** Replaces what a task depends on. Every id must be another task of the SAME project, and the new graph must have no cycle. */
  async function setDependencies(principal: UserPrincipal, projectId: string, taskId: string, dependsOn: string[]): Promise<Plan> {
    return editing(principal, projectId, true, async (tx) => {
      const current = await taskIn(tx, projectId, taskId);
      if (dependsOn.includes(current.id)) throw invalid('dependsOn', 'self');
      const known = await tx.projectTask.findMany({ where: { projectId, id: { in: dependsOn } }, select: { id: true } });
      if (known.length !== dependsOn.length) throw invalid('dependsOn', 'unknown_task');
      // would any chosen task (directly or through others) already depend on THIS task? then it would close a loop
      const edges = await tx.projectTaskDependency.findMany({ where: { projectId, NOT: { taskId: current.id } }, select: { taskId: true, dependsOnId: true } });
      const next = new Map<string, string[]>();
      for (const e of edges) next.set(e.taskId, [...(next.get(e.taskId) ?? []), e.dependsOnId]);
      const seen = new Set<string>();
      const stack = [...dependsOn];
      while (stack.length > 0) {
        const at = stack.pop()!;
        if (at === current.id) throw invalid('dependsOn', 'dependency_cycle');
        if (seen.has(at)) continue;
        seen.add(at);
        stack.push(...(next.get(at) ?? []));
      }
      await tx.projectTaskDependency.deleteMany({ where: { taskId: current.id } });
      if (dependsOn.length > 0) await tx.projectTaskDependency.createMany({ data: dependsOn.map((dependsOnId) => ({ companyId: principal.company.id, projectId, taskId: current.id, dependsOnId })) });
      await audit(tx, principal, 'plan.dependencies_set', projectId, { taskId, count: dependsOn.length });
      return planOf(tx, projectId);
    });
  }

  // ------------------------------------------------------------------------------------------------------------- publishing
  /** For the project's manager / the Owner: what is still missing before the plan can be published. */
  async function check(principal: UserPrincipal, projectId: string): Promise<PublishCheck> {
    uuid(projectId);
    return db.run(tenant(principal), async (tx) => {
      const project = await tx.project.findFirst({ where: { id: projectId, ...visible(principal) }, select: { id: true, managerId: true } });
      if (!project) throw notFound();
      if (!mayManage(principal, project)) throw forbidden();
      const plan = await planOf(tx, projectId);
      const problems = publishProblems(plan);
      return { ready: problems.length === 0, problems, modules: plan.modules.length, tasks: plan.taskCount };
    });
  }

  async function publish(principal: UserPrincipal, projectId: string): Promise<{ plan: Plan }> {
    const at = now();
    return editing(principal, projectId, true, async (tx) => {
      const plan = await planOf(tx, projectId);
      if (publishProblems(plan).length > 0) throw invalid('plan', 'incomplete');
      const project = await tx.project.findFirst({ where: { id: projectId }, select: { key: true, name: true } });
      const last = await tx.projectPlanVersion.findFirst({ where: { projectId }, orderBy: { version: 'desc' }, select: { version: true } });
      const version = (last?.version ?? 0) + 1;
      // the numbered copy: what was agreed, exactly as it was at this moment (never edited afterwards: the database forbids it)
      await tx.projectPlanVersion.create({
        data: {
          companyId: principal.company.id,
          projectId,
          version,
          publishedById: principal.userId,
          publishedAt: at,
          snapshot: { project, publishedAt: at.toISOString(), modules: plan.modules.map((m) => ({ ...m, tasks: m.tasks.map((t) => ({ ...t, assigneeId: t.assignee?.id ?? null })) })) } as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      await tx.project.update({ where: { id: projectId }, data: { status: 'active', publishedAt: at }, select: { id: true } });
      await audit(tx, principal, 'project.published', projectId, { version, modules: plan.modules.length, tasks: plan.taskCount });
      return { plan: await planOf(tx, projectId) };
    });
  }

  return { catalogue, addModule, updateModule, moveModule, removeModule, addTask, updateTask, moveTask, removeTask, setDependencies, check, publish };
}

export type PlanService = ReturnType<typeof createPlanService>;
