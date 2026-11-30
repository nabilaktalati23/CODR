-- B3 tenant isolation: (1) composite company+user foreign keys, (2) Row-Level Security policies.

-- DropForeignKey
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_user_id_fkey";

-- DropForeignKey
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_user_id_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "users_company_id_id_key" ON "users"("company_id", "id");

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =====================================================================================================================
-- B3 — TENANT ISOLATION with PostgreSQL Row-Level Security.
--
-- The API connects as `codr_app`. EVERY query it runs belongs to a CONTEXT that the API sets at the start of its transaction
-- (set_config(..., is_local = true), so it ends with the transaction and can never leak to the next user of the pooled connection):
--
--   app.scope          'tenant' | 'platform' | 'auth' | 'maintenance'        (missing / unknown  =>  the role sees and changes NOTHING)
--   app.company_id     the company of a signed-in member           (scope tenant)
--   app.actor_id       the signed-in platform administrator          (scope platform)
--   app.lookup_email   the ONE e-mail being looked up before login   (scope auth)
--   app.lookup_token_hash  the ONE token hash being looked up       (scope auth)
--
-- What this protects against: a forgotten WHERE, a company id taken from a request, a query written for the wrong tenant. What it
-- does NOT protect against: a fully compromised API process, which could set any context itself. (Superusers bypass RLS: codr_admin.)
-- =====================================================================================================================

-- ---- context readers (invoker rights, read-only, evaluated once per statement through the sub-selects used below) ----
CREATE FUNCTION "app_scope"() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.scope', true), '') $$;
CREATE FUNCTION "app_company_id"() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
CREATE FUNCTION "app_actor_id"() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.actor_id', true), '')::uuid $$;
CREATE FUNCTION "app_lookup_email"() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.lookup_email', true), '') $$;
CREATE FUNCTION "app_lookup_token_hash"() RETURNS bytea LANGUAGE sql STABLE AS $$ SELECT decode(nullif(current_setting('app.lookup_token_hash', true), ''), 'hex') $$;

-- ---- the integrity triggers must see ALL rows of a company whatever the caller's scope is (e.g. a platform admin only sees the
-- ---- Owner rows, yet the seat count has to include every member). They run with the rights of their owner (the admin role,
-- ---- a superuser) and a FIXED search_path, so nothing a caller creates can shadow the tables they read. ----
ALTER FUNCTION "enforce_seat_cap"() SECURITY DEFINER SET search_path = pg_catalog, public;
ALTER FUNCTION "enforce_cap_not_below_members"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_seat_cap"(), "enforce_cap_not_below_members"() FROM PUBLIC;

-- ---- switch row-level security on, for every table, and make it apply even to the table owner ----
ALTER TABLE "companies"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations"    ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_log"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies"      FORCE ROW LEVEL SECURITY;
ALTER TABLE "users"          FORCE ROW LEVEL SECURITY;
ALTER TABLE "platform_admins" FORCE ROW LEVEL SECURITY;
ALTER TABLE "invitations"    FORCE ROW LEVEL SECURITY;
ALTER TABLE "sessions"       FORCE ROW LEVEL SECURITY;
ALTER TABLE "audit_log"      FORCE ROW LEVEL SECURITY;

-- =====================================================================================================================
-- companies: a member sees only their own company (read-only); the platform administrator manages all of them (no delete).
-- =====================================================================================================================
CREATE POLICY "companies_tenant_select" ON "companies" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "id" = (SELECT app_company_id()));
CREATE POLICY "companies_platform_select" ON "companies" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform');
CREATE POLICY "companies_platform_insert" ON "companies" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'platform');
CREATE POLICY "companies_platform_update" ON "companies" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform') WITH CHECK ((SELECT app_scope()) = 'platform');

-- =====================================================================================================================
-- users: a member works only inside their own company. The platform administrator sees and creates ONLY the company Owner/Admin
-- (metadata of the account, not the staff). Before login, ONE row can be read: the one whose e-mail is being looked up.
-- =====================================================================================================================
CREATE POLICY "users_tenant_select" ON "users" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "users_tenant_insert" ON "users" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "users_tenant_update" ON "users" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "users_platform_select" ON "users" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND "role" = 'owner');
CREATE POLICY "users_platform_insert" ON "users" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'platform' AND "role" = 'owner' AND "state" = 'invited');
CREATE POLICY "users_platform_update" ON "users" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND "role" = 'owner')
  WITH CHECK ((SELECT app_scope()) = 'platform' AND "role" = 'owner');
CREATE POLICY "users_auth_select" ON "users" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "email" = (SELECT app_lookup_email()));

-- =====================================================================================================================
-- platform_admins: nobody inside a company can even see this table. A platform administrator sees and updates only themself.
-- =====================================================================================================================
CREATE POLICY "platform_admins_platform_select" ON "platform_admins" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND "id" = (SELECT app_actor_id()));
CREATE POLICY "platform_admins_platform_update" ON "platform_admins" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND "id" = (SELECT app_actor_id()))
  WITH CHECK ((SELECT app_scope()) = 'platform' AND "id" = (SELECT app_actor_id()));
CREATE POLICY "platform_admins_auth_select" ON "platform_admins" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "email" = (SELECT app_lookup_email()));

-- =====================================================================================================================
-- invitations: a member's company sees its own. The platform administrator handles the first-Owner activation links and
-- their own. Before login ONE row is readable/markable: the one whose token hash is being presented.
-- =====================================================================================================================
CREATE POLICY "invitations_tenant_select" ON "invitations" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "invitations_tenant_insert" ON "invitations" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "invitations_tenant_update" ON "invitations" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "invitations_tenant_delete" ON "invitations" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "invitations_platform_select" ON "invitations" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND (("company_id" IS NOT NULL AND "purpose" = 'activation') OR "platform_admin_id" = (SELECT app_actor_id())));
CREATE POLICY "invitations_platform_insert" ON "invitations" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'platform' AND (("company_id" IS NOT NULL AND "purpose" = 'activation') OR "platform_admin_id" = (SELECT app_actor_id())));
CREATE POLICY "invitations_platform_update" ON "invitations" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND (("company_id" IS NOT NULL AND "purpose" = 'activation') OR "platform_admin_id" = (SELECT app_actor_id())))
  WITH CHECK ((SELECT app_scope()) = 'platform' AND (("company_id" IS NOT NULL AND "purpose" = 'activation') OR "platform_admin_id" = (SELECT app_actor_id())));

CREATE POLICY "invitations_auth_select" ON "invitations" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()));
CREATE POLICY "invitations_auth_update" ON "invitations" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()))
  WITH CHECK ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()));

CREATE POLICY "invitations_maintenance_delete" ON "invitations" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'maintenance' AND "expires_at" < now());

-- =====================================================================================================================
-- sessions: a member's company sees its own sessions (to sign everyone out). The platform administrator manages their own and
-- can END (never create) the sessions of any company's members: that is what freezing a company needs.
-- =====================================================================================================================
CREATE POLICY "sessions_tenant_select" ON "sessions" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "sessions_tenant_insert" ON "sessions" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "sessions_tenant_update" ON "sessions" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "sessions_tenant_delete" ON "sessions" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "sessions_platform_select" ON "sessions" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND ("platform_admin_id" = (SELECT app_actor_id()) OR "company_id" IS NOT NULL));
CREATE POLICY "sessions_platform_insert" ON "sessions" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'platform' AND "platform_admin_id" = (SELECT app_actor_id()));
CREATE POLICY "sessions_platform_update" ON "sessions" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND ("platform_admin_id" = (SELECT app_actor_id()) OR "company_id" IS NOT NULL))
  WITH CHECK ((SELECT app_scope()) = 'platform' AND ("platform_admin_id" = (SELECT app_actor_id()) OR "company_id" IS NOT NULL));
CREATE POLICY "sessions_platform_delete" ON "sessions" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'platform' AND "platform_admin_id" = (SELECT app_actor_id()));

CREATE POLICY "sessions_auth_select" ON "sessions" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()));
CREATE POLICY "sessions_auth_update" ON "sessions" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()))
  WITH CHECK ((SELECT app_scope()) = 'auth' AND "token_hash" = (SELECT app_lookup_token_hash()));

CREATE POLICY "sessions_maintenance_delete" ON "sessions" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'maintenance' AND "expires_at" < now());

-- =====================================================================================================================
-- audit_log (append-only, see B2): a company reads and writes only its own entries; the platform administrator reads everything and
-- writes any entry; before login only company-less entries (e.g. a failed login for an unknown e-mail) may be appended.
-- =====================================================================================================================
CREATE POLICY "audit_log_tenant_select" ON "audit_log" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "audit_log_tenant_insert" ON "audit_log" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "audit_log_platform_select" ON "audit_log" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'platform');
CREATE POLICY "audit_log_platform_insert" ON "audit_log" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'platform');
CREATE POLICY "audit_log_auth_insert" ON "audit_log" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'auth' AND "company_id" IS NULL);
