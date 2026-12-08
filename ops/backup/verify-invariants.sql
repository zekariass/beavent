-- Read-only checks run against a restored database (ops/backup/verify.sh). Each row is one check: name, violations.
-- A check passes when violations = 0. These are checks over stored data; the structural lint of
-- db/tests/04_schema_lint.sql is run by verify.sh as well. Nothing here writes.
select 'ledger: every transaction sums to zero per currency' as check_name, count(*) as violations
  from (select transaction_id, currency_code from ledger.entries
         group by 1, 2 having sum(amount_minor) <> 0) x
union all
select 'ledger: balances equal the sum of their entries', count(*)
  from (select coalesce(b.account_id, e.account_id)
          from ledger.balances b
          full join (select account_id, sum(amount_minor) s from ledger.entries group by 1) e on e.account_id = b.account_id
         where coalesce(b.balance_minor, 0) <> coalesce(e.s, 0)) x
union all
select 'ledger: no entry without a transaction or an account', count(*)
  from ledger.entries e
 where not exists (select 1 from ledger.transactions t where t.id = e.transaction_id)
    or not exists (select 1 from ledger.accounts a where a.id = e.account_id)
union all
select 'ledger: entry currency equals its account currency', count(*)
  from ledger.entries e join ledger.accounts a on a.id = e.account_id
 where a.currency_code <> e.currency_code
union all
select 'roles: the four application roles exist', 4 - count(*)
  from pg_roles where rolname in ('beavent_app','beavent_identity','beavent_system','beavent_readonly')
union all
select 'extensions: postgis, pg_trgm, citext, ltree, pgcrypto present', 5 - count(*)
  from pg_extension where extname in ('postgis','pg_trgm','citext','ltree','pgcrypto')
union all
select 'row level security: tables with a policy have it switched on', count(*)
  from pg_class c where c.relkind = 'r' and not c.relrowsecurity
   and exists (select 1 from pg_policy p where p.polrelid = c.oid)
;
