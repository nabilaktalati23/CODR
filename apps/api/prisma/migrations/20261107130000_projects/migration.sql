-- PR-01: clients, projects and who works on them (the membership model).
-- Defaults applied pending the owner's confirmation: docs/decisions.md D-17 (who sees which project), D-18 (who creates / manages),
-- D-19 (project key), D-20 (life cycle: draft → active → archived, never deleted).
--
-- Tenant isolation is the same as everywhere: every row carries company_id, every reference is a COMPOSITE (company_id, id) foreign key
-- (a project can never point at another company's client, manager or member, even with a crafted id), and row-level security only lets a
-- signed-in member of THAT company see or change the rows. Who may see WHICH project inside a company (the Owner all, a PM theirs, a
-- developer only where they are a member) is the application layer's job, with negative tests; the platform administrator has no policy
-- on these tables at all: they see companies, never what happens inside.

-- CreateEnum
CREATE TYPE "project_status" AS ENUM ('draft', 'active', 'archived');

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "contact_name" VARCHAR(120),
    "contact_email" VARCHAR(254),
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "key" VARCHAR(6) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000),
    "status" "project_status" NOT NULL DEFAULT 'draft',
    "client_id" UUID,
    "manager_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "due_date" DATE,
    "published_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_members" (
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_members_pkey" PRIMARY KEY ("project_id","user_id")
);

-- CreateIndex
CREATE INDEX "clients_company_id_idx" ON "clients"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "clients_company_id_id_key" ON "clients"("company_id", "id");

-- CreateIndex
CREATE INDEX "projects_company_id_status_idx" ON "projects"("company_id", "status");

-- CreateIndex
CREATE INDEX "projects_client_id_idx" ON "projects"("client_id");

-- CreateIndex
CREATE INDEX "projects_manager_id_idx" ON "projects"("manager_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_company_id_id_key" ON "projects"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_company_id_key_key" ON "projects"("company_id", "key");

-- CreateIndex
CREATE INDEX "project_members_company_id_idx" ON "project_members"("company_id");

-- CreateIndex
CREATE INDEX "project_members_user_id_idx" ON "project_members"("user_id");

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_client_id_fkey" FOREIGN KEY ("company_id", "client_id") REFERENCES "clients"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_manager_id_fkey" FOREIGN KEY ("company_id", "manager_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================================================================
-- Shape rules the database keeps (the API validates the same things first, to answer precisely)
-- =====================================================================================================================
ALTER TABLE "clients"
  ADD CONSTRAINT "clients_name_length"    CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "clients_email_lowercase" CHECK ("contact_email" IS NULL OR "contact_email" = lower("contact_email"));
-- the same customer is not entered twice (case-insensitive), per company
CREATE UNIQUE INDEX "clients_company_name_key" ON "clients"("company_id", lower("name"));

ALTER TABLE "projects"
  ADD CONSTRAINT "projects_key_format"     CHECK ("key" ~ '^[A-Z]{2,6}$'),
  ADD CONSTRAINT "projects_name_length"    CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "projects_archived_at"    CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "projects_active_is_published" CHECK ("status" <> 'active' OR "published_at" IS NOT NULL);

-- =====================================================================================================================
-- Integrity triggers
-- =====================================================================================================================
-- Nothing ever moves to another company, and a project key never changes (it is the base of task keys like ATL-142).
CREATE TRIGGER "clients_company_immutable"         BEFORE UPDATE OF "company_id" ON "clients"         FOR EACH ROW EXECUTE FUNCTION "forbid_company_change"();
CREATE TRIGGER "projects_company_immutable"        BEFORE UPDATE OF "company_id" ON "projects"        FOR EACH ROW EXECUTE FUNCTION "forbid_company_change"();
CREATE TRIGGER "project_members_company_immutable" BEFORE UPDATE OF "company_id" ON "project_members" FOR EACH ROW EXECUTE FUNCTION "forbid_company_change"();

CREATE FUNCTION "forbid_project_key_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."key" IS DISTINCT FROM OLD."key" THEN
    RAISE EXCEPTION 'project_key_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "projects_key_immutable" BEFORE UPDATE OF "key" ON "projects" FOR EACH ROW EXECUTE FUNCTION "forbid_project_key_change"();

-- A project is run by a PM or by the Owner/Admin (never a developer, never a disabled person), and the manager is not also listed as a
-- member (the manager is already on the project).
CREATE FUNCTION "enforce_project_manager"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who record;
BEGIN
  SELECT "role", "state" INTO who FROM "users" WHERE "id" = NEW."manager_id" AND "company_id" = NEW."company_id";
  IF NOT FOUND OR who."role" NOT IN ('owner', 'pm') THEN
    RAISE EXCEPTION 'manager_not_pm' USING ERRCODE = '23514';
  END IF;
  IF who."state" = 'disabled' THEN
    RAISE EXCEPTION 'manager_disabled' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM "project_members" WHERE "project_id" = NEW."id" AND "user_id" = NEW."manager_id") THEN
    RAISE EXCEPTION 'manager_is_member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "projects_manager_rule" BEFORE INSERT OR UPDATE OF "manager_id" ON "projects" FOR EACH ROW EXECUTE FUNCTION "enforce_project_manager"();

-- Only people who can still sign in are added to a project, and the manager is never added as a member.
CREATE FUNCTION "enforce_project_member"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who_state text;
  boss uuid;
BEGIN
  SELECT "state" INTO who_state FROM "users" WHERE "id" = NEW."user_id" AND "company_id" = NEW."company_id";
  IF who_state IS NULL OR who_state = 'disabled' THEN
    RAISE EXCEPTION 'member_disabled' USING ERRCODE = '23514';
  END IF;
  SELECT "manager_id" INTO boss FROM "projects" WHERE "id" = NEW."project_id" AND "company_id" = NEW."company_id";
  IF boss = NEW."user_id" THEN
    RAISE EXCEPTION 'member_is_manager' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "project_members_rule" BEFORE INSERT ON "project_members" FOR EACH ROW EXECUTE FUNCTION "enforce_project_member"();

-- These two read users / projects whatever the caller's scope is, with a fixed search_path (same as the seat-cap trigger).
ALTER FUNCTION "enforce_project_manager"() SECURITY DEFINER SET search_path = pg_catalog, public;
ALTER FUNCTION "enforce_project_member"()  SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_project_manager"(), "enforce_project_member"() FROM PUBLIC;

-- =====================================================================================================================
-- Row-level security: a signed-in member of a company sees and changes only that company's rows. NO policy for the platform
-- administrator, the auth lookups or maintenance: on these tables they see nothing and can change nothing.
-- =====================================================================================================================
ALTER TABLE "clients"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "clients"         FORCE ROW LEVEL SECURITY;
ALTER TABLE "projects"        FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_members" FORCE ROW LEVEL SECURITY;

CREATE POLICY "clients_tenant_select" ON "clients" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "clients_tenant_insert" ON "clients" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "clients_tenant_update" ON "clients" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "projects_tenant_select" ON "projects" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "projects_tenant_insert" ON "projects" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "projects_tenant_update" ON "projects" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "project_members_tenant_select" ON "project_members" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_members_tenant_insert" ON "project_members" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_members_tenant_delete" ON "project_members" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

-- =====================================================================================================================
-- Least privilege: clients and projects are never deleted (D-20: archive only); project membership rows are only added or removed.
-- =====================================================================================================================
GRANT SELECT, INSERT, UPDATE ON "clients", "projects" TO "codr_app";
GRANT SELECT, INSERT, DELETE ON "project_members" TO "codr_app";
