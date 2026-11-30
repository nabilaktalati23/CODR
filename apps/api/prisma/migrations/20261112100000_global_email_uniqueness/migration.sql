-- UA-3: ONE e-mail = ONE account across `users` AND `platform_admins` (owner decisions of 2026-11-12).
-- Each table already has its own unique index; nothing could stop the same address living in both tables. This adds ONE arbiter: a registry
-- (`account_emails`) with PRIMARY KEY (email), kept in step by triggers. A single unique index is what guarantees it, so two transactions racing for
-- the same address (even one inserting a user and the other a platform administrator) cannot both win.
--
-- Nothing in `users`, `platform_admins`, sessions, invitations or the audit log is changed. Sessions keep working. A disabled account, or an
-- account of a frozen company, keeps its address reserved (it keeps its row). Rollback: prisma/rollbacks/20261112100000_global_email_uniqueness.down.sql.

-- ---- 0. no writer may slip in between the check, the back-fill and the triggers (released when this script ends) ----
LOCK TABLE "users", "platform_admins" IN SHARE ROW EXCLUSIVE MODE;

-- ---- 1. pre-flight: stop, changing nothing, if an address is already used by more than one account. The message carries a COUNT, never an address. ----
DO $$
DECLARE
  conflicts integer;
BEGIN
  SELECT count(*) INTO conflicts
    FROM (SELECT "email" FROM (SELECT "email" FROM "users" UNION ALL SELECT "email" FROM "platform_admins") AS everyone GROUP BY "email" HAVING count(*) > 1) AS repeated;
  IF conflicts > 0 THEN
    RAISE EXCEPTION 'global_email_uniqueness_preflight_failed: % e-mail address(es) are used by more than one account; resolve them first (nothing was changed)', conflicts;
  END IF;
END
$$;

-- ---- 2. the registry ----
CREATE TYPE "account_kind" AS ENUM ('user', 'platform_admin');

CREATE TABLE "account_emails" (
    "email"      VARCHAR(254)   NOT NULL,
    "kind"       "account_kind" NOT NULL,
    "account_id" UUID           NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "account_emails_pkey" PRIMARY KEY ("email"),
    CONSTRAINT "account_emails_account_key" UNIQUE ("kind", "account_id"),
    CONSTRAINT "account_emails_lowercase" CHECK ("email" = lower("email"))
);

-- ---- 3. the application role can neither read nor write it (the registry lists every address of every company): no privilege at all, and a
-- ---- policy that denies everything on top. Only the owner role (a superuser) and the SECURITY DEFINER functions below can touch it. ----
REVOKE ALL ON TABLE "account_emails" FROM PUBLIC, "codr_app";
ALTER TABLE "account_emails" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_emails" FORCE ROW LEVEL SECURITY;
CREATE POLICY "account_emails_no_app_access" ON "account_emails" FOR ALL TO "codr_app" USING (false) WITH CHECK (false);

-- ---- 4. back-fill from what exists (every state: disabled and frozen accounts keep their address) ----
INSERT INTO "account_emails" ("email", "kind", "account_id")
SELECT "email", 'user'::"account_kind", "id" FROM "users"
UNION ALL
SELECT "email", 'platform_admin'::"account_kind", "id" FROM "platform_admins";

-- ---- 5. keep it in step. They run with the rights of their owner (the admin role) and a FIXED search_path, like the other integrity triggers; they use no
-- ---- dynamic SQL, and the only argument is fixed by the trigger definition. A clash raises «email_unavailable» (SQLSTATE 23505) with NO address in the message
-- ---- or in the detail, and the whole statement (so the whole transaction step: a company with its Owner, an invitation) is rolled back. ----
CREATE FUNCTION "account_email_claim"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  who      public.account_kind := TG_ARGV[0]::public.account_kind;
  violated text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.account_emails WHERE kind = who AND account_id = OLD.id;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    UPDATE public.account_emails SET email = NEW.email WHERE kind = who AND account_id = NEW.id;
    IF FOUND THEN
      RETURN NEW;
    END IF; -- no registry row for this account (it should not happen): register it now, still enforcing uniqueness
  END IF;
  INSERT INTO public.account_emails (email, kind, account_id) VALUES (NEW.email, who, NEW.id);
  RETURN NEW;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
  IF violated = 'account_emails_pkey' THEN
    RAISE EXCEPTION 'email_unavailable' USING ERRCODE = '23505', CONSTRAINT = 'account_emails_pkey';
  END IF;
  RAISE;
END
$$;

-- an administrator's TRUNCATE skips row triggers: release the addresses of that kind too (the application role cannot TRUNCATE at all)
CREATE FUNCTION "account_email_release_all"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.account_emails WHERE kind = TG_ARGV[0]::public.account_kind;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION "account_email_claim"(), "account_email_release_all"() FROM PUBLIC;

CREATE TRIGGER "users_email_claim_ins" AFTER INSERT ON "users"
  FOR EACH ROW EXECUTE FUNCTION "account_email_claim"('user');
CREATE TRIGGER "users_email_claim_upd" AFTER UPDATE OF "email" ON "users"
  FOR EACH ROW WHEN (OLD."email" IS DISTINCT FROM NEW."email") EXECUTE FUNCTION "account_email_claim"('user');
CREATE TRIGGER "users_email_claim_del" AFTER DELETE ON "users"
  FOR EACH ROW EXECUTE FUNCTION "account_email_claim"('user');
CREATE TRIGGER "users_email_release_all" AFTER TRUNCATE ON "users"
  FOR EACH STATEMENT EXECUTE FUNCTION "account_email_release_all"('user');

CREATE TRIGGER "admins_email_claim_ins" AFTER INSERT ON "platform_admins"
  FOR EACH ROW EXECUTE FUNCTION "account_email_claim"('platform_admin');
CREATE TRIGGER "admins_email_claim_upd" AFTER UPDATE OF "email" ON "platform_admins"
  FOR EACH ROW WHEN (OLD."email" IS DISTINCT FROM NEW."email") EXECUTE FUNCTION "account_email_claim"('platform_admin');
CREATE TRIGGER "admins_email_claim_del" AFTER DELETE ON "platform_admins"
  FOR EACH ROW EXECUTE FUNCTION "account_email_claim"('platform_admin');
CREATE TRIGGER "admins_email_release_all" AFTER TRUNCATE ON "platform_admins"
  FOR EACH STATEMENT EXECUTE FUNCTION "account_email_release_all"('platform_admin');
