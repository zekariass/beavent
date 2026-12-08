#!/usr/bin/env bash
# Restore a backup directory into a NEW scratch database (plan 9.4). Never into the source.
#
#   ops/backup/restore.sh <backup-dir> <scratch-db>
#
# The scratch database name must start with "beavent_restore_" and must not exist yet; it is created here.
# The role needs CREATEDB and, for the PostGIS and other extensions, superuser (or the extensions already trusted).
set -euo pipefail
. "$(dirname "$0")/lib.sh"

DIR="${1:-}"; DST="${2:-}"
[[ -d "$DIR" && -n "$DST" ]] || die "usage: restore.sh <backup-dir> <scratch-db>"
[[ "$DST" == beavent_restore_* ]] || die "the scratch database name must start with beavent_restore_ (got '$DST')"
SRC="$(sed -n 's/^source_db=//p' "$DIR/manifest.txt")"
[[ "$DST" != "$SRC" ]] || die "refusing to restore into the source database"
(cd "$DIR" && shasum -a 256 -c SHA256SUMS >/dev/null) || die "checksum mismatch: the backup is damaged"
[[ "$(q postgres -c "select count(*) from pg_database where datname = '$DST'")" == "0" ]] || die "database $DST already exists"

START=$(now)
# Roles first (ignore "already exists": the roles are cluster-wide).
if [[ -s "$DIR/globals.sql" ]]; then
  while IFS= read -r stmt; do q postgres -c "$stmt" 2>/dev/null || true; done < "$DIR/globals.sql"
fi
q postgres -c "create database \"$DST\""
pg_restore --exit-on-error --no-owner -d "$DST" "$DIR/db.dump"
q "$DST" -c "analyze"
log "restored into $DST in $(( $(now) - START )) s"
