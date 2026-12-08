# Backup and restore

**Plan step:** 9.4. **Targets (doc 03 §5):** daily full backup plus continuous WAL archiving, **RPO at most 5 minutes, RTO at most 1 hour**, a restore drill every quarter.
**Code:** [`ops/backup/`](../../../ops/backup/) (logical backup, restore into a scratch database, verification). **Rolling a migration back:** [../migration-rollback.md](../migration-rollback.md).

Hosting is not chosen (D5, D6), so there is no production backup yet. What exists is the **logical backup and restore drill as code**, proven on the local PostgreSQL, and the plan for the production method below. Read "What was not tested" before relying on any number on this page.

## What a backup has to protect

| Data | Where | Backup |
|---|---|---|
| Everything transactional: accounts, bookings, tickets, the ledger, payments, notifications | PostgreSQL (20 application schemas) | Physical base backup plus WAL (production) and the logical drill (this page) |
| Uploaded files: KYC documents, treatment-record files, event images, receipts | S3-compatible storage, a private and a public bucket (SeaweedFS locally; R2 or S3 later) | Bucket versioning plus a copy to a second location; see "Object storage" |
| Secrets and keys (`AUTH_SECRET_KEY`, `SECRETS_KEY`, the signing JWK, provider keys) | The host's secret manager | Not in any database backup. Keep the manager's own export in the company password vault. **Without `SECRETS_KEY` the encrypted columns of a restored database cannot be read** |
| Redis, RabbitMQ | Caches, queues, rate limits | **Not backed up.** Everything in them can be rebuilt: the outbox is in PostgreSQL (`platform.outbox`) and is re-relayed, payments are found again by the provider lookup worker |

## The drill (as code)

```
ops/backup/drill.sh --demo          # builds its own small database from db/migration, runs the whole drill, drops everything
ops/backup/drill.sh <source-db>     # the same on an existing database (read-only on it)
ops/backup/backup.sh  <db> [dir]    # one step: back up
ops/backup/restore.sh <dir> <beavent_restore_...>   # one step: restore into a NEW database
ops/backup/verify.sh  <dir> <beavent_restore_...>   # one step: verify, prints PASS or FAIL
```

Connection: the usual `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` (defaults: the local compose Postgres on 127.0.0.1:5433). `KEEP=1` keeps the scratch databases and the backup directory.

**Backup** (`backup.sh`, read-only): `pg_dump --format=custom` (schema and data, compressed, no owners); the roles `beavent_*` (without passwords) from the cluster, because a database dump does not contain roles and the grants and policies refer to them; a normalised schema-only dump; the row count of every table; the ledger money totals; the list of `NOT VALID` constraints; a manifest (server, tool versions, sizes, seconds) and SHA-256 sums.

**Restore** (`restore.sh`): refuses a database name that does not start with `beavent_restore_`, refuses the source's own name, verifies the checksums, creates the roles that are missing and a **new** database, runs `pg_restore --exit-on-error`, then `ANALYZE`. The role needs `CREATEDB` and superuser (or the extensions installed and trusted): the dump re-creates `postgis`, `pg_trgm`, `citext`, `ltree`, `pgcrypto`, `btree_gist` and `unaccent`.

**Verify** (`verify.sh`, PASS or FAIL, exit status 1 on FAIL):

1. Schema identical: normalised `pg_dump --schema-only` of the restore equals the one taken at backup time (comments, session settings and the random `\restrict` line removed).
2. The same row count in every one of the application tables.
3. The same ledger money totals per currency (transactions, entries, sum of absolute postings).
4. `ops/backup/verify-invariants.sql`: every ledger transaction sums to zero per currency (the "sample of money totals": the whole table, not a sample), every balance equals the sum of its entries, no orphan entries, entry currency equals account currency, the four application roles and the five required extensions exist, every table that has a policy has row level security switched on, and the set of `NOT VALID` constraints (four, on purpose, `V6_06` and `V6_08`) is unchanged.
5. `db/tests/04_schema_lint.sql` (the schema conventions of the CI validation, which is read-only on the catalogs) runs clean on the restored database. The other tests of `db/scripts/validate.sh` write fixture rows and run against a database they build themselves, so they are not run on restored data.

## The first drill (8 December 2026, local)

Run with `ops/backup/drill.sh --demo` on the shared local compose Postgres 17.5 (PostGIS image, **amd64 emulated on an Apple Silicon laptop that was busy with other work**, so the numbers are slow and noisy), with `pg_dump` 17.9. The drill built its own source database from the 71 migrations plus the data of the invariant tests and 20,000 ledger transactions (40,000 entries), then dropped both databases. It never touched the shared development data.

| Step | Seconds | Notes |
|---|---|---|
| Build the demo source | 115 | Not part of a real drill (the earlier runs took 125 and 201 s on the same machine: load varies a lot) |
| Backup (`pg_dump`, schema, counts, totals) | 19 | 278 tables, 60,759 rows, 2.4 MB dump (earlier runs: 17 and 23 s) |
| Restore into a new scratch database | 107 | Dominated by creating 278 tables, their indexes, policies and PostGIS, not by the 60,000 rows (earlier runs: 89 and 65 s) |
| Verify | 23 | Eleven checks, all PASS (counts of 278 tables, 9,427 normalised schema lines compared) |
| Backup to verified | 149 | |

Result: **PASS**: schema identical, 278 tables with identical row counts, identical ledger money totals, every ledger transaction sums to zero, balances equal entries, the four roles and five extensions present, the four deliberate `NOT VALID` constraints preserved, schema lint clean.

The first two runs found two faults in the drill itself, not in the database, and they were fixed: the `NOT VALID` constraints (`V6_06`, `V6_08`) are on purpose, so the check became "the same set as the source", and a leftover `union all` in the SQL file.

**What this says about the targets.** The fixed cost of a restore on this machine is one to two minutes before any data arrives; the data cost is not measured by a 2.4 MB database. So the drill proves that the method works and that the checks catch differences, not that 1 hour RTO holds at production size. Measure at the first quarterly drill on a real backup, and write the size and the minutes here: (database size in GB, backup minutes, restore minutes, verify minutes, date). **RPO** is not a property of a logical backup at all (a daily dump loses up to a day): it comes only from WAL archiving, below.

**What was not tested.** Continuous WAL archiving, base backups and point-in-time recovery (no archive or hosting exists); a managed provider's backup and restore; restoring the object-storage files (the drill covers the database only); restoring into a different PostgreSQL major version; a restore with the production roles and passwords (the drill creates the four `beavent_*` roles without passwords); a database of production size; a restore on the production host's hardware; recovery from a real failure under time pressure. The read-only row-level-security view is not exercised: the drill role is a superuser and counts every row, a production backup role needs `BYPASSRLS`.

## Production method (when hosting is chosen)

None of this was run: it is the design to implement and test at D6.

**Continuous WAL archiving and point-in-time recovery (PITR).**

1. Use a Postgres host that offers it as a managed feature (continuous archiving with a restore to a chosen second), or run it ourselves: `wal_level=replica`, `archive_mode=on`, `archive_command` (or `archive_library`) that copies each completed WAL segment to object storage in **another region and another account**, with `archive_timeout = 60s` so that a quiet database still ships at least every minute. A tool such as pgBackRest or WAL-G does the base backups, WAL shipping, retention and verification; either is acceptable, the choice follows the host.
2. A **base backup every day** (full, with the first WAL it needs) and WAL kept for 14 days (the pilot's chargeback and reconciliation window; counsel sets the final period). Monthly base backups are kept for 12 months. All encrypted at rest with a key that is not on the database host.
3. **RPO**: with the archive lagging at most `archive_timeout` plus the upload time and a **synchronous or streaming replica** in a second zone, the loss on an instance failure is seconds; on a loss of the whole zone it is the archive lag, under a minute. The 5-minute target is met only if the archive lag is **alerted** (`pg_stat_archiver.last_archived_time` older than 3 minutes, or the host's equivalent: add a rule to `ops/prometheus/rules/` once the exporter exists, hosting D5/D6) and archive failures page (`pg_stat_archiver.failed_count` rising).
4. **Restore to a point in time**: create a **new** instance from the latest base backup before the target, set `recovery_target_time` (UTC, just before the bad change), `recovery_target_action = 'promote'`, start it, check it with `ops/backup/verify.sh`-style checks (counts and ledger zero-sum; the schema comparison needs a backup taken at that moment, so compare with the schema of the deployed migration set instead: `db/scripts/validate.sh` builds one), then point the API at it (or copy rows back, see below). Never recover over the live instance.
5. **RTO**: a restore is the time to fetch the base backup, replay WAL and start the API. The time of the logical restore above grows with the data; a physical restore is bounded by network speed (about the database size divided by the disk and network rate) plus WAL replay. Measure it with the real data size at the first quarterly drill and record the number here. If the measured time is above 1 hour, add a warm standby replica (promotion takes minutes) rather than relaxing the target.

**Daily logical backup as a second line.** Run `ops/backup/backup.sh` against a replica (never the primary at peak) once a day and ship `db.dump` to the second location. It is slower to restore than PITR but is independent of the host's backup feature and of the Postgres major version, and it is what the quarterly drill proves.

**Restoring part of the data.** Restore into a scratch database (`restore.sh` or PITR to a new instance), find the rows, and copy them back with a reviewed script in one transaction. Never `pg_restore` into the live database. The ledger is append-only and has triggers that refuse updates: a damaged ledger is restored whole, not patched, and reviewed by the finance lead before use.

## Object storage (SeaweedFS S3, later R2 or S3)

- **Layout** (`docker/seaweedfs/s3.json`, API `S3_BUCKET_PUBLIC`, `S3_BUCKET_PRIVATE`): public bucket with event images and the like (rebuildable only from the originals the businesses uploaded), private bucket with KYC files, treatment records, receipts. The database stores keys, not files, so **a database restore needs the files that match it**.
- **Production protection:** versioning on both buckets (a deleted or overwritten file can be brought back), a lifecycle rule that keeps old versions for 30 days, and a replication or scheduled copy to a bucket in another account. Deletes by the API never remove old versions.
- **Local copy and restore (SeaweedFS, S3 API on 127.0.0.1:8333, keys in `docker/seaweedfs/s3.json`):** with the AWS CLI or any S3 client:
  `aws --endpoint-url http://127.0.0.1:8333 s3 sync s3://<bucket> ./backup/<bucket>/` to back up, and the same command with the two arguments swapped to restore into a **new** bucket (then point `S3_BUCKET_*` at it). In production use the provider's replication, or `rclone sync` between two remotes. A SeaweedFS volume itself can also be copied while the container is stopped (`seaweeddata`), which is only for local development.
- **Consistency after a restore:** files uploaded after the database backup are orphans (harmless; a periodic job can list keys no row refers to); rows that refer to a file missing from the restored bucket show up as broken downloads. Check with a script that lists every key in `iam`/`crm`/`events` file tables and `HEAD`s it, and record the count of missing keys in the incident log. Restore the database and the files to the **same point in time** where possible.
- Files are not covered by `ops/backup/` (the local SeaweedFS holds only development data and the drill did not restore any): **untested**.

## When to use which

| Situation | Do |
|---|---|
| Someone deleted or overwrote rows an hour ago | PITR to a new instance just before, copy the rows back (partial restore) |
| The database host is gone | PITR (or the latest base backup plus WAL) to a new instance in another zone; repoint the API; restore the buckets if they were affected |
| A bad migration destroyed data | [../migration-rollback.md](../migration-rollback.md), "When a restore is the only way back" |
| Ransomware or a credential leak | Restore into a clean account with new credentials, rotate `SECRETS_KEY`-independent secrets, involve counsel (data-protection notice) |
| Quarterly | Run the drill on the **latest production backup** (not the demo), record the timings in the table above and the incident log |

## During a restore

1. Declare the incident (Sev-1, [on-call.md](../on-call.md)); put the web platform behind a maintenance page and stop the API so that nothing writes while the target is chosen.
2. Take a backup of the damaged database first (evidence).
3. Restore into a new instance; run the verification; compare the newest ledger transaction and payment attempt with the provider's dashboards.
4. After switching: run reconciliation for the days since the backup, let the payment lookup worker find payments that were confirmed at the provider after the point in time, list bookings and orders made after it from the damaged copy for support to re-enter, tell the businesses affected.
5. Record: the point in time chosen, the data lost, the minutes to restore, what blocked.

## Escalate

Any restore: engineering lead and the finance lead (money); data exposure: counsel.
