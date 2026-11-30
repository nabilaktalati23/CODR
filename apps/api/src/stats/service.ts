import type { Database } from '../db/database.js';
import { visible, type UserPrincipal } from '../projects/service.js';
import { AREAS } from '../plan/validation.js';

/* The numbers of the overview (ST-01, ST-02) — docs/decisions.md D-38. Everything is COUNTED in the database from the tasks of the ACTIVE
   projects this person sees (D-17); nothing is stored and nothing is estimated:
   - a task counts as finished only when its status is «done», and the database lets a task become «done» only through a manager's approval;
   - the share of a group is done ÷ total, and it is `null` (not 0 %) when the group has no task, so an empty area never shows a made-up figure;
   - «overdue» is a project whose due DATE has passed while it still has unfinished tasks (tasks have no dates of their own);
   - «waiting for review» is every task in review in scope, whoever may approve it. */

export type Counts = { total: number; todo: number; inProgress: number; inReview: number; done: number; percent: number | null };
export type AreaProgress = { area: (typeof AREAS)[number]; total: number; done: number; percent: number | null };
export type OverdueProject = { id: string; key: string; name: string; dueDate: string; openTasks: number };
export type ProjectHealth = { id: string; key: string; name: string; client: string | null; done: number; total: number; percent: number | null; dueDate: string | null; overdue: boolean };
export type ActivityItem = {
  id: string;
  kind: 'status' | 'comment' | 'attachment';
  at: string;
  actor: { id: string; name: string };
  task: { id: string; title: string };
  project: { id: string; key: string };
  from: string | null;
  to: string | null;
  fileAdded: boolean | null;
};
export type Overview = {
  projects: { active: number; overdue: number };
  tasks: Counts;
  areas: AreaProgress[];
  review: { waiting: number; oldestSince: string | null };
  overdue: OverdueProject[];
  /** every active project with its own done ÷ total (at most 8, the least finished first) */
  health: ProjectHealth[];
  /** the latest happenings on the tasks in scope: moves, comments, files (at most 8) */
  activity: ActivityItem[];
  mine: { open: number; inReview: number; returned: number };
  /** tasks APPROVED in the last 7 days and in the 7 days before them (a real count of approvals, D-41) */
  week: { approved: number; approvedBefore: number };
};

/** «Onay eğilimi» window: day = the last 24 hours in 24 hourly buckets, week = 7 daily buckets, month = 30 daily buckets. */
export const PERIODS = ['day', 'week', 'month'] as const;
export type Period = (typeof PERIODS)[number];
const WINDOW: Record<Period, { buckets: number; unit: number }> = { day: { buckets: 24, unit: 3_600_000 }, week: { buckets: 7, unit: 86_400_000 }, month: { buckets: 30, unit: 86_400_000 } };
export type Approvals = { period: Period; total: number; buckets: Array<{ at: string; approved: number }> };

const percent = (done: number, total: number): number | null => (total === 0 ? null : Math.round((done / total) * 100));
const tenant = (principal: UserPrincipal) => ({ scope: 'tenant', companyId: principal.company.id }) as const;

export function createStatsService(deps: { db: Database; now: () => Date }) {
  const { db, now } = deps;

  async function overview(principal: UserPrincipal): Promise<Overview> {
    return db.run(tenant(principal), async (tx) => {
      const inScope = { project: { status: 'active' as const, ...visible(principal) } };
      const projects = await tx.project.findMany({ where: { status: 'active', ...visible(principal) }, select: { id: true, key: true, name: true, dueDate: true, client: { select: { name: true } } }, take: 500 });
      const grouped = await tx.projectTask.groupBy({ by: ['area', 'status'], where: inScope, _count: { _all: true } });
      const waiting = await tx.projectTask.aggregate({ where: { ...inScope, status: 'in_review' }, _count: { _all: true }, _min: { statusChangedAt: true } });
      const mine = await tx.projectTask.findMany({ where: { ...inScope, assigneeId: principal.userId, status: { not: 'done' } }, select: { status: true, returnedReason: true }, take: 2000 });

      const t0 = now().getTime();
      const DAY = 86_400_000;
      const since = (days: number) => new Date(t0 - days * DAY);
      const approved = await tx.projectTask.count({ where: { ...inScope, status: 'done', approvedAt: { gt: since(7), lte: new Date(t0) } } });
      const approvedBefore = await tx.projectTask.count({ where: { ...inScope, status: 'done', approvedAt: { gt: since(14), lte: since(7) } } });

      const perProject = await tx.projectTask.groupBy({ by: ['projectId', 'status'], where: inScope, _count: { _all: true } });
      const events = await tx.taskEvent.findMany({
        where: { task: inScope },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: { id: true, kind: true, createdAt: true, fromStatus: true, toStatus: true, fileAdded: true, actor: { select: { id: true, name: true } }, task: { select: { id: true, title: true, project: { select: { id: true, key: true } } } } },
      });

      const by = (area: string | null, status?: string) => grouped.filter((g) => (area === null || g.area === area) && (status === undefined || g.status === status)).reduce((n, g) => n + g._count._all, 0);
      const total = by(null);
      const done = by(null, 'done');
      const today = now().toISOString().slice(0, 10);
      const late = projects.filter((p) => p.dueDate !== null && p.dueDate.toISOString().slice(0, 10) < today);
      const open = late.length === 0 ? [] : await tx.projectTask.groupBy({ by: ['projectId'], where: { projectId: { in: late.map((p) => p.id) }, status: { not: 'done' } }, _count: { _all: true } });
      const overdue = late
        .map((p) => ({ id: p.id, key: p.key, name: p.name, dueDate: p.dueDate!.toISOString().slice(0, 10), openTasks: open.find((o) => o.projectId === p.id)?._count._all ?? 0 }))
        .filter((p) => p.openTasks > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));

      const lateIds = new Set(overdue.map((p) => p.id));
      const count = (projectId: string, status?: string) => perProject.filter((g) => g.projectId === projectId && (status === undefined || g.status === status)).reduce((n, g) => n + g._count._all, 0);
      const health = projects
        .map((p) => ({ id: p.id, key: p.key, name: p.name, client: p.client?.name ?? null, done: count(p.id, 'done'), total: count(p.id), percent: percent(count(p.id, 'done'), count(p.id)), dueDate: p.dueDate ? p.dueDate.toISOString().slice(0, 10) : null, overdue: lateIds.has(p.id) }))
        .sort((a, b) => (a.percent ?? 101) - (b.percent ?? 101) || a.key.localeCompare(b.key))
        .slice(0, 8);

      return {
        projects: { active: projects.length, overdue: overdue.length },
        tasks: { total, todo: by(null, 'todo'), inProgress: by(null, 'in_progress'), inReview: by(null, 'in_review'), done, percent: percent(done, total) },
        areas: AREAS.map((area) => ({ area, total: by(area), done: by(area, 'done'), percent: percent(by(area, 'done'), by(area)) })),
        review: { waiting: waiting._count._all, oldestSince: waiting._min.statusChangedAt?.toISOString() ?? null },
        overdue: overdue.slice(0, 10),
        health,
        activity: events.map((e) => ({ id: e.id, kind: e.kind, at: e.createdAt.toISOString(), actor: e.actor, task: { id: e.task.id, title: e.task.title }, project: e.task.project, from: e.fromStatus, to: e.toStatus, fileAdded: e.fileAdded })),
        week: { approved, approvedBefore },
        mine: { open: mine.length, inReview: mine.filter((t) => t.status === 'in_review').length, returned: mine.filter((t) => t.returnedReason !== null).length },
      };
    });
  }

  /* Tasks APPROVED in the window, counted per bucket, in the same scope as the overview. Bucket k (0 = newest) covers
     (now − (k+1)·unit, now − k·unit]; `at` is its end. Buckets are returned oldest first, empty ones as 0. */
  async function approvals(principal: UserPrincipal, period: Period): Promise<Approvals> {
    const { buckets: n, unit } = WINDOW[period];
    const t0 = now().getTime();
    return db.run(tenant(principal), async (tx) => {
      const stamps = await tx.projectTask.findMany({
        where: { project: { status: 'active', ...visible(principal) }, status: 'done', approvedAt: { gt: new Date(t0 - n * unit), lte: new Date(t0) } },
        select: { approvedAt: true },
        take: 10_000,
      });
      const buckets = Array.from({ length: n }, (_, i) => ({ at: new Date(t0 - (n - 1 - i) * unit).toISOString(), approved: 0 }));
      for (const s of stamps) {
        const k = Math.floor((t0 - s.approvedAt!.getTime()) / unit);
        if (k >= 0 && k < n) buckets[n - 1 - k]!.approved += 1;
      }
      return { period, total: buckets.reduce((sum, b) => sum + b.approved, 0), buckets };
    });
  }

  return { overview, approvals };
}

export type StatsService = ReturnType<typeof createStatsService>;
