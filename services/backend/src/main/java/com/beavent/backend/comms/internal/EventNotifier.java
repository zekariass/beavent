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
 * Tells the people holding tickets when an organizer cancels an event or one of its dates, or moves a date (plan 6.6).
 * One message to each order's buyer, in their language, by the channels they have; the text says what happens to their
 * money or tickets. A redelivered announcement adds nothing: each message has a dedupe key.
 */
@Component
class EventNotifier {

    static final String CANCELLED = "EVENT_CANCELLED";
    static final String POSTPONED = "EVENT_POSTPONED";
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

    /** The orders to tell: one row per order with a customer or an account to reach, and what it paid. */
    private List<Record> orders(UUID orgId, List<UUID> dates, String ticketStatus) {
        List<Object> binds = new ArrayList<>();
        binds.add(ticketStatus);
        binds.add(orgId);
        binds.addAll(dates);
        return system.resultQuery("""
                        SELECT o.id AS order_id, o.number, o.customer_id, o.buyer_user_id, o.total_minor,
                               o.paid_minor, o.currency_code, min(occ.starts_at) AS starts_at, min(occ.timezone) AS timezone
                          FROM commerce.orders o
                          JOIN commerce.order_lines l ON l.order_id = o.id AND l.line_type = 'TICKET'
                          JOIN events.occurrences occ ON occ.id = l.occurrence_id
                         WHERE EXISTS (SELECT 1 FROM events.tickets t WHERE t.order_id = o.id AND t.status = ?)
                           AND o.org_id = ? AND o.status IN ('CONFIRMED','COMPLETED') AND l.occurrence_id IN %s
                           AND (o.customer_id IS NOT NULL OR o.buyer_user_id IS NOT NULL)
                         GROUP BY o.id ORDER BY o.id
                        """.formatted(in(dates)), binds.toArray()).fetch();
    }

    /** Runs in a system transaction. */
    void cancelled(UUID orgId, UUID eventId, UUID actionId, List<UUID> dates, Instant now) {
        if (dates.isEmpty()) return;
        Map<String, Object> about = about(orgId, eventId);
        for (Record order : orders(orgId, dates, "CANCELLED")) {
            Map<String, Object> data = new LinkedHashMap<>(about);
            data.put("orderNumber", order.get("number", String.class));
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
}
