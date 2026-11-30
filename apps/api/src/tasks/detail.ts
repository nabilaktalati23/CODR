import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import { inspectFile, type FileError } from './files.js';
import { movesFor, type Status } from './moves.js';
import type { BoardTask, createTaskService } from './service.js';

/* One task in full (TA-06), its timeline and comments (TA-07), its files (TA-08), «Görevlerim» (TA-09) and the manager's review queue
   (TA-10/11) — docs/decisions.md D-32…D-36. Everybody who may SEE the project sees its tasks' details; who may comment, attach or remove a
   file is computed here and sent with the answer, so the screen never guesses. A project somebody may not see is «not found».
   Comments and files are only added while the project is ACTIVE (the database says the same). */

export type EventView = {
  id: string;
  kind: 'status' | 'comment' | 'attachment';
  actor: { id: string; name: string };
  createdAt: string;
  body: string | null;
  from: Status | null;
  to: Status | null;
  fileName: string | null;
  fileAdded: boolean | null;
};
export type AttachmentView = { id: string; fileName: string; contentType: string; sizeBytes: number; uploadedBy: { id: string; name: string }; createdAt: string; canDelete: boolean };
export type TaskDetail = {
  project: { id: string; key: string; name: string; status: 'draft' | 'active' | 'archived' };
  task: BoardTask;
  events: EventView[];
  attachments: AttachmentView[];
  can: { comment: boolean; attach: boolean };
};
export type MyTask = {
  id: string;
  title: string;
  status: Status;
  priority: 'low' | 'medium' | 'high';
  area: 'fe' | 'be' | 'db' | 'ts';
  statusChangedAt: string;
  returnedReason: string | null;
  module: { id: string; name: string };
  project: { id: string; key: string; name: string };
  waitingFor: string[];
  moves: BoardTask['moves'];
};
export type ReviewItem = {
  id: string;
  title: string;
  acceptanceCriteria: string | null;
  statusChangedAt: string;
  area: 'fe' | 'be' | 'db' | 'ts';
  priority: 'low' | 'medium' | 'high';
  module: { id: string; name: string };
  project: { id: string; key: string; name: string };
  assignee: { id: string; name: string } | null;
  moves: BoardTask['moves'];
};

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;
const uuid = (value: string) => {
  if (!UUID.test(value)) throw notFound();
  return value;
};
const STATUS_ORDER: Record<Status, number> = { in_progress: 0, todo: 1, in_review: 2, done: 3 };
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

function translate(error: unknown): never {
  const text = pgMessage(error);
  if (text.includes('board_closed')) throw invalid('project', 'board_closed');
  if (text.includes('too_many_attachments')) throw invalid('file', 'too_many_files');
  throw error;
}

export function createTaskDetailService(deps: { db: Database; tasks: ReturnType<typeof createTaskService> }) {
  const { db, tasks } = deps;

  const projectOf = async (tx: Tx, principal: UserPrincipal, projectId: string) => {
    const project = await tx.project.findFirst({ where: { id: uuid(projectId), ...visible(principal) }, select: { id: true, key: true, name: true, status: true, publishedAt: true, managerId: true } });
    // a plan that was never published has no task to look at yet
    if (!project || project.publishedAt === null) throw notFound();
    return project;
  };
  const taskOf = async (tx: Tx, projectId: string, taskId: string) => {
    const task = await tx.projectTask.findFirst({ where: { id: uuid(taskId), projectId }, select: { id: true, assigneeId: true } });
    if (!task) throw notFound();
    return task;
  };

  async function detailIn(tx: Tx, principal: UserPrincipal, project: Awaited<ReturnType<typeof projectOf>>, taskId: string): Promise<TaskDetail> {
    const { tasks: all } = await tasks.boardOf(tx, principal, project);
    const task = all.find((t) => t.id === taskId);
    if (!task) throw notFound();
    const manager = mayManage(principal, project);
    const open = project.status === 'active';
    const events = await tx.taskEvent.findMany({ where: { taskId }, include: { actor: { select: { id: true, name: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 });
    const files = await tx.taskAttachment.findMany({
      where: { taskId },
      select: { id: true, fileName: true, contentType: true, sizeBytes: true, uploadedById: true, createdAt: true, uploadedBy: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      project: { id: project.id, key: project.key, name: project.name, status: project.status },
      task,
      events: events.map((e) => ({ id: e.id, kind: e.kind, actor: e.actor, createdAt: e.createdAt.toISOString(), body: e.body, from: e.fromStatus, to: e.toStatus, fileName: e.fileName, fileAdded: e.fileAdded })),
      attachments: files.map((f) => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes, uploadedBy: f.uploadedBy, createdAt: f.createdAt.toISOString(), canDelete: open && (f.uploadedById === principal.userId || manager) })),
      can: { comment: open, attach: open && (task.assignee?.id === principal.userId || manager) },
    };
  }

  const detail = (principal: UserPrincipal, projectId: string, taskId: string) =>
    db.run(tenant(principal), async (tx) => detailIn(tx, principal, await projectOf(tx, principal, projectId), uuid(taskId)));

  /** Runs `work` on a task of a project this person may see, in the tenant scope; answers with the task's whole detail afterwards. */
  async function change(principal: UserPrincipal, projectId: string, taskId: string, work: (tx: Tx, project: Awaited<ReturnType<typeof projectOf>>, task: { id: string; assigneeId: string | null }) => Promise<void>): Promise<TaskDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await projectOf(tx, principal, projectId);
        const task = await taskOf(tx, project.id, taskId);
        await work(tx, project, task);
        return detailIn(tx, principal, project, task.id);
      });
    } catch (error) {
      return translate(error);
    }
  }
  const log = (tx: Tx, principal: UserPrincipal, action: string, projectId: string, details: Record<string, unknown>) =>
    tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action, targetKind: 'project', targetId: projectId, details: details as object }, select: { id: true } });

  // ------------------------------------------------------------------------------------------------------------- comments
  const comment = (principal: UserPrincipal, projectId: string, taskId: string, body: string) =>
    change(principal, projectId, taskId, async (tx, project, task) => {
      if (project.status !== 'active') throw invalid('project', 'board_closed');
      await tx.taskEvent.create({ data: { companyId: principal.company.id, projectId: project.id, taskId: task.id, kind: 'comment', actorId: principal.userId, body }, select: { id: true } });
    });

  // ------------------------------------------------------------------------------------------------------------- files
  const attach = (principal: UserPrincipal, projectId: string, taskId: string, rawName: string, bytes: Uint8Array) =>
    change(principal, projectId, taskId, async (tx, project, task) => {
      if (!(task.assigneeId === principal.userId || mayManage(principal, project))) throw forbidden();
      if (project.status !== 'active') throw invalid('project', 'board_closed');
      const checked = inspectFile(rawName, bytes);
      if ('error' in checked) throw invalid('file', (checked.error satisfies FileError) as string);
      await tx.taskAttachment.create({
        data: { companyId: principal.company.id, projectId: project.id, taskId: task.id, uploadedById: principal.userId, fileName: checked.name, contentType: checked.contentType, sizeBytes: checked.size, sha256: checked.sha256, data: Buffer.from(bytes) },
        select: { id: true },
      });
      await tx.taskEvent.create({ data: { companyId: principal.company.id, projectId: project.id, taskId: task.id, kind: 'attachment', actorId: principal.userId, fileName: checked.name, fileAdded: true }, select: { id: true } });
      await log(tx, principal, 'task.attachment_added', project.id, { taskId: task.id, fileName: checked.name, size: checked.size });
    });

  const detach = (principal: UserPrincipal, projectId: string, taskId: string, attachmentId: string) =>
    change(principal, projectId, taskId, async (tx, project, task) => {
      const file = await tx.taskAttachment.findFirst({ where: { id: uuid(attachmentId), taskId: task.id }, select: { id: true, fileName: true, uploadedById: true } });
      if (!file) throw notFound();
      if (!(file.uploadedById === principal.userId || mayManage(principal, project))) throw forbidden();
      if (project.status !== 'active') throw invalid('project', 'board_closed');
      await tx.taskAttachment.delete({ where: { id: file.id } });
      await tx.taskEvent.create({ data: { companyId: principal.company.id, projectId: project.id, taskId: task.id, kind: 'attachment', actorId: principal.userId, fileName: file.fileName, fileAdded: false }, select: { id: true } });
      await log(tx, principal, 'task.attachment_removed', project.id, { taskId: task.id, fileName: file.fileName });
    });

  /** The bytes of a file of a task this person may see. */
  async function download(principal: UserPrincipal, projectId: string, taskId: string, attachmentId: string) {
    return db.run(tenant(principal), async (tx) => {
      const project = await projectOf(tx, principal, projectId);
      const task = await taskOf(tx, project.id, taskId);
      const file = await tx.taskAttachment.findFirst({ where: { id: uuid(attachmentId), taskId: task.id }, select: { fileName: true, contentType: true, data: true } });
      if (!file) throw notFound();
      return { fileName: file.fileName, contentType: file.contentType, data: Buffer.from(file.data) };
    });
  }

  // ------------------------------------------------------------------------------------------------------------- «Görevlerim»
  async function mine(principal: UserPrincipal): Promise<{ tasks: MyTask[] }> {
    return db.run(tenant(principal), async (tx) => {
      const rows = await tx.projectTask.findMany({
        where: { assigneeId: principal.userId, project: { status: 'active', ...visible(principal) } },
        include: { module: { select: { id: true, name: true } }, project: { select: { id: true, key: true, name: true, managerId: true } } },
        take: 500,
      });
      const links = await tx.projectTaskDependency.findMany({ where: { taskId: { in: rows.map((r) => r.id) } }, include: { dependsOn: { select: { title: true, status: true } } } });
      const waiting = new Map<string, string[]>();
      for (const l of links) if (l.dependsOn.status !== 'done') waiting.set(l.taskId, [...(waiting.get(l.taskId) ?? []), l.dependsOn.title]);
      const out = rows.map((t): MyTask => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        area: t.area as MyTask['area'],
        statusChangedAt: t.statusChangedAt.toISOString(),
        returnedReason: t.returnedReason,
        module: t.module,
        project: { id: t.project.id, key: t.project.key, name: t.project.name },
        waitingFor: waiting.get(t.id) ?? [],
        moves: movesFor({ isAssignee: true, isManager: mayManage(principal, t.project) }, t.status, (waiting.get(t.id) ?? []).length, true),
      }));
      out.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.project.key.localeCompare(b.project.key) || a.title.localeCompare(b.title));
      return { tasks: out };
    });
  }

  // ------------------------------------------------------------------------------------------------------------- the manager's review queue
  async function queue(principal: UserPrincipal): Promise<{ items: ReviewItem[] }> {
    return db.run(tenant(principal), async (tx) => {
      // the Owner/Admin reviews every active project; a PM only the ones they manage (a PM who is only a member reviews nothing)
      const scope = principal.role === 'owner' ? {} : { managerId: principal.userId };
      const rows = await tx.projectTask.findMany({
        where: { status: 'in_review', project: { status: 'active', ...scope } },
        include: {
          module: { select: { id: true, name: true } },
          project: { select: { id: true, key: true, name: true, managerId: true } },
          assignee: { select: { id: true, name: true } },
        },
        orderBy: [{ statusChangedAt: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return {
        items: rows.map((t) => ({
          id: t.id,
          title: t.title,
          acceptanceCriteria: t.acceptanceCriteria,
          statusChangedAt: t.statusChangedAt.toISOString(),
          area: t.area as ReviewItem['area'],
          priority: t.priority,
          module: t.module,
          project: { id: t.project.id, key: t.project.key, name: t.project.name },
          assignee: t.assignee,
          moves: movesFor({ isAssignee: t.assigneeId === principal.userId, isManager: true }, 'in_review', 0, true),
        })),
      };
    });
  }

  return { detail, comment, attach, detach, download, mine, queue };
}

export type TaskDetailService = ReturnType<typeof createTaskDetailService>;
