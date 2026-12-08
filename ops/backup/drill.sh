#!/usr/bin/env bash
# The whole drill: backup, restore into a scratch database, verify, report timings, drop the scratch database (plan 9.4).
#
#   ops/backup/drill.sh --demo            build a small database of our own from db/migration plus the invariant-test
#                                         data, run the drill on it, drop both databases (safe anywhere)
#   ops/backup/drill.sh <source-db>       run the drill on an existing database (read-only on it)
#
# KEEP=1 keeps the scratch databases and the backup directory. Timings are printed in seconds.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

MODE="${1:-}"; [[ -n "$MODE" ]] || die "usage: drill.sh --demo | <source-db>"
STAMP="$(date +%s)_$$"
DEMO_DB=""
RESTORE_DB="beavent_restore_${STAMP}"
OUT="$BACKUP_DIR_ROOT/out/drill-$STAMP"
cleanup() {
  if [[ "${KEEP:-0}" != "1" ]]; then
    psql -X -q -d postgres -c "drop database if exists \"$RESTORE_DB\"" >/dev/null 2>&1 || true
    [[ -z "$DEMO_DB" ]] || psql -X -q -d postgres -c "drop database if exists \"$DEMO_DB\"" >/dev/null 2>&1 || true
    rm -rf "$OUT"
  fi
}
trap cleanup EXIT

if [[ "$MODE" == "--demo" ]]; then
  DEMO_DB="beavent_drill_src_${STAMP}"
  SRC="$DEMO_DB"
  T0=$(now)
  q postgres -c "create database \"$DEMO_DB\""
  for f in "$REPO_ROOT"/db/migration/V*.sql; do psql -X -q -v ON_ERROR_STOP=1 --single-transaction -d "$DEMO_DB" -f "$f" >/dev/null; done
  # Data: the committed fixtures, then the invariant tests with ROLLBACK turned into COMMIT so that their rows stay.
  psql -X -q -v ON_ERROR_STOP=1 -d "$DEMO_DB" -f "$REPO_ROOT/db/tests/00_fixtures.sql" >/dev/null
  for t in 01_core_invariants 02_money_invariants; do
    sed 's/^ROLLBACK;/COMMIT;/' "$REPO_ROOT/db/tests/$t.sql" | psql -X -q -v ON_ERROR_STOP=1 -d "$DEMO_DB" >/dev/null
  done
  # Some volume, so that the dump and the restore take measurable time: 20 000 ledger transactions in the fixtures' org.
  psql -X -q -v ON_ERROR_STOP=1 -d "$DEMO_DB" >/dev/null <<'SQL'
insert into ledger.accounts (id, owner_type, code, currency_code, normal_side) values
  ('d0000000-0000-0000-0000-000000000001','PLATFORM','SUSPENSE','ETB','DEBIT'),
  ('d0000000-0000-0000-0000-000000000002','PLATFORM','PLATFORM_PROCESSING_COST','ETB','CREDIT');
insert into ledger.transactions (id, kind, idempotency_key)
  select ('d1000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'ADJUSTMENT', 'drill-' || g from generate_series(1, 20000) g;
insert into ledger.entries (transaction_id, account_id, amount_minor, currency_code)
  select ('d1000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'd0000000-0000-0000-0000-000000000001'::uuid, 100 + g, 'ETB' from generate_series(1, 20000) g
  union all
  select ('d1000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'd0000000-0000-0000-0000-000000000002'::uuid, -(100 + g), 'ETB' from generate_series(1, 20000) g;
SQL
  log "demo source $DEMO_DB built in $(( $(now) - T0 )) s"
else
  SRC="$MODE"
fi

T1=$(now); "$BACKUP_DIR_ROOT/backup.sh" "$SRC" "$OUT" | sed 's/^/  backup: /'; T2=$(now)
"$BACKUP_DIR_ROOT/restore.sh" "$OUT" "$RESTORE_DB" | sed 's/^/  restore: /'; T3=$(now)
RC=0; "$BACKUP_DIR_ROOT/verify.sh" "$OUT" "$RESTORE_DB" || RC=$?; T4=$(now)

log "TIMINGS  backup $((T2 - T1)) s | restore $((T3 - T2)) s | verify $((T4 - T3)) s | backup to verified $((T4 - T1)) s"
[[ "$RC" == 0 ]] && log "DRILL PASS" || log "DRILL FAIL"
exit "$RC"
