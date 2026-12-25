# Amharic review export

Agents wrote many Amharic strings; a native speaker has to review them (copy is marked "to be reviewed" in `am.ts`).
Plain Node, no dependencies.

## For the maintainer: make the file

```
node tools/i18n-review/export.mjs --out review.csv                  # every key
node tools/i18n-review/export.mjs --since 2026-12-01 --out new.csv   # keys added since a date or revision (agent-written)
node tools/i18n-review/export.mjs --missing --out missing.csv        # keys in en.ts but not in am.ts
```

Columns: `key, english, amharic, added_in (short hash and date of the commit that first added the key), reviewed`.
`reviewed` is filled from an optional `tools/i18n-review/reviewed.csv` (`key,reviewer,date`, with a header row) that
the reviewer or maintainer keeps. Generated CSVs are not committed.

## For the reviewer

1. Open the CSV in a spreadsheet (UTF-8; the file starts with a byte-order mark so Excel reads Ge'ez correctly).
2. Fix the **amharic** column only. Keep `{name}`, `{count, plural, ...}` and `#` exactly as in English. Do not edit
   the `key` or `english` columns.
3. Give the file back. Optionally list what you reviewed in `reviewed.csv`.

## Apply corrections

```
node tools/i18n-review/apply.mjs reviewed.csv --dry-run   # show which keys would change
node tools/i18n-review/apply.mjs reviewed.csv
```

Writes only the changed Amharic values into the file each key lives in: `packages/i18n/src/messages/am.ts` or one
of its part files (`*.am.ts`, such as `event-waitlist.am.ts`) (exact key match, proper escaping, layout kept). The
export and the review sheets read the same set of files. It refuses, writing nothing, if any row has an unknown key,
a key missing from every Amharic file, an `english` column that no longer equals the English catalogue (re-export
first), an empty value, or different placeholders than English. `--am <file> --en <file>` limits it to one pair.
Then run `npm run typecheck -w @beavent/i18n` and `npm test -w @beavent/i18n`.

## Tests

`node --test "tools/i18n-review/test/*.test.mjs"`

## Review sheets (the owner's handout)

`npm run i18n:review` (`tools/i18n-review/sheets.mjs`) writes one CSV and one Markdown table per batch, plus `SUMMARY.md`,
into `docs/i18n-review/` (see the README there for the reviewer's instructions). It adds, per key: the area (from the key
prefix, or from where the key is used when the prefix is shared), `used_in` (apps and packages that reference the key; "(dynamic
or unused)" when only built keys reach it), placeholders, plural forms, `new` (key first added in the last 14 days, from one
`git log -p` pass), and `flags` from the automatic checks in `checks.mjs` (E = likely defect, W = look at it). Tests:
`npm run i18n:review:test`.
