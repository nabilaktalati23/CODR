import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import { evaluateReadiness, type ChecklistKind, type Readiness } from './readiness.js';
import type { ItemInput, ItemPatch } from './validation.js';

/* «Teslimat Merkezi» (ST-08, ST-10) — docs/decisions.md D-40. Everybody who may SEE a project sees its checklist and whether it is ready;
   only its manager and the Owner/Admin add, change, tick or remove an item (README §2.5), and only while the project is ACTIVE (the database
   says the same). Readiness is computed on every request from the tasks and the ticked items: nothing about it is stored. A project somebody
   may not see is «not found». Ticking is the manager's own statement that the thing exists — the system does not look for the file or the test. */

export type ItemView = {
  id: string;
  kind: ChecklistKind;
  title: string;
  required: boolean;
  done: boolean;
  module: { id: string; name: string } | null;
  doneBy: { id: string; name: string } | null;
  doneAt: string | null;
  createdAt: string;
};
export type DeliveryView = {
  project: { id: string; key: string; name: string; status: 'draft' | 'active' | 'archived' };
  modules: Array<{ id: string; name: string }>;
  items: ItemView[];
  readiness: Readiness;
  can: { edit: boolean };
};

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

function translate(error: unknown): never {
  const text = pgMessage(error);
  if (text.includes('checklist_closed')) throw invalid('project', 'checklist_closed');
  if (text.includes('too_many_items')) throw invalid('title', 'too_many_items');
  throw error;
}

const ITEM_SELECT = { id: true, kind: true, title: true, required: true, done: true, moduleId: true, doneAt: true, createdAt: true, module: { select: { id: true, name: true } }, doneBy: { select: { id: true, name: true } } } as const;

export function createDeliveryService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  async function visibleProject(tx: Tx, principal: UserPrincipal, id: string) {
    if (!UUID.test(id)) throw notFound();
    const row = await tx.project.findFirst({ where: { id, ...visible(principal) }, select: { id: true, key: true, name: true, status: true, managerId: true } });
    if (!row) throw notFound();
    return row;
  }
  /** This person may change the checklist of this project, and the project is open (ACTIVE). */
  async function projectForChange(tx: Tx, principal: UserPrincipal, id: string) {
    const project = await visibleProject(tx, principal, id);
    if (!mayManage(principal, project)) throw forbidden();
    if (project.status !== 'active') throw invalid('project', 'checklist_closed');
    return project;
  }
  async function assertModule(tx: Tx, projectId: string, moduleId: string | null) {
    if (moduleId === null) return;
    if (!(await tx.projectModule.findFirst({ where: { id: moduleId, projectId }, select: { id: true } }))) throw invalid('moduleId', 'invalid_module');
  }
  const audit = (tx: Tx, principal: UserPrincipal, action: string, projectId: string, details: Record<string, unknown>) =>
    tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action, targetKind: 'project', targetId: projectId, details: details as object }, select: { id: true } });

  async function viewOf(tx: Tx, principal: UserPrincipal, project: { id: string; key: string; name: string; status: 'draft' | 'active' | 'archived'; managerId: string }): Promise<DeliveryView> {
    const [modules, tasks, rows] = await Promise.all([
      tx.projectModule.findMany({ where: { projectId: project.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, name: true, position: true } }),
      tx.projectTask.findMany({ where: { projectId: project.id }, select: { moduleId: true, status: true } }),
      tx.deliveryChecklistItem.findMany({ where: { projectId: project.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: ITEM_SELECT }),
    ]);
    const items: ItemView[] = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      required: r.required,
      done: r.done,
      module: r.module ? { id: r.module.id, name: r.module.name } : null,
      doneBy: r.doneBy ? { id: r.doneBy.id, name: r.doneBy.name } : null,
      doneAt: r.doneAt ? r.doneAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));
    const readiness = evaluateReadiness({ modules, tasks, items: rows.map((r) => ({ id: r.id, moduleId: r.moduleId, kind: r.kind, title: r.title, required: r.required, done: r.done })) });
    return {
      project: { id: project.id, key: project.key, name: project.name, status: project.status },
      modules: modules.map((m) => ({ id: m.id, name: m.name })),
      items,
      readiness,
      can: { edit: mayManage(principal, project) && project.status === 'active' },
    };
  }

  async function get(principal: UserPrincipal, projectId: string): Promise<DeliveryView> {
    return db.run(tenant(principal), async (tx) => viewOf(tx, principal, await visibleProject(tx, principal, projectId)));
  }

  async function add(principal: UserPrincipal, projectId: string, input: ItemInput): Promise<DeliveryView> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await projectForChange(tx, principal, projectId);
        await assertModule(tx, projectId, input.moduleId);
        const created = await tx.deliveryChecklistItem.create({ data: { companyId: principal.company.id, projectId, ...input }, select: { id: true } });
        await audit(tx, principal, 'delivery.item_added', projectId, { itemId: created.id, kind: input.kind, required: input.required });
        return viewOf(tx, principal, project);
      });
    } catch (error) {
      return translate(error);
    }
  }

  /* Changing WHAT an item asks for (its title, kind or module) takes the tick away: the manager ticked the old requirement, not the new
     one. Changing only «required» or ticking/unticking keeps things as they are. */
  async function update(principal: UserPrincipal, projectId: string, itemId: string, patch: ItemPatch): Promise<DeliveryView> {
    if (!UUID.test(itemId)) throw notFound();
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await projectForChange(tx, principal, projectId);
        const current = await tx.deliveryChecklistItem.findFirst({ where: { id: itemId, projectId }, select: { id: true, kind: true, title: true, moduleId: true, done: true } });
        if (!current) throw notFound();
        if (patch.moduleId !== undefined) await assertModule(tx, projectId, patch.moduleId);
        const meaningChanged = (patch.title !== undefined && patch.title !== current.title) || (patch.kind !== undefined && patch.kind !== current.kind) || (patch.moduleId !== undefined && patch.moduleId !== current.moduleId);
        const done = patch.done ?? (meaningChanged ? false : current.done);
        const ticking = done && !current.done;
        const data = {
          ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.required !== undefined ? { required: patch.required } : {}),
          ...(patch.moduleId !== undefined ? { moduleId: patch.moduleId } : {}),
          ...(done === current.done ? {} : ticking ? { done: true, doneById: principal.userId, doneAt: now() } : { done: false, doneById: null, doneAt: null }),
        };
        // a change of meaning that arrives together with «done: true» is a NEW tick by this person
        const retick = patch.done === true && current.done && meaningChanged;
        const changed = await tx.deliveryChecklistItem.updateMany({ where: { id: itemId, projectId }, data: retick ? { ...data, doneById: principal.userId, doneAt: now() } : data });
        if (changed.count === 0) throw notFound();
        await audit(tx, principal, ticking ? 'delivery.item_ticked' : done !== current.done ? 'delivery.item_unticked' : 'delivery.item_changed', projectId, { itemId });
        return viewOf(tx, principal, project);
      });
    } catch (error) {
      return translate(error);
    }
  }

  async function remove(principal: UserPrincipal, projectId: string, itemId: string): Promise<DeliveryView> {
    if (!UUID.test(itemId)) throw notFound();
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await projectForChange(tx, principal, projectId);
        const gone = await tx.deliveryChecklistItem.deleteMany({ where: { id: itemId, projectId } });
        if (gone.count === 0) throw notFound();
        await audit(tx, principal, 'delivery.item_removed', projectId, { itemId });
        return viewOf(tx, principal, project);
      });
    } catch (error) {
      return translate(error);
    }
  }

  return { get, add, update, remove };
}

export type DeliveryService = ReturnType<typeof createDeliveryService>;
