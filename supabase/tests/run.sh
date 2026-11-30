#!/usr/bin/env bash
# Runs the schema tests against a throwaway local Postgres database.
set -euo pipefail
cd "$(dirname "$0")"
DB=cellblock_test
dropdb --if-exists "$DB"
createdb "$DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f mock_supabase.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f ../schema.sql
psql -v ON_ERROR_STOP=1 -d "$DB" -f game_test.sql
dropdb "$DB"
