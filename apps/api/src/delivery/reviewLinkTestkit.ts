import { randomBytes } from 'node:crypto';
import { csrfTokenFor, hashToken } from '../auth/tokens.js';
import type { Database } from '../db/database.js';
import type { UserPrincipal } from '../projects/service.js';
import { createReviewLinkService } from './reviewLinkService.js';

/* Test support for the review-link code (RC-2, phases 2 and 3). Used only by the unit tests; nothing here connects to anything.
   `world()` is a small stand-in for the parts of PostgreSQL the code relies on: row-level security by company, the transaction (a throw puts back what the transaction wrote),
   the lock, the database clock, the partial unique index, the rules of the trigger `enforce_review_link_rules`, and the few tables the sign-in and the release pages read
   (sessions, users, company, projects, releases). It proves the logic of the service and of the routes (who may, in what order, what is written, what is never shown);
   it does NOT prove PostgreSQL: simultaneous requests and the real error texts are for the database tests of phase 4. */

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const COMPANY_A = uid(1);
export const COMPANY_B = uid(2);
export const ORIGIN = 'http://localhost:5173';
export const DB_CLOCK = new Date('2030-01-01T00:00:00.000Z');
export const DAY = 86_400_000;

type Role = 'owner' | 'pm' | 'developer';
export const USERS = {
  owner: { id: uid(10), role: 'owner' as Role, company: COMPANY_A, name: 'Owen Owner' },
  manager: { id: uid(11), role: 'pm' as Role, company: COMPANY_A, name: 'Mia Manager' },
  pm: { id: uid(12), role: 'pm' as Role, company: COMPANY_A, name: 'Pam Member' },
  dev: { id: uid(13), role: 'developer' as Role, company: COMPANY_A, name: 'Dan Dev' },
  outsider: { id: uid(14), role: 'developer' as Role, company: COMPANY_A, name: 'Otto Outsider' },
  ownerB: { id: uid(20), role: 'owner' as Role, company: COMPANY_B, name: 'Bea Owner' },
  managerB: { id: uid(21), role: 'pm' as Role, company: COMPANY_B, name: 'Ben Manager' },
};
export type Who = keyof typeof USERS;
export const P1 = uid(100); // company A: managed by `manager`; `pm` and `dev` are members
export const P2 = uid(101); // company A: managed by `pm`
export const PB = uid(200); // company B
export const R1 = uid(1000); // published, of P1
export const R1_DRAFT = uid(1001); // a draft, of P1
export const R2 = uid(1002); // published, of P2
export const RB = uid(2000); // published, of PB
export const PLATFORM_ADMIN = { id: uid(900), name: 'Pia Platform', email: 'platform@example.test', state: 'active' };

export const principal = (who: Who): UserPrincipal => ({ kind: 'user', sessionId: 's-1', userId: USERS[who].id, role: USERS[who].role, name: USERS[who].name, email: `${who}@example.test`, company: { id: USERS[who].company, name: 'Co', language: 'tr' } });

export type Row = {
  id: string; companyId: string; projectId: string; releaseId: string; tokenHash: Uint8Array; createdById: string; createdAt: Date; expiresAt: Date;
  revokedAt: Date | null; revokedById: string | null; decision: string | null; decidedAt: Date | null; clientName: string | null; clientComment: string | null;
};
type SessionRow = { id: string; userId: string | null; companyId: string | null; platformAdminId: string | null; tokenHash: Uint8Array; revokedAt: Date | null; expiresAt: Date; lastSeenAt: Date };
type ReleaseRow = { id: string; companyId: string; projectId: string; state: string; minor: number | null; title: string; notes: string | null; createdAt: Date; publishedAt: Date | null; createdById: string; publishedById: string | null; snapshot: unknown };
type Where = Record<string, unknown>;
type Hook = () => void;

const SNAPSHOT = {
  version: 1,
  capturedAt: '2029-12-01T00:00:00.000Z',
  project: { key: 'WEB', name: 'Site' },
  release: { title: 'Teslim', notes: null },
  readiness: { tasks: { total: 0, done: 0 }, requirements: { required: 0, requiredDone: 0 } },
  modules: [],
  requirements: [],
  files: [],
};

export function world() {
  const users = new Map(Object.entries(USERS).map(([key, u]) => [u.id, { ...u, key }]));
  const projects = new Map<string, { id: string; companyId: string; key: string; name: string; status: string; managerId: string; members: Set<string> }>([
    [P1, { id: P1, companyId: COMPANY_A, key: 'WEB', name: 'Site', status: 'active', managerId: USERS.manager.id, members: new Set([USERS.pm.id, USERS.dev.id]) }],
    [P2, { id: P2, companyId: COMPANY_A, key: 'APP', name: 'Uygulama', status: 'active', managerId: USERS.pm.id, members: new Set() }],
    [PB, { id: PB, companyId: COMPANY_B, key: 'BEE', name: 'Arı', status: 'active', managerId: USERS.managerB.id, members: new Set() }],
  ]);
  const release = (id: string, companyId: string, projectId: string, state: string, createdById: string): [string, ReleaseRow] => [
    id,
    { id, companyId, projectId, state, minor: state === 'published' ? 0 : null, title: 'Teslim', notes: null, createdAt: new Date('2029-12-01T00:00:00.000Z'), publishedAt: state === 'published' ? new Date('2029-12-02T00:00:00.000Z') : null, createdById, publishedById: state === 'published' ? createdById : null, snapshot: state === 'published' ? SNAPSHOT : null },
  ];
  const releases = new Map<string, ReleaseRow>([
    release(R1, COMPANY_A, P1, 'published', USERS.manager.id),
    release(R1_DRAFT, COMPANY_A, P1, 'draft', USERS.manager.id),
    release(R2, COMPANY_A, P2, 'published', USERS.pm.id),
    release(RB, COMPANY_B, PB, 'published', USERS.managerB.id),
  ]);
  const state = { clock: new Date(DB_CLOCK), links: [] as Row[], audit: [] as Array<Record<string, unknown>>, sessions: [] as SessionRow[] };
  let next = 3000;
  let rls: string | null = null; // the company of a tenant context; row-level security
  let authHex: string | null = null; // the session token of an auth context
  let adminId: string | null = null; // the administrator of a platform context
  // what THIS transaction wrote, so that a throw can put it back (ROLLBACK). What a hook changes stands for ANOTHER transaction that committed: it is not in this log and survives.
  let undo: Array<() => void> = [];
  const calls: string[] = [];
  const selects: Array<{ call: string; select: Record<string, unknown> }> = [];
  const hooks = new Map<string, Hook[]>();
  const fire = (name: string) => hooks.get(name)?.shift()?.();
  const before = (name: string, hook: Hook) => hooks.set(name, [...(hooks.get(name) ?? []), hook]);
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

  const dbError = (message: string) => new Error(`Invalid \`tx.reviewLink.create()\` invocation in /srv/api/reviewLinkService.ts:1:1\n\n  throw invalid('release', 'decided'); // our own source, with the words of other rules\n\nMessage: \`${message}\``);
  const uniqueError = () => new Error('Invalid `tx.reviewLink.create()` invocation\n\nUnique constraint failed on the constraint: `review_links_one_open_per_release`');

  const matches = (row: Row, where: Where): boolean => {
    if (row.companyId !== rls) return false; // row-level security
    for (const [key, expected] of Object.entries(where)) {
      if (!['id', 'companyId', 'projectId', 'releaseId', 'createdById', 'decidedAt', 'revokedAt'].includes(key)) throw new Error(`the stand-in does not know the filter «${key}»`);
      const actual = (row as unknown as Record<string, unknown>)[key];
      if (expected === null) {
        if (actual !== null) return false;
      } else if (typeof expected === 'object' && expected !== null && 'not' in expected) {
        if (actual === (expected as { not: unknown }).not) return false;
      } else if (typeof expected === 'object' && expected !== null && 'in' in expected) {
        if (!(expected as { in: unknown[] }).in.includes(actual)) return false;
      } else if (actual !== expected) return false;
    }
    return true;
  };
  const person = (id: string | null) => {
    const u = id ? users.get(id) : undefined;
    return u ? { id: u.id, name: u.name } : null;
  };
  const pick = (call: string, row: Row, select: Record<string, unknown> | undefined) => {
    if (!select) throw new Error(`${call} was called without a select: a read of review_links must name its columns`);
    if ('tokenHash' in select) throw new Error(`${call} asked for the token hash`);
    selects.push({ call, select });
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(select)) out[key] = key === 'createdBy' ? person(row.createdById) : key === 'revokedBy' ? person(row.revokedById) : (row as unknown as Record<string, unknown>)[key];
    return out;
  };
  const releaseOut = (r: ReleaseRow) => ({ ...r, createdBy: person(r.createdById), publishedBy: person(r.publishedById) });
  const visibleTo = (p: { companyId: string }) => p.companyId === rls;

  const tx = {
    project: {
      findFirst: async ({ where }: { where: { id: string; OR?: Array<{ managerId?: string; members?: { some: { userId: string } } }> } }) => {
        calls.push('project.findFirst');
        const p = projects.get(where.id);
        if (!p || !visibleTo(p)) return null;
        if (where.OR && !where.OR.some((c) => (c.managerId !== undefined ? p.managerId === c.managerId : p.members.has(c.members!.some.userId)))) return null;
        return { id: p.id, key: p.key, name: p.name, status: p.status, managerId: p.managerId };
      },
    },
    release: {
      findFirst: async ({ where }: { where: { id: string; projectId: string } }) => {
        calls.push('release.findFirst');
        const r = releases.get(where.id);
        return r && visibleTo(r) && r.projectId === where.projectId ? releaseOut(r) : null;
      },
      findMany: async ({ where }: { where: { projectId: string } }) => {
        calls.push('release.findMany');
        return [...releases.values()].filter((r) => visibleTo(r) && r.projectId === where.projectId).map(releaseOut);
      },
    },
    // what the page of a DRAFT release reads to show what it would contain: nothing in this world
    projectModule: { findMany: async () => [] },
    projectTask: { findMany: async () => [] },
    deliveryChecklistItem: { findMany: async () => [] },
    taskAttachment: { findMany: async () => [] },
    // what the sign-in check reads
    session: {
      findFirst: async () => state.sessions.find((s) => hex(s.tokenHash) === authHex) ?? null,
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        const hit = state.sessions.filter((s) => hex(s.tokenHash) === authHex);
        for (const s of hit) Object.assign(s, data);
        return { count: hit.length };
      },
    },
    user: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        const u = users.get(where.id);
        return u && u.company === rls ? { id: u.id, name: u.name, email: `${u.key}@example.test`, role: u.role, state: 'active' } : null;
      },
    },
    company: { findFirst: async () => (rls ? { id: rls, name: 'Co', status: 'active', language: 'tr' } : null) },
    platformAdmin: { findFirst: async () => (adminId === PLATFORM_ADMIN.id ? PLATFORM_ADMIN : null) },
    reviewLink: {
      findFirst: async ({ where, select }: { where: Where; select?: Record<string, unknown> }) => {
        calls.push('reviewLink.findFirst');
        const row = state.links.find((l) => matches(l, where));
        return row ? pick('reviewLink.findFirst', row, select) : null;
      },
      findMany: async ({ where, select, take, orderBy }: { where: Where; select?: Record<string, unknown>; orderBy?: Array<Record<string, 'asc' | 'desc'>>; take?: number }) => {
        calls.push('reviewLink.findMany');
        const rows = state.links.filter((l) => matches(l, where));
        // the order the caller asked for, and no other: a caller that asks for the wrong one must get the wrong rows
        rows.sort((a, b) => {
          for (const key of orderBy ?? []) {
            const [field, direction] = Object.entries(key)[0]!;
            const x = (a as unknown as Record<string, unknown>)[field];
            const y = (b as unknown as Record<string, unknown>)[field];
            const c = x instanceof Date && y instanceof Date ? x.getTime() - y.getTime() : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
            if (c !== 0) return direction === 'desc' ? -c : c;
          }
          return 0;
        });
        return rows.slice(0, take ?? rows.length).map((row) => pick('reviewLink.findMany', row, select));
      },
      updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        fire('reviewLink.updateMany');
        calls.push('reviewLink.updateMany');
        const hit = state.links.filter((l) => matches(l, where));
        for (const row of hit) {
          const previous = { ...row };
          undo.push(() => Object.assign(row, previous));
          Object.assign(row, data);
        }
        return { count: hit.length };
      },
      create: async ({ data, select }: { data: { companyId: string; projectId: string; releaseId: string; tokenHash: Uint8Array; createdById: string; expiresAt: Date }; select?: Record<string, unknown> }) => {
        fire('reviewLink.create');
        calls.push('reviewLink.create');
        // what the database itself refuses (the trigger, then the index)
        if (data.companyId !== rls) throw dbError('new row violates row-level security policy for table "review_links"');
        const target = releases.get(data.releaseId);
        if (!target || target.state !== 'published' || target.projectId !== data.projectId) throw dbError('release_not_published');
        const project = projects.get(data.projectId)!;
        if (project.status !== 'active') throw dbError('release_closed');
        if (state.links.some((l) => l.releaseId === data.releaseId && l.decidedAt !== null)) throw dbError('release_decided');
        const creator = users.get(data.createdById);
        if (!creator || (creator.role !== 'owner' && project.managerId !== creator.id)) throw dbError('review_link_creator_not_allowed');
        if (state.links.some((l) => l.releaseId === data.releaseId && l.decidedAt === null && l.revokedAt === null)) throw uniqueError();
        const createdAt = new Date(state.clock);
        if (!(data.expiresAt > createdAt && data.expiresAt.getTime() <= createdAt.getTime() + 30 * DAY)) throw new Error('check constraint review_links_expiry_window');
        const row: Row = { ...data, id: uid(next++), createdAt, revokedAt: null, revokedById: null, decision: null, decidedAt: null, clientName: null, clientComment: null };
        state.links.push(row);
        undo.push(() => state.links.splice(state.links.indexOf(row), 1));
        return pick('reviewLink.create', row, select);
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        fire('auditLog.create');
        calls.push('auditLog.create');
        const entry = { ...data, at: new Date(state.clock) };
        state.audit.push(entry);
        undo.push(() => state.audit.splice(state.audit.indexOf(entry), 1));
        return { id: state.audit.length };
      },
    },
    $queryRaw: async (query: { sql?: string; strings?: readonly string[]; values: unknown[] }) => {
      const text = query.sql ?? (query.strings ?? []).join('?');
      if (text.includes('FOR NO KEY UPDATE')) {
        calls.push('lock');
        const locked = releases.get(String(query.values[0]));
        return locked && visibleTo(locked) ? [{ id: locked.id }] : [];
      }
      if (text.includes('make_interval')) {
        calls.push('clock+expiry');
        const days = Number(query.values[0]);
        return [{ now: new Date(state.clock), expiresAt: new Date(state.clock.getTime() + days * DAY) }];
      }
      if (text.includes('clock_timestamp()')) {
        calls.push('clock');
        return [{ now: new Date(state.clock) }];
      }
      throw new Error(`the stand-in does not know this raw query: ${text}`);
    },
  };

  const db: Database = {
    close: async () => undefined,
    async run(context, work) {
      rls = null;
      authHex = null;
      adminId = null;
      if (context.scope === 'tenant') rls = context.companyId;
      else if (context.scope === 'auth') authHex = context.tokenHash ? hex(context.tokenHash) : null;
      else if (context.scope === 'platform') adminId = context.adminId;
      else throw new Error('the stand-in knows no such context');
      undo = [];
      try {
        return await work(tx as never);
      } catch (error) {
        for (const step of undo.reverse()) step(); // a throw puts back what this transaction wrote, like ROLLBACK
        throw error;
      } finally {
        undo = [];
        rls = null;
        authHex = null;
        adminId = null;
      }
    },
  };

  const addLink = (over: Partial<Row> & { releaseId: string }): Row => {
    const project = releases.get(over.releaseId)!.projectId;
    const row: Row = {
      id: uid(next++), companyId: projects.get(project)!.companyId, projectId: project, tokenHash: new Uint8Array(32).fill(next % 250), createdById: USERS.manager.id,
      createdAt: new Date(state.clock.getTime() - DAY), expiresAt: new Date(state.clock.getTime() + 6 * DAY), revokedAt: null, revokedById: null, decision: null, decidedAt: null, clientName: null, clientComment: null, ...over,
    };
    state.links.push(row);
    return row;
  };
  /** A signed-in session for that person (or the platform administrator): the cookie and the CSRF token a browser would hold. */
  const addSession = (who: Who | 'platform') => {
    const token = randomBytes(32).toString('base64url');
    const user = who === 'platform' ? null : USERS[who];
    state.sessions.push({ id: uid(next++), userId: user?.id ?? null, companyId: user?.company ?? null, platformAdminId: user ? null : PLATFORM_ADMIN.id, tokenHash: hashToken(token), revokedAt: null, expiresAt: new Date('2099-01-01T00:00:00Z'), lastSeenAt: new Date() });
    return { token, cookie: `codr_session=${token}`, csrf: csrfTokenFor(token) };
  };
  const snapshot = () => JSON.stringify({ links: state.links.map((l) => ({ ...l, tokenHash: hex(l.tokenHash) })), audit: state.audit });
  const open = (releaseId: string) => state.links.filter((l) => l.releaseId === releaseId && l.decidedAt === null && l.revokedAt === null);
  const service = createReviewLinkService({ db, appOrigin: ORIGIN });
  return { db, tx, state, calls, selects, before, addLink, addSession, snapshot, open, service, projects, releases, hex };
}
