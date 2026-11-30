import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectFacts, evaluateFacts, PINNED_SEARCH_PATH, PUBLIC_FUNCTIONS, REVIEW_LINK_INSERT_COLUMNS, REVIEW_LINK_UPDATE_COLUMNS, TRIGGER_FUNCTION } from '../db/privilegeAudit.js';
import { adminLink, adminTx, asApp, createWorld, must, publishRelease, refused, refusedAlone, runOn, tenant, type World } from './reviewLinkFixtures.js';

/* CLIENT REVIEW LINK (RC-1) at the DATABASE level, on a real PostgreSQL (the throw-away `codr_test`, built from the real migrations under the database target
   guard). Written for the approved test run; see docs/CLIENT_REVIEW_PLAN.md (S2 and B2…B6, B10, B11). The table, its CHECKs, its indexes, its trigger, its policies and the
   privileges of the application role. The functions of the public page are tried in reviewLink.functions.db.test.ts, the shadowing of their objects in
   reviewLink.shadowing.db.test.ts, and the migration with its rollback in src/db/reviewLinkMigration.db.test.ts. */

let admin: Pool;
let app: Pool;
let A: World;
let B: World;
beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  app = new Pool({ connectionString: must('TEST_DATABASE_URL'), max: 4 });
  A = await createWorld(admin, 'A');
  B = await createWorld(admin, 'B');
});
afterAll(async () => {
  await app.end();
  await admin.end();
});

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const newRelease = (w: World, project = w.live) => publishRelease(admin, w, project).then((r) => r.id);
const COLUMNS = ['id', 'company_id', 'project_id', 'release_id', 'token_hash', 'created_by_id', 'created_at', 'expires_at', 'revoked_at', 'revoked_by_id', 'decision', 'decided_at', 'client_name', 'client_comment'];

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the table', () => {
  it('holds only what the design says: a HASH (never a token) and no address of any kind (D-07)', async () => {
    const { rows } = await admin.query<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'review_links' order by ordinal_position`);
    expect(rows.map((r) => r.column_name)).toEqual(COLUMNS);
    for (const { column_name: name } of rows) {
      if (/token|secret|password/i.test(name)) expect(name).toBe('token_hash');
      expect(name, `${name} could hold an address`).not.toMatch(/(^|_)(ip|ipv4|ipv6|address|remote|port|host|agent)(_|$)/);
    }
  });

  it('has row-level security ENABLED and FORCED, and exactly THREE policies: tenant select / insert / update, for codr_app only (no auth, platform, maintenance or delete policy)', async () => {
    const table = (await admin.query<{ rls: boolean; forced: boolean }>(`select relrowsecurity as rls, relforcerowsecurity as forced from pg_class where oid = 'public.review_links'::regclass`)).rows[0]!;
    expect(table).toEqual({ rls: true, forced: true });
    const { rows } = await admin.query<{ policyname: string; cmd: string; roles: string[] }>(`select policyname, cmd, roles::text[] as roles from pg_policies where schemaname = 'public' and tablename = 'review_links' order by 1`);
    expect(rows.map((r) => [r.policyname, r.cmd])).toEqual([
      ['review_links_tenant_insert', 'INSERT'],
      ['review_links_tenant_select', 'SELECT'],
      ['review_links_tenant_update', 'UPDATE'],
    ]);
    for (const row of rows) expect(row.roles, row.policyname).toEqual(['codr_app']);
  });

  it('refuses a token hash that is not exactly 32 bytes, and a hash used twice', async () => {
    const release = await newRelease(A);
    await adminTx(admin, async (c) => {
      for (const bytes of [0, 31, 33]) expect((await refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')`, [A.id, A.live, release, randomBytes(bytes), A.pm])).constraint, `${bytes} bytes`).toBe('review_links_token_hash_length');
      const hash = randomBytes(32);
      await adminLink(c, A, release, { hash });
      await c.query(`update review_links set revoked_at = now(), revoked_by_id = $1 where token_hash = $2`, [A.pm, hash]);
      expect((await refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')`, [A.id, A.live, release, hash, A.pm])).constraint).toBe('review_links_token_hash_key');
    });
  });

  it('keeps the expiry between the creation and 30 days later (D-06), the boundary included', async () => {
    const release = await newRelease(A);
    await adminTx(admin, async (c) => {
      const insert = (created: string, expires: string) =>
        c.query(`insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, created_at, expires_at) values ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`, [A.id, A.live, release, randomBytes(32), A.pm, created, expires]);
      const refusedInsert = (created: string, expires: string) => refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, created_at, expires_at) values ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`, [A.id, A.live, release, randomBytes(32), A.pm, created, expires]);
      expect((await refusedInsert('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')).constraint).toBe('review_links_expiry_window'); // not after the creation
      expect((await refusedInsert('2026-01-01T00:00:00Z', '2025-12-31T00:00:00Z')).constraint).toBe('review_links_expiry_window'); // before it
      expect((await refusedInsert('2026-01-01T00:00:00Z', '2026-01-31T00:00:01Z')).constraint).toBe('review_links_expiry_window'); // 30 days and a second
      await insert('2026-01-01T00:00:00Z', '2026-01-31T00:00:00Z'); // exactly 30 days
    });
  });

  it('keeps its other rules in the table itself: the decision comes whole or not at all, a comment needs a decision, a name is not blank, a link is revoked OR decided (checked with the trigger switched off, inside a rolled-back transaction)', async () => {
    await adminTx(admin, async (c) => {
      await c.query('alter table review_links disable trigger review_links_rules'); // so the CHECKs themselves answer, not the trigger above them
      const row = async (columns: string, values: string) => {
        const release = await newRelease(A);
        return refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at, ${columns}) values ($1, $2, $3, $4, $5, now() + interval '1 day', ${values})`, [A.id, A.live, release, randomBytes(32), A.pm]);
      };
      expect((await row('decision', `'approved'`)).constraint).toBe('review_links_decision_shape');
      expect((await row('decided_at, client_name', `now(), 'Ayşe'`)).constraint).toBe('review_links_decision_shape');
      expect((await row('decision, decided_at', `'approved', now()`)).constraint).toBe('review_links_decision_shape'); // no name
      expect((await row('client_comment', `'yorum'`)).constraint).toBe('review_links_decision_shape'); // a comment without a decision
      expect((await row('decision, decided_at, client_name', `'approved', now(), '   '`)).constraint).toBe('review_links_client_name');
      expect((await row('decision, decided_at, client_name', `'approved', now(), '${'x'.repeat(121)}'`)).code).toBe('22001'); // 120 is the limit
      expect((await row('revoked_at', 'now()')).constraint).toBe('review_links_revoked_pair');
      expect((await row('revoked_by_id', `'${A.pm}'`)).constraint).toBe('review_links_revoked_pair');
      expect((await row('revoked_at, revoked_by_id, decision, decided_at, client_name', `now(), '${A.pm}', 'approved', now(), 'Ayşe'`)).constraint).toBe('review_links_revoked_or_decided');
      // the same statements are accepted when they are well formed: the refusals above are about the rule, not about the harness
      const release = await newRelease(A);
      await c.query(`insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at, decision, decided_at, client_name, client_comment) values ($1, $2, $3, $4, $5, now() + interval '1 day', 'rejected', now(), 'Ayşe', 'yorum')`, [A.id, A.live, release, randomBytes(32), A.pm]);
    });
  });

  it('allows ONE open link per release and ONE decision per release, whatever the application does (C3)', async () => {
    const release = await newRelease(A);
    await adminTx(admin, async (c) => {
      const first = await adminLink(c, A, release);
      const error = await refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')`, [A.id, A.live, release, randomBytes(32), A.pm]);
      expect(error.constraint).toBe('review_links_one_open_per_release');
      // once the first is revoked, a new one is possible again
      await c.query(`update review_links set revoked_at = now(), revoked_by_id = $1 where id = $2`, [A.pm, first.id]);
      await adminLink(c, A, release);
    });
    const other = await newRelease(A);
    await adminTx(admin, async (c) => {
      await c.query('alter table review_links disable trigger review_links_rules');
      const decided = (token: Buffer) => c.query(`insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at, decision, decided_at, client_name) values ($1, $2, $3, $4, $5, now() + interval '1 day', 'approved', now(), 'Ayşe')`, [A.id, A.live, other, token, A.pm]);
      await decided(randomBytes(32));
      await expect(refusedAlone(decided(randomBytes(32)))).resolves.toMatchObject({ constraint: 'review_links_one_decision_per_release' });
    });
  });

  it('points only at rows of its own company: the project, the release, the creator and the revoker are composite foreign keys', async () => {
    const release = await newRelease(A);
    await adminTx(admin, async (c) => {
      await c.query('alter table review_links disable trigger review_links_rules'); // the trigger would answer first; here the keys answer
      const insert = (project: string, rel: string, by: string, extra = '') =>
        refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at${extra ? ', revoked_at, revoked_by_id' : ''}) values ($1, $2, $3, $4, $5, now() + interval '1 day'${extra})`, [A.id, project, rel, randomBytes(32), by]);
      expect((await insert(B.live, release, A.pm)).constraint).toBe('review_links_company_id_project_id_fkey');
      expect((await insert(A.live, B.draftRelease, A.pm)).constraint).toBe('review_links_company_id_release_id_fkey');
      expect((await insert(A.live, release, B.pm)).constraint).toBe('review_links_company_id_created_by_id_fkey');
      expect((await insert(A.live, release, A.pm, `, now(), '${B.pm}'`)).constraint).toBe('review_links_company_id_revoked_by_id_fkey');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the trigger enforce_review_link_rules', () => {
  const insertLink = (w: World, release: string, project: string, by: string) => ({
    sql: `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days') returning id`,
    params: [w.id, project, release, randomBytes(32), by],
  });

  it('lets the project\'s manager and an active Owner create a link for a published release, as the limited application role', async () => {
    const release = await newRelease(A, A.second);
    await asApp(app, tenant(A.id), async (c) => {
      for (const by of [A.pm, A.owner]) {
        const { sql, params } = insertLink(A, release, A.second, by);
        expect((await c.query(sql, params)).rowCount).toBe(1);
        await c.query(`update review_links set revoked_at = now(), revoked_by_id = $1 where release_id = $2 and revoked_at is null`, [A.pm, release]); // makes room for the next
      }
    });
  });

  it('refuses a creator who is not the project\'s manager or an Owner (another PM, a developer), and one who is disabled (RC-D9)', async () => {
    const release = await newRelease(A);
    await asApp(app, tenant(A.id), async (c) => {
      for (const by of [A.other, A.dev]) {
        const { sql, params } = insertLink(A, release, A.live, by);
        expect((await refused(c, sql, params)).message, by).toBe('review_link_creator_not_allowed');
      }
    });
    await adminTx(admin, async (c) => {
      await c.query(`update users set state = 'disabled' where id = $1`, [A.owner]);
      const { sql, params } = insertLink(A, release, A.live, A.owner);
      expect((await refused(c, sql, params)).message).toBe('review_link_creator_not_allowed');
    });
  });

  it('refuses a draft release, a project that is archived, and a release that belongs to another project', async () => {
    await asApp(app, tenant(A.id), async (c) => {
      let { sql, params } = insertLink(A, A.draftRelease, A.withDraft, A.pm);
      expect((await refused(c, sql, params)).message).toBe('release_not_published');
      ({ sql, params } = insertLink(A, A.archivedRelease, A.archived, A.pm));
      expect((await refused(c, sql, params)).message).toBe('release_closed');
      const release = await newRelease(A, A.live);
      ({ sql, params } = insertLink(A, release, A.second, A.pm)); // the release is the live project's
      expect((await refused(c, sql, params)).message).toBe('release_not_published');
    });
  });

  it('refuses a new link for a release that already has a decision, and writes nothing (C8)', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    expect((await admin.query(`select review_link_decide($1, 'approved', 'Ayşe', null) as ok`, [link.hash])).rows[0]).toEqual({ ok: true });
    const before = (await admin.query<{ n: number }>(`select count(*)::int as n from review_links where release_id = $1`, [release])).rows[0]!.n;
    await asApp(app, tenant(A.id), async (c) => {
      const { sql, params } = insertLink(A, release, A.live, A.pm);
      expect((await refused(c, sql, params)).message).toBe('release_decided');
    });
    expect((await admin.query<{ n: number }>(`select count(*)::int as n from review_links where release_id = $1`, [release])).rows[0]!.n).toBe(before);
  });

  it('a new link starts open: a row that already carries a decision, a revocation or a comment is refused', async () => {
    const release = await newRelease(A);
    await adminTx(admin, async (c) => {
      for (const [columns, values] of [
        ['decision, decided_at, client_name', `'approved', now(), 'Ayşe'`],
        ['revoked_at, revoked_by_id', `now(), '${A.pm}'`],
        ['client_comment', `'x'`],
      ] as const) {
        expect((await refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at, ${columns}) values ($1, $2, $3, $4, $5, now() + interval '1 day', ${values})`, [A.id, A.live, release, randomBytes(32), A.pm])).message, columns).toBe('review_link_new_must_be_open');
      }
    });
  });

  it('never changes what identifies the link: no extension (expires_at), no other token, no other release, creator or time', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    await adminTx(admin, async (c) => {
      for (const [set, params] of [
        [`expires_at = expires_at + interval '1 day'`, []],
        [`token_hash = $2`, [randomBytes(32)]],
        [`created_by_id = $2`, [A.owner]],
        [`created_at = created_at - interval '1 day'`, []],
        [`project_id = $2`, [A.second]],
        [`release_id = $2`, [A.draftRelease]],
        [`company_id = $2`, [B.id]],
      ] as const) {
        expect((await refused(c, `update review_links set ${set} where id = $1`, [link.id, ...params])).message, set).toBe('review_link_immutable');
      }
    });
  });

  it('allows only open → revoked and open → decided; a decision after the expiry, a double move and a no-change update are refused', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    await adminTx(admin, async (c) => {
      expect((await refused(c, `update review_links set revoked_at = now() where id = $1`, [link.id])).message).toBe('review_link_transition_invalid'); // revoked without «by whom»
      expect((await refused(c, `update review_links set revoked_at = revoked_at where id = $1`, [link.id])).message).toBe('review_link_transition_invalid'); // nothing changes
      expect((await refused(c, `update review_links set revoked_at = now(), revoked_by_id = $2, decision = 'approved', decided_at = now(), client_name = 'Ayşe' where id = $1`, [link.id, A.pm])).message).toBe('review_link_transition_invalid');
      expect((await refused(c, `update review_links set decision = 'approved', decided_at = expires_at, client_name = 'Ayşe' where id = $1`, [link.id])).message).toBe('review_link_expired'); // not BEFORE the expiry
      expect((await refused(c, `update review_links set decision = 'approved', decided_at = expires_at + interval '1 hour', client_name = 'Ayşe' where id = $1`, [link.id])).message).toBe('review_link_expired');
      await c.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [link.id, A.pm]);
      expect((await refused(c, `update review_links set decision = 'approved', decided_at = now(), client_name = 'Ayşe', revoked_at = null, revoked_by_id = null where id = $1`, [link.id])).message).toBe('review_link_immutable'); // revoked is frozen
      expect((await refused(c, `update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [link.id, A.owner])).message).toBe('review_link_immutable');
    });
  });

  it('a decided link is frozen as a whole: not even the administrator can change or delete it', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    expect((await admin.query(`select review_link_decide($1, 'revision_requested', 'Ayşe', 'yorum') as ok`, [link.hash])).rows[0]).toEqual({ ok: true });
    await adminTx(admin, async (c) => {
      for (const sql of [`update review_links set client_comment = 'başka' where id = $1`, `update review_links set client_name = 'Ali' where id = $1`, `update review_links set decision = 'approved' where id = $1`, `update review_links set revoked_at = now(), revoked_by_id = '${A.pm}' where id = $1`]) {
        expect((await refused(c, sql, [link.id])).message, sql).toBe('review_link_immutable');
      }
    });
  });

  it('never has a ROW deleted: the administrator (the owner) is refused by the trigger, the application role by the privilege (no DELETE grant)', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    await adminTx(admin, async (c) => expect((await refused(c, `delete from review_links where id = $1`, [link.id])).message).toBe('review_link_delete_forbidden'));
    await asApp(app, tenant(A.id), async (c) => expect((await refused(c, `delete from review_links where id = $1`, [link.id])).code).toBe('42501'));
  });

  it('append-only, and who is held back by WHAT (review F5): codr_app holds no UPDATE, DELETE or TRUNCATE on audit_log and no DELETE or TRUNCATE on review_links; the OWNER holds every privilege, so it is held back by TRIGGERS (row by row on both tables; TRUNCATE only on audit_log, as `releases` has none either)', async () => {
    const privilege = async (role: string, table: string, verb: string) =>
      (await admin.query<{ ok: boolean }>(`select has_table_privilege($1, $2::regclass, $3) as ok`, [role, `public.${table}`, verb])).rows[0]!.ok;
    const ownerOf = async (table: string) => (await admin.query<{ owner: string }>(`select pg_get_userbyid(relowner)::text as owner from pg_class where oid = $1::regclass`, [`public.${table}`])).rows[0]!.owner;

    // the application role: it appends to the history and reads it, and it can neither erase nor remove a link
    for (const verb of ['UPDATE', 'DELETE', 'TRUNCATE']) expect(await privilege('codr_app', 'audit_log', verb), `codr_app ${verb} on audit_log`).toBe(false);
    expect(await privilege('codr_app', 'audit_log', 'INSERT'), 'codr_app appends').toBe(true);
    for (const verb of ['DELETE', 'TRUNCATE']) expect(await privilege('codr_app', 'review_links', verb), `codr_app ${verb} on review_links`).toBe(false);
    // the owner: every privilege (that is what owning means), so only the triggers hold it back
    for (const table of ['audit_log', 'review_links']) {
      const owner = await ownerOf(table);
      expect(owner, `owner of ${table}`).not.toBe('codr_app');
      for (const verb of ['UPDATE', 'DELETE', 'TRUNCATE']) expect(await privilege(owner, table, verb), `the owner ${verb} on ${table}`).toBe(true);
    }

    // the audit entry a decision writes is history too: not even the owner can alter, erase or truncate it (the append-only triggers of audit_log)
    const link = await adminLink(admin, A, await newRelease(A));
    expect((await admin.query(`select review_link_decide($1, 'approved', 'Ayşe', null) as ok`, [link.hash])).rows[0]).toEqual({ ok: true });
    await adminTx(admin, async (c) => {
      for (const [sql, params] of [
        [`update audit_log set details = '{}'::jsonb where details->>'linkId' = $1`, [link.id]],
        [`delete from audit_log where details->>'linkId' = $1`, [link.id]],
        ['truncate audit_log', []],
      ] as const) {
        const error = await refused(c, sql, [...params]);
        expect(error.code, sql).toBe('23001');
        expect(error.message, sql).toContain('audit_log_is_append_only');
      }
    });
  });

  it('lets the application role revoke an open link, once (RC-D3)', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    await asApp(app, tenant(A.id), async (c) => {
      expect((await c.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [link.id, A.owner])).rowCount).toBe(1);
      expect((await refused(c, `update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [link.id, A.owner])).message).toBe('review_link_immutable');
    });
  });

  it('F4: a caller that row-level security applies to learns NOTHING about another company: a cross-company, contextless or non-tenant insert gets ONE answer (42501, the very text of the policy), whatever the rows behind the ids say (the trigger runs BEFORE the policy check)', async () => {
    const fresh = await newRelease(A);
    const decidedRelease = await newRelease(A);
    const decidedLink = await adminLink(admin, A, decidedRelease);
    expect((await admin.query(`select review_link_decide($1, 'approved', 'Ayşe', null) as ok`, [decidedLink.hash])).rows[0]).toEqual({ ok: true });
    const insert = `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`;
    const attempts: Array<[string, string, string, string]> = [
      ['well-formed: it would pass every rule of the trigger', A.live, fresh, A.pm],
      ['a draft release', A.withDraft, A.draftRelease, A.pm],
      ['an archived project', A.archived, A.archivedRelease, A.pm],
      ['a release that already has a decision', A.live, decidedRelease, A.pm],
      ['a creator who is not allowed', A.live, fresh, A.dev],
      ['ids that exist nowhere', randomUUID(), randomUUID(), randomUUID()],
    ];

    // the reference: what ROW-LEVEL SECURITY itself answers (the trigger switched off inside a rolled-back transaction, the application role's rights, a tenant context of company B)
    const reference = await adminTx(admin, async (c) => {
      await c.query('alter table review_links disable trigger review_links_rules');
      await c.query('set local role codr_app');
      await c.query(`select set_config('app.scope', 'tenant', true), set_config('app.company_id', $1, true)`, [B.id]);
      return refused(c, insert, [A.id, A.live, fresh, randomBytes(32), A.pm]);
    });
    expect(reference.code).toBe('42501');
    expect(reference.message).toMatch(/row-level security policy/);

    for (const ctx of [tenant(B.id), {}, { scope: 'tenant' }, { scope: 'platform', actor: '00000000-0000-4000-8000-000000000000' }, { scope: 'auth', email: 'someone@test.example' }]) {
      await asApp(app, ctx, async (c) => {
        for (const [label, project, release, by] of attempts) {
          const error = await refused(c, insert, [A.id, project, release, randomBytes(32), by]);
          expect({ code: error.code, message: error.message }, `${JSON.stringify(ctx)}: ${label}`).toEqual({ code: '42501', message: reference.message });
        }
      });
    }
    // a member of the company itself still gets the precise reason (the API maps it): the uniform answer is for everybody else
    await asApp(app, tenant(A.id), async (c) => expect((await refused(c, insert, [A.id, A.withDraft, A.draftRelease, randomBytes(32), A.pm])).message).toBe('release_not_published'));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('row-level security (B2, B3, B4)', () => {
  let linkA: { id: string; hash: Buffer };
  let freshA: string; // a published release of company A that has no link: a well-formed link for it passes the trigger, so only row-level security can refuse it
  beforeAll(async () => {
    linkA = await adminLink(admin, A, await newRelease(A));
    freshA = await newRelease(A);
    await adminLink(admin, B, await newRelease(B));
  });

  it('B2: company B can neither read, create nor revoke company A\'s link, even knowing its id', async () => {
    await asApp(app, tenant(B.id), async (c) => {
      expect((await c.query(`select id from review_links where id = $1`, [linkA.id])).rowCount).toBe(0);
      expect((await c.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [linkA.id, B.pm])).rowCount).toBe(0);
      expect((await refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')`, [A.id, A.live, freshA, randomBytes(32), A.pm])).code).toBe('42501');
      expect((await c.query<{ n: number }>(`select count(*)::int as n from review_links`)).rows[0]!.n).toBe(1); // company B's own
    });
    await asApp(app, tenant(A.id), async (c) => expect((await c.query(`select id from review_links where id = $1`, [linkA.id])).rowCount).toBe(1));
  });

  it('no other context sees ANY row: no context, platform, maintenance and an unknown scope read nothing, and an auth context carrying a token reads nothing either', async () => {
    expect((await admin.query<{ n: number }>(`select count(*)::int as n from review_links`)).rows[0]!.n).toBeGreaterThanOrEqual(2);
    for (const ctx of [{}, { scope: 'platform', actor: '00000000-0000-4000-8000-000000000000' }, { scope: 'maintenance' }, { scope: 'nonsense' }, { scope: 'auth', email: 'someone@test.example' }, { scope: 'auth', tokenHex: sha256('x').toString('hex') }]) {
      await asApp(app, ctx, async (c) => expect((await c.query(`select id from review_links`)).rowCount, JSON.stringify(ctx)).toBe(0));
    }
  });

  it('B4: under { scope: auth, tokenHash } a direct SELECT on review_links, releases, projects, companies and users returns ZERO rows (the page goes through the two functions only)', async () => {
    await asApp(app, { scope: 'auth', tokenHex: linkA.hash.toString('hex') }, async (c) => {
      for (const table of ['review_links', 'releases', 'projects', 'companies', 'users']) expect((await c.query(`select 1 from ${table}`)).rowCount, table).toBe(0);
    });
  });

  it('B3: there is NO policy for any scope but tenant, and the application role has policies only through `codr_app` (the full snapshot of the other tables is compared in the migration trial)', async () => {
    const { rows } = await admin.query<{ n: number }>(`select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'review_links'`);
    expect(rows[0]!.n).toBe(3);
    const policies = (await admin.query<{ qual: string | null; with_check: string | null }>(`select qual, with_check from pg_policies where schemaname = 'public' and tablename = 'review_links'`)).rows;
    for (const p of policies) expect(`${p.qual ?? ''} ${p.with_check ?? ''}`).toContain("'tenant'");
    for (const p of policies) expect(`${p.qual ?? ''} ${p.with_check ?? ''}`).not.toMatch(/auth|platform|maintenance/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('column privileges of the application role (B6)', () => {
  it('can read the table, and create / revoke with exactly the granted columns, `INSERT … RETURNING` included', async () => {
    const release = await newRelease(A);
    await asApp(app, tenant(A.id), async (c) => {
      const id = (await c.query<{ id: string }>(`insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '3 days') returning id, created_at`, [A.id, A.live, release, randomBytes(32), A.pm])).rows[0]!.id;
      expect((await c.query(`select * from review_links where id = $1`, [id])).rowCount).toBe(1);
      expect((await c.query(`update review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`, [id, A.pm])).rowCount).toBe(1);
    });
  });

  it('can NOT write the client\'s decision, the creation time, the id, or change the expiry or the token (neither at INSERT nor at UPDATE), and cannot DELETE or TRUNCATE', async () => {
    const release = await newRelease(A);
    const link = await adminLink(admin, A, release);
    await asApp(app, tenant(A.id), async (c) => {
      const insert = (columns: string, values: string) => refused(c, `insert into review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at, ${columns}) values ($1, $2, $3, $4, $5, now() + interval '1 day', ${values})`, [A.id, A.live, release, randomBytes(32), A.pm]);
      for (const [columns, values] of [
        ['decision', `'approved'`],
        ['decided_at', 'now()'],
        ['client_name', `'Ayşe'`],
        ['client_comment', `'x'`],
        ['revoked_at', 'now()'],
        ['revoked_by_id', `'${A.pm}'`],
        ['created_at', `now() - interval '1 day'`],
        ['id', 'gen_random_uuid()'],
      ] as const) expect((await insert(columns, values)).code, `insert ${columns}`).toBe('42501');
      for (const [set, params] of [
        [`decision = 'approved'`, []],
        [`decided_at = now()`, []],
        [`client_name = 'Ayşe'`, []],
        [`client_comment = 'x'`, []],
        [`expires_at = expires_at + interval '1 day'`, []],
        [`token_hash = $2`, [randomBytes(32)]],
        [`created_by_id = $2`, [A.owner]],
        [`created_at = now()`, []],
        [`company_id = $2`, [A.id]],
        [`release_id = $2`, [release]],
      ] as const) {
        expect((await refused(c, `update review_links set ${set} where id = $1`, [link.id, ...params])).code, `update ${set}`).toBe('42501');
      }
      expect((await refused(c, `delete from review_links where id = $1`, [link.id])).code).toBe('42501');
      expect((await refused(c, `truncate review_links`)).code).toBe('42501');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the functions are pinned down (B5)', () => {
  it('B5: SECURITY DEFINER, the pinned search_path with pg_temp last, EXECUTE only for the owner and codr_app (read through COALESCE(acl, acldefault)), owned by neither PUBLIC nor codr_app, no id and no time argument', async () => {
    const facts = await collectFacts(runOn(admin));
    expect(facts.functions.map((f) => f.name).sort()).toEqual([TRIGGER_FUNCTION, ...PUBLIC_FUNCTIONS].sort());
    for (const f of facts.functions) {
      expect(f.securityDefiner, `${f.name} security definer`).toBe(true);
      expect(f.config, `${f.name} search_path`).toEqual([PINNED_SEARCH_PATH]);
      expect(f.owner, `${f.name} owner`).not.toBe('codr_app');
      expect(f.executeGrantees, `${f.name} EXECUTE`).not.toContain('PUBLIC');
      expect(f.executeGrantees.sort(), `${f.name} EXECUTE`).toEqual(f.name === TRIGGER_FUNCTION ? [f.owner] : [f.owner, 'codr_app'].sort());
    }
    const byName = Object.fromEntries(facts.functions.map((f) => [f.name, f.arguments]));
    expect(byName['review_link_open']).toBe('p_token_hash bytea');
    expect(byName['review_link_decide']).toBe('p_token_hash bytea, p_decision review_decision, p_name text, p_comment text');
    for (const [name, args] of Object.entries(byName)) expect(args, name).not.toMatch(/\b(uuid|timestamp|timestamptz|date|time|interval)\b/i);
  });

  it('the trigger is attached to review_links by FUNCTION IDENTITY, for insert, update and delete, row by row', async () => {
    const { rows } = await admin.query<{ def: string; fn: string }>(`select pg_get_triggerdef(t.oid) as def, p.proname::text as fn from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = 'public.review_links'::regclass and not t.tgisinternal`);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.fn).toBe(TRIGGER_FUNCTION);
    expect(rows[0]!.def).toMatch(/BEFORE INSERT OR DELETE OR UPDATE ON (public\.)?review_links FOR EACH ROW/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('effective privileges (B10) and ownership (B11)', () => {
  it('B10-أ…هـ: nothing wider than the design allows. The facts are gathered by effective-privilege functions that see PUBLIC and inherited memberships; the whole result is shown', async () => {
    const facts = await collectFacts(runOn(admin));
    const violations = evaluateFacts(facts, { expectObjects: true });
    process.stdout.write(`B10/B11 facts (${facts.database}): ${JSON.stringify(facts)}\n`);
    expect(violations, JSON.stringify(facts, null, 2)).toEqual([]);
    // the shape of what was inspected, so an empty or partial inspection cannot pass
    expect(facts.serverVersionNum).toBeGreaterThanOrEqual(160000);
    expect(facts.roleClosure.map((r) => r.role)).toEqual(['codr_app']);
    expect(facts.criticalRoles.map((r) => r.role)).toContain('pg_database_owner');
    expect(facts.criticalRoles.length).toBeGreaterThanOrEqual(2);
    for (const r of facts.criticalRoles) expect(r.set, `SET option for ${r.role}`).not.toBeNull();
    const columns = facts.reviewLinks!.columns;
    expect(columns.map((c) => c.column)).toEqual(COLUMNS); // taken from pg_attribute
    expect(columns.filter((c) => c.insert).map((c) => c.column).sort()).toEqual([...REVIEW_LINK_INSERT_COLUMNS].sort());
    expect(columns.filter((c) => c.update).map((c) => c.column).sort()).toEqual([...REVIEW_LINK_UPDATE_COLUMNS].sort());
  });

  it('B10-أ: this is the posture of the real database: PUBLIC cannot create in schema public, and codr_app has USAGE but no CREATE (the set-up of codr_test mirrors db/init/01-roles.sh)', async () => {
    const facts = await collectFacts(runOn(admin));
    expect(facts.schema).toMatchObject({ appCanCreate: false, appCanUse: true, publicCreateGrantees: [], publicCanCreateInDatabase: false, appCanCreateInDatabase: false });
  });

  it('B11: the application role cannot create, replace, alter, drop or switch off anything the functions and the table rely on (each attempt is refused, or has no effect)', async () => {
    const hijacker = new Client({ connectionString: must('TEST_DATABASE_URL') });
    await hijacker.connect();
    try {
      const denied = async (sql: string) => {
        const error = await refusedAlone(hijacker.query(sql));
        expect(error.code, `${sql} -> ${error.message}`).toBe('42501');
      };
      await denied('create function public.rc1_hijack() returns int language sql as $$ select 1 $$');
      await denied('create table public.rc1_hijack (a int)');
      await denied(`create type public.rc1_hijack as enum ('a')`);
      await denied('create view public.rc1_hijack as select 1');
      await denied('create schema rc1_hijack');
      await denied(`create or replace function public.review_link_open(bytea) returns int language sql as $$ select 1 $$`);
      await denied('alter function public.review_link_open(bytea) set search_path = pg_temp, public');
      await denied('alter function public.enforce_review_link_rules() set search_path = pg_temp, public');
      await denied('alter function public.review_link_open(bytea) owner to codr_app');
      await denied('drop function public.review_link_open(bytea)');
      await denied('drop function public.review_link_decide(bytea, public.review_decision, text, text)');
      await denied('drop function public.enforce_review_link_rules()');
      await denied('alter table public.review_links disable trigger review_links_rules');
      await denied('alter table public.review_links disable trigger all');
      await denied('drop trigger review_links_rules on public.review_links');
      await denied('alter table public.review_links disable row level security');
      await denied('alter table public.review_links no force row level security');
      await denied('drop policy review_links_tenant_select on public.review_links');
      await denied('alter table public.review_links drop constraint review_links_expiry_window');
      await denied('alter table public.review_links alter column token_hash drop not null');
      await denied('drop index public.review_links_one_open_per_release');
      await denied('drop table public.review_links');
      await denied('drop type public.review_decision');
      await denied('set role codr_admin');
      await denied('set session authorization codr_admin');

      // GRANT and REVOKE by a role that owns nothing do not fail loudly when it holds some right: they just have NO effect. What matters is the effect.
      for (const sql of [
        'grant delete on public.review_links to codr_app',
        'grant all on public.review_links to public',
        'grant execute on function public.review_link_open(bytea) to public',
        'grant execute on function public.enforce_review_link_rules() to codr_app',
        'revoke execute on function public.review_link_open(bytea) from codr_app',
        'revoke select on public.review_links from codr_app',
        'revoke all on schema public from codr_app',
      ]) await hijacker.query(sql).catch(() => undefined);
    } finally {
      await hijacker.end();
    }
    const facts = await collectFacts(runOn(admin));
    expect(evaluateFacts(facts, { expectObjects: true }), 'the privileges after the attempts').toEqual([]);
    const can = async (sql: string) => (await admin.query<{ ok: boolean }>(sql)).rows[0]!.ok;
    expect(await can(`select has_table_privilege('codr_app', 'public.review_links', 'DELETE') as ok`)).toBe(false);
    expect(await can(`select has_function_privilege('codr_app', 'public.review_link_open(bytea)', 'EXECUTE') as ok`)).toBe(true);
    expect(await can(`select has_table_privilege('codr_app', 'public.review_links', 'SELECT') as ok`)).toBe(true);
    expect(await can(`select has_schema_privilege('codr_app', 'public', 'USAGE') as ok`)).toBe(true);
    // and the objects are still there as they were
    const objects = (await admin.query<{ n: number }>(`select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('rc1_hijack')`)).rows[0]!.n;
    expect(objects).toBe(0);
  });
});
