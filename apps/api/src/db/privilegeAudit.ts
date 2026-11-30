/* PRIVILEGE AUDIT of the application role `codr_app` (docs/CLIENT_REVIEW_PLAN.md: B10, B11 and, later, B13). READ-ONLY: it only asks the catalog questions, it never
   writes and never creates anything. It does not connect by itself: the caller hands it a `run` function for ONE connection.

   Two steps, so the decision logic can be tried without a database:
     collectFacts(run)    asks the catalog (effective privileges, not only direct ones: `has_*_privilege` and `pg_has_role` see PUBLIC and inherited memberships);
     evaluateFacts(facts) is pure and returns the list of VIOLATIONS (empty = nothing wider than the design allows).

   Where it runs: RC-1 runs it on the throw-away `codr_test` (src/delivery/reviewLink.schema.db.test.ts). Run on a REAL database it is B13, a read-only pre-flight
   that belongs to the separate, later task RC-A and needs its own explicit owner approval naming that database; this file has no such runner and is never pointed
   at a real database by RC-1. */

export type Run = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

export const APP_ROLE = 'codr_app';
/** The columns the application role may write on `review_links` (docs/CLIENT_REVIEW_PLAN.md §3.2); compared for EQUALITY. */
export const REVIEW_LINK_INSERT_COLUMNS: readonly string[] = ['company_id', 'project_id', 'release_id', 'token_hash', 'created_by_id', 'expires_at'];
export const REVIEW_LINK_UPDATE_COLUMNS: readonly string[] = ['revoked_at', 'revoked_by_id'];
/** The two doors of the public page, and the trigger function. */
export const PUBLIC_FUNCTIONS: readonly string[] = ['review_link_open', 'review_link_decide'];
export const TRIGGER_FUNCTION = 'enforce_review_link_rules';
export const PINNED_SEARCH_PATH = 'search_path=pg_catalog, public, pg_temp';
const TABLE_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] as const;
type TablePrivilege = (typeof TABLE_PRIVILEGES)[number];

export type RoleFlags = { role: string; superuser: boolean; bypassRls: boolean; createRole: boolean; createDb: boolean; replication: boolean };
export type CriticalRole = { role: string; usage: boolean; member: boolean; set: boolean | null };
export type FunctionFacts = { name: string; owner: string; securityDefiner: boolean; config: string[]; arguments: string; executeGrantees: string[] };
export type ColumnFacts = { column: string; select: boolean; insert: boolean; update: boolean; references: boolean };
export type TableFacts = {
  owner: string;
  app: Record<TablePrivilege, boolean>;
  publicGrants: string[];
  columns: ColumnFacts[];
  publicColumnGrants: number;
};
export type PrivilegeFacts = {
  serverVersionNum: number;
  database: string;
  databaseOwner: string;
  schema: { appCanCreate: boolean; appCanUse: boolean; publicCreateGrantees: string[]; publicCanCreateInDatabase: boolean; appCanCreateInDatabase: boolean; appCanTemp: boolean };
  roleClosure: RoleFlags[];
  criticalRoles: CriticalRole[];
  functions: FunctionFacts[];
  reviewLinks: TableFacts | null;
  ownedByApp: { relations: number; functions: number; types: number; schemas: number };
};

const text = (row: Record<string, unknown>, key: string): string => String(row[key]);
const flag = (row: Record<string, unknown>, key: string): boolean => row[key] === true;
const list = (row: Record<string, unknown>, key: string): string[] => (Array.isArray(row[key]) ? (row[key] as unknown[]).map(String) : []);
const count = (row: Record<string, unknown>, key: string): number => Number(row[key]);

/** Asks the catalog. Every statement is a plain SELECT. */
export async function collectFacts(run: Run): Promise<PrivilegeFacts> {
  const [version] = await run(`select current_setting('server_version_num')::int as v, current_database()::text as db, (select pg_get_userbyid(datdba)::text from pg_database where datname = current_database()) as owner`);
  const serverVersionNum = count(version!, 'v');

  // B10-أ: effective privileges on schema public and on the database (PUBLIC and inherited memberships included); a NULL ACL means the DEFAULT ACL, never «nothing»
  const [privileges] = await run(
    `select has_schema_privilege($1, 'public', 'CREATE') as app_create,
            has_schema_privilege($1, 'public', 'USAGE') as app_usage,
            has_database_privilege($1, current_database(), 'CREATE') as app_db_create,
            has_database_privilege($1, current_database(), 'TEMP') as app_temp,
            exists (select 1 from pg_database d cross join lateral aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
                     where d.datname = current_database() and a.grantee = 0 and a.privilege_type = 'CREATE') as public_db_create`,
    [APP_ROLE],
  );
  const creators = await run(
    `select coalesce(r.rolname::text, 'PUBLIC') as grantee
       from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a left join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and a.privilege_type = 'CREATE' and a.grantee <> n.nspowner order by 1`,
  );

  // B10-ب/ج: the CLOSURE of codr_app's role memberships (every edge, inherited or not), with the attributes of every role in it
  const closure = await run(
    `with recursive closure(role_oid, path) as (
        select r.oid, array[r.oid] from pg_roles r where r.rolname = $1
        union all
        select m.roleid, c.path || m.roleid from closure c join pg_auth_members m on m.member = c.role_oid where not (m.roleid = any (c.path))
     )
     select distinct r.rolname::text as role, r.rolsuper as superuser, r.rolbypassrls as bypass_rls, r.rolcreaterole as create_role, r.rolcreatedb as create_db, r.rolreplication as replication
       from closure c join pg_roles r on r.oid = c.role_oid order by 1`,
    [APP_ROLE],
  );
  const critical = await run(
    `select distinct rolname from (
        select pg_get_userbyid(n.nspowner)::text as rolname from pg_namespace n where n.nspname = 'public'
        union all select pg_get_userbyid(p.proowner)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname::text = any ($1::text[])
        union all select pg_get_userbyid(c.relowner)::text from pg_class c where c.oid = to_regclass('public.review_links')
        union all select r.rolname::text from pg_roles r where r.rolsuper
     ) s order by 1`,
    [[...PUBLIC_FUNCTIONS, TRIGGER_FUNCTION]],
  );
  const criticalRoles: CriticalRole[] = [];
  for (const row of critical) {
    const role = text(row, 'rolname');
    const [basic] = await run(`select pg_has_role($1, $2::name, 'USAGE') as usage, pg_has_role($1, $2::name, 'MEMBER') as member`, [APP_ROLE, role]);
    let set: boolean | null = null; // the SET option of pg_has_role exists from PostgreSQL 16
    if (serverVersionNum >= 160000) set = flag((await run(`select pg_has_role($1, $2::name, 'SET') as v`, [APP_ROLE, role]))[0]!, 'v');
    criticalRoles.push({ role, usage: flag(basic!, 'usage'), member: flag(basic!, 'member'), set });
  }

  // B5/B10-د: the functions (existing ones only), with their ACL read through COALESCE(proacl, acldefault('f', owner))
  const functions = (
    await run(
      `select p.proname::text as name, pg_get_userbyid(p.proowner)::text as owner, p.prosecdef as secdef, coalesce(p.proconfig, '{}'::text[]) as config, pg_get_function_arguments(p.oid) as args,
              coalesce((select array_agg(distinct coalesce(g.rolname::text, 'PUBLIC') order by coalesce(g.rolname::text, 'PUBLIC'))
                          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles g on g.oid = a.grantee where a.privilege_type = 'EXECUTE'), '{}'::text[]) as execute_grantees
         from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname::text = any ($1::text[]) order by 1`,
      [[...PUBLIC_FUNCTIONS, TRIGGER_FUNCTION]],
    )
  ).map((row) => ({ name: text(row, 'name'), owner: text(row, 'owner'), securityDefiner: flag(row, 'secdef'), config: list(row, 'config'), arguments: text(row, 'args'), executeGrantees: list(row, 'execute_grantees') }));

  // B10-هـ: the table, and EVERY column (taken from pg_attribute, never from a hand-written list)
  let reviewLinks: TableFacts | null = null;
  const [exists] = await run(`select to_regclass('public.review_links') is not null as there`);
  if (flag(exists!, 'there')) {
    const tablePrivileges = await run(
      `select p.priv as priv, has_table_privilege($1, 'public.review_links'::regclass, p.priv) as app_has,
              exists (select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                       where c.oid = 'public.review_links'::regclass and a.grantee = 0 and a.privilege_type = p.priv) as public_has
         from unnest($2::text[]) as p(priv)`,
      [APP_ROLE, [...TABLE_PRIVILEGES]],
    );
    const columns = await run(
      `select a.attname::text as col,
              has_column_privilege($1, 'public.review_links'::regclass, a.attnum, 'SELECT') as sel,
              has_column_privilege($1, 'public.review_links'::regclass, a.attnum, 'INSERT') as ins,
              has_column_privilege($1, 'public.review_links'::regclass, a.attnum, 'UPDATE') as upd,
              has_column_privilege($1, 'public.review_links'::regclass, a.attnum, 'REFERENCES') as ref
         from pg_attribute a where a.attrelid = 'public.review_links'::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`,
      [APP_ROLE],
    );
    const [publicColumns] = await run(
      `select count(*)::int as n from pg_attribute a cross join lateral aclexplode(a.attacl) x where a.attrelid = 'public.review_links'::regclass and a.attnum > 0 and x.grantee = 0`,
    );
    const [owner] = await run(`select pg_get_userbyid(relowner)::text as owner from pg_class where oid = 'public.review_links'::regclass`);
    const app = {} as Record<TablePrivilege, boolean>;
    const publicGrants: string[] = [];
    for (const row of tablePrivileges) {
      app[text(row, 'priv') as TablePrivilege] = flag(row, 'app_has');
      if (flag(row, 'public_has')) publicGrants.push(text(row, 'priv'));
    }
    reviewLinks = {
      owner: text(owner!, 'owner'),
      app,
      publicGrants,
      columns: columns.map((row) => ({ column: text(row, 'col'), select: flag(row, 'sel'), insert: flag(row, 'ins'), update: flag(row, 'upd'), references: flag(row, 'ref') })),
      publicColumnGrants: count(publicColumns!, 'n'),
    };
  }

  // B11: what codr_app OWNS (an object it owns could be replaced or altered by it)
  const [owned] = await run(
    `select (select count(*)::int from pg_class c where c.relnamespace = 'public'::regnamespace and c.relowner = r.oid) as relations,
            (select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proowner = r.oid) as functions,
            (select count(*)::int from pg_type t where t.typnamespace = 'public'::regnamespace and t.typowner = r.oid) as types,
            (select count(*)::int from pg_namespace n where n.nspowner = r.oid) as schemas
       from pg_roles r where r.rolname = $1`,
    [APP_ROLE],
  );

  return {
    serverVersionNum,
    database: text(version!, 'db'),
    databaseOwner: text(version!, 'owner'),
    schema: {
      appCanCreate: flag(privileges!, 'app_create'),
      appCanUse: flag(privileges!, 'app_usage'),
      publicCreateGrantees: creators.map((row) => text(row, 'grantee')),
      publicCanCreateInDatabase: flag(privileges!, 'public_db_create'),
      appCanCreateInDatabase: flag(privileges!, 'app_db_create'),
      appCanTemp: flag(privileges!, 'app_temp'),
    },
    roleClosure: closure.map((row) => ({ role: text(row, 'role'), superuser: flag(row, 'superuser'), bypassRls: flag(row, 'bypass_rls'), createRole: flag(row, 'create_role'), createDb: flag(row, 'create_db'), replication: flag(row, 'replication') })),
    criticalRoles,
    functions,
    reviewLinks,
    ownedByApp: { relations: count(owned!, 'relations'), functions: count(owned!, 'functions'), types: count(owned!, 'types'), schemas: count(owned!, 'schemas') },
  };
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
const TIME_OR_ID_ARGUMENT = /\b(uuid|timestamp|timestamptz|timestamp with time zone|timestamp without time zone|date|interval|time)\b/i;

/** Pure: the list of everything that is WIDER than the design allows. `expectObjects` = whether the review-link table and functions are expected to exist
    (false for a pre-flight on a database that does not have the migration yet). */
export function evaluateFacts(facts: PrivilegeFacts, options: { expectObjects: boolean }): string[] {
  const bad: string[] = [];
  if (facts.serverVersionNum < 160000) bad.push(`server_version_num ${facts.serverVersionNum} < 160000: pg_has_role(..., 'SET') cannot be checked`);

  // B10-أ
  if (facts.schema.appCanCreate) bad.push('codr_app has CREATE on schema public (effective: direct, PUBLIC or inherited)');
  if (!facts.schema.appCanUse) bad.push('codr_app has no USAGE on schema public');
  if (facts.schema.publicCreateGrantees.length > 0) bad.push(`schema public grants CREATE to: ${facts.schema.publicCreateGrantees.join(', ')}`);
  if (facts.schema.publicCanCreateInDatabase) bad.push('PUBLIC has CREATE on the database');
  if (facts.schema.appCanCreateInDatabase) bad.push('codr_app has CREATE on the database (it could create schemas)');
  if (facts.databaseOwner === APP_ROLE) bad.push('codr_app owns the database');

  // B10-ب: the closure is codr_app alone
  const closureRoles = facts.roleClosure.map((r) => r.role);
  if (!sameSet(closureRoles, [APP_ROLE])) bad.push(`the role-membership closure of codr_app is {${closureRoles.join(', ')}}, expected {${APP_ROLE}}`);
  for (const r of facts.criticalRoles) {
    if (r.usage) bad.push(`codr_app has USAGE (inherits the rights) of the critical role ${r.role}`);
    if (r.member) bad.push(`codr_app is a MEMBER of the critical role ${r.role}`);
    if (r.set === true) bad.push(`codr_app can SET ROLE to the critical role ${r.role}`);
  }
  // B10-ج
  for (const r of facts.roleClosure) {
    if (r.superuser) bad.push(`role ${r.role} (in codr_app's closure) is a superuser`);
    if (r.bypassRls) bad.push(`role ${r.role} (in codr_app's closure) has BYPASSRLS`);
    if (r.createRole) bad.push(`role ${r.role} (in codr_app's closure) has CREATEROLE`);
    if (r.createDb) bad.push(`role ${r.role} (in codr_app's closure) has CREATEDB`);
    if (r.replication) bad.push(`role ${r.role} (in codr_app's closure) has REPLICATION`);
  }

  // B5 + B10-د: the functions
  const expected = [...PUBLIC_FUNCTIONS, TRIGGER_FUNCTION];
  const found = facts.functions.map((f) => f.name);
  if (options.expectObjects && !sameSet(found, expected)) bad.push(`expected the functions {${expected.join(', ')}} but found {${found.join(', ')}}`);
  if (!options.expectObjects && found.length > 0) bad.push(`the functions {${found.join(', ')}} exist although the migration is not expected to be applied`);
  for (const f of facts.functions) {
    if (!f.securityDefiner) bad.push(`${f.name} is not SECURITY DEFINER`);
    if (f.config.length !== 1 || f.config[0] !== PINNED_SEARCH_PATH) bad.push(`${f.name} proconfig is [${f.config.join(' | ')}], expected [${PINNED_SEARCH_PATH}]`);
    if (f.owner === APP_ROLE) bad.push(`${f.name} is owned by codr_app`);
    if (f.executeGrantees.includes('PUBLIC')) bad.push(`${f.name}: PUBLIC has EXECUTE`);
    const allowed = f.name === TRIGGER_FUNCTION ? [f.owner] : [f.owner, APP_ROLE];
    if (!sameSet(f.executeGrantees, allowed)) bad.push(`${f.name}: EXECUTE is granted to {${f.executeGrantees.join(', ')}}, expected {${allowed.join(', ')}}`);
    if (TIME_OR_ID_ARGUMENT.test(f.arguments)) bad.push(`${f.name}(${f.arguments}) takes an identifier or time argument`);
  }

  // B10-هـ: the table
  if (options.expectObjects && facts.reviewLinks === null) bad.push('table review_links does not exist');
  if (!options.expectObjects && facts.reviewLinks !== null) bad.push('table review_links exists although the migration is not expected to be applied');
  const table = facts.reviewLinks;
  if (table) {
    if (table.owner === APP_ROLE) bad.push('review_links is owned by codr_app');
    for (const privilege of TABLE_PRIVILEGES) {
      const want = privilege === 'SELECT'; // INSERT and UPDATE exist per COLUMN only
      if (table.app[privilege] !== want) bad.push(`codr_app table-level ${privilege} on review_links is ${table.app[privilege]}, expected ${want}`);
    }
    if (table.publicGrants.length > 0) bad.push(`PUBLIC has table privileges on review_links: ${table.publicGrants.join(', ')}`);
    if (table.publicColumnGrants > 0) bad.push(`PUBLIC has column privileges on review_links (${table.publicColumnGrants})`);
    const insertable = table.columns.filter((c) => c.insert).map((c) => c.column);
    const updatable = table.columns.filter((c) => c.update).map((c) => c.column);
    if (!sameSet(insertable, REVIEW_LINK_INSERT_COLUMNS)) bad.push(`INSERT columns for codr_app are {${insertable.join(', ')}}, expected {${REVIEW_LINK_INSERT_COLUMNS.join(', ')}}`);
    if (!sameSet(updatable, REVIEW_LINK_UPDATE_COLUMNS)) bad.push(`UPDATE columns for codr_app are {${updatable.join(', ')}}, expected {${REVIEW_LINK_UPDATE_COLUMNS.join(', ')}}`);
    for (const c of table.columns) {
      if (c.references) bad.push(`codr_app has REFERENCES on review_links.${c.column}`);
      if (!c.select) bad.push(`codr_app cannot SELECT review_links.${c.column}`);
    }
  }

  // B11
  const owned = facts.ownedByApp;
  if (owned.relations + owned.functions + owned.types + owned.schemas > 0) bad.push(`codr_app owns objects: ${JSON.stringify(owned)}`);
  return bad;
}

/** A snapshot of what codr_app can do on every OTHER object (table × privilege, column × INSERT/UPDATE, function × EXECUTE): taken before and after a migration, it must be
    identical (nothing was widened). `review_links` and the new functions are left out. */
export async function privilegeMatrix(run: Run): Promise<string[]> {
  const rows = await run(
    `select entry from (
        select c.relname::text || ' ' || p.priv as entry
          from pg_class c cross join unnest($2::text[]) as p(priv)
         where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('review_links', '_prisma_migrations') and has_table_privilege($1, c.oid, p.priv)
        union all
        select c.relname::text || '.' || a.attname::text || ' ' || x.priv
          from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped cross join unnest(array['INSERT', 'UPDATE']) as x(priv)
         where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('review_links', '_prisma_migrations') and has_column_privilege($1, c.oid, a.attnum, x.priv)
        union all
        select p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ') EXECUTE'
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname::text <> all ($3::text[]) and has_function_privilege($1, p.oid, 'EXECUTE')
     ) s order by 1`,
    [APP_ROLE, [...TABLE_PRIVILEGES], [...PUBLIC_FUNCTIONS, TRIGGER_FUNCTION]],
  );
  return rows.map((row) => text(row, 'entry'));
}

/** Every row-level-security policy of every OTHER table, as text (before and after a migration it must be identical). */
export async function policySnapshot(run: Run): Promise<string[]> {
  const rows = await run(
    `select tablename::text || ' | ' || policyname::text || ' | ' || cmd::text || ' | ' || roles::text || ' | ' || coalesce(qual, '') || ' | ' || coalesce(with_check, '') as entry
       from pg_policies where schemaname = 'public' and tablename <> 'review_links' order by 1`,
  );
  return rows.map((row) => text(row, 'entry'));
}
