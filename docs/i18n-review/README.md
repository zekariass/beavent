# Amharic review handout

AI agents wrote the Amharic in `packages/i18n/src/messages/am.ts` and a few backend messages. A native Amharic speaker
should read every row. Start with `SUMMARY.md`; work through the batches in any order.

| file | what is in it |
| --- | --- |
| `1-consumer-app` | tickets, booking, account, explore (the public app and the public site) |
| `2-business-app` | door, box office, counter, cash, calendar and clients (the business app) |
| `3-console-web` | the business and organizer console, marketing |
| `4-admin-verification` | admin and verification consoles |
| `5-backend-texts` | SMS, email and code messages written in the backend (review only, see below) |

Each batch comes as `.md` (read it on GitHub) and `.csv` (open in a spreadsheet as UTF-8; Excel reads the byte-order mark).

## Columns

- **key**: never change it. **english**: the source; never change it (corrections are refused when it no longer matches).
- **area**, **used_in**: which screen or app uses the text. "(dynamic or unused)" means the key is built in code.
- **amharic**: the only column to edit.
- **placeholders**: `{name}`, `{count}`, `{price}` and similar are filled in by the app. Keep each one exactly as written, spelling included.
  In a plural, `{count, plural, =0 {...} one {...} other {...}}` and the `#` (the number) stay; change only the words inside the inner braces.
- **plural_forms**: the plural forms in English and in Amharic. Amharic needs at least `other`.
- **new**: key added in the last 14 days (the newest, least checked text).
- **flags**: automatic findings. `E:` is likely a defect, `W:` a warning for your judgement. Codes: `missing-am`, `placeholders`,
  `same-as-en`, `plural-no-other`, `plural-flattened`, `latin` (Latin letters other than brands and units), `long` and
  `long-label`, `forbidden-word` (for example a surname word: Beavent says "father's name", given name first), `uppercase`,
  `emoji`, `hard-coded-currency`, `punctuation` (ASCII `? , . ;` after Ge'ez text where `፧ ፣ ። ፤` are conventional; ASCII `?` is
  often fine in modern Amharic, so this is only a note).
- **reviewer_comment**: free text for questions; ignored when corrections are applied.

Things to look at: natural wording (not word-for-word), politeness form (the sheets use the polite you), consistent terms
(booking, ticket, appointment), Ge'ez numerals are not used (digits stay), and text length on buttons.

## Returning corrections

Send back the edited CSV (same name, same columns, UTF-8). Rows you did not change can stay or be deleted.

## Applying corrections (maintainer)

```
node tools/i18n-review/apply.mjs docs/i18n-review/1-consumer-app.csv --dry-run   # which keys would change
node tools/i18n-review/apply.mjs docs/i18n-review/1-consumer-app.csv
npm run typecheck -w @beavent/i18n && npm test -w @beavent/i18n
npm run i18n:review        # regenerate the sheets
```

The script writes only changed Amharic values into `am.ts`. It refuses, writing nothing, on an unknown key, a changed `english`
column, an empty value, or different placeholders than English. Batch 5 has no catalogue keys (its key is `file:line`), so
those corrections are made by hand in the Java source.

These files are generated; regenerate them instead of editing them.
