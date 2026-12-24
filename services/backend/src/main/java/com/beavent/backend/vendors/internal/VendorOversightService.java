package com.beavent.backend.vendors.internal;

import static com.beavent.db.vendors.Tables.PROFILES;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.VendorOversight;
import com.beavent.db.vendors.tables.records.ProfilesRecord;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Staff suspend and restore a vendor's listing, and cancel a booking on behalf of one side (docs/11 §9). The profile
 * row is locked for the change, so a request to the vendor, a quote it sends or a deposit it takes happens either
 * before the suspension (and stands) or after it (and is refused).
 */
@Component
class VendorOversightService implements VendorOversight {

    private final DSLContext system;
    private final TransactionTemplate systemTx;
    private final VendorBookingService bookings;
    private final VendorReads reads;
    private final Outbox outbox;
    private final Audit audit;

    VendorOversightService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTx,
            VendorBookingService bookings,
            VendorReads reads,
            Outbox outbox,
            Audit audit) {
        this.system = system;
        this.systemTx = systemTx;
        this.bookings = bookings;
        this.reads = reads;
        this.outbox = outbox;
        this.audit = audit;
    }

    @Override
    public Suspension suspend(UUID orgId, UUID staffUserId, String reason, Instant now) {
        String why = reason.strip();
        boolean changed = Boolean.TRUE.equals(systemTx.execute(tx -> {
            ProfilesRecord p = locked(orgId);
            if (p.getSuspendedAt() != null) return false;
            system.update(PROFILES)
                    .set(PROFILES.SUSPENDED_AT, now.atOffset(ZoneOffset.UTC))
                    .set(PROFILES.SUSPENDED_BY, staffUserId)
                    .set(PROFILES.SUSPENSION_REASON, why)
                    .where(PROFILES.ORG_ID.eq(orgId))
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staffUserId,
                    orgId,
                    "vendor_listing.suspended",
                    "vendors.profile",
                    orgId.toString(),
                    Map.of("suspended", false),
                    Map.of("suspended", true),
                    why));
            announce(orgId, "vendor_profile.suspended", why, now);
            return true;
        }));
        // After the suspension is in: nothing new can be held, and what is being paid is let go.
        int released = changed ? bookings.releaseHolds(orgId, now) : 0;
        return state(orgId, released);
    }

    @Override
    public Suspension restore(UUID orgId, UUID staffUserId, String reason, Instant now) {
        String why = reason.strip();
        systemTx.executeWithoutResult(tx -> {
            ProfilesRecord p = locked(orgId);
            if (p.getSuspendedAt() == null) return;
            system.update(PROFILES)
                    .setNull(PROFILES.SUSPENDED_AT)
                    .setNull(PROFILES.SUSPENDED_BY)
                    .setNull(PROFILES.SUSPENSION_REASON)
                    .where(PROFILES.ORG_ID.eq(orgId))
                    .execute();
            Map<String, Object> before = new LinkedHashMap<>();
            before.put("suspended", true);
            before.put("reason", p.getSuspensionReason());
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staffUserId,
                    orgId,
                    "vendor_listing.restored",
                    "vendors.profile",
                    orgId.toString(),
                    before,
                    Map.of("suspended", false),
                    why));
            announce(orgId, "vendor_profile.restored", why, now);
        });
        return state(orgId, 0);
    }

    @Override
    public CancelTerms cancelTerms(UUID bookingId, Instant now) {
        return bookings.cancelTerms(bookingId, now);
    }

    @Override
    public void cancel(UUID bookingId, String onBehalfOf, UUID staffUserId, String reason, Instant now) {
        bookings.cancelByStaff(bookingId, onBehalfOf, staffUserId, reason, now);
    }

    private ProfilesRecord locked(UUID orgId) {
        ProfilesRecord p = system.selectFrom(PROFILES)
                .where(PROFILES.ORG_ID.eq(orgId))
                .forUpdate()
                .fetchOne();
        if (p == null) throw new ApiException(ProblemCode.NOT_FOUND, "This organization offers no event services.");
        return p;
    }

    private void announce(UUID orgId, String type, String reason, Instant now) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("orgId", orgId.toString());
        payload.put("at", now.toString());
        payload.put("vendorName", reads.vendorName(orgId));
        payload.put("reason", reason);
        outbox.publish(new DomainEvent("vendors.profile", orgId, type, 1, orgId, payload));
    }

    private Suspension state(UUID orgId, int released) {
        ProfilesRecord p =
                system.selectFrom(PROFILES).where(PROFILES.ORG_ID.eq(orgId)).fetchSingle();
        return new Suspension(
                orgId,
                p.getSuspendedAt() == null ? null : p.getSuspendedAt().toInstant(),
                p.getSuspensionReason(),
                released);
    }
}
