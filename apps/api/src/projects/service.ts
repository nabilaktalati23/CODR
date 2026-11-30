import type { Principal } from '../auth/principal.js';
import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import type { ClientInput, ClientPatch, Issue, ProjectInput, ProjectPatch, StatusFilter } from './validation.js';

/* Clients and projects of ONE company, and who works on them. Everything runs in the `tenant` database scope (row-level security shows
   only this company's rows). On top of that THIS layer decides, per project (docs/decisions.md D-17, D-18):
     - who SEES a project: the Owner/Admin all of them; a PM the ones they manage or belong to; a developer only the ones they belong to.
       A project somebody may not see is «not found» (404), never «forbidden», which would confirm it exists.
     - who may CHANGE it: the Owner/Admin, or its manager (a PM). A person who sees it but may not change it gets 403.
     - nothing is deleted: a project is archived (D-20), a client is only ever edited.
   Every change is audited in the same transaction. */

export type UserPrincipal = Extract<Principal, { kind: 'user' }>;

export type Person = { id: string; name: string; email: string; role: 'owner' | 'pm' | 'developer' };
export type ClientView = { id: string; name: string; contactName: string | null; contactEmail: string | null; note: string | null; projectCount: number; createdAt: string };
export type ProjectSummary = {
  id: string;
  key: string;
  name: string;
  status: 'draft' | 'active' | 'archived';
  client: { id: string; name: string } | null;
  manager: { id: string; name: string };
  /** the manager plus the members */
  teamSize: number;
  dueDate: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
};
export type ProjectDetail = ProjectSummary & {
  description: string | null;
  createdBy: { id: string; name: string };
  team: { manager: Person; members: Person[] };
  /** true when THIS person may edit, archive and change the team (the Owner/Admin or the manager) */
  canManage: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code } satisfies Issue] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;
const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00Z`);

/** What the database can answer that becomes a precise field error. */
function translateDbError(error: unknown): never {
  const text = `${pgMessage(error)} ${JSON.stringify((error as { meta?: unknown } | null)?.meta ?? {})}`;
  if (text.includes('manager_not_pm') || text.includes('manager_disabled') || text.includes('manager_is_member')) throw invalid('managerId', 'invalid_manager');
  if (text.includes('member_disabled')) throw invalid('userId', 'member_disabled');
  if (text.includes('member_is_manager')) throw invalid('userId', 'is_manager');
  if (text.includes('project_members_pkey')) throw invalid('userId', 'already_member');
  // by the NAME of the constraint, never by a loose word («duplicate KEY value» is in every unique-violation message)
  if (text.includes('projects_company_id_key_key')) throw invalid('key', 'key_taken');
  if (text.includes('clients_company_name_key')) throw invalid('name', 'name_taken');
  throw error;
}

/** D-17: the Owner/Admin sees every project of the company; anybody else only those they manage or belong to. */
export const visible = (principal: UserPrincipal) => (principal.role === 'owner' ? {} : { OR: [{ managerId: principal.userId }, { members: { some: { userId: principal.userId } } }] });
/** D-18: the Owner/Admin, or the project's own manager (who is always a PM or the Owner). Never a developer. */
export const mayManage = (principal: UserPrincipal, project: { managerId: string }) => principal.role === 'owner' || (principal.role === 'pm' && project.managerId === principal.userId);

/** Tasks given to somebody who is about to leave the team: on a DRAFT plan they are simply un-assigned; on a published plan the person
    cannot leave until the task engine lets the tasks be re-assigned (D-26). Returns how many were un-assigned. */
async function releaseTasks(tx: Tx, projectId: string, status: 'draft' | 'active' | 'archived', userId: string, field: string, code: string): Promise<number> {
  const count = await tx.projectTask.count({ where: { projectId, assigneeId: userId } });
  if (count === 0) return 0;
  if (status !== 'draft') throw invalid(field, code);
  await tx.projectTask.updateMany({ where: { projectId, assigneeId: userId }, data: { assigneeId: null } });
  return count;
}

const personOf = (user: { id: string; name: string; email: string; role: 'owner' | 'pm' | 'developer' }): Person => ({ id: user.id, name: user.name, email: user.email, role: user.role });

type ProjectRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: 'draft' | 'active' | 'archived';
  dueDate: Date | null;
  publishedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  managerId: string;
  client: { id: string; name: string } | null;
  manager: { id: string; name: string; email: string; role: 'owner' | 'pm' | 'developer' };
  createdBy: { id: string; name: string };
  members: Array<{ user: { id: string; name: string; email: string; role: 'owner' | 'pm' | 'developer' } }>;
};

const summary = (row: ProjectRow): ProjectSummary => ({
  id: row.id,
  key: row.key,
  name: row.name,
  status: row.status,
  client: row.client ? { id: row.client.id, name: row.client.name } : null,
  manager: { id: row.manager.id, name: row.manager.name },
  teamSize: row.members.length + 1,
  dueDate: row.dueDate ? day(row.dueDate) : null,
  publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
  archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

const INCLUDE = {
  client: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true, email: true, role: true } },
  createdBy: { select: { id: true, name: true } },
  members: { include: { user: { select: { id: true, name: true, email: true, role: true } } }, orderBy: [{ addedAt: 'asc' as const }, { userId: 'asc' as const }] },
};

export function createProjectService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  async function load(tx: Tx, principal: UserPrincipal, id: string): Promise<ProjectRow> {
    if (!UUID.test(id)) throw notFound();
    const row = await tx.project.findFirst({ where: { id, ...visible(principal) }, include: INCLUDE });
    if (!row) throw notFound();
    return row as ProjectRow;
  }
  const detail = (principal: UserPrincipal, row: ProjectRow): ProjectDetail => ({
    ...summary(row),
    description: row.description,
    createdBy: { id: row.createdBy.id, name: row.createdBy.name },
    team: { manager: personOf(row.manager), members: row.members.map((m) => personOf(m.user)) },
    canManage: mayManage(principal, row),
  });
  const audit = (tx: Tx, principal: UserPrincipal, action: string, targetKind: 'project' | 'client', targetId: string, details: Record<string, unknown> = {}) =>
    tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action, targetKind, targetId, details: details as object }, select: { id: true } });
  /** The project exists and is visible; this person may change it; and it is not archived. */
  async function loadForChange(tx: Tx, principal: UserPrincipal, id: string): Promise<ProjectRow> {
    const row = await load(tx, principal, id);
    if (!mayManage(principal, row)) throw forbidden();
    if (row.status === 'archived') throw invalid('project', 'archived');
    return row;
  }
  async function eligibleManager(tx: Tx, managerId: string): Promise<void> {
    const person = await tx.user.findFirst({ where: { id: managerId } });
    if (!person || (person.role !== 'owner' && person.role !== 'pm') || person.state === 'disabled') throw invalid('managerId', 'invalid_manager');
  }
  async function knownClient(tx: Tx, clientId: string): Promise<void> {
    if (!(await tx.client.findFirst({ where: { id: clientId }, select: { id: true } }))) throw invalid('clientId', 'unknown_client');
  }

  // ------------------------------------------------------------------------------------------------------------- projects
  async function list(principal: UserPrincipal, filter: StatusFilter): Promise<{ projects: ProjectSummary[] }> {
    const status = filter === 'open' ? { status: { in: ['draft', 'active'] as Array<'draft' | 'active'> } } : filter === 'all' ? {} : { status: filter };
    return db.run(tenant(principal), async (tx) => {
      const rows = await tx.project.findMany({ where: { ...status, ...visible(principal) }, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 });
      return { projects: (rows as ProjectRow[]).map(summary) };
    });
  }

  async function get(principal: UserPrincipal, id: string): Promise<ProjectDetail> {
    return db.run(tenant(principal), async (tx) => detail(principal, await load(tx, principal, id)));
  }

  async function create(principal: UserPrincipal, input: ProjectInput): Promise<ProjectDetail> {
    // the Owner/Admin may name any manager (default: themselves); a PM can only run what they create themselves
    if (principal.role !== 'owner' && input.managerId !== null && input.managerId !== principal.userId) throw forbidden();
    const managerId = input.managerId ?? principal.userId;
    try {
      return await db.run(tenant(principal), async (tx) => {
        await eligibleManager(tx, managerId);
        if (input.clientId) await knownClient(tx, input.clientId);
        const created = await tx.project.create({
          data: { companyId: principal.company.id, key: input.key, name: input.name, description: input.description, clientId: input.clientId, managerId, createdById: principal.userId, dueDate: input.dueDate ? asDate(input.dueDate) : null },
          select: { id: true },
        });
        await audit(tx, principal, 'project.created', 'project', created.id, { key: input.key, managerId });
        return detail(principal, await load(tx, principal, created.id));
      });
    } catch (error) {
      return translateDbError(error);
    }
  }

  async function update(principal: UserPrincipal, id: string, patch: ProjectPatch): Promise<ProjectDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const row = await loadForChange(tx, principal, id);
        if (patch.managerId !== undefined && principal.role !== 'owner') throw forbidden(); // only the Owner/Admin hands a project to another manager
        if (patch.clientId) await knownClient(tx, patch.clientId);

        const changed: string[] = [];
        const data: Record<string, unknown> = {};
        const set = (field: string, value: unknown) => {
          data[field] = value;
          changed.push(field);
        };
        if (patch.name !== undefined && patch.name !== row.name) set('name', patch.name);
        if (patch.description !== undefined && patch.description !== row.description) set('description', patch.description);
        if (patch.clientId !== undefined && patch.clientId !== (row.client?.id ?? null)) set('clientId', patch.clientId);
        if (patch.dueDate !== undefined && patch.dueDate !== (row.dueDate ? day(row.dueDate) : null)) set('dueDate', patch.dueDate === null ? null : asDate(patch.dueDate));
        const newManager = patch.managerId !== undefined && patch.managerId !== row.managerId ? patch.managerId : null;
        if (newManager) {
          await eligibleManager(tx, newManager);
          // the new manager leaves the team first (a manager is never also a member); the old manager simply stops managing
          await tx.projectMember.deleteMany({ where: { projectId: id, userId: newManager } });
          await releaseTasks(tx, id, row.status, row.managerId, 'managerId', 'manager_has_tasks');
          data.managerId = newManager;
        }
        if (Object.keys(data).length === 0) return detail(principal, row);

        await tx.project.update({ where: { id }, data, select: { id: true } });
        if (changed.length > 0) await audit(tx, principal, 'project.updated', 'project', id, { changed });
        if (newManager) await audit(tx, principal, 'project.manager_changed', 'project', id, { from: row.managerId, to: newManager });
        return detail(principal, await load(tx, principal, id));
      });
    } catch (error) {
      return translateDbError(error);
    }
  }

  async function setArchived(principal: UserPrincipal, id: string, archive: boolean): Promise<ProjectDetail> {
    const at = now();
    return db.run(tenant(principal), async (tx) => {
      const row = await load(tx, principal, id);
      if (!mayManage(principal, row)) throw forbidden();
      if (archive === (row.status === 'archived')) throw invalid('project', 'unchanged');
      // reopening brings the project back to what it was: «active» if its plan was ever published, otherwise still a draft
      const data = archive ? { status: 'archived' as const, archivedAt: at } : { status: row.publishedAt ? ('active' as const) : ('draft' as const), archivedAt: null };
      await tx.project.update({ where: { id }, data, select: { id: true } });
      await audit(tx, principal, archive ? 'project.archived' : 'project.reopened', 'project', id);
      return detail(principal, await load(tx, principal, id));
    });
  }

  // ------------------------------------------------------------------------------------------------------------- team
  async function addMember(principal: UserPrincipal, id: string, userId: string): Promise<ProjectDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const row = await loadForChange(tx, principal, id);
        const person = await tx.user.findFirst({ where: { id: userId } });
        if (!person) throw invalid('userId', 'unknown_user');
        if (person.state === 'disabled') throw invalid('userId', 'member_disabled');
        if (person.id === row.managerId) throw invalid('userId', 'is_manager');
        if (row.members.some((m) => m.user.id === userId)) throw invalid('userId', 'already_member');
        await tx.projectMember.create({ data: { companyId: principal.company.id, projectId: id, userId }, select: { userId: true } });
        await audit(tx, principal, 'project.member_added', 'project', id, { userId });
        return detail(principal, await load(tx, principal, id));
      });
    } catch (error) {
      return translateDbError(error);
    }
  }

  async function removeMember(principal: UserPrincipal, id: string, userId: string): Promise<ProjectDetail> {
    if (!UUID.test(userId)) throw notFound();
    return db.run(tenant(principal), async (tx) => {
      const row = await loadForChange(tx, principal, id);
      if (!row.members.some((m) => m.user.id === userId)) throw notFound();
      const unassigned = await releaseTasks(tx, id, row.status, userId, 'userId', 'member_has_tasks');
      await tx.projectMember.delete({ where: { projectId_userId: { projectId: id, userId } } });
      await audit(tx, principal, 'project.member_removed', 'project', id, unassigned > 0 ? { userId, unassignedTasks: unassigned } : { userId });
      return detail(principal, await load(tx, principal, id));
    });
  }

  // ------------------------------------------------------------------------------------------------------------- clients
  const clientView = (row: { id: string; name: string; contactName: string | null; contactEmail: string | null; note: string | null; createdAt: Date; _count: { projects: number } }): ClientView => ({
    id: row.id,
    name: row.name,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    note: row.note,
    projectCount: row._count.projects,
    createdAt: row.createdAt.toISOString(),
  });

  async function listClients(principal: UserPrincipal): Promise<{ clients: ClientView[] }> {
    return db.run(tenant(principal), async (tx) => {
      const rows = await tx.client.findMany({ include: { _count: { select: { projects: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 1000 });
      return { clients: rows.map(clientView) };
    });
  }

  async function createClient(principal: UserPrincipal, input: ClientInput): Promise<ClientView> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const row = await tx.client.create({ data: { companyId: principal.company.id, ...input }, include: { _count: { select: { projects: true } } } });
        await audit(tx, principal, 'client.created', 'client', row.id);
        return clientView(row);
      });
    } catch (error) {
      return translateDbError(error);
    }
  }

  async function updateClient(principal: UserPrincipal, id: string, patch: ClientPatch): Promise<ClientView> {
    if (!UUID.test(id)) throw notFound();
    try {
      return await db.run(tenant(principal), async (tx) => {
        const current = await tx.client.findFirst({ where: { id } });
        if (!current) throw notFound();
        const changed = (Object.keys(patch) as Array<keyof ClientPatch>).filter((key) => patch[key] !== current[key]);
        const row = await tx.client.update({ where: { id }, data: patch, include: { _count: { select: { projects: true } } } });
        if (changed.length > 0) await audit(tx, principal, 'client.updated', 'client', id, { changed });
        return clientView(row);
      });
    } catch (error) {
      return translateDbError(error);
    }
  }

  return { list, get, create, update, setArchived, addMember, removeMember, listClients, createClient, updateClient };
}

export type ProjectService = ReturnType<typeof createProjectService>;
