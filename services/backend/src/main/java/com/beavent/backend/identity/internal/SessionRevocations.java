package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.SESSIONS;
import static com.beavent.db.iam.Tables.USERS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.AccessTokenGuard;
import com.beavent.backend.platform.IdentityDb;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Access tokens stop working when their session ends, not when they expire (security review SEC-11; the decision is
 * written up in {@code docs/security/access-token-revocation.md}).
 *
 * <p>Every access token names its session family ({@code sid}). On each request this class answers whether that
 * session is still live:
 *
 * <ol>
 *   <li>Redis key {@code auth:session:<sid>}: {@code 1} live, {@code 0} ended. One GET per request, no database.
 *   <li>On a miss, the database (a live row of the family, and the account {@code ACTIVE}); the answer is written back
 *       for {@code liveFor} (15 s) when live, for the longest access-token life when ended.
 *   <li>Every revocation made through {@link Sessions} writes {@code 0} right after its transaction commits, so sign-out,
 *       session revoke, refresh-token reuse and a refused refresh of a suspended account take effect on the next
 *       request. {@code liveFor} only bounds what this signal cannot see: a lost write while Redis was down, or an
 *       account status changed in the database by hand.
 * </ol>
 *
 * <p>Redis down: each instance asks the database itself and trusts its own answer for {@code localFor} (5 s), and
 * tries Redis again after {@code redisRetryAfter}. Redis and the database both down: a read (GET/HEAD outside the
 * admin console, not a step-up token) of a session this instance saw live within {@code readGrace} goes ahead (fail
 * open, counted); every other request is refused with 503 (fail closed).
 */
@Component
public class SessionRevocations implements AccessTokenGuard {

    /** What the database says about a session. */
    enum Liveness {
        LIVE,
        /** Signed out, revoked or never existed: permanent, a family is never live again. */
        ENDED,
        /** The account is locked, suspended or closed: refused, but not remembered for long (it may be restored). */
        ACCOUNT_INACTIVE
    }

    /** The shared signal between API instances (Redis in the application, a fake in unit tests). */
    interface SharedSignal {
        /** {@code "1"}, {@code "0"} or null; throws when it cannot be reached. */
        String get(String key);

        void set(String key, String value, Duration ttl, boolean onlyIfAbsent);
    }

    /** The source of truth (the database in the application); throws when it cannot be reached. */
    interface Truth {
        Liveness liveness(UUID userId, UUID familyId);
    }

    static final String PREFIX = "auth:session:";
    private static final int LOCAL_MAX = 100_000;
    private static final Logger log = LoggerFactory.getLogger(SessionRevocations.class);

    private record Seen(Liveness state, long at) {}

    private final SharedSignal shared;
    private final Truth truth;
    private final IdentityProperties.Revocation config;
    private final Duration endedFor;
    private final MeterRegistry meters;
    private final LongSupplier clock;
    private final ConcurrentHashMap<UUID, Seen> local = new ConcurrentHashMap<>();
    private volatile long redisRetryAt;
    private volatile long databaseWarnedAt;

    @Autowired
    SessionRevocations(
            StringRedisTemplate redis,
            @IdentityDb DSLContext dsl,
            IdentityProperties properties,
            MeterRegistry meters) {
        this(
                redisSignal(redis),
                databaseTruth(dsl),
                properties.revocation(),
                endedFor(properties),
                meters,
                System::currentTimeMillis);
    }

    SessionRevocations(
            SharedSignal shared,
            Truth truth,
            IdentityProperties.Revocation config,
            Duration endedFor,
            MeterRegistry meters,
            LongSupplier clock) {
        this.shared = shared;
        this.truth = truth;
        this.config = config;
        this.endedFor = endedFor;
        this.meters = meters;
        this.clock = clock;
    }

    // --- the check on every request -------------------------------------------------------------------------------

    @Override
    public Verdict check(Jwt token, String method, String path) {
        UUID userId;
        UUID familyId;
        try {
            userId = UUID.fromString(token.getSubject());
            familyId = UUID.fromString(token.getClaimAsString(Assurance.SESSION_CLAIM));
        } catch (RuntimeException e) {
            return refused("revoked");
        }
        long now = clock.getAsLong();
        Seen seen = local.get(familyId);
        if (seen != null && seen.state() == Liveness.ENDED) {
            return refused("revoked");
        }
        if (now >= redisRetryAt) {
            try {
                String value = shared.get(PREFIX + familyId);
                if ("0".equals(value)) {
                    return refused("revoked");
                }
                if ("1".equals(value)) {
                    remember(familyId, Liveness.LIVE, now);
                    return Verdict.ALLOW;
                }
            } catch (RuntimeException e) {
                redisFailed(now, e);
            }
            if (now >= redisRetryAt) {
                // Redis does not know this session (first request, or its answer expired): ask the database once for
                // all instances.
                Liveness state = ask(userId, familyId, now);
                if (state == null) {
                    return unavailable(seen, now, method, path, token);
                }
                remember(familyId, state, now);
                try {
                    shared.set(
                            PREFIX + familyId,
                            state == Liveness.LIVE ? "1" : "0",
                            state == Liveness.ENDED ? endedFor : config.liveFor(),
                            // Never overwrite a revocation written meanwhile.
                            true);
                } catch (RuntimeException e) {
                    redisFailed(now, e);
                }
                return state == Liveness.LIVE ? Verdict.ALLOW : refused("revoked");
            }
        }
        // Redis cannot be reached: this instance's own recent answer, then the database.
        if (seen != null && now - seen.at() < config.localFor().toMillis()) {
            return seen.state() == Liveness.LIVE ? Verdict.ALLOW : refused("revoked");
        }
        Liveness state = ask(userId, familyId, now);
        if (state == null) {
            return unavailable(seen, now, method, path, token);
        }
        remember(familyId, state, now);
        return state == Liveness.LIVE ? Verdict.ALLOW : refused("revoked");
    }

    // --- revocations ------------------------------------------------------------------------------------------------

    /**
     * Sessions calls this for every family it ends. The signal is written after the transaction commits (never for a
     * revocation that rolled back), before the request that made it answers.
     */
    void ended(Collection<UUID> familyIds) {
        if (familyIds.isEmpty()) {
            return;
        }
        List<UUID> ids = List.copyOf(familyIds);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    publish(ids);
                }
            });
        } else {
            publish(ids);
        }
    }

    private void publish(List<UUID> ids) {
        long now = clock.getAsLong();
        for (UUID id : ids) {
            bound();
            local.put(id, new Seen(Liveness.ENDED, now));
            try {
                shared.set(PREFIX + id, "0", endedFor, false);
            } catch (RuntimeException e) {
                // The database already says ended; other instances learn it when their "live" answer runs out.
                meters.counter("beavent.auth.revocation.degraded", "mode", "publish_failed")
                        .increment();
                log.warn("Could not publish a session revocation to Redis: {}", e.toString());
            }
        }
    }

    // --- internals --------------------------------------------------------------------------------------------------

    private Liveness ask(UUID userId, UUID familyId, long now) {
        try {
            return truth.liveness(userId, familyId);
        } catch (RuntimeException e) {
            meters.counter("beavent.auth.revocation.degraded", "mode", "database_unavailable")
                    .increment();
            if (now - databaseWarnedAt > 10_000) {
                databaseWarnedAt = now;
                log.warn("Could not check a session in the database: {}", e.toString());
            }
            return null;
        }
    }

    private Verdict unavailable(Seen seen, long now, String method, String path, Jwt token) {
        boolean read = ("GET".equals(method) || "HEAD".equals(method))
                && (path == null || !path.startsWith("/v1/admin"))
                && !Assurance.STEP_UP.name().equals(token.getClaimAsString(Assurance.CLAIM));
        if (read
                && seen != null
                && seen.state() == Liveness.LIVE
                && now - seen.at() < config.readGrace().toMillis()) {
            meters.counter("beavent.auth.revocation.degraded", "mode", "read_allowed")
                    .increment();
            return Verdict.ALLOW;
        }
        meters.counter("beavent.auth.access.refused", "reason", "unavailable").increment();
        return Verdict.UNAVAILABLE;
    }

    private Verdict refused(String reason) {
        meters.counter("beavent.auth.access.refused", "reason", reason).increment();
        return Verdict.REVOKED;
    }

    private void redisFailed(long now, RuntimeException e) {
        boolean wasUp = now >= redisRetryAt;
        redisRetryAt = now + config.redisRetryAfter().toMillis();
        if (wasUp) {
            meters.counter("beavent.auth.revocation.degraded", "mode", "redis_unavailable")
                    .increment();
            log.warn("Redis is unavailable for session checks; using the database: {}", e.toString());
        }
    }

    private void remember(UUID familyId, Liveness state, long now) {
        bound();
        // An ended session stays ended: a late "live" answer never replaces it.
        local.merge(familyId, new Seen(state, now), (old, fresh) -> old.state() == Liveness.ENDED ? old : fresh);
    }

    private void bound() {
        if (local.size() >= LOCAL_MAX) {
            local.clear();
        }
    }

    /** As long as any access token of an ended session can still pass its expiry check (plus the decoder's skew). */
    static Duration endedFor(IdentityProperties properties) {
        Duration longest = properties.accessTokenTtl().compareTo(properties.stepUpTokenTtl()) >= 0
                ? properties.accessTokenTtl()
                : properties.stepUpTokenTtl();
        return longest.plusMinutes(2);
    }

    private static SharedSignal redisSignal(StringRedisTemplate redis) {
        return new SharedSignal() {
            @Override
            public String get(String key) {
                return redis.opsForValue().get(key);
            }

            @Override
            public void set(String key, String value, Duration ttl, boolean onlyIfAbsent) {
                if (onlyIfAbsent) {
                    redis.opsForValue().setIfAbsent(key, value, ttl);
                } else {
                    redis.opsForValue().set(key, value, ttl);
                }
            }
        };
    }

    private static Truth databaseTruth(DSLContext dsl) {
        // Outside any transaction: one autocommit read on the identity pool, by the family index.
        return (userId, familyId) -> {
            var row = dsl.select(
                            USERS.STATUS,
                            DSL.field(DSL.exists(DSL.selectOne()
                                    .from(SESSIONS)
                                    .where(
                                            SESSIONS.FAMILY_ID.eq(familyId),
                                            SESSIONS.USER_ID.eq(userId),
                                            SESSIONS.REVOKED_AT.isNull()))))
                    .from(USERS)
                    .where(USERS.ID.eq(userId))
                    .fetchOne();
            if (row == null || !Boolean.TRUE.equals(row.value2())) {
                return Liveness.ENDED;
            }
            return "ACTIVE".equals(row.value1()) ? Liveness.LIVE : Liveness.ACCOUNT_INACTIVE;
        };
    }
}
