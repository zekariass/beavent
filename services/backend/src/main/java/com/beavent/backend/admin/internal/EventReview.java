package com.beavent.backend.admin.internal;

import static com.beavent.db.tenant.Tables.MEMBERS;

import com.beavent.backend.events.Events;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * Events waiting for staff (plan 6.1): a new organizer's first event is read before it goes live. Staff with
 * {@code admin.moderation} in the organizer's market list them, approve (the event goes live, or waits for its
 * publishing time) or send them back with a reason the organizer reads. Staff cannot decide about an organization they
 * belong to.
 */
@Component
public class EventReview {

    static final String PERMISSION = "admin.moderation";
    private static final List<String> STATUSES = List.of("PENDING_REVIEW", "DRAFT");
    private static final Field<UUID> MARKET = DSL.field("o.home_market_id", UUID.class);

    private final DSLContext system;
    private final Events events;

    EventReview(@SystemDb DSLContext system, Events events) {
        this.system = system;
        this.events = events;
    }

    /** Events waiting for review by default (oldest first); {@code DRAFT} lists ones sent back (newest first). */
    public AdminBodies.Page<Events.Review> queue(StaffAccess staff, String status, String cursor, int limit) {
        staff.require(PERMISSION);
        String wanted = status == null ? "PENDING_REVIEW" : status;
        if (!STATUSES.contains(wanted)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown status: " + status);
        }
        Condition condition =
                staff.marketFilter(PERMISSION, MARKET).and(DSL.field("e.status").eq(wanted));
        if (wanted.equals("DRAFT")) {
            condition = condition.and(DSL.field("e.review_note").isNotNull());
        }
        if (cursor != null) {
            condition = condition.and(DSL.field("e.id", UUID.class).gt(Directory.cursorId(cursor)));
        }
        List<UUID> ids = system.select(DSL.field("e.id", UUID.class))
                .from("events.events e JOIN tenant.organizations o ON o.id = e.org_id")
                .where(condition)
                .orderBy(DSL.field("e.id"))
                .limit(limit + 1)
                .fetch(0, UUID.class);
        return Directory.page(events.forReview(ids), limit, Events.Review::id);
    }

    public Events.Review decide(StaffAccess staff, UUID eventId, Events.Decision decision, String reason) {
        UUID market = events.marketOf(eventId);
        if (market == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
        }
        staff.requireInMarket(PERMISSION, market);
        UUID orgId = events.organizationOf(eventId);
        if (system.fetchExists(
                MEMBERS,
                MEMBERS.ORG_ID.eq(orgId).and(MEMBERS.USER_ID.eq(staff.userId())).and(MEMBERS.STATUS.ne("REMOVED")))) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "You belong to this organization; another reviewer must decide.");
        }
        return events.decide(eventId, staff.userId(), decision, reason.strip(), Instant.now());
    }
}
