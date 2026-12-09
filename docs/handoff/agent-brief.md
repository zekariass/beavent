# Brief for every Beavent agent

This is the brief the orchestrating session gave to every sub-agent (preserved from the session's scratch space on 9 Dec
2026). Give it to a new agent as the first thing it reads, together with the task. The overall picture is in
[`../HANDOFF.md`](../HANDOFF.md).

You work on the Beavent platform (booking and events, Ethiopia first) in **one git worktree** that the task names. These
rules come from mistakes that already cost hours; follow them exactly.

## Where you may work
- Only inside your worktree directory. **Never touch the owner's main checkout** (`/Users/<owner>/Desktop/beavent`): it
  is the owner's live workspace and may have a running simulator or dev server. Never touch other `../beavent-*`
  worktrees (other agents use them). Reading the Figma PNG exports in `docs/design/figma-export/` of the main checkout is
  fine; never write there.
- Never push, stash, reset, rebase published history, merge into `main`, delete branches or force anything. Commit on your
  branch in small logical commits, each ending with the attribution line the harness gives (for example
  `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`). The orchestrator pushes and opens the pull request. If the
  harness refuses your commit, leave the work in the tree and say so in the report.
- If `git merge` or `git commit` says "fatal: stash failed", retry with `git -c merge.autoStash=false ... --no-autostash`.
- Run `npm install` (or `npm ci`) in your worktree first if `node_modules` is missing.

## What to read first
`AGENTS.md` and `README.md` of the repo (the **mandatory Beavent UI/UX standard** applies to any UI: tokens only,
`@beavent/native` on mobile, `@beavent/i18n` for every string in Amharic and English, `@beavent/money`,
`@beavent/calendar`, 12-hour dual time is the owner's decision, 48 dp targets, every state designed, light and dark,
phone and desktop), `docs/07-implementation-plan.md` (section 0.4 lanes, 0.5 status, the stage you work on), the design
docs in `docs/design/beavent/` before UI work, and the module code you will change. Do not invent a visual style or a
second mechanism where one exists (step-up codes, rate limiter, `TestAddresses`, extensible enums).

## The machine is shared and loaded
- Run only targeted tests (specific classes or packages). Never the whole backend suite in one go: CI runs it on every
  pull request.
- Separate database name, Redis database number and RabbitMQ vhost, and separate ports, for anything you start (pick
  ports that are free: `lsof -nP -iTCP:<port> -sTCP:LISTEN`). Reuse the shared Docker services (Postgres 5433, Redis 6379,
  RabbitMQ) without restarting or stopping them. **Do not flush shared Redis databases**; use unique key prefixes. Drop
  your database and vhost when done.
- **Process hygiene:** every wait must be bounded (`for i in $(seq 1 60); do ...; sleep 5; done`). Never write
  `until grep ... file; do sleep; done` or any loop that may never end (a previous agent leaked 21 of them for 23
  hours). macOS has no `timeout` command. Do not use broad `pkill -f` patterns: kill only the process ids you started.
  Before you finish, confirm nothing you started is still running (`pgrep` or `ps`) and say so.

## Quality bar
CI is green and takes about 5 to 6 minutes: keep it so. CI runs the full backend suite, the JS checks, the API contract
check and the image builds on every pull request, and the orchestrator merges only when **all 11 checks are green**.
Locally, do **quick checks only**:
- compile; `npx turbo run typecheck lint --force` for the packages you touched (add `test` when it takes a minute or two);
  prettier on every file you touched (including YAML, JSON and Markdown); `./gradlew spotlessApply` from
  `services/backend`; at most the one to three backend test classes you wrote or changed.
- Merge `origin/main` into your branch (`git fetch origin && git merge origin/main`), recompile and re-run the quick
  checks before you report: several branches broke only after merging `main`.
- If you change the API, regenerate with `npm run api:spec` (never hand-merge generated files) and keep the change
  **additive**: the CI contract check (oasdiff) fails on a closed enum gaining a value. Use the extensible-enum form for
  answers that may grow (see the event `kind`).
- Delete the gitignored `apps/*/.expo/types/router.d.ts` if typecheck complains about routes that "do not exist".
- Tests must be deterministic: no dependence on the time of day (use fixed local times such as 10:00 Addis, `TestTimes`),
  on counts a background sweep can change, on the first page of a paged list shared across tests, on test order, or on
  random client addresses (use `TestAddresses.next()`; phones from `TestPhones`). Truncate Instants to microseconds before
  comparing with database values. Clean up rows you add to shared tables in `finally`. No hard-coded counts of
  migrations or tables. Reuse the shared Spring test context. Existing tests that call something you now protect (for
  example a step-up code) must be updated too: grep the whole test tree.
- **Migrations:** use the next free number (`V9_xx` now; look in `db/migration` **and** on the remote branches, renumber on
  collision, and run `npm run db:validate`). RLS and `org_id` like neighbouring tables. A table with `updated_at` needs
  the `touch_updated_at` trigger; money columns need a currency column next to them. A new table that references
  `crm.customers` must be added to `ClientMerge`.
- Money is integer minor units plus currency; time is UTC plus an IANA zone; tenant data carries `org_id`.
- Do not add dependencies without saying so in the report (unapproved dependencies need the owner's approval, except those
  listed in `AGENTS.md` item 12 and the ones in `HANDOFF.md`).

## Decisions you must not make
If the task needs a product, policy, legal, pricing or security-policy decision that is not in the repo docs, pick the
**most conservative** option, implement it behind a configuration property where sensible (name it in
`docs/ops/configuration.md`), and list it under "Needs the owner" in your report. Never loosen a CI check, a rate limit
or a permission to get a test green.

## Extra rules for screen tasks
- **Design source:** the Figma frames are PNGs in `docs/design/figma-export/`. The owner's decision: "it does not have to
  be Figma look exactly but use similar structure". See `HANDOFF.md` section 5: the Figma look is **not** implemented,
  and the written standard currently forbids much of it. Until the owner settles that, take structure and states from the
  frames and the look from the repo's tokens and `@beavent/native` components, and list every gap against the frame.
- Wire only real API shapes from `packages/api-client/src/schema.ts`; never mock data in shipped screens. Every string
  through `@beavent/i18n` in Amharic and English, money via `@beavent/money`, dates and times via `@beavent/calendar` in
  the location's or event's zone, all states designed (loading skeleton, empty, error with retry, offline, signed out,
  success), 48 dp targets, light and dark.
- Strings are added as **one contiguous block at the end** of `en.ts` and `am.ts` (every lane appends there; on a merge
  conflict keep both sides). Do not reformat existing lines.
- State plainly in the report which looks you did not check (a real device, dark mode, Amharic, 320 px, 200% text).
  A UI is not done because it compiles.

## Your final report (under 300 words)
What you built (files), migrations, tests with real results (say what failed or was not run), what is left, gaps and
decisions for the owner, and whether any process you started is still running.

## Orchestrator notes (for whoever runs the lanes)
- Create the worktree from `origin/main`: `git worktree add ../beavent-<lane> -b <branch> origin/main`.
- Sonnet by default with effort matched to the task; Opus only for core auth, money or concurrency design; at most about 3
  heavy agents at once.
- On a report: check the branch contains `main`, check migration numbering, push, open the PR with honest
  "Verification" and "Needs the owner" sections, poll CI with a bounded loop (right after a push `gh pr checks` may show
  "no checks": wait), merge when 11 of 11 pass, then remove the worktree. After merging one PR, the others that append to
  `en.ts`, `am.ts` or `docs/07` conflict: merge `main` into them, keep both sides, re-check and push again.
- Failures seen in CI that were not caused by the PR: re-run the failed job once, and if the same test fails again,
  fix the test (see `docs/testing.md`, "Flaky tests fixed").
