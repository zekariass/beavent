# Access-token revocation (SEC-11)

Decided and built on 8 December 2026 (lane L5b, `chore/token-revocation-manifest-at-rest`). Finding: [SEC-11 in the
ASVS review](asvs-l2-review.md). Code: `identity/internal/SessionRevocations.java`, `platform/AccessTokenGuard.java`,
`platform/web/AccessTokenGuardFilter.java` (paths under `services/backend/src/main/java/com/beavent/backend/`).

## 1. The problem

Access tokens are ES256 JWTs that live 10 minutes (5 for a step-up token) and were checked only by signature, issuer,
audience and expiry. Signing out, revoking a session from the list, refresh-token reuse (theft) and a locked or suspended
account (SEC-02) ended the **refresh** token at once, but an access token already issued kept working until it expired.
Staff roles and organization membership were already re-read on every request, so only the session itself was late.

## 2. Options considered

| Option | Per-request cost | Revocation delay | Why not / why |
| --- | --- | --- | --- |
| A. Shorter access tokens (e.g. 1 minute) | none | up to the lifetime | Six times more refreshes (each a database write and a row in `iam.sessions`), still not "at once", and the web proxy and apps refresh more often on slow networks. Rejected. |
| B. Database check of the session on every request | one indexed read per request | none | Correct but puts the database on the hot path of every signed-in request (the identity pool has 5 connections). Rejected as the only layer; kept as the source of truth. |
| C. Redis deny-list only (write `revoked` on revoke, check per request) | one Redis GET | none | Cheap, but a revocation written while Redis was down is lost for good (until the token expires), and an account status changed in the database by hand is never seen. Rejected alone. |
| D. **Redis as a short cache of the database's answer, written through on every revocation** | **one Redis GET**; a database read per session at most every 15 s | **next request** for every revocation made by the API; **at most 15 s** for a lost write or a status changed by hand | Chosen: as cheap as C on the hot path, self-healing like B. |
| E. Per-instance in-memory cache only | none | up to the cache life on other instances | Each instance would ask the database for every session; no cross-instance signal. Used only as the fallback while Redis is down. |

## 3. How it works (option D)

Every access token carries its session family id (`sid`; it already did). After Spring Security has accepted the
token, `AccessTokenGuardFilter` asks `SessionRevocations`:

1. **Redis** `auth:session:<sid>`: `1` live, `0` ended. One GET. This is the hot path: no database.
2. **On a miss**, the database: is there an unrevoked row of this family for this user, and is the account `ACTIVE`?
   One autocommit read by the existing `sessions_family_idx`. The answer is written back with `SET NX` (never over a
   revocation written meanwhile): `1` for 15 s (`beavent.auth.revocation.live-for`), `0` for the longest access-token
   life plus two minutes of clock skew when the session ended, `0` for 15 s when only the account is inactive (it may be
   restored).
3. **Every revocation** goes through `Sessions` (`revokeFamily`, `revokeAll`, `revokeOwnFamily`; used by sign-out,
   sign-out everywhere, the session list, refresh-token reuse, a refused refresh of a locked or closed account). After the
   transaction commits, and before the request that made it answers, `0` is written for each ended family, and the
   instance remembers it. So the next request with that token is refused, on any instance.

Refreshing does not end the family (rotation keeps it), so an older access token of a live session keeps working until
it expires, as before. The refresh-rotation and session-family rules of SEC-01 and SEC-02 are unchanged.

**Door devices** (`Authorization: Device`) are not JWTs: `DoorService.authenticate` reads the device row on every call,
so a revoked or expired device was already refused on its next call (`DoorDevicesApiTests`). Nothing to change; the
guard does not apply to them.

**Admin suspension, ending a person's sessions and a phone-number change** (built 8 December 2026, lane
`feat/account-support-actions`, decision record in [section 9](#9-account-actions-built-on-top)) all end sessions through
`Sessions.revokeAll(userId, keepFamilyId, reason)` in their own transaction, so the access tokens stop on the next
request. An account status changed in the database by hand is caught within 15 s (the database read includes the
status).

## 4. Outages: fail open or fail closed, per route class

| Situation | Reads (GET/HEAD, not `/v1/admin`, not a step-up token) | Everything else: writes, the admin console, step-up tokens |
| --- | --- | --- |
| Normal | Redis | Redis |
| Redis down | The database decides; each instance trusts its own answer for 5 s (`local-for`) and tries Redis again after 5 s (`redis-retry-after`). Revocations made on this instance hold at once; those made on another instance within 5 s. | same |
| Database down, Redis up | Redis decides for every session it knows; an unknown session is treated as below | same |
| Redis and database down | **Fail open** only if this instance saw the session live within 60 s (`read-grace`), counted | **Fail closed**: `503` (`INTERNAL` problem, `Retry-After: 5`) |

`503` rather than `401`: the credential is not known to be bad, and a `401` would make the apps try to refresh (which
also needs the database) and then sign the person out. In practice, with the database down nearly every route fails
anyway; the grace keeps cached and Redis-only reads working for a minute.

The Redis client now fails fast (`spring.data.redis.timeout=500ms`, `connect-timeout=1s`; Lettuce's default was 60 s),
so an outage falls back to the database instead of holding requests. This also applies to the rate limiter and the
provider nonces, which use the same client.

## 5. Cost

- Hot path: one Redis GET (sub-millisecond on the same network) and one map write per signed-in request. Public
  requests and door devices pay nothing.
- Database: one indexed read per active session at most every 15 s (shared by all instances); while Redis is down, at
  most every 5 s per session per instance.
- Memory: one small entry per session seen, capped at 100,000 per instance (cleared when full; Redis and the database
  still hold the truth).

## 6. Metrics

Registered with the application's Micrometer registry (Prometheus names in brackets):

- `beavent.auth.access.refused{reason=revoked|unavailable}` (`beavent_auth_access_refused_total`): requests refused by
  the check.
- `beavent.auth.revocation.degraded{mode=redis_unavailable|database_unavailable|read_allowed|publish_failed}`
  (`beavent_auth_revocation_degraded_total`): outages and fail-open reads. `publish_failed` means a revocation reached
  the database but not Redis (other instances learn it within 15 s).

No alert rule was added; `redis_unavailable` or `read_allowed` rising is worth one once the alerting of plan 9.3 has a
place for it.

## 7. Tests

- `SessionRevocationsTest` (unit, fake Redis and database): live sessions are read from the database once; a revocation
  holds at once and leaves other sessions alone; a lost Redis write still holds on the instance and elsewhere after the
  live answer runs out; a suspended account is refused but not remembered for long; Redis down for every route class;
  Redis and the database down (recent reads open, writes, admin and step-up closed, the grace ends); database down with
  Redis up; a token without a usable `sid`.
- `AccessTokenRevocationTests` (API, real Redis and database): sign-out kills the token at once and not the person's
  other phone; revoking another session; sign-out everywhere (another person unaffected); an admin ending the
  person's sessions; a suspended account's token and refresh; refresh-token reuse kills the session's access tokens while
  an ordinary refresh does not; a step-up token ends with its session.

## 8. For the owner

- **Fail-open versus fail-closed** (§4): conservative defaults; the read grace (60 s) and the route classes are the
  choice to confirm. Setting `beavent.auth.revocation.read-grace=0s` makes every route fail closed.
- **`live-for` (15 s)**: the bound for a revocation that could not reach Redis and for an account status changed by hand.
  Lower costs more database reads.
- **Access-token lifetime** (10 minutes, step-up 5) is unchanged; with revocation it no longer bounds a stolen token
  after sign-out, so it could stay or grow. Not changed here.
- **Admin suspension, "end this person's sessions", the phone-number change and the email change** now exist (section 9). The API is
  built; the admin console pages and the app screens are not (listed in the plan, 9.2).

## 9. Account actions built on top

Plan 9.2, 8 December 2026. Code: `identity/AccountControl` (public API), `identity/internal/AccountControlService`,
`PhoneChange`, `EmailChange`, `EmailAddresses`, `IdentifierChanges`; `admin/internal/UserDesk`; notices `platform/SecurityNotices` (written by
`comms/internal/SecurityNoticeWriter`, texts in `SecurityTexts`). Migrations `V9_11__account_actions.sql` and `V9_14__email_change.sql`.

| Action | Who | Needs | What happens |
| --- | --- | --- | --- |
| `POST /v1/admin/users/{userId}/sessions/revoke` | staff with `admin.users.manage` (operations admin, super admin) in the person's market | fresh code (step-up), reason of 5 to 500 characters | `Sessions.revokeAll(user, null, 'ADMIN')`; audit `user.sessions_ended_by_staff`; notice to the person |
| `POST /v1/admin/users/{userId}/suspension` | same | same | status `SUSPENDED` (from `ACTIVE` or `LOCKED`; `409` otherwise; repeating changes nothing), all sessions end (refresh already refuses a suspended account: SEC-02), audit `user.suspended`, notice |
| `DELETE /v1/admin/users/{userId}/suspension` | same | same | `SUSPENDED` to `ACTIVE` (the ended sessions stay ended), audit `user.restored`, notice |
| `GET /v1/admin/users?q=` | `admin.users.manage` or `admin.support`, in their markets | `q` of at least 4 characters; 60 per 10 minutes per person; 25 per page | masked phone and email, status, last sign-in, sessions open, organizations (up to 10), last phone change; one audit entry `admin.user_viewed` per person shown (not the search text) |
| `POST /v1/me/phone-change`, `POST /v1/me/phone-change/confirm` | the person | step 1: a step-up token (fresh code on the CURRENT number or email); step 2: the code sent to the NEW number, from the same session | see below |
| `POST /v1/me/email-change`, `POST /v1/me/email-change/confirm` | the person | step 1: a step-up token (fresh code on the CURRENT verified phone or email); step 2: the code sent to the NEW address, from the same session | "Email change" below |

**Who is never acted on:** the actor's own account and any account with an active staff role (the identity module
refuses, so a console bug cannot lift it); an account outside the staff member's markets answers `404`; a person whose
market is not known (no country, or a country with no market) is for staff who hold the permission for every market.
Staff cannot change their own number through the phone-change API either (a number swap on a staff account is an
admin-console takeover): the staff administrators do it.

**Phone change.** The new number must not belong to any account (`409`, said plainly so the person knows to ask support
about the other account; probing is limited by the step-up it needs, 5 codes an hour and 10 a day per person, 20 an hour
per address, and the sign-in code caps of SEC-14 which the code to the new number also counts towards). The code lives 10
minutes, dies after 5 wrong tries and works once; it is bound to the person and to the session that asked, so another
session or another person cannot use it. Confirming, in one transaction: the number changes (verified now), the change is
recorded with both full numbers (`iam.identifier_changes`, identity and system roles only), every OTHER session ends
(`IDENTIFIER_CHANGED`), the audit entry is written with masked numbers, and the OLD number and the account's verified
email are told what happened (the new number masked, how to report it). A repeat of the confirmation answers `401` and
changes nothing.

**Email change (add or change).** The same pattern as the phone change, built on the same pieces (`EmailChange`,
purpose `CHANGE_EMAIL` so a sign-in or phone-change code can never confirm it, `iam.identifier_changes` with kind
`EMAIL`, `OtpCaps`, `Sessions.revokeAll(..., 'IDENTIFIER_CHANGED')`, the security notice `SECURITY_EMAIL_CHANGED` in Amharic
and English). Adding an address to an account that has none (or only an unverified one typed into the profile) is
treated exactly like changing one: it gives the inbox a way to sign in. Step 1 needs a step-up token and sends a code to
the NEW address (10 minutes, 5 wrong tries, works once, bound to the person and to the session that asked; 5 requests an
hour and 10 a day per person, 20 an hour per address, plus the sign-in code caps). Step 2 in one transaction: the
address is set and marked verified, every OTHER session ends, old and new are recorded in `iam.identifier_changes`, the
audit entry `user.email_changed` is written with masked addresses, and the OLD email (only when it was verified) and the
verified phone are told that the address was changed to a masked new one and to contact support right away (the new
address just proved itself and is not told). A repeat of the confirmation answers `401` and changes nothing. Staff
accounts are refused (`403`). The hold below starts after an email change too: one hold for a change of either
identifier, so a thief who got into one inbox or one phone cannot at once swap the payout account.
- *Normalisation (`EmailAddresses`):* trimmed, lower-cased (`Locale.ROOT`), ASCII only (look-alike letters and Unicode
  domains are refused; a domain can be given as `xn--`), at most 254 characters and 64 before the `@`, one `@`, an
  unquoted local part without leading, trailing or doubled dots, a domain with at least two valid labels (no IP
  literals, no one-label domains), and **no `+` in the local part** (`400`, "use the address without the part after +").
  The check "is it already on another account" compares the stored address with its `+tag` removed
  (`users_email_canonical_idx`), so an older address that carries a tag (`abebe+shop@d`) still blocks `abebe@d` and the
  other way round. Only a VERIFIED address on another account blocks (`409`); an UNVERIFIED copy typed into another
  profile does not, and is released from that account when the inbox is proven, audited as
  `user.unverified_email_released`, exactly as email sign-in already does. Decided conservatively: a refused `+` costs a
  few people a different spelling; accepting it would let one inbox sit on two accounts.
- *Residual (email):* Gmail-style dot folding and other provider aliases are not folded (two spellings of one inbox can
  be on two accounts, only by someone who controls that inbox; it gives no access to the other account). The old address
  is freed by the change: a Google or Apple sign-in with the old address no longer finds this account (it would create a
  new one), and a person who lost the old inbox before the change gets no notice there (the phone still hears). If a
  thief holds the person's phone they can add an email of their own, and they could already sign in as them; the hold,
  the other sessions ending and the notice to the old email (the real owner's inbox) are what give the owner time.
  `PATCH /v1/me` with `email` still writes an UNVERIFIED address straight into the profile (it never signs anyone in and
  drops the verified flag); that is the one remaining way to detach a verified email without a code, left as it was and
  a decision for the owner (see "Needs the owner" in the plan).
- *Config:* `beavent.auth.email-change.*` (code lifetime, per-person and per-address limits; the hold is the existing
  `phone-change.hold`) and `beavent.auth.email-change.require-verified-phone` (default `false`: an account that signs in
  with email only could otherwise never change it).

**The 24-hour hold** (`beavent.auth.phone-change.hold`, default `24h`, `0` switches it off): for a day after a change no
step-up code is sent or accepted for that person, after a phone OR an email change (`IdentifierChanges.requireNoHold`, in `POST /v1/auth/otp/request` for
the STEP_UP purpose and in `POST /v1/auth/step-up`). Every sensitive action already needs a step-up token, so the hold
covers payout account changes, refunds above the threshold, event cancel, postpone and void-ticket, exports, member and
role changes, and a second phone or email change. **Residual:** a step-up token issued before the change (5 minutes at most) works
until it expires; payouts that need no code (scheduled payouts to an account approved earlier; a changed account already
waits 72 hours) are not touched.

**What the person is told.** Sessions ended, suspended, restored: text, push and inbox, in their language, saying that
Beavent support acted and to contact support if they did not ask; never the reason, never a code or a link that signs
anyone in. Decision: a notice is sent for every action, including a suspension for suspected fraud: the person finds
out anyway when sign-in is refused, and a notice is also what lets a person catch a mistaken or malicious action by
staff. The notice to the old number says the number was changed to a masked new one and to contact support right away;
it is the main way a real owner learns of a takeover. The support contact in the texts is `beavent.support.contact`
(empty until the owner sets it).

**What does not change.** Door devices and the person's organizations keep working (a suspended organization owner's
business is not suspended; use the organization actions). Customer records that businesses hold keep the old number.
Linked Google or Apple sign-ins and a verified email still sign in: a phone change does not remove them. A sign-in that
read the account just before a suspension committed can start a session; its access token is refused within 15 s and its
refresh fails (the status check above).

**Tests:** `AccountSupportApiTests` (lookup masked and audited, four-character minimum, market scope; permission,
step-up, reason, never self or staff; ending sessions kills both access tokens and the refresh at once; suspension blocks
sign-in and refresh, restore works, repeats are harmless, closed accounts answer `409`), `PhoneChangeApiTests` (happy
path with another session ended and this one kept, masked old-number notice, the hold, replay refused; wrong codes,
expiry, another session, another person; same number, number in use, number taken between the steps, staff, limit),
`EmailChangeApiTests` (adding an address: other session ended, this one kept, the new address signs in, masked phone
notice, the hold, replay refused; changing a verified one: old address told, both recorded; wrong codes, another
session, another person, wrong purpose, expiry; invalid and plus-tag addresses, address in use in any case and with a tag
on the other side, taken between the steps, staff, unverified copy released, limit).
