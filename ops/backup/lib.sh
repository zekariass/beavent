#!/usr/bin/env bash
# Shared helpers for the backup scripts. Sourced, not run.
# Connection: the usual PG* variables. Defaults are the local compose Postgres (docker-compose.yml, port 5433).
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5433}"
export PGUSER="${PGUSER:-beavent}"
export PGPASSWORD="${PGPASSWORD:-beavent}"

BACKUP_DIR_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$BACKUP_DIR_ROOT/../.." && pwd)"

# The application schemas (db/scripts/validate.sh lists the same ones).
APP_SCHEMAS="platform ref iam tenant team catalog crm events commerce scheduling retention stock payments ledger billing fiscal marketing comms discovery trust"

now() { date +%s; }
log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# psql on one database, quiet, unaligned, stop at the first error.
q() { local db="$1"; shift; psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" "$@"; }

# Row counts of every ordinary and partitioned-leaf table in the application schemas, "schema.table<TAB>count", sorted.
# query_to_xml counts exactly; the role must see every row (superuser or BYPASSRLS, see the runbook).
row_counts() {
  q "$1" -c "
    select n.nspname || '.' || c.relname || E'\t' ||
           (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r','p') and not c.relispartition
       and n.nspname = any (string_to_array('$APP_SCHEMAS', ' '))
     order by 1"
}

# Schema-only dump with everything that legitimately differs between two dumps removed
# (comments, session SET lines, the random \restrict token of newer pg_dump releases, blank lines).
normalised_schema() {
  pg_dump --schema-only --no-owner --no-comments -d "$1" \
    | grep -v -E '^(--|SET |SELECT pg_catalog\.set_config|\\restrict|\\unrestrict)' \
    | grep -v -E '^[[:space:]]*$'
}

# Money fingerprint: per currency the number of ledger transactions and entries and the sum of absolute postings.
# Taken at backup time and compared after the restore (the "sum of postings is zero" check is in verify-invariants.sql).
money_totals() {
  q "$1" -c "select currency_code || E'\t' || count(distinct transaction_id) || E'\t' || count(*) || E'\t' || sum(abs(amount_minor))
               from ledger.entries group by currency_code order by currency_code"
}

# Constraints that are NOT VALID on purpose (V6_06, V6_08: they guard new rows only). The list is taken at backup time and
# must be the same after the restore: pg_restore must neither validate nor lose them, and no other constraint may be unvalidated.
unvalidated_constraints() {
  q "$1" -c "select n.nspname || '.' || t.relname || '.' || c.conname
               from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
              where not c.convalidated and n.nspname = any (string_to_array('$APP_SCHEMAS', ' ')) order by 1"
}
