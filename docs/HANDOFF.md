# Beavent handoff (9 December 2026)

This is the state of the platform at the end of a long build session, written for the owner and for whoever continues
(a person, a new Claude session, another tool). It is deliberately plain about what is **built**, what is **only
partly built**, what is **not built**, and what has **never been looked at by a person**.

**This text was written on 9 December 2026. Sections 1 to 11 describe that day, with the corrections marked "since"
below. Section 12 is the state on 27 December 2026 (pull requests #111 to #182) and is the part to trust where the two
disagree.**

Read this first, then [`README.md`](../README.md), [`AGENTS.md`](../AGENTS.md) and
[`docs/07-implementation-plan.md`](07-implementation-plan.md) (the status paragraph in section 0.5 and the stage tables).

---

## 1. The honest summary

- **The backend is broad and well tested.** Almost every feature in the plan's stages 0 to 9 exists as an API with
  automated tests that run in CI on every pull request (11 checks, about 5 to 6 minutes; the backend job runs the
  whole suite on real PostGIS, Redis and RabbitMQ containers).
- **The screens are the weak part.** The web site and both mobile apps have screens for most journeys, but they were
  built to a written design standard and checked mostly by compiling, linting and unit tests. **Very few screens have
  been used end to end by a person, and none has been tested on a real phone or a real scanner.**
- **The owner's own verdict after seeing the running app (9 Dec 2026): the UI is not polished or modern, the styling is
  not attractive, and some features do not behave correctly.** That is accurate and it is the top priority (section 8).
- **The Figma design has NOT been implemented** (section 5). The screens follow the Figma frames' structure at best, and
  the Figma look (cards, hero imagery, gold accent, soft shapes) is deliberately absent.

Nothing in this repository has run against a real SMS provider, a real payment provider, real devices, or production
hosting. Everything that touches those is built against stubs and marked as needing the owner (section 9).

---

## 2. Where everything is

| Path | What |
|---|---|
| `services/backend/` | Spring Boot 4 modular monolith (Java 21, jOOQ, Flyway; modules checked by `ModularityTests`) |
| `db/migration/` | The only schema source. Latest is `V9_36` (25 Dec 2026). **Next free number: `V9_37`. Never use `V9_13` or `V9_34`**: they were skipped and Flyway does not run out of order |
| `apps/web/` | Next.js 16: public site `/[lang]`, business and organizer console `/[lang]/business`, admin console at `/$ADMIN_PATH` (`/ops` locally), embeddable widgets `/embed/...` |
| `apps/public-mobile/` | Consumer app (Expo SDK 58, Expo Router) |
| `apps/business-mobile/` | Business app: owners, staff, organizers, door scanner |
| `packages/` | `api-client` (generated from the OpenAPI contract), `ui` (tokens), `native` (React Native components and app shell), `i18n` (Amharic and English), `venue`, `money`, `calendar` (Ethiopian calendar), `config` |
| `docs/` | Design and plan (`01` to `10`), `design/beavent/` (the design standard), `pilot/`, `ops/`, `security/`, `i18n-review/` |
| `tools/` | `e2e`, `loadtest`, `arifpay-stub`, `chapa-stub`, `i18n-review`, `demo` (seed script, section 4) |
| `ops/` | Prometheus rules, Grafana dashboards, Alertmanager routing |

State of the repository: `main` is the only long-lived branch, all work arrived through pull requests (#1 to #110 by 9 Dec, #111 to #152 by 25 Dec), and
CI on `main` was green at the last check. The Figma frame exports are in `docs/design/figma-export/` (section 5).

---

## 3. What is implemented

"Implemented" means: the code is merged, CI passes, and automated tests cover the rules. It does **not** mean a person
has tried it on a screen. The per-feature detail (and dates) are in the stage tables of `docs/07-implementation-plan.md`.

### 3.1 Platform and accounts
- Sign in with a one-time code by SMS or email; sessions, refresh rotation, **access-token revocation**, step-up codes
  for sensitive actions, sign-in code limits (per destination, per address, per day, per foreign prefix, and a total
  ceiling), a 24-hour hold after a phone or email change, change phone and change email with codes.
- Organizations (businesses and organizers), roles and permissions, locations, legal entities, verification cases (KYB)
  with document upload and a review flow, staff roles for the admin console.
- Markets (Ethiopia first), market lifecycle and readiness gates, support contacts and **configurable support settings**
  (`beavent.support.*`), a catalogue of every tunable in `docs/ops/configuration.md`.

### 3.2 Booking services (the Fresha side)
- Catalogue (service groups, services, variants, add-ons), team, working patterns, closures, time off.
- An availability engine (`docs/08`), appointments (book, reschedule, cancel, no-show), policies and deposits,
  waitlist with offers, groups and series, intake forms and patch tests, client records (CRM) with merge.
- A business calendar with live updates, check-out at the counter (cash, gift cards, balance, split tender, discounts,
  tips), a cash drawer, receipts, products and stock.

### 3.3 Money
- Integer minor units plus currency everywhere; a double-entry ledger; orders, tax and fees; **ArifPay as the default
  provider and Chapa switchable**, both only against local stubs; seller balances and payouts; refunds (items, amount,
  cash, credit, online), customer refund requests, seller recovery and exposure caps, partner money reports,
  reconciliation; gift cards and customer balance; the **series-pass rule** (a whole-pass refund by the business gives
  back only the dates still to come).

### 3.4 Events and tickets (the Eventbrite side)
- Event authoring (drafts, languages, content, dates, places, ticket types, review and publishing), patterns and timed
  entry, classes with instructors and rooms held in the shared reservation ledger, series passes, shared venues,
  **cover images with alt text**, attendee questions, access codes, add-ons, pre-event caps, promo codes.
- Checkout (guest and signed in), the on-sale confirmation (redesigned to overlap confirmations), tickets with an opaque
  QR and a signed credential contract (`docs/09`), transfers with QR rotation, delivery by SMS, email and push,
  the wallet.
- Organizer operations: attendee list and export, sales numbers, pause, postpone, cancel an event or one date, take a
  ticket back, bulk refunds, pre-funding rules.
- Event reviews (admitted attendees only), customer and organizer reporting of a review, organizer replies, moderation.

### 3.5 Door and box office
- Scanner devices and event-scoped door staff, the signed incremental offline manifest, scan sync, re-entry, conflicts,
  manual lookup, live counters, **"who entered, at which gate"** on a used ticket, box office sales in cash with a drawer,
  partial cash refunds, door events for door staff.
- The door files on the business app are **encrypted at rest** (AES-GCM through `expo-crypto`, key in the keystore).
  This needs a new native development build and has never run on a device.

### 3.6 Discovery, notifications, marketing
- Search with filters and a map, marketplace listing and approval, profiles, follow, saved places and events, reviews
  for places, an in-app inbox, push (code complete, waiting for credentials), reminders and quiet hours.
- Marketing: campaigns by SMS, email and push with consent per channel, counted links and one-click stop, automations
  (book again, win-back, birthday), **segments with a live preview**, **conversions credited to the clicked message with
  revenue net of refunds** (gross shown beside it).
- **Partner widgets**: an embeddable booking widget and ticket widget with per-business allowed origins, framing only
  from those origins, no cookies, and a step-up code to change the origins.

### 3.7 Operations and quality
- Metrics, seven Grafana dashboards, 44 alert rules (the sign-in alert follows the configured ceiling), ten runbooks,
  backup and restore drill, migration rollback notes, load-test kit (`tools/loadtest`), security review notes against
  ASVS level 2 (`docs/security/`), gitleaks/OSV/npm audit workflow, a test-determinism guide (`docs/testing.md`) and
  four flaky tests fixed in December.

### 3.8 Screens that exist (all unverified on a device)
- **Web:** public site (home, search, venue page, event page, checkout, wallet, account, sign-in), business console
  (calendar, clients, menu, team, events with a wizard, sales, attendees, marketing with segments and conversions,
  verification, get paid, website booking and ticket widgets), admin console (markets and readiness, support settings,
  people actions, venues, approvals, moderation, event vendors: list, 360, listing suspension, vendor bookings and a
  staff cancel for one side, docs/11 §9), widgets.
- **Since 9 December** more screens exist: see section 12.2.
- **Consumer app:** Explore (Beauty and Events), search, venue and event pages, ticket checkout and order, wallet and
  ticket pass, booking flow, bookings, reschedule, cancel, waitlist, intake forms, reviews (venues and events), Saved
  (places and events), account, devices, change phone and email.
- **Business app:** Today, Calendar (with class dates), Checkout, Client, Walk-in, door pairing and scanning (online and
  offline), box office and cash drawer, refunds (including partial), events for door staff.

---

## 4. How to run it and see it

A full local stack was run on 9 Dec 2026 and then stopped. The recipe, with the traps that cost time:

1. **Services:** `docker compose up -d` (Postgres 5433, Redis, RabbitMQ, SeaweedFS, Mailpit, stubs). Use a **separate
   database, Redis database number and RabbitMQ vhost** for a demo, as `tools/loadtest/README.md` shows.
2. **API:** `cd services/backend && ./gradlew bootJar -x test`, then run the jar with the `local` profile on its own
   port. **CORS:** add the ports of the web and Expo dev servers to `--beavent.web.allowed-origins=...` or the browser
   version of an app answers "couldn't load".
3. **Sign-in codes** are not sent: the `log` SMS provider prints them in the API log. Find one with
   `grep "<phone>" api.log | tail -1`. Wait 30 seconds between code requests for the same number.
4. **Demo data:** `node tools/demo/seed-demo.mjs` (see `tools/demo/README.md`) creates three businesses, three events,
   a customer and a staff account with fixed phone numbers.
5. **Web:** `cd apps/web && BEAVENT_API_URL=... NEXT_PUBLIC_API_URL=... npx next dev -p <port>`.
6. **Apps in a browser:** `CI=1 EXPO_PUBLIC_API_URL=... npx expo start --web --port <port>` (works for a quick look).
7. **Apps on an iOS simulator:** **Expo Go cannot run these apps** (its built-in Worklets 0.13.0 does not match the
   app's 0.14.0). Build a real dev build: `npx expo run:ios --device <udid> --port <port>` with `EXPO_PUBLIC_API_URL`
   set, after giving `app.json` an `ios.bundleIdentifier`. Use a **new simulator** (`xcrun simctl create`) so you do not
   fight other projects. If the build fails with "resource fork, Finder information... not allowed" on
   `ExpoModulesJSI.framework`, run `xattr -cr node_modules/expo-modules-jsi` and build again.
8. **Stale typed routes:** after merging branches that add screens, delete the gitignored
   `apps/*/.expo/types/router.d.ts` or `tsc` reports routes that "do not exist".

A pilot dry run on real phones is written out step by step in [`docs/pilot/dry-run-checklist.md`](pilot/dry-run-checklist.md).

---

## 5. The Figma design is NOT implemented

> **Since 9 December:** the owner chose the Jacaranda gradient direction and a redesign landed (see section 12.1). The rest
> of this section is the history of why the first screens looked flat. `AGENTS.md` and `docs/design/beavent/` are being
> brought in line by the owner's decision of 25 December; read those, not the quotes of the old rules here.

**State this plainly: the screens in the apps and on the web were not built to look like the Figma design.** They were
built to the repository's written design standard, using the Figma frames only as a reference for structure.

**The file.** "Beavent consumer app: visual direction", file key `ZwbRlsjOrrYoQtV6MGPl0P`, created by an earlier Claude
session. Three pages: *Direction: Warm editorial* (the old direction A), *Direction B: Soft and smooth* (the chosen
consumer direction: phone frames B1 to B14, states ST1 to ST8, event states EV1 to EV5, web frames W1 to W7, W11 to W14,
W20 to W25), and *Business app (Direction B)* (BZ1 to BZ11, states BST1 to BST5, web W8 to W10, W15 to W19, W23).

**What exists in the repo.** `docs/design/figma-export/` has PNG exports: all phone frames at 2x, only about 10 of the web
frames. About 41 desktop frames are **missing** because the Figma Starter plan's call limit blocked the MCP and then the
REST API (`retry-after` of about 4.6 days from 9 Dec 2026, so retry after about 14 Dec). The export script is a small
Python loop over `GET /v1/images/{fileKey}` (4 frames per request, skips files that exist). A personal access token was
stored outside the repository at `~/.figma_token`; **revoke it in Figma when you no longer need it**.

**Why the look is missing.**
1. The owner said "it does not have to be Figma look exactly, but use a similar structure". The agents therefore built
   structure and left the look to the design system.
2. The written standard (`AGENTS.md`, `docs/design/beavent/`, DD9 and others) **forbids** much of what the Figma frames
   rely on: cards around items, gradients, decorative shadows, hero shapes, badge rows. Where the two conflicted, the
   agents followed the standard and listed the gap in the pull request.
3. Result: correct against the written rules, but flat. The running consumer app showed grey letter tiles instead of
   images, plain text rows on white, and little hierarchy. The owner called it unpolished and unattractive, which is fair.

**What is therefore not implemented from the Figma design (non-exhaustive):** the full-bleed and gradient hero cards,
rounded soft cards around items, venue and event imagery, the gold accent, avatars, progress segments on booking steps,
the digit boxes and numeric keypad on the code screen, Google and Apple sign-in buttons, the "Sales today" card and 7-day
chart on the business Today and Event sales screens, the telebirr and card payment tiles, the "Let in anyway (manager)"
override, the "Join the waitlist" and "Remind me" actions on event states, and every desktop console screen that depends
on the missing web frames. The pull requests of 9 Dec list their own gaps against the frames they used.

**Recommended way to implement it (highest leverage first):**
1. Decide which wins, the Figma look or the written standard. The recommendation is the Figma direction: then **update
   `AGENTS.md` and `docs/design/beavent/` to match**, or the next agent will undo the work.
2. Do the look **once, in the shared design system**: tokens in `packages/ui`, components in `packages/native` (every
   mobile screen uses them), and the web components. One pass there improves every screen. Add the missing pieces
   (icons for calendar, clock, phone and card; a segmented control; a progress bar; an image-led card).
3. Then walk the key journeys screen by screen against the PNGs (section 8).

---

## 6. What is not implemented, or only partly

### 6.1 Not built
- ~~Organization co-hosts~~: covered by the event's "Hosted with …" list (a name and an optional link per co-host, in
  the event content), which is what the owner's decision asked for: display only, no ticket or revenue rights. The
  `events.event_cohosts` table (a co-host that is a Beavent organization) is still unused.
- ~~**Venue merge**~~: built since (admin console, step-up, audited; design and decisions in docs/07 6.1, "Venue merge").
- **Manager override** on a used ticket ("let in anyway"); deferred until a real door has been watched.
- ~~Account download, delete and pause by the person~~ and ~~the pre-funding page~~: built since (section 12).
- **WhatsApp and Telegram** channels (adapters and stubs only; no accounts).
- ~~Waitlist and "remind me" for events~~: built since (#154, section 12).
- **Guest checkout inside the mobile apps** (decided: not for the pilot; the web has it).
- ~~Native calendar add~~: built (`expo-calendar`, approved 26 Dec 2026): the phone's own add-event screen on iOS and Android, with the Google Calendar link and the `.ics` file as the fallback.
- **Store releases**: EAS and signing files are written; real builds need the Apple and Google accounts.
- ~~Toolchain alignment~~: done since (#168): the Expo SDK 58 versions, one React (19.3.0) and one TypeScript (6.0.3)
  for the whole repo.
- **All desktop console screens that depend on the missing Figma frames**, built only from the written standard.

### 6.2 Built but incomplete
- **Push notifications:** code complete, waiting for native builds and credentials.
- **Real SMS and payment providers:** only stubs and the log SMS provider have ever run (D1, D2, D4).
- **Cancelled-date handling on the business calendar:** per-date state was added late; the business app shows it, but
  it has not been exercised.
- **Door files encryption:** needs a new dev build; a screen to tell the door manager about unreadable `bad-scan-*`
  files exists as a warning only.
- **Inbox targets for tickets:** waits for the owner's acknowledgement of an API contract change.
- **Mobile offline behaviour:** the apps keep little offline state (no cached appointments, saved lists in memory only).
- **Partner widgets:** the ticket widget's return from the payment provider needs a cookie the widget never sets, so the
  buyer returns to the widget tab or uses the texted link; account holders are not recognised inside the widget.

### 6.3 Known defects and rough edges
- On one shared simulator the consumer app's Explore showed "couldn't load places" while the API was reachable; the same
  app built fresh on its own simulator loaded the data. The cause was not found (the shared simulator's older build
  was loading its JavaScript from another project's Metro server). Check first-run behaviour on a real device.
- Open findings of the visual reviews are in `docs/design/screens-visual-review.md` (round 1 and round 2): for example
  header Back and Close sit high on web, offline with no saved tickets shows two "Try again" buttons, tertiary buttons
  are inset one gutter, the Amharic "Add to calendar" button is taller than "Directions".
- One unexplained `500` appeared once in `AccessCodeTests` during a local run and did not recur. If it shows up in CI,
  read that test's XML report.
- Several limits are hard-coded, not configurable: 60 per minute on the segment preview and 30 per hour on review
  reports (the owner's rule is that tunable numbers belong in `application.properties`).

### 6.4 Never checked by a person
- Any screen on a **real device**, in **all combinations** of light and dark, Amharic and English, phone and desktop,
  and 200% text. The two visual reviews rendered the apps in a browser against a mock API at 390 and 320 px only.
- Real **camera and QR scanning**, **payment redirects and returns**, **push**, **offline sync under real network loss**.
- **All Amharic text written by agents.** Sheets for a native speaker are in `docs/i18n-review/` (see its README for
  how corrections come back through `npm run i18n:review`).

---

## 7. Decisions the owner has made (do not re-ask)

**9 Dec 2026, first batch.**
1. Door files cipher: use `expo-crypto` AES-GCM if available (it is; built).
2. SMS ceilings must be configurable (`beavent.auth.otp.*` in `application.properties`; env overrides); the alert follows
   the configured ceiling (alert at 70% of it).
3. CSP: keep report-only until a staging environment exists, review for about a week, then enforce.
4. Series pass: all defaults, with one change (a whole-pass refund by the business gives back only the dates still to come).
5. Support hours and targets are configuration (`beavent.support.*`), defaults: 08:00 to 20:00 Addis daily while an event
   is on sale or running, otherwise 08:00 to 18:00 Monday to Saturday.

**9 Dec 2026, second batch.**
1. Conversion revenue is **net of refunds**, gross shown beside it.
2. Build "who entered, at which gate"; **defer the manager override**.
3. Co-hosts are display only in v1.
4. Changing widget origins needs a **step-up code**.
5. No guest checkout in the mobile apps for the pilot.
6. Add cover alt text; defer the venue merge.

**23 to 26 Dec 2026.**
1. Jacaranda identity (ivory canvas, violet gradient, champagne accent; AGENTS.md rule 2).
2. Full web vendor parity, self-service onboarding, admin console translated, privacy built with safe defaults.
3. A cancelled vendor booking's Beavent fee is only its share of what the vendor keeps (#158).
4. Toolchain alignment with Expo SDK 58 (#168) and the `expo-calendar` dependency (#170) approved.
5. Platform audit rows: staff limited to some markets see only rows tied to their markets (the safe default, #171).

**Earlier standing decisions:** 12-hour dual (Ethiopian and international) time, the English "Bookings" label in Amharic,
placeholder logo, the tab sets (DD2, DD13). See `docs/design/beavent/DESIGN_PHILOSOPHY.md` section 8.

### Still open for the owner
Whether to keep the written design standard or let the Figma look win (section 5); whether the person registering a door
phone is recorded as its staff member and whether a name typed at pairing is acceptable as a label; whether a cancelled
class date should still show its places left; hard-coded limits to make configurable; the owner-only items below.

---

## 8. What to do next (recommended order)

1. **Fix the look in the design system** (section 5). Highest value, because every screen inherits it.
2. **Walk five journeys by hand and fix what breaks:** sign in; browse and buy a ticket; book an appointment; business
   Today, Calendar and Checkout; door pairing, scanning and selling. Use the demo recipe (section 4) and screenshots, and
   keep a defect list. The owner reported that "features are not correct": get the specific cases from the owner.
3. **Run `docs/pilot/dry-run-checklist.md` on real phones and a real scanner**, with a build that has the door-file
   encryption. Record results in its table.
4. **Retry the Figma export of the missing web frames after about 14 Dec**, then build the desktop console screens.
5. **Native Amharic review** of `docs/i18n-review/`.
6. Then the open features of section 6.1, in the order the pilot needs them.

Do **not** add more features before 1 to 3 are done: the unverified surface is already large.

---

## 9. Only the owner can unblock

Hosting and the proxy rule (D5, D6, SEC-07), the SMS provider and the real ceilings (D4), payment provider sandboxes and
written terms (D1, D2), legal sign-off on the money model (D3), tax rates (D7), fee and plan prices (D8), Apple and Google
developer accounts (D11), push credentials, enforcing the CSP once staging exists, real-phone and real-scanner testing,
native Amharic review, the support contact (`beavent.support.contact`), refund and support policy decisions.

---

## 10. How the work was run (and how to run it again)

The platform was built by an orchestrating Claude session that ran many sub-agents in parallel, each in its own git
worktree and branch, and merged only when **all 11 CI checks were green**. The rules every agent was given are in
[`docs/handoff/agent-brief.md`](handoff/agent-brief.md): read them before starting any agent. The essentials:

- **One worktree per agent** (`../beavent-<lane>`), never the owner's main checkout; at most about 3 heavy agents (backend
  tests saturate the machine). The orchestrator pushes, opens the PR, watches CI and merges; agents commit locally.
- **Models:** Sonnet by default with effort matched to the task; Opus only for core auth, money or concurrency design.
- **Quick local checks, full checks in CI.** CI runs the whole backend suite, the JS checks, the API contract check
  (oasdiff: additive changes only; closed enums must not gain values: use the extensible-enum form), the database
  baseline and the image builds.
- **Conflicts:** the message catalogues `packages/i18n/src/messages/en.ts` and `am.ts` and `docs/07` collect appended
  blocks from every lane, so merges conflict at the end of the file: keep both sides (delete the conflict markers),
  re-run `npm run api:spec` for generated files, then typecheck. After merging `main`, recompile and re-run the checks.
- **Things that failed CI and are now rules:** a new table that references clients must be added to
  `ClientMerge`; a table with `updated_at` needs the `touch_updated_at` trigger (schema lint); money columns need a
  currency column; prettier must pass on YAML and JS files you touch; tests must not depend on time of day, counts a
  sweep can change, the first page of a shared list, or random addresses (use `TestAddresses.next()`).
- **Do not loosen a CI check, a rate limit or a permission to get green.** The permission classifier also blocks
  unrequested changes to CI exemptions and some `git commit` calls by sub-agents; the orchestrator commits then.
- **Process hygiene:** every wait must be bounded; never `until grep` without a limit; `sleep` chained to a command is
  blocked; do not use broad `pkill -f` patterns (one killed the owner's own dev server on 9 Dec); the shared Docker
  services (Postgres, Redis, RabbitMQ) are reused, so give a demo its own database, Redis number and vhost and drop them.
- **GitHub API rate limit** is shared (5000 per hour); poll sparingly.

---

## 11. Pull requests of the last stretch (for orientation)

#55 to #75: payment performance, flaky-test sweeps, checkout extras, classes and series passes, door and box office,
security lows, marketing, account support actions, event reviews. #76 to #81: email change, conversions and segments,
door API gaps, configurable support and sign-in alert, series-pass refund rule, door-file encryption. #82 to #99: the
business door screens, ticket checkout, account security, booking parity, Today and Calendar, console segments,
admin readiness and people, verification page, reschedule and waitlist, event reviews, class calendar, Amharic review
sheets, booking widget, plan status. #100 to #110: widget step-up and cover alt text, net-of-refund conversions, who
entered, the event page sold in the app, API gaps (class state, 429 reason), Saved events, ticket widget, live segment
preview and review reports, visual QA round 2, the pilot dry-run checklist.

---

## 12. State on 27 December 2026

Pull requests #111 to #182, all merged into `main` with the 11 CI checks green. This section corrects sections 1 to 11
where they are out of date. `git log --merges` has the full list of pull requests; the ones that changed what a person
can do are below.

### 12.1 What changed since 9 December

- **Look.** The owner chose the Jacaranda gradient brand; the redesign, new app icons and several visual QA passes
  landed in #111 to #141 (#130, #131, #135, #137, #140, #141). Demo data has free-licence photos (#142,
  `tools/demo/photos/`, credits in `CREDITS.md`, demo only).
- **Email and push.** ZeptoMail for transactional email and Expo push are built (#138); both still need the owner's
  accounts, credentials and DNS (section 9).
- **Self-service onboarding (#146).** Organizers and event-services businesses sign themselves up. The first question
  is what the person will do (appointments, events, event services). Staff can change it afterwards in the admin
  console (`PUT /v1/admin/orgs/{orgId}/capabilities`, fresh code and a reason, audited). The owner has an API call for
  it but no screen yet. See [`pilot/partner-onboarding.md`](pilot/partner-onboarding.md).
- **Admin pre-funding page (#146).** Finance records an organizer's advance payment in the admin console ("Record a
  pre-funding"); it no longer needs the API.
- **Backend gaps closed (#143):** team invitations end to end (the web page `/{lang}/invitations/accept`), door
  re-pairing when the answer was lost, configurable limits, `.ics` calendar links, inbox ticket targets, cover alt text.
- **Account privacy (#144):** download your data (ZIP, fresh code), pause, and delete with a 14-day grace period;
  financial records are kept (`RetentionPolicy`, settings `beavent.privacy.*`).
- **Public web and account (#145):** event reviews, postponed and cancelled events for ticket holders (the public event
  has an optional `postponement`), account security (devices, change phone and email), map card, sitemap, Amharic and
  English only.
- **Event vendors, full parity (#147, #150, #151):** the public directory, vendor pages, quote requests and account
  quotes and bookings on the web (#147); the web business console for vendors, with requests, quotes, bookings,
  availability, profile and packages (#150); admin oversight, listing suspension, vendor bookings with a staff cancel
  and vendor reviews, migration `V9_33` (#151, docs/11 §9).
- **Consumer app (#148):** postponed events with keep or refund, gift cards, map card, offline lists, both calendars,
  short time chips, exact money input.
- **Business app (#152):** inbox (and a bell in the web console), clients, waitlist, choosing the place, translated
  refusals, exact money input.
- **Tests (#149):** the end-to-end and screenshot suites pass again; three product bugs fixed (claim notice, step-up
  crash on a Node server, refund result).

### 12.2 The polish pass and what followed (#153 to #160)

- **My gift cards.** New `GET /v1/me/gift-cards` lists the cards a person bought and the cards sent to them, with
  the business, balance, expiry, state and the last four characters of the code, never the code itself. A card sent to
  someone is hidden from them until it is delivered; the sender sees the amount but not the balance. Additive, no
  migration, tested in `GiftCardApiTests`. A "Gift cards" list is in the consumer app (Account) and on the web account
  pages (`/{lang}/account/gift-cards`), with every state. Shared rules in `@beavent/venue/gift-cards`.
- **Refusals in the page's language.** The web's `problemText` (English sentence from the server) is gone; every
  action uses `problemMessage` from `@beavent/i18n`, which picks the translated sentence for the problem code.
- **Oromo** is no longer offered in the web console language switch or the content-language filter (stored Oromo
  content is untouched, and an old filter value still works).
- **Console date and time fields** show which calendar they use and read the choice back in both calendars (Ethiopian
  date, Ethiopian clock). Done for the event pages of the console (steps, operations, tickets, checkout setup,
  patterns).
- **Admin sign-in** uses the console's warm colours in dark mode.
- **Copy:** the marketplace requirement fits event vendors; every empty tab of the vendor request list has a hint.
- **Vendor booking cancel fee (owner decision 25 Dec 2026):** Beavent's fee is the share of what the vendor keeps; a
  cancelled booking's rest is not due and carries no fee. The fee on the unpaid rest is waived at the cancellation
  (`REVERSED` + `ASSESSED` + `WAIVED` assessments, no ledger posting), the rest link answers `409 BOOKING_CANCELLED`,
  the screens say the rest is not due, old cancelled bookings are corrected once by the vendor worker. No migration
  (docs/11 §4).

- **Waitlist and "remind me" for events (#154).** When a ticket type sells out, people can join its waitlist; a
  freed or returned ticket is offered to the next person and held for them; "remind me" tells people when sales open.
  Refunds return their tickets to stock. Organizers see counts per ticket type and date on the event page. Migration
  `V9_35`.
- **Polish 2 (#155).** The owner sets what the business does (appointments, events, event services) on the settings
  page ("What you do on Beavent"); every console form uses `DateInput` and `TimeInput` (both calendars); marketing
  "send later" is in Addis time; Oromo is gone from the app language lists.
- **Amharic pass (#156, #159).** One spelling for ticket (ትኬት) and for text message; dead keys removed;
  `docs/i18n-review/TERM-DRIFT.md` lists the terms to settle with a native speaker. The review tool
  (`tools/i18n-review`) now reads and writes every part file, not only `am.ts` and `en.ts`; sheets regenerated.
- **Business app gaps (#157).** Place reviews (reply, report) and earnings screens in the business app; long status
  labels wrap; waitlist rows show both calendars.
- **Event reviews for organizers (#160).** The web console's Reviews page has a Places · Events switch (only the scopes
  the business's capabilities allow), an event filter and a "Reviews of this event" link from each event; the business
  app's Reviews screen has the same switch. Event-review notices open the events scope (inbox target
  `BUSINESS_EVENT_REVIEWS`); in the business app, place-review notices now open the app's Reviews screen instead of the
  website. The demo seed has a past event with five reviews.

- **Business app and calendar gaps (#162).** An event picker on the business app's Reviews screen; business push
  notices for reviews open it; both calendars on review captions and vendor-booking lines; console tables (event
  Sales, Waitlist, Rota) stack into labelled rows on phones (`components/StackTable.tsx`); the Reviews screens are in
  the screenshot suite.
- **Waitlist offer by hand (#163).** The front desk picks a waiting client and offers a free time (web console and
  business app), held and sent like the automatic offer (`POST /v1/orgs/{orgId}/waitlist/{entryId}/offer`).
- **Venue merge (admin console).** Staff merge a duplicate shared venue into the one kept, with a fresh code and a
  reason (audited, can't be undone). Dates, seat maps and locations move; tickets already issued keep the place they
  were sold with (`events.tickets.sold_at_place_id`, migration `V9_36`). Design in docs/07 6.1.
- **Both calendars everywhere (#165).** The business app's Events list, the vendor lead's "asked on" line, the waitlist
  offer confirmation and "held until", client and finance lines and the booking review times show both calendars and
  both clocks.
- **End-to-end suite repaired (#166).** All 64 journeys pass in one run (13 min, 3 workers); the three flaky specs
  were fixed (shared names across workers, a database crash, the test stack's own per-address rate limits) and pass
  10 times in a row. `tools/e2e/README.md` has the warm-up, the rules for writing specs and the durations. The
  console calendar's visit panel has one gradient button.
- **Findings of that run (#167).** The web event page keeps its tickets card with an error and "Try again" when the
  tickets fail to load; "List your business" on the landing page is a secondary button; the ticket picker's bar is
  sticky on phones only; the apps' web tab bar works again (tabs were not pressable) and no longer wraps in Amharic;
  step-up right after sign-in shows a countdown and sends by itself.
- **Small gaps (#169).** The resend wait (`retryAfterSeconds`) is the time left, not the whole delay; the countdown is
  on every step-up screen; long times wrap inside the time chips; a desk booking, move or by-hand offer outside opening
  or working hours says so (`SLOT_TAKEN` with reason `OUTSIDE_WORKING_HOURS`); a journey spec covers the venue merge.
- **Toolchain (#168)** and **native calendar add (#170)**: see section 6.1. The calendar change needs a new
  development build.
- **Admin console (#171).** The Audit log page has a Platform tab for rows that belong to no organization (venue
  merges, staff roles, market settings, fee policies; `GET /v1/admin/audit-log?platform=true`). Staff limited to some
  markets see only the rows tied to their markets; rows with no market stay hidden from them (owner: keep the safe
  default, 26 Dec 2026). Every admin table stacks into rows on phones.
- **Figma web vendor frames (#173, #174).** WV-01 to WV-22 (public site, customer account, business and admin consoles)
  are in the Figma file and listed in `docs/design/figma-v2/FRAMES.md`; they are the reference for those screens.
- **One gradient button per screen (#175, #176).** A crawl of 492 web pages found none with more than one. Buttons in
  rows (admin queues, review decisions) are secondary; where a screen had no obvious main action the gradient went to
  Add note (client page), Close drawer (cash) and Send now (campaign draft). The phone "Show map" pill is neutral. The
  business sign-in and invitation panels use the `Wordmark` instead of hand-made gradient text.
- **Apps and web polish (#177).** iOS system texts of the consumer app in Amharic (calendar prompt, app name ቢቨንት);
  the unused Face ID text is gone from both apps. The audit log's date column stays on two lines; the event page tabs
  wrap so "Review and publish" is not cut. The screenshot suite passed 51/51 in one uninterrupted run.
- **Backend test flakes, root causes (#178).** A Redis that does not answer is 503 with `Retry-After` (it was 500, and
  is declared on the code request); tests allow Redis 10 s (production keeps its 500 ms fail-fast); the email and push
  tests share one application context; the waitlist sweep no longer gives a freed time to someone behind an earlier
  entry; three tests wait for an outcome instead of reading a row early. Three full runs in a row passed.
- **Venue merge (#179).** An archived duplicate can be merged (the venue kept must be active); names of venues merged
  earlier follow to the kept venue; making a draft's dates again locks the venue before the event, the order a merge
  takes, so new dates never land on a merged venue (and choosing a shared venue cannot deadlock with a merge).
- **Waitlist sweep (#180).** Entries are taken in turns (`last_checked_at`, migration V9_37), so entries that cannot be
  satisfied no longer keep newer ones from being reached; a run takes batches for at most 2 s (the scheduled jobs share
  one thread); the person who joined first keeps a time however long the list.
- **Polish 5 (#182).** The admin Audit log fits at 1280 px (short ids with the full value on hover, codes that break at
  dots, wrapping change JSON); admin dates break only between date and time. 72 message keys nothing read are gone
  (the review tool now finds keys with hyphens, which it had wrongly listed as unused). The screenshot suite covers the
  main admin pages in both languages, themes and widths, and fails if an admin table scrolls sideways at 1280 px.

### 12.3 What is left

- **Never looked at on a real device** (section 6.4 still holds): screens, scanning, payments, push, offline sync. All
  checks of this stretch were in a browser (the web, and the apps through React Native Web) or on a simulator.
- **Not built (section 6.1):** a Beavent organization as co-host (the free-text list covers the decision), the manager
  override at the door (deferred until a real door has been watched), WhatsApp and Telegram, store releases.
- **Needs an owner decision:** with the per-address rate limits, every visitor of the web reaches the API from the web
  server's one address until the edge forwards the client address (SEC-07, hosting D5/D6); #167 shows an error with a
  retry instead of hiding the tickets, but the limit is still shared.
- **Smaller gaps:**
  - Old tickets' calendar links follow the date to the kept venue after a merge.
  - The native tab labels stop growing at 1.3x font size (so "Bookings" is not cut at 200 %).
  - Android and the iOS 16 permission prompt of the calendar add were never run; the business app's camera prompt
    spells the brand ቤቬንት where everything else has ቢቨንት (open in `docs/i18n-review/TERM-DRIFT.md`).
  - The admin Audit log's Change column shows raw JSON; on phones its action codes can still break mid-word, and the
    admin header (roles, language, sign out) takes about 200 px on every page. A refund note is English server text in
    the Amharic console; "Events to review" has an uneven gap between its tabs.
  - Waitlist: the check that an earlier entry wants the same time runs one availability lookup per overlapping earlier
    entry (fine at pilot volumes, grows with the square of one busy day's list); a later person whose earliest free
    time is wanted by an earlier one gets no offer in that turn, even with a later free time.
  - Rate limiter: if Redis times out between counting and setting the expiry, that window's key keeps no expiry (it
    only costs memory).
- **Accepted behaviour, not a bug:** a vendor booking paid in several online payments can differ from the fee on the
  whole quote by one santim per extra payment (each payment's share is rounded on its own, as for every split payment,
  docs/04 §11). There is no dispute tool for vendor bookings (docs/11 §10).
- **Tests:** the journeys pass in one run (#166); the screenshot suite (52 specs, now with the main admin pages, and its
  Today steps safe late in the evening) passes, though on a loaded machine the box office and checkout forms specs can
  hit their 60 s time-out (they pass alone); a run that itself crosses midnight in Addis could still fail. The backend
  flakes were traced and fixed (#178). CI's report-only dependency scan can fail on a Maven Central 429; re-run that
  job.
- **Only the owner can unblock:** unchanged (section 9), plus ZeptoMail (sending domain, SPF and DKIM), Expo push
  credentials and `eas init`.
- **Amharic review.** Everything agents wrote in Amharic since 9 December still needs a native speaker
  (`docs/i18n-review/`, with `TERM-DRIFT.md` first).
