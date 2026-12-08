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

**Not built yet, and how they will hook in:** there is no admin action that suspends an account or ends a person's
sessions, and no phone-number change. When they are built they call `Sessions.revokeAll(userId, null, reason)` in their
transaction, which ends every access token at once. An account status changed in the database by hand is caught within
15 s (the database read includes the status).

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
- **Admin suspension and "end this person's sessions"** in the admin console, and a phone-number change, do not exist
  yet; they must call `Sessions.revokeAll`.
