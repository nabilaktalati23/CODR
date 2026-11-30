-- PR-15/PR-16 + the first part of the task engine (TA-01, TA-05): where a task of a PUBLISHED plan stands, and the only moves between those places.
-- Defaults applied pending the owner's confirmation: docs/decisions.md D-28 (the four states and who may make each move), D-29 (the board is
-- open only on an ACTIVE project; a task cannot start before what it depends on is done), D-30 / D-31 (hub tabs, Kanban on phones).
--
-- The database keeps the rules by itself, whatever the API does: only five moves exist, nothing reaches «done» except from «in_review»
-- with an approver and a time, sending a task back needs a reason, nothing moves on a project that is not active, and a task cannot
-- start while something it depends on is not done. WHO may make a move (the assignee, the manager) is the API's job, with tests.

-- CreateEnum
CREATE TYPE "task_status" AS ENUM ('todo', 'in_progress', 'in_review', 'done');

-- AlterTable
ALTER TABLE "project_tasks" ADD COLUMN     "approved_at" TIMESTAMPTZ(3),
ADD COLUMN     "approved_by_id" UUID,
ADD COLUMN     "returned_reason" VARCHAR(500),
ADD COLUMN     "status" "task_status" NOT NULL DEFAULT 'todo',
ADD COLUMN     "status_changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "project_tasks_project_id_status_idx" ON "project_tasks"("project_id", "status");

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_company_id_approved_by_id_fkey" FOREIGN KEY ("company_id", "approved_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================================================
-- Rules the database keeps by itself
-- =====================================================================================================================
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_done_is_approved" CHECK (("status" = 'done') = ("approved_at" IS NOT NULL AND "approved_by_id" IS NOT NULL));
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_approval_pair"    CHECK (("approved_at" IS NULL) = ("approved_by_id" IS NULL));
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_returned_reason"  CHECK ("returned_reason" IS NULL OR char_length(btrim("returned_reason")) BETWEEN 1 AND 500);

CREATE FUNCTION "enforce_task_status"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  project_state text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- a task is born «todo», never approved
    IF NEW."status" <> 'todo' OR NEW."approved_at" IS NOT NULL OR NEW."returned_reason" IS NOT NULL THEN
      RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."status" = OLD."status" THEN RETURN NEW; END IF;

  SELECT "status"::text INTO project_state FROM "projects" WHERE "id" = NEW."project_id" AND "company_id" = NEW."company_id";
  IF project_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'board_closed' USING ERRCODE = '23514';
  END IF;

  IF NOT ((OLD."status" = 'todo'        AND NEW."status" = 'in_progress')
       OR (OLD."status" = 'in_progress' AND NEW."status" IN ('todo', 'in_review'))
       OR (OLD."status" = 'in_review'   AND NEW."status" IN ('done', 'in_progress'))) THEN
    RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '23514';
  END IF;

  IF OLD."status" = 'in_review' AND NEW."status" = 'in_progress' AND NEW."returned_reason" IS NULL THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '23514';
  END IF;

  IF OLD."status" = 'todo' AND NEW."status" = 'in_progress' AND EXISTS (
    SELECT 1 FROM "project_task_dependencies" d JOIN "project_tasks" needed ON needed."id" = d."depends_on_id"
     WHERE d."task_id" = NEW."id" AND needed."status" <> 'done'
  ) THEN
    RAISE EXCEPTION 'dependency_not_done' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "project_tasks_status_rule" BEFORE INSERT OR UPDATE OF "status" ON "project_tasks" FOR EACH ROW EXECUTE FUNCTION "enforce_task_status"();
ALTER FUNCTION "enforce_task_status"() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION "enforce_task_status"() FROM PUBLIC;
