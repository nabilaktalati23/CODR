-- ST-07 / ST-08: the DELIVERY CHECKLIST of a project (what must exist before it can be delivered).
-- Default applied pending the owner's confirmation: docs/decisions.md D-40.
--
-- A row is one requirement («a test report exists», «the handover document is written»…), optionally tied to one module of the project. A manager
-- ticks it BY HAND; nothing here proves the real thing exists. Readiness itself is never stored: it is computed from these rows and the tasks.
-- The rules below hold whatever the application does: only while the project is ACTIVE, at most 60 items per project, a tick always names who
-- and when (and an untick clears both), a module can only be a module of the SAME project (composite key), and company isolation (RLS).

-- CreateEnum
CREATE TYPE "checklist_kind" AS ENUM ('test', 'document', 'file', 'other');

-- CreateTable
CREATE TABLE "delivery_checklist_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "module_id" UUID,
    "kind" "checklist_kind" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "done_by_id" UUID,
    "done_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_checklist_items_project_id_created_at_idx" ON "delivery_checklist_items"("project_id", "created_at");

-- AddForeignKey
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_company_id_project_id_module_id_fkey" FOREIGN KEY ("company_id", "project_id", "module_id") REFERENCES "project_modules"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_company_id_done_by_id_fkey" FOREIGN KEY ("company_id", "done_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_title" CHECK (char_length(btrim("title")) BETWEEN 1 AND 200);
-- ticked  <=>  who and when are known
ALTER TABLE "delivery_checklist_items" ADD CONSTRAINT "delivery_checklist_items_done_shape" CHECK ("done" = ("done_by_id" IS NOT NULL AND "done_at" IS NOT NULL) AND ("done" OR ("done_by_id" IS NULL AND "done_at" IS NULL)));

-- Add, change, tick or remove only while the project is ACTIVE; at most 60 items per project.
CREATE FUNCTION "enforce_checklist_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  project_state text;
  pid uuid;
  cid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    pid := OLD."project_id"; cid := OLD."company_id";
  ELSE
    pid := NEW."project_id"; cid := NEW."company_id";
  END IF;
  -- locking the project row makes two simultaneous additions queue up, so the limit below cannot be passed by a race
  SELECT "status"::text INTO project_state FROM "projects" WHERE "id" = pid AND "company_id" = cid FOR NO KEY UPDATE;
  IF project_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'checklist_closed' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM "delivery_checklist_items" WHERE "project_id" = pid) >= 60 THEN
    RAISE EXCEPTION 'too_many_items' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."project_id" <> OLD."project_id" OR NEW."company_id" <> OLD."company_id") THEN
    RAISE EXCEPTION 'checklist_item_moved' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "delivery_checklist_items_rules" BEFORE INSERT OR UPDATE OR DELETE ON "delivery_checklist_items" FOR EACH ROW EXECUTE FUNCTION "enforce_checklist_rules"();
ALTER FUNCTION "enforce_checklist_rules"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_checklist_rules"() FROM PUBLIC;

-- =====================================================================================================================
-- Row-level security: only a signed-in member of the company sees or changes its rows.
-- =====================================================================================================================
ALTER TABLE "delivery_checklist_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "delivery_checklist_items" FORCE ROW LEVEL SECURITY;

CREATE POLICY "delivery_checklist_items_tenant_select" ON "delivery_checklist_items" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "delivery_checklist_items_tenant_insert" ON "delivery_checklist_items" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "delivery_checklist_items_tenant_update" ON "delivery_checklist_items" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "delivery_checklist_items_tenant_delete" ON "delivery_checklist_items" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON "delivery_checklist_items" TO "codr_app";
