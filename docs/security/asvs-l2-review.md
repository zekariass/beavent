# Security review: OWASP ASVS 4.0 level 2 (plan step 9.2)

Reviewed on 2 December 2026 (lane F, branch `chore/security-review`) against the code in this repository at `9596375`.
It is a code review of our own repository, not a penetration test of a running environment. Every status below was set
after reading the code or a test named in the evidence column; nothing is marked met on trust. Paths are under
`services/backend/src/main/java/com/beavent/backend/` unless they start with `apps/`, `db/` or `.github/`.

Status: **met**, **partly** (works, with a gap named in the finding), **not met**, **n/a**.

## 1. Findings

Severity is the review's own judgement (impact times how easy it is to reach). Fixed findings have a regression test
that failed before the fix and passes after it (`services/backend/src/test/java/com/beavent/backend/security/` unless
named).

| Id | Severity | Finding | State |
| --- | --- | --- | --- |
| SEC-01 | Medium | **Admin sessions did not end after 12 hours.** `Sessions.rotate` gave every refreshed admin-console token a new 12-hour life, so a session lasted as long as someone kept refreshing it (the web proxy refreshes about every ten minutes while the console is in use). Plan 9.2 and doc 03 §1 say at most 12 hours. | **Fixed** (e384184): the family's first row caps refresh, access and step-up tokens (`Sessions.absoluteLimit`). `SessionLifetimeTests` |
| SEC-02 | Medium | **A locked, suspended or closed account kept its sessions.** Refresh checked the token, not the account, so `users.status <> 'ACTIVE'` only stopped new sign-ins. | **Fixed** (e384184): refresh revokes the family and answers 401. `SessionLifetimeTests` |
| SEC-03 | Medium | **The business finance spreadsheet (`GET /v1/orgs/{orgId}/finance/export`) needed no fresh code.** Plan 9.2 and doc 03 §2.6 list exports among the step-up actions; only the attendee list and the admin payout batch had it. | **Fixed** (d25c246): `Assurance.requireStepUp()`; the business console asks for the code (shared helper `lib/business/step-up.ts`, the attendee export uses it too). `SellerFinanceApiTests` |
| SEC-04 | Medium | **No limit on request body size.** Every JSON body is read into memory, and the unauthenticated webhook endpoints (`/v1/hooks/*`) store what they receive, so anyone could grow `payments.webhook_events` or exhaust memory. | **Fixed** (6ee7b3d): `RequestSizeLimitFilter`, 128 KB for webhooks, 10 MB elsewhere (`beavent.web.max-webhook-bytes`, `beavent.web.max-request-bytes`), 413 problem answer; chunked bodies are cut at the limit. `RequestSizeLimitTests`, `RequestSizeLimitFilterTest` |
| SEC-05 | Medium | **The web platform sent no security headers** (no framing protection, nosniff, referrer policy, HSTS, permissions policy). | **Fixed** (8daa00c): `apps/web/src/lib/security-headers.ts` through `next.config.ts`. `apps/web/test/security-headers.test.ts`. A script CSP is not part of this (SEC-12). |
| SEC-06 | Medium | **Refunds and event cancellation needed no fresh code.** Plan 9.2 and doc 04 §8 say "large refunds". The organizer-side endpoints that move money back (`POST .../box-office/sales/{orderId}/refunds`, `POST .../orders/{orderId}/refunds`, `POST .../refund-requests/{id}/decision`, `POST .../events/{eventId}/cancel`, `.../postpone`, `.../tickets/{ticketId}/void`) checked the role only. `design/beavent/EVENTS_MARKETPLACE_DESIGN.md` P-22 also asks for a code on cancel. | **Fixed** (owner decision, `feat/refund-step-up`): every event cancel, postpone and void-ticket needs a fresh code (`LifecycleService`; one code covers the refunds a cancellation starts; a repeat of an action already done needs none). A refund the business starts above `beavent.refunds.step-up-threshold-minor` (500,000 = Br 5,000 by default; the amount of the one refund, not the order's total; every refund in a currency other than ETB) needs one (`Refunds.requireStepUpIfLarge`, called by `OrderRefunds.issue`, which the refund-request decision uses, and by `BoxOfficeService.refund`); one at or below it, and the customer's own request, need none. Answer `403 STEP_UP_REQUIRED`. The business console and the business app ask for the code (`StepUpFields`, `StepUpSheet`). `OrganizerOperationsTests`, `OrderRefundApiTests`, `BoxOfficeTests`, `RefundStepUpTests` |
| SEC-07 | Medium | **Per-IP limits trust a header any client can set.** `server.forward-headers-strategy=framework` (`application.properties`) makes `getRemoteAddr()` the first value of `X-Forwarded-For` (checked with `ForwardedHeaderFilter` from Spring 7.1: `X-Forwarded-For: 1.2.3.4, 9.9.9.9` gives `1.2.3.4`). Reached directly, or through an edge that appends instead of replacing, a client picks a new address on every request and avoids every per-IP limit (sign-in codes, holds, guest orders, door pairing, ticket serial check). | **Open: needs the hosting decision (D5/D6).** Either the edge must overwrite `X-Forwarded-For` and the API must be reachable only from it, or switch to `server.forward-headers-strategy=native` with `server.tomcat.remoteip.internal-proxies` set to the edge's addresses (Tomcat then ignores the header from anyone else and uses the right-most untrusted entry). Add to the runbook for the edge. |
| SEC-08 | Low | Dependency findings that were already there (`.github/workflows/security.yml`): npm `cross-spawn` 7.0.6 (critical, command injection when spawning batch files on Windows; a transitive of the Expo CLI, a development tool), `minimatch` 10.2.6 (2 moderate), `terser` 5.51.2 (moderate), `node-forge` 1.4.3 (low); Gradle `guava` 32.1.3-android (high, GHSA-xxph-c9ww-hj94) on the **test** classpath only (the OpenAPI validator). Nothing in the shipped API image. | **Mostly fixed** (2 Dec 2026): `npm audit fix` took `cross-spawn` (7.1.2), `node-forge` (1.4.4) and `terser` (5.51.4) out; the npm audit is now blocking from high. Three moderate `minimatch` findings remain through Expo's fingerprint package (clearing them needs a forced Expo downgrade; wait for an Expo update). `guava` stays: it is on the test classpath only (the OpenAPI request validator) and is not shipped; a newer `swagger-request-validator-mockmvc` would clear it. |
| SEC-09 | Low | Taking away a sensitive permission from a custom role needs no code (`Roles.update` guards only the added permissions; docs/03 §2.6 says "granting or taking away"). | **Fixed** (`chore/security-lows`): `Roles.update` asks for a fresh code when `current - new` holds a sensitive permission (`PermissionCatalog.requireStepUpIfSensitive`), the same as granting. Changing a member's role, status or removing a member already needed one (`Members`); deleting a role needs none because only a role no member holds can be deleted. No console or app screen edits custom roles yet; when one is built it uses `StepUpFields` / `StepUpSheet` like the other sensitive actions. `TenancyApiTests.customRolesCannotEscalatePrivilegesAndTheOwnerIsProtected` |
| SEC-10 | Low | Provider sign-in: the nonce is chosen by the client in the same request (`NimbusIdTokenVerifier`), so a stolen Google or Apple ID token can be replayed until it expires (about an hour) from another device. | **Fixed** (`chore/security-lows`): `POST /v1/auth/oauth/nonce` (`provider`, `clientApp`) issues a 256-bit nonce held in Redis for 5 minutes, bound to that provider and client app (`OAuthNonces`); `POST /v1/auth/oauth/{provider}` uses it up (`GETDEL`) before the token is checked, so a replayed or foreign token fails with 401, and the token's own `nonce` claim must still equal it (`NimbusIdTokenVerifier`). Not bound to the IP address: a phone changes network during sign-in. 60 nonces an hour per address. Neither the mobile apps nor the web platform has a Google or Apple sign-in button yet (provider sign-in is off until client ids are configured), so there is no client to change; the first one calls the nonce endpoint, passes the value to the provider (Apple: its SHA-256 hex, already accepted) and sends it back. `ProviderSignInTests` |
| SEC-11 | Low | Access tokens were not revocable before they expire (10 minutes; 5 for step-up): logout, session revoke, refresh-token reuse and SEC-02 took effect on refresh only. Staff roles and organization membership are re-read on every request, so those end at once. | **Fixed** (lane L5b, `chore/token-revocation-manifest-at-rest`; decision record [`access-token-revocation.md`](access-token-revocation.md)): every signed-in request checks the token's session (`sid`) in Redis (one GET; the database on a miss, its answer cached 15 s), and every revocation in `Sessions` writes "ended" after its transaction commits, so sign-out, session revoke, sign-out everywhere, refresh-token reuse and a locked or closed account stop the access token on the next request (an account status changed by hand: within 15 s). Redis down: the database decides; Redis and the database down: reads of a session seen live in the last minute go ahead, writes, the admin console and step-up tokens get `503` (fail closed). Door devices were already checked against the database on every call. Metrics `beavent_auth_access_refused_total`, `beavent_auth_revocation_degraded_total`. `AccessTokenRevocationTests`, `SessionRevocationsTest`. **Owner:** the fail-open grace and route classes. **Follow-up built 8 Dec 2026:** admin "end sessions", suspend and restore, a hardened user lookup and the person's own phone-number change all end sessions through `Sessions.revokeAll` (decision record section 9; `AccountSupportApiTests`, `PhoneChangeApiTests`). |
| SEC-12 | Low | The web app has no script policy (CSP with nonces); XSS is prevented by React escaping, the two `dangerouslySetInnerHTML` uses are our own generated QR SVG and JSON-LD with `<` escaped. | **Partly fixed, report-only** (`chore/security-lows`): `proxy.ts` makes a nonce per request and sends `Content-Security-Policy-Report-Only: script-src 'self' 'nonce-…' 'strict-dynamic'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; report-uri /api/csp-report` (`apps/web/src/lib/csp.ts`). `POST /api/csp-report` logs one JSON line per violation with the directive and origin plus path only (no query, fragment, script sample, user agent or address), 20 a minute per address and 300 a minute per instance (`csp-report.ts`). **Flipping to enforcing is a follow-up**, after (1) a review of the reports from a real environment in all page kinds (public, business console, admin console, map pages, QR and ticket pages), and (2) a decision on rendering: Next.js puts the nonce into HTML only while rendering a request, and the public pages are prerendered per language, so they carry no nonce today and would be blocked; enforcing means rendering every page per request (cost: no static pages) or using hash-based `experimental.sri`. `apps/web/test/csp.test.ts` |
| SEC-13 | Low | The door keeps its data in plain files in the app's private folder (`apps/business-mobile/src/door/storage.ts`); the credential is in the keystore. Corrected on re-reading: the **manifest** never held names or phone numbers (ticket ids, QR hashes, serials, statuses; docs/10 §2). The **scan records** did: each kept the server's answer with the holder's name, for 36 hours after sending (queued ones until sent). A serial is not a secret (staff can type one to admit an unused ticket), so a leaked manifest is a list of serials of the event. Reaching the files needs the phone unlocked and its sandbox opened (a jailbroken or rooted phone), or a backup: Android backed the app's files up, and the iOS keystore entries could move to another phone with an encrypted backup. The server stores no manifest (it is built per request from `events.tickets`). | **Fixed in part** (lane L5b; docs/10 §2.3): scan records are written without the holder's name (shown once on screen); the manifest and the credential go on revoke, expiry and unpair (as before), and a manifest left without its pairing is removed when the app starts; the door's keystore entries are bound to the phone (iOS `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; Android Keystore entries never leave the phone); Android backup is off for the business app (`android.allowBackup: false`). `apps/business-mobile/test/engine.test.ts` ("what the phone keeps"). **Not done: the files are not encrypted by the app.** There is no cipher in the app without a new dependency (Hermes has no WebCrypto `subtle`; `expo-crypto` is not installed and not on the approved list in AGENTS.md; the hand-written SHA-256 and Ed25519 are for verification only and no cipher is written by hand). They rely on the phone's storage encryption (iOS data protection, Android file-based encryption). **Owner:** approve a cipher module (`expo-crypto`, if its SDK 58 version has AES-GCM, else `react-native-quick-crypto`) to seal the manifest and the scan records with a random per-install key held in the keystore; iOS iCloud-backup exclusion and the strictest file-protection class, and excluding the files from Android 12+ device-to-device transfer, need a config plugin or native code. |
| SEC-14 | Low | Sign-in code abuse is bounded but real: 5 codes an hour per phone lets anyone lock a known person out of code sign-in for an hour; SMS cost is bounded per phone and per IP (SEC-07 applies), with no per-country or global ceiling. | **Fixed in part** (`chore/security-lows`): a challenge already died after 5 wrong codes (`max_attempts`, `Otps.verify`; `IdentityApiTests.wrongCodesUseUpAttemptsAndTheCodeIsSingleUse`). New: caps per destination and per address per day, per foreign country prefix (first three digits, numbers outside `beavent.auth.otp.home-prefix`) and for all codes per day (`OtpCaps`, properties `beavent.auth.otp.per-phone-per-day` 10, `per-ip-per-day` 100, `per-foreign-prefix-per-day` 100, `total-per-day` 5000), all 429; the hourly limits are unchanged. Metrics `beavent_otp_codes_requested_total` and `beavent_otp_requests_refused_total{reason}` and the gauge `beavent_otp_ceiling{limit}` (the configured ceilings), with alerts `SignInCodeVolumeHigh` (codes in 24 hours above 70% of the configured `total-per-day`; follows the configuration) and `SignInCodeCeilingReached` (`ops/prometheus/rules/messaging.yml`, runbook). `OtpCapsTest`. **Phone change (8 Dec 2026):** the code to a new number counts towards the same caps and has its own per-person (5 an hour, 10 a day) and per-address limits. **Not changed:** 5 codes an hour per number still lets someone use up a known person's codes for an hour (they can sign in with email, Google or Apple); loosening that would be wrong and a smarter rule needs a product decision. **Owner:** the daily numbers are conservative guesses to set from the SMS price list and expected sign-ups; the total ceiling is also a way to stop sign-ins for everyone, which is the price of a cost ceiling. |

## 2. ASVS chapters

### V2 Authentication

| Requirement | Status | Evidence |
| --- | --- | --- |
| Sign-in by one-time code or provider; no passwords, no stored credentials to leak (V2.1, V2.5, V2.6) | met | `identity/internal/SignIn.java`; password and authenticator tables dropped (`db/migration/V2_03`). |
| Codes: random, hashed with a keyed HMAC, 5-minute life, 5 attempts, single use, constant-time compare (V2.7) | met | `Otps.java` (`otpCodeHash`, `constantTimeEquals` l.146, attempts committed before failing); `IdentityProperties.Otp`; `IdentityApiTests.wrongCodesUseUpAttemptsAndTheCodeIsSingleUse`. |
| Rate limits and no account enumeration (V2.2) | partly | 5 codes an hour per destination and 30 per IP, 30 s between codes (`Otps.java` l.87-89); the answer is the same for known and unknown numbers; per-IP limits depend on SEC-07; daily and cost ceilings are SEC-14; the lock-out of a number for an hour remains. |
| Step-up for sensitive actions (V2.8, plan 9.2) | met | Enforced: payout accounts (`SellerPaymentsController`), role and member changes (`Members`, `Roles.guardGrant`), attendee export, finance export (SEC-03), event cancel, postpone and void-ticket and refunds above the threshold (SEC-06: `LifecycleService`, `Refunds.requireStepUpIfLarge`), and in the admin console KYB, payout review and desk, refund desk, receivables, fee policy, reconciliation go-live and suspension, flags (`Assurance.requireStepUp` in `admin/internal/*`). Not enforced: SEC-09. |
| Provider ID tokens verified (signature, issuer, audience, expiry, nonce) (V2.9) | met | `NimbusIdTokenVerifier.verify`; nonce is server-issued and single use (SEC-10). |
| Changing the number that signs a person in (V2.5.x, V3.3) | met (after the account-actions lane) | Needs a fresh code on the current number, a code to the new number from the same session, ends every other session, tells the old number and the verified email, records both numbers and holds step-up for 24 hours (`PhoneChange`, `IdentifierChanges`; `PhoneChangeApiTests`). Adding or changing the email follows the same pattern (`EmailChange`, code to the new address, old verified email and phone told, same hold, `+tag` refused and ignored when checking "in use"; `EmailChangeApiTests`). Said openly: whether a number is taken (`409`), limited as in the decision record. |
| Admin console tokens only for staff (V2.10) | met | `SignIn.complete` (staff role check), `StaffInterceptor` (audience `ADMIN_CONSOLE` and a live staff role on every request). |

### V3 Session management

| Requirement | Status | Evidence |
| --- | --- | --- |
| Opaque refresh tokens: 256-bit random, only a keyed hash stored, rotated on every use, reuse revokes the family (V3.2, V3.3) | met | `Sessions.rotate` (l.84 `REUSE_DETECTED`), `Crypto.tokenHash`; `IdentityApiTests.refreshRotatesAndReusingAnOldRefreshTokenRevokesTheWholeSession`. |
| Access tokens: ES256, issuer, audience and claims checked, 10 minutes | met | `JwtKeys.jwtDecoder` (algorithm fixed to ES256, no `alg` negotiation), `validateAudienceAndClaims`; `IdentityApiTests.forgedOrMissingTokensAreRejectedAndJwksIsPublic`. |
| Absolute session lifetime; admin at most 12 hours (V3.3.2) | met (after SEC-01) | `Sessions.absoluteLimit`; `SessionLifetimeTests`. Other clients slide for 30 days by design. |
| Account state honoured (V3.3) | met (after SEC-02, SEC-11) | `Sessions.rotate` (refresh); `SessionRevocations` (access tokens, within 15 s of a status change by hand). |
| Support can end a person's sessions and suspend an account (V3.3.4) | met | `UserDesk`, `AccountControlService`: permission `admin.users.manage` in the person's market, step-up, reason, audit, notice; never staff or self (`AccountSupportApiTests`). The user lookup is masked, limited and audited per person. |
| Logout and revoke; tokens revocable (V3.3.1, V3.3.4) | met (after SEC-11) | `/v1/auth/logout`, `/v1/me/sessions/{id}`; access tokens stop on the next request (`SessionRevocations`, `AccessTokenRevocationTests`). |
| Cookies of the web platform: httpOnly, Secure in production, SameSite (V3.4) | met | `apps/web/src/proxy.ts` `writeCookies`; `lib/*/session.ts`; guest order key `lib/events/orders.ts` (httpOnly, lax, 30 days, one per order, never in a URL); admin cookies `strict`. |
| CSRF (V4.2.2 / V3.5) | met | API is bearer-only (`SecurityConfiguration` l.35, no cookies, no sessions); the web's cookies are `lax` or `strict` and only server code reads them; Next.js server actions check the origin. |
| Device credential of a door scanner (V3.5) | met | `DoorService`: 256-bit random, only a SHA-256 stored, expiry, revocation, one credential per installation; pairing code 8 of 31 characters, 15 minutes, single use, 20 tries per IP per 10 minutes (`DoorDeviceController` l.94; SEC-07). `DoorDevicesApiTests`. |

### V4 Access control

| Requirement | Status | Evidence |
| --- | --- | --- |
| Deny by default; public endpoints are declared per module (V4.1.1) | met | `SecurityConfiguration` (`anyRequest().authenticated()`; public list from `PublicEndpoints` beans, 15 modules, all reviewed). |
| Organization isolation: membership check on every `/v1/orgs/{orgId}/**`, 404 for non-members, then the database context narrowed to the organization (V4.1.3, V4.2.1) | met | `OrgContextInterceptor`; `RequestContextTransactionManager` sets `platform.set_request_context` on every transaction; row-level security on every table with `org_id` (`db/migration/V1_90__security.sql`, `FORCE ROW LEVEL SECURITY`); `db/tests/03_tenant_isolation.sql`, `04_schema_lint.sql` (fails the build for a table without it); `RequestContextIsolationTests`. |
| IDOR on endpoints that take ids in the path: events, ticket types, holds, attendees, exports, box office, door devices, files, orders | met | Services reached through `/v1/orgs/...` that use the RLS-free system role (`system.`) filter by `org_id` or first prove that the parent belongs to the organization. Read for this review: `AttendeeService`, `TicketsService`, `BoxOfficeService.plan`, `DoorService`, `ScanningService`, `Files`, `EventsService.saveCover`, `Organizations.requireImage`, `Verification`, `Extras`, `TeamProfiles` (a file id must belong to the organization); `/v1/me/**` filters by the caller (`CheckoutService.own`, `TicketCredentialService`); cross-organization tests in `EventsApiTests`, `BoxOfficeTests`, `DoorDevicesApiTests`, `DoorScanningTests`, `OrganizerOperationsTests`, `FilesApiTests`, `TenancyApiTests`. A scan listed every plain-SQL query without `org_id`; those of events, marketing and scheduling were read and are keyed by an id already proven to belong to the organization, or by a secret. The background jobs and projections of discovery, comms and payments were not read one by one. This is a reading, not a proof: the suite has no generic "every route, another organization's ids" sweep (worth adding). |
| Guest orders and ticket lookup | met | Guest key: 256 bits, only a hash stored (`CheckoutService.newKey`, l.688), must match the order id, cleared when claimed; 120 tries a minute per IP; serial check answers yes or no only, 30 a minute per IP (`TicketCredentialController` l.69). |
| Permissions inside an organization; no privilege escalation (V4.1.5, V4.2.1) | met | `OrgAccess.require`, `holdsAll`; `Roles.guardGrant`; `Members.update` (cannot grant what you do not hold, cannot make an owner); invitations are accepted only by the verified phone or email they were sent to (`Invitations.accept`). A scan of the mutating endpoints under `/v1/orgs` for a permission call in the controller left about a hundred that check inside the service; a sample was read (marketing, refunds, sales, checkout, event lifecycle, files, team, invitations) and checks its permission. The rest were not read one by one. |
| Staff: roles per market, re-read on every request, market filters | met | `StaffInterceptor`, `StaffAccess.requireInMarket`, `marketFilter`; `AdminApiTests`. |
| Step-up on sensitive actions | partly | see V2 (SEC-06 and SEC-09 are fixed). |

### V5 Validation, sanitization and encoding

| Requirement | Status | Evidence |
| --- | --- | --- |
| Parameterised queries (V5.3.4, V5.3.5) | met | About 450 uses of jOOQ plain SQL were searched for user input reaching SQL text; the dynamic ones (attendees, listing search, merge, lifecycle, notifier) were read. Dynamic SQL is built only from constants and placeholders: the attendee search (`AttendeeService.where`: every value, including the `LIKE` text with `%` and `_` escaped, is a bind), the listing search (`ListingSearch`: sort and direction come from enums), `ClientMerge` (table and column names from a constant list), `LifecycleService`/`TicketCredentialService` (`?` lists). No finding. |
| Output encoding, XSS in the web app (V5.3.3) | met | React escaping throughout; `dangerouslySetInnerHTML` only for our own QR SVG (`TicketScreen.tsx`, `share/page.tsx`) and JSON-LD with `<` escaped (`e/[organizer]/[event]/page.tsx` l.157); no markdown or HTML from users is rendered. Script policy: SEC-12 (report-only). |
| CSV and formula injection (V5.2.x) | met | Cells starting with `= + - @ TAB CR` are prefixed with `'`: `AttendeeService.cell`, `SellerFinanceController.cell`, `PayoutService.cell` (payout batch, always quoted). The client import reads CSV but never writes user text into a spreadsheet. Tested in `OrganizerOperationsTests` (`AttendeeService.cell`). |
| Open redirects (V5.1.5) | met | No redirect takes its target from a parameter: `l/[code]/route.ts` redirects to a path under the language prefix; provider return URLs are built from `beavent.web.public-url` and a server-held token; the payment page address comes from the provider's answer. |
| SSRF (V12.6) | met | The API fetches only configured hosts (payment providers, Expo push, Google and Apple key sets, S3); no user-supplied URL is ever requested. |
| Input validation (V5.1) | met | Bean validation on request bodies with the OpenAPI contract validated against every test response (`ApiTestSupport`); sizes and patterns on text. |

### V6 Stored cryptography (applies because of keys and secrets)

| Requirement | Status | Evidence |
| --- | --- | --- |
| Approved algorithms, keys from the environment, derived per purpose | met | `Crypto` (HMAC-SHA-256 sub-keys, AES-256-GCM), `SecretBox` (payout account numbers sealed, only masked forms shown, revealing is step-up and audited), `JwtKeys` (ES256 key from the secret manager, rotation by `previous-public-jwks`). The `local` profile has fixed development keys, allowed in `.gitleaks.toml` and never used elsewhere (required variables have no defaults in `application.properties`). |

### V7 Error handling and logging

| Requirement | Status | Evidence |
| --- | --- | --- |
| No stack traces or internals to the client (V7.4) | met | `ProblemHandler`: every error is `problem+json` with a stable code and request id; database errors map to codes without the SQL (`SqlStateProblems`); unhandled errors answer a fixed text. |
| Nothing sensitive in logs (V7.1) | partly | No log statement writes tokens, codes, keys or numbers in the production path (searched). The development providers (`LoggingSmsGateway`, `LoggingEmailGateway`, `LoggingPushGateway`) write codes and messages: `beavent.sms.provider=log` is for local use; the property has no default, so production must choose a provider, but nothing stops `log` being chosen there (add a startup refusal when the profile is not `local` once a real provider exists, plan D4). Metric labels never carry a person (`OperationalMetricsTests`). Webhook headers are stored with signatures replaced by "present" (`WebhookInbox.redact`). |
| Security events audited (V7.2) | met | `Audit` records sign-in, session start and reuse, step-up, member and role changes, file access, exports, every admin action with before and after. |

### V8 Data protection

| Requirement | Status | Evidence |
| --- | --- | --- |
| Sensitive data classified; secrets and tokens hashed or sealed at rest | met | Refresh tokens, guest keys, device credentials, payment-link and invitation tokens: hash only. Codes: HMAC. Payout numbers: AES-GCM. KYB documents: private bucket, 60-second signed URL, audited (`Files.accessUrl`, `Kyb.documentUrl`). |
| Responses with personal data are not cached (V8.2) | met | Spring Security's default `Cache-Control: no-store` on API answers; explicit `noStore` on tickets, door data and exports. |
| Personal data on devices | partly | SEC-13: no names on the door phone, device-bound keystore, no Android backup; the files are not encrypted by the app (needs an approved cipher module). |
| Contact details only for roles allowed to see them | met | `customers.contact_details` decides whether attendee lists carry phones and emails (`OrgOperationsController`). |

### V9 Communications

| Requirement | Status | Evidence |
| --- | --- | --- |
| TLS, HSTS | partly | TLS ends at the edge (hosting not decided, D5/D6). The web app now sends HSTS (SEC-05); the API sends it on requests it sees as secure, which depends on the forwarded protocol (SEC-07). |
| CORS limited to listed origins, no credentials | met | `SecurityConfiguration.corsConfigurationSource` (none allowed by default, `allowCredentials(false)`). |
| Calls to providers | met | Configured base URLs; ArifPay and Chapa keys from the environment. |

### V10 Malicious code

| Requirement | Status | Evidence |
| --- | --- | --- |
| No dynamic code execution, no backdoors | met | No `eval`, reflection on input, or deserialization of untrusted objects found; JSON only. |
| Dependencies and secrets scanned | partly (after this change) | `.github/workflows/security.yml`: gitleaks on the whole history (blocking; clean after the allow-list), OSV for Gradle, `npm audit` (blocking from high); Dependabot weekly (`.github/dependabot.yml`). |

### V11 Business logic

| Requirement | Status | Evidence |
| --- | --- | --- |
| No overselling under concurrent sales | met | Counters move only through `events.inventory_movements` (trigger) and `CHECK (sold + reserved + held <= capacity)` is the last guard (`V1_07__events.sql` l.252); concurrent sales are tested in `BoxOfficeTests` (parallel sellers against one capacity). |
| No double refund or payment | met | Provider amount, currency and reference must match the attempt (`PaymentProcessor.apply`, `AMOUNT_MISMATCH`); second payment becomes a duplicate refund request; refunds, ledger and box-office movements have unique idempotency keys (`V1_12`, `V1_13`, `V7_04`); `Idempotency-Key` is a required header on box-office sales and refunds (`OrgBoxOfficeController`). |
| Promo codes counted atomically | met | `OrdersService.claimRedemption` (conditional `UPDATE ... WHERE count < max`). Per-person limits are per client record, so a new phone number is a new person (accepted). |
| Transfers | met | One pending transfer per ticket (partial unique index), 10 offers an hour per sender, 5 a day per recipient, answers and views limited (`TicketTransferService`). |
| Holds and reservation by bots | partly | Booking holds 30 an hour per IP, guest orders 20 an hour per IP and 10 per verified phone, unpaid orders per phone capped, holds expire; the per-IP limits depend on SEC-07. |
| Webhooks: signature, replay, idempotency | met | Chapa: HMAC compared in constant time, refused when wrong (`ChapaAdapter.verifySignature`, `WebhookInbox` l.81); ArifPay: unsigned, so stored as a hint and confirmed by a lookup of the attempt; exact replays deduplicated by body hash; size bounded (SEC-04); an unsigned notification that names none of our payments is not stored, one hint waits per payment, and the endpoint has per-address and global request limits and a cap on waiting notifications (load-test finding F4; the address limit shares SEC-07's weakness, the global limit and the cap do not). `PaymentProviderApiTests`, `PaymentNotificationTests`. |

### V12 Files and resources

| Requirement | Status | Evidence |
| --- | --- | --- |
| Type, size, content checks; malware scan; no path traversal | met | Per-purpose type and size policy (`Purposes`); the object's stored size and type must match what was declared (`Files.complete`); magic bytes checked (`Purposes.contentMatches`); ClamAV scan; public images re-encoded (drops EXIF and payloads) with a pixel limit against decompression bombs (`ImageVariants`, 40 MP); storage keys are generated from ids, the client's name is kept only for display after control characters and paths are removed. `FilesApiTests`. |
| Public and private separation | met | Private bucket by default; public bucket only for processed public images; KYC and documents served through short signed URLs after a permission check; files visible only inside their organization or to their owner (`platform.files` policy). |

### V13 API and web service

| Requirement | Status | Evidence |
| --- | --- | --- |
| Contract-driven API, content types enforced, no mass assignment | met | OpenAPI contract validated in every API test; request records, not entities. |
| Request size limits (V13.1.x) | met (after SEC-04) | `RequestSizeLimitFilter`. |
| Rate limits on unauthenticated endpoints | partly | Sign-in codes, holds, availability, search, event pages, quotes, guest orders, key lookups, serial check, door pairing, links are limited per IP; payment links, receipts and gift-card tender are protected by 256-bit tokens or 80-bit codes instead of a limit; `/v1/auth/refresh` and `/v1/auth/oauth/*` have none (random tokens; cost only). SEC-07 weakens all per-IP limits. |
| Metrics endpoint | met | `/actuator/prometheus` answers only to a bearer token compared in constant time, 404 when `METRICS_TOKEN` is not set (`MetricsSecurityConfiguration`); `OperationalMetricsTests`. Health shows no details. |

### V14 Configuration

| Requirement | Status | Evidence |
| --- | --- | --- |
| No secrets in the repository; secrets from the environment | met | gitleaks over 126 commits: 4 hits, all fixed development keys of the `local` profile and published Ed25519 test vectors, allow-listed in `.gitleaks.toml`. Required secrets have no default (`application.properties`). |
| Least-privilege database roles | met | `beavent_app` (RLS), `beavent_identity`, `beavent_system`, `beavent_readonly` (`V1_90__security.sql`); the schema owner is used only by Flyway. |
| Containers do not run as root | met | `USER app` (`services/backend/Dockerfile`), `USER node` (`docker/next-app.Dockerfile`). |
| Security headers | met for the web app (SEC-05); the API sends Spring Security's defaults (nosniff, frame deny, no-cache). |
| Unneeded features off | met | No basic auth, form login or sessions (`SecurityConfiguration`); no generated user; only `health`, `info`, `prometheus` exposed. |
| Dependency scanning | partly | see V10 and SEC-08. |

## 3. What the scanners found today

| Scanner | Result |
| --- | --- |
| gitleaks 8.30.1, 126 commits | 4 findings, all allow-listed false positives (local development keys; Ed25519 test vectors). Clean with `.gitleaks.toml`. |
| OSV scanner 2.7.1 on `package-lock.json` (1,049 packages) | 5 findings: `cross-spawn` 7.0.6 (critical), `minimatch` 10.2.6 (2, medium), `terser` 5.51.2 (medium), `node-forge` 1.4.3 (low). All fixable by updating. |
| OSV scanner on the resolved Gradle dependencies (312 packages) | 1 finding: `guava` 32.1.3-android (high), test classpath only. |
| `npm audit --omit=dev --audit-level=high` | exits non-zero because of the critical `cross-spawn` entry; the same findings as above (6 vulnerabilities: 1 critical, 4 moderate, 1 low). |

CI runs gitleaks and the npm audit (from high) as blocking jobs; the Gradle scan is report-only (guava, test classpath only).

## 4. Not verified here

- Anything about the running deployment: the edge, TLS, headers added by a proxy, network exposure of `/actuator/*`, the API being reachable other than through the edge (SEC-07).
- A practical penetration test (the task was a code review; nothing was run against any environment).
- The mobile apps beyond token and door-credential storage; the real SMS, email and push providers (do not exist yet); ArifPay and Chapa production behaviour (stubs and fakes only).
- A generic cross-organization sweep over every route (recommended as a test, see V4).
