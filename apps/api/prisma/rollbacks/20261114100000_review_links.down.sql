-- ROLLBACK of prisma/migrations/20261114100000_review_links (RC-1, Client Review Link). It is NOT a Prisma migration (Prisma never runs this folder): a person runs it,
-- as the ADMIN role, only when the migration has to be undone:
--
--   1. take a backup first:        pg_dump -Fc -f <somewhere outside the repository> <database>
--   2. run this script:            psql -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261114100000_review_links.down.sql <database>   (it is one transaction: BEGIN … COMMIT)
--
-- WHAT IS LOST: the table `review_links` with EVERY link and every client decision in it (name, decision, comment, time). That is the whole point of undoing the
-- feature, so the backup comes first. NOTHING else is touched: companies, users, projects, releases (their rows and snapshots), sessions, invitations and the audit log
-- stay exactly as they are. The audit entries `review_link.decided` that decisions wrote are history in an append-only table and STAY (they hold no name and no comment).
-- Afterwards the database is as it was before RC-1. The script can be run twice safely. Revert the code (schema.prisma, the API) in the same step, or the application
-- will look for a table that is gone.

BEGIN;

-- the table first: it takes its trigger, policies, indexes, constraints and privileges with it
DROP TABLE    IF EXISTS "review_links";
DROP FUNCTION IF EXISTS "review_link_open"(bytea);
DROP FUNCTION IF EXISTS "review_link_decide"(bytea, "review_decision", text, text);
DROP FUNCTION IF EXISTS "enforce_review_link_rules"();
DROP TYPE     IF EXISTS "review_decision";
-- the index that only existed to be the target of the composite foreign key
DROP INDEX    IF EXISTS "releases_company_id_id_key";

-- forget the migration, so `prisma migrate deploy` would apply it again when the time comes (a database without Prisma's table is left alone)
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public."_prisma_migrations" WHERE "migration_name" = '20261114100000_review_links';
  END IF;
END
$$;

COMMIT;
