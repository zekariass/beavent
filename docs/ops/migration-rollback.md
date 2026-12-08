# Migration rollback plan

Plan step 9.4. The database is changed only by Flyway migrations in `db/migration/` (applied by the API at start-up with the schema-owner role). **The repository is forward-only: there are no "down" scripts**, and Flyway Community does not run them. This page says what to do instead, and when the only way back is a restore ([runbooks/backup-restore.md](runbooks/backup-restore.md)).

## The rule

A migration that has run in production is never edited and never undone by hand. Go back by one of these, in this order of preference:

1. **Roll the application back, keep the schema.** Every migration must be compatible with the version of the API that is running before it (expand-and-contract, below). Then the safe response to a bad release is to redeploy the previous API image; the extra columns and tables stay and are ignored.
2. **Fix forward.** A new migration that corrects the mistake (a missing index, a wrong default, a wrong check), shipped as a normal release.
3. **Restore** (point-in-time in production, once hosting provides it). Only for data that was destroyed or corrupted.

## Expand and contract

Every change that removes or reshapes something is split across at least two releases, with the application working on both sides of each step.

| Step | Release | What the migration does | What the application does |
|---|---|---|---|
| Expand | N | Add the new column, table or index. New columns are nullable or have a default; no `NOT NULL` without a default on an existing table. | Still works without it (ignores it, or writes both). |
| Migrate | N or N+1 | Backfill in batches (a loop of `UPDATE ... WHERE id IN (...)` with a limit, outside one huge transaction when the table is large). | Writes both old and new, reads the new with a fallback to the old. |
| Switch | N+1 | Nothing. | Reads and writes only the new. |
| Contract | N+2 or later, after a release has been stable | Drop the old column, table or constraint. This is the step that cannot be undone, so it waits until the restore of a backup taken before it has been tried. | Does not mention the old one. |

Rules that follow from it:

- **No rename in one step.** Add the new name, copy, switch, drop the old one later.
- **No type change in place.** Add a column of the new type and migrate to it.
- **No `DROP COLUMN` or `DROP TABLE` in the same release that stops using it.** The previous API image is still the rollback target.
- **Constraints on existing data** are added `NOT VALID` first and validated later (`ALTER TABLE ... VALIDATE CONSTRAINT`, which takes a weaker lock). Examples already in the repository: `V6_06`, `V6_08`. The restore drill checks that the set of `NOT VALID` constraints survives a restore.
- **Enum-like `CHECK` lists** (the repository uses `CHECK (x IN (...))`, not Postgres enums): widening is an expand (drop and add the check in one transaction, `NOT VALID` then validate); narrowing is a contract.
- **Row-level security and `org_id`** are part of the table, not a later step: a table without its policy must never be released (`db/tests/04_schema_lint.sql` fails the build).

## Fix forward

1. Stop the release (do not deploy more instances). Redeploy the previous API image if the new one is failing; the schema is compatible by the rule above.
2. Write the corrective migration with the **next free number** of the stage (`V9_xx`); never edit the failed file once it ran anywhere other than a developer's own database (Flyway's checksum check refuses to start the API, which is the protection).
3. If a migration **failed half way**: Flyway runs each migration in one transaction, so a failed migration leaves no partial change (the exception is a statement that cannot run in a transaction, such as `CREATE INDEX CONCURRENTLY`, which the repository does not use; if one is ever needed it goes in its own migration file with `executeInTransaction=false`). The `flyway_schema_history` row is not written. Fix the file, run again. If a Flyway version leaves a failed row, `flyway repair` removes it; run it by hand from the release pipeline only with the engineering lead's approval.
4. Data damaged by a bad backfill: restore the affected table's rows from the pre-migration backup into a scratch database and copy the rows back with a reviewed script (never `pg_restore` over the live database); see the runbook, "Restoring part of the data".

## When a restore is the only way back

- A migration or a bug **deleted or overwrote data** that nothing else keeps (the ledger is append-only and enforced by triggers, so money history is not in this group, but customer, booking and ticket rows are).
- A **contract step** (`DROP`) was released too early and the data is needed.
- The database is **corrupted** or an operator ran a destructive statement by hand.

Then: take a fresh backup of the damaged state first (evidence), restore the last good backup or the point in time just before the change into a new database, verify it, and decide with the engineering lead whether to switch the application to it or to copy rows back. Everything written since is lost unless it can be replayed (payments are re-found by the provider lookup worker; bookings made since must be listed from the damaged database and re-entered by support). RPO and RTO and the real timings: [runbooks/backup-restore.md](runbooks/backup-restore.md).

## Checklist before a migration runs in production

- [ ] The pull request's migration is **compatible with the running API image** (expand only), and the previous image is tagged and can be redeployed.
- [ ] A **backup was taken** and verified within the last 24 hours, and a **fresh logical backup** (`ops/backup/backup.sh`) or a snapshot was taken just before the release if the migration touches existing rows (`UPDATE`, `DROP`, `ALTER ... TYPE`, a new constraint on existing data).
- [ ] **Estimated lock time** written in the pull request: `CREATE TABLE`, a nullable `ADD COLUMN` and a column default that is a constant are instant. `CREATE INDEX` (not concurrent) blocks writes for the length of the build; `ADD CONSTRAINT` without `NOT VALID` scans the table under a lock; `ALTER COLUMN TYPE`, `SET NOT NULL` and `UPDATE` of every row rewrite or scan the table. Time it on a copy that has the production row count (restore the latest backup into a scratch database, run the migration there with `\timing`).
- [ ] **No large-table rewrite** on `ledger.entries`, `ledger.transactions`, `payments.*`, `comms.deliveries`, `platform.outbox`, `platform.audit_log` or `events.tickets` without a plan (batches, a quiet window, a maintenance banner). Set `lock_timeout` (for example `SET LOCAL lock_timeout = '5s'`) at the top of a migration that needs a lock on a busy table, so that it fails fast and is retried instead of queueing every request behind it.
- [ ] `npm run db:validate` passed (clean install, invariant tests, race test) and the CI contract check is green.
- [ ] Release at a quiet hour, with the on-call engineer present ([on-call.md](on-call.md)); watch the API dashboard and `/actuator/health` for ten minutes afterwards.
- [ ] Contract steps only: a **restore of a backup taken before the step has been tried** this quarter, and the previous release has been stable for at least one week.

## The migrations so far, by kind and how hard they are to undo

71 files in `db/migration/` (skimmed, not read in depth; counts are files containing the statement). Re-count with `grep -il` when this page is reviewed.

| Kind | Where | Roll back by | Difficulty |
|---|---|---|---|
| New tables with their indexes, checks, RLS policies and grants (about 32 files; most of `V1_00` to `V1_21`, `V3_*`, `V4_*`, `V6_*`, `V7_*`, `V8_*`) | most of the 71 files, by stage | Redeploy the old API; the unused tables stay. Drop later in a contract step. | Easy |
| New columns (7 files `ADD COLUMN`; 17 files contain `NOT NULL`, most inside new tables) | `V2_01`, `V2_05`, `V3_03`, `V3_07`, `V6_01`, `V6_20`, `V7_04`, `V8_08` and others | Old API ignores them. Nullable or defaulted, so no rewrite. | Easy |
| New indexes and unique indexes (47 and 29 files; none `CONCURRENTLY`) | everywhere | Drop the index (`DROP INDEX`, instant) by a forward migration. The risk is the build time and lock on a big table at release. | Easy to undo, check lock time |
| Triggers and functions (21 and 11 files): ledger balancing, immutability, stamping, inventory | `V1_13`, `V1_90`, `V6_04`, `V7_*`, `V8_07` and others | Forward migration with `CREATE OR REPLACE FUNCTION` of the previous body (keep the old body in the history). | Medium: a wrong trigger body corrupts new rows until fixed |
| Policies and roles (`V1_90_security`, `CREATE POLICY` in 3 files) | `V1_90` | Forward migration; never loosen in a hurry. | Medium (security-sensitive) |
| Seed and reference data (`INSERT INTO` in 12 files: markets, currencies, holidays, banks, providers) | `V1_21`, `V3_01`, `V3_03`, `V2_05`, `V1_16` and others | Forward `DELETE`/`UPDATE` of the seeded rows, if nothing references them yet. | Easy before launch, medium after (referenced rows) |
| Constraint changes (`DROP CONSTRAINT` in 9 files, `NOT VALID` in 2) | `V2_01`, `V2_03`, `V2_07`, `V2_08`, `V2_10`, `V6_05`, `V6_08`, `V7_01`, `V8_06` (`NOT VALID`: `V6_06`, `V6_08`) | Re-add the old check (it was valid for the old rows). `NOT VALID` constraints are validated later. | Easy to medium |
| Data updates (`UPDATE` in 29 files, mostly in migrations that also add the column they fill) | `V1_*`, `V6_*`, `V7_*`, `V8_*`, `V9_*` | The old values are gone after the update: restore the rows from the backup. | **Hard** if it overwrote existing values; easy if it filled new columns |
| Drops (`DROP TABLE` in `V2_03`: `iam.mfa_factors`, `iam.user_credentials`; `DROP INDEX` in `V9_01`) | `V2_03`, `V9_01` | `V2_03` is a contract step (passwords removed on purpose): only a restore brings the rows back; `V9_01` recreate the index. | **Hard** (`V2_03`), easy (`V9_01`) |
| Rename | none (the one match for the word, `V7_04`, is a comment) | n/a | n/a |
| Extensions (`CREATE EXTENSION`: postgis, pgcrypto, btree_gist, pg_trgm, citext, unaccent, ltree, all in `V1_00`) | `V1_00` | Not undone; a managed Postgres must offer all of them (a hosting requirement for D6). | n/a |

No migration drops a column, changes a column type, deletes rows or builds an index concurrently so far; the first one that does is a contract step and follows the checklist above.
