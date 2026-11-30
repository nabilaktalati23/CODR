#!/bin/sh
# Runs ONCE, when the data volume is created. Two database roles on purpose:
#   codr_admin (the container's superuser) — used only for migrations and test set-up, never by the running API.
#   codr_app   — what the API connects as: no superuser, cannot create databases or roles, and it does NOT bypass row-level security.
# Table privileges for codr_app are granted in the migrations (exactly the verbs each table needs, nothing more).
set -e

psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE codr_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

REVOKE ALL ON DATABASE codr FROM PUBLIC;
GRANT CONNECT ON DATABASE codr TO codr_app;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO codr_app;
SQL
