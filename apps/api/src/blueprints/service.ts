import { Prisma } from '../generated/prisma/client.js';
import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { BLUEPRINTS, findBlueprint, languageOf, taskCount, type Area, type Lang, type Priority, type Template } from './catalogue.js';

/* The Blueprint catalogue (read-only) and its COPY into a project's plan (docs/decisions.md D-21…D-23).
   Applying a Blueprint: only the project's manager or the Owner/Admin, only while the project is a DRAFT, only into an EMPTY plan, in ONE
   transaction that first locks the project row — so two people applying at the same moment can never produce a doubled plan. The text is
   copied in the company's language; the template itself is never touched. A project somebody may not see is «not found». */

export type BlueprintSummary = { key: string; name: string; description: string; moduleCount: number; taskCount: number; modules: Array<{ key: string; name: string; taskCount: number }> };
export type BlueprintDetail = Omit<BlueprintSummary, 'modules'> & {
  modules: Array<{ key: string; name: string; description: string; tasks: Array<{ key: string; title: string; area: Area; priority: Priority; acceptanceCriteria: string }> }>;
};
export type PlanTask = { id: string; title: string; description: string | null; priority: Priority; area: Area; acceptanceCriteria: string | null; position: number; assignee: { id: string; name: string } | null; dependsOn: string[] };
export type Plan = {
  modules: Array<{ id: string; key: string | null; name: string; description: string | null; position: number; tasks: PlanTask[] }>;
  taskCount: number;
  /** The numbered copy taken when the plan was published; NULL while the project is still a draft. */
  version: { number: number; publishedAt: string; publishedBy: { id: string; name: string } } | null;
};

/** A project's whole plan, in order, with who each task is given to and what it depends on. The plan editor answers with it after every change. */
export async function planOf(tx: Tx, projectId: string): Promise<Plan> {
  const modules = await tx.projectModule.findMany({
    where: { projectId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: { tasks: { orderBy: [{ position: 'asc' }, { id: 'asc' }], include: { assignee: { select: { id: true, name: true } } } } },
  });
  const links = await tx.projectTaskDependency.findMany({ where: { projectId }, orderBy: [{ createdAt: 'asc' }, { dependsOnId: 'asc' }], select: { taskId: true, dependsOnId: true } });
  const needs = new Map<string, string[]>();
  for (const link of links) needs.set(link.taskId, [...(needs.get(link.taskId) ?? []), link.dependsOnId]);
  const version = await tx.projectPlanVersion.findFirst({ where: { projectId }, orderBy: { version: 'desc' }, include: { publishedBy: { select: { id: true, name: true } } } });
  return {
    modules: modules.map((m) => ({
      id: m.id,
      key: m.sourceKey,
      name: m.name,
      description: m.description,
      position: m.position,
      tasks: m.tasks.map((t) => ({ id: t.id, title: t.title, description: t.description, priority: t.priority, area: t.area as Area, acceptanceCriteria: t.acceptanceCriteria, position: t.position, assignee: t.assignee, dependsOn: needs.get(t.id) ?? [] })),
    })),
    taskCount: modules.reduce((n, m) => n + m.tasks.length, 0),
    version: version ? { number: version.version, publishedAt: version.publishedAt.toISOString(), publishedBy: version.publishedBy } : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

const summary = (template: Template, lang: Lang): BlueprintSummary => ({
  key: template.key,
  name: template.name[lang],
  description: template.description[lang],
  moduleCount: template.modules.length,
  taskCount: taskCount(template),
  modules: template.modules.map((m) => ({ key: m.key, name: m.name[lang], taskCount: m.tasks.length })),
});
const detail = (template: Template, lang: Lang): BlueprintDetail => ({
  ...summary(template, lang),
  modules: template.modules.map((m) => ({
    key: m.key,
    name: m.name[lang],
    description: m.description[lang],
    tasks: m.tasks.map((t) => ({ key: t.key, title: t.title[lang], area: t.area, priority: t.priority, acceptanceCriteria: t.criteria[lang] })),
  })),
});

export function createBlueprintService(deps: { db: Database }) {
  const { db } = deps;

  const list = (principal: UserPrincipal): { blueprints: BlueprintSummary[] } => ({ blueprints: BLUEPRINTS.map((b) => summary(b, languageOf(principal.company.language))) });
  const get = (principal: UserPrincipal, key: string): BlueprintDetail => {
    const template = findBlueprint(key);
    if (!template) throw notFound();
    return detail(template, languageOf(principal.company.language));
  };

  /** The plan of a project this person may SEE (the Owner/Admin all; a PM or developer theirs). */
  async function plan(principal: UserPrincipal, projectId: string): Promise<Plan> {
    if (!UUID.test(projectId)) throw notFound();
    return db.run(tenant(principal), async (tx) => {
      if (!(await tx.project.findFirst({ where: { id: projectId, ...visible(principal) }, select: { id: true } }))) throw notFound();
      return planOf(tx, projectId);
    });
  }

  async function apply(principal: UserPrincipal, projectId: string, key: string): Promise<Plan> {
    if (!UUID.test(projectId)) throw notFound();
    const template = findBlueprint(key);
    if (!template) throw invalid('blueprintKey', 'unknown_blueprint');
    const lang = languageOf(principal.company.language);
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await tx.project.findFirst({ where: { id: projectId, ...visible(principal) }, select: { id: true, managerId: true } });
        if (!project) throw notFound();
        if (!mayManage(principal, project)) throw forbidden();
        // serialise everybody who changes THIS plan: the second one waits, then sees the plan the first one made
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "projects" WHERE "id" = ${projectId}::uuid FOR UPDATE`);
        const fresh = await tx.project.findFirst({ where: { id: projectId }, select: { status: true, publishedAt: true } });
        if (!fresh) throw notFound();
        if (fresh.status === 'archived') throw invalid('project', 'archived');
        if (fresh.status !== 'draft' || fresh.publishedAt) throw invalid('project', 'plan_locked');
        if ((await tx.projectModule.count({ where: { projectId } })) > 0) throw invalid('project', 'plan_not_empty');

        let tasks = 0;
        for (const [index, m] of template.modules.entries()) {
          const created = await tx.projectModule.create({
            data: { companyId: principal.company.id, projectId, name: m.name[lang], description: m.description[lang], position: index, sourceKey: `${template.key}/${m.key}` },
            select: { id: true },
          });
          await tx.projectTask.createMany({
            data: m.tasks.map((t, position) => ({
              companyId: principal.company.id,
              projectId,
              moduleId: created.id,
              title: t.title[lang],
              priority: t.priority,
              area: t.area,
              acceptanceCriteria: t.criteria[lang],
              position,
              sourceKey: `${template.key}/${m.key}/${t.key}`,
            })),
          });
          tasks += m.tasks.length;
        }
        await tx.auditLog.create({
          data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action: 'project.blueprint_applied', targetKind: 'project', targetId: projectId, details: { blueprint: template.key, modules: template.modules.length, tasks } },
          select: { id: true },
        });
        return planOf(tx, projectId);
      });
    } catch (error) {
      if (pgMessage(error).includes('plan_locked')) throw invalid('project', 'plan_locked');
      throw error;
    }
  }

  return { list, get, plan, apply };
}

export type BlueprintService = ReturnType<typeof createBlueprintService>;
