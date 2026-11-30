-- PR-10…PR-14: the plan EDITOR (modules and tasks can now be added, changed, ordered and removed while the project is a DRAFT), manual
-- ASSIGNMENT of a task to a member of the project team, simple task DEPENDENCIES, and the numbered, immutable plan VERSION taken when a
-- plan is published. Defaults applied pending the owner's confirmation: docs/decisions.md D-24 … D-27.
--
-- What the database keeps by itself (not only the API): a plan can only change while its project is a draft (a published or archived
-- plan is frozen), a task can only be given to someone on THIS project's team who can still sign in, a dependency never leaves its project
-- and never makes a cycle, and a published version can never be edited or deleted. Same tenant isolation as before: company_id on every
-- row, composite foreign keys, row-level security for a signed-in member of that company only.

-- AlterTable
ALTER TABLE "project_tasks" ADD COLUMN     "assignee_id" UUID;

-- CreateTable
CREATE TABLE "project_task_dependencies" (
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "depends_on_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_task_dependencies_pkey" PRIMARY KEY ("task_id","depends_on_id")
);

-- CreateTable
CREATE TABLE "project_plan_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "published_by_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "project_plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_task_dependencies_company_id_project_id_idx" ON "project_task_dependencies"("company_id", "project_id");

-- CreateIndex
CREATE INDEX "project_task_dependencies_depends_on_id_idx" ON "project_task_dependencies"("depends_on_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_plan_versions_project_id_version_key" ON "project_plan_versions"("project_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "project_plan_versions_company_id_id_key" ON "project_plan_versions"("company_id", "id");

-- CreateIndex
CREATE INDEX "project_tasks_assignee_id_idx" ON "project_tasks"("assignee_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_tasks_company_id_project_id_id_key" ON "project_tasks"("company_id", "project_id", "id");

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_company_id_assignee_id_fkey" FOREIGN KEY ("company_id", "assignee_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_task_dependencies" ADD CONSTRAINT "project_task_dependencies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_task_dependencies" ADD CONSTRAINT "project_task_dependencies_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_task_dependencies" ADD CONSTRAINT "project_task_dependencies_company_id_project_id_task_id_fkey" FOREIGN KEY ("company_id", "project_id", "task_id") REFERENCES "project_tasks"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_task_dependencies" ADD CONSTRAINT "project_task_dependencies_company_id_project_id_depends_on_fkey" FOREIGN KEY ("company_id", "project_id", "depends_on_id") REFERENCES "project_tasks"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_plan_versions" ADD CONSTRAINT "project_plan_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_plan_versions" ADD CONSTRAINT "project_plan_versions_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_plan_versions" ADD CONSTRAINT "project_plan_versions_company_id_published_by_id_fkey" FOREIGN KEY ("company_id", "published_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "project_task_dependencies" ADD CONSTRAINT "project_task_dependencies_self" CHECK ("task_id" <> "depends_on_id");
ALTER TABLE "project_plan_versions"     ADD CONSTRAINT "project_plan_versions_number" CHECK ("version" >= 1);

-- The plan-lock rule now covers EVERY change to a plan (insert, edit, delete), not only inserts. It reads the project whatever the
-- caller's scope is, with a fixed search_path (same as the other integrity triggers). CREATE OR REPLACE resets the function's
-- attributes, so they are set again right after.
CREATE OR REPLACE FUNCTION "enforce_plan_editable"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p record;
  pid uuid;
  cid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    pid := OLD."project_id";
    cid := OLD."company_id";
  ELSE
    pid := NEW."project_id";
    cid := NEW."company_id";
  END IF;
  SELECT "status", "published_at" INTO p FROM "projects" WHERE "id" = pid AND "company_id" = cid;
  IF NOT FOUND OR p."status" <> 'draft' OR p."published_at" IS NOT NULL THEN
    RAISE EXCEPTION 'plan_locked' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
ALTER FUNCTION "enforce_plan_editable"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_plan_editable"() FROM PUBLIC;

CREATE TRIGGER "project_modules_plan_edit" BEFORE UPDATE OF "name", "description", "position" OR DELETE ON "project_modules" FOR EACH ROW EXECUTE FUNCTION "enforce_plan_editable"();
CREATE TRIGGER "project_tasks_plan_edit"   BEFORE UPDATE OF "title", "description", "priority", "area", "acceptance_criteria", "position", "assignee_id" OR DELETE ON "project_tasks" FOR EACH ROW EXECUTE FUNCTION "enforce_plan_editable"();
CREATE TRIGGER "project_task_dependencies_plan_edit" BEFORE INSERT OR DELETE ON "project_task_dependencies" FOR EACH ROW EXECUTE FUNCTION "enforce_plan_editable"();

-- A task is given to someone on THIS project's team (its manager or a member) who can still sign in.
CREATE FUNCTION "enforce_task_assignee"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who_state text;
BEGIN
  IF NEW."assignee_id" IS NULL THEN RETURN NEW; END IF;
  SELECT "state" INTO who_state FROM "users" WHERE "id" = NEW."assignee_id" AND "company_id" = NEW."company_id";
  IF who_state IS NULL OR who_state = 'disabled' THEN
    RAISE EXCEPTION 'assignee_disabled' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "projects" WHERE "id" = NEW."project_id" AND "company_id" = NEW."company_id" AND "manager_id" = NEW."assignee_id")
     AND NOT EXISTS (SELECT 1 FROM "project_members" WHERE "project_id" = NEW."project_id" AND "user_id" = NEW."assignee_id") THEN
    RAISE EXCEPTION 'assignee_not_on_team' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "project_tasks_assignee_rule" BEFORE INSERT OR UPDATE OF "assignee_id" ON "project_tasks" FOR EACH ROW EXECUTE FUNCTION "enforce_task_assignee"();
ALTER FUNCTION "enforce_task_assignee"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_task_assignee"() FROM PUBLIC;

-- A dependency never makes a cycle (A needs B needs A), and a task needs at most ten others.
CREATE FUNCTION "enforce_task_dependency"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM "project_task_dependencies" WHERE "task_id" = NEW."task_id") >= 10 THEN
    RAISE EXCEPTION 'too_many_dependencies' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    WITH RECURSIVE walk("id") AS (
      SELECT NEW."depends_on_id"
      UNION
      SELECT d."depends_on_id" FROM "project_task_dependencies" d JOIN walk w ON d."task_id" = w."id"
    )
    SELECT 1 FROM walk WHERE "id" = NEW."task_id"
  ) THEN
    RAISE EXCEPTION 'dependency_cycle' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "project_task_dependencies_rule" BEFORE INSERT ON "project_task_dependencies" FOR EACH ROW EXECUTE FUNCTION "enforce_task_dependency"();
ALTER FUNCTION "enforce_task_dependency"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_task_dependency"() FROM PUBLIC;

-- A published version is history: nobody edits or deletes it, not even the administrator's role.
CREATE FUNCTION "forbid_plan_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'plan_version_immutable' USING ERRCODE = '23514';
END
$$;
CREATE TRIGGER "project_plan_versions_immutable" BEFORE UPDATE OR DELETE ON "project_plan_versions" FOR EACH ROW EXECUTE FUNCTION "forbid_plan_version_change"();

-- =====================================================================================================================
-- Row-level security: only a signed-in member of the company sees or changes its rows. NO policy for the platform administrator, the
-- sign-in lookups or maintenance.
-- =====================================================================================================================
ALTER TABLE "project_task_dependencies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_plan_versions"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_task_dependencies" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_plan_versions"     FORCE ROW LEVEL SECURITY;

CREATE POLICY "project_modules_tenant_update" ON "project_modules" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_modules_tenant_delete" ON "project_modules" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_tasks_tenant_update" ON "project_tasks" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_tasks_tenant_delete" ON "project_tasks" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "project_task_dependencies_tenant_select" ON "project_task_dependencies" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_task_dependencies_tenant_insert" ON "project_task_dependencies" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_task_dependencies_tenant_delete" ON "project_task_dependencies" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

CREATE POLICY "project_plan_versions_tenant_select" ON "project_plan_versions" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_plan_versions_tenant_insert" ON "project_plan_versions" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

-- =====================================================================================================================
-- Least privilege: the plan can now be edited (and, while a draft, emptied); dependencies are added and removed; versions are only added.
-- =====================================================================================================================
GRANT UPDATE, DELETE ON "project_modules", "project_tasks" TO "codr_app";
GRANT SELECT, INSERT, DELETE ON "project_task_dependencies" TO "codr_app";
GRANT SELECT, INSERT ON "project_plan_versions" TO "codr_app";
