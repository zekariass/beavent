package com.beavent.backend.identity.internal;

import static com.beavent.db.iam.Tables.IDENTIFIER_CHANGES;

import com.beavent.backend.platform.IdentityDb;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * The record of phone numbers and email addresses people changed, and the hold it puts on sensitive actions: for
 * {@code beavent.auth.phone-change.hold} (24 hours) after a change of EITHER, no fresh code (step-up) is given, so a
 * thief who took the number or the inbox cannot at once change a payout account, refund large sums, export attendee
 * lists or change roles while the real owner finds out.
 */
@Component
public class IdentifierChanges {

    private final DSLContext dsl;
    private final IdentityProperties properties;

    IdentifierChanges(@IdentityDb DSLContext dsl, IdentityProperties properties) {
        this.dsl = dsl;
        this.properties = properties;
    }

    /** When sensitive actions are allowed again for this person, or empty when nothing is held. */
    public Optional<Instant> heldUntil(UUID userId) {
        Duration hold = properties.phoneChange().hold();
        if (hold.isZero() || hold.isNegative()) {
            return Optional.empty();
        }
        OffsetDateTime last = dsl.select(DSL.max(IDENTIFIER_CHANGES.CHANGED_AT))
                .from(IDENTIFIER_CHANGES)
                .where(IDENTIFIER_CHANGES.USER_ID.eq(userId))
                .fetchOne(0, OffsetDateTime.class);
        if (last == null) {
            return Optional.empty();
        }
        Instant until = last.toInstant().plus(hold);
        return until.isAfter(Instant.now()) ? Optional.of(until) : Optional.empty();
    }

    /** Refuses a step-up (a fresh code) while a recent number change holds sensitive actions. */
    public void requireNoHold(UUID userId) {
        heldUntil(userId).ifPresent(until -> {
            throw new com.beavent.backend.platform.ApiException(
                    com.beavent.backend.platform.ProblemCode.FORBIDDEN,
                    "For your security, actions that need a fresh confirmation are paused after a phone number or email change."
                            + " You can do them again after " + until + ".",
                    java.util.Map.of(
                            "reason", "STEP_UP_HOLD",
                            "holdUntil", until.toString(),
                            "retryAfterSeconds",
                                    Math.max(
                                            1,
                                            Duration.between(Instant.now(), until)
                                                    .toSeconds())));
        });
    }

    void record(UUID userId, String kind, String oldValue, String newValue, UUID sessionFamilyId, String ipAddress) {
        dsl.insertInto(IDENTIFIER_CHANGES)
                .set(IDENTIFIER_CHANGES.USER_ID, userId)
                .set(IDENTIFIER_CHANGES.KIND, kind)
                .set(IDENTIFIER_CHANGES.OLD_VALUE, oldValue)
                .set(IDENTIFIER_CHANGES.NEW_VALUE, newValue)
                .set(IDENTIFIER_CHANGES.SESSION_FAMILY_ID, sessionFamilyId)
                .set(IDENTIFIER_CHANGES.IP_ADDRESS, (Object)
                        DSL.field("cast({0} as inet)", Object.class, DSL.val(ipAddress, String.class)))
                .execute();
    }
}
