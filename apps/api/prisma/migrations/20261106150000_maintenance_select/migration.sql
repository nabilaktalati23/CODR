-- B3 follow-up (found by the isolation tests): PostgreSQL applies the SELECT policies to any DELETE/UPDATE that has a WHERE or
-- RETURNING clause. The `maintenance` scope could delete expired rows only WITHOUT a WHERE, so a normal clean-up
-- (`DELETE ... WHERE expires_at < now()`) silently removed 0 rows. Give it a SELECT policy limited to the same expired rows.
CREATE POLICY "sessions_maintenance_select" ON "sessions" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'maintenance' AND "expires_at" < now());
CREATE POLICY "invitations_maintenance_select" ON "invitations" FOR SELECT TO "codr_app"
  USING ((SELECT app_scope()) = 'maintenance' AND "expires_at" < now());
