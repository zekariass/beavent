# Releasing Beavent

Plan step 9.6. Everything here that can be prepared without a hosting provider or a developer account is in the repository; the rest is marked **Owner** (a decision or an account only the owner can give) or **Needs hosting**. Nothing in this repository has built for a store or deployed to production yet.

Contents: [1. What is in the repository](#1-what-is-in-the-repository) · [2. First store submission](#2-first-store-submission-checklist) · [3. Build and submit commands](#3-build-and-submit) · [4. Web and API production deployment](#4-web-and-api-production-deployment-checklist)

## 1. What is in the repository

| File | What |
|---|---|
| `apps/public-mobile/eas.json`, `apps/business-mobile/eas.json` | EAS profiles `development` (development client, internal, iOS simulator build), `preview` (internal distribution, for testers) and `production` (store builds, `autoIncrement`). Each profile has its own update channel and its own EAS environment (`development`, `preview`, `production`). `appVersionSource` is `remote`: EAS keeps the build number, so no commit is needed per build. No secrets. |
| `.github/workflows/mobile-release.yml` | Manual (`workflow_dispatch`) build: inputs `app`, `profile`, `platform`; installs EAS with `expo/expo-github-action@9.0.2`; runs `eas build --non-interactive --no-wait`; stops with a clear message when the repository secret `EXPO_TOKEN` is missing. It builds, it does not submit. |
| `apps/*/app.json` | Names, `scheme`, icons, splash, permission texts. `ITSAppUsesNonExemptEncryption: false` is set (the apps use only the platform's HTTPS; answer the export-compliance question "exempt" accordingly: **Owner** confirms with counsel when D11 is done). |

Current identity (read from the files; nothing was invented):

| | Consumer app | Business app |
|---|---|---|
| Expo name | `Beavent` | `Beavent Business` |
| Slug / URL scheme | `beavent` / `beavent://` | `beavent-business` / `beavent-business://` |
| Version | `1.0.0` | `1.0.0` |
| iOS bundle identifier | **not set. Owner (D11)** | **not set. Owner (D11)** |
| Android package | **not set. Owner (D11)** | **not set. Owner (D11)** |
| EAS project id (`extra.eas.projectId`, `owner`) | **not set**: created by `eas init` under the owner's Expo organisation | **not set** |
| Amharic store name | **Owner** (the consumer app has no `locales` file yet) | **Owner** (the `locales/am.json` holds only the camera text) |

Bundle identifiers and package names cannot be changed after the first store upload, so they are the owner's decision and are not guessed here. When chosen, add `ios.bundleIdentifier` and `android.package` to each `app.json` (reverse-domain of a domain the company owns) and run `eas init` in each app folder (this writes `extra.eas.projectId` and `owner`).

`EXPO_PUBLIC_API_URL` (the API the app talks to) is read at build time (`packages/native/src/app-context.tsx`, the business door provider). It is **not** in `eas.json`: set it per environment in EAS (`eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://... --visibility plaintext`), for `preview` the staging API, for `production` the production API. It is public by nature (it is compiled into the app); never put a secret in an `EXPO_PUBLIC_*` variable.

Update channels are in `eas.json`, but over-the-air updates only work once `expo-updates` is added to an app. It is not installed and **no dependency was added** (AGENTS.md: ask first). Until then a change needs a new build.

## 2. First store submission checklist

### Accounts and names (D11, Owner)

- [ ] Apple Developer Program, an organisation account (needs a D-U-N-S number; allow 1 to 3 weeks) and an App Store Connect admin who is not one person's private address.
- [ ] Google Play Console, an organisation account (identity and a developer verification; a new personal account must run a closed test with 12 testers for 14 days before production, an organisation account does not).
- [ ] Expo organisation (for EAS) and an access token with build rights, saved as the repository secret `EXPO_TOKEN` (Settings, Secrets and variables, Actions).
- [ ] Bundle identifiers and package names (section 1), the same across iOS and Android.
- [ ] App names, in **Amharic and English**, for both apps; subtitle (iOS) and short description (Play). The English names today are `Beavent` and `Beavent Business`. Amharic text is reviewed by a native speaker (plan 0.5) before it is submitted. Check at submission which store languages each store offers for Amharic metadata; if one has none, the listing is English there and Amharic is shown in the app. The English "Bookings" label in Amharic is an owner decision already recorded in `docs/design/beavent/DESIGN_PHILOSOPHY.md` §8.
- [ ] Support email and support URL, marketing URL (the web platform's public site).
- [ ] **Privacy policy URL**: published at a stable HTTPS address in Amharic and English (the market's published terms and privacy notice are an activation gate, plan 9.5 and doc 06 §4; `ref.legal_documents`). Both stores require the URL in the listing and in the app's account screen. **Owner and counsel**.
- [ ] A way to **delete the account in the app** (both stores require it): consumer app Account › Sign-in and security › Your data; the account-deletion web URL for Play is `/en/account/data` (and `/am/account/data`). Rules, settings and what is kept: [security/data-protection.md](security/data-protection.md). Legal review of the defaults is still pending.
- [ ] Signing: let EAS manage credentials (iOS distribution certificate and provisioning, Android upload keystore) the first time `eas build --profile production` runs interactively **once** by the owner (`eas credentials`), because `--non-interactive` cannot create them. Back up the Android upload keystore details in the company password manager. Enrol in Play App Signing.
- [ ] Sign in with Apple is required on iOS because the apps offer Google sign-in (`APPLE_CLIENT_IDS` / `GOOGLE_CLIENT_IDS` on the API); the Apple service id and the Google OAuth client ids are created with the accounts above, and the same ids are set on the API.
- [ ] Push notifications (Expo push service; both apps): one Expo project per app (`eas init` in `apps/public-mobile` and in `apps/business-mobile`, or set `EAS_PROJECT_ID` as an EAS environment variable), an Apple APNs key and a Firebase project (FCM v1 service-account key) uploaded to **each** project (`eas credentials`), a new native build (the push module is native), and `EXPO_PUSH_ACCESS_TOKEN` on the API if enhanced push security is turned on at Expo. Test with a real phone: sign in, turn push on, make a booking or buy a ticket, tap the notification (it must open the booking, also from a closed app).
- [ ] Email (ZeptoMail): add and **verify the sending domain** in ZeptoMail (SPF and DKIM records in DNS, and a return-path/bounce domain if offered); create a Mail Agent and copy its **Send Mail token** into `ZEPTOMAIL_TOKEN` (secret manager); set `EMAIL_PROVIDER=zeptomail`, `EMAIL_FROM_ADDRESS` (an address on the verified domain), `EMAIL_FROM_NAME`, optionally `EMAIL_REPLY_TO`, and `ZEPTOMAIL_API_URL` for the account's region (default is the `.com` host). Add a webhook in the agent pointing to `https://<api>/v1/hooks/zeptomail` for hard bounce and feedback-loop events, and put its Authentication Key in `ZEPTOMAIL_WEBHOOK_SECRET`. Send a test sign-in code to an address you own and check it lands in the inbox, in light and dark mode. Marketing campaigns by email stay **off** (`EMAIL_MARKETING_PROVIDER=disabled`): ZeptoMail is for transactional mail only; choose a separate marketing sender first.
- [ ] Maps: the consumer app uses `expo-maps` (Google Maps on Android needs an API key in `android.config.googleMaps.apiKey`; Apple Maps on iOS needs none). **Owner**: create the key restricted to the package name and its signing certificate; add it through an EAS environment variable, not the repository.

### What the apps collect (derived from the code; answers for both stores)

Read from: `apps/public-mobile/src`, `apps/business-mobile/src`, `packages/native`, doc 03 §5, `docs/security/asvs-l2-review.md`. No analytics or advertising SDK is installed (checked in both `package.json` files), nothing is used for tracking, nothing is sold. Counsel confirms the final wording.

| Data | Consumer app | Business app | Why | Linked to the person | Apple category | Google category |
|---|---|---|---|---|---|---|
| Phone number, email address | yes (sign-in code, receipts) | yes (staff sign-in) | Account, sign-in, booking and ticket messages | yes | Contact Info: Phone Number, Email Address | Personal info: Phone number, Email |
| Name | yes (given name first) | yes | Account, shown to the business | yes | Contact Info: Name | Personal info: Name |
| Bookings, orders, tickets, favourites, reviews | yes | n/a (business side: appointments, clients) | The service itself | yes | Purchases; User Content (reviews) | Financial info: Purchase history; App activity |
| Payment details | **no card data in the app**: payment happens on the provider's page (`Linking.openURL(redirectUrl)` to ArifPay or Chapa) | no | Payment | the provider holds it | (Payment info is collected by the provider, not by us) | Same: not collected by the app |
| Push token (Expo) and device name/model (door scanner pairing uses `expo-device`) | yes (token) | yes (token, device name) | Notifications; pairing a scanner | yes | Identifiers: Device ID (push token); Usage: none | Device or other IDs |
| Photos / files | no | no (uploads go through the web console) | n/a | n/a | none | none |
| Location | **not collected**: the app has no location permission; "near me" uses the city the user chooses (landmark-first addresses) | no | n/a | n/a | none | none |
| Contacts, calendar, microphone, health | no | no | n/a | n/a | none | none |
| Crash and diagnostic data | none by us (no crash SDK); the stores' own crash reports are Apple and Google's | none | n/a | n/a | Diagnostics: none | none |
| Camera | no | yes: reads a ticket QR at the door; nothing is saved or sent except the scanned code | Check-in | the scan result is recorded against the ticket | none (not stored as an image) | none |

Everything is encrypted in transit (HTTPS) and the person can download their data and ask for deletion (Your data in the app and on the website; [security/data-protection.md](security/data-protection.md)). Tokens are kept in the platform secure store (`expo-secure-store`: Keychain / Keystore). Declare "data not used for tracking" on iOS. On Google Play's Data safety form answer "data is encrypted in transit: yes" and "users can request deletion: yes".

### Permission strings

| Permission | App | Text (already in the code) | Notes |
|---|---|---|---|
| Camera (`NSCameraUsageDescription`, Android `CAMERA`) | Business | "Beavent Business uses the camera to read the QR code on event tickets at the door. Nothing is saved." English in `app.json`, Amharic in `apps/business-mobile/locales/am.json` | Microphone and audio recording are switched off in the plugin options. |
| Notifications (iOS prompt, Android 13 `POST_NOTIFICATIONS`) | Both | The system prompt has no custom text. Ask in context (after a booking), never on first launch (already how `push.ts` works: it asks when the person turns on reminders). | Android notification colour `#0B6B53` is set for the consumer app. |
| Screen brightness (`expo-brightness`) | Consumer (ticket pass) | **No permission and no string**: it changes the app's own window brightness while a ticket is shown and restores it (see the comment at the top of the file that imports it). No `WRITE_SETTINGS`. | If a build's manifest ever shows `WRITE_SETTINGS`, stop: it must not. |
| Location, contacts, photos, microphone | neither | not requested | Do not add without updating this page, the store forms and the privacy policy. |

After the first build, check what actually ended up in each binary: Android `aapt dump permissions` of the `.aab`/`.apk`, and iOS `Info.plist` from the `.ipa`. Compare with this table.

### Listing material

- [ ] Screenshots, phone size at least, **light mode, Amharic and English** for each store language: iOS 6.9-inch and 6.5-inch iPhone sets (iPad sets only if `supportsTablet` is on: it is not set in `app.json`, so Expo's default applies: decide and set it **Owner**), Play phone screenshots (2 to 8) and a feature graphic (1024 x 500). Consumer app: Explore (services and events), a venue page, booking summary with the all-in price, a ticket pass with the QR, Bookings. Business app: Schedule, a visit, the door scanner (Scan), More. Take them from the visual-QA run (`npm run visual -w @beavent/e2e`) or the simulator with demo data; no real people's data, no emoji overlays, no stock images (AGENTS.md).
- [ ] App icon 1024 x 1024 without transparency (the placeholder logo is an owner decision, `DESIGN_PHILOSOPHY.md` §8; the repository icons are placeholders until then).
- [ ] Description, keywords (no competitor names), category: Lifestyle or Shopping for the consumer app and Business for the business app (Owner confirms), promotional text, "what is new".
- [ ] **Age rating** questionnaires: the consumer app sells event tickets and personal-care appointments, has user-written reviews (moderated: `trust.moderation_actions`) and no gambling, no adult content, no unrestricted web view. Expected: 4+ on iOS with "user generated content" noted (Apple's new rating questions may give 12+ or 9+); Google IARC: teen or everyone 10+ is likely. Answer honestly in the form; **Owner** reviews. Alcohol-serving venue events: do not promote alcohol in screenshots.
- [ ] Content rights and "uses encryption" answers (exempt, section 1).
- [ ] **Review notes with a demo account**: the apps sign in with a one-time code sent by SMS, which a reviewer cannot receive. Provide a **reviewer account that accepts a fixed code** in the review environment (a dedicated test phone number that the API recognises in a non-production environment only is **not built**: decide with engineering how reviewers sign in: either a real number the owner controls and forwards, or a reviewer sign-in switch in the staging API; production must not have a bypass). Write the steps: open the app, choose a venue, book, pay with the provider's sandbox (the sandbox needs `PAYMENT_ENVIRONMENT=SANDBOX`, so the review build points at the staging API), see the ticket. Business app: the reviewer account must be a staff member of a demo business with an event and a door device that can be paired. Include a short video of the door scan on a real ticket.
- [ ] Review contact: a person who can answer within a day, phone and email.
- [ ] Testing: an internal TestFlight group and the Play internal track with the `preview` profile before `production`; the checklist of `docs/testing.md`; install on at least one low-end Android phone and one older iPhone; check Amharic text rendering and font scale 200 %.
- [ ] Bundle budget: `npm run bundle:check -w @beavent/public-mobile` passes (CI runs it).

## 3. Build and submit

Run from the app's folder, with `EXPO_TOKEN` in the environment (or logged in with `eas login`). These commands are not run by this repository's CI; the manual workflow does the first one.

```bash
# One time, by the owner, in each app folder
npx eas-cli@latest init                       # creates the EAS project, writes extra.eas.projectId and owner
npx eas-cli@latest credentials                # iOS and Android signing, push keys

# Test builds
npx eas-cli@latest build --profile preview --platform all
npx eas-cli@latest build --profile development --platform ios     # simulator development client

# Store builds (or run the workflow "Mobile release" with profile production)
npx eas-cli@latest build --profile production --platform all --non-interactive --no-wait

# Submit the finished builds (App Store Connect API key and a Play service account key are set up once in EAS)
npx eas-cli@latest submit --profile production --platform ios --latest
npx eas-cli@latest submit --profile production --platform android --latest
```

`eas.json` has an empty `submit.production` on purpose: it needs the Apple `ascAppId`, the team and the Play track, which exist only after D11. Add `submit.production.ios.ascAppId` and `submit.production.android.track` (start with `internal`, then `production` with a staged rollout of 10 percent) when the apps exist in the consoles. Never commit a service-account JSON or an `.p8` key.

Workflow: Actions, "Mobile release", Run workflow, choose `app`, `profile` and `platform`. It queues the build and returns; the link is in the log and on expo.dev. Store builds of both apps use the same version number only by habit: bump `version` in `app.json` for each store release (the build number is automatic).

Release order: preview build, testers sign off on the checklist, production build, submit to TestFlight and the Play internal track, review, staged rollout, watch the API dashboards ([ops](ops/README.md)) for the first day. If the API changed in a way an older app cannot use, the migration and the API ship first and stay compatible with the live app version ([ops/migration-rollback.md](ops/migration-rollback.md)).

## 4. Web and API production deployment checklist

Needs hosting (D5, D6): none of this has been run. The images build in CI: `docker/next-app.Dockerfile` (web; `ADMIN_PATH` is read at run time) and `services/backend/Dockerfile` (API).

**Before the first deployment**

- [ ] Hosting, region, domain names and TLS chosen (D5, D6). API on its own host name; the web platform on the public host name.
- [ ] PostgreSQL 17 with PostGIS 3.5 and the extensions `pgcrypto`, `btree_gist`, `pg_trgm`, `citext`, `unaccent`, `ltree`; point-in-time recovery switched on and a restore drill passed there ([ops/runbooks/backup-restore.md](ops/runbooks/backup-restore.md)). Redis, RabbitMQ, S3-compatible storage with two buckets (public and private), ClamAV reachable by the API.
- [ ] The edge **overwrites** `X-Forwarded-For` with the address it saw (SEC-07, plan 9.5, [asvs review](security/asvs-l2-review.md)), and the API is reachable only from the edge. Then switch the API to `server.forward-headers-strategy=native` with `server.tomcat.remoteip.internal-proxies` set to the edge's addresses (a code change in `application.properties`, not yet made). Test: send a request with a made-up `X-Forwarded-For` and confirm the per-address limit counts the real address.
- [ ] The edge does **not** route `/actuator/*` to the internet (only `/actuator/health` may be public); Prometheus reaches the API on the private network.
- [ ] Secrets are in the host's secret manager, not in images, `eas.json`, the repository or CI logs.

**Environment: API** (names from `application.properties`; those without a default must be set or the API does not start)

| Variable | Notes |
|---|---|
| `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD` | The schema owner, used by Flyway at start-up only |
| `DB_APP_USER`/`_PASSWORD`, `DB_IDENTITY_USER`/`_PASSWORD`, `DB_SYSTEM_USER`/`_PASSWORD` | The least-privilege login roles (members of `beavent_app`, `beavent_identity`, `beavent_system`); create the logins and grant the roles once. A separate read-only login for analytics (`beavent_readonly`) |
| `AUTH_SECRET_KEY` (base64, 32 bytes or more), `AUTH_JWT_SIGNING_JWK` (private EC P-256 JWK with a `kid`), `SECRETS_KEY` | Generate fresh ones for production; losing `SECRETS_KEY` loses the encrypted values |
| `REDIS_HOST`, `REDIS_PORT`, `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USER`, `RABBITMQ_PASSWORD` | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET_PUBLIC`, `S3_BUCKET_PRIVATE`, `FILES_PUBLIC_BASE_URL` | The public bucket is served by a CDN at `FILES_PUBLIC_BASE_URL`; the private bucket (KYC files, treatment records) must not be public |
| `FILE_SCANNER=clamav`, `CLAMAV_HOST`, `CLAMAV_PORT` | Never `eicar` in production |
| `PUBLIC_API_URL`, `PUBLIC_WEB_URL`, `PARTNER_PORTAL_URL`, `WEB_ALLOWED_ORIGINS` | Exact origins, no wildcard |
| `PAYMENT_PROVIDER`, `PAYMENT_ENVIRONMENT` (`SANDBOX` until the market is activated, then `LIVE`), `PAYMENT_REQUIRE_SELLER_READINESS=true` | `LIVE` only after the activation gates (plan 9.5) |
| `ARIFPAY_API_KEY`, `ARIFPAY_BASE_URL`, `ARIFPAY_CREATE_PATH`; `CHAPA_SECRET_KEY`, `CHAPA_WEBHOOK_SECRET`, `CHAPA_BASE_URL` | Provider accounts D1; the webhook URL registered at the provider is a public HTTPS URL of the API |
| `SMS_PROVIDER`, `PUSH_PROVIDER`, `EXPO_PUSH_ACCESS_TOKEN` | D4 for SMS; the local stub must not be selected |
| `EMAIL_PROVIDER=zeptomail`, `ZEPTOMAIL_TOKEN`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `ZEPTOMAIL_API_URL`, `ZEPTOMAIL_WEBHOOK_SECRET`, `EMAIL_MARKETING_PROVIDER` | The API will not start with `zeptomail` and no token or sender. Details in [ops/configuration.md](ops/configuration.md#email-and-push-platformmessaging-commsinternal) |
| `GOOGLE_CLIENT_IDS`, `APPLE_CLIENT_IDS` | The same ids the apps are built with |
| `METRICS_TOKEN` | Long random value; without it `/actuator/prometheus` answers 404. The same value goes into Prometheus's bearer token ([ops/README.md](../ops/README.md)) |
| `OTLP_METRICS_ENABLED`, `OTLP_TRACING_ENABLED`, `TRACING_SAMPLING` | Off by default |
| `HOOKS_PER_ADDRESS_PER_MINUTE`, `HOOKS_GLOBAL_PER_MINUTE`, `HOOKS_MAX_WAITING`, `PAYMENT_WORKER_*`, `OUTBOX_RELAY_ENABLED`, `RECOVERY_*`, `REFUND_STEP_UP_THRESHOLD_MINOR` | Have defaults; review against pilot volumes (runbook [webhook-lag](ops/runbooks/webhook-lag.md)) |

**Environment: web** (`apps/web`, read at run time unless noted)

| Variable | Notes |
|---|---|
| `ADMIN_PATH` | Secret URL prefix of the admin console (letters, digits, `-`, `_`); **required in production**, without it the console is disabled (`lib/admin-path.ts`). Long and random, not guessable, kept in the secret manager, changed when staff leave |
| `BEAVENT_API_URL` | The API as the web server reaches it (private address is fine); falls back to `NEXT_PUBLIC_API_URL` |
| `NEXT_PUBLIC_API_URL` | The API as a browser reaches it; **compiled in at build time**, so pass it as a build argument for the production image |
| `NEXT_PUBLIC_MAP_STYLE_URL` | The MapLibre style of the chosen map provider (build time); without it the web uses the neutral fallback style |
| `NODE_ENV=production`, `PORT`, `HOSTNAME` | Set by the Dockerfile |

**Deploy order**

1. Backup taken and verified; migration checklist done ([ops/migration-rollback.md](ops/migration-rollback.md)).
2. Deploy the API (Flyway runs at start-up; one instance first, wait for health, then scale). Migrations are expand-only, so the old API instances and the app versions in the stores keep working.
3. Deploy the web platform.
4. Smoke test: sign in with a code, search, a booking up to the provider sandbox page or live test payment of the smallest amount, a ticket pass, the admin console at `ADMIN_PATH` (and a 404 for `/admin`), a webhook delivered by the provider to the public URL.

**Health checks and checks after release**

- [ ] `GET /actuator/health` on the API (for the load balancer; check what the health groups include in the chosen host's configuration) returns `UP` on every instance; the web platform answers 200 on `/`.
- [ ] `/actuator/prometheus` with the token returns metrics; without the token 404; from the internet not routed.
- [ ] Prometheus has the target and the 44 alert rules loaded, Alertmanager routes to a real receiver and a test page reached a person ([ops/README.md](../ops/README.md), [on-call.md](ops/on-call.md)).
- [ ] Market readiness view green for the market (plan 9.5), including a reconciliation dry run.
- [ ] Rollback is ready: the previous API and web image tags are recorded, and the first person to deploy knows the sequence in [ops/migration-rollback.md](ops/migration-rollback.md).
