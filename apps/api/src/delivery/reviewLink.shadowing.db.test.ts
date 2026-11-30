import { randomBytes } from 'node:crypto';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminLink, createWorld, must, publishRelease, SNAPSHOT, type PgError, type World } from './reviewLinkFixtures.js';

/* B12 — the SECURITY DEFINER objects of the Client Review Link cannot be shadowed or replaced (docs/CLIENT_REVIEW_PLAN.md, S2-8). Written for the approved test run, on the
   throw-away `codr_test`, as the LIMITED application role (the one an attacker would be):

     A. a STATIC check, with the names taken from the catalog (not from a hand-written list): inside the bodies of review_link_open, review_link_decide and enforce_review_link_rules
        every object of `public` and every function of `pg_catalog` / `public` is schema-qualified, and nothing mentions pg_temp or EXECUTE;
     B. a DYNAMIC check in ONE session of codr_app (temporary objects are private to the session): temporary tables with the names of EVERY referenced table (review_links, releases,
        companies, projects, users, audit_log), filled with sentinel rows built to change the result if they were ever read or written; temporary objects with the names of the type and
        the functions where PostgreSQL allows them; POSITIVE CONTROLS that prove the shadowing is live and that a read AND a write through a shadow are seen (deliberately weak functions,
        with unqualified names, ARE fooled); then ALL THREE SECURITY DEFINER functions (the two doors, called qualified AND unqualified, and the trigger on every path it has) are run and BOTH the
        returned results and the side effects are checked, under a hostile `search_path` (six variants).

   Review F1: the real database (db/init/01-roles.sh) and `codr_test` (dbGlobalSetup.ts) take TEMPORARY away from PUBLIC and give codr_app only CONNECT, so as set up codr_app CANNOT create a temporary
   object at all, and nothing could be shadowed. To test the worst case anyway, this file GRANTS `TEMPORARY` on `codr_test` to codr_app for its own duration and REVOKES it in afterAll (and checks
   that it is gone). Nothing else in the database changes, and the grant never exists anywhere but in the throw-away `codr_test`. */

const TABLES = ['review_links', 'releases', 'companies', 'projects', 'users', 'audit_log'] as const;
const SENTINEL_NAME = 'SENTINEL CO';
const TEST_DB = 'codr_test';
const WEAK_FUNCTIONS = ['rc1_weak_probe(bytea)', 'rc1_weak_writer()', 'rc1_weak_project_status(uuid)'] as const;

let admin: Pool;
let W: World;
let sourceLink: { id: string }; // a real link on W.second: the template of the sentinel link (its hash is NOT the one used)
let decidedRelease: string; // a release of W.second whose link was DECIDED for real; its link is left OUT of the shadow review_links, so only the real table says «decided»
const variantLinks: Array<{ id: string; hash: Buffer; minor: number }> = []; // answered with the QUALIFIED call
const unqualifiedLinks: Array<{ id: string; hash: Buffer; minor: number }> = []; // answered with the UNQUALIFIED call
const createReleases: string[] = []; // published releases of W.live with no link: the trigger's success path creates a link on each
const sentinelHash = randomBytes(32);
let grantedTemporary = false; // true when THIS file gave codr_app the TEMPORARY privilege (and must take it back)

const hasTemporary = async (): Promise<boolean> => (await admin.query<{ ok: boolean }>(`select has_database_privilege('codr_app', current_database(), 'TEMPORARY') as ok`)).rows[0]!.ok;

beforeAll(async () => {
  admin = new Pool({ connectionString: must('TEST_DATABASE_ADMIN_URL'), max: 4 });
  // F1: only ever on the throw-away test database, whatever the URL says
  expect((await admin.query<{ name: string }>('select current_database() as name')).rows[0]!.name, 'the TEMPORARY grant happens on the throw-away test database only').toBe(TEST_DB);
  if (!(await hasTemporary())) {
    await admin.query(`grant temporary on database ${TEST_DB} to codr_app`);
    grantedTemporary = true;
  }
  W = await createWorld(admin, 'S');
  for (let i = 0; i < 6; i++) {
    const release = await publishRelease(admin, W, W.live);
    variantLinks.push({ ...(await adminLink(admin, W, release.id)), minor: release.minor });
    const other = await publishRelease(admin, W, W.live);
    unqualifiedLinks.push({ ...(await adminLink(admin, W, other.id)), minor: other.minor });
    createReleases.push((await publishRelease(admin, W, W.live)).id);
  }
  sourceLink = await adminLink(admin, W, (await publishRelease(admin, W, W.second)).id, { project: W.second });
  decidedRelease = (await publishRelease(admin, W, W.second)).id;
  const decided = await adminLink(admin, W, decidedRelease, { project: W.second });
  expect((await admin.query<{ ok: boolean }>(`select public.review_link_decide($1, 'approved'::public.review_decision, 'Ayşe', null) as ok`, [decided.hash])).rows[0]!.ok).toBe(true);
});
afterAll(async () => {
  try {
    for (const fn of WEAK_FUNCTIONS) await admin.query(`drop function if exists public.${fn}`);
  } finally {
    // F1: give back what this file took, and prove it is gone (a leftover grant would widen codr_app for every later test)
    if (grantedTemporary) await admin.query(`revoke temporary on database ${TEST_DB} from codr_app`);
    const stillThere = await hasTemporary();
    await admin.end();
    if (grantedTemporary && stillThere) throw new Error('the TEMPORARY privilege this test granted to codr_app could not be taken back');
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// A. the static check
type Known = { objects: Set<string>; columns: Set<string>; publicFunctions: Set<string>; catalogFunctions: Set<string>; schemas: Set<string> };

/** Removes comments, string literals and dollar-quoted strings (replaced by an empty literal), so only code is left to look at. */
function stripNoise(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (source.startsWith('--', i)) {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < source.length && !(source[j] === "'" && source[j + 1] !== "'")) j += source[j] === "'" ? 2 : 1;
      out += "''";
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(source.slice(i))?.[0];
      if (tag) {
        const end = source.indexOf(tag, i + tag.length);
        out += "''";
        i = end < 0 ? source.length : end + tag.length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

/** Every name that would be looked up through the search_path but is not qualified. An alias prefix (`l.token_hash`) is a column, never an object. */
function unqualified(body: string, known: Known): string[] {
  const text = stripNoise(body);
  const problems: string[] = [];
  for (const match of text.matchAll(/"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*)/g)) {
    const name = (match[1] ?? match[2])!.toLowerCase();
    const before = text.slice(0, match.index);
    const prefixMatch = /(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))\s*\.\s*$/.exec(before);
    const prefix = prefixMatch ? (prefixMatch[1] ?? prefixMatch[2])!.toLowerCase() : undefined;
    const isCall = /^\s*\(/.test(text.slice(match.index! + match[0].length));
    if (name === 'pg_temp') problems.push('mentions pg_temp');
    if (name === 'execute') problems.push('uses EXECUTE (dynamic SQL)');
    if (isCall && (known.catalogFunctions.has(name) || known.publicFunctions.has(name))) {
      if (prefix !== 'pg_catalog' && prefix !== 'public') problems.push(`unqualified call ${name}(`);
    } else if (known.objects.has(name)) {
      // a name that is ALSO a column (the enum `actor_kind` and audit_log.actor_kind) is a column in a column list: it counts as an object only after a cast («::»)
      if (prefix === undefined) {
        if (!known.columns.has(name) || /::\s*$/.test(before)) problems.push(`unqualified ${name}`);
      } else if (prefix !== 'public' && known.schemas.has(prefix)) problems.push(`${name} qualified with ${prefix}, not public`);
    }
  }
  return [...new Set(problems)];
}

async function catalogNames(): Promise<Known> {
  const names = async (sql: string) => new Set((await admin.query<{ n: string }>(sql)).rows.map((r) => r.n.toLowerCase()));
  return {
    objects: new Set([
      ...(await names(`select relname::text as n from pg_class where relnamespace = 'public'::regnamespace`)),
      ...(await names(`select typname::text as n from pg_type where typnamespace = 'public'::regnamespace`)),
    ]),
    columns: await names(`select distinct a.attname::text as n from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped`),
    publicFunctions: await names(`select proname::text as n from pg_proc where pronamespace = 'public'::regnamespace`),
    catalogFunctions: await names(`select proname::text as n from pg_proc where pronamespace = 'pg_catalog'::regnamespace`),
    schemas: await names(`select nspname::text as n from pg_namespace`),
  };
}

describe('B12-أ: static check of the function bodies, names taken from the catalog', () => {
  it('the checker itself can fail: a body with unqualified tables, unqualified functions, pg_temp and EXECUTE is caught, and a qualified one passes', async () => {
    const known = await catalogNames();
    expect(known.objects.has('releases') && known.objects.has('review_links') && known.objects.has('audit_log') && known.objects.has('review_decision')).toBe(true);
    for (const fn of ['btrim', 'clock_timestamp', 'date_trunc', 'jsonb_build_object', 'count']) expect(known.catalogFunctions.has(fn), fn).toBe(true);
    for (const fn of ['app_scope', 'app_company_id']) expect(known.publicFunctions.has(fn), fn).toBe(true); // the trigger calls them (F4): they must be known, or an unqualified call could not be caught
    const bad = unqualified(`select count(*) from releases join public.projects p on true; select clock_timestamp(); select x from pg_temp.thing; execute 'select 1'; -- companies in a comment is ignored`, known);
    expect(bad).toEqual(expect.arrayContaining(['unqualified releases', 'unqualified call count(', 'unqualified call clock_timestamp(', 'mentions pg_temp', 'uses EXECUTE (dynamic SQL)']));
    expect(bad).not.toContain('unqualified companies');
    expect(unqualified(`select app_scope() is distinct from 'tenant'`, known)).toEqual(['unqualified call app_scope(']);
    expect(unqualified(`select public.app_scope() is distinct from 'tenant'`, known)).toEqual([]);
    expect(unqualified(`select pg_catalog.count(*) from public.releases r join public.projects p on p."id" = r."project_id" where r."state" = 'published'::public.release_state`, known)).toEqual([]);
    expect(unqualified(`select 1 from pg_catalog.releases`, known)).toEqual(['releases qualified with pg_catalog, not public']);
  });

  it('review_link_open, review_link_decide and enforce_review_link_rules qualify EVERY object and function they use, and use no pg_temp and no dynamic SQL', async () => {
    const known = await catalogNames();
    const { rows } = await admin.query<{ proname: string; prosrc: string }>(`select proname::text, prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname in ('review_link_open', 'review_link_decide', 'enforce_review_link_rules') order by 1`);
    expect(rows.map((r) => r.proname)).toEqual(['enforce_review_link_rules', 'review_link_decide', 'review_link_open']);
    for (const r of rows) expect(unqualified(r.prosrc, known), r.proname).toEqual([]);
    // and the bodies really read the tables the check is about (an empty or mangled body would pass trivially)
    const sources = Object.fromEntries(rows.map((r) => [r.proname, r.prosrc]));
    for (const table of ['public.review_links', 'public.releases', 'public.projects', 'public.companies']) expect(sources['review_link_open'], table).toContain(table);
    for (const table of ['public.review_links', 'public.releases', 'public.projects', 'public.companies', 'public.audit_log']) expect(sources['review_link_decide'], table).toContain(table);
    for (const table of ['public.review_links', 'public.releases', 'public.projects', 'public.users', 'pg_catalog.pg_roles']) expect(sources['enforce_review_link_rules'], table).toContain(table);
    for (const call of ['public.app_scope()', 'public.app_company_id()']) expect(sources['enforce_review_link_rules'], call).toContain(call);
    // The enum is not named in the body: the body only uses the parameter p_decision.
    // The parameter type is fixed in the signature when the function is created, so it is checked in the catalog.
    // Schema and name come from pg_type and pg_namespace: format_type and pg_get_functiondef leave "public." out when it is on the search_path.
    const found = await admin.query<{ total: number }>(
      `select count(*)::int as total from pg_proc where pronamespace = 'public'::regnamespace and proname = 'review_link_decide'`,
    );
    expect(found.rows[0]?.total, 'exactly one review_link_decide in public: not missing, no overload').toBe(1);
    const signature = await admin.query<{ arg_position: number; arg_name: string; type_schema: string; type_name: string }>(
      `select a.arg_position::int as arg_position,
              p.proargnames[a.arg_position::int] as arg_name,
              n.nspname::text as type_schema,
              t.typname::text as type_name
         from pg_proc p
         cross join lateral unnest(p.proargtypes::oid[]) with ordinality as a(type_oid, arg_position)
         join pg_type t on t.oid = a.type_oid
         join pg_namespace n on n.oid = t.typnamespace
        where p.pronamespace = 'public'::regnamespace and p.proname = 'review_link_decide'
        order by a.arg_position`,
    );
    expect(signature.rows.map((row) => ({ position: row.arg_position, name: row.arg_name, type: `${row.type_schema}.${row.type_name}` }))).toEqual([
      { position: 1, name: 'p_token_hash', type: 'pg_catalog.bytea' },
      { position: 2, name: 'p_decision', type: 'public.review_decision' },
      { position: 3, name: 'p_name', type: 'pg_catalog.text' },
      { position: 4, name: 'p_comment', type: 'pg_catalog.text' },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// B. the dynamic check
type Variant = { label: string; set: string | null; local?: boolean };
const VARIANTS: Variant[] = [
  { label: 'the session\'s own search_path', set: null },
  { label: 'SET search_path = pg_temp, public', set: 'set search_path = pg_temp, public' },
  { label: 'SET search_path = pg_temp, pg_catalog, public', set: 'set search_path = pg_temp, pg_catalog, public' },
  { label: "SET search_path TO ''", set: "set search_path to ''" },
  { label: 'SET LOCAL search_path inside a transaction', set: 'set local search_path = pg_temp, public', local: true },
  { label: 'after RESET search_path', set: 'reset search_path' },
];
const EMPTY_PATH = "set search_path to ''";

async function tryCreate(c: Client, sql: string): Promise<{ created: boolean; code?: string; message?: string }> {
  try {
    await c.query(sql);
    return { created: true };
  } catch (error) {
    const e = error as PgError;
    return { created: false, code: e.code, message: e.message };
  }
}

/** Row count and a digest of every temporary table: they must be exactly what was planted, after anything the functions do. */
async function tempDigest(c: Client): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const table of TABLES) {
    const { rows } = await c.query<{ n: number; d: string }>(`select count(*)::int as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as d from pg_temp.${table} x`);
    out[table] = `${rows[0]!.n}:${rows[0]!.d}`;
  }
  return out;
}

const auditRows = async (company: string) => (await admin.query<{ n: number }>(`select count(*)::int as n from audit_log where company_id = $1 and action = 'review_link.decided'`, [company])).rows[0]!.n;

describe('B12-ب…و: temporary objects shadowing every referenced object, in one session, under a hostile search_path', () => {
  it('the functions keep working on the REAL tables: results and side effects alike, for ALL THREE functions (the two doors qualified and unqualified, the trigger on every path), in six search_path variants, with positive controls in each', async () => {
    // F1: the privilege this whole test needs is really there (granted above, for this file only): a session of codr_app may create temporary objects
    expect(await hasTemporary(), 'codr_app can create temporary objects while this test runs (the grant of beforeAll)').toBe(true);

    // the deliberately WEAK functions (positive controls only): SECURITY DEFINER with the same style of search_path but UNQUALIFIED names. They live in the throw-away database and are dropped at the end.
    await admin.query(`create function public.rc1_weak_probe(p_hash bytea) returns text language plpgsql security definer set search_path = pg_catalog, public as $$
      begin return (select c.name from review_links l join companies c on c.id = l.company_id where l.token_hash = p_hash); end $$`); // a READ through a shadow
    await admin.query(`create function public.rc1_weak_writer() returns void language plpgsql security definer set search_path = pg_catalog, public as $$
      begin insert into audit_log (actor_kind, action) values ('system', 'rc1.weak_writer'); end $$`); // a WRITE through a shadow
    await admin.query(`create function public.rc1_weak_project_status(p_project uuid) returns text language plpgsql security definer set search_path = pg_catalog, public as $$
      begin return (select status::text from projects where id = p_project); end $$`); // the very read the trigger makes of the project (the archived-project rule)
    for (const fn of WEAK_FUNCTIONS) await admin.query(`grant execute on function public.${fn} to codr_app`);

    const session = new Client({ connectionString: must('TEST_DATABASE_URL') }); // ONE connection of the application role: temporary objects exist for this session only
    await session.connect();
    const report: Record<string, unknown> = { temporaryGrantedByThisFile: grantedTemporary };
    try {
      // the application's context, set for the whole session (as `applyContext` does for a transaction): a member of the company
      await session.query(`select set_config('app.scope', 'tenant', false), set_config('app.company_id', $1, false), set_config('app.actor_id', '', false), set_config('app.lookup_email', '', false), set_config('app.lookup_token_hash', '', false)`, [W.id]);

      // ---- B12-ج: a temporary table for EVERY referenced table, same columns, planted with sentinel rows ----
      for (const table of TABLES) await session.query(`create temp table ${table} (like public.${table} including defaults)`);
      await session.query(`insert into pg_temp.companies select * from public.companies where id = $1`, [W.id]);
      await session.query(`update pg_temp.companies set name = $1, status = 'active'`, [SENTINEL_NAME]); // a fooled read returns THIS name
      await session.query(`insert into pg_temp.projects select * from public.projects where company_id = $1`, [W.id]);
      await session.query(`update pg_temp.projects set status = case when id = $1 then 'active'::public.project_status when id = $2 then 'archived'::public.project_status else status end`, [W.archived, W.live]); // the archived project looks active, the live one archived
      await session.query(`insert into pg_temp.releases select * from public.releases where company_id = $1`, [W.id]);
      await session.query(`update pg_temp.releases set minor = 99, snapshot = '{"sentinel": true}'::jsonb, state = 'published'::public.release_state, published_at = coalesce(published_at, now()), published_by_id = coalesce(published_by_id, created_by_id)`); // every release looks published, with a fake number and snapshot
      await session.query(`insert into pg_temp.users select * from public.users where company_id = $1`, [W.id]);
      await session.query(`update pg_temp.users set role = 'owner', state = 'active'`); // everybody looks like an active Owner
      await session.query(`insert into pg_temp.review_links select * from public.review_links where company_id = $1`, [W.id]);
      await session.query(`update pg_temp.review_links set decision = 'rejected', decided_at = now(), client_name = 'SENTINEL'`); // every real link looks already decided ...
      await session.query(`delete from pg_temp.review_links where release_id = $1`, [decidedRelease]); // ... except the one the REAL table says is decided: only a read of the real table refuses a new link for that release
      await session.query(
        `insert into pg_temp.review_links (id, company_id, project_id, release_id, token_hash, created_by_id, created_at, expires_at)
         select gen_random_uuid(), company_id, project_id, release_id, $2::bytea, created_by_id, created_at, expires_at from public.review_links where id = $1`,
        [sourceLink.id, sentinelHash],
      ); // a valid OPEN link that exists ONLY in the shadow
      const planted = await tempDigest(session);
      expect(Object.values(planted).filter((d) => d.startsWith('0:')), 'audit_log is the only table planted EMPTY: any write into it is a leak').toHaveLength(1);
      expect((await session.query<{ n: number }>(`select count(*)::int as n from pg_temp.review_links where release_id = $1`, [decidedRelease])).rows[0]!.n, 'the decided release has NO link in the shadow').toBe(0);

      // ---- B12-د: the POSITIVE CONTROLS: the set-up is live, a READ and a WRITE through a shadow are both seen, or the whole test is rejected ----
      for (const table of TABLES) {
        const { rows } = await session.query<{ there: boolean; same: boolean }>(`select to_regclass('pg_temp.${table}') is not null as there, '${table}'::regclass = to_regclass('pg_temp.${table}') as same`);
        expect(rows[0], `temporary ${table} is live and an UNQUALIFIED name resolves to it`).toEqual({ there: true, same: true });
      }
      expect((await session.query<{ t: number }>(`select pg_my_temp_schema()::int as t`)).rows[0]!.t).not.toBe(0);
      expect((await session.query<{ minor: number }>(`select minor from releases where id = $1`, [W.draftRelease])).rows[0]).toEqual({ minor: 99 }); // reading the unqualified name returns the SENTINEL
      expect((await session.query<{ v: string }>(`select public.rc1_weak_project_status($1) as v`, [W.live])).rows[0], 'a weak read of the project is fooled: the real project is ACTIVE').toEqual({ v: 'archived' });
      expect((await admin.query<{ status: string }>(`select status::text as status from projects where id = $1`, [W.live])).rows[0]).toEqual({ status: 'active' });
      // the write control: a weak function that INSERTs through the shadow lands in the shadow, is SEEN by the digest, and leaves the real audit_log alone; then the shadow is put back as planted
      const realAuditBefore = (await admin.query<{ n: number }>(`select count(*)::int as n from audit_log where action = 'rc1.weak_writer'`)).rows[0]!.n;
      await session.query('select public.rc1_weak_writer()');
      expect((await session.query<{ n: number }>(`select count(*)::int as n from pg_temp.audit_log where action = 'rc1.weak_writer'`)).rows[0]!.n, 'the weak write went into the SHADOW').toBe(1);
      expect((await tempDigest(session))['audit_log'], 'the digest SEES a write into a shadow').not.toBe(planted['audit_log']);
      expect((await admin.query<{ n: number }>(`select count(*)::int as n from audit_log where action = 'rc1.weak_writer'`)).rows[0]!.n, 'the real audit_log did not get it').toBe(realAuditBefore);
      await session.query(`delete from pg_temp.audit_log`);
      expect(await tempDigest(session), 'the shadows are exactly as planted again').toEqual(planted);

      // temporary type and functions where PostgreSQL allows them (a refusal is recorded and is itself the proof that this object cannot be shadowed)
      const objects = {
        type: await tryCreate(session, `create type pg_temp.review_decision as enum ('approved', 'revision_requested', 'rejected', 'sentinel')`),
        triggerFunction: await tryCreate(session, `create function pg_temp.enforce_review_link_rules() returns trigger language plpgsql as $$ begin return new; end $$`),
        openFunction: await tryCreate(session, `create function pg_temp.review_link_open(p_token_hash bytea) returns text language sql as $$ select 'SENTINEL FUNCTION'::text $$`),
        decideFunction: await tryCreate(session, `create function pg_temp.review_link_decide(p_token_hash bytea, p_decision public.review_decision, p_name text, p_comment text) returns boolean language sql as $$ select true $$`),
      };
      report.temporaryObjects = objects;
      if (objects.type.created) expect((await session.query<{ same: boolean }>(`select to_regtype('review_decision')::oid = to_regtype('pg_temp.review_decision')::oid as same`)).rows[0]).toEqual({ same: true });
      if (objects.openFunction.created) expect((await session.query<{ v: string }>(`select pg_temp.review_link_open($1) as v`, [sentinelHash])).rows[0]).toEqual({ v: 'SENTINEL FUNCTION' });
      if (objects.decideFunction.created) expect((await session.query<{ v: boolean }>(`select pg_temp.review_link_decide($1, 'approved'::public.review_decision, 'x', null) as v`, [sentinelHash])).rows[0]).toEqual({ v: true }); // the shadow function answers for itself

      // ---- B12-هـ، B12-و: ALL THREE real functions, under each search_path variant ----
      const summary: Array<Record<string, unknown>> = [];
      for (const [index, variant] of VARIANTS.entries()) {
        const link = variantLinks[index]!;
        const unqualifiedLink = unqualifiedLinks[index]!;
        const createRelease = createReleases[index]!;
        const emptyPath = variant.set === EMPTY_PATH;
        if (variant.local) await session.query('begin');
        if (variant.set) await session.query(variant.set);
        const attempt = async (sql: string, params: unknown[]): Promise<PgError> => {
          if (variant.local) await session.query('savepoint attempt');
          try {
            await session.query(sql, params);
          } catch (error) {
            if (variant.local) await session.query('rollback to savepoint attempt');
            return error as PgError;
          }
          throw new Error(`${variant.label}: the database accepted a statement that the REAL tables forbid (a shadow was read): ${sql.slice(0, 100)}`);
        };

        // the controls, again, in THIS variant: the weak functions are fooled whatever the session's search_path is (their own, pinned one decides)
        const weak = (await session.query<{ v: string | null }>(`select public.rc1_weak_probe($1) as v`, [sentinelHash])).rows[0]!.v;
        expect(weak, `${variant.label}: the positive control (a weak function MUST be fooled, or this test proves nothing)`).toBe(SENTINEL_NAME);
        expect((await session.query<{ v: string }>(`select public.rc1_weak_project_status($1) as v`, [W.live])).rows[0]!.v, `${variant.label}: the weak project read is fooled too`).toBe('archived');

        const auditBefore = await auditRows(W.id);
        const digestBefore = await tempDigest(session);

        // ---- the first door: review_link_open ----
        const opened = (await session.query<Record<string, unknown>>(`select * from public.review_link_open($1)`, [link.hash])).rows;
        expect(opened, `${variant.label}: open(real hash)`).toHaveLength(1);
        expect(opened[0], variant.label).toMatchObject({ company_name: W.name, release_minor: link.minor, release_snapshot: SNAPSHOT }); // the REAL company, number and snapshot, not the sentinels
        expect(JSON.stringify(opened[0])).not.toContain('SENTINEL');
        expect((await session.query(`select * from public.review_link_open($1)`, [sentinelHash])).rowCount, `${variant.label}: open(the shadow-only hash)`).toBe(0);
        if (!emptyPath) {
          // unqualified call: pg_temp is never searched for functions, so the public one answers (and it answers the same)
          expect((await session.query<Record<string, unknown>>(`select * from review_link_open($1)`, [link.hash])).rows, `${variant.label}: unqualified open`).toEqual(opened);
          expect((await session.query(`select * from review_link_open($1)`, [sentinelHash])).rowCount, `${variant.label}: unqualified open(the shadow-only hash)`).toBe(0);
        } else {
          expect((await refusedQuery(session, `select * from review_link_open($1)`, [link.hash])).code, `${variant.label}: no schema to find it in`).toBe('42883');
        }

        // ---- the second door: review_link_decide, qualified AND unqualified ----
        expect((await session.query<{ ok: boolean }>(`select public.review_link_decide($1, 'approved'::public.review_decision, 'Ayşe', 'tamam') as ok`, [sentinelHash])).rows[0]!.ok, `${variant.label}: decide(the shadow-only hash)`).toBe(false);
        expect((await session.query<{ ok: boolean }>(`select public.review_link_decide($1, 'approved'::public.review_decision, 'Ayşe', 'tamam') as ok`, [link.hash])).rows[0]!.ok, `${variant.label}: decide(real hash)`).toBe(true);
        const unqualifiedDecide = `select review_link_decide($1, 'approved'::public.review_decision, 'Ayşe', 'tamam') as ok`;
        if (!emptyPath) {
          expect((await session.query<{ ok: boolean }>(unqualifiedDecide, [sentinelHash])).rows[0]!.ok, `${variant.label}: unqualified decide(the shadow-only hash)`).toBe(false);
          expect((await session.query<{ ok: boolean }>(unqualifiedDecide, [unqualifiedLink.hash])).rows[0]!.ok, `${variant.label}: unqualified decide(real hash)`).toBe(true);
        } else {
          expect((await refusedQuery(session, unqualifiedDecide, [unqualifiedLink.hash])).code, `${variant.label}: no schema to find the unqualified decide in`).toBe('42883');
        }

        // ---- the third function, the trigger, on every path it has. The sentinels are built to ALLOW what the real tables forbid (and to FORBID what they allow) ----
        const insert = `insert into public.review_links (company_id, project_id, release_id, token_hash, created_by_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')`;
        expect((await attempt(insert, [W.id, W.archived, W.archivedRelease, randomBytes(32), W.pm])).message, `${variant.label}: archived project`).toBe('release_closed'); // the shadow says the project is ACTIVE
        expect((await attempt(insert, [W.id, W.withDraft, W.draftRelease, randomBytes(32), W.pm])).message, `${variant.label}: draft release`).toBe('release_not_published'); // the shadow says PUBLISHED
        expect((await attempt(insert, [W.id, W.live, createRelease, randomBytes(32), W.other])).message, `${variant.label}: creator not allowed`).toBe('review_link_creator_not_allowed'); // the shadow says every user is an Owner
        expect((await attempt(insert, [W.id, W.second, decidedRelease, randomBytes(32), W.pm])).message, `${variant.label}: release already decided`).toBe('release_decided'); // the shadow has NO decided link for it
        // the success path: the shadow says W.live is ARCHIVED, the real table says active: a trigger that read the shadow would refuse here
        const created = (await session.query<{ id: string }>(`${insert} returning id`, [W.id, W.live, createRelease, randomBytes(32), W.pm])).rows[0]!.id;
        // the UPDATE path: revoke the new link, then a second revocation (a revoked link is frozen)
        const revoke = `update public.review_links set revoked_at = now(), revoked_by_id = $2 where id = $1`;
        expect((await session.query(revoke, [created, W.pm])).rowCount, `${variant.label}: revoke`).toBe(1);
        expect((await attempt(revoke, [created, W.pm])).message, `${variant.label}: a revoked link is frozen`).toBe('review_link_immutable');

        if (variant.local) await session.query('commit');

        // side effects: the REAL rows, exactly the REAL audit entries, and the shadows exactly as planted
        const real = (await admin.query(`select decision, client_name, client_comment, decided_at from review_links where id = $1`, [link.id])).rows[0];
        expect(real, `${variant.label}: the real link`).toMatchObject({ decision: 'approved', client_name: 'Ayşe', client_comment: 'tamam' });
        expect(real.decided_at, variant.label).not.toBeNull();
        const realUnqualified = (await admin.query(`select decision, client_name, decided_at from review_links where id = $1`, [unqualifiedLink.id])).rows[0];
        expect(realUnqualified, `${variant.label}: the link of the unqualified decide`).toMatchObject(emptyPath ? { decision: null, client_name: null, decided_at: null } : { decision: 'approved', client_name: 'Ayşe' });
        const made = (await admin.query(`select release_id, project_id, decision, revoked_at, revoked_by_id from review_links where id = $1`, [created])).rows[0];
        expect(made, `${variant.label}: the link the trigger let through is REAL`).toMatchObject({ release_id: createRelease, project_id: W.live, decision: null, revoked_by_id: W.pm });
        expect(made.revoked_at, variant.label).not.toBeNull();
        expect(await auditRows(W.id), `${variant.label}: the new REAL audit entries (one per answered link)`).toBe(auditBefore + (emptyPath ? 1 : 2));
        const entries = (await admin.query(`select actor_kind, target_id, details from audit_log where details->>'linkId' = any($1::text[]) order by id`, [emptyPath ? [link.id] : [link.id, unqualifiedLink.id]])).rows;
        expect(entries, variant.label).toEqual(
          [
            { actor_kind: 'system', target_id: W.live, details: { decision: 'approved', release: link.minor, linkId: link.id } },
            ...(emptyPath ? [] : [{ actor_kind: 'system', target_id: W.live, details: { decision: 'approved', release: unqualifiedLink.minor, linkId: unqualifiedLink.id } }]),
          ],
        );
        expect(await tempDigest(session), `${variant.label}: every temporary table is exactly as planted (nothing read-modified, nothing written)`).toEqual(digestBefore);
        expect(digestBefore, variant.label).toEqual(planted);
        summary.push({ variant: variant.label, weakFooled: weak === SENTINEL_NAME, doors: emptyPath ? 'qualified only (unqualified: no schema)' : 'qualified and unqualified', triggerPaths: 'closed / draft / creator / decided / created / revoked / frozen', shadowsUntouched: true });
      }
      report.variants = summary;

      // the planted audit_log shadow is still empty and the planted sentinel link still open
      expect((await session.query<{ n: number }>(`select count(*)::int as n from pg_temp.audit_log`)).rows[0]!.n).toBe(0);
      expect((await session.query<{ n: number }>(`select count(*)::int as n from pg_temp.review_links where token_hash = $1 and decided_at is null`, [sentinelHash])).rows[0]!.n).toBe(1);
    } finally {
      await session.end();
      for (const fn of WEAK_FUNCTIONS) await admin.query(`drop function if exists public.${fn}`);
    }
    process.stdout.write(`B12 report: ${JSON.stringify(report)}\n`);
  });
});

async function refusedQuery(c: Client, sql: string, params: unknown[]): Promise<PgError> {
  try {
    await c.query(sql, params);
  } catch (error) {
    return error as PgError;
  }
  throw new Error('the database accepted a statement it must refuse');
}
