#!/usr/bin/env bash
# Runs the schema tests against a throwaway local Postgres database.
set -euo pipefail
cd "$(dirname "$0")"
DB=cellblock_test
dropdb --if-exists "$DB"
createdb "$DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f mock_supabase.sql
for migration in ../migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$migration"
done
for test in $(ls *_test.sql | sort -n); do
  psql -v ON_ERROR_STOP=1 -d "$DB" -f "$test"
done
dropdb "$DB"
node --test dungeon.test.js map.test.js
