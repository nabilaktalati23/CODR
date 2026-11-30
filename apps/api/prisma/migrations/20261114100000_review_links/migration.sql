-- RC-1: CLIENT REVIEW LINK (docs/CLIENT_REVIEW_PLAN.md; owner decisions D-06, D-07 and RC-D1…RC-D9). A scoped, expiring link lets ONE external client (no account)
-- read ONE published release and record ONE decision on it. This migration only ADDS: one index on `releases`, one enum, one table, one trigger function and two
-- functions for the public page. Nothing existing is changed or moved. Rollback: prisma/rollbacks/20261114100000_review_links.down.sql.
--
--   * Only the SHA-256 of the 256-bit token is stored (never the token). There is NO column for an IP address (D-07).
--   * ONE table: the client's decision lives on the same row as the link. The application role can NOT write it: column-level grants give `codr_app` INSERT on the
--     creation columns and UPDATE on `revoked_at` / `revoked_by_id` only. The decision is written by `review_link_decide`, which reads the DATABASE clock itself.
--   * The public page has NO table policy at all. It reaches the row through two narrow SECURITY DEFINER functions that take nothing but the token hash (no company,
--     project, release id and NO time parameter): the company, project and release are derived from the row the hash matches. These functions bypass row-level
--     security BY DESIGN (their owner is the migration role), so they are pinned down hard: a fixed `search_path = pg_catalog, public, pg_temp` (pg_temp LAST,
--     otherwise PostgreSQL looks in the session's temporary schema first), every object schema-qualified, no dynamic SQL, REVOKE from PUBLIC and EXECUTE for
--     `codr_app` only. The older SECURITY DEFINER functions are out of this task and are not touched.
--   * One open link per release and one decision per release are kept by partial unique indexes, whatever the application does.

-- ---- 0. the target of the composite foreign key (company + release), like `users(company_id, id)` and `projects(company_id, id)` already are. No effect on data. ----
CREATE UNIQUE INDEX "releases_company_id_id_key" ON "releases"("company_id", "id");

-- ---- 1. the client's decision ----
CREATE TYPE "review_decision" AS ENUM ('approved', 'revision_requested', 'rejected');

-- ---- 2. the table ----
CREATE TABLE "review_links" (
    "id"             UUID              NOT NULL DEFAULT gen_random_uuid(),
    "company_id"     UUID              NOT NULL,
    "project_id"     UUID              NOT NULL,
    "release_id"     UUID              NOT NULL,
    "token_hash"     BYTEA             NOT NULL,
    "created_by_id"  UUID              NOT NULL,
    "created_at"     TIMESTAMPTZ(3)    NOT NULL DEFAULT now(),
    "expires_at"     TIMESTAMPTZ(3)    NOT NULL,
    "revoked_at"     TIMESTAMPTZ(3),
    "revoked_by_id"  UUID,
    "decision"       "review_decision",
    "decided_at"     TIMESTAMPTZ(3),
    "client_name"    VARCHAR(120),
    "client_comment" VARCHAR(2000),

    CONSTRAINT "review_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "review_links_token_hash_key" ON "review_links"("token_hash");
CREATE INDEX "review_links_company_id_release_id_idx" ON "review_links"("company_id", "release_id");
-- ONE open link per release (RC-D1): creating a new one revokes the old one in the same transaction, and this index is the safety net if the application ever forgets
CREATE UNIQUE INDEX "review_links_one_open_per_release" ON "review_links"("release_id") WHERE "decided_at" IS NULL AND "revoked_at" IS NULL;
-- ONE decision per release (RC-D2)
CREATE UNIQUE INDEX "review_links_one_decision_per_release" ON "review_links"("release_id") WHERE "decided_at" IS NOT NULL;

ALTER TABLE "review_links" ADD CONSTRAINT "review_links_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_company_id_project_id_fkey" FOREIGN KEY ("company_id", "project_id") REFERENCES "projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_company_id_release_id_fkey" FOREIGN KEY ("company_id", "release_id") REFERENCES "releases"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_company_id_revoked_by_id_fkey" FOREIGN KEY ("company_id", "revoked_by_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- 3. rules the database keeps by itself ----
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_token_hash_length" CHECK (octet_length("token_hash") = 32);
-- after creation, and at most 30 days (D-06). It is relative to `created_at` (the database's own clock), so a link that has already expired can still be a fixture.
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_expiry_window" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + interval '30 days');
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_revoked_pair" CHECK (("revoked_at" IS NULL) = ("revoked_by_id" IS NULL));
-- the decision, its time and the client's name come together or not at all; a comment exists only with a decision
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_decision_shape" CHECK (
  ("decision" IS NULL AND "decided_at" IS NULL AND "client_name" IS NULL AND "client_comment" IS NULL)
  OR
  ("decision" IS NOT NULL AND "decided_at" IS NOT NULL AND "client_name" IS NOT NULL)
);
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_client_name" CHECK ("client_name" IS NULL OR char_length(btrim("client_name")) BETWEEN 1 AND 120);
-- a link is either revoked or decided, never both (RC-D1/RC-D2: a revoked or decided link is finished)
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_revoked_or_decided" CHECK (NOT ("revoked_at" IS NOT NULL AND "decided_at" IS NOT NULL));

-- ---- 4. the cross-row rules, kept by the database (like `enforce_release_rules`). The trigger runs with the rights of its owner (the migration role) to see every row
-- ---- whatever the caller's scope is; fixed search_path with pg_temp last, every name schema-qualified, no dynamic SQL. Messages are stable: the API maps them. ----
CREATE FUNCTION "enforce_review_link_rules"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_release_state text;
  v_release_project uuid;
  v_project_state text;
  v_manager uuid;
  v_role text;
  v_user_state text;
  v_bound boolean;
BEGIN
  -- no row is ever DELETEd by anybody (the owner included): a link is revoked, or it keeps its decision as a record. TRUNCATE is not a row operation: it is an
  -- owner-only maintenance right that `codr_app` does not hold, exactly as for `releases` (only the append-only `audit_log` also guards TRUNCATE with a trigger).
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'review_link_delete_forbidden' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Who is asking? This trigger fires BEFORE the policy's WITH CHECK and sees every row (its owner bypasses row-level security), so its messages below could describe
    -- the rows of ANOTHER company. A caller that row-level security applies to (the application role) may therefore create a link only for the company its own context
    -- names: anything else gets, FIRST and before any other row is read, the very answer row-level security gives (42501, the same text), whatever the ids say. A missing
    -- context or a role that cannot be found is refused too (fail closed). The owner and the roles that bypass row-level security (fixtures, maintenance) are not asked.
    SELECT NOT (r."rolsuper" OR r."rolbypassrls") INTO v_bound FROM pg_catalog.pg_roles AS r WHERE r."rolname" = session_user;
    IF v_bound IS DISTINCT FROM false AND (public.app_scope() IS DISTINCT FROM 'tenant' OR NEW."company_id" IS DISTINCT FROM public.app_company_id()) THEN
      RAISE EXCEPTION 'new row violates row-level security policy for table "review_links"' USING ERRCODE = '42501';
    END IF;
    IF NEW."decision" IS NOT NULL OR NEW."decided_at" IS NOT NULL OR NEW."client_name" IS NOT NULL OR NEW."client_comment" IS NOT NULL OR NEW."revoked_at" IS NOT NULL OR NEW."revoked_by_id" IS NOT NULL THEN
      RAISE EXCEPTION 'review_link_new_must_be_open' USING ERRCODE = '23514';
    END IF;
    -- only a PUBLISHED release of this company and this project has a link
    SELECT r."state"::text, r."project_id" INTO v_release_state, v_release_project
      FROM public.releases AS r WHERE r."id" = NEW."release_id" AND r."company_id" = NEW."company_id";
    IF v_release_state IS DISTINCT FROM 'published' OR v_release_project IS DISTINCT FROM NEW."project_id" THEN
      RAISE EXCEPTION 'release_not_published' USING ERRCODE = '23514';
    END IF;
    -- only an ACTIVE project (the row is locked in share mode, so it cannot be archived while the link is being created)
    SELECT p."status"::text, p."manager_id" INTO v_project_state, v_manager
      FROM public.projects AS p WHERE p."id" = NEW."project_id" AND p."company_id" = NEW."company_id" FOR SHARE;
    IF v_project_state IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'release_closed' USING ERRCODE = '23514';
    END IF;
    -- one decision per release: a decided release gets no new link; a change goes through a later release
    IF EXISTS (SELECT 1 FROM public.review_links AS l WHERE l."release_id" = NEW."release_id" AND l."decided_at" IS NOT NULL) THEN
      RAISE EXCEPTION 'release_decided' USING ERRCODE = '23514';
    END IF;
    -- who: an active Owner of the company, or the project's own manager (RC-D9)
    SELECT u."role"::text, u."state"::text INTO v_role, v_user_state
      FROM public.users AS u WHERE u."id" = NEW."created_by_id" AND u."company_id" = NEW."company_id";
    IF v_user_state IS DISTINCT FROM 'active' OR (v_role IS DISTINCT FROM 'owner' AND NEW."created_by_id" IS DISTINCT FROM v_manager) THEN
      RAISE EXCEPTION 'review_link_creator_not_allowed' USING ERRCODE = '23514';
    END IF;
    -- (the expiry is NOT judged here on purpose: the CHECK is relative to created_at, and the decisive test happens when the link is opened or decided)
    RETURN NEW;
  END IF;

  -- UPDATE: a decided or revoked link is frozen as a whole
  IF OLD."decided_at" IS NOT NULL OR OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'review_link_immutable' USING ERRCODE = '23514';
  END IF;
  -- these never change, so there is no extension of a link (D-06)
  IF ROW(NEW."id", NEW."company_id", NEW."project_id", NEW."release_id", NEW."token_hash", NEW."created_by_id", NEW."created_at", NEW."expires_at")
     IS DISTINCT FROM ROW(OLD."id", OLD."company_id", OLD."project_id", OLD."release_id", OLD."token_hash", OLD."created_by_id", OLD."created_at", OLD."expires_at") THEN
    RAISE EXCEPTION 'review_link_immutable' USING ERRCODE = '23514';
  END IF;
  -- the only moves: open -> revoked, and open -> decided (before the link expires; the time itself is set by review_link_decide with the database clock)
  IF NEW."revoked_at" IS NOT NULL AND NEW."revoked_by_id" IS NOT NULL AND NEW."decision" IS NULL AND NEW."decided_at" IS NULL AND NEW."client_name" IS NULL AND NEW."client_comment" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."decided_at" IS NOT NULL AND NEW."revoked_at" IS NULL AND NEW."revoked_by_id" IS NULL THEN
    IF NEW."decided_at" >= OLD."expires_at" THEN
      RAISE EXCEPTION 'review_link_expired' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'review_link_transition_invalid' USING ERRCODE = '23514';
END
$$;
CREATE TRIGGER "review_links_rules" BEFORE INSERT OR UPDATE OR DELETE ON "review_links" FOR EACH ROW EXECUTE FUNCTION "enforce_review_link_rules"();

-- ---- 5. the two doors of the public page. They take NOTHING but the token hash (and the client's answer): no company, project or release id, no time. ----
-- review_link_open: ONE row with the least the page needs, or NO row, for any reason (unknown, expired, revoked, decided, frozen company, archived project).
CREATE FUNCTION "review_link_open"("p_token_hash" bytea)
RETURNS TABLE ("company_name" varchar, "company_language" public."language", "release_minor" integer, "release_published_at" timestamptz, "release_snapshot" jsonb, "link_expires_at" timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
BEGIN
  RETURN QUERY
  SELECT c."name", c."language", r."minor", r."published_at", r."snapshot", l."expires_at"
    FROM public.review_links AS l
    JOIN public.releases AS r ON r."id" = l."release_id" AND r."company_id" = l."company_id" AND r."project_id" = l."project_id"
    JOIN public.projects AS p ON p."id" = l."project_id" AND p."company_id" = l."company_id"
    JOIN public.companies AS c ON c."id" = l."company_id"
   WHERE l."token_hash" = p_token_hash
     AND l."decided_at" IS NULL AND l."revoked_at" IS NULL AND l."expires_at" > v_now
     AND r."state" = 'published'::public.release_state
     AND p."status" = 'active'::public.project_status
     AND c."status" = 'active'::public.company_status;
END
$$;

-- review_link_decide: ONE conditional UPDATE records the decision (the time is the database clock, read ONCE at the start), then the audit entry is written in
-- the same function, so decision and audit are one step. Two simultaneous answers: the row lock makes the second one re-test the condition and find the link decided.
-- It answers true once, false for every other case (the page shows the same «invalid link» for all of them). The name and comment are trimmed; an empty comment is none.
-- (`v_now` is cut to the millisecond, the precision of the columns: rounding up could make `decided_at` equal `expires_at`.)
CREATE FUNCTION "review_link_decide"("p_token_hash" bytea, "p_decision" public."review_decision", "p_name" text, "p_comment" text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  v_link uuid;
  v_company uuid;
  v_project uuid;
  v_minor integer;
BEGIN
  UPDATE public.review_links AS l
     SET "decision" = p_decision,
         "decided_at" = v_now,
         "client_name" = pg_catalog.btrim(p_name),
         "client_comment" = CASE WHEN pg_catalog.btrim(p_comment) = '' THEN NULL ELSE pg_catalog.btrim(p_comment) END
    FROM public.releases AS r, public.projects AS p, public.companies AS c
   WHERE l."token_hash" = p_token_hash
     AND l."decided_at" IS NULL AND l."revoked_at" IS NULL AND l."expires_at" > v_now
     AND r."id" = l."release_id" AND r."company_id" = l."company_id" AND r."state" = 'published'::public.release_state
     AND p."id" = l."project_id" AND p."company_id" = l."company_id" AND p."status" = 'active'::public.project_status
     AND c."id" = l."company_id" AND c."status" = 'active'::public.company_status
  RETURNING l."id", l."company_id", l."project_id", r."minor" INTO v_link, v_company, v_project, v_minor;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- no actor (the client has no account); the name and comment stay on the link row and are not copied here
  INSERT INTO public.audit_log ("actor_kind", "company_id", "action", "target_kind", "target_id", "details")
  VALUES ('system'::public.actor_kind, v_company, 'review_link.decided', 'project', v_project::text,
          pg_catalog.jsonb_build_object('decision', p_decision::text, 'release', v_minor, 'linkId', v_link::text));
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION "enforce_review_link_rules"(), "review_link_open"(bytea), "review_link_decide"(bytea, public."review_decision", text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "review_link_open"(bytea), "review_link_decide"(bytea, public."review_decision", text, text) TO "codr_app";

-- ---- 6. row-level security: ONLY a signed-in member of the company (scope tenant). NO `auth`, `platform` or `maintenance` policy and no DELETE policy: under the public
-- ---- page's context a direct SELECT sees nothing, and the table is reached through the two functions above only. THREE policies, no more. ----
ALTER TABLE "review_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "review_links" FORCE ROW LEVEL SECURITY;

CREATE POLICY "review_links_tenant_select" ON "review_links" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "review_links_tenant_insert" ON "review_links" FOR INSERT TO "codr_app"
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));
CREATE POLICY "review_links_tenant_update" ON "review_links" FOR UPDATE TO "codr_app"
  USING ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()))
  WITH CHECK ((SELECT app_scope()) = 'tenant' AND "company_id" = (SELECT app_company_id()));

-- ---- 7. privileges of the application role: the minimum, by COLUMN. No DELETE, TRUNCATE, REFERENCES or TRIGGER, and no table-wide INSERT or UPDATE. INSERT ... RETURNING
-- ---- needs SELECT. `id` and `created_at` take their database defaults (a column left out of an INSERT needs no privilege); the decision columns, `created_at`, `expires_at`
-- ---- after creation and `token_hash` after creation can never be written by the application. ----
REVOKE ALL ON TABLE "review_links" FROM PUBLIC, "codr_app";
GRANT SELECT ON "review_links" TO "codr_app";
GRANT INSERT ("company_id", "project_id", "release_id", "token_hash", "created_by_id", "expires_at") ON "review_links" TO "codr_app";
GRANT UPDATE ("revoked_at", "revoked_by_id") ON "review_links" TO "codr_app";
