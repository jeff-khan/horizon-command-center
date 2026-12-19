#!/usr/bin/env bash
# Creates a local database with Horizon's schema for the PostgREST sync test
# (apps/client/src/lib/sync.integration.test.ts). Test-only credentials.
# Usage: PGURL=postgres://user:pass@localhost:5432/postgres supabase/tests/postgrest_setup.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
admin="${PGURL:-postgres:///postgres}"
url="${admin%/*}/hz_sync"
psql "$admin" -qc "drop database if exists hz_sync"
psql "$admin" -qc "create database hz_sync"
psql "$url" -q -v ON_ERROR_STOP=1 -f "$here/local_auth_stub.sql"
# PostgREST 12 passes the token's claims as JSON in request.jwt.claims (Supabase's auth.uid() reads both).
psql "$url" -q -v ON_ERROR_STOP=1 -c "create or replace function auth.uid() returns uuid language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid \$\$;"
for f in "$here"/../migrations/*.sql; do psql "$url" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$url" -q -v ON_ERROR_STOP=1 -c "insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444','me@example.test'), ('55555555-5555-5555-5555-555555555555','other@example.test')"
psql "$url" -q -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login password 'local-test-only' noinherit; end if; end \$\$; grant authenticated, anon to authenticator;"
echo "hz_sync ready"
