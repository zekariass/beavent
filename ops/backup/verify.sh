#!/usr/bin/env bash
# Verify a restored scratch database against the backup it came from (plan 9.4). Prints PASS or FAIL; exit 1 on FAIL.
#
#   ops/backup/verify.sh <backup-dir> <restored-db>
#
# Checks: (1) same schema (normalised pg_dump --schema-only), (2) same row count in every table,
# (3) same ledger money totals, (4) stored-data invariants (verify-invariants.sql: every ledger transaction sums to
# zero, balances equal entries, roles, extensions; and the set of NOT VALID constraints is unchanged), (5) the schema lint of db/tests/04_schema_lint.sql.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

DIR="${1:-}"; DB="${2:-}"
[[ -d "$DIR" && -n "$DB" ]] || die "usage: verify.sh <backup-dir> <restored-db>"
SRC="$(sed -n 's/^source_db=//p' "$DIR/manifest.txt")"
[[ "$DB" != "$SRC" ]] || die "refusing to verify the source database as if it were the restore"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
FAILS=0
check() { # name, ok(0/1), detail
  if [[ "$2" == 0 ]]; then printf '  PASS  %s\n' "$1"; else printf '  FAIL  %s\n' "$1"; [[ -z "${3:-}" ]] || printf '%s\n' "$3" | head -20 | sed 's/^/        /'; FAILS=$((FAILS + 1)); fi
}
START=$(now)

normalised_schema "$DB" > "$WORK/schema.sql"
if diff -u "$DIR/schema.sql" "$WORK/schema.sql" > "$WORK/schema.diff"; then check "schema identical ($(wc -l < "$WORK/schema.sql" | tr -d ' ') normalised lines)" 0
else check "schema identical" 1 "$(cat "$WORK/schema.diff")"; fi

row_counts "$DB" > "$WORK/counts.tsv"
if diff -u "$DIR/counts.tsv" "$WORK/counts.tsv" > "$WORK/counts.diff"; then
  check "row counts identical ($(wc -l < "$WORK/counts.tsv" | tr -d ' ') tables, $(awk -F'\t' '{s+=$2} END {print s+0}' "$WORK/counts.tsv") rows)" 0
else check "row counts identical" 1 "$(cat "$WORK/counts.diff")"; fi

money_totals "$DB" > "$WORK/money.tsv"
if diff -u "$DIR/money.tsv" "$WORK/money.tsv" > "$WORK/money.diff"; then check "ledger money totals identical ($(wc -l < "$WORK/money.tsv" | tr -d ' ') currencies)" 0
else check "ledger money totals identical" 1 "$(cat "$WORK/money.diff")"; fi

unvalidated_constraints "$DB" > "$WORK/unvalidated.txt"
if diff -u "$DIR/unvalidated.txt" "$WORK/unvalidated.txt" > "$WORK/unval.diff"; then check "constraints: same set of NOT VALID constraints as the source ($(wc -l < "$WORK/unvalidated.txt" | tr -d ' '))" 0
else check "constraints: same set of NOT VALID constraints as the source" 1 "$(cat "$WORK/unval.diff")"; fi

q "$DB" -F $'\t' -f "$(dirname "$0")/verify-invariants.sql" > "$WORK/inv.tsv"
while IFS=$'\t' read -r name n; do check "$name" "$([[ "$n" == 0 ]] && echo 0 || echo 1)" "violations: $n"; done < "$WORK/inv.tsv"

if psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$REPO_ROOT/db/tests/04_schema_lint.sql" > "$WORK/lint.out" 2>&1
then check "schema lint (db/tests/04_schema_lint.sql)" 0; else check "schema lint (db/tests/04_schema_lint.sql)" 1 "$(cat "$WORK/lint.out")"; fi

log "verify took $(( $(now) - START )) s"
if [[ "$FAILS" == 0 ]]; then log "RESULT: PASS"; else log "RESULT: FAIL ($FAILS checks)"; exit 1; fi
