package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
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
 * Tells people on an event's waitlist (B7): tickets came back and are held for them (with how many and until when), the
 * organizer closed the waitlist, or the tickets of an event they asked to be reminded of went on sale. Transactional
 * messages, by the channels the person has (text message, email, push) and in their inbox; each has a dedupe key (one
 * message per offer, per closed entry, per reminder), so a redelivered announcement adds nothing. An offer that closed
 * before its message left is not sent ({@link Dispatcher}).
 */
@Component
class EventWaitlistNotifier {

    static final String OFFER = "EVENT_WAITLIST_OFFER";
    static final String CLOSED = "EVENT_WAITLIST_CLOSED";
    static final String SALES_OPEN = "EVENT_SALES_OPEN";

    private static final String CONSUMER = "comms.event-waitlist";
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;
    private final String webUrl;

    EventWaitlistNotifier(
            @SystemDb DSLContext system,
            ProcessedMessages processedMessages,
            JsonMapper json,
            @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.json = json;
        this.webUrl = webUrl.replaceAll("/+$", "");
    }

    @RabbitListener(queues = CommsConfiguration.EVENT_WAITLIST_QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        JsonNode body = json.readTree(message.getBody());
        processedMessages.runOnce(CONSUMER, messageId, () -> {
            switch (type) {
                case "event_waitlist.offered" ->
                    offered(UUID.fromString(body.get("offerId").asString()), Instant.now());
                case "event_waitlist.closed" ->
                    closed(UUID.fromString(body.get("entryId").asString()), Instant.now());
                case "event_reminder.sales_opened" ->
                    salesOpened(UUID.fromString(body.get("reminderId").asString()), Instant.now());
                default -> {}
            }
        });
    }

    /** What every message says about the event: the organizer, the title in each language, the date, the page. */
    private Map<String, Object> about(UUID eventId, UUID occurrenceId) {
        Record e = system.resultQuery("""
                        SELECT org.display_name, org.slug::text AS org_slug, e.slug::text AS event_slug, e.source_language,
                               (SELECT json_object_agg(t.language_code, t.title)::text
                                  FROM events.event_translations t WHERE t.event_id = e.id) AS titles,
                               occ.starts_at, occ.timezone
                          FROM events.events e JOIN tenant.organizations org ON org.id = e.org_id
                          LEFT JOIN events.occurrences occ ON occ.id = coalesce(?::uuid, (
                                SELECT x.id FROM events.occurrences x WHERE x.event_id = e.id AND x.status <> 'CANCELLED'
                                 ORDER BY (x.ends_at > now()) DESC, x.starts_at LIMIT 1))
                         WHERE e.id = ?
                        """, occurrenceId, eventId).fetchOne();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("business", e.get("display_name", String.class));
        data.put("titles", json.readValue(e.get("titles", String.class), TEXTS));
        data.put("sourceLanguage", e.get("source_language", String.class));
        data.put("eventId", eventId.toString());
        data.put("organizerSlug", e.get("org_slug", String.class));
        data.put("eventSlug", e.get("event_slug", String.class));
        data.put(
                "eventUrl",
                webUrl + "/{lang}/e/" + e.get("org_slug", String.class) + "/" + e.get("event_slug", String.class));
        if (e.get("starts_at") != null) {
            data.put(
                    "startsAt",
                    e.get("starts_at", OffsetDateTime.class).toInstant().toString());
            data.put("timezone", e.get("timezone", String.class));
        }
        data.put("web", webUrl);
        return data;
    }

    private void add(UUID orgId, UUID userId, String code, String key, Map<String, Object> data, Instant now) {
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, orgId)
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, userId)
                .set(NOTIFICATIONS.CATEGORY, "TRANSACTIONAL")
                .set(NOTIFICATIONS.TEMPLATE_CODE, code)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, code + ":" + key)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
    }

    /** Runs in a system transaction. */
    void offered(UUID offerId, Instant now) {
        Record o = system.resultQuery("""
                        SELECT o.org_id, o.status, o.quantity, o.expires_at, w.id AS entry_id, w.user_id, w.occurrence_id,
                               occ.event_id, tt.name_i18n::text AS type_names
                          FROM commerce.waitlist_offers o
                          JOIN commerce.waitlist_entries w ON w.id = o.entry_id
                          JOIN events.occurrences occ ON occ.id = w.occurrence_id
                          JOIN events.ticket_types tt ON tt.id = w.ticket_type_id
                         WHERE o.id = ?
                        """, offerId).fetchOne();
        if (o == null || !"OPEN".equals(o.get("status", String.class)) || o.get("user_id") == null) return;
        Map<String, Object> data = about(o.get("event_id", UUID.class), o.get("occurrence_id", UUID.class));
        data.put("offerId", offerId.toString());
        data.put("entryId", o.get("entry_id", UUID.class).toString());
        data.put("quantity", o.get("quantity", Integer.class));
        data.put("ticketTypeNames", json.readValue(o.get("type_names", String.class), TEXTS));
        data.put(
                "expiresAt",
                o.get("expires_at", OffsetDateTime.class).toInstant().toString());
        add(o.get("org_id", UUID.class), o.get("user_id", UUID.class), OFFER, offerId.toString(), data, now);
    }

    /** Runs in a system transaction. */
    void closed(UUID entryId, Instant now) {
        Record w = system.resultQuery("""
                        SELECT w.org_id, w.user_id, w.status, w.closed_reason, w.occurrence_id, occ.event_id
                          FROM commerce.waitlist_entries w JOIN events.occurrences occ ON occ.id = w.occurrence_id
                         WHERE w.id = ?
                        """, entryId).fetchOne();
        if (w == null || w.get("user_id") == null || !"WAITLIST_CLOSED".equals(w.get("closed_reason", String.class))) {
            return;
        }
        Map<String, Object> data = about(w.get("event_id", UUID.class), w.get("occurrence_id", UUID.class));
        data.put("entryId", entryId.toString());
        add(w.get("org_id", UUID.class), w.get("user_id", UUID.class), CLOSED, entryId.toString(), data, now);
    }

    /** Runs in a system transaction. */
    void salesOpened(UUID reminderId, Instant now) {
        Record r = system.resultQuery(
                        "SELECT org_id, user_id, event_id, sent_at FROM events.sale_reminders WHERE id = ?", reminderId)
                .fetchOne();
        if (r == null || r.get("sent_at") == null) return;
        Map<String, Object> data = about(r.get("event_id", UUID.class), null);
        data.put("reminderId", reminderId.toString());
        add(r.get("org_id", UUID.class), r.get("user_id", UUID.class), SALES_OPEN, reminderId.toString(), data, now);
    }
}
