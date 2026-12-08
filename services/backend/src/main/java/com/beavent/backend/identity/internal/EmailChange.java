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
import org.jooq.Field;
import org.jooq.impl.DSL;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A person adds or changes the email address that signs them in, in two steps: the same pattern, limits and hold as
 * {@link PhoneChange} (plan 9.2).
 *
 * <ol>
 *   <li>{@link #request}: needs a fresh code on the CURRENT phone or verified email (the step-up token the caller
 *       already holds) and sends a one-time code to the NEW address. The address is checked and normalised
 *       ({@link EmailAddresses}) and must not be the verified address of another account.
 *   <li>{@link #confirm}: the code from the new address, from the same session. In one transaction the address is set
 *       and marked verified, every OTHER session of the person ends, the change is recorded (old and new), audited, and
 *       the OLD verified email and the verified phone are told. For 24 hours afterwards no fresh code is given
 *       ({@link IdentifierChanges}: one hold for a change of either identifier).
 * </ol>
 *
 * Adding an address (the account had none, or only an unverified one typed into the profile) is treated exactly like
 * changing one: it makes the inbox a way to sign in, which is as much of a takeover lever as a new number.
 *
 * <p>"In use" means the VERIFIED address of another account, compared case-insensitively and without any {@code +tag}
 * the other address carries. An UNVERIFIED copy of the address on another account (typed into a profile, never proven)
 * does not block: when the person proves the inbox it is released from that account, as email sign-in does
 * ({@link Accounts#findOrCreateByVerifiedEmail}), and the release is audited.
 */
@Component
public class EmailChange {

    public record Result(UsersRecord user, int otherSessionsEnded, Instant heldUntil) {}

    /** The address without a {@code +tag}, lower case: what "the same inbox" means here (matches the index). */
    private static final Field<String> CANONICAL =
            DSL.field("regexp_replace(lower(cast({0} as text)), '\\+[^@]*@', '@')", String.class, USERS.EMAIL);

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Otps otps;
    private final Sessions sessions;
    private final IdentifierChanges changes;
    private final Audit audit;
    private final SecurityNotices notices;
    private final RateLimiter limiter;
    private final IdentityProperties.EmailChange config;
    private final Accounts accounts;

    EmailChange(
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
        this.config = properties.emailChange();
        this.accounts = accounts;
    }

    /** Step 1. The caller has already checked that the token is a fresh step-up. */
    public Otps.Challenge request(UUID userId, UUID sessionFamilyId, String newEmail, String language, String ip) {
        limiter.hit("emailchange:user-hour:" + userId, config.requestsPerUserPerHour(), Duration.ofHours(1));
        limiter.hit("emailchange:user-day:" + userId, config.requestsPerUserPerDay(), Duration.ofDays(1));
        if (ip != null) {
            limiter.hit("emailchange:ip-hour:" + ip, config.requestsPerIpPerHour(), Duration.ofHours(1));
        }
        String address = EmailAddresses.normalise(newEmail);
        UsersRecord user = transactions.execute(s -> {
            UsersRecord u = accounts.byId(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
            Accounts.requireActive(u);
            requireNotStaff(userId);
            requirePhoneIfConfigured(u);
            changes.requireNoHold(userId);
            return u;
        });
        if (address.equalsIgnoreCase(user.getEmail()) && user.getEmailVerifiedAt() != null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "That is already the email address on your account.");
        }
        if (verifiedElsewhere(address, userId)) {
            // Said plainly: the person needs to know to ask support about the other account. Probing is limited by
            // the step-up it needs and the per-person and per-address limits above.
            throw new ApiException(ProblemCode.CONFLICT, "That email address already belongs to another account.");
        }
        Map<String, Object> context = new HashMap<>();
        context.put("clientApp", "MOBILE_APP");
        context.put("language", language == null ? "en" : language);
        context.put("sessionFamilyId", sessionFamilyId.toString());
        return otps.request(null, address, "CHANGE_EMAIL", "EMAIL", userId, ip, language, context, config.codeTtl());
    }

    /** Step 2. Wrong, used, expired or foreign codes all fail the same way (401); a replay changes nothing. */
    public Result confirm(UUID userId, UUID sessionFamilyId, UUID challengeId, String code, String ip) {
        limiter.hit("emailchange:confirm-user:" + userId, config.confirmsPerUserPerHour(), Duration.ofHours(1));
        if (ip != null) {
            limiter.hit("emailchange:confirm-ip:" + ip, config.confirmsPerIpPerHour(), Duration.ofHours(1));
        }
        Otps.Verified verified = otps.verify(challengeId, code, "CHANGE_EMAIL");
        String newEmail = verified.email();
        if (newEmail == null
                || !userId.equals(verified.userId())
                || !sessionFamilyId.toString().equals(verified.context().get("sessionFamilyId"))) {
            // A code someone else asked for, or from another session: used up, and proves nothing here.
            throw new ApiException(ProblemCode.UNAUTHENTICATED, Otps.FAILED);
        }
        String language = String.valueOf(verified.context().getOrDefault("language", "en"));
        try {
            return transactions.execute(s -> apply(userId, sessionFamilyId, newEmail, language, ip));
        } catch (DuplicateKeyException e) {
            // Someone signed up with the address between the two steps.
            throw new ApiException(ProblemCode.CONFLICT, "That email address already belongs to another account.");
        }
    }

    private Result apply(UUID userId, UUID sessionFamilyId, String newEmail, String language, String ip) {
        UsersRecord user =
                dsl.selectFrom(USERS).where(USERS.ID.eq(userId)).forUpdate().fetchOne();
        if (user == null) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED);
        }
        Accounts.requireActive(user);
        requireNotStaff(userId);
        requirePhoneIfConfigured(user);
        changes.requireNoHold(userId);
        if (verifiedElsewhere(newEmail, userId)) {
            throw new ApiException(ProblemCode.CONFLICT, "That email address already belongs to another account.");
        }
        try {
            releaseUnverifiedCopies(newEmail, userId);
        } catch (DataIntegrityViolationException e) {
            // The other account would be left with no way to sign in at all: leave it, and say the address is taken.
            throw new ApiException(ProblemCode.CONFLICT, "That email address already belongs to another account.");
        }
        String oldEmail = user.getEmail();
        String oldVerifiedEmail = user.getEmailVerifiedAt() == null ? null : oldEmail;
        String verifiedPhone = user.getPhoneVerifiedAt() == null ? null : user.getPhoneE164();
        user.setEmail(newEmail);
        user.setEmailVerifiedAt(OffsetDateTime.now());
        try {
            user.store();
        } catch (DataIntegrityViolationException e) {
            if (e instanceof DuplicateKeyException) {
                throw e;
            }
            throw new ApiException(ProblemCode.CONFLICT, "That email address already belongs to another account.");
        }
        changes.record(userId, "EMAIL", oldEmail, newEmail, sessionFamilyId, ip);
        int ended = sessions.revokeAll(userId, sessionFamilyId, "IDENTIFIER_CHANGED");
        Map<String, Object> before = oldEmail == null ? null : Map.of("email", Masks.email(oldEmail));
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                null,
                "user.email_changed",
                "iam.user",
                userId.toString(),
                before,
                Map.of("email", Masks.email(newEmail), "otherSessionsEnded", ended),
                null));
        // The old inbox (when it was a verified one) and the verified phone hear about it: the way the real owner finds
        // out. The new address just proved itself and is not told. Language is the person's own.
        String preferred = user.getPreferredLanguage() == null ? language : user.getPreferredLanguage();
        notices.toAddress(
                verifiedPhone,
                oldVerifiedEmail,
                preferred,
                SecurityNotices.Kind.EMAIL_CHANGED,
                Map.of("newEmail", Masks.email(newEmail)));
        return new Result(user, ended, changes.heldUntil(userId).orElse(null));
    }

    /** Another account holds this inbox as a verified address (compared without any +tag). */
    private boolean verifiedElsewhere(String address, UUID except) {
        return dsl.fetchExists(
                USERS, CANONICAL.eq(address).and(USERS.ID.ne(except)).and(USERS.EMAIL_VERIFIED_AT.isNotNull()));
    }

    /** The inbox is proven now, so an unproven copy of it on another account goes (never a verified one). */
    private void releaseUnverifiedCopies(String address, UUID except) {
        for (UUID other : dsl.select(USERS.ID)
                .from(USERS)
                .where(USERS.EMAIL.eq(address).and(USERS.ID.ne(except)).and(USERS.EMAIL_VERIFIED_AT.isNull()))
                .forUpdate()
                .fetch(USERS.ID)) {
            dsl.update(USERS).setNull(USERS.EMAIL).where(USERS.ID.eq(other)).execute();
            audit.userAction(other, "user.unverified_email_released", "iam.user", other.toString());
        }
    }

    private void requirePhoneIfConfigured(UsersRecord user) {
        if (config.requireVerifiedPhone() && (user.getPhoneE164() == null || user.getPhoneVerifiedAt() == null)) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "Confirm your phone number before changing the email address.");
        }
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
                    ProblemCode.FORBIDDEN, "Staff accounts change their email through the staff administrators.");
        }
    }
}
