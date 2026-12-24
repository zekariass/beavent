package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.DEVICES;
import static com.beavent.db.iam.Tables.SESSIONS;
import static com.beavent.db.iam.Tables.USERS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.IdentityDb;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.db.iam.tables.records.SessionsRecord;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * Sign-in sessions with rotating refresh tokens. Each refresh replaces the session row with a new one in the same
 * family; presenting an already-rotated token is treated as theft and revokes the whole family (docs/03 §2.5).
 * Methods must run inside an identity-role transaction.
 */
@Component
public class Sessions {

    public record SessionView(
            UUID familyId,
            String clientApp,
            String deviceLabel,
            String ipAddress,
            OffsetDateTime createdAt,
            OffsetDateTime lastUsedAt) {}

    private final DSLContext dsl;
    private final JwtKeys keys;
    private final Crypto crypto;
    private final IdentityProperties properties;
    private final Audit audit;
    private final SessionRevocations revocations;

    Sessions(
            @IdentityDb DSLContext dsl,
            JwtKeys keys,
            Crypto crypto,
            IdentityProperties properties,
            Audit audit,
            SessionRevocations revocations) {
        this.dsl = dsl;
        this.keys = keys;
        this.crypto = crypto;
        this.properties = properties;
        this.audit = audit;
        this.revocations = revocations;
    }

    /** Starts a new session family after a completed sign-in. */
    public TokenPair start(UUID userId, ClientContext client, Assurance assurance) {
        UUID deviceId = upsertDevice(userId, client.device());
        UUID familyId = UUID.randomUUID();
        TokenPair tokens =
                insert(userId, familyId, client.clientApp(), deviceId, assurance, client, accessTtl(assurance), null);
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                null,
                "session.start",
                "iam.session",
                familyId.toString(),
                null,
                Map.of("clientApp", client.clientApp(), "assurance", assurance.name()),
                null));
        return tokens;
    }

    /** Exchanges a refresh token for a new pair. Reuse of a rotated token revokes the family. */
    public RotationResult rotate(String refreshToken, ClientContext client) {
        SessionsRecord current = dsl.selectFrom(SESSIONS)
                .where(SESSIONS.REFRESH_TOKEN_HASH.eq(crypto.tokenHash(refreshToken)))
                .forUpdate()
                .fetchOne();
        if (current == null) {
            return RotationResult.rejected();
        }
        if (current.getRevokedAt() != null) {
            if ("ROTATED".equals(current.getRevokeReason())) {
                revokeFamily(current.getFamilyId(), "REUSE_DETECTED");
                audit.record(new Audit.Entry(
                        Audit.Actor.SYSTEM,
                        current.getUserId(),
                        null,
                        "session.refresh_reuse_detected",
                        "iam.session",
                        current.getFamilyId().toString(),
                        null,
                        null,
                        "A rotated refresh token was presented again; the session family was revoked"));
                return RotationResult.reused();
            }
            return RotationResult.rejected();
        }
        if (current.getExpiresAt().toInstant().isBefore(Instant.now())) {
            return RotationResult.rejected();
        }
        // A locked, suspended or closed account keeps no session: its refresh tokens stop working at once, and so do
        // its access tokens (SessionRevocations reads the account status too).
        String accountStatus = dsl.select(USERS.STATUS)
                .from(USERS)
                .where(USERS.ID.eq(current.getUserId()))
                .fetchOne(USERS.STATUS);
        if (!"ACTIVE".equals(accountStatus)) {
            revokeFamily(
                    current.getFamilyId(),
                    "CLOSED".equals(accountStatus) || "MERGED".equals(accountStatus) ? "ACCOUNT_CLOSED" : "ADMIN");
            return RotationResult.rejected();
        }
        Instant limit = absoluteLimit(current);
        if (limit != null && !limit.isAfter(Instant.now())) {
            revokeFamily(current.getFamilyId(), "EXPIRED");
            return RotationResult.rejected();
        }
        Assurance assurance = Assurance.valueOf(current.getAssuranceLevel());
        return RotationResult.ok(replace(current, client, assurance, accessTtl(assurance), limit));
    }

    /** Re-issues the caller's session with a short-lived STEP_UP access token. */
    public TokenPair stepUp(UUID userId, UUID familyId, ClientContext client) {
        SessionsRecord current = active(userId, familyId);
        Instant limit = absoluteLimit(current);
        if (limit != null && !limit.isAfter(Instant.now())) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED, "This session has ended. Please sign in again.");
        }
        TokenPair base = replace(
                current, client, Assurance.valueOf(current.getAssuranceLevel()), properties.stepUpTokenTtl(), limit);
        Instant now = Instant.now();
        Instant expires = now.plus(properties.stepUpTokenTtl());
        if (limit != null && limit.isBefore(expires)) {
            expires = limit;
        }
        String stepUpAccess = keys.sign(userId, familyId, current.getClientApp(), Assurance.STEP_UP, now, expires);
        audit.userAction(userId, "session.step_up", "iam.session", familyId.toString());
        return new TokenPair(
                userId, familyId, stepUpAccess, expires, base.refreshToken(), base.refreshTokenExpiresAt());
    }

    /**
     * Ends a session family. Every way a session ends goes through this class, so the access tokens already issued for
     * it stop working on the next request once the transaction commits (SEC-11, {@link SessionRevocations}). An admin
     * suspension or a phone change, when they are built, end the person's sessions with {@link #revokeAll}.
     */
    public void revokeFamily(UUID familyId, String reason) {
        dsl.update(SESSIONS)
                .set(SESSIONS.REVOKED_AT, OffsetDateTime.now())
                .set(SESSIONS.REVOKE_REASON, reason)
                .where(SESSIONS.FAMILY_ID.eq(familyId), SESSIONS.REVOKED_AT.isNull())
                .execute();
        revocations.ended(List.of(familyId));
    }

    /** Revokes the session of {@code refreshToken} if it belongs to {@code userId}. */
    public void revokeByRefreshToken(UUID userId, String refreshToken) {
        SessionsRecord row = dsl.selectFrom(SESSIONS)
                .where(SESSIONS.REFRESH_TOKEN_HASH.eq(crypto.tokenHash(refreshToken)), SESSIONS.USER_ID.eq(userId))
                .fetchOne();
        if (row != null) {
            revokeFamily(row.getFamilyId(), "LOGOUT");
        }
    }

    /** Revokes every session of the user except {@code keepFamilyId} (may be null). */
    public int revokeAll(UUID userId, UUID keepFamilyId, String reason) {
        var condition = SESSIONS.USER_ID.eq(userId).and(SESSIONS.REVOKED_AT.isNull());
        if (keepFamilyId != null) {
            condition = condition.and(SESSIONS.FAMILY_ID.ne(keepFamilyId));
        }
        List<UUID> families = dsl.update(SESSIONS)
                .set(SESSIONS.REVOKED_AT, OffsetDateTime.now())
                .set(SESSIONS.REVOKE_REASON, reason)
                .where(condition)
                .returning(SESSIONS.FAMILY_ID)
                .fetch(SESSIONS.FAMILY_ID);
        revocations.ended(new java.util.LinkedHashSet<>(families));
        return families.size();
    }

    /** Revokes every session of the user signed in to {@code clientApp} (for example {@code ADMIN_CONSOLE}). */
    public int revokeAllOfClient(UUID userId, String clientApp, String reason) {
        List<UUID> families = dsl.update(SESSIONS)
                .set(SESSIONS.REVOKED_AT, OffsetDateTime.now())
                .set(SESSIONS.REVOKE_REASON, reason)
                .where(SESSIONS.USER_ID.eq(userId), SESSIONS.CLIENT_APP.eq(clientApp), SESSIONS.REVOKED_AT.isNull())
                .returning(SESSIONS.FAMILY_ID)
                .fetch(SESSIONS.FAMILY_ID);
        revocations.ended(new java.util.LinkedHashSet<>(families));
        return families.size();
    }

    public boolean revokeOwnFamily(UUID userId, UUID familyId) {
        int changed = dsl.update(SESSIONS)
                .set(SESSIONS.REVOKED_AT, OffsetDateTime.now())
                .set(SESSIONS.REVOKE_REASON, "LOGOUT")
                .where(SESSIONS.USER_ID.eq(userId), SESSIONS.FAMILY_ID.eq(familyId), SESSIONS.REVOKED_AT.isNull())
                .execute();
        if (changed > 0) {
            revocations.ended(List.of(familyId));
        }
        return changed > 0;
    }

    public List<SessionView> active(UUID userId) {
        Field<String> ip = DSL.field("host({0})", String.class, SESSIONS.IP_ADDRESS);
        return dsl.select(
                        SESSIONS.FAMILY_ID,
                        SESSIONS.CLIENT_APP,
                        DEVICES.PLATFORM,
                        DEVICES.APP_VERSION,
                        ip,
                        SESSIONS.CREATED_AT,
                        SESSIONS.LAST_USED_AT)
                .from(SESSIONS)
                .leftJoin(DEVICES)
                .on(DEVICES.ID.eq(SESSIONS.DEVICE_ID))
                .where(
                        SESSIONS.USER_ID.eq(userId),
                        SESSIONS.REVOKED_AT.isNull(),
                        SESSIONS.EXPIRES_AT.gt(OffsetDateTime.now()))
                .orderBy(SESSIONS.CREATED_AT.desc())
                .fetch(r -> new SessionView(
                        r.get(SESSIONS.FAMILY_ID),
                        r.get(SESSIONS.CLIENT_APP),
                        r.get(DEVICES.PLATFORM) == null
                                ? null
                                : r.get(DEVICES.PLATFORM)
                                        + (r.get(DEVICES.APP_VERSION) == null ? "" : " " + r.get(DEVICES.APP_VERSION)),
                        r.get(ip),
                        r.get(SESSIONS.CREATED_AT),
                        r.get(SESSIONS.LAST_USED_AT)));
    }

    /**
     * Registers or updates a device and its push token for {@code userId}.
     *
     * @param app {@code CONSUMER} or {@code BUSINESS}; {@code null} (a sign-in sighting) keeps what the device had
     */
    public UUID registerDevice(
            UUID userId,
            String installationId,
            String platform,
            String pushToken,
            String appVersion,
            String locale,
            String app) {
        // A push token moves with the device; clear it from any other installation first (unique).
        if (pushToken != null) {
            dsl.update(DEVICES)
                    .setNull(DEVICES.PUSH_TOKEN)
                    .where(DEVICES.PUSH_TOKEN.eq(pushToken), DEVICES.INSTALLATION_ID.ne(installationId))
                    .execute();
        }
        return dsl.insertInto(DEVICES)
                .set(DEVICES.INSTALLATION_ID, installationId)
                .set(DEVICES.USER_ID, userId)
                .set(DEVICES.PLATFORM, platform)
                .set(DEVICES.PUSH_TOKEN, pushToken)
                .set(DEVICES.APP_VERSION, appVersion)
                .set(DEVICES.LOCALE, locale)
                .set(DEVICES.APP, DSL.coalesce(DSL.val(app, String.class), DSL.inline("CONSUMER")))
                .set(DEVICES.LAST_SEEN_AT, OffsetDateTime.now())
                .onConflict(DEVICES.INSTALLATION_ID)
                .doUpdate()
                .set(DEVICES.USER_ID, userId)
                .set(DEVICES.PLATFORM, platform)
                .set(DEVICES.PUSH_TOKEN, pushToken)
                .set(DEVICES.APP_VERSION, appVersion)
                .set(DEVICES.LOCALE, locale)
                .set(DEVICES.APP, DSL.coalesce(DSL.val(app, String.class), DEVICES.APP))
                .set(DEVICES.LAST_SEEN_AT, OffsetDateTime.now())
                .returning(DEVICES.ID)
                .fetchOne(DEVICES.ID);
    }

    /** Takes the person's push token off the installation (nothing happens when it is not theirs or not known). */
    public void unregisterDevice(UUID userId, String installationId) {
        dsl.update(DEVICES)
                .setNull(DEVICES.PUSH_TOKEN)
                .setNull(DEVICES.USER_ID)
                .set(DEVICES.UPDATED_AT, OffsetDateTime.now())
                .where(DEVICES.INSTALLATION_ID.eq(installationId), DEVICES.USER_ID.eq(userId))
                .execute();
    }

    // --- internals ----------------------------------------------------------------------------------------------

    private UUID upsertDevice(UUID userId, ClientContext.Device device) {
        if (device == null) {
            return null;
        }
        return registerDevice(
                userId, device.installationId(), device.platform(), null, device.appVersion(), null, null);
    }

    private SessionsRecord active(UUID userId, UUID familyId) {
        SessionsRecord row = dsl.selectFrom(SESSIONS)
                .where(SESSIONS.USER_ID.eq(userId), SESSIONS.FAMILY_ID.eq(familyId), SESSIONS.REVOKED_AT.isNull())
                .forUpdate()
                .fetchOne();
        if (row == null) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED, "This session has ended. Please sign in again.");
        }
        return row;
    }

    /**
     * When a session family must end whatever its refreshing: admin-console sessions last at most
     * {@code adminRefreshTokenTtl} (12 hours) from the sign-in, however often they are refreshed (docs/07 9.2). Other
     * clients slide, so this is {@code null} for them.
     */
    private Instant absoluteLimit(SessionsRecord current) {
        if (!"ADMIN_CONSOLE".equals(current.getClientApp())) {
            return null;
        }
        OffsetDateTime started = dsl.select(DSL.min(SESSIONS.CREATED_AT))
                .from(SESSIONS)
                .where(SESSIONS.FAMILY_ID.eq(current.getFamilyId()))
                .fetchOne(0, OffsetDateTime.class);
        return started == null ? null : started.toInstant().plus(properties.adminRefreshTokenTtl());
    }

    private TokenPair replace(
            SessionsRecord current,
            ClientContext client,
            Assurance assurance,
            java.time.Duration accessTtl,
            Instant notAfter) {
        current.setRevokedAt(OffsetDateTime.now());
        current.setRevokeReason("ROTATED");
        current.setRotatedAt(OffsetDateTime.now());
        current.store();
        ClientContext merged = new ClientContext(
                current.getClientApp(),
                null,
                client == null ? null : client.ipAddress(),
                client == null ? null : client.userAgent());
        return insert(
                current.getUserId(),
                current.getFamilyId(),
                current.getClientApp(),
                current.getDeviceId(),
                assurance,
                merged,
                accessTtl,
                notAfter);
    }

    private TokenPair insert(
            UUID userId,
            UUID familyId,
            String clientApp,
            UUID deviceId,
            Assurance assurance,
            ClientContext client,
            java.time.Duration accessTtl,
            Instant notAfter) {
        String refreshToken = Crypto.randomToken();
        Instant now = Instant.now();
        Instant refreshExpires = now.plus(
                "ADMIN_CONSOLE".equals(clientApp) ? properties.adminRefreshTokenTtl() : properties.refreshTokenTtl());
        if (notAfter != null && notAfter.isBefore(refreshExpires)) {
            refreshExpires = notAfter;
        }
        dsl.insertInto(SESSIONS)
                .set(SESSIONS.USER_ID, userId)
                .set(SESSIONS.CLIENT_APP, clientApp)
                .set(SESSIONS.DEVICE_ID, deviceId)
                .set(SESSIONS.FAMILY_ID, familyId)
                .set(SESSIONS.REFRESH_TOKEN_HASH, crypto.tokenHash(refreshToken))
                .set(SESSIONS.ASSURANCE_LEVEL, assurance.name())
                .set(SESSIONS.IP_ADDRESS, (Object) DSL.field(
                        "cast({0} as inet)",
                        Object.class, DSL.val(client == null ? null : client.ipAddress(), String.class)))
                .set(SESSIONS.USER_AGENT, client == null ? null : truncate(client.userAgent(), 500))
                .set(SESSIONS.LAST_USED_AT, OffsetDateTime.now())
                .set(SESSIONS.EXPIRES_AT, OffsetDateTime.ofInstant(refreshExpires, ZoneOffset.UTC))
                .execute();
        Instant accessExpires = now.plus(accessTtl);
        if (notAfter != null && notAfter.isBefore(accessExpires)) {
            accessExpires = notAfter;
        }
        String access = keys.sign(userId, familyId, clientApp, assurance, now, accessExpires);
        return new TokenPair(userId, familyId, access, accessExpires, refreshToken, refreshExpires);
    }

    private java.time.Duration accessTtl(Assurance assurance) {
        return assurance == Assurance.STEP_UP ? properties.stepUpTokenTtl() : properties.accessTokenTtl();
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }

    public record RotationResult(TokenPair tokens, boolean reuseDetected) {
        static RotationResult ok(TokenPair tokens) {
            return new RotationResult(tokens, false);
        }

        static RotationResult rejected() {
            return new RotationResult(null, false);
        }

        static RotationResult reused() {
            return new RotationResult(null, true);
        }
    }
}
