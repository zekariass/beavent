package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Tells the people holding tickets when an organizer cancels an event or one of its dates, or moves a date (plan 6.6),
 * and when one date of a class has another instructor or room (plan 6.7). One message to each order's buyer (a class
 * date: one to each person, whatever the number of their orders or tickets), in their language, by the channels they
 * have; the text says what happens to their money or tickets. A redelivered announcement adds nothing: each message
 * has a dedupe key. A class date that is moved or cancelled is told by the two messages above; nothing more is sent.
 */
@Component
class EventNotifier {

    static final String CANCELLED = "EVENT_CANCELLED";
    static final String POSTPONED = "EVENT_POSTPONED";
    /** One date of a class has another instructor or room (plan 6.7); the tickets stay valid. */
    static final String CLASS_CHANGED = "EVENT_CLASS_CHANGED";

    private static final String CONSUMER = "comms.events";
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;
    private final String webUrl;

    EventNotifier(
            @SystemDb DSLContext system,
            ProcessedMessages processedMessages,
            JsonMapper json,
            @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.json = json;
        this.webUrl = webUrl.replaceAll("/+$", "");
    }

    @RabbitListener(queues = CommsConfiguration.EVENTS_QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        UUID orgId = UUID.fromString(message.getMessageProperties().<String>getHeader("org_id"));
        JsonNode body = json.readTree(message.getBody());
        UUID eventId = UUID.fromString(body.get("eventId").asString());
        UUID actionId = UUID.fromString(body.get("actionId").asString());
        processedMessages.runOnce(CONSUMER, messageId, () -> {
            switch (type) {
                case "event.cancelled", "event.date_cancelled" -> {
                    List<UUID> dates = new ArrayList<>();
                    body.get("dates").forEach(d -> dates.add(UUID.fromString(d.asString())));
                    cancelled(orgId, eventId, actionId, dates, Instant.now());
                }
                case "event.postponed" ->
                    postponed(
                            orgId,
                            eventId,
                            actionId,
                            UUID.fromString(body.get("occurrenceId").asString()),
                            Instant.parse(body.get("oldStartsAt").asString()),
                            body.has("refundWindowEndsAt")
                                    ? Instant.parse(
                                            body.get("refundWindowEndsAt").asString())
                                    : null,
                            Instant.now());
                case "event.class_date_changed" ->
                    classChanged(
                            orgId,
                            eventId,
                            actionId,
                            UUID.fromString(body.get("occurrenceId").asString()),
                            body.has("instructorStaffId")
                                    ? UUID.fromString(
                                            body.get("instructorStaffId").asString())
                                    : null,
                            body.has("roomResourceId")
                                    ? UUID.fromString(body.get("roomResourceId").asString())
                                    : null,
                            Instant.now());
                default -> {}
            }
        });
    }

    private static String in(List<?> values) {
        return "(" + String.join(",", values.stream().map(v -> "?").toList()) + ")";
    }

    /** What the message says about the event, whatever the date. */
    private Map<String, Object> about(UUID orgId, UUID eventId) {
        Record e = system.resultQuery("""
                        SELECT e.slug::text AS slug, o.slug::text AS org_slug, o.display_name,
                               (SELECT json_object_agg(t.language_code, t.title)::text
                                  FROM events.event_translations t WHERE t.event_id = e.id) AS titles,
                               e.source_language
                          FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id
                         WHERE e.org_id = ? AND e.id = ?
                        """, orgId, eventId).fetchOne();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("business", e.get("display_name", String.class));
        data.put("titles", json.readValue(e.get("titles", String.class), TEXTS));
        data.put("sourceLanguage", e.get("source_language", String.class));
        data.put(
                "eventUrl",
                webUrl + "/{lang}/e/" + e.get("org_slug", String.class) + "/" + e.get("slug", String.class));
        return data;
    }

    private void tell(UUID orgId, String code, UUID actionId, Record order, Map<String, Object> data, Instant now) {
        UUID orderId = order.get("order_id", UUID.class);
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, orgId)
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, order.get("buyer_user_id", UUID.class))
                .set(NOTIFICATIONS.RECIPIENT_CUSTOMER_ID, order.get("customer_id", UUID.class))
                .set(NOTIFICATIONS.CATEGORY, "TRANSACTIONAL")
                .set(NOTIFICATIONS.TEMPLATE_CODE, code)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, code + ":" + actionId + ":" + orderId)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
    }

    /**
     * The orders to tell: one row per order with a customer or an account to reach, and what it paid. An order is found
     * by its tickets for the dates, so the holder of a series pass (plan 6.7) hears about each of its dates; what a pass
     * "paid" for them is their share of the pass (the lines' totals split equally over its dates, the remainder on the
     * last), which is what a cancellation gives back.
     */
    private List<Record> orders(UUID orgId, List<UUID> dates, String ticketStatus) {
        List<Object> binds = new ArrayList<>();
        binds.addAll(dates);
        binds.add(ticketStatus);
        binds.addAll(dates);
        binds.add(orgId);
        return system.resultQuery("""
                        SELECT o.id AS order_id, o.number, o.customer_id, o.buyer_user_id, o.total_minor,
                               CASE WHEN o.paid_minor = 0 OR NOT EXISTS (SELECT 1 FROM events.pass_dates d
                                                                          WHERE d.order_id = o.id)
                                    THEN o.paid_minor
                                    ELSE (SELECT coalesce(sum(CASE WHEN d.date_index = n.n
                                                                   THEN x.total_minor - (x.total_minor / n.n) * (n.n - 1)
                                                                   ELSE x.total_minor / n.n END), 0)
                                            FROM events.pass_dates d
                                            CROSS JOIN LATERAL (SELECT count(*) AS n FROM events.pass_dates z
                                                                 WHERE z.order_line_id = d.order_line_id) n
                                            JOIN commerce.order_lines x ON x.order_id = d.order_id
                                             AND (x.id = d.order_line_id OR (x.parent_line_id = d.order_line_id
                                                                             AND x.line_type = 'BUYER_FEE'))
                                           WHERE d.order_id = o.id AND d.occurrence_id IN %s)
                               END AS paid_minor,
                               o.currency_code, min(occ.starts_at) AS starts_at, min(occ.timezone) AS timezone
                          FROM commerce.orders o
                          JOIN events.tickets t ON t.order_id = o.id AND t.status = ? AND t.occurrence_id IN %s
                          JOIN events.occurrences occ ON occ.id = t.occurrence_id
                         WHERE o.org_id = ? AND o.status IN ('CONFIRMED','COMPLETED')
                           AND (o.customer_id IS NOT NULL OR o.buyer_user_id IS NOT NULL)
                         GROUP BY o.id ORDER BY o.id
                        """.formatted(in(dates), in(dates)), binds.toArray())
                .fetch();
    }

    /** Runs in a system transaction. */
    void cancelled(UUID orgId, UUID eventId, UUID actionId, List<UUID> dates, Instant now) {
        if (dates.isEmpty()) return;
        Map<String, Object> about = about(orgId, eventId);
        for (Record order : orders(orgId, dates, "CANCELLED")) {
            Map<String, Object> data = new LinkedHashMap<>(about);
            data.put("orderNumber", order.get("number", String.class));
            data.put("orderId", order.get("order_id", UUID.class).toString());
            data.put(
                    "startsAt",
                    order.get("starts_at", OffsetDateTime.class).toInstant().toString());
            data.put("timezone", order.get("timezone", String.class));
            data.put("paidMinor", order.get("paid_minor", Long.class));
            data.put("currency", order.get("currency_code", String.class).trim());
            tell(orgId, CANCELLED, actionId, order, data, now);
        }
    }

    /** Runs in a system transaction. */
    void postponed(
            UUID orgId,
            UUID eventId,
            UUID actionId,
            UUID occurrenceId,
            Instant oldStartsAt,
            Instant refundUntil,
            Instant now) {
        Map<String, Object> about = about(orgId, eventId);
        for (Record order : orders(orgId, List.of(occurrenceId), "VALID")) {
            Map<String, Object> data = new LinkedHashMap<>(about);
            data.put("orderNumber", order.get("number", String.class));
            data.put("orderId", order.get("order_id", UUID.class).toString());
            // The date as it is now; the one before is in the announcement.
            data.put(
                    "startsAt",
                    order.get("starts_at", OffsetDateTime.class).toInstant().toString());
            data.put("oldStartsAt", oldStartsAt.toString());
            data.put("timezone", order.get("timezone", String.class));
            data.put("paidMinor", order.get("paid_minor", Long.class));
            data.put("currency", order.get("currency_code", String.class).trim());
            if (refundUntil != null && order.get("paid_minor", Long.class) > 0) {
                data.put("refundUntil", refundUntil.toString());
            }
            tell(orgId, POSTPONED, actionId, order, data, now);
        }
    }

    /**
     * Runs in a system transaction. One message to each person holding a valid ticket for the date (the buyer of the
     * order, a guest by the phone or email on the order, and whoever a ticket was passed to), whatever the number of
     * orders or tickets; deduped by the change and the person.
     */
    void classChanged(
            UUID orgId, UUID eventId, UUID actionId, UUID occurrenceId, UUID staffId, UUID roomId, Instant now) {
        Record date = system.resultQuery(
                        "SELECT starts_at, timezone, status FROM events.occurrences WHERE id = ? AND event_id = ?",
                        occurrenceId,
                        eventId)
                .fetchOne();
        if (date == null || "CANCELLED".equals(date.get("status", String.class))) return; // the cancellation says it
        Map<String, Object> data = new LinkedHashMap<>(about(orgId, eventId));
        data.put(
                "startsAt",
                date.get("starts_at", OffsetDateTime.class).toInstant().toString());
        data.put("timezone", date.get("timezone", String.class));
        if (staffId != null) {
            data.put(
                    "instructorName",
                    system.resultQuery(
                                    "SELECT display_name FROM team.staff WHERE id = ? AND org_id = ?", staffId, orgId)
                            .fetchOne(0, String.class));
        }
        if (roomId != null) {
            data.put(
                    "roomName",
                    system.resultQuery("SELECT name FROM catalog.resources WHERE id = ? AND org_id = ?", roomId, orgId)
                            .fetchOne(0, String.class));
        }
        // People, not tickets: a buyer with an account (or a guest's customer), and a holder a ticket was passed to.
        Map<String, Record> people = new LinkedHashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT DISTINCT o.buyer_user_id AS user_id,
                               CASE WHEN o.buyer_user_id IS NULL THEN o.customer_id END AS customer_id
                          FROM events.tickets t JOIN commerce.orders o ON o.id = t.order_id
                         WHERE t.occurrence_id = ? AND t.status = 'VALID' AND o.org_id = ?
                           AND o.status IN ('CONFIRMED','COMPLETED')
                           AND (o.buyer_user_id IS NOT NULL OR o.customer_id IS NOT NULL)
                        UNION
                        SELECT DISTINCT t.holder_user_id, NULL::uuid
                          FROM events.tickets t
                         WHERE t.occurrence_id = ? AND t.status = 'VALID' AND t.org_id = ?
                           AND t.holder_user_id IS NOT NULL
                        """, occurrenceId, orgId, occurrenceId, orgId)
                .fetch()) {
            UUID user = r.get("user_id", UUID.class);
            UUID customer = r.get("customer_id", UUID.class);
            people.putIfAbsent(user != null ? "u:" + user : "c:" + customer, r);
        }
        for (Map.Entry<String, Record> p : people.entrySet()) {
            system.insertInto(NOTIFICATIONS)
                    .set(NOTIFICATIONS.ID, Ids.newId())
                    .set(NOTIFICATIONS.ORG_ID, orgId)
                    .set(NOTIFICATIONS.RECIPIENT_USER_ID, p.getValue().get("user_id", UUID.class))
                    .set(NOTIFICATIONS.RECIPIENT_CUSTOMER_ID, p.getValue().get("customer_id", UUID.class))
                    .set(NOTIFICATIONS.CATEGORY, "TRANSACTIONAL")
                    .set(NOTIFICATIONS.TEMPLATE_CODE, CLASS_CHANGED)
                    .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                    .set(NOTIFICATIONS.DEDUPE_KEY, CLASS_CHANGED + ":" + actionId + ":" + p.getKey())
                    .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                    .onConflictDoNothing()
                    .execute();
        }
    }
}
