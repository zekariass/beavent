package com.beavent.backend.comms.internal;

import com.beavent.backend.comms.Inbox;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The inbox is the notification table seen from the recipient's side. An item is visible once the dispatcher planned
 * it (it has deliveries, so reminders appear when they are due and not before), unless the dispatcher found that it no
 * longer applied ({@code show_in_app = false}) or the person dismissed it. Runs with the system role and always
 * filters by the person.
 */
@Component
class InboxService implements Inbox {

    private static final Logger log = LoggerFactory.getLogger(InboxService.class);
    private static final TypeReference<Map<String, Object>> DATA = new TypeReference<>() {};
    private static final int MAX_LIMIT = 50;

    /** Notifications of this person: sent to their account, or to their client record at any business. */
    private static final String MINE = """
            n.show_in_app AND n.dismissed_at IS NULL
            AND n.template_code NOT LIKE 'MARKETING\\_%'
            AND (n.recipient_user_id = :user
                 OR n.recipient_customer_id IN (SELECT c.id FROM crm.customers c WHERE c.user_id = :user))
            AND EXISTS (SELECT 1 FROM comms.deliveries d WHERE d.notification_id = n.id)
            """;

    private final DSLContext system;
    private final JsonMapper json;

    InboxService(@SystemDb DSLContext system, JsonMapper json) {
        this.system = system;
        this.json = json;
    }

    @Override
    public Page list(UUID userId, String language, boolean unreadOnly, String cursor, int limit) {
        int size = Math.max(1, Math.min(limit, MAX_LIMIT));
        OffsetDateTime beforeAt = null;
        UUID beforeId = null;
        if (cursor != null && !cursor.isBlank()) {
            try {
                String[] parts = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8).split("\\|");
                beforeAt = Instant.parse(parts[0]).atOffset(ZoneOffset.UTC);
                beforeId = UUID.fromString(parts[1]);
            } catch (RuntimeException e) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "That page marker is not valid.");
            }
        }
        String lang = language != null ? Texts.language(language) : accountLanguage(userId);
        var rows = system.resultQuery(
                        "SELECT n.id, n.template_code, n.data::text AS data, n.send_after, n.read_at FROM comms.notifications n WHERE "
                                + MINE.replace(":user", "?")
                                + (unreadOnly ? " AND n.read_at IS NULL" : "")
                                + (beforeAt == null ? "" : " AND (n.send_after, n.id) < (?::timestamptz, ?::uuid)")
                                + " ORDER BY n.send_after DESC, n.id DESC LIMIT ?",
                        params(userId, beforeAt, beforeId, size + 1))
                .fetch();
        List<Item> items = new ArrayList<>();
        for (Record r : rows.subList(0, Math.min(size, rows.size()))) {
            items.add(item(r, lang));
        }
        String next = null;
        if (rows.size() > size) {
            Item last = items.get(items.size() - 1);
            next = Base64.getUrlEncoder()
                    .withoutPadding()
                    .encodeToString((last.receivedAt() + "|" + last.id()).getBytes(StandardCharsets.UTF_8));
        }
        return new Page(items, next, unread(userId));
    }

    /** jOOQ plain SQL takes positional bindings; the person appears twice in {@link #MINE}. */
    private static Object[] params(UUID user, OffsetDateTime beforeAt, UUID beforeId, int limit) {
        List<Object> p = new ArrayList<>(List.of(user, user));
        if (beforeAt != null) {
            p.add(beforeAt);
            p.add(beforeId);
        }
        p.add(limit);
        return p.toArray();
    }

    private Item item(Record r, String lang) {
        String code = r.get("template_code", String.class);
        Map<String, Object> data = json.readValue(r.get("data", String.class), DATA);
        String title;
        String body;
        try {
            Texts.Message m = Texts.render(code, lang, data);
            title = m.subject();
            body = m.text();
        } catch (RuntimeException e) {
            // A code without a text, or data from before a text changed: show a plain line, never break the list.
            log.warn("Inbox item {} ({}) could not be rendered: {}", r.get("id"), code, e.toString());
            title = "Beavent";
            body = "";
        }
        return new Item(
                r.get("id", UUID.class),
                code,
                title,
                body,
                r.get("send_after", OffsetDateTime.class).toInstant(),
                r.get("read_at") != null,
                target(code, data));
    }

    /** Where the item leads, from what the notification already knows. */
    static Target target(String code, Map<String, Object> data) {
        UUID appointment = uuid(data.get("appointmentId"));
        UUID org = uuid(data.get("orgId"));
        if (code.equals(Notifier.WAITLIST_OFFER)) {
            UUID entry = uuid(data.get("entryId"));
            return entry == null ? null : new Target("WAITLIST", entry, null);
        }
        if (code.equals(EventWaitlistNotifier.OFFER) || code.equals(EventWaitlistNotifier.CLOSED)) {
            UUID entry = uuid(data.get("entryId"));
            return entry == null ? null : new Target("EVENT_WAITLIST", entry, null);
        }
        if (code.equals(EventWaitlistNotifier.SALES_OPEN)) {
            UUID event = uuid(data.get("eventId"));
            return event == null || data.get("organizerSlug") == null
                    ? null
                    : new Target(
                            "EVENT",
                            event,
                            null,
                            null,
                            String.valueOf(data.get("organizerSlug")),
                            String.valueOf(data.get("eventSlug")));
        }
        if (code.startsWith("BOOKING_")) {
            return appointment == null
                    ? null
                    : new Target("BUSINESS_APPOINTMENT", appointment, org, PushPolicy.localDate(data));
        }
        if (code.equals(Notifier.REVIEW_REQUEST)
                || code.equals(Notifier.REVIEW_REMOVED)
                || code.equals(Notifier.REVIEW_RESTORED)) {
            return new Target("REVIEWS", null, null);
        }
        // Reviews of an event have their own list in the business consoles (`id` is the event, when the message knows
        // it).
        if (code.equals(Notifier.REVIEW_EVENT_RECEIVED)
                || (code.equals(Notifier.REVIEW_REPORT_OUTCOME) && data.get("eventId") != null)) {
            return org == null ? null : new Target("BUSINESS_EVENT_REVIEWS", uuid(data.get("eventId")), org);
        }
        if (code.equals(Notifier.REVIEW_RECEIVED) || code.equals(Notifier.REVIEW_REPORT_OUTCOME)) {
            return org == null ? null : new Target("BUSINESS_REVIEWS", null, org);
        }
        if (code.startsWith("VENDOR_")) {
            UUID booking = uuid(data.get("bookingId"));
            UUID lead = uuid(data.get("leadId"));
            UUID request = uuid(data.get("requestId"));
            boolean toVendor = code.equals(VendorTexts.LEAD_NEW)
                    || code.equals(VendorTexts.LEAD_WON)
                    || code.equals(VendorTexts.LEAD_LOST)
                    || code.equals(VendorTexts.LEAD_WITHDRAWN)
                    || code.equals(VendorTexts.CANCELLED_BY_CUSTOMER)
                    || code.equals(VendorTexts.LEAD_CANCELLED_BY_BEAVENT)
                    || code.equals(VendorTexts.LISTING_SUSPENDED)
                    || code.equals(VendorTexts.LISTING_RESTORED);
            if (toVendor) return lead == null || org == null ? null : new Target("BUSINESS_VENDOR_LEAD", lead, org);
            if (booking != null) return new Target("VENDOR_BOOKING", booking, null);
            return request == null ? null : new Target("VENDOR_REQUEST", request, null);
        }
        // Tickets: one ticket opens its pass, an order (several tickets, a cancelled or moved date) the order; an offer
        // opens the offer (the person signed in to their inbox needs no code from the message).
        if (code.equals(TicketNotifier.ISSUED)) {
            UUID ticket = uuid(data.get("ticketId"));
            if (ticket != null) return new Target("TICKET", ticket, null);
            UUID order = uuid(data.get("orderId"));
            return order == null ? null : new Target("EVENT_ORDER", order, null);
        }
        if (code.equals(TicketNotifier.TRANSFER_OFFER)) {
            UUID transfer = uuid(data.get("transferId"));
            return transfer == null ? null : new Target("TICKET_OFFER", transfer, null);
        }
        if (code.equals(EventNotifier.CANCELLED) || code.equals(EventNotifier.POSTPONED)) {
            UUID order = uuid(data.get("orderId"));
            return order == null ? null : new Target("EVENT_ORDER", order, null);
        }
        if (code.startsWith("PAYOUT_")) {
            return org == null ? null : new Target("BUSINESS_PAYOUTS", null, org);
        }
        if (code.startsWith("APPOINTMENT_") && appointment != null) {
            return new Target("APPOINTMENT", appointment, null);
        }
        return null;
    }

    private static UUID uuid(Object value) {
        try {
            return value == null ? null : UUID.fromString(String.valueOf(value));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private String accountLanguage(UUID userId) {
        String preferred = system.resultQuery("SELECT preferred_language FROM iam.users WHERE id = ?", userId)
                .fetchOne(0, String.class);
        return Texts.language(preferred);
    }

    @Override
    public int unread(UUID userId) {
        Integer count = system.resultQuery(
                        "SELECT count(*)::int FROM comms.notifications n WHERE "
                                + MINE.replace(":user", "?")
                                + " AND n.read_at IS NULL",
                        userId,
                        userId)
                .fetchOne(0, Integer.class);
        return count == null ? 0 : count;
    }

    @Override
    public boolean markRead(UUID userId, UUID id) {
        return system.execute(
                        "UPDATE comms.notifications n SET read_at = coalesce(read_at, now()) WHERE n.id = ? AND "
                                + MINE.replace(":user", "?"),
                        id,
                        userId,
                        userId)
                > 0;
    }

    @Override
    public int markAllRead(UUID userId) {
        return system.execute(
                "UPDATE comms.notifications n SET read_at = now() WHERE n.read_at IS NULL AND "
                        + MINE.replace(":user", "?"),
                userId,
                userId);
    }

    @Override
    public boolean dismiss(UUID userId, UUID id) {
        return system.execute(
                        "UPDATE comms.notifications n SET dismissed_at = now(), read_at = coalesce(read_at, now())"
                                + " WHERE n.id = ? AND " + MINE.replace(":user", "?"),
                        id,
                        userId,
                        userId)
                > 0;
    }
}
