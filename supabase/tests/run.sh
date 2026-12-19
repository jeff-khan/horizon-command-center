#!/usr/bin/env bash
# Runs the migration and RLS tests against a throwaway local PostgreSQL database.
# Usage: PGURL=postgres://user@localhost/postgres supabase/tests/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="horizon_rls_test_$$"
psql "${PGURL:-postgres:///postgres}" -qc "create database $db"
trap 'psql "${PGURL:-postgres:///postgres}" -qc "drop database if exists $db" >/dev/null' EXIT
url="${PGURL:-postgres:///postgres}"; url="${url%/*}/$db"
psql "$url" -q -v ON_ERROR_STOP=1 -f "$here/local_auth_stub.sql"
for f in "$here"/../migrations/*.sql; do psql "$url" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$url" -q -v ON_ERROR_STOP=1 -f "$here/rls_test.sql"
(cd "$here" && psql "$url" -q -v ON_ERROR_STOP=1 -f sync_schema_test.sql)
(cd "$here" && psql "$url" -q -v ON_ERROR_STOP=1 -f groups_test.sql)
