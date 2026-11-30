import { Prisma } from '../generated/prisma/client.js';
import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import { isLegalPair, mayMove, movesFor, type Move, type Status } from './moves.js';
import type { MoveInput } from './validation.js';

/* The tasks of a project's PUBLISHED plan as a list and a board, and the moves between states (docs/decisions.md D-28…D-31).
   Everybody who may SEE the project sees all its tasks (an invisible project is «not found»); what each person may DO with each task
   is computed here by `movesFor` and sent with the task, so the screen never guesses. A move runs in one transaction, locks the task,
   changes it only if it is still where the caller saw it (compare-and-set), and is audited. */

export type BoardState = 'not_published' | 'open' | 'closed';
export type BoardTask = {
  id: string;
  title: string;
  description: string | null;
  priority: 'low' | 'medium' | 'high';
  area: 'fe' | 'be' | 'db' | 'ts';
  acceptanceCriteria: string | null;
  status: Status;
  statusChangedAt: string;
  returnedReason: string | null;
  approvedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  module: { id: string; name: string };
  assignee: { id: string; name: string } | null;
  dependsOn: Array<{ id: string; title: string; status: Status }>;
  /** What THIS person may do with the task right now. */
  moves: Move[];
};
export type Board = { state: BoardState; tasks: BoardTask[] };

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;
const uuid = (value: string) => {
  if (!UUID.test(value)) throw notFound();
  return value;
};

/** What the database says that becomes a precise answer. */
function translate(error: unknown): never {
  const text = pgMessage(error);
  if (text.includes('board_closed')) throw invalid('project', 'board_closed');
  if (text.includes('invalid_transition')) throw invalid('to', 'invalid_transition');
  if (text.includes('reason_required')) throw invalid('reason', 'required');
  if (text.includes('dependency_not_done')) throw invalid('to', 'dependency_not_done');
  throw error;
}

export function createTaskService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  async function boardOf(tx: Tx, principal: UserPrincipal, project: { id: string; status: 'draft' | 'active' | 'archived'; publishedAt: Date | null; managerId: string }): Promise<Board> {
    // a plan that was never published has no board yet: its tasks are still being planned
    if (project.publishedAt === null) return { state: 'not_published', tasks: [] };
    const rows = await tx.projectTask.findMany({
      where: { projectId: project.id },
      include: { module: { select: { id: true, name: true, position: true } }, assignee: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } } },
    });
    const links = await tx.projectTaskDependency.findMany({ where: { projectId: project.id }, include: { dependsOn: { select: { id: true, title: true, status: true } } }, orderBy: [{ createdAt: 'asc' }, { dependsOnId: 'asc' }] });
    const needs = new Map<string, Array<{ id: string; title: string; status: Status }>>();
    for (const link of links) needs.set(link.taskId, [...(needs.get(link.taskId) ?? []), link.dependsOn]);
    const open = project.status === 'active';
    const manager = mayManage(principal, project);
    rows.sort((a, b) => a.module.position - b.module.position || a.position - b.position || a.id.localeCompare(b.id));
    return {
      state: open ? 'open' : 'closed',
      tasks: rows.map((t) => {
        const dependsOn = needs.get(t.id) ?? [];
        return {
          id: t.id,
          title: t.title,
          description: t.description,
          priority: t.priority,
          area: t.area as BoardTask['area'],
          acceptanceCriteria: t.acceptanceCriteria,
          status: t.status,
          statusChangedAt: t.statusChangedAt.toISOString(),
          returnedReason: t.returnedReason,
          approvedAt: t.approvedAt ? t.approvedAt.toISOString() : null,
          approvedBy: t.approvedBy,
          module: { id: t.module.id, name: t.module.name },
          assignee: t.assignee,
          dependsOn,
          moves: movesFor({ isAssignee: t.assigneeId === principal.userId, isManager: manager }, t.status, dependsOn.filter((d) => d.status !== 'done').length, open),
        };
      }),
    };
  }

  const visibleProject = async (tx: Tx, principal: UserPrincipal, projectId: string) => {
    const project = await tx.project.findFirst({ where: { id: uuid(projectId), ...visible(principal) }, select: { id: true, status: true, publishedAt: true, managerId: true } });
    if (!project) throw notFound();
    return project;
  };

  /** The board of a project this person may see. */
  async function board(principal: UserPrincipal, projectId: string): Promise<Board> {
    return db.run(tenant(principal), async (tx) => boardOf(tx, principal, await visibleProject(tx, principal, projectId)));
  }

  async function move(principal: UserPrincipal, projectId: string, taskId: string, input: MoveInput): Promise<Board> {
    uuid(taskId);
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await visibleProject(tx, principal, projectId);
        // one move at a time per task: the second caller waits and then sees what the first one did
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "project_tasks" WHERE "id" = ${taskId}::uuid FOR UPDATE`);
        const task = await tx.projectTask.findFirst({ where: { id: taskId, projectId }, select: { id: true, status: true, assigneeId: true } });
        if (!task) throw notFound();
        if (project.status !== 'active') throw invalid('project', 'board_closed');
        const from = task.status;
        if (!isLegalPair(from, input.to)) throw invalid('to', 'invalid_transition');
        const who = { isAssignee: task.assigneeId === principal.userId, isManager: mayManage(principal, project) };
        if (!mayMove(who, from, input.to)) throw forbidden();

        const sendingBack = from === 'in_review' && input.to === 'in_progress';
        if (sendingBack && input.reason === null) throw invalid('reason', 'required');
        if (!sendingBack && input.reason !== null) throw invalid('reason', 'not_allowed');

        if (from === 'todo' && input.to === 'in_progress') {
          const open = await tx.projectTaskDependency.count({ where: { taskId, dependsOn: { status: { not: 'done' } } } });
          if (open > 0) throw invalid('to', 'dependency_not_done');
        }

        const at = now();
        const changed = await tx.projectTask.updateMany({
          where: { id: taskId, status: from }, // still where the caller saw it
          data: {
            status: input.to,
            statusChangedAt: at,
            ...(sendingBack ? { returnedReason: input.reason } : {}),
            ...(input.to === 'in_review' ? { returnedReason: null } : {}),
            ...(input.to === 'done' ? { returnedReason: null, approvedAt: at, approvedById: principal.userId } : {}),
          },
        });
        if (changed.count === 0) throw invalid('task', 'already_changed');
        await tx.taskEvent.create({
          data: { companyId: principal.company.id, projectId, taskId, kind: 'status', actorId: principal.userId, fromStatus: from, toStatus: input.to, body: sendingBack ? input.reason : null },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action: 'task.status_changed', targetKind: 'project', targetId: projectId, details: { taskId, from, to: input.to, ...(sendingBack ? { reason: input.reason } : {}) } },
          select: { id: true },
        });
        return boardOf(tx, principal, project);
      });
    } catch (error) {
      return translate(error);
    }
  }

  return { board, move, boardOf };
}

export type TaskService = ReturnType<typeof createTaskService>;
