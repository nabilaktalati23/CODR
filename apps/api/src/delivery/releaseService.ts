import { pgMessage } from '../db/errors.js';
import type { Database, Tx } from '../db/database.js';
import { ApiHttpError } from '../http/errors.js';
import { mayManage, visible, type UserPrincipal } from '../projects/service.js';
import { UUID } from '../projects/validation.js';
import { evaluateReadiness, type ChecklistKind, type Readiness } from './readiness.js';
import type { ReleaseInput, ReleasePatch } from './releaseValidation.js';
import { databaseNow } from './reviewLinkRevocation.js';
import { stateOf, type ReviewDecision, type ReviewLinkState } from './reviewLinkService.js';

/* Releases (RV-01b…RV-05) — docs/decisions.md D-42. A release is a numbered, FROZEN version of a project (v1.0, v1.1 …).
   - Anybody who may see the project reads its releases. A manager (or the Owner/Admin) prepares the DRAFT; only the project's OWN manager publishes.
   - Publishing happens in ONE transaction: the project must be ready right now (D-40, no manual override), the snapshot is built from the live
     data and written together with the number (given by the database) — the snapshot keeps titles, dates, requirements and file NAMES, never
     file content, and a file appears only if the manager listed it.
   - After that the database refuses every change of the row (D-42). New tasks belong to the NEXT release; this one never moves. */

export type Person = { id: string; name: string };
/** The latest client review link of a release, as the team sees it (RC-2): its state, judged by the database clock, and the client's decision. Only the Owner/Admin and the project's manager
    see it: `null` for everybody else, for a draft, and for a release without a link. It never holds an id, a token, a hash, or the client's name or comment. */
export type ReleaseReview = { state: ReviewLinkState; decision: ReviewDecision | null; decidedAt: string | null };
export type ReleaseSummary = {
  id: string;
  state: 'draft' | 'published';
  label: string | null;
  title: string;
  notes: string | null;
  createdAt: string;
  createdBy: Person;
  publishedAt: string | null;
  publishedBy: Person | null;
  /** Added by RC-2, additive: an older consumer that ignores it keeps working. */
  review: ReleaseReview | null;
};
export type Snapshot = {
  version: 1;
  capturedAt: string;
  project: { key: string; name: string };
  release: { title: string; notes: string | null };
  readiness: { tasks: { total: number; done: number }; requirements: { required: number; requiredDone: number } };
  modules: Array<{ name: string; tasks: Array<{ title: string; area: string; approvedAt: string | null }> }>;
  requirements: Array<{ kind: ChecklistKind; title: string; required: boolean; done: boolean; doneAt: string | null; module: string | null }>;
  files: Array<{ task: string; name: string; contentType: string; sizeBytes: number }>;
};
export type FileCandidate = { id: string; task: string; name: string; contentType: string; sizeBytes: number };
type Project = { id: string; key: string; name: string; status: 'draft' | 'active' | 'archived' };
/** `review`: may manage the client review links of this project's releases (the Owner/Admin or the project's manager). Its own permission: it is NOT `publish`, and it does not follow the project's status.
    (apps/web: `ReleaseCan` and `ReleaseSummary` in src/api/types.ts do not know `review` yet; they must gain it when the review panel is built, RC-4.) */
type Can = { create: boolean; edit: boolean; publish: boolean; review: boolean };

export type ReleaseList = { project: Project; releases: ReleaseSummary[]; can: Can };
export type ReleaseDetail = {
  project: Project;
  release: ReleaseSummary;
  /** The frozen snapshot of a published release; for a draft, what it would contain if it were published right now. */
  snapshot: Snapshot;
  /** Only for a draft: the live gate and the files the manager may choose. */
  draft: { readiness: Readiness; files: FileCandidate[] } | null;
  can: Can;
};

const notFound = () => new ApiHttpError(404, 'not_found', 'Not found.');
const forbidden = () => new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
const invalid = (field: string, code: string) => new ApiHttpError(400, 'validation_failed', 'Some fields are not valid.', { fields: [{ field, code }] });
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

function translate(error: unknown): never {
  const text = pgMessage(error);
  // a unique violation carries no database message, so `text` is the whole Prisma text: look for it first (see db/errors.ts)
  if (text.includes('releases_one_draft_per_project')) throw invalid('release', 'draft_exists');
  if (text.includes('release_closed')) throw invalid('project', 'release_closed');
  if (text.includes('not_project_manager')) throw forbidden();
  if (text.includes('release_immutable')) throw invalid('release', 'already_published');
  throw error;
}

const SUMMARY = { id: true, state: true, minor: true, title: true, notes: true, createdAt: true, publishedAt: true, createdBy: { select: { id: true, name: true } }, publishedBy: { select: { id: true, name: true } } } as const;
type Row = { id: string; state: 'draft' | 'published'; minor: number | null; title: string; notes: string | null; createdAt: Date; publishedAt: Date | null; createdBy: Person; publishedBy: Person | null };
const summaryOf = (r: Row): ReleaseSummary => ({
  id: r.id,
  state: r.state,
  label: r.minor === null ? null : `v1.${r.minor}`,
  title: r.title,
  notes: r.notes,
  createdAt: r.createdAt.toISOString(),
  createdBy: { id: r.createdBy.id, name: r.createdBy.name },
  publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
  publishedBy: r.publishedBy ? { id: r.publishedBy.id, name: r.publishedBy.name } : null,
  review: null, // filled in by `reviewOf` for the people who may see it
});

export function createReleaseService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  async function visibleProject(tx: Tx, principal: UserPrincipal, id: string) {
    if (!UUID.test(id)) throw notFound();
    const row = await tx.project.findFirst({ where: { id, ...visible(principal) }, select: { id: true, key: true, name: true, status: true, managerId: true } });
    if (!row) throw notFound();
    return row;
  }
  const audit = (tx: Tx, principal: UserPrincipal, action: string, projectId: string, details: Record<string, unknown>) =>
    tx.auditLog.create({ data: { actorKind: 'user', actorId: principal.userId, companyId: principal.company.id, action, targetKind: 'project', targetId: projectId, details: details as object }, select: { id: true } });
  const asProject = (p: Project): Project => ({ id: p.id, key: p.key, name: p.name, status: p.status });

  /** The latest review link of each of these releases (by creation, newest first). Nothing is read, and nothing is asked of the clock, unless this person may manage the project's links:
      everybody else gets no entry, so they cannot even tell that a link exists. The columns are named (never the hash), and only the three facts leave this function. */
  async function reviewOf(tx: Tx, principal: UserPrincipal, project: { managerId: string }, releaseIds: string[]): Promise<Map<string, ReleaseReview>> {
    const found = new Map<string, ReleaseReview>();
    if (releaseIds.length === 0 || !mayManage(principal, project)) return found;
    const rows = await tx.reviewLink.findMany({
      where: { releaseId: { in: releaseIds } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { releaseId: true, expiresAt: true, revokedAt: true, decision: true, decidedAt: true },
    });
    if (rows.length === 0) return found;
    const at = await databaseNow(tx);
    for (const row of rows) {
      if (!found.has(row.releaseId)) found.set(row.releaseId, { state: stateOf(row, at), decision: row.decision, decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null });
    }
    return found;
  }

  /** What a release of this project contains RIGHT NOW. The same function builds the preview of a draft and the frozen snapshot. */
  async function capture(tx: Tx, project: Project, release: ReleaseInput, fileIds: string[], at: Date) {
    const [modules, tasks, items, candidates] = await Promise.all([
      tx.projectModule.findMany({ where: { projectId: project.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, name: true, position: true } }),
      tx.projectTask.findMany({ where: { projectId: project.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, moduleId: true, title: true, area: true, status: true, approvedAt: true } }),
      tx.deliveryChecklistItem.findMany({ where: { projectId: project.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, moduleId: true, kind: true, title: true, required: true, done: true, doneAt: true } }),
      // the NAMES of files on approved tasks — the content column is never selected
      tx.taskAttachment.findMany({ where: { projectId: project.id, task: { status: 'done' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, fileName: true, contentType: true, sizeBytes: true, task: { select: { title: true } } } }),
    ]);
    const readiness = evaluateReadiness({ modules, tasks, items });
    const files: FileCandidate[] = candidates.map((f) => ({ id: f.id, task: f.task.title, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes }));
    const moduleName = new Map(modules.map((m) => [m.id, m.name]));
    const chosen = new Set(fileIds);
    const snapshot: Snapshot = {
      version: 1,
      capturedAt: at.toISOString(),
      project: { key: project.key, name: project.name },
      release: { title: release.title, notes: release.notes },
      readiness: { tasks: readiness.tasks, requirements: readiness.requirements },
      modules: modules.map((m) => ({ name: m.name, tasks: tasks.filter((t) => t.moduleId === m.id).map((t) => ({ title: t.title, area: t.area, approvedAt: t.approvedAt ? t.approvedAt.toISOString() : null })) })),
      requirements: items.map((i) => ({ kind: i.kind, title: i.title, required: i.required, done: i.done, doneAt: i.doneAt ? i.doneAt.toISOString() : null, module: i.moduleId ? (moduleName.get(i.moduleId) ?? null) : null })),
      files: files.filter((f) => chosen.has(f.id)).map((f) => ({ task: f.task, name: f.name, contentType: f.contentType, sizeBytes: f.sizeBytes })),
    };
    return { snapshot, readiness, files };
  }

  const canOf = (principal: UserPrincipal, project: { status: string; managerId: string }, hasDraft: boolean): Can => ({
    create: mayManage(principal, project) && project.status === 'active' && !hasDraft,
    edit: mayManage(principal, project) && project.status === 'active',
    publish: project.managerId === principal.userId && project.status === 'active',
    review: mayManage(principal, project),
  });

  async function list(principal: UserPrincipal, projectId: string): Promise<ReleaseList> {
    return db.run(tenant(principal), async (tx) => {
      const project = await visibleProject(tx, principal, projectId);
      const rows = (await tx.release.findMany({ where: { projectId }, select: SUMMARY })) as Row[];
      // the draft first, then the published ones, newest number first
      const number = (r: ReleaseSummary) => Number(r.label?.slice(3) ?? 0);
      const reviews = await reviewOf(tx, principal, project, rows.filter((r) => r.state === 'published').map((r) => r.id));
      const releases = rows.map((r) => ({ ...summaryOf(r), review: reviews.get(r.id) ?? null })).sort((a, b) => (a.state === b.state ? number(b) - number(a) : a.state === 'draft' ? -1 : 1));
      return { project: asProject(project), releases, can: canOf(principal, project, releases.some((r) => r.state === 'draft')) };
    });
  }

  async function detailOf(tx: Tx, principal: UserPrincipal, projectId: string, releaseId: string): Promise<ReleaseDetail> {
    const project = await visibleProject(tx, principal, projectId);
    if (!UUID.test(releaseId)) throw notFound();
    const row = (await tx.release.findFirst({ where: { id: releaseId, projectId }, select: { ...SUMMARY, snapshot: true } })) as (Row & { snapshot: unknown }) | null;
    if (!row) throw notFound();
    const release = { ...summaryOf(row), review: row.state === 'published' ? ((await reviewOf(tx, principal, project, [row.id])).get(row.id) ?? null) : null };
    if (row.state === 'published') return { project: asProject(project), release, snapshot: row.snapshot as Snapshot, draft: null, can: { create: false, edit: false, publish: false, review: mayManage(principal, project) } };
    const live = await capture(tx, asProject(project), { title: row.title, notes: row.notes }, [], now());
    return { project: asProject(project), release, snapshot: live.snapshot, draft: { readiness: live.readiness, files: live.files }, can: { ...canOf(principal, project, true), create: false } };
  }

  async function get(principal: UserPrincipal, projectId: string, releaseId: string): Promise<ReleaseDetail> {
    return db.run(tenant(principal), (tx) => detailOf(tx, principal, projectId, releaseId));
  }

  async function createDraft(principal: UserPrincipal, projectId: string, input: ReleaseInput): Promise<ReleaseDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await visibleProject(tx, principal, projectId);
        if (!mayManage(principal, project)) throw forbidden();
        if (project.status !== 'active') throw invalid('project', 'release_closed');
        const created = await tx.release.create({ data: { companyId: principal.company.id, projectId, createdById: principal.userId, title: input.title, notes: input.notes }, select: { id: true } });
        await audit(tx, principal, 'release.draft_created', projectId, { releaseId: created.id });
        return detailOf(tx, principal, projectId, created.id);
      });
    } catch (error) {
      return translate(error);
    }
  }

  async function draftForChange(tx: Tx, principal: UserPrincipal, projectId: string, releaseId: string) {
    const project = await visibleProject(tx, principal, projectId);
    if (!UUID.test(releaseId)) throw notFound();
    if (!mayManage(principal, project)) throw forbidden();
    const release = await tx.release.findFirst({ where: { id: releaseId, projectId }, select: { id: true, state: true } });
    if (!release) throw notFound();
    if (release.state !== 'draft') throw invalid('release', 'already_published');
    if (project.status !== 'active') throw invalid('project', 'release_closed');
  }

  async function updateDraft(principal: UserPrincipal, projectId: string, releaseId: string, patch: ReleasePatch): Promise<ReleaseDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        await draftForChange(tx, principal, projectId, releaseId);
        const changed = await tx.release.updateMany({ where: { id: releaseId, projectId, state: 'draft' }, data: { ...(patch.title !== undefined ? { title: patch.title } : {}), ...(patch.notes !== undefined ? { notes: patch.notes } : {}) } });
        if (changed.count === 0) throw invalid('release', 'already_published');
        await audit(tx, principal, 'release.draft_changed', projectId, { releaseId });
        return detailOf(tx, principal, projectId, releaseId);
      });
    } catch (error) {
      return translate(error);
    }
  }

  async function discardDraft(principal: UserPrincipal, projectId: string, releaseId: string): Promise<ReleaseList> {
    try {
      await db.run(tenant(principal), async (tx) => {
        await draftForChange(tx, principal, projectId, releaseId);
        const gone = await tx.release.deleteMany({ where: { id: releaseId, projectId, state: 'draft' } });
        if (gone.count === 0) throw invalid('release', 'already_published');
        await audit(tx, principal, 'release.draft_discarded', projectId, { releaseId });
      });
    } catch (error) {
      return translate(error);
    }
    return list(principal, projectId);
  }

  /** One transaction: gate → snapshot → number. Either everything is written or nothing is. */
  async function publish(principal: UserPrincipal, projectId: string, releaseId: string, fileIds: string[]): Promise<ReleaseDetail> {
    try {
      return await db.run(tenant(principal), async (tx) => {
        const project = await visibleProject(tx, principal, projectId);
        if (!UUID.test(releaseId)) throw notFound();
        if (project.managerId !== principal.userId) throw forbidden(); // D-42: the project's own manager, nobody else
        const release = await tx.release.findFirst({ where: { id: releaseId, projectId }, select: { id: true, state: true, title: true, notes: true } });
        if (!release) throw notFound();
        if (release.state !== 'draft') throw invalid('release', 'already_published');
        if (project.status !== 'active') throw invalid('project', 'release_closed');
        const at = now();
        const live = await capture(tx, asProject(project), { title: release.title, notes: release.notes }, fileIds, at);
        if (!live.readiness.ready) throw invalid('project', 'not_ready'); // D-42 (4): no manual override
        const known = new Set(live.files.map((f) => f.id));
        if (fileIds.some((f) => !known.has(f))) throw invalid('fileIds', 'invalid_file');
        const done = await tx.release.updateMany({ where: { id: releaseId, projectId, state: 'draft' }, data: { state: 'published', snapshot: live.snapshot as object, publishedById: principal.userId, publishedAt: at } });
        if (done.count === 0) throw invalid('release', 'already_published');
        await audit(tx, principal, 'release.published', projectId, { releaseId, files: live.snapshot.files.length });
        return detailOf(tx, principal, projectId, releaseId);
      });
    } catch (error) {
      return translate(error);
    }
  }

  return { list, get, createDraft, updateDraft, discardDraft, publish };
}

export type ReleaseService = ReturnType<typeof createReleaseService>;
