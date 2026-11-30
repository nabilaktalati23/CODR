-- B5: the platform administrator may see only the OWNER row of each company (row-level security, B3), yet the companies list must
-- show «seats used / seat cap». This function returns COUNTS only (never a row), works for the `platform` scope alone, and runs with
-- the rights of its owner so it can count every member. Called by any other scope — or by no scope — it refuses.
CREATE FUNCTION "platform_seat_counts"() RETURNS TABLE ("company_id" uuid, "used" integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT app_scope()) IS DISTINCT FROM 'platform' THEN
    RAISE EXCEPTION 'platform_scope_required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT u."company_id", count(*)::integer FROM "users" u WHERE u."state" <> 'disabled' GROUP BY u."company_id";
END
$$;
REVOKE ALL ON FUNCTION "platform_seat_counts"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "platform_seat_counts"() TO "codr_app";
