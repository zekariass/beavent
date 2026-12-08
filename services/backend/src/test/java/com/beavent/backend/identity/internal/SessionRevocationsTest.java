package com.beavent.backend.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.platform.AccessTokenGuard.Verdict;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

/**
 * SEC-11: the session check without Redis or a database, so that every outage can be played: Redis down, the database
 * down, both, for each route class (reads, writes, the admin console, step-up tokens).
 */
class SessionRevocationsTest {

    /** Redis as a map that can be switched off. */
    static final class FakeRedis implements SessionRevocations.SharedSignal {
        final Map<String, String> values = new HashMap<>();
        boolean down;
        int gets;

        @Override
        public String get(String key) {
            gets++;
            if (down) throw new IllegalStateException("redis down");
            return values.get(key);
        }

        @Override
        public void set(String key, String value, Duration ttl, boolean onlyIfAbsent) {
            if (down) throw new IllegalStateException("redis down");
            if (onlyIfAbsent) values.putIfAbsent(key, value);
            else values.put(key, value);
        }
    }

    /** The database as a map of family to state that can be switched off. */
    static final class FakeDatabase implements SessionRevocations.Truth {
        final Map<UUID, SessionRevocations.Liveness> families = new HashMap<>();
        boolean down;
        int reads;

        @Override
        public SessionRevocations.Liveness liveness(UUID userId, UUID familyId) {
            reads++;
            if (down) throw new IllegalStateException("database down");
            return families.getOrDefault(familyId, SessionRevocations.Liveness.ENDED);
        }
    }

    private final FakeRedis redis = new FakeRedis();
    private final FakeDatabase database = new FakeDatabase();
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private long now = 1_000_000;
    private final SessionRevocations revocations = new SessionRevocations(
            redis,
            database,
            new IdentityProperties.Revocation(
                    Duration.ofSeconds(15), Duration.ofSeconds(5), Duration.ofSeconds(5), Duration.ofSeconds(60)),
            Duration.ofMinutes(12),
            meters,
            () -> now);

    private static Jwt token(UUID family, String assurance) {
        return Jwt.withTokenValue("t")
                .header("alg", "ES256")
                .subject(UUID.randomUUID().toString())
                .claim("sid", family.toString())
                .claim("aal", assurance)
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(600))
                .build();
    }

    private UUID live() {
        UUID family = UUID.randomUUID();
        database.families.put(family, SessionRevocations.Liveness.LIVE);
        return family;
    }

    private Verdict get(UUID family) {
        return revocations.check(token(family, "OTP"), "GET", "/v1/me");
    }

    private double count(String name, String tag, String value) {
        var counter = meters.find(name).tag(tag, value).counter();
        return counter == null ? 0 : counter.count();
    }

    @Test
    void aLiveSessionIsAskedOfTheDatabaseOnceThenServedFromRedis() {
        UUID family = live();
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(database.reads).isEqualTo(1);
        assertThat(redis.values).containsEntry(SessionRevocations.PREFIX + family, "1");
    }

    @Test
    void anEndedSessionIsRefusedAtOnceEvenWhenRedisStillSaidLive() {
        UUID family = live();
        UUID other = live();
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(get(other)).isEqualTo(Verdict.ALLOW);

        database.families.put(family, SessionRevocations.Liveness.ENDED);
        revocations.ended(List.of(family));

        assertThat(get(family)).isEqualTo(Verdict.REVOKED);
        assertThat(redis.values).containsEntry(SessionRevocations.PREFIX + family, "0");
        // Another session of the same person is not touched.
        assertThat(get(other)).isEqualTo(Verdict.ALLOW);
        assertThat(count("beavent.auth.access.refused", "reason", "revoked")).isEqualTo(1);
    }

    @Test
    void aRevocationThatCouldNotReachRedisStillHoldsOnThisInstanceAndElsewhereOnceTheLiveAnswerRunsOut() {
        UUID family = live();
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        database.families.put(family, SessionRevocations.Liveness.ENDED);

        redis.down = true;
        revocations.ended(List.of(family));
        assertThat(count("beavent.auth.revocation.degraded", "mode", "publish_failed"))
                .isEqualTo(1);
        redis.down = false;

        // This instance remembers; Redis still says "live" until its 15 seconds run out (another instance would
        // believe it that long), then the database is asked again.
        assertThat(get(family)).isEqualTo(Verdict.REVOKED);
        redis.values.remove(SessionRevocations.PREFIX + family);
        SessionRevocations elsewhere = new SessionRevocations(
                redis,
                database,
                new IdentityProperties.Revocation(
                        Duration.ofSeconds(15), Duration.ofSeconds(5), Duration.ofSeconds(5), Duration.ofSeconds(60)),
                Duration.ofMinutes(12),
                meters,
                () -> now);
        assertThat(elsewhere.check(token(family, "OTP"), "GET", "/v1/me")).isEqualTo(Verdict.REVOKED);
    }

    @Test
    void aSuspendedAccountIsRefusedButOnlyBrieflyRemembered() {
        UUID family = UUID.randomUUID();
        database.families.put(family, SessionRevocations.Liveness.ACCOUNT_INACTIVE);
        assertThat(get(family)).isEqualTo(Verdict.REVOKED);
        assertThat(redis.values).containsEntry(SessionRevocations.PREFIX + family, "0");

        // Restored (and its "refused" answer expired in Redis): the session works again.
        database.families.put(family, SessionRevocations.Liveness.LIVE);
        redis.values.remove(SessionRevocations.PREFIX + family);
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
    }

    @Test
    void withRedisDownEveryRouteClassIsDecidedByTheDatabase() {
        UUID family = live();
        UUID ended = UUID.randomUUID();
        redis.down = true;

        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(revocations.check(token(family, "OTP"), "POST", "/v1/orgs/x/events"))
                .isEqualTo(Verdict.ALLOW);
        assertThat(revocations.check(token(family, "STEP_UP"), "GET", "/v1/admin/payouts"))
                .isEqualTo(Verdict.ALLOW);
        assertThat(get(ended)).isEqualTo(Verdict.REVOKED);
        assertThat(revocations.check(token(ended, "OTP"), "POST", "/v1/me")).isEqualTo(Verdict.REVOKED);
        assertThat(revocations.check(token(ended, "STEP_UP"), "GET", "/v1/admin/payouts"))
                .isEqualTo(Verdict.REVOKED);

        // Redis is not asked again on every request: once it failed, it is retried after 5 seconds.
        int gets = redis.gets;
        get(family);
        assertThat(redis.gets).isEqualTo(gets);
        assertThat(count("beavent.auth.revocation.degraded", "mode", "redis_unavailable"))
                .isEqualTo(1);

        // Within 5 seconds this instance trusts its own answer; after that it asks the database again.
        int reads = database.reads;
        get(family);
        assertThat(database.reads).isEqualTo(reads);
        now += 6_000;
        get(family);
        assertThat(database.reads).isEqualTo(reads + 1);

        // A revocation made on this instance while Redis is down holds here at once.
        revocations.ended(List.of(family));
        assertThat(get(family)).isEqualTo(Verdict.REVOKED);

        // Redis back: used again after the retry delay.
        redis.down = false;
        now += 6_000;
        UUID fresh = live();
        assertThat(get(fresh)).isEqualTo(Verdict.ALLOW);
        assertThat(redis.values).containsEntry(SessionRevocations.PREFIX + fresh, "1");
    }

    @Test
    void withRedisAndTheDatabaseDownOnlyRecentReadsGoAheadAndEverythingElseFailsClosed() {
        UUID family = live();
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        UUID neverSeen = live();
        redis.down = true;
        database.down = true;
        now += 6_000; // past this instance's own 5-second trust

        // Reads of a session seen live a moment ago: fail open (counted).
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(revocations.check(token(family, "OTP"), "HEAD", "/v1/me")).isEqualTo(Verdict.ALLOW);
        assertThat(count("beavent.auth.revocation.degraded", "mode", "read_allowed"))
                .isEqualTo(2);
        // Writes, the admin console and step-up tokens: fail closed.
        assertThat(revocations.check(token(family, "OTP"), "POST", "/v1/me/devices"))
                .isEqualTo(Verdict.UNAVAILABLE);
        assertThat(revocations.check(token(family, "OTP"), "DELETE", "/v1/me/sessions/x"))
                .isEqualTo(Verdict.UNAVAILABLE);
        assertThat(revocations.check(token(family, "OTP"), "GET", "/v1/admin/users"))
                .isEqualTo(Verdict.UNAVAILABLE);
        assertThat(revocations.check(token(family, "STEP_UP"), "GET", "/v1/orgs/x/finance/export"))
                .isEqualTo(Verdict.UNAVAILABLE);
        // A session this instance never saw: fail closed, even for a read.
        assertThat(get(neverSeen)).isEqualTo(Verdict.UNAVAILABLE);
        // The grace is short: a minute after the session was last seen live, reads fail closed too.
        now += 60_000;
        assertThat(get(family)).isEqualTo(Verdict.UNAVAILABLE);
        assertThat(count("beavent.auth.access.refused", "reason", "unavailable"))
                .isEqualTo(6);
    }

    @Test
    void withOnlyTheDatabaseDownRedisStillAnswersForKnownSessions() {
        UUID family = live();
        UUID ended = live();
        assertThat(get(family)).isEqualTo(Verdict.ALLOW);
        assertThat(get(ended)).isEqualTo(Verdict.ALLOW);
        revocations.ended(List.of(ended));
        database.down = true;

        assertThat(revocations.check(token(family, "OTP"), "POST", "/v1/me/devices"))
                .isEqualTo(Verdict.ALLOW);
        assertThat(revocations.check(token(ended, "OTP"), "GET", "/v1/me")).isEqualTo(Verdict.REVOKED);
        // Unknown to Redis and no database: a write fails closed.
        assertThat(revocations.check(token(UUID.randomUUID(), "OTP"), "POST", "/v1/me/devices"))
                .isEqualTo(Verdict.UNAVAILABLE);
    }

    @Test
    void aTokenWithoutAUsableSessionIsRefused() {
        Jwt broken = Jwt.withTokenValue("t")
                .header("alg", "ES256")
                .subject(UUID.randomUUID().toString())
                .claim("sid", "not-a-uuid")
                .claim("aal", "OTP")
                .build();
        assertThat(revocations.check(broken, "GET", "/v1/me")).isEqualTo(Verdict.REVOKED);
    }
}
