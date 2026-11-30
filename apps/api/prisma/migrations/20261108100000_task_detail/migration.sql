-- TA-06 … TA-11: a task's TIMELINE (status moves, comments, files added / removed) and its ATTACHMENTS.
-- Defaults applied pending the owner's confirmation: docs/decisions.md D-32 … D-36.
--
-- The timeline is history: rows are only added, never edited or deleted — not even by the administrator's role. Comments and files can only
-- be added (and files removed) while the project is ACTIVE, a task holds at most ten files, and a file is checked once more here (size, name,
-- type list) whatever the application did. Files live in the database so the same company isolation protects them: company_id on every
-- row, composite foreign keys (an event or a file can never name a task of another project or company), row-level security for a signed-in
-- member of that company only.

-- CreateEnum
CREATE TYPE "task_event_kind" AS ENUM ('status', 'comment', 'attachment');

-- CreateTable
CREATE TABLE "task_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "kind" "task_event_kind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "body" VARCHAR(2000),
    "from_status" "task_status",
    "to_status" "task_status",
    "file_name" VARCHAR(200),
    "file_added" BOOLEAN,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_events_task_id_created_at_idx" ON "task_events"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "task_events_company_id_project_id_idx" ON "task_events"("company_id", "project_id");

-- CreateIndex
CREATE INDEX "task_attachments_task_id_created_at_idx" ON "task_attachments"("task_id", "created_at");

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_company_id_project_id_task_id_fkey" FOREIGN KEY ("company_id", "project_id", "task_id") REFERENCES "project_tasks"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_company_id_actor_id_fkey" FOREIGN KEY ("company_id", "actor_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_company_id_project_id_task_id_fkey" FOREIGN KEY ("company_id", "project_id", "task_id") REFERENCES "project_tasks"("company_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_company_id_uploaded_by_id_fkey" FOREIGN KEY ("company_id", "uploaded_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_status_shape"  CHECK (("kind" = 'status') = ("from_status" IS NOT NULL AND "to_status" IS NOT NULL));
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_comment_body"  CHECK ("kind" <> 'comment' OR ("body" IS NOT NULL AND char_length(btrim("body")) BETWEEN 1 AND 2000));
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_file_shape"    CHECK (("kind" = 'attachment') = ("file_name" IS NOT NULL AND "file_added" IS NOT NULL));

ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_size"      CHECK ("size_bytes" BETWEEN 1 AND 5242880 AND octet_length("data") = "size_bytes");
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_name"      CHECK (btrim("file_name") <> '' AND "file_name" !~ '[/\\]' AND "file_name" !~ '[[:cntrl:]]');
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_type"      CHECK ("content_type" IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json'));
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_sha256"    CHECK ("sha256" ~ '^[0-9a-f]{64}$');

-- Comments, files and their removal only while the board is open (the project is ACTIVE); a task holds at most ten files.
CREATE FUNCTION "enforce_task_activity"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  project_state text;
  pid uuid;
  cid uuid;
  tid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    pid := OLD."project_id"; cid := OLD."company_id"; tid := OLD."task_id";
  ELSE
    pid := NEW."project_id"; cid := NEW."company_id"; tid := NEW."task_id";
    IF TG_TABLE_NAME = 'task_events' THEN
      IF NEW."kind" = 'status' THEN RETURN NEW; END IF; -- moves are guarded by the status rule itself
    END IF;
  END IF;
  SELECT "status"::text INTO project_state FROM "projects" WHERE "id" = pid AND "company_id" = cid;
  IF project_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'board_closed' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'task_attachments' AND (SELECT count(*) FROM "task_attachments" WHERE "task_id" = tid) >= 10 THEN
    RAISE EXCEPTION 'too_many_attachments' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "task_events_activity_rule"      BEFORE INSERT ON "task_events"      FOR EACH ROW EXECUTE FUNCTION "enforce_task_activity"();
CREATE TRIGGER "task_attachments_activity_rule" BEFORE INSERT OR DELETE ON "task_attachments" FOR EACH ROW EXECUTE FUNCTION "enforce_task_activity"();
ALTER FUNCTION "enforce_task_activity"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_task_activity"() FROM PUBLIC;

-- The timeline is history.
CREATE FUNCTION "forbid_task_event_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'task_event_immutable' USING ERRCODE = '23514';
END
$$;
CREATE TRIGGER "task_events_immutable" BEFORE UPDATE OR DELETE ON "task_events" FOR EACH ROW EXECUTE FUNCTION "forbid_task_event_change"();

-- =====================================================================================================================
-- Row-level security: only a signed-in member of the company sees or changes its rows. NO policy for the platform administrator, the
-- sign-in lookups or maintenance.
-- =====================================================================================================================
ALTER TABLE "task_events"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_events"      FORCE ROW LEVEL SECURITY;
ALTER TABLE "task_attachments" FORCE ROW LEVEL SECURITY;

CREATE POLICY "task_events_tenant_select" ON "task_events" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "task_events_tenant_insert" ON "task_events" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "task_attachments_tenant_select" ON "task_attachments" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "task_attachments_tenant_insert" ON "task_attachments" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "task_attachments_tenant_delete" ON "task_attachments" FOR DELETE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

-- =====================================================================================================================
-- Least privilege: the timeline is only read and added to; a file can also be removed (while the board is open).
-- =====================================================================================================================
GRANT SELECT, INSERT ON "task_events" TO "codr_app";
GRANT SELECT, INSERT, DELETE ON "task_attachments" TO "codr_app";
