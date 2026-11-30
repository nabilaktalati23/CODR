-- ROLLBACK of prisma/migrations/20261112100000_global_email_uniqueness (UA-3). It is NOT a Prisma migration (Prisma never runs this folder): a person
-- runs it, as the ADMIN role, only when the migration has to be undone:
--
--   1. take a backup first:        pg_dump -Fc -f <somewhere outside the repository> <database>
--   2. run this script:            psql -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261112100000_global_email_uniqueness.down.sql <database>   (it is one transaction: BEGIN … COMMIT)
--
-- The migration never changed `users`, `platform_admins`, sessions, invitations or the audit log, so NOTHING is lost: every account, session and
-- address stays exactly as it is. Afterwards the database is as it was before UA-3 (only each table's own unique index stops a duplicate), and the
-- application keeps working (its error mapping accepts both «users_email_key» and «email_unavailable»). The script can be run twice safely.

BEGIN;

LOCK TABLE "users", "platform_admins" IN SHARE ROW EXCLUSIVE MODE;

DROP TRIGGER IF EXISTS "users_email_claim_ins"      ON "users";
DROP TRIGGER IF EXISTS "users_email_claim_upd"      ON "users";
DROP TRIGGER IF EXISTS "users_email_claim_del"      ON "users";
DROP TRIGGER IF EXISTS "users_email_release_all"    ON "users";
DROP TRIGGER IF EXISTS "admins_email_claim_ins"     ON "platform_admins";
DROP TRIGGER IF EXISTS "admins_email_claim_upd"     ON "platform_admins";
DROP TRIGGER IF EXISTS "admins_email_claim_del"     ON "platform_admins";
DROP TRIGGER IF EXISTS "admins_email_release_all"   ON "platform_admins";

DROP FUNCTION IF EXISTS "account_email_claim"();
DROP FUNCTION IF EXISTS "account_email_release_all"();
DROP TABLE    IF EXISTS "account_emails";
DROP TYPE     IF EXISTS "account_kind";

-- forget the migration, so `prisma migrate deploy` would apply it again when the time comes (a database without Prisma's table is left alone)
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public."_prisma_migrations" WHERE "migration_name" = '20261112100000_global_email_uniqueness';
  END IF;
END
$$;

COMMIT;
