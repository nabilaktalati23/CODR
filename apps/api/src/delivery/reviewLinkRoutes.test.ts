import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { hashToken } from '../auth/tokens.js';
import { loadConfig } from '../config.js';
import { DAY, DB_CLOCK, ORIGIN, P1, P2, PB, R1, R1_DRAFT, R2, RB, USERS, uid, world, type Who } from './reviewLinkTestkit.js';

/* RC-2, phase 3: the team routes of the review links, through the REAL application (`buildApp`: sign-in check, Origin and CSRF rules, headers, error handler, logging)
   on top of a stand-in for the database (reviewLinkTestkit.ts). No PostgreSQL, no Docker, no network. The token the service makes is captured by wrapping `newToken`
   (the only change: it also remembers what it made), so a test can look for it everywhere it must NOT be. */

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

type World = ReturnType<typeof world>;
type Session = ReturnType<World['addSession']>;
type App = Awaited<ReturnType<typeof make>>;

const opened: Array<{ close: () => Promise<unknown> }> = [];
afterEach(async () => {
  while (opened.length) await opened.pop()?.close();
  captured.tokens.length = 0;
});

async function make(w: World, logStream?: Writable) {
  const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', LOG_LEVEL: logStream ? 'info' : 'silent' });
  const app = await buildApp(config, logStream ? { db: w.db, logStream } : { db: w.db });
  opened.push(app);
  return app;
}
function captureLogs() {
  const lines: string[] = [];
  return { stream: new Writable({ write: (chunk: Buffer, _enc, done) => (lines.push(chunk.toString()), done()) }), text: () => lines.join('') };
}

type Method = 'GET' | 'POST';
function call(app: App, who: Session | null, method: Method, url: string, payload?: unknown, extra: { origin?: string | null; csrf?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (who) headers.cookie = who.cookie;
  if (method !== 'GET' && extra.origin !== null) headers.origin = extra.origin ?? ORIGIN;
  if (method !== 'GET' && who && extra.csrf !== null) headers['x-csrf-token'] = extra.csrf ?? who.csrf;
  return app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
}
const linksUrl = (project: string, release: string) => `/projects/${project}/releases/${release}/review-links`;
const revokeUrl = (project: string, release: string, link: string) => `${linksUrl(project, release)}/${link}/revoke`;
const KEYS = ['clientComment', 'clientName', 'createdAt', 'createdBy', 'decidedAt', 'decision', 'expiresAt', 'id', 'revokedAt', 'revokedBy', 'state'];
const errorOf = (res: { json: () => { error: { code: string; fields?: unknown } } }) => res.json().error;

/** The token and every form of its hash (what is stored): none of them may appear in an answer that is not the answer to the creation. */
const secretsOf = (token: string) => {
  const hash = hashToken(token);
  return [token, Buffer.from(hash).toString('hex'), Buffer.from(hash).toString('base64'), Buffer.from(hash).toString('base64url')];
};

describe('the routes exist and sit behind the sign-in check', () => {
  it.each([
    ['POST', linksUrl(P1, R1)],
    ['GET', linksUrl(P1, R1)],
    ['POST', revokeUrl(P1, R1, uid(3000))],
  ] as const)('%s %s without a session: 401, never 404 (the route is there) and never a body of the release', async (method, url) => {
    const w = world();
    const app = await make(w);
    const res = await call(app, null, method, url);
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('unauthenticated');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(w.calls).toEqual(expect.not.arrayContaining(['lock', 'reviewLink.findMany']));
  });
});

describe('Origin and CSRF', () => {
  it.each([
    ['no Origin header', null],
    ['a foreign Origin', 'https://evil.example'],
    ['the right host with another port', 'http://localhost:5174'],
  ])('an unsafe call with %s: 403 bad_origin, before anything else happens', async (_name, origin) => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    for (const url of [linksUrl(P1, R1), revokeUrl(P1, R1, uid(3000))]) {
      const res = await call(app, manager, 'POST', url, {}, { origin });
      expect([res.statusCode, errorOf(res).code]).toEqual([403, 'bad_origin']);
    }
    expect(w.calls).toEqual([]);
  });

  it.each([
    ['no CSRF header', null],
    ['a wrong CSRF token', 'f'.repeat(64)],
    ['an empty CSRF token', ''],
  ])('an unsafe call with %s: 403 bad_csrf_token, and nothing is written', async (_name, csrf) => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const live = w.addLink({ releaseId: R1 });
    const before = w.snapshot();
    for (const url of [linksUrl(P1, R1), revokeUrl(P1, R1, live.id)]) {
      const res = await call(app, manager, 'POST', url, undefined, { csrf });
      expect([res.statusCode, errorOf(res).code]).toEqual([403, 'bad_csrf_token']);
    }
    expect(w.snapshot()).toBe(before);
    expect(w.calls).toEqual(expect.not.arrayContaining(['lock', 'reviewLink.updateMany']));
  });

  it('the CSRF token of ANOTHER session does not open this one', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const owner = w.addSession('owner');
    const res = await call(app, manager, 'POST', linksUrl(P1, R1), undefined, { csrf: owner.csrf });
    expect(res.statusCode).toBe(403);
  });

  it('a read needs a session but no CSRF token and no Origin', async () => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession('manager'), 'GET', linksUrl(P1, R1));
    expect(res.statusCode).toBe(200);
  });
});

describe('who may', () => {
  it('a platform administrator gets nothing: 403 on every route, and no review-link table is touched', async () => {
    const w = world();
    const app = await make(w);
    const admin = w.addSession('platform');
    const live = w.addLink({ releaseId: R1 });
    for (const [method, url] of [['GET', linksUrl(P1, R1)], ['POST', linksUrl(P1, R1)], ['POST', revokeUrl(P1, R1, live.id)]] as const) {
      const res = await call(app, admin, method, url, method === 'POST' ? {} : undefined);
      expect([res.statusCode, errorOf(res).code]).toEqual([403, 'forbidden']);
    }
    expect(w.calls.filter((c) => c.startsWith('reviewLink.') || c === 'lock' || c === 'project.findFirst')).toEqual([]);
    expect(live.revokedAt).toBeNull();
  });

  const CASES: Array<[Who, number]> = [['owner', 201], ['manager', 201], ['pm', 403], ['dev', 403], ['outsider', 404], ['ownerB', 404], ['managerB', 404]];
  it.each(CASES)('creating, as %s: %j', async (who, status) => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession(who), 'POST', linksUrl(P1, R1), {});
    expect(res.statusCode).toBe(status);
    expect(w.state.links).toHaveLength(status === 201 ? 1 : 0);
    expect(w.state.audit.map((a) => a.action)).toEqual(status === 201 ? ['review_link.created'] : []);
  });

  it.each([['owner', 200], ['manager', 200], ['pm', 403], ['dev', 403], ['outsider', 404], ['ownerB', 404], ['managerB', 404]] as Array<[Who, number]>)('reading the list, as %s: %j', async (who, status) => {
    const w = world();
    const app = await make(w);
    w.addLink({ releaseId: R1 });
    const res = await call(app, w.addSession(who), 'GET', linksUrl(P1, R1));
    expect(res.statusCode).toBe(status);
    if (status !== 200) expect(res.body).not.toMatch(/links|state|expiresAt/);
  });

  it.each([['owner', 200], ['manager', 200], ['pm', 403], ['dev', 403], ['outsider', 404], ['ownerB', 404], ['managerB', 404]] as Array<[Who, number]>)('revoking, as %s: %j', async (who, status) => {
    const w = world();
    const app = await make(w);
    const live = w.addLink({ releaseId: R1 });
    const res = await call(app, w.addSession(who), 'POST', revokeUrl(P1, R1, live.id));
    expect(res.statusCode).toBe(status);
    expect(live.revokedAt !== null).toBe(status === 200);
    if (status === 200) expect(live.revokedById).toBe(USERS[who].id);
  });

  it('the Owner works across every project of the company, without being a manager of any', async () => {
    const w = world();
    const app = await make(w);
    const owner = w.addSession('owner');
    expect((await call(app, owner, 'POST', linksUrl(P1, R1), {})).statusCode).toBe(201);
    expect((await call(app, owner, 'POST', linksUrl(P2, R2), {})).statusCode).toBe(201);
    expect(w.state.links.map((l) => l.createdById)).toEqual([USERS.owner.id, USERS.owner.id]);
  });

  it('a manager works only where they manage: the other projects of the same company, and other companies, answer 404 (no IDOR)', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const other = w.addLink({ releaseId: R2 });
    const foreign = w.addLink({ releaseId: RB });
    const before = w.snapshot();
    const tries: Array<[Method, string, unknown?]> = [
      ['POST', linksUrl(P2, R2), {}],
      ['GET', linksUrl(P2, R2)],
      ['POST', revokeUrl(P2, R2, other.id)],
      ['POST', linksUrl(P1, R2), {}], // a release of another project in the path of this one
      ['GET', linksUrl(P1, R2)],
      ['POST', revokeUrl(P1, R1, other.id)], // a link of another project's release
      ['POST', revokeUrl(P1, R2, other.id)],
      ['POST', linksUrl(PB, RB), {}],
      ['GET', linksUrl(PB, RB)],
      ['POST', revokeUrl(PB, RB, foreign.id)],
      ['POST', revokeUrl(P1, R1, foreign.id)],
      ['POST', revokeUrl(P1, R1, uid(999))],
    ];
    for (const [method, url, body] of tries) {
      const res = await call(app, manager, method, url, body);
      expect([method, url, res.statusCode]).toEqual([method, url, 404]);
    }
    expect(w.snapshot()).toBe(before);
  });

  it('an id that is not an id answers 404 too, whatever the method', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    for (const url of ['/projects/x/releases/y/review-links', `/projects/${P1}/releases/not-an-id/review-links`, `/projects/${P1}/releases/${R1}/review-links/nope/revoke`]) {
      expect((await call(app, manager, url.endsWith('revoke') ? 'POST' : 'GET', url)).statusCode).toBe(404);
    }
    expect((await call(app, manager, 'POST', linksUrl('x', 'y'), {})).statusCode).toBe(404);
  });
});

describe('creating a link', () => {
  it('201 with the link and its address, once; never cached, never a referrer; the token is the one the service made and its hash is what is stored', async () => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession('manager'), 'POST', linksUrl(P1, R1), {});
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = res.json() as { link: Record<string, unknown>; url: string };
    expect(Object.keys(body).sort()).toEqual(['link', 'url']);
    expect(Object.keys(body.link).sort()).toEqual(KEYS);
    expect(body.link).toMatchObject({ state: 'open', createdBy: { id: USERS.manager.id }, revokedAt: null, revokedBy: null, decision: null, expiresAt: new Date(DB_CLOCK.getTime() + 7 * DAY).toISOString() });
    expect(body.url).toMatch(/^http:\/\/localhost:5173\/review#token=[A-Za-z0-9_-]{43}$/);
    expect(captured.tokens).toHaveLength(1);
    expect(body.url).toBe(`${ORIGIN}/review#token=${captured.tokens[0]}`);
    expect(res.body.split(captured.tokens[0]!)).toHaveLength(2); // once
    expect(w.state.links.at(-1)!.tokenHash).toEqual(hashToken(captured.tokens[0]!));
  });

  it.each([[undefined, 7], [{}, 7], [{ days: 3 }, 3], [{ days: 7 }, 7], [{ days: 14 }, 14]])('takes %j: ends %j days after the database clock', async (payload, days) => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession('owner'), 'POST', linksUrl(P1, R1), payload);
    expect(res.statusCode).toBe(201);
    expect((res.json() as { link: { expiresAt: string } }).link.expiresAt).toBe(new Date(DB_CLOCK.getTime() + days * DAY).toISOString());
  });

  it.each([
    [{ days: 5 }, [{ field: 'days', code: 'invalid_days' }]],
    [{ days: 30 }, [{ field: 'days', code: 'invalid_days' }]],
    [{ days: '7' }, [{ field: 'days', code: 'invalid_type' }]],
    [{ days: null }, [{ field: 'days', code: 'invalid_type' }]],
    [{ days: 7, revokedById: uid(11) }, [{ field: '(body)', code: 'unrecognized_keys' }]],
    [{ days: 7, createdById: uid(10) }, [{ field: '(body)', code: 'unrecognized_keys' }]],
    [{ days: 7, expiresAt: '2099-01-01T00:00:00Z' }, [{ field: '(body)', code: 'unrecognized_keys' }]],
    [{ days: 7, token: 'x' }, [{ field: '(body)', code: 'unrecognized_keys' }]],
    [[], [{ field: '(body)', code: 'invalid_type' }]],
  ])('refuses the body %j with 400 and writes nothing', async (payload, fields) => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession('manager'), 'POST', linksUrl(P1, R1), payload);
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({ code: 'validation_failed', fields });
    expect(w.state.links).toEqual([]);
    expect(w.state.audit).toEqual([]);
  });

  it('refuses a text body and malformed JSON, and a body that is not JSON at all', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const raw = (payload: string, type: string) => app.inject({ method: 'POST', url: linksUrl(P1, R1), headers: { cookie: manager.cookie, origin: ORIGIN, 'x-csrf-token': manager.csrf, 'content-type': type }, payload });
    expect((await raw('{"days":', 'application/json')).statusCode).toBe(400);
    expect((await raw('days=7', 'text/plain')).statusCode).toBe(415);
    expect((await raw('"text"', 'application/json')).statusCode).toBe(400);
    expect((await raw('null', 'application/json')).statusCode).toBe(400);
    expect(w.state.links).toEqual([]);
  });

  it('creating again replaces the open link: the first is revoked, there is ONE open link, and the audit tells «replaced» then «created»', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const first = (await call(app, manager, 'POST', linksUrl(P1, R1), {})).json() as { link: { id: string } };
    const second = (await call(app, manager, 'POST', linksUrl(P1, R1), { days: 14 })).json() as { link: { id: string } };
    expect(w.open(R1).map((l) => l.id)).toEqual([second.link.id]);
    expect(w.state.links.find((l) => l.id === first.link.id)).toMatchObject({ revokedById: USERS.manager.id, revokedAt: DB_CLOCK });
    expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.created', 'review_link.replaced', 'review_link.created']);
    const listed = (await call(app, manager, 'GET', linksUrl(P1, R1))).json() as { links: Array<{ id: string; state: string }> };
    expect(listed.links.map((l) => l.state).sort()).toEqual(['open', 'revoked']);
  });

  it.each([
    ['a draft release', P1, R1_DRAFT, 'release', 'not_published'],
    ['a release that already has a decision', P1, R1, 'release', 'decided'],
  ])('refuses %s with 400 and leaves the open link alone', async (_name, project, release, field, code) => {
    const w = world();
    const app = await make(w);
    const live = w.addLink({ releaseId: R1 });
    if (code === 'decided') {
      live.decidedAt = new Date(DB_CLOCK.getTime() - 1000);
      live.decision = 'approved';
    }
    const res = await call(app, w.addSession('manager'), 'POST', linksUrl(project, release), {});
    expect([res.statusCode, errorOf(res).code, errorOf(res).fields]).toEqual([400, 'validation_failed', [{ field, code }]]);
    expect(live.revokedAt).toBeNull();
    expect(w.state.links).toEqual([live]);
  });

  it('refuses a project that is archived (400) and an Owner can still read what exists', async () => {
    const w = world();
    const app = await make(w);
    w.projects.get(P1)!.status = 'archived';
    const owner = w.addSession('owner');
    const res = await call(app, owner, 'POST', linksUrl(P1, R1), {});
    expect([res.statusCode, errorOf(res).fields]).toEqual([400, [{ field: 'project', code: 'release_closed' }]]);
    expect((await call(app, owner, 'GET', linksUrl(P1, R1))).statusCode).toBe(200);
  });
});

describe('reading and revoking: no token, no hash', () => {
  it('after the creation, no answer that follows carries the token or any form of its hash, and each one is uncacheable', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const created = await call(app, manager, 'POST', linksUrl(P1, R1), {});
    const { link } = created.json() as { link: { id: string } };
    const token = captured.tokens[0]!;
    const answers = [
      await call(app, manager, 'GET', linksUrl(P1, R1)),
      await call(app, manager, 'POST', revokeUrl(P1, R1, link.id)),
      await call(app, manager, 'POST', revokeUrl(P1, R1, link.id)),
      await call(app, manager, 'GET', linksUrl(P1, R1)),
      await call(app, manager, 'POST', revokeUrl(P1, R1, uid(999))),
      await call(app, w.addSession('dev'), 'GET', linksUrl(P1, R1)),
      await call(app, w.addSession('outsider'), 'GET', linksUrl(P1, R1)),
    ];
    for (const res of answers) {
      expect(res.headers['cache-control']).toBe('no-store');
      for (const secret of secretsOf(token)) expect(res.body).not.toContain(secret);
      expect(res.body).not.toMatch(/tokenHash|token_hash|#token=/);
    }
    for (const entry of w.state.audit) for (const secret of secretsOf(token)) expect(JSON.stringify(entry)).not.toContain(secret);
    const listed = answers[3]!.json() as { links: Array<Record<string, unknown>> };
    expect(Object.keys(listed)).toEqual(['links']);
    for (const l of listed.links) expect(Object.keys(l).sort()).toEqual(KEYS);
  });

  it('revoking: 200 with the link as it is; the person is the session\'s whatever the body or the path says; again and again it answers the same', async () => {
    const w = world();
    const app = await make(w);
    const owner = w.addSession('owner');
    const manager = w.addSession('manager');
    const live = w.addLink({ releaseId: R1 });
    const first = await call(app, manager, 'POST', revokeUrl(P1, R1, live.id));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ link: { id: live.id, state: 'revoked', revokedBy: { id: USERS.manager.id }, revokedAt: DB_CLOCK.toISOString() } });
    const again = await call(app, owner, 'POST', revokeUrl(P1, R1, live.id));
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(live.revokedById).toBe(USERS.manager.id);
    expect(w.state.audit.map((a) => a.action)).toEqual(['review_link.revoked']);
  });

  it.each([[{ revokedById: uid(13) }], [{ revokedAt: '1999-01-01T00:00:00Z' }], [{ reason: 'x' }], [{ days: 7 }], [[]]])('revoking refuses the body %j with 400: nothing about who or when can be sent', async (payload) => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const live = w.addLink({ releaseId: R1 });
    const res = await call(app, manager, 'POST', revokeUrl(P1, R1, live.id), payload);
    expect(res.statusCode).toBe(400);
    expect(live.revokedAt).toBeNull();
    expect(w.state.audit).toEqual([]);
  });

  it('revoking refuses a body that is JSON null or a text, too', async () => {
    const w = world();
    const app = await make(w);
    const manager = w.addSession('manager');
    const live = w.addLink({ releaseId: R1 });
    for (const payload of ['null', '"text"']) {
      const res = await app.inject({ method: 'POST', url: revokeUrl(P1, R1, live.id), headers: { cookie: manager.cookie, origin: ORIGIN, 'x-csrf-token': manager.csrf, 'content-type': 'application/json' }, payload });
      expect(res.statusCode).toBe(400);
    }
    expect(live.revokedAt).toBeNull();
  });

  it('a decided link cannot be revoked: 400 link/already_decided, nothing written', async () => {
    const w = world();
    const app = await make(w);
    const decided = w.addLink({ releaseId: R1, decidedAt: new Date(DB_CLOCK.getTime() - 1000), decision: 'rejected', clientName: 'Ayşe', clientComment: 'Olmadı' });
    const before = w.snapshot();
    const res = await call(app, w.addSession('owner'), 'POST', revokeUrl(P1, R1, decided.id));
    expect([res.statusCode, errorOf(res).fields]).toEqual([400, [{ field: 'link', code: 'already_decided' }]]);
    expect(w.snapshot()).toBe(before);
    const read = (await call(app, w.addSession('owner'), 'GET', linksUrl(P1, R1))).json() as { links: Array<{ state: string; decision: string; clientName: string; clientComment: string }> };
    expect(read.links[0]).toMatchObject({ state: 'decided', decision: 'rejected', clientName: 'Ayşe', clientComment: 'Olmadı' });
  });
});

describe('the token never reaches a log', () => {
  it('a creation, a reading and a revocation leave no token and no address with a token in the log', async () => {
    const w = world();
    const logs = captureLogs();
    const app = await make(w, logs.stream);
    const manager = w.addSession('manager');
    const { link } = (await call(app, manager, 'POST', linksUrl(P1, R1), {})).json() as { link: { id: string } };
    await call(app, manager, 'GET', linksUrl(P1, R1));
    await call(app, manager, 'POST', revokeUrl(P1, R1, link.id));
    const text = logs.text();
    expect(text).toContain('/review-links'); // the requests are logged...
    for (const secret of secretsOf(captured.tokens[0]!)) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/#token=|"token"|tokenHash|token_hash/);
    expect(text).not.toContain(manager.token);
  });

  it('even a failure after the token was made: a generic 500 for the client, no token in the answer, and no token in the log; everything is put back', async () => {
    const w = world();
    const logs = captureLogs();
    const app = await make(w, logs.stream);
    const old = w.addLink({ releaseId: R1 });
    w.before('auditLog.create', () => {
      throw new Error('injected failure');
    });
    const res = await call(app, w.addSession('owner'), 'POST', linksUrl(P1, R1), {});
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Something went wrong on our side.' } });
    expect(captured.tokens).toHaveLength(1);
    for (const secret of secretsOf(captured.tokens[0]!)) {
      expect(res.body).not.toContain(secret);
      expect(logs.text()).not.toContain(secret);
    }
    expect(logs.text()).toContain('injected failure'); // the error itself is logged, as always
    expect(old.revokedAt).toBeNull();
    expect(w.state.links).toEqual([old]);
    expect(w.state.audit).toEqual([]);
  });
});

describe('can.review (the permission to manage the review links)', () => {
  const list = async (w: World, app: App, who: Who, project = P1) => call(app, w.addSession(who), 'GET', `/projects/${project}/releases`);

  it('is its own permission, beside create, edit and publish, which keep their meaning', async () => {
    const w = world(); // P1 has a draft (R1_DRAFT): nobody may start another
    const app = await make(w);
    const expected: Array<[Who, { create: boolean; edit: boolean; publish: boolean; review: boolean }]> = [
      ['owner', { create: false, edit: true, publish: false, review: true }], // the Owner may manage links without being able to publish
      ['manager', { create: false, edit: true, publish: true, review: true }],
      ['pm', { create: false, edit: false, publish: false, review: false }],
      ['dev', { create: false, edit: false, publish: false, review: false }],
    ];
    for (const [who, can] of expected) {
      const res = await list(w, app, who);
      expect(res.statusCode).toBe(200);
      expect((res.json() as { can: unknown }).can).toEqual(can);
    }
    expect((await list(w, app, 'outsider')).statusCode).toBe(404);
    expect((await list(w, app, 'ownerB')).statusCode).toBe(404);
  });

  it('does not follow the status of the project: an archived project keeps `review` for the Owner and the manager, while create, edit and publish are off', async () => {
    const w = world();
    const app = await make(w);
    w.projects.get(P1)!.status = 'archived';
    for (const who of ['owner', 'manager'] as const) {
      expect(((await list(w, app, who)).json() as { can: unknown }).can).toEqual({ create: false, edit: false, publish: false, review: true });
    }
    expect(((await list(w, app, 'pm')).json() as { can: unknown }).can).toEqual({ create: false, edit: false, publish: false, review: false });
  });

  it('is on the page of a PUBLISHED release too (where the links live), while create, edit and publish stay off', async () => {
    const w = world();
    const app = await make(w);
    const open = (who: Who, release: string) => call(app, w.addSession(who), 'GET', `/projects/${P1}/releases/${release}`);
    for (const [who, review] of [['owner', true], ['manager', true], ['pm', false], ['dev', false]] as const) {
      const res = await open(who, R1);
      expect(res.statusCode).toBe(200);
      expect((res.json() as { can: unknown }).can).toEqual({ create: false, edit: false, publish: false, review });
    }
  });

  it('is on the page of a DRAFT release as well, next to what the manager and the Owner could already do', async () => {
    const w = world();
    const app = await make(w);
    const res = await call(app, w.addSession('manager'), 'GET', `/projects/${P1}/releases/${R1_DRAFT}`);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { can: unknown }).can).toEqual({ create: false, edit: true, publish: true, review: true });
  });

  it('puts nothing of a link into the release answers: no token, no hash, no link', async () => {
    const w = world();
    const app = await make(w);
    const created = await call(app, w.addSession('manager'), 'POST', linksUrl(P1, R1), {});
    expect(created.statusCode).toBe(201);
    const owner = w.addSession('owner');
    for (const res of [await call(app, owner, 'GET', `/projects/${P1}/releases`), await call(app, owner, 'GET', `/projects/${P1}/releases/${R1}`)]) {
      for (const secret of secretsOf(captured.tokens[0]!)) expect(res.body).not.toContain(secret);
      expect(res.body).not.toMatch(/tokenHash|token_hash|#token=|review-links/);
    }
  });
});

describe('can.review, person by person (the permission is the manager\'s and the Owner\'s, not everybody\'s who may read)', () => {
  const canOn = async (w: World, app: App, who: Who, project: string, release?: string) => {
    const res = await call(app, w.addSession(who), 'GET', release ? `/projects/${project}/releases/${release}` : `/projects/${project}/releases`);
    return { status: res.statusCode, review: res.statusCode === 200 ? (res.json() as { can: { review: boolean } }).can.review : null };
  };

  it('the Owner may review in every project of the company, as a list and as a release, without managing any of them', async () => {
    const w = world();
    const app = await make(w);
    expect(await canOn(w, app, 'owner', P1)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'owner', P2)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'owner', P1, R1)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'owner', P2, R2)).toEqual({ status: 200, review: true });
  });

  it('a Project Manager may review inside their own project and nowhere else: the same person is a manager of one project and a plain member of another', async () => {
    const w = world();
    const app = await make(w);
    // `manager` manages P1 and is nothing in P2; `pm` manages P2 and is only a member of P1
    expect(await canOn(w, app, 'manager', P1)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'manager', P1, R1)).toEqual({ status: 200, review: true });
    expect((await canOn(w, app, 'manager', P2)).status).toBe(404);
    expect(await canOn(w, app, 'pm', P2)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'pm', P2, R2)).toEqual({ status: 200, review: true });
    expect(await canOn(w, app, 'pm', P1)).toEqual({ status: 200, review: false });
    expect(await canOn(w, app, 'pm', P1, R1)).toEqual({ status: 200, review: false });
  });

  it('a developer who may read the project (projects.read) still does not get it', async () => {
    const w = world();
    const app = await make(w);
    expect(await canOn(w, app, 'dev', P1)).toEqual({ status: 200, review: false });
    expect(await canOn(w, app, 'dev', P1, R1)).toEqual({ status: 200, review: false });
    expect(await canOn(w, app, 'dev', P1, R1_DRAFT)).toEqual({ status: 200, review: false });
    expect((await canOn(w, app, 'outsider', P1)).status).toBe(404); // and one who is not in the project does not even see it
  });

  it('is never granted across companies: another company\'s people get 404 on these projects, and have it only in their own', async () => {
    const w = world();
    const app = await make(w);
    for (const who of ['ownerB', 'managerB'] as const) {
      for (const [project, release] of [[P1, undefined], [P2, undefined], [P1, R1], [P2, R2]] as const) expect((await canOn(w, app, who, project, release)).status).toBe(404);
      expect(await canOn(w, app, who, PB)).toEqual({ status: 200, review: true });
    }
    for (const who of ['owner', 'manager', 'pm', 'dev'] as const) expect((await canOn(w, app, who, PB)).status).toBe(404);
  });
});

describe('ReleaseSummary.review (the review of a release, as the team sees it)', () => {
  type Body = { releases: Array<{ id: string; review: unknown } & Record<string, unknown>>; can: Record<string, boolean> };
  const listOf = async (w: World, app: App, who: Who, project = P1) => (await call(app, w.addSession(who), 'GET', `/projects/${project}/releases`)).json() as Body;
  const reviewIn = (body: Body, release: string) => body.releases.find((r) => r.id === release)!.review;
  const T = (days: number) => new Date(DB_CLOCK.getTime() + days * DAY);

  it('is `null` when there is no link: the key is always there, for a published release and for a draft', async () => {
    const w = world();
    const app = await make(w);
    const body = await listOf(w, app, 'manager');
    expect(body.releases.map((r) => r.id).sort()).toEqual([R1, R1_DRAFT].sort());
    for (const release of body.releases) expect(release).toHaveProperty('review', null);
    const detail = (await call(app, w.addSession('manager'), 'GET', `/projects/${P1}/releases/${R1}`)).json() as { release: { review: unknown } };
    expect(detail.release).toHaveProperty('review', null);
  });

  it.each([
    ['an open link', {}, { state: 'open', decision: null, decidedAt: null }],
    ['an expired link nobody revoked', { createdAt: T(-9), expiresAt: T(-2) }, { state: 'expired', decision: null, decidedAt: null }],
    ['a revoked link', { revokedAt: T(-1), revokedById: USERS.owner.id }, { state: 'revoked', decision: null, decidedAt: null }],
    ['an approval', { decision: 'approved', decidedAt: T(-1), clientName: 'Ayşe', clientComment: 'Çok güzel' }, { state: 'decided', decision: 'approved', decidedAt: T(-1).toISOString() }],
    ['a request for changes', { decision: 'revision_requested', decidedAt: T(-2), clientName: 'Ayşe' }, { state: 'decided', decision: 'revision_requested', decidedAt: T(-2).toISOString() }],
    ['a rejection', { decision: 'rejected', decidedAt: T(-3), clientName: 'Ayşe', clientComment: 'Hayır' }, { state: 'decided', decision: 'rejected', decidedAt: T(-3).toISOString() }],
  ])('shows %s as its state, its decision and the time of the decision, and nothing else', async (_name, link, expected) => {
    const w = world();
    const app = await make(w);
    const mine = w.addLink({ releaseId: R1, ...link });
    for (const who of ['owner', 'manager'] as const) {
      const body = await listOf(w, app, who);
      expect(reviewIn(body, R1)).toEqual(expected);
      expect(Object.keys(reviewIn(body, R1) as object).sort()).toEqual(['decidedAt', 'decision', 'state']);
      expect(reviewIn(body, R1_DRAFT)).toBeNull();
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/Ayşe|güzel|Hayır|clientName|clientComment|tokenHash|token_hash/);
      expect(text).not.toContain(mine.id); // not even the id of the link
      const detail = (await call(app, w.addSession(who), 'GET', `/projects/${P1}/releases/${R1}`)).json() as { release: { review: unknown } };
      expect(detail.release.review).toEqual(expected);
    }
  });

  it('shows the LATEST link of the release: a new one speaks over the older ones', async () => {
    const w = world();
    const app = await make(w);
    w.addLink({ releaseId: R1, createdAt: T(-8), expiresAt: T(-1), revokedAt: T(-5), revokedById: USERS.owner.id });
    w.addLink({ releaseId: R1, createdAt: T(-4), revokedAt: T(-2), revokedById: USERS.owner.id });
    expect(reviewIn(await listOf(w, app, 'owner'), R1)).toMatchObject({ state: 'revoked' });
    w.addLink({ releaseId: R1, createdAt: T(-1) });
    expect(reviewIn(await listOf(w, app, 'owner'), R1)).toMatchObject({ state: 'open' });
  });

  it('judges «open» and «expired» with the DATABASE clock, never the application\'s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z')); // the application's clock is 31 years behind
    const w = world();
    const app = await make(w);
    w.addLink({ releaseId: R1, expiresAt: T(6) });
    expect(reviewIn(await listOf(w, app, 'manager'), R1)).toMatchObject({ state: 'open' });
    w.state.clock = T(7); // the database's time moves past the end of the link
    expect(reviewIn(await listOf(w, app, 'manager'), R1)).toMatchObject({ state: 'expired' });
    vi.useRealTimers();
  });

  it('is `null` for everybody who may not manage the links, even when a link exists, and nothing about the links is read for them', async () => {
    const w = world();
    const app = await make(w);
    w.addLink({ releaseId: R1, decision: 'approved', decidedAt: T(-1), clientName: 'Ayşe' });
    for (const who of ['pm', 'dev'] as const) {
      w.calls.length = 0;
      const body = await listOf(w, app, who);
      expect(reviewIn(body, R1)).toBeNull();
      const detail = (await call(app, w.addSession(who), 'GET', `/projects/${P1}/releases/${R1}`)).json() as { release: { review: unknown } };
      expect(detail.release.review).toBeNull();
      expect(w.calls).toEqual(expect.not.arrayContaining(['reviewLink.findMany', 'clock']));
      expect(JSON.stringify(body)).not.toMatch(/"approved"|"state":"decided"|Ayşe/);
    }
  });

  it('shows a company only its own links, and nobody else\'s project at all', async () => {
    const w = world();
    const app = await make(w);
    w.addLink({ releaseId: R1, decision: 'approved', decidedAt: T(-1), clientName: 'Ayşe' }); // company A
    w.addLink({ releaseId: RB, createdById: USERS.managerB.id, revokedAt: T(-1), revokedById: USERS.ownerB.id }); // company B
    const own = await listOf(w, app, 'ownerB', PB);
    expect(reviewIn(own, RB)).toEqual({ state: 'revoked', decision: null, decidedAt: null });
    expect(JSON.stringify(own)).not.toMatch(/"approved"|"state":"decided"|Ayşe/); // nothing of company A's decision
    expect((await call(app, w.addSession('ownerB'), 'GET', `/projects/${P1}/releases`)).statusCode).toBe(404);
    expect((await call(app, w.addSession('owner'), 'GET', `/projects/${PB}/releases`)).statusCode).toBe(404);
  });

  it('changes nothing of create, edit and publish: every person gets the same three answers whatever the review is', async () => {
    const baseline = new Map<Who, Record<string, boolean>>();
    const scenarios: Array<[string, Parameters<World['addLink']>[0] | null]> = [
      ['no link', null],
      ['an open link', { releaseId: R1 }],
      ['an expired link', { releaseId: R1, createdAt: T(-9), expiresAt: T(-2) }],
      ['a revoked link', { releaseId: R1, revokedAt: T(-1), revokedById: USERS.owner.id }],
      ['a decision', { releaseId: R1, decision: 'approved', decidedAt: T(-1), clientName: 'Ayşe' }],
    ];
    for (const [, link] of scenarios) {
      const w = world();
      const app = await make(w);
      if (link) w.addLink(link);
      for (const who of ['owner', 'manager', 'pm', 'dev'] as const) {
        const { create, edit, publish, review } = (await listOf(w, app, who)).can as { create: boolean; edit: boolean; publish: boolean; review: boolean };
        const three = { create, edit, publish };
        if (!baseline.has(who)) baseline.set(who, three);
        expect(three).toEqual(baseline.get(who)); // the same as with no link at all
        expect(review).toBe(who === 'owner' || who === 'manager'); // and `review` follows the person only, never the link
      }
    }
    expect(Object.fromEntries(baseline)).toEqual({
      owner: { create: false, edit: true, publish: false },
      manager: { create: false, edit: true, publish: true },
      pm: { create: false, edit: false, publish: false },
      dev: { create: false, edit: false, publish: false },
    });
  });

  it('keeps every field the release answers already had, and every top-level key of the answers', async () => {
    const w = world();
    const app = await make(w);
    const list = await listOf(w, app, 'manager');
    expect(Object.keys(list).sort()).toEqual(['can', 'project', 'releases']);
    for (const release of list.releases) expect(Object.keys(release).sort()).toEqual(['createdAt', 'createdBy', 'id', 'label', 'notes', 'publishedAt', 'publishedBy', 'review', 'state', 'title']);
    const detail = (await call(app, w.addSession('manager'), 'GET', `/projects/${P1}/releases/${R1}`)).json() as Record<string, unknown> & { release: object };
    expect(Object.keys(detail).sort()).toEqual(['can', 'draft', 'project', 'release', 'snapshot']);
    expect(Object.keys(detail.release).sort()).toEqual(['createdAt', 'createdBy', 'id', 'label', 'notes', 'publishedAt', 'publishedBy', 'review', 'state', 'title']);
  });
});

describe('the wiring', () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');

  it('app.ts registers the review-link routes, after the release routes, with the origin of the application', () => {
    const app = read('../app.ts');
    expect(app).toContain("import { registerReviewLinkRoutes } from './delivery/reviewLinkRoutes.js';");
    const release = app.indexOf('await registerReleaseRoutes(');
    const review = app.indexOf('await registerReviewLinkRoutes(app, { service: createReviewLinkService({ db: options.db, appOrigin: config.appOrigin }) });');
    expect(release).toBeGreaterThan(-1);
    expect(review).toBeGreaterThan(release);
  });

  it('every route is behind the project guard, checks its ids and body before the service, and says no-store', () => {
    const source = read('./reviewLinkRoutes.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    expect(source.match(/app\.(get|post)\(/g)).toHaveLength(3);
    expect(source).toContain("const guard = { preHandler: app.auth.allowed('projects.read') };");
    expect(source.match(/, guard, async/g)).toHaveLength(3);
    expect(source.match(/noStore\(reply\)/g)).toHaveLength(3);
    expect(source.match(/parseReviewLinkReleasePath\(request\.params\)|parseReviewLinkPath\(request\.params\)/g)).toHaveLength(3);
    expect(source).not.toMatch(/service\.\w+\([^)]*request\.(body|params|query)/); // the service gets what the checks returned, never a raw request field
    expect(source).not.toMatch(/\bconsole\.|request\.log|reply\.log/);
  });

  it('the routes read no id or time from the request but the path and the shaped body; the person is the session\'s', () => {
    const source = read('./reviewLinkRoutes.ts');
    expect(source).toContain('user(request)');
    expect(source.match(/user\(request\)/g)).toHaveLength(3);
    expect(source).not.toMatch(/request\.(headers|query|cookies)/);
  });

  it('the three ids of the fixtures are what the tests below assume (a guard against editing the kit by mistake)', () => {
    expect([P1, P2, PB, R1, R1_DRAFT, R2, RB].every((id) => /^00000000-0000-4000-8000-\d{12}$/.test(id))).toBe(true);
    expect(new Set([P1, P2, PB, R1, R1_DRAFT, R2, RB]).size).toBe(7);
  });
});
