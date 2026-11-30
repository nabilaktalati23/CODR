-- RV-01a: RELEASES — a numbered, frozen version of a project (v1.0, v1.1 …). Decisions confirmed by the owner (docs/RELEASE_PLAN.md §4):
--   * the snapshot keeps titles, dates, requirements and file NAMES only (never file content);
--   * numbering is automatic and gapless (v1.0, v1.1 …) and a PUBLISHED release can never be changed or deleted;
--   * only the project's own manager publishes; the project must be ACTIVE (readiness itself is checked by the API from the live data — D-40).
--
-- A release starts as a DRAFT (title and notes, no number, no snapshot) and becomes PUBLISHED in ONE update that fixes the number, who and
-- when, and the snapshot. After that the database refuses every UPDATE and DELETE of the row, whatever the application does.

-- CreateEnum
CREATE TYPE "release_state" AS ENUM ('draft', 'published');

-- CreateTable
CREATE TABLE "releases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "state" "release_state" NOT NULL DEFAULT 'draft',
    "minor" INTEGER,
    "title" VARCHAR(200) NOT NULL,
    "notes" VARCHAR(4000),
    "snapshot" JSONB,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "releases_project_id_minor_key" ON "releases"("project_id", "minor");
CREATE INDEX "releases_company_id_project_id_idx" ON "releases"("company_id", "project_id");
-- one draft at a time per project
CREATE UNIQUE INDEX "releases_one_draft_per_project" ON "releases"("project_id") WHERE "state" = 'draft';

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "releases" ADD CONSTRAINT "releases_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "releases" ADD CONSTRAINT "releases_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "releases" ADD CONSTRAINT "releases_company_id_published_by_id_fkey" FOREIGN KEY ("company_id", "published_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "releases" ADD CONSTRAINT "releases_title" CHECK (char_length(btrim("title")) BETWEEN 1 AND 200);
ALTER TABLE "releases" ADD CONSTRAINT "releases_minor_range" CHECK ("minor" IS NULL OR "minor" BETWEEN 0 AND 999);
-- published  <=>  number, snapshot, who and when are all there (and none of them is there for a draft)
ALTER TABLE "releases" ADD CONSTRAINT "releases_published_shape" CHECK (
  ("state" = 'draft' AND "minor" IS NULL AND "snapshot" IS NULL AND "published_by_id" IS NULL AND "published_at" IS NULL)
  OR
  ("state" = 'published' AND "minor" IS NOT NULL AND "snapshot" IS NOT NULL AND "published_by_id" IS NOT NULL AND "published_at" IS NOT NULL)
);
ALTER TABLE "releases" ADD CONSTRAINT "releases_snapshot_object" CHECK ("snapshot" IS NULL OR (jsonb_typeof("snapshot") = 'object' AND octet_length("snapshot"::text) <= 1000000));

CREATE FUNCTION "enforce_release_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  project_state text;
  project_manager uuid;
  next_minor integer;
BEGIN
  -- a published release is frozen: no change, no deletion — the only way forward is a newer release
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."state" = 'published' THEN
    RAISE EXCEPTION 'release_immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'UPDATE' AND (NEW."project_id" <> OLD."project_id" OR NEW."company_id" <> OLD."company_id" OR NEW."created_by_id" <> OLD."created_by_id") THEN
    RAISE EXCEPTION 'release_moved' USING ERRCODE = '23514';
  END IF;

  -- the project row is locked, so two simultaneous publications queue up and never get the same number
  SELECT "status"::text, "manager_id" INTO project_state, project_manager FROM "projects" WHERE "id" = NEW."project_id" AND "company_id" = NEW."company_id" FOR NO KEY UPDATE;
  IF project_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'release_closed' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' AND NEW."state" <> 'draft' THEN
    RAISE EXCEPTION 'release_must_start_as_draft' USING ERRCODE = '23514';
  END IF;

  IF NEW."state" = 'published' THEN
    -- only the project's own manager publishes
    IF NEW."published_by_id" IS DISTINCT FROM project_manager THEN
      RAISE EXCEPTION 'not_project_manager' USING ERRCODE = '23514';
    END IF;
    -- the number is given here, never by the application: v1.0, v1.1, v1.2 … without gaps
    SELECT COALESCE(MAX("minor") + 1, 0) INTO next_minor FROM "releases" WHERE "project_id" = NEW."project_id";
    NEW."minor" := next_minor;
  END IF;
  NEW."updated_at" := CURRENT_TIMESTAMP;
  RETURN NEW;
END
$$;
CREATE TRIGGER "releases_rules" BEFORE INSERT OR UPDATE OR DELETE ON "releases" FOR EACH ROW EXECUTE FUNCTION "enforce_release_rules"();
ALTER FUNCTION "enforce_release_rules"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_release_rules"() FROM PUBLIC;

-- =====================================================================================================================
-- Row-level security: only a signed-in member of the company sees or changes its rows.
-- =====================================================================================================================
ALTER TABLE "releases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "releases" FORCE ROW LEVEL SECURITY;

CREATE POLICY "releases_tenant_select" ON "releases" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "releases_tenant_insert" ON "releases" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "releases_tenant_update" ON "releases" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "releases_tenant_delete" ON "releases" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON "releases" TO "codr_app";
