-- PR-07/PR-09: a project's PLAN — modules and the tasks inside them — where a Blueprint is copied to.
-- Defaults applied pending the owner's confirmation: docs/decisions.md D-21 (the Blueprint catalogue is fixed system content in code, so
-- it has NO table: the source can never be changed by a company), D-22 (a Blueprint is applied only to a DRAFT project with an EMPTY
-- plan), D-23 (task fields: priority, area, acceptance criteria).
--
-- Same tenant isolation as the project tables: company_id on every row, COMPOSITE foreign keys (a task can never point at another
-- company's project, nor at a module of ANOTHER project of its own company), row-level security for a signed-in member of that company
-- only. Least privilege for now: rows are only read and inserted (the editor of PR-10…12 will add UPDATE / DELETE in its own migration).

-- CreateEnum
CREATE TYPE "task_priority" AS ENUM ('low', 'medium', 'high');

-- CreateTable
CREATE TABLE "project_modules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "position" INTEGER NOT NULL,
    "source_key" VARCHAR(80),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "priority" "task_priority" NOT NULL DEFAULT 'medium',
    "area" VARCHAR(2) NOT NULL,
    "acceptance_criteria" VARCHAR(2000),
    "position" INTEGER NOT NULL,
    "source_key" VARCHAR(80),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_modules_project_id_position_idx" ON "project_modules"("project_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "project_modules_company_id_id_key" ON "project_modules"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_modules_company_id_project_id_id_key" ON "project_modules"("company_id", "project_id", "id");

-- CreateIndex
CREATE INDEX "project_tasks_module_id_position_idx" ON "project_tasks"("module_id", "position");

-- CreateIndex
CREATE INDEX "project_tasks_project_id_idx" ON "project_tasks"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_tasks_company_id_id_key" ON "project_tasks"("company_id", "id");

-- AddForeignKey
ALTER TABLE "project_modules" ADD CONSTRAINT "project_modules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_modules" ADD CONSTRAINT "project_modules_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_company_id_project_id_module_id_fkey" FOREIGN KEY ("company_id", "project_id", "module_id") REFERENCES "project_modules"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "project_modules" ADD CONSTRAINT "project_modules_name_length"  CHECK (char_length(btrim("name")) BETWEEN 1 AND 120);
ALTER TABLE "project_modules" ADD CONSTRAINT "project_modules_position"     CHECK ("position" >= 0);
ALTER TABLE "project_tasks"   ADD CONSTRAINT "project_tasks_title_length"   CHECK (char_length(btrim("title")) BETWEEN 1 AND 200);
ALTER TABLE "project_tasks"   ADD CONSTRAINT "project_tasks_area"           CHECK ("area" IN ('fe', 'be', 'db', 'ts'));
ALTER TABLE "project_tasks"   ADD CONSTRAINT "project_tasks_position"       CHECK ("position" >= 0);

CREATE TRIGGER "project_modules_company_immutable" BEFORE UPDATE OF "company_id" ON "project_modules" FOR EACH ROW EXECUTE FUNCTION "forbid_company_change"();
CREATE TRIGGER "project_tasks_company_immutable"   BEFORE UPDATE OF "company_id" ON "project_tasks"   FOR EACH ROW EXECUTE FUNCTION "forbid_company_change"();

-- A plan can only grow while its project is a DRAFT: never after the plan was published, never in the archive.
CREATE FUNCTION "enforce_plan_editable"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p record;
BEGIN
  SELECT "status", "published_at" INTO p FROM "projects" WHERE "id" = NEW."project_id" AND "company_id" = NEW."company_id";
  IF NOT FOUND OR p."status" <> 'draft' OR p."published_at" IS NOT NULL THEN
    RAISE EXCEPTION 'plan_locked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "project_modules_plan_editable" BEFORE INSERT ON "project_modules" FOR EACH ROW EXECUTE FUNCTION "enforce_plan_editable"();
CREATE TRIGGER "project_tasks_plan_editable"   BEFORE INSERT ON "project_tasks"   FOR EACH ROW EXECUTE FUNCTION "enforce_plan_editable"();
ALTER FUNCTION "enforce_plan_editable"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_plan_editable"() FROM PUBLIC;

-- =====================================================================================================================
-- Row-level security: only a signed-in member of the company sees or adds its rows. NO policy for the platform administrator, the
-- sign-in lookups or maintenance.
-- =====================================================================================================================
ALTER TABLE "project_modules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_tasks"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_modules" FORCE ROW LEVEL SECURITY;
ALTER TABLE "project_tasks"   FORCE ROW LEVEL SECURITY;

CREATE POLICY "project_modules_tenant_select" ON "project_modules" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_modules_tenant_insert" ON "project_modules" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_tasks_tenant_select" ON "project_tasks" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "project_tasks_tenant_insert" ON "project_tasks" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

GRANT SELECT, INSERT ON "project_modules", "project_tasks" TO "codr_app";
