package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.IdentityDb;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SecurityNotices;
import com.beavent.db.iam.tables.records.UsersRecord;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A person changes the phone number that signs them in, in two steps (SEC-11 follow-up, plan 9.2).
 *
 * <ol>
 *   <li>{@link #request}: needs a fresh code on the CURRENT number or email (the step-up token the caller already
 *       holds) and sends a one-time code to the NEW number. The new number must not belong to any account.
 *   <li>{@link #confirm}: the code from the new number, from the same session. In one transaction the number changes,
 *       every OTHER session of the person ends, the change is recorded (both numbers), audited, and the old number
 *       and the account's email are told. For 24 hours afterwards no fresh code is given ({@link IdentifierChanges}).
 * </ol>
 *
 * The code is single use, lives ten minutes and dies after five wrong tries ({@link Otps}); asking for it counts
 * towards the sign-in code limits ({@code OtpCaps}: per number, per address, per country prefix, global) and towards the
 * per-person and per-address limits here. Staff accounts do not change their number here (a number swap on a staff
 * account would be an admin-console takeover); the staff administrators do it.
 */
@Component
public class PhoneChange {

    public record Result(UsersRecord user, int otherSessionsEnded, Instant heldUntil) {}

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Otps otps;
    private final Sessions sessions;
    private final IdentifierChanges changes;
    private final Audit audit;
    private final SecurityNotices notices;
    private final RateLimiter limiter;
    private final IdentityProperties.PhoneChange config;
    private final Accounts accounts;

    PhoneChange(
            @IdentityDb DSLContext dsl,
            @IdentityDb TransactionTemplate transactions,
            Otps otps,
            Sessions sessions,
            IdentifierChanges changes,
            Audit audit,
            SecurityNotices notices,
            RateLimiter limiter,
            IdentityProperties properties,
            Accounts accounts) {
        this.dsl = dsl;
        this.transactions = transactions;
        this.otps = otps;
        this.sessions = sessions;
        this.changes = changes;
        this.audit = audit;
        this.notices = notices;
        this.limiter = limiter;
        this.config = properties.phoneChange();
        this.accounts = accounts;
    }

    /** Step 1. The caller has already checked that the token is a fresh step-up. */
    public Otps.Challenge request(UUID userId, UUID sessionFamilyId, String newPhone, String language, String ip) {
        limiter.hit("phonechange:user-hour:" + userId, config.requestsPerUserPerHour(), Duration.ofHours(1));
        limiter.hit("phonechange:user-day:" + userId, config.requestsPerUserPerDay(), Duration.ofDays(1));
        if (ip != null) {
            limiter.hit("phonechange:ip-hour:" + ip, config.requestsPerIpPerHour(), Duration.ofHours(1));
        }
        UsersRecord user = transactions.execute(s -> {
            UsersRecord u = accounts.byId(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
            Accounts.requireActive(u);
            requireNotStaff(userId);
            changes.requireNoHold(userId);
            return u;
        });
        if (newPhone.equals(user.getPhoneE164())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "That is already the number on your account.");
        }
        if (inUse(newPhone, userId)) {
            // Said plainly: the person needs to know to ask support about the other account. Probing is limited by
            // the step-up it needs and the per-person and per-address limits above.
            throw new ApiException(ProblemCode.CONFLICT, "That number already belongs to another account.");
        }
        Map<String, Object> context = new HashMap<>();
        context.put("clientApp", "MOBILE_APP");
        context.put("language", language == null ? "en" : language);
        context.put("sessionFamilyId", sessionFamilyId.toString());
        return otps.request(newPhone, null, "CHANGE_PHONE", "SMS", userId, ip, language, context, config.codeTtl());
    }

    /** Step 2. Wrong, used, expired or foreign codes all fail the same way (401); a replay changes nothing. */
    public Result confirm(UUID userId, UUID sessionFamilyId, UUID challengeId, String code, String ip) {
        limiter.hit("phonechange:confirm-user:" + userId, config.confirmsPerUserPerHour(), Duration.ofHours(1));
        if (ip != null) {
            limiter.hit("phonechange:confirm-ip:" + ip, config.confirmsPerIpPerHour(), Duration.ofHours(1));
        }
        Otps.Verified verified = otps.verify(challengeId, code, "CHANGE_PHONE");
        String newPhone = verified.phone();
        if (newPhone == null
                || !userId.equals(verified.userId())
                || !sessionFamilyId.toString().equals(verified.context().get("sessionFamilyId"))) {
            // A code someone else asked for, or from another session: used up, and proves nothing here.
            throw new ApiException(ProblemCode.UNAUTHENTICATED, Otps.FAILED);
        }
        String language = String.valueOf(verified.context().getOrDefault("language", "en"));
        try {
            return transactions.execute(s -> apply(userId, sessionFamilyId, newPhone, language, ip));
        } catch (DuplicateKeyException e) {
            // Someone signed up with the number between the two steps.
            throw new ApiException(ProblemCode.CONFLICT, "That number already belongs to another account.");
        }
    }

    private Result apply(UUID userId, UUID sessionFamilyId, String newPhone, String language, String ip) {
        UsersRecord user =
                dsl.selectFrom(USERS).where(USERS.ID.eq(userId)).forUpdate().fetchOne();
        if (user == null) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED);
        }
        Accounts.requireActive(user);
        requireNotStaff(userId);
        changes.requireNoHold(userId);
        if (inUse(newPhone, userId)) {
            throw new ApiException(ProblemCode.CONFLICT, "That number already belongs to another account.");
        }
        String oldPhone = user.getPhoneE164();
        String verifiedEmail = user.getEmailVerifiedAt() == null ? null : user.getEmail();
        user.setPhoneE164(newPhone);
        user.setPhoneVerifiedAt(OffsetDateTime.now());
        user.store();
        changes.record(userId, "PHONE", oldPhone, newPhone, sessionFamilyId, ip);
        int ended = sessions.revokeAll(userId, sessionFamilyId, "IDENTIFIER_CHANGED");
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                null,
                "user.phone_changed",
                "iam.user",
                userId.toString(),
                oldPhone == null ? null : Map.of("phone", Masks.phone(oldPhone)),
                Map.of("phone", Masks.phone(newPhone), "otherSessionsEnded", ended),
                null));
        // The old number (and the verified email) hear about it: the way the real owner finds out. Language is the
        // person's own, the one they were using when they asked.
        String preferred = user.getPreferredLanguage() == null ? language : user.getPreferredLanguage();
        notices.toAddress(
                oldPhone,
                verifiedEmail,
                preferred,
                SecurityNotices.Kind.PHONE_CHANGED,
                Map.of("newPhone", Masks.phone(newPhone)));
        return new Result(user, ended, changes.heldUntil(userId).orElse(null));
    }

    private boolean inUse(String phone, UUID except) {
        return dsl.fetchExists(USERS, USERS.PHONE_E164.eq(phone).and(USERS.ID.ne(except)));
    }

    private void requireNotStaff(UUID userId) {
        boolean staff = dsl.fetchExists(
                USER_STAFF_ROLES,
                USER_STAFF_ROLES
                        .USER_ID
                        .eq(userId)
                        .and(USER_STAFF_ROLES.REVOKED_AT.isNull())
                        .and(USER_STAFF_ROLES
                                .EXPIRES_AT
                                .isNull()
                                .or(USER_STAFF_ROLES.EXPIRES_AT.gt(OffsetDateTime.now()))));
        if (staff) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "Staff accounts change their number through the staff administrators.");
        }
    }
}
