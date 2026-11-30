import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminLink, asApp, createWorld, must, publishRelease, refusedAlone, SNAPSHOT, tenant, type World } from './reviewLinkFixtures.js';

/* The two doors of the public page, `review_link_open` and `review_link_decide`, as the LIMITED application role on a real PostgreSQL (the throw-away `codr_test`).
   Written for the approved test run. They take NOTHING but the token hash: the company, project and release come from the row the hash matches (S2), the clock is the
   database's (no time argument), one answer is recorded once (S3: C4, C5), and a link that has expired is refused without an artificial clock (C7). */

let admin: Pool;
let app: Pool;
let racers: Pool; // many connections at once: the simultaneous answers of C4 and C5
let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  racers = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 24 });
  A = await createWorld(admin, 'A');
  B = await createWorld(admin, 'B');
});
afterAll(async () => {
  await racers.end();
  await app.end();
  await admin.end();
});

type Decision = 'approved' | 'revision_requested' | 'rejected';
const open = (hash: Buffer | null) => app.query<Record<string, unknown>>(`select * from public.review_link_open($1)`, [hash]).then((r) => r.rows);
const decide = (db: Pool, hash: Buffer, decision: string, name: string | null, comment: string | null) =>
  db.query<{ ok: boolean }>(`select public.review_link_decide($1, $2::public.review_decision, $3, $4) as ok`, [hash, decision, name, comment]).then((r) => r.rows[0]!.ok);
const newRelease = (w: World, project = w.live) => publishRelease(admin, w, project);
const row = async (id: string) => (await admin.query(`select decision, decided_at, client_name, client_comment, revoked_at from review_links where id = $1`, [id])).rows[0] as { decision: string | null; decided_at: Date | null; client_name: string | null; client_comment: string | null; revoked_at: Date | null };
const auditCount = async (linkId: string) => (await admin.query<{ n: number }>(`select count(*)::int as n from audit_log where action = 'review_link.decided' and details->>'linkId' = $1`, [linkId])).rows[0]!.n;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// ---------------------------------------------------------------------------------------------------------------------------------
describe('review_link_open', () => {
  it('B1: each token opens ITS OWN company\'s release and nothing of the other: the answer is the least the page needs, with no internal id', async () => {
    const a = await newRelease(A);
    const b = await newRelease(B);
    const linkA = await adminLink(admin, A, a.id);
    const linkB = await adminLink(admin, B, b.id, { by: B.pm, project: B.live });
    const fromA = await open(linkA.hash);
    const fromB = await open(linkB.hash);
    expect(fromA).toHaveLength(1);
    expect(fromB).toHaveLength(1);
    expect(fromA[0]).toMatchObject({ company_name: A.name, company_language: 'ar', release_minor: a.minor, release_snapshot: SNAPSHOT });
    expect(fromB[0]).toMatchObject({ company_name: B.name, release_minor: b.minor, release_snapshot: SNAPSHOT });
    expect(Object.keys(fromA[0]!)).toEqual(['company_name', 'company_language', 'release_minor', 'release_published_at', 'release_snapshot', 'link_expires_at']);
    expect(JSON.stringify(fromA[0])).not.toMatch(UUID); // no company, project, release, link or user id
    expect(JSON.stringify(fromB[0])).not.toContain(A.name);
  });

  it('B1: a hash that is not a link\'s gives NO row: unknown, all zeros, a wrong length, null, the hash of a SESSION token and the hash of an INVITATION token', async () => {
    const sessionHash = randomBytes(32);
    const invitationHash = randomBytes(32);
    await admin.query(`insert into sessions (token_hash, company_id, user_id, expires_at) values ($1, $2, $3, now() + interval '8 hours')`, [sessionHash, A.id, A.pm]);
    await admin.query(`insert into invitations (token_hash, purpose, company_id, user_id, expires_at) values ($1, 'member_invite', $2, $3, now() + interval '3 days')`, [invitationHash, A.id, A.dev]);
    await adminLink(admin, A, (await newRelease(A)).id); // there IS a valid link in the database: the others still find nothing
    for (const hash of [randomBytes(32), Buffer.alloc(32), randomBytes(31), randomBytes(33), Buffer.alloc(0), null, sessionHash, invitationHash]) expect(await open(hash), `${hash?.byteLength ?? 'null'} bytes`).toHaveLength(0);
  });

  it('works the same whatever context the caller carries: the company comes from the hash, never from the session (a signed-in member of ANOTHER company, or no context at all)', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release.id);
    for (const ctx of [tenant(B.id), {}, { scope: 'auth' }, { scope: 'platform', actor: '00000000-0000-4000-8000-000000000000' }]) {
      const rows = await asApp(app, ctx, async (c) => (await c.query(`select company_name from public.review_link_open($1)`, [link.hash])).rows);
      expect(rows, JSON.stringify(ctx)).toEqual([{ company_name: A.name }]);
    }
  });

  it('opens nothing once the link is revoked, decided or expired, once the company is not active, or once the project is archived (B8): no row, whatever the reason', async () => {
    const world = await createWorld(admin, 'C');
    const fresh = async () => adminLink(admin, world, (await newRelease(world)).id);

    const revoked = await fresh();
    await admin.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [revoked.id, world.pm]);
    expect(await open(revoked.hash)).toHaveLength(0);

    const decided = await fresh();
    expect(await decide(admin, decided.hash, 'approved', 'Ayşe', null)).toBe(true);
    expect(await open(decided.hash)).toHaveLength(0);

    const expired = await adminLink(admin, world, (await newRelease(world)).id, { createdAt: `now() - interval '10 days'`, expiresAt: `now() - interval '3 days'` });
    expect(await open(expired.hash)).toHaveLength(0);

    const live = await fresh();
    expect(await open(live.hash)).toHaveLength(1); // the control: the same link is open now
    for (const status of ['frozen', 'expired']) {
      await admin.query(`update companies set status = $2::company_status where id = $1`, [world.id, status]);
      expect(await open(live.hash), `company ${status}`).toHaveLength(0);
      expect(await decide(admin, live.hash, 'approved', 'Ayşe', null), `company ${status}`).toBe(false);
    }
    await admin.query(`update companies set status = 'active' where id = $1`, [world.id]);
    expect(await open(live.hash)).toHaveLength(1); // the reason was the company, nothing else
    await admin.query(`update projects set status = 'archived', archived_at = now() where id = $1`, [world.live]);
    expect(await open(live.hash), 'project archived').toHaveLength(0);
    expect(await decide(admin, live.hash, 'approved', 'Ayşe', null), 'project archived').toBe(false);
    expect(await auditCount(live.id)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('review_link_decide', () => {
  it('records the decision ONCE, with the database clock: name and comment trimmed, one audit entry without name or comment, written by no user', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release.id);
    const before = (await admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0]!.t;
    expect(await decide(app, link.hash, 'approved', '  Ayşe Yılmaz  ', '  Tamam, devam.  ')).toBe(true);
    const after = (await admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0]!.t;

    expect(await row(link.id)).toMatchObject({ decision: 'approved', client_name: 'Ayşe Yılmaz', client_comment: 'Tamam, devam.', revoked_at: null });
    const times = (await admin.query<{ inside: boolean; before_expiry: boolean }>(
      `select decided_at >= date_trunc('milliseconds', $2::timestamptz) and decided_at <= $3::timestamptz as inside, decided_at < expires_at as before_expiry from review_links where id = $1`,
      [link.id, before, after],
    )).rows[0]!;
    expect(times).toEqual({ inside: true, before_expiry: true }); // the time is the DATABASE's, between the call and the answer, and before the expiry

    const audit = (await admin.query(`select actor_kind, actor_id, company_id, action, target_kind, target_id, details from audit_log where details->>'linkId' = $1`, [link.id])).rows;
    expect(audit).toEqual([{ actor_kind: 'system', actor_id: null, company_id: A.id, action: 'review_link.decided', target_kind: 'project', target_id: A.live, details: { decision: 'approved', release: release.minor, linkId: link.id } }]);
    expect(JSON.stringify(audit)).not.toMatch(/Ayşe|Tamam/); // the name and the comment stay on the link row

    expect(await decide(app, link.hash, 'rejected', 'Başka', 'başka'), 'a second answer').toBe(false);
    expect(await row(link.id)).toMatchObject({ decision: 'approved', client_name: 'Ayşe Yılmaz' });
    expect(await auditCount(link.id)).toBe(1);
    expect(await open(link.hash)).toHaveLength(0); // the link closes after the decision (D-06)
  });

  it('stores all three decisions, and an empty or missing comment as no comment', async () => {
    for (const [decision, comment] of [['approved', null], ['revision_requested', ''], ['rejected', '   ']] as const) {
      const link = await adminLink(admin, A, (await newRelease(A)).id);
      expect(await decide(app, link.hash, decision, 'Ali', comment)).toBe(true);
      expect(await row(link.id)).toMatchObject({ decision, client_name: 'Ali', client_comment: null });
    }
  });

  it('answers false and writes NOTHING for a hash that is not a link, and for a revoked or an expired link', async () => {
    const release = await newRelease(A);
    const revoked = await adminLink(admin, A, release.id);
    await admin.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [revoked.id, A.pm]);
    const expired = await adminLink(admin, A, (await newRelease(A)).id, { createdAt: `now() - interval '10 days'`, expiresAt: `now() - interval '3 days'` });
    for (const hash of [randomBytes(32), Buffer.alloc(32), revoked.hash, expired.hash]) expect(await decide(app, hash, 'approved', 'Ayşe', null)).toBe(false);
    expect(await row(revoked.id)).toMatchObject({ decision: null, client_name: null });
    expect(await row(expired.id)).toMatchObject({ decision: null, client_name: null });
    expect(await auditCount(revoked.id)).toBe(0);
    expect(await auditCount(expired.id)).toBe(0);
  });

  it('refuses a blank name, a name that is too long, and a decision that is not one of the three: an error, and nothing is written', async () => {
    const link = await adminLink(admin, A, (await newRelease(A)).id);
    expect((await refusedAlone(decide(app, link.hash, 'approved', '   ', null))).constraint).toBe('review_links_client_name');
    expect((await refusedAlone(decide(app, link.hash, 'approved', 'x'.repeat(121), null))).code).toBe('22001');
    expect((await refusedAlone(decide(app, link.hash, 'approved', null, null))).code).toBe('23514');
    expect((await refusedAlone(decide(app, link.hash, 'maybe', 'Ayşe', null))).code).toBe('22P02');
    expect(await row(link.id)).toMatchObject({ decision: null, client_name: null, decided_at: null });
    expect(await auditCount(link.id)).toBe(0);
  });

  it('the decision and its audit entry are ONE step: rolled back together, standing together', async () => {
    const link = await adminLink(admin, A, (await newRelease(A)).id);
    const client = await admin.connect();
    try {
      await client.query('begin');
      expect((await client.query(`select public.review_link_decide($1, 'approved', 'Ayşe', null) as ok`, [link.hash])).rows[0]).toEqual({ ok: true });
      await client.query('rollback');
    } finally {
      client.release();
    }
    expect(await row(link.id)).toMatchObject({ decision: null, decided_at: null });
    expect(await auditCount(link.id)).toBe(0);
    expect(await decide(app, link.hash, 'approved', 'Ayşe', null)).toBe(true); // and the link was still open
    expect(await auditCount(link.id)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('simultaneous answers (S3: C4, C5)', () => {
  it('C4: twenty clients answer the same link at once with different answers: exactly ONE wins, the row carries the winner\'s own values, and there is one audit entry', async () => {
    const link = await adminLink(admin, A, (await newRelease(A)).id);
    const decisions: Decision[] = ['approved', 'revision_requested', 'rejected'];
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => decide(racers, link.hash, decisions[i % 3]!, `Müşteri ${i}`, `yorum ${i}`)));
    expect(answers.filter(Boolean)).toHaveLength(1);
    const winner = answers.findIndex(Boolean);
    expect(await row(link.id)).toMatchObject({ decision: decisions[winner % 3], client_name: `Müşteri ${winner}`, client_comment: `yorum ${winner}` }); // no mixing of two answers
    expect(await auditCount(link.id)).toBe(1);
    expect((await admin.query<{ n: number }>(`select count(*)::int as n from review_links where release_id = (select release_id from review_links where id = $1) and decided_at is not null`, [link.id])).rows[0]!.n).toBe(1);
  });

  it('C5: an answer and a revocation at the same moment: ONE of them wins, never both, and the row ends in one state (twelve rounds)', async () => {
    for (let round = 0; round < 12; round++) {
      const link = await adminLink(admin, A, (await newRelease(A)).id);
      const revoke = async (): Promise<number> => {
        const client = await racers.connect();
        try {
          await client.query('begin');
          await client.query(`select set_config('app.scope', 'tenant', true), set_config('app.company_id', $1, true)`, [A.id]);
          const done = await client.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1 and decided_at is null and revoked_at is null`, [link.id, A.pm]);
          await client.query('commit');
          return done.rowCount ?? 0;
        } catch (error) {
          await client.query('rollback').catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
      };
      const [decided, revoked] = await Promise.all([decide(racers, link.hash, 'approved', 'Ayşe', null), revoke()]);
      expect((decided ? 1 : 0) + revoked, `round ${round}: exactly one of the two may succeed`).toBe(1);
      const state = await row(link.id);
      expect(state.decided_at !== null && state.revoked_at !== null, `round ${round}: never both`).toBe(false);
      expect(state.decided_at !== null).toBe(decided);
      expect(state.revoked_at !== null).toBe(revoked === 1);
      expect(await auditCount(link.id)).toBe(decided ? 1 : 0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('expiry, with the database clock and no artificial time (C7)', () => {
  it('(أ) a link that has ALREADY expired (a fixture written by the administrator with past dates): not opened, not answered, nothing written', async () => {
    const link = await adminLink(admin, A, (await newRelease(A)).id, { createdAt: `now() - interval '10 days'`, expiresAt: `now() - interval '3 days'` });
    expect(await open(link.hash)).toHaveLength(0);
    expect(await decide(app, link.hash, 'approved', 'Ayşe', null)).toBe(false);
    expect(await row(link.id)).toMatchObject({ decision: null, decided_at: null });
    expect(await auditCount(link.id)).toBe(0);
  });

  it('(ب،ج) links that expire in three real seconds: open and answer while valid, refused after pg_sleep(3.5); the stored time falls between the call and the expiry', async () => {
    const releases = [await newRelease(A), await newRelease(A), await newRelease(A)]; // published first, so the three links below are inserted one right after the other
    const soon = { expiresAt: `clock_timestamp() + interval '3 seconds'` };
    const [toOpen, toAnswerLate, toAnswerNow] = [await adminLink(admin, A, releases[0]!.id, soon), await adminLink(admin, A, releases[1]!.id, soon), await adminLink(admin, A, releases[2]!.id, soon)];

    expect(await open(toOpen.hash), 'valid right now').toHaveLength(1);
    const called = (await admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0]!.t;
    expect(await decide(app, toAnswerNow.hash, 'approved', 'Ayşe', null)).toBe(true);
    const stored = (await admin.query<{ inside: boolean }>(`select decided_at >= date_trunc('milliseconds', $2::timestamptz) and decided_at < expires_at as inside from review_links where id = $1`, [toAnswerNow.id, called])).rows[0]!;
    expect(stored.inside).toBe(true);

    await admin.query('select pg_sleep(3.5)');
    expect(await open(toOpen.hash), 'after the expiry').toHaveLength(0);
    expect(await decide(app, toAnswerLate.hash, 'approved', 'Ayşe', null), 'after the expiry').toBe(false);
    expect(await row(toAnswerLate.id)).toMatchObject({ decision: null, decided_at: null });
    expect(await auditCount(toAnswerLate.id)).toBe(0);
  });

  it('(د) the functions take no time: nothing but the hash, and the answer, can be passed in', async () => {
    const { rows } = await admin.query<{ name: string; args: string }>(`select proname::text as name, pg_get_function_arguments(oid) as args from pg_proc where pronamespace = 'public'::regnamespace and proname in ('review_link_open', 'review_link_decide') order by 1`);
    expect(rows).toEqual([
      { name: 'review_link_decide', args: 'p_token_hash bytea, p_decision review_decision, p_name text, p_comment text' },
      { name: 'review_link_open', args: 'p_token_hash bytea' },
    ]);
  });
});
