#!/usr/bin/env bash
# Logical backup of one database into a directory (plan 9.4). Read-only on the source.
#
#   ops/backup/backup.sh <source-db> [output-dir]
#
# Writes: db.dump (pg_dump custom format, schema and data), globals.sql (roles, without passwords),
# schema.sql (normalised schema, for the comparison), counts.tsv (rows per table), money.tsv (ledger totals), manifest.txt, SHA256SUMS.
# Connection: PGHOST/PGPORT/PGUSER/PGPASSWORD (default: the local compose Postgres).
set -euo pipefail
. "$(dirname "$0")/lib.sh"

SRC="${1:-}"; [[ -n "$SRC" ]] || die "usage: backup.sh <source-db> [output-dir]"
OUT="${2:-$BACKUP_DIR_ROOT/out/${SRC}-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$OUT"
START=$(now)

# Roles are cluster-wide, not in a database dump. The application's roles (beavent_app, beavent_identity, beavent_system,
# beavent_readonly) are referenced by GRANTs and policies, so a restore into an empty cluster needs them first.
pg_dumpall --globals-only --no-role-passwords -d "postgres" 2>/dev/null \
  | grep -E '^(CREATE ROLE|ALTER ROLE) beavent_' > "$OUT/globals.sql" || true

pg_dump --format=custom --compress=6 --no-owner --file "$OUT/db.dump" -d "$SRC"
normalised_schema "$SRC" > "$OUT/schema.sql"
row_counts "$SRC" > "$OUT/counts.tsv"
money_totals "$SRC" > "$OUT/money.tsv"
unvalidated_constraints "$SRC" > "$OUT/unvalidated.txt"

{
  echo "source_db=$SRC"
  echo "taken_at_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "server=$(q "$SRC" -c 'select current_setting($$server_version$$)')"
  echo "pg_dump=$(pg_dump --version)"
  echo "tables=$(wc -l < "$OUT/counts.tsv" | tr -d ' ')"
  echo "rows=$(awk -F'\t' '{s+=$2} END {print s+0}' "$OUT/counts.tsv")"
  echo "dump_bytes=$(wc -c < "$OUT/db.dump" | tr -d ' ')"
  echo "seconds=$(( $(now) - START ))"
} > "$OUT/manifest.txt"
(cd "$OUT" && shasum -a 256 db.dump globals.sql schema.sql counts.tsv money.tsv unvalidated.txt manifest.txt > SHA256SUMS)

log "backup written to $OUT"
cat "$OUT/manifest.txt"
