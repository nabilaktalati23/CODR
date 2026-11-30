import { describe, expect, it } from 'vitest';
import { evaluateFacts, PINNED_SEARCH_PATH, REVIEW_LINK_INSERT_COLUMNS, REVIEW_LINK_UPDATE_COLUMNS, type PrivilegeFacts } from './privilegeAudit.js';

/* The DECISION logic of the privilege audit (B10/B11), tried on invented facts: no database, no connection. The SQL that gathers the facts runs in the database tests. */

const COLUMNS = ['id', 'company_id', 'project_id', 'release_id', 'token_hash', 'created_by_id', 'created_at', 'expires_at', 'revoked_at', 'revoked_by_id', 'decision', 'decided_at', 'client_name', 'client_comment'];
function good(): PrivilegeFacts {
  return {
    serverVersionNum: 170002,
    database: 'codr_test',
    databaseOwner: 'codr_admin',
    schema: { appCanCreate: false, appCanUse: true, publicCreateGrantees: [], publicCanCreateInDatabase: false, appCanCreateInDatabase: false, appCanTemp: false },
    roleClosure: [{ role: 'codr_app', superuser: false, bypassRls: false, createRole: false, createDb: false, replication: false }],
    criticalRoles: [
      { role: 'codr_admin', usage: false, member: false, set: false },
      { role: 'pg_database_owner', usage: false, member: false, set: false },
    ],
    functions: [
      { name: 'enforce_review_link_rules', owner: 'codr_admin', securityDefiner: true, config: [PINNED_SEARCH_PATH], arguments: '', executeGrantees: ['codr_admin'] },
      { name: 'review_link_decide', owner: 'codr_admin', securityDefiner: true, config: [PINNED_SEARCH_PATH], arguments: 'p_token_hash bytea, p_decision review_decision, p_name text, p_comment text', executeGrantees: ['codr_admin', 'codr_app'] },
      { name: 'review_link_open', owner: 'codr_admin', securityDefiner: true, config: [PINNED_SEARCH_PATH], arguments: 'p_token_hash bytea', executeGrantees: ['codr_admin', 'codr_app'] },
    ],
    reviewLinks: {
      owner: 'codr_admin',
      app: { SELECT: true, INSERT: false, UPDATE: false, DELETE: false, TRUNCATE: false, REFERENCES: false, TRIGGER: false },
      publicGrants: [],
      columns: COLUMNS.map((column) => ({ column, select: true, insert: REVIEW_LINK_INSERT_COLUMNS.includes(column), update: REVIEW_LINK_UPDATE_COLUMNS.includes(column), references: false })),
      publicColumnGrants: 0,
    },
    ownedByApp: { relations: 0, functions: 0, types: 0, schemas: 0 },
  };
}
const withTable = (change: (t: NonNullable<PrivilegeFacts['reviewLinks']>) => void): PrivilegeFacts => {
  const facts = good();
  change(facts.reviewLinks!);
  return facts;
};

describe('evaluateFacts — what the design allows', () => {
  it('finds nothing wrong with the intended state', () => {
    expect(evaluateFacts(good(), { expectObjects: true })).toEqual([]);
  });

  it('a pre-flight on a database WITHOUT the migration: no table, no functions, nothing owned, is fine; their presence is reported', () => {
    const before: PrivilegeFacts = { ...good(), functions: [], reviewLinks: null };
    expect(evaluateFacts(before, { expectObjects: false })).toEqual([]);
    expect(evaluateFacts(good(), { expectObjects: false }).length).toBeGreaterThanOrEqual(2);
    expect(evaluateFacts(before, { expectObjects: true }).join('\n')).toContain('table review_links does not exist');
  });
});

describe('evaluateFacts — every widening is reported', () => {
  const cases: Array<[string, () => PrivilegeFacts, RegExp]> = [
    ['an old server (no SET option of pg_has_role)', () => ({ ...good(), serverVersionNum: 150004 }), /< 160000/],
    ['codr_app can CREATE in schema public (directly, through PUBLIC or through a membership)', () => ({ ...good(), schema: { ...good().schema, appCanCreate: true } }), /CREATE on schema public/],
    ['codr_app lost USAGE on schema public', () => ({ ...good(), schema: { ...good().schema, appCanUse: false } }), /no USAGE/],
    ['PUBLIC holds CREATE on schema public (an ACL that is NULL counts as the default ACL)', () => ({ ...good(), schema: { ...good().schema, publicCreateGrantees: ['PUBLIC'] } }), /grants CREATE to: PUBLIC/],
    ['PUBLIC can CREATE in the database', () => ({ ...good(), schema: { ...good().schema, publicCanCreateInDatabase: true } }), /PUBLIC has CREATE on the database/],
    ['codr_app can create schemas', () => ({ ...good(), schema: { ...good().schema, appCanCreateInDatabase: true } }), /CREATE on the database/],
    ['codr_app owns the database (so it is a member of pg_database_owner)', () => ({ ...good(), databaseOwner: 'codr_app' }), /owns the database/],
    ['a second role in the closure of codr_app', () => ({ ...good(), roleClosure: [...good().roleClosure, { role: 'some_group', superuser: false, bypassRls: false, createRole: false, createDb: false, replication: false }] }), /closure of codr_app is \{codr_app, some_group\}/],
    ['codr_app inherits the rights of a critical role', () => ({ ...good(), criticalRoles: [{ role: 'codr_admin', usage: true, member: false, set: false }] }), /USAGE .* codr_admin/],
    ['codr_app is a member of a critical role', () => ({ ...good(), criticalRoles: [{ role: 'pg_database_owner', usage: false, member: true, set: false }] }), /MEMBER of the critical role pg_database_owner/],
    ['codr_app can SET ROLE to a critical role (a membership WITHOUT inheritance)', () => ({ ...good(), criticalRoles: [{ role: 'codr_admin', usage: false, member: false, set: true }] }), /SET ROLE to the critical role codr_admin/],
    ['codr_app became a superuser', () => ({ ...good(), roleClosure: [{ ...good().roleClosure[0]!, superuser: true }] }), /superuser/],
    ['codr_app got BYPASSRLS', () => ({ ...good(), roleClosure: [{ ...good().roleClosure[0]!, bypassRls: true }] }), /BYPASSRLS/],
    ['codr_app got CREATEROLE', () => ({ ...good(), roleClosure: [{ ...good().roleClosure[0]!, createRole: true }] }), /CREATEROLE/],
    ['codr_app got CREATEDB', () => ({ ...good(), roleClosure: [{ ...good().roleClosure[0]!, createDb: true }] }), /CREATEDB/],
    ['codr_app got REPLICATION', () => ({ ...good(), roleClosure: [{ ...good().roleClosure[0]!, replication: true }] }), /REPLICATION/],
    ['a public function that is not SECURITY DEFINER', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_open' ? { ...f, securityDefiner: false } : f)) }), /review_link_open is not SECURITY DEFINER/],
    ['a function without the pinned search_path', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_open' ? { ...f, config: ['search_path=pg_catalog, public'] } : f)) }), /review_link_open proconfig/],
    ['a function with no search_path at all', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_decide' ? { ...f, config: [] } : f)) }), /review_link_decide proconfig/],
    ['a function owned by codr_app', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_open' ? { ...f, owner: 'codr_app', executeGrantees: ['codr_app'] } : f)) }), /review_link_open is owned by codr_app/],
    ['EXECUTE for PUBLIC (the default of a function without an explicit ACL)', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_open' ? { ...f, executeGrantees: ['PUBLIC', 'codr_admin', 'codr_app'] } : f)) }), /review_link_open: PUBLIC has EXECUTE/],
    ['EXECUTE for another role', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_decide' ? { ...f, executeGrantees: ['codr_admin', 'codr_app', 'someone'] } : f)) }), /review_link_decide: EXECUTE is granted to/],
    ['EXECUTE of the trigger function for codr_app', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'enforce_review_link_rules' ? { ...f, executeGrantees: ['codr_admin', 'codr_app'] } : f)) }), /enforce_review_link_rules: EXECUTE is granted to/],
    ['a company id as an argument', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_open' ? { ...f, arguments: 'p_token_hash bytea, p_company_id uuid' } : f)) }), /identifier or time argument/],
    ['a time argument (an artificial clock)', () => ({ ...good(), functions: good().functions.map((f) => (f.name === 'review_link_decide' ? { ...f, arguments: `${f.arguments}, p_now timestamp with time zone` } : f)) }), /identifier or time argument/],
    ['a missing function', () => ({ ...good(), functions: good().functions.filter((f) => f.name !== 'review_link_decide') }), /expected the functions/],
    ['table-level DELETE', () => withTable((t) => (t.app.DELETE = true)), /DELETE on review_links is true/],
    ['table-level TRUNCATE', () => withTable((t) => (t.app.TRUNCATE = true)), /TRUNCATE on review_links is true/],
    ['table-level REFERENCES', () => withTable((t) => (t.app.REFERENCES = true)), /REFERENCES on review_links is true/],
    ['table-level TRIGGER', () => withTable((t) => (t.app.TRIGGER = true)), /TRIGGER on review_links is true/],
    ['table-wide INSERT', () => withTable((t) => (t.app.INSERT = true)), /table-level INSERT on review_links is true/],
    ['table-wide UPDATE', () => withTable((t) => (t.app.UPDATE = true)), /table-level UPDATE on review_links is true/],
    ['table-level SELECT lost', () => withTable((t) => (t.app.SELECT = false)), /table-level SELECT on review_links is false/],
    ['PUBLIC holds a table privilege', () => withTable((t) => t.publicGrants.push('SELECT')), /PUBLIC has table privileges/],
    ['PUBLIC holds a column privilege', () => withTable((t) => (t.publicColumnGrants = 1)), /PUBLIC has column privileges/],
    ['INSERT on the decision column', () => withTable((t) => (t.columns.find((c) => c.column === 'decision')!.insert = true)), /INSERT columns for codr_app are/],
    ['INSERT on created_at', () => withTable((t) => (t.columns.find((c) => c.column === 'created_at')!.insert = true)), /INSERT columns for codr_app are/],
    ['one creation column no longer insertable (equality, not just «at most»)', () => withTable((t) => (t.columns.find((c) => c.column === 'expires_at')!.insert = false)), /INSERT columns for codr_app are/],
    ['UPDATE on client_name', () => withTable((t) => (t.columns.find((c) => c.column === 'client_name')!.update = true)), /UPDATE columns for codr_app are/],
    ['UPDATE on expires_at (an extension)', () => withTable((t) => (t.columns.find((c) => c.column === 'expires_at')!.update = true)), /UPDATE columns for codr_app are/],
    ['REFERENCES on a column', () => withTable((t) => (t.columns.find((c) => c.column === 'token_hash')!.references = true)), /REFERENCES on review_links.token_hash/],
    ['a column codr_app cannot read', () => withTable((t) => (t.columns.find((c) => c.column === 'id')!.select = false)), /cannot SELECT review_links.id/],
    ['a table owned by codr_app', () => withTable((t) => (t.owner = 'codr_app')), /review_links is owned by codr_app/],
    ['objects owned by codr_app in public', () => ({ ...good(), ownedByApp: { relations: 0, functions: 1, types: 0, schemas: 0 } }), /codr_app owns objects/],
  ];

  it.each(cases)('reports %s', (_label, build, pattern) => {
    const violations = evaluateFacts(build(), { expectObjects: true });
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.join('\n')).toMatch(pattern);
  });
});
