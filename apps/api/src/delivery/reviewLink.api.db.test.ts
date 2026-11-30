import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { createPasswordService, hashPassword, type PasswordService } from '../auth/password.js';
import { csrfTokenFor } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from '../mail/mailer.js';
import { RUN_NAME } from '../test/dbRunSetup.js';
import { asApp, tenant } from './reviewLinkFixtures.js';

/* RC-2, phase 4: the team routes of the client review links, end to end as real HTTP on a REAL PostgreSQL (limited role `codr_app`, row-level security, the trigger, the unique
   indexes, the lock, the database clock). It runs ONLY on the throw-away database of ONE run, built by src/test/dbRunSetup.ts under the name codr_rc2_run_<32 hex digits>:
   the two addresses it reads (TEST_DATABASE_ADMIN_URL, TEST_DATABASE_URL) name that database and no other, and the file checks it before the first test. It never creates or
   drops a database and never names one. The token the service makes is captured by wrapping `newToken`, so a test can look for it everywhere it must NOT be. */

const captured = vi.hoisted(() => ({ tokens: [] as string[] }));
vi.mock('../auth/tokens.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/tokens.js')>();
  return {
    ...actual,
    newToken: () => {
      const made = actual.newToken();
      captured.tokens.push(made.token);
      return made;
    },
  };
});

const ORIGIN = 'http://localhost:5173';
const PW = { owner: 'Harbor-Lantern-Quartz-8101', member: 'Willow-Anchor-Meadow-8102', admin: 'Platform-Passphrase-8104' };
const DAY = 86_400;

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} missing: this file runs only with the per-run database set-up (src/test/dbRunSetup.ts), see apps/api/README.md`);
  return value;
}

let adminPool: Pool;
let appPool: Pool;
let db: Database;
let passwords: PasswordService;
let ipCounter = 0;
const nextIp = () => `10.70.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;
const tokenIn = (mail: Mail | undefined): string => {
  const match = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('no link in the e-mail');
  return match[1]!;
};
const row = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows[0];
const rowsOf = async (sql: string, params: unknown[] = []) => (await adminPool.query(sql, params)).rows;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const keyOf = () => Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const sha = (token: string) => createHash('sha256').update(token, 'utf8').digest();
/** The token and every form its hash can take: none of them may appear anywhere but in the answer to the creation (and, as a hash, in the column made for it). */
const secretsOf = (token: string) => {
  const hash = sha(token);
  return [token, hash.toString('hex'), hash.toString('base64'), hash.toString('base64url')];
};
/** The addresses of the run database, and the passwords in them, in both spellings: none may appear in a log or an answer. It returns a BOOLEAN on purpose: a failed assertion
    prints what it was given, and this text must never be printed. */
const leaksDatabaseSecret = (text: string): boolean => {
  const secrets: string[] = [];
  for (const name of ['TEST_DATABASE_ADMIN_URL', 'TEST_DATABASE_URL']) {
    const url = must(name);
    const password = new URL(url).password;
    let plain = password;
    try {
      plain = decodeURIComponent(password);
    } catch {
      // an undecodable password is looked for as it is written
    }
    secrets.push(url, password, plain);
  }
  return secrets.filter((secret) => secret.length >= 6).some((secret) => text.includes(secret));
};

type App = Awaited<ReturnType<typeof buildApp>>;
type Who = { cookie: string; csrf: string; email: string; id: string; role: 'owner' | 'pm' | 'developer' };
type World = { app: App; mailer: ReturnType<typeof createMemoryMailer>; staff: Pick<Who, 'cookie' | 'csrf' | 'email' | 'id'> };
type Actor = Pick<Who, 'cookie' | 'csrf' | 'id'>;
const apps: App[] = [];

async function world(logStream?: Writable): Promise<World> {
  const mailer = createMemoryMailer();
  const config = loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: logStream ? 'info' : 'silent' });
  const app = await buildApp(config, logStream ? { db, passwords, mailer, logStream } : { db, passwords, mailer });
  apps.push(app);
  const email = `${unique('padmin')}@platform.example`;
  const { rows: made } = await adminPool.query<{ id: string }>(`insert into platform_admins (email, name, state, password_hash) values ($1, 'Platform Admin', 'active', $2) returning id`, [email, await hashPassword(PW.admin)]);
  const login = await app.inject({ method: 'POST', url: '/platform/auth/login', headers: { 'content-type': 'application/json', origin: ORIGIN }, payload: { email, password: PW.admin }, remoteAddress: nextIp() });
  const token = login.cookies.find((c) => c.name === 'codr_session')!.value;
  return { app, mailer, staff: { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id: made[0]!.id } };
}
/** A second application over the same database and the same sessions, with its log written into `logStream`. */
async function appLogging(logStream: Writable): Promise<World> {
  const config = loadConfig({ DATABASE_URL: must('TEST_DATABASE_URL'), LOG_LEVEL: 'info' });
  const app = await buildApp(config, { db, passwords, mailer: w.mailer, logStream });
  apps.push(app);
  return { app, mailer: w.mailer, staff: w.staff };
}
function captureLogs() {
  const lines: string[] = [];
  return { stream: new Writable({ write: (chunk: Buffer, _enc, done) => (lines.push(chunk.toString()), done()) }), text: () => lines.join(''), clear: () => (lines.length = 0) };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
function call(world: World, who: Pick<Who, 'cookie' | 'csrf'> | null, method: Method, url: string, payload?: unknown, extra: { csrf?: string | null; origin?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (extra.origin !== null) headers.origin = extra.origin ?? ORIGIN;
  if (who) headers.cookie = who.cookie;
  if (who && extra.csrf !== null) headers['x-csrf-token'] = extra.csrf ?? who.csrf;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return world.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}), remoteAddress: nextIp() });
}
type Res = Awaited<ReturnType<typeof call>>;
const errorOf = (res: Res) => (res.json() as { error: { code: string; fields?: Array<{ field: string; code: string }> } }).error;

async function activate(w2: World, mail: Mail | undefined, email: string, password: string, role: Who['role']): Promise<Who> {
  const res = await call(w2, null, 'POST', '/auth/activate', { token: tokenIn(mail), password });
  expect(res.statusCode).toBe(200);
  const token = res.cookies.find((c) => c.name === 'codr_session')!.value;
  const id = (await row('select id from users where email = $1', [email.toLowerCase()])).id as string;
  return { cookie: `codr_session=${token}`, csrf: csrfTokenFor(token), email, id, role };
}

type Company = { id: string; owner: Who; pm1: Who; pm2: Who; dev1: Who; dev2: Who };
/** A company with an Owner/Admin, two PMs and two developers, all activated through the real invitation flow. */
async function company(w2: World): Promise<Company> {
  const ownerEmail = `${unique('owner')}@agency.example`;
  const created = await call(w2, w2.staff, 'POST', '/platform/companies', { name: `Agency ${unique('co')}`, ownerName: 'Ayşe Tan', ownerEmail, seatCap: 15, subscriptionStart: '2026-11-01', subscriptionEnd: '2027-11-01', language: 'tr' });
  expect(created.statusCode).toBe(201);
  const owner = await activate(w2, w2.mailer.sent.at(-1), ownerEmail, PW.owner, 'owner');
  const add = async (role: 'pm' | 'developer', name: string) => {
    const email = `${unique(role)}@agency.example`;
    const res = await call(w2, owner, 'POST', '/members', { name, email, role });
    expect(res.statusCode).toBe(201);
    return activate(w2, w2.mailer.sent.at(-1), email, PW.member, role);
  };
  const pm1 = await add('pm', 'Mert Aydın');
  const pm2 = await add('pm', 'Elif Kaya');
  const dev1 = await add('developer', 'Selin Demir');
  const dev2 = await add('developer', 'Can Yıldız');
  return { id: created.json().company.id as string, owner, pm1, pm2, dev1, dev2 };
}

async function newProject(w2: World, who: Who): Promise<string> {
  const res = await call(w2, who, 'POST', '/projects', { key: keyOf(), name: `Project ${unique('p')}` });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().project.id as string;
}
async function addMember(w2: World, manager: Who, project: string, member: Who) {
  expect((await call(w2, manager, 'POST', `/projects/${project}/members`, { userId: member.id })).statusCode).toBe(201);
}

// ---- the world of the whole file: two companies, built once -------------------------------------------------------------------------------------------------------
let w: World;
let A: Company;
let B: Company;
let P1: string; // company A: manager pm1; members pm2 and dev1
let P2: string; // company A: manager pm2; member dev2
let PB: string; // company B: manager pm1 of B
let RUN: string;

beforeAll(async () => {
  RUN = process.env.CODR_DB_TEST_TARGET ?? '';
  if (!RUN_NAME.test(RUN)) throw new Error('this file runs only on the database of one run: CODR_DB_TEST_TARGET must be codr_rc2_run_<32 hex digits> (apps/api/README.md)');
  adminPool = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 6 });
  appPool = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 2 });
  // before anything is built: BOTH connections are on the run database, and on no other
  for (const pool of [adminPool, appPool]) expect((await pool.query('select current_database() as name')).rows[0].name).toBe(RUN);
  expect((await appPool.query('select current_user as who')).rows[0].who).toBe('codr_app');
  db = createDatabase(must('TEST_DATABASE_URL'), { poolMax: 16 });
  passwords = await createPasswordService();
  w = await world();
  A = await company(w);
  B = await company(w);
  P1 = await newProject(w, A.pm1);
  await addMember(w, A.pm1, P1, A.dev1);
  await addMember(w, A.pm1, P1, A.pm2);
  P2 = await newProject(w, A.pm2);
  await addMember(w, A.pm2, P2, A.dev2);
  PB = await newProject(w, B.pm1);
  for (const id of [P1, P2, PB]) await adminPool.query(`update projects set status = 'active', published_at = now() where id = $1`, [id]);
}, 240_000);

afterAll(async () => {
  while (apps.length) await apps.pop()?.close();
  await db?.close();
  await appPool?.end();
  await adminPool?.end();
});

// ---- fixtures written by the administrator (the owner of the tables: the trigger and the CHECKs apply, row-level security does not) -------------------------------------
const SNAPSHOT = JSON.stringify({ tasks: [], requirements: [], files: [] });
async function newRelease(project: string, companyId: string, by: Who, state: 'published' | 'draft' = 'published'): Promise<string> {
  const { rows } = await adminPool.query<{ id: string }>(`insert into releases (company_id, project_id, title, created_by_id) values ($1, $2, 'Sürüm', $3) returning id`, [companyId, project, by.id]);
  const id = rows[0]!.id;
  if (state === 'published') await adminPool.query(`update releases set state = 'published', snapshot = $2::jsonb, published_by_id = $3, published_at = now() where id = $1`, [id, SNAPSHOT, by.id]);
  return id;
}
type Fix = { token?: string; created?: string; expires?: string };
/** A link written directly: `created` and `expires` are intervals from the database's own now(), e.g. created '9 days' ago, expires '-2 days'. */
async function addLink(release: string, project: string, companyId: string, by: Who, o: Fix = {}) {
  const token = o.token ?? randomBytes(32).toString('base64url');
  const hash = sha(token);
  const { rows } = await adminPool.query<{ id: string }>(
    `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, created_at, expires_at) values ($1, $2, $3, $4, $5, now() - $6::interval, now() + $7::interval) returning id`,
    [companyId, project, release, hash, by.id, o.created ?? '0 seconds', o.expires ?? '6 days'],
  );
  return { id: rows[0]!.id, token, hash };
}
/** The client's answer, written by the database function exactly as the public page will (false when the link is not open). */
const decide = async (hash: Buffer, decision = 'approved') => (await adminPool.query<{ ok: boolean }>(`select review_link_decide($1, $2::public.review_decision, 'Ayşe', 'Güzel') as ok`, [hash, decision])).rows[0]!.ok;

const links = (project: string, release: string) => `/projects/${project}/releases/${release}/review-links`;
const revokeUrl = (project: string, release: string, link: string) => `${links(project, release)}/${link}/revoke`;
const urlToken = (url: string) => url.split('#token=')[1]!;
const openCount = async (release: string) => Number((await row('select count(*) as n from review_links where release_id = $1 and decided_at is null and revoked_at is null', [release])).n);
const linkCount = async (release: string) => Number((await row('select count(*) as n from review_links where release_id = $1', [release])).n);
const linkRow = (id: string) => row('select * from review_links where id = $1', [id]);
const eventsOf = async (project: string, release?: string) => {
  const rows = await rowsOf(`select id, action, actor_kind, actor_id, company_id, target_kind, target_id, details, at from audit_log where action like 'review_link.%' and target_id = $1 order by id`, [project]);
  return release ? rows.filter((r) => (r.details as { releaseId?: string }).releaseId === release) : rows;
};
const create = async (who: Pick<Who, 'cookie' | 'csrf'>, project: string, release: string, payload: unknown = {}) => {
  const res = await call(w, who, 'POST', links(project, release), payload);
  return { res, body: res.statusCode === 201 ? (res.json() as { link: { id: string; state: string; expiresAt: string }; url: string }) : null };
};

type Key = 'owner' | 'manager' | 'member' | 'dev' | 'outsider' | 'otherOwner' | 'otherManager' | 'platform';
const actor = (key: Key): Actor => ({ owner: A.owner, manager: A.pm1, member: A.pm2, dev: A.dev1, outsider: A.dev2, otherOwner: B.owner, otherManager: B.pm1, platform: w.staff })[key];
const KEYS: Key[] = ['owner', 'manager', 'member', 'dev', 'outsider', 'otherOwner', 'otherManager', 'platform'];
const LINK_KEYS = ['clientComment', 'clientName', 'createdAt', 'createdBy', 'decidedAt', 'decision', 'expiresAt', 'id', 'revokedAt', 'revokedBy', 'state'];

// ===================================================================================================================================================================
describe('the real wiring: sign-in, Origin, CSRF and the database', () => {
  it('answers 401 without a session on all three routes, and 403 for a foreign Origin or a missing or wrong CSRF token; nothing is written', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    const before = await linkCount(release);
    for (const [method, url] of [['POST', links(P1, release)], ['GET', links(P1, release)], ['POST', revokeUrl(P1, release, live.id)]] as const) {
      expect((await call(w, null, method, url, method === 'POST' ? {} : undefined)).statusCode).toBe(401);
    }
    for (const url of [links(P1, release), revokeUrl(P1, release, live.id)]) {
      const foreign = await call(w, A.pm1, 'POST', url, {}, { origin: 'https://evil.example' });
      expect([foreign.statusCode, errorOf(foreign).code]).toEqual([403, 'bad_origin']);
      for (const csrf of [null, '', 'f'.repeat(64), A.owner.csrf]) {
        const refused = await call(w, A.pm1, 'POST', url, {}, { csrf });
        expect([refused.statusCode, errorOf(refused).code]).toEqual([403, 'bad_csrf_token']);
      }
    }
    expect(await linkCount(release)).toBe(before);
    expect((await linkRow(live.id)).revoked_at).toBeNull();
  });

  it('answers every route with no-store and no referrer, whatever the status', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const answers = [await call(w, A.pm1, 'POST', links(P1, release), {}), await call(w, A.pm1, 'GET', links(P1, release)), await call(w, A.dev1, 'GET', links(P1, release)), await call(w, null, 'GET', links(P1, release))];
    for (const res of answers) {
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
    }
  });
});

describe('who may: Owner, Project Manager, and nobody else', () => {
  it.each(KEYS.map((key) => [key, { owner: 201, manager: 201, member: 403, dev: 403, outsider: 404, otherOwner: 404, otherManager: 404, platform: 403 }[key]] as const))('creating a link, as %s: %j', async (key, status) => {
    const release = await newRelease(P1, A.id, A.pm1);
    const res = await create(actor(key), P1, release);
    expect(res.res.statusCode, res.res.body).toBe(status);
    expect(await linkCount(release)).toBe(status === 201 ? 1 : 0);
    expect((await eventsOf(P1, release)).map((e) => e.action)).toEqual(status === 201 ? ['review_link.created'] : []);
    if (status === 201) expect((await linkRow(res.body!.link.id)).created_by_id).toBe(actor(key).id); // the person is the session's
  });

  it.each(KEYS.map((key) => [key, { owner: 200, manager: 200, member: 403, dev: 403, outsider: 404, otherOwner: 404, otherManager: 404, platform: 403 }[key]] as const))('reading the list, as %s: %j', async (key, status) => {
    const release = await newRelease(P1, A.id, A.pm1);
    await addLink(release, P1, A.id, A.pm1);
    const res = await call(w, actor(key), 'GET', links(P1, release));
    expect(res.statusCode, res.body).toBe(status);
    if (status === 200) expect((res.json() as { links: unknown[] }).links).toHaveLength(1);
    else expect(res.body).not.toMatch(/"links"|"state"|expiresAt/);
  });

  it.each(KEYS.map((key) => [key, { owner: 200, manager: 200, member: 403, dev: 403, outsider: 404, otherOwner: 404, otherManager: 404, platform: 403 }[key]] as const))('revoking, as %s: %j', async (key, status) => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    const res = await call(w, actor(key), 'POST', revokeUrl(P1, release, live.id));
    expect(res.statusCode, res.body).toBe(status);
    const after = await linkRow(live.id);
    expect(after.revoked_at !== null).toBe(status === 200);
    if (status === 200) expect(after.revoked_by_id).toBe(actor(key).id); // the person is the session's
  });

  it('the Owner works across every project of the company without managing any; a manager works only in their own project, and a member of another project is only that', async () => {
    const r1 = await newRelease(P1, A.id, A.pm1);
    const r2 = await newRelease(P2, A.id, A.pm2);
    expect((await create(A.owner, P1, r1)).res.statusCode).toBe(201);
    expect((await create(A.owner, P2, r2)).res.statusCode).toBe(201);
    const r1b = await newRelease(P1, A.id, A.pm1);
    const r2b = await newRelease(P2, A.id, A.pm2);
    expect((await create(A.pm1, P1, r1b)).res.statusCode).toBe(201); // manager of P1
    expect((await create(A.pm1, P2, r2b)).res.statusCode).toBe(404); // not even on the team of P2
    expect((await create(A.pm2, P2, r2b)).res.statusCode).toBe(201); // manager of P2
    expect((await create(A.pm2, P1, await newRelease(P1, A.id, A.pm1))).res.statusCode).toBe(403); // a member of P1, not its manager
  });
});

describe('company isolation and row-level security', () => {
  it('another company sees, creates and revokes nothing of this one, even knowing every id; and nothing of A changes', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    const before = await linkRow(live.id);
    for (const who of [B.owner, B.pm1]) {
      expect((await call(w, who, 'GET', links(P1, release))).statusCode).toBe(404);
      expect((await call(w, who, 'POST', links(P1, release), {})).statusCode).toBe(404);
      expect((await call(w, who, 'POST', revokeUrl(P1, release, live.id))).statusCode).toBe(404);
      expect((await call(w, who, 'POST', revokeUrl(PB, release, live.id))).statusCode).toBe(404);
    }
    expect(await linkRow(live.id)).toEqual(before);
    expect(await openCount(release)).toBe(1);
  });

  it('the database itself: as the limited role, a signed-in company sees only its own links; no context, the platform and the maintenance contexts see none', async () => {
    const releaseA = await newRelease(P1, A.id, A.pm1);
    const releaseB = await newRelease(PB, B.id, B.pm1);
    await addLink(releaseA, P1, A.id, A.pm1);
    await addLink(releaseB, PB, B.id, B.pm1);
    const count = (context: Parameters<typeof asApp>[1]) => asApp(appPool, context, async (c) => (await c.query('select count(*)::int as n, count(*) filter (where company_id = $1)::int as mine from review_links', [A.id])).rows[0] as { n: number; mine: number });
    const asB = await count(tenant(B.id));
    expect(asB.mine).toBe(0);
    expect(asB.n).toBeGreaterThanOrEqual(1);
    expect((await count(tenant(A.id))).mine).toBeGreaterThanOrEqual(1);
    for (const context of [{}, { scope: 'platform' }, { scope: 'maintenance' }, { scope: 'auth', tokenHex: 'ab'.repeat(32) }]) expect((await count(context)).n).toBe(0);
  });
});

describe('creating, replacing and revoking, against the real constraints', () => {
  it('201 with the link and its address once; the row holds only the hash of the token, the session\'s person and the right ids; the address is the origin plus the fragment', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const { res, body } = await create(A.pm1, P1, release);
    expect(res.statusCode, res.body).toBe(201);
    expect(Object.keys(body!).sort()).toEqual(['link', 'url']);
    expect(Object.keys(body!.link).sort()).toEqual(LINK_KEYS);
    expect(body!.url).toMatch(/^http:\/\/localhost:5173\/review#token=[A-Za-z0-9_-]{43}$/);
    const token = urlToken(body!.url);
    expect(captured.tokens.at(-1)).toBe(token);
    const stored = await linkRow(body!.link.id);
    expect(stored).toMatchObject({ company_id: A.id, project_id: P1, release_id: release, created_by_id: A.pm1.id, revoked_at: null, revoked_by_id: null, decision: null, decided_at: null, client_name: null, client_comment: null });
    expect(Buffer.from(stored.token_hash).equals(sha(token))).toBe(true);
    expect(res.body.split(token)).toHaveLength(2); // the token is in the answer once
  });

  it.each([['no body at all', undefined, 7], ['an empty object', {}, 7], ['3 days', { days: 3 }, 3], ['7 days', { days: 7 }, 7], ['14 days', { days: 14 }, 14]] as const)('takes %s and ends %i days after the DATABASE clock', async (_label, payload, days) => {
    const release = await newRelease(P1, A.id, A.pm1);
    // `call` sends no body and no content-type when the payload is undefined: this is the «none at all» case (the `create` helper above would send {} instead)
    const res = await call(w, A.pm1, 'POST', links(P1, release), payload);
    expect(res.statusCode, res.body).toBe(201);
    const t = await row(`select extract(epoch from (expires_at - created_at)) as span, extract(epoch from (expires_at - now())) as ahead from review_links where id = $1`, [(res.json() as { link: { id: string } }).link.id]);
    expect(Number(t.span)).toBeGreaterThanOrEqual(days * DAY - 1);
    expect(Number(t.span)).toBeLessThan(days * DAY + 60);
    expect(Math.abs(Number(t.ahead) - days * DAY)).toBeLessThan(120);
  });

  it('is not fooled by the application\'s clock: with Node\'s Date set to 1999 the link still ends 7 days after the database\'s now()', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
    let res: Res;
    try {
      res = await call(w, A.pm1, 'POST', links(P1, release), {});
    } finally {
      vi.useRealTimers();
    }
    expect(res.statusCode, res.body).toBe(201);
    const t = await row(`select extract(year from expires_at) as year, extract(epoch from (expires_at - now())) as ahead from review_links where release_id = $1`, [release]);
    expect(Number(t.year)).toBeGreaterThanOrEqual(2026);
    expect(Math.abs(Number(t.ahead) - 7 * DAY)).toBeLessThan(120);
  });

  it('refuses a wrong body with 400 and writes nothing', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    for (const [payload, field, code] of [[{ days: 5 }, 'days', 'invalid_days'], [{ days: '7' }, 'days', 'invalid_type'], [{ days: 7, revokedById: A.dev1.id }, '(body)', 'unrecognized_keys'], [{ days: 7, expiresAt: '2099-01-01T00:00:00Z' }, '(body)', 'unrecognized_keys']] as const) {
      const res = await call(w, A.pm1, 'POST', links(P1, release), payload);
      expect([res.statusCode, errorOf(res).code, errorOf(res).fields]).toEqual([400, 'validation_failed', [{ field, code }]]);
    }
    expect(await linkCount(release)).toBe(0);
  });

  it('a second creation replaces the first: one open link in the database, the old one revoked by the person who created the new one, and the audit says «created, replaced, created»', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const first = (await create(A.pm1, P1, release)).body!;
    const second = (await create(A.owner, P1, release, { days: 14 })).body!;
    expect(await openCount(release)).toBe(1);
    const old = await linkRow(first.link.id);
    expect(old.revoked_by_id).toBe(A.owner.id);
    const lag = await row(`select abs(extract(epoch from (now() - $1::timestamptz))) as s`, [old.revoked_at]);
    expect(Number(lag.s)).toBeLessThan(120);
    expect((await linkRow(second.link.id)).revoked_at).toBeNull();
    const events = await eventsOf(P1, release);
    expect(events.map((e) => e.action)).toEqual(['review_link.created', 'review_link.replaced', 'review_link.created']);
    expect(events[1]!.details).toMatchObject({ releaseId: release, oldLinkId: first.link.id, newLinkId: second.link.id });
  });

  it('an EXPIRED link that nobody revoked still holds the «one open link» index: the new link replaces it without a database error', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const expired = await addLink(release, P1, A.id, A.pm1, { created: '9 days', expires: '-2 days' });
    const { res, body } = await create(A.pm1, P1, release);
    expect(res.statusCode, res.body).toBe(201);
    expect((await linkRow(expired.id)).revoked_at).not.toBeNull();
    expect(await openCount(release)).toBe(1);
    expect((await eventsOf(P1, release)).map((e) => e.action)).toEqual(['review_link.replaced', 'review_link.created']);
    expect(body!.link.state).toBe('open');
  });

  it('after a revocation a new link is allowed and nothing is «replaced»; after a decision no new link is allowed (400, nothing written)', async () => {
    const revoked = await newRelease(P1, A.id, A.pm1);
    const old = await addLink(revoked, P1, A.id, A.pm1);
    expect((await call(w, A.pm1, 'POST', revokeUrl(P1, revoked, old.id))).statusCode).toBe(200);
    expect((await create(A.pm1, P1, revoked)).res.statusCode).toBe(201);
    expect((await eventsOf(P1, revoked)).map((e) => e.action)).toEqual(['review_link.revoked', 'review_link.created']);
    const answered = await newRelease(P1, A.id, A.pm1);
    const link = await addLink(answered, P1, A.id, A.pm1);
    expect(await decide(link.hash)).toBe(true);
    const res = await call(w, A.pm1, 'POST', links(P1, answered), {});
    expect([res.statusCode, errorOf(res).fields]).toEqual([400, [{ field: 'release', code: 'decided' }]]);
    expect(await linkCount(answered)).toBe(1);
  });

  it('refuses a draft release and a project that is archived (400), and writes nothing', async () => {
    // a project of its own for the draft: a draft left standing in a shared project (P1, P2, PB) would block every later release created there (releases_one_draft_per_project)
    const draftProject = await newProject(w, A.pm1);
    await adminPool.query(`update projects set status = 'active', published_at = now() where id = $1`, [draftProject]);
    const draft = await newRelease(draftProject, A.id, A.pm1, 'draft');
    const refusedDraft = await call(w, A.pm1, 'POST', links(draftProject, draft), {});
    expect([refusedDraft.statusCode, errorOf(refusedDraft).fields]).toEqual([400, [{ field: 'release', code: 'not_published' }]]);
    expect(await linkCount(draft)).toBe(0);
    const project = await newProject(w, A.pm1);
    await adminPool.query(`update projects set status = 'active', published_at = now() where id = $1`, [project]);
    const release = await newRelease(project, A.id, A.pm1);
    await adminPool.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [project]);
    const res = await call(w, A.pm1, 'POST', links(project, release), {});
    expect([res.statusCode, errorOf(res).fields]).toEqual([400, [{ field: 'project', code: 'release_closed' }]]);
    expect(await linkCount(release)).toBe(0);
  });

  it('revoking: 200 with the link as it is; again and again the same answer, ONE audit event, and the first person stays the one who revoked it', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    const first = await call(w, A.pm1, 'POST', revokeUrl(P1, release, live.id));
    expect(first.statusCode, first.body).toBe(200);
    expect((first.json() as { link: { state: string; revokedBy: { id: string } } }).link).toMatchObject({ state: 'revoked', revokedBy: { id: A.pm1.id } });
    const again = await call(w, A.owner, 'POST', revokeUrl(P1, release, live.id));
    expect(again.json()).toEqual(first.json());
    expect((await linkRow(live.id)).revoked_by_id).toBe(A.pm1.id);
    const events = await eventsOf(P1, release);
    expect(events.map((e) => e.action)).toEqual(['review_link.revoked']);
    expect(events[0]).toMatchObject({ actor_kind: 'user', actor_id: A.pm1.id, company_id: A.id, target_kind: 'project', target_id: P1 });
    expect(events[0]!.details).toMatchObject({ releaseId: release, linkId: live.id, reason: 'manual' });
  });

  it('revoking refuses a body that tries to say who or when, and a decided link cannot be revoked', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    for (const payload of [{ revokedById: A.dev1.id }, { revokedAt: '1999-01-01T00:00:00Z' }]) expect((await call(w, A.pm1, 'POST', revokeUrl(P1, release, live.id), payload)).statusCode).toBe(400);
    expect((await linkRow(live.id)).revoked_at).toBeNull();
    expect(await decide(live.hash, 'rejected')).toBe(true);
    const res = await call(w, A.pm1, 'POST', revokeUrl(P1, release, live.id));
    expect([res.statusCode, errorOf(res).fields]).toEqual([400, [{ field: 'link', code: 'already_decided' }]]);
    expect((await linkRow(live.id)).decision).toBe('rejected');
  });
});

describe('expiry, judged by the PostgreSQL clock', () => {
  it('a link that ends in 5 real seconds is open, then expired in the list and in the release, and the next creation replaces it', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const short = await addLink(release, P1, A.id, A.pm1, { expires: '5 seconds' });
    const stateInList = async () => ((await call(w, A.pm1, 'GET', links(P1, release))).json() as { links: Array<{ id: string; state: string }> }).links.find((l) => l.id === short.id)!.state;
    const stateInRelease = async () => ((await call(w, A.owner, 'GET', `/projects/${P1}/releases`)).json() as { releases: Array<{ id: string; review: { state: string } | null }> }).releases.find((r) => r.id === release)!.review!.state;
    expect(await stateInList()).toBe('open');
    expect(await stateInRelease()).toBe('open');
    // wait for the DATABASE's own clock to pass the end, plus a margin: not a fixed sleep that a slow or a fast machine could make too short or too long
    const remaining = Number((await row('select extract(epoch from (expires_at - clock_timestamp())) as remaining from review_links where id = $1', [short.id])).remaining);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, remaining) * 1000 + 700));
    expect(await stateInList()).toBe('expired');
    expect(await stateInRelease()).toBe('expired');
    const { res } = await create(A.pm1, P1, release);
    expect(res.statusCode, res.body).toBe(201);
    expect((await linkRow(short.id)).revoked_at).not.toBeNull();
    expect(await openCount(release)).toBe(1);
  });

  it('a link that ended days ago is expired at once, and can still be revoked', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const old = await addLink(release, P1, A.id, A.pm1, { created: '9 days', expires: '-2 days' });
    const listed = (await call(w, A.pm1, 'GET', links(P1, release))).json() as { links: Array<{ id: string; state: string }> };
    expect(listed.links.find((l) => l.id === old.id)!.state).toBe('expired');
    const res = await call(w, A.pm1, 'POST', revokeUrl(P1, release, old.id));
    expect([res.statusCode, (res.json() as { link: { state: string } }).link.state]).toEqual([200, 'revoked']);
  });
});

describe('IDOR: ids from another project, release, link or company', () => {
  it('every combination answers 404 and nothing changes', async () => {
    const r1 = await newRelease(P1, A.id, A.pm1);
    const r1other = await newRelease(P1, A.id, A.pm1);
    const r2 = await newRelease(P2, A.id, A.pm2);
    const rb = await newRelease(PB, B.id, B.pm1);
    const mine = await addLink(r1, P1, A.id, A.pm1);
    const otherRelease = await addLink(r1other, P1, A.id, A.pm1);
    const otherProject = await addLink(r2, P2, A.id, A.pm2);
    const otherCompany = await addLink(rb, PB, B.id, B.pm1);
    const snapshot = async () => JSON.stringify(await rowsOf('select id, revoked_at, revoked_by_id, decided_at from review_links where id = any($1) order by id', [[mine.id, otherRelease.id, otherProject.id, otherCompany.id]]));
    const before = await snapshot();
    type Try = [Method, string, unknown?];
    // 1) the person cannot even SEE the project in the path (not on its team, or another company): refused because of what they may see, not because of the ids
    const hiddenP2: Try[] = [['POST', links(P2, r2), {}], ['GET', links(P2, r2)], ['POST', revokeUrl(P2, r2, otherProject.id)]];
    const hiddenCompany: Try[] = [['POST', links(PB, rb), {}], ['GET', links(PB, rb)], ['POST', revokeUrl(PB, rb, otherCompany.id)]];
    // 2) the person MANAGES the project in the path (P1), but an id in the path belongs somewhere else: refused because of how the ids are bound to each other
    const bound: Try[] = [
      ['POST', links(P1, r2), {}], // a release of another project in the path of this one
      ['GET', links(P1, r2)],
      ['POST', revokeUrl(P1, r1, otherRelease.id)], // a link of ANOTHER release of the same project
      ['POST', revokeUrl(P1, r1, otherProject.id)], // a link of another project
      ['POST', revokeUrl(P1, r2, otherProject.id)],
      ['POST', revokeUrl(P1, r1, otherCompany.id)], // a link of another company
      ['POST', revokeUrl(P1, r1, randomUUID())],
      ['POST', revokeUrl(P1, r1, 'not-an-id')],
    ];
    const refusedFor = async (who: Actor, why: string, group: Try[]) => {
      for (const [method, url, body] of group) {
        const res = await call(w, who, method, url, body);
        expect([why, method, url, res.statusCode]).toEqual([why, method, url, 404]);
      }
    };
    await refusedFor(A.pm1, 'pm1 is not on the team of P2', hiddenP2);
    await refusedFor(A.pm1, 'pm1 is in another company than PB', hiddenCompany);
    await refusedFor(A.owner, 'the Owner of A is in another company than PB', hiddenCompany);
    await refusedFor(A.pm1, 'pm1 manages P1, the ids do not belong to it', bound);
    await refusedFor(A.owner, 'the Owner sees every project of A, so only the binding of the ids can refuse', bound);
    expect(await snapshot()).toBe(before);
    expect((await call(w, A.pm1, 'POST', revokeUrl(P1, r1, mine.id))).statusCode).toBe(200); // the right id, in its own path, works
  });
});

describe('what never leaks: not the token, not the hash', () => {
  it('the token is in the answer to the creation once and nowhere else: not in any later answer, not in the log, not in the audit, not in any row; the hash is only in its own column', async () => {
    const logs = captureLogs();
    const logged = await appLogging(logs.stream);
    const release = await newRelease(P1, A.id, A.pm1);
    const created = await call(logged, A.pm1, 'POST', links(P1, release), {});
    expect(created.statusCode, created.body).toBe(201);
    const { link, url } = created.json() as { link: { id: string }; url: string };
    const token = urlToken(url);
    const answers = [
      await call(logged, A.pm1, 'GET', links(P1, release)),
      await call(logged, A.owner, 'GET', `/projects/${P1}/releases`),
      await call(logged, A.owner, 'GET', `/projects/${P1}/releases/${release}`),
      await call(logged, A.pm1, 'POST', revokeUrl(P1, release, link.id)),
      await call(logged, A.pm1, 'POST', revokeUrl(P1, release, link.id)),
      await call(logged, A.dev1, 'GET', links(P1, release)),
      await call(logged, B.owner, 'GET', links(P1, release)),
    ];
    expect(leaksDatabaseSecret(created.body)).toBe(false);
    for (const res of answers) {
      for (const secret of secretsOf(token)) expect(res.body).not.toContain(secret);
      expect(res.body).not.toMatch(/tokenHash|token_hash|#token=/);
      expect(leaksDatabaseSecret(res.body)).toBe(false);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect(leaksDatabaseSecret(logs.text())).toBe(false);
    for (const secret of secretsOf(token)) {
      expect(logs.text()).not.toContain(secret);
      expect(Number((await row(`select count(*) as n from audit_log a where strpos(to_jsonb(a)::text, $1) > 0`, [secret])).n)).toBe(0);
      expect(Number((await row(`select count(*) as n from review_links l where strpos((to_jsonb(l) - 'token_hash')::text, $1) > 0`, [secret])).n)).toBe(0);
    }
    expect(logs.text()).not.toMatch(/#token=|"token"|tokenHash|token_hash/);
    expect(Buffer.from((await linkRow(link.id)).token_hash).equals(sha(token))).toBe(true);
  });
});

describe('the audit trail', () => {
  it('records created, replaced and revoked by the person of the session with the right references and the database\'s own times, and the client\'s answer by the system', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const first = (await create(A.pm1, P1, release)).body!;
    const second = (await create(A.owner, P1, release)).body!;
    expect((await call(w, A.owner, 'POST', revokeUrl(P1, release, second.link.id))).statusCode).toBe(200);
    const events = await eventsOf(P1, release);
    expect(events.map((e) => [e.action, e.actor_kind, e.actor_id])).toEqual([
      ['review_link.created', 'user', A.pm1.id],
      ['review_link.replaced', 'user', A.owner.id],
      ['review_link.created', 'user', A.owner.id],
      ['review_link.revoked', 'user', A.owner.id],
    ]);
    for (const e of events) {
      expect(e).toMatchObject({ company_id: A.id, target_kind: 'project', target_id: P1 });
      const age = await row(`select abs(extract(epoch from (now() - $1::timestamptz))) as s`, [e.at]);
      expect(Number(age.s)).toBeLessThan(300);
    }
    expect(events[1]!.details).toMatchObject({ oldLinkId: first.link.id, newLinkId: second.link.id });
    const other = await newRelease(P1, A.id, A.pm1);
    const link = await addLink(other, P1, A.id, A.pm1);
    expect(await decide(link.hash)).toBe(true);
    // the entry is written by the database function itself (review_link_decide): the actor is the system, the target is the project, and `details` holds the decision, the release's
    // MINOR number (not its id: there is no `releaseId` in this entry, unlike the three entries the service writes) and the link id. So it is looked up by the link, not by `eventsOf`.
    const minor = (await row('select minor from releases where id = $1', [other])).minor as number;
    const decided = await rowsOf(`select actor_kind, actor_id, company_id, action, target_kind, target_id, details from audit_log where action = 'review_link.decided' and details->>'linkId' = $1`, [link.id]);
    expect(decided).toHaveLength(1);
    expect(decided[0]).toEqual({ actor_kind: 'system', actor_id: null, company_id: A.id, action: 'review_link.decided', target_kind: 'project', target_id: P1, details: { decision: 'approved', release: minor, linkId: link.id } });
    expect(JSON.stringify(decided)).not.toMatch(/Ayşe|Güzel/); // the client's name and comment stay on the link row, never in the audit
  });

  it('stays intact when a link is revoked, and is not shown in the platform\'s audit list', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const link = (await create(A.pm1, P1, release)).body!;
    const before = (await eventsOf(P1, release)).length;
    await call(w, A.pm1, 'POST', revokeUrl(P1, release, link.link.id));
    expect((await eventsOf(P1, release)).length).toBe(before + 1);
    const all = await call(w, w.staff, 'GET', '/platform/audit?limit=100');
    expect(all.statusCode, all.body).toBe(200);
    expect(all.body).not.toContain('review_link.');
    const named = await call(w, w.staff, 'GET', '/platform/audit?action=review_link.created');
    expect(named.statusCode).toBe(200);
    expect((named.json() as { items: unknown[] }).items).toEqual([]);
  });
});

describe('atomicity and simultaneous requests, on the real database', () => {
  it('a failure after the old link was revoked puts everything back: the old link is still open, no new link, no audit event, a generic 500, and no token in the answer or the log', async () => {
    const logs = captureLogs();
    const logged = await appLogging(logs.stream);
    const release = await newRelease(P1, A.id, A.pm1);
    const old = await addLink(release, P1, A.id, A.pm1);
    const eventsBefore = (await eventsOf(P1, release)).length;
    await adminPool.query(`create function test_refuse_review_audit() returns trigger language plpgsql as $$ begin if new.action = 'review_link.created' then raise exception 'injected failure for the atomicity test'; end if; return new; end $$`);
    await adminPool.query('create trigger test_refuse_review_audit before insert on audit_log for each row execute function test_refuse_review_audit()');
    const from = captured.tokens.length;
    let res: Res;
    try {
      res = await call(logged, A.pm1, 'POST', links(P1, release), {});
    } finally {
      await adminPool.query('drop trigger test_refuse_review_audit on audit_log');
      await adminPool.query('drop function test_refuse_review_audit()');
    }
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Something went wrong on our side.' } });
    expect((await linkRow(old.id)).revoked_at).toBeNull();
    expect(await openCount(release)).toBe(1);
    expect(await linkCount(release)).toBe(1);
    expect((await eventsOf(P1, release)).length).toBe(eventsBefore);
    const made = captured.tokens.slice(from);
    expect(made).toHaveLength(1); // the token WAS made before the failure...
    for (const secret of secretsOf(made[0]!)) {
      expect(res.body).not.toContain(secret); // ...and went nowhere
      expect(logs.text()).not.toContain(secret);
    }
    expect(leaksDatabaseSecret(res.body)).toBe(false);
    expect(leaksDatabaseSecret(logs.text())).toBe(false);
    // the server logged the failure itself (app.ts: «unhandled error», at error level); the text of the database's own message is not asserted: how the driver words it is not ours
    expect(logs.text()).toContain('unhandled error');
    expect(logs.text()).toMatch(/"level":(50|"error")/);
  });

  it('twelve simultaneous creations for one release: every one answers 201, exactly one link stays open, eleven are revoked, and the audit counts twelve «created» and eleven «replaced»', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => call(w, i % 2 === 0 ? A.owner : A.pm1, 'POST', links(P1, release), {})));
    expect(answers.map((r) => r.statusCode)).toEqual(Array(12).fill(201));
    expect(new Set(answers.map((r) => (r.json() as { url: string }).url)).size).toBe(12);
    expect(await openCount(release)).toBe(1);
    expect(await linkCount(release)).toBe(12);
    const events = await eventsOf(P1, release);
    expect(events.filter((e) => e.action === 'review_link.created')).toHaveLength(12);
    expect(events.filter((e) => e.action === 'review_link.replaced')).toHaveLength(11);
  });

  it('eight simultaneous revocations of one link: every one answers 200 with the same link, and exactly one «revoked» event is written', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const live = await addLink(release, P1, A.id, A.pm1);
    const answers = await Promise.all(Array.from({ length: 8 }, () => call(w, A.pm1, 'POST', revokeUrl(P1, release, live.id))));
    expect(answers.map((r) => r.statusCode)).toEqual(Array(8).fill(200));
    for (const res of answers) expect(res.json()).toEqual(answers[0]!.json());
    expect((await eventsOf(P1, release)).filter((e) => e.action === 'review_link.revoked')).toHaveLength(1);
  });

  it('the client answers while a new link is created (ten rounds): either the answer wins and the creation is refused with «decided», or the creation wins and the answer is refused; never both, never a 500', async () => {
    for (let round = 0; round < 10; round += 1) {
      const release = await newRelease(P1, A.id, A.pm1);
      const old = await addLink(release, P1, A.id, A.pm1);
      const [res, answered] = await Promise.all([call(w, A.pm1, 'POST', links(P1, release), {}), decide(old.hash)]);
      expect([res.statusCode, answered], `round ${round}: ${res.body}`).toSatisfy(([status, ok]: [number, boolean]) => (ok ? status === 400 : status === 201));
      if (answered) {
        expect(errorOf(res).fields).toEqual([{ field: 'release', code: 'decided' }]);
        expect(await openCount(release)).toBe(0);
        expect((await row('select count(*) as n from review_links where release_id = $1 and decided_at is not null', [release])).n).toBe('1');
        expect((await linkRow(old.id)).revoked_at).toBeNull();
      } else {
        expect(await openCount(release)).toBe(1);
        expect((await linkRow(old.id)).revoked_at).not.toBeNull();
      }
    }
  });

  it('a revocation and a creation at the same moment: both succeed, one link is open, and the old link is accounted for ONCE (revoked or replaced, never both)', async () => {
    for (let round = 0; round < 5; round += 1) {
      const release = await newRelease(P1, A.id, A.pm1);
      const old = await addLink(release, P1, A.id, A.pm1);
      const [revoked, created] = await Promise.all([call(w, A.owner, 'POST', revokeUrl(P1, release, old.id)), call(w, A.pm1, 'POST', links(P1, release), {})]);
      expect([revoked.statusCode, created.statusCode]).toEqual([200, 201]);
      expect(await openCount(release)).toBe(1);
      const events = await eventsOf(P1, release);
      const detailsOf = (e: { details: unknown }) => e.details as { linkId?: string; oldLinkId?: string };
      const aboutOld = events.filter((e) => (e.action === 'review_link.revoked' && detailsOf(e).linkId === old.id) || (e.action === 'review_link.replaced' && detailsOf(e).oldLinkId === old.id));
      expect(aboutOld, `round ${round}`).toHaveLength(1);
    }
  });
});

describe('can.review and ReleaseSummary.review on real data', () => {
  it('can.review is the Owner\'s and the manager\'s own permission, and create, edit and publish keep their meaning', async () => {
    const expected: Array<[Key, { create: boolean; edit: boolean; publish: boolean; review: boolean }]> = [
      ['owner', { create: true, edit: true, publish: false, review: true }],
      ['manager', { create: true, edit: true, publish: true, review: true }],
      ['member', { create: false, edit: false, publish: false, review: false }],
      ['dev', { create: false, edit: false, publish: false, review: false }],
    ];
    for (const [key, can] of expected) {
      const res = await call(w, actor(key), 'GET', `/projects/${P1}/releases`);
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as { can: unknown }).can).toEqual(can);
    }
    for (const key of ['outsider', 'otherOwner', 'otherManager'] as const) expect((await call(w, actor(key), 'GET', `/projects/${P1}/releases`)).statusCode).toBe(404);
    expect((await call(w, A.pm2, 'GET', `/projects/${P2}/releases`)).json().can.review).toBe(true); // a manager of P2, only a member of P1
  });

  it('review shows the latest link\'s state, the decision and its time to the Owner and the manager, and null to everybody else; never an id, a name or a comment', async () => {
    const release = await newRelease(P1, A.id, A.pm1);
    const reviewFor = async (key: Key) => ((await call(w, actor(key), 'GET', `/projects/${P1}/releases`)).json() as { releases: Array<{ id: string; review: unknown }> }).releases.find((r) => r.id === release)!.review;
    expect(await reviewFor('manager')).toBeNull(); // no link yet
    const link = await addLink(release, P1, A.id, A.pm1);
    for (const key of ['owner', 'manager'] as const) expect(await reviewFor(key)).toEqual({ state: 'open', decision: null, decidedAt: null });
    for (const key of ['member', 'dev'] as const) expect(await reviewFor(key)).toBeNull();
    expect(await decide(link.hash, 'revision_requested')).toBe(true);
    const decidedAt = ((await linkRow(link.id)).decided_at as Date).toISOString();
    for (const key of ['owner', 'manager'] as const) expect(await reviewFor(key)).toEqual({ state: 'decided', decision: 'revision_requested', decidedAt });
    for (const key of ['member', 'dev'] as const) expect(await reviewFor(key)).toBeNull();
    const body = (await call(w, A.owner, 'GET', `/projects/${P1}/releases`)).body;
    expect(body).not.toMatch(/Ayşe|Güzel|clientName|clientComment/);
    expect(body).not.toContain(link.id);
    const listed = (await call(w, A.pm1, 'GET', links(P1, release))).json() as { links: Array<Record<string, unknown>> };
    expect(listed.links[0]).toMatchObject({ state: 'decided', decision: 'revision_requested', clientName: 'Ayşe', clientComment: 'Güzel' }); // the client's words are for the team's own list only
  });
});
