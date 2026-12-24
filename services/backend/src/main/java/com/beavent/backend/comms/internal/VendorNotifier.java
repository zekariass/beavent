package com.beavent.backend.comms.internal;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;

import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Tells the people concerned about event vendors (docs/11 §6): the vendor's team (with {@code vendor.quotes}) about a
 * new request, a won or lost one, a withdrawn request and a booking the customer cancelled; the customer about a quote,
 * a decline, a confirmed booking and a booking the vendor cancelled; both sides about a booking platform staff cancelled,
 * and the vendor's managers about a suspended or restored listing. The events carry what the texts need. Each
 * notification has a dedupe key, so a redelivered event adds nothing.
 */
@Component
class VendorNotifier {

    static final String QUEUE = "beavent.comms.vendors";
    private static final String CONSUMER = "comms.vendors";
    private static final TypeReference<Map<String, Object>> DATA = new TypeReference<>() {};
    private static final String[] EVENTS = {
        "vendor_lead.created",
        "vendor_quote.sent",
        "vendor_lead.declined",
        "vendor_booking.confirmed",
        "vendor_lead.lost",
        "vendor_request.withdrawn",
        "vendor_booking.cancelled",
        "vendor_profile.suspended",
        "vendor_profile.restored"
    };

    @Configuration(proxyBeanMethods = false)
    static class Queues {

        @Bean
        Queue commsVendorsQueue() {
            return QueueBuilder.durable(QUEUE)
                    .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                    .build();
        }

        @Bean
        Declarables commsVendorsBindings(Queue commsVendorsQueue) {
            TopicExchange exchange = new TopicExchange(Outbox.EXCHANGE);
            Binding[] bindings = new Binding[EVENTS.length];
            for (int i = 0; i < EVENTS.length; i++) {
                bindings[i] =
                        BindingBuilder.bind(commsVendorsQueue).to(exchange).with(EVENTS[i]);
            }
            return new Declarables(bindings);
        }
    }

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;
    private final OrgPeople people;

    VendorNotifier(
            @SystemDb DSLContext system, ProcessedMessages processedMessages, JsonMapper json, OrgPeople people) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.json = json;
        this.people = people;
    }

    @RabbitListener(queues = QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        UUID orgId = UUID.fromString(message.getMessageProperties().<String>getHeader("org_id"));
        JsonNode body = json.readTree(message.getBody());
        processedMessages.runOnce(CONSUMER, messageId, () -> handle(type, orgId, body, Instant.now()));
    }

    void handle(String type, UUID orgId, JsonNode body, Instant now) {
        Map<String, Object> data = new LinkedHashMap<>(json.convertValue(body, DATA));
        data.put("orgId", orgId.toString());
        switch (type) {
            case "vendor_lead.created" -> toTeam(orgId, VendorTexts.LEAD_NEW, data, text(body, "leadId"), now);
            case "vendor_quote.sent" ->
                toCustomer(orgId, body, VendorTexts.QUOTE_RECEIVED, data, text(body, "quoteId"), now);
            case "vendor_lead.declined" ->
                toCustomer(orgId, body, VendorTexts.QUOTE_DECLINED, data, text(body, "leadId"), now);
            case "vendor_booking.confirmed" -> {
                toCustomer(orgId, body, VendorTexts.BOOKING_CONFIRMED, data, text(body, "bookingId"), now);
                toTeam(orgId, VendorTexts.LEAD_WON, data, text(body, "bookingId"), now);
            }
            case "vendor_lead.lost" -> toTeam(orgId, VendorTexts.LEAD_LOST, data, text(body, "requestId"), now);
            case "vendor_request.withdrawn" ->
                toTeam(orgId, VendorTexts.LEAD_WITHDRAWN, data, text(body, "requestId"), now);
            case "vendor_booking.cancelled" -> {
                if (body.has("byStaff") && body.get("byStaff").asBoolean()) {
                    // Platform staff cancelled it: both sides hear it from Beavent.
                    toCustomer(orgId, body, VendorTexts.CANCELLED_BY_BEAVENT, data, text(body, "bookingId"), now);
                    toTeam(orgId, VendorTexts.LEAD_CANCELLED_BY_BEAVENT, data, text(body, "bookingId"), now);
                } else if ("VENDOR".equals(text(body, "cancelledBy"))) {
                    toCustomer(orgId, body, VendorTexts.CANCELLED_BY_VENDOR, data, text(body, "bookingId"), now);
                } else {
                    toTeam(orgId, VendorTexts.CANCELLED_BY_CUSTOMER, data, text(body, "bookingId"), now);
                }
            }
            case "vendor_profile.suspended" ->
                toManagers(orgId, VendorTexts.LISTING_SUSPENDED, data, text(body, "at"), now);
            case "vendor_profile.restored" ->
                toManagers(orgId, VendorTexts.LISTING_RESTORED, data, text(body, "at"), now);
            default -> {
                // not for us
            }
        }
    }

    private static String text(JsonNode body, String field) {
        JsonNode v = body.get(field);
        return v == null || v.isNull() ? "" : v.asString();
    }

    private void toTeam(UUID orgId, String code, Map<String, Object> data, String key, Instant now) {
        for (UUID user : people.with(orgId, "vendor.quotes")) {
            add(orgId, user, code, "OPERATIONAL", data, code + ":" + key + ":" + user, now);
        }
    }

    /** The people who run the vendor's settings (owner, admin, manager): its listing is about them. */
    private void toManagers(UUID orgId, String code, Map<String, Object> data, String key, Instant now) {
        for (UUID user : people.with(orgId, "vendor.manage")) {
            add(orgId, user, code, "OPERATIONAL", data, code + ":" + key + ":" + user, now);
        }
    }

    private void toCustomer(UUID orgId, JsonNode body, String code, Map<String, Object> data, String key, Instant now) {
        String customer = text(body, "customerUserId");
        if (customer.isEmpty()) return;
        UUID user = UUID.fromString(customer);
        add(orgId, user, code, "TRANSACTIONAL", data, code + ":" + key + ":" + user, now);
    }

    private void add(
            UUID orgId,
            UUID user,
            String code,
            String category,
            Map<String, Object> data,
            String dedupeKey,
            Instant now) {
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, Ids.newId())
                .set(NOTIFICATIONS.ORG_ID, orgId)
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, user)
                .set(NOTIFICATIONS.CATEGORY, category)
                .set(NOTIFICATIONS.TEMPLATE_CODE, code)
                .set(NOTIFICATIONS.DATA, JSONB.valueOf(json.writeValueAsString(data)))
                .set(NOTIFICATIONS.DEDUPE_KEY, dedupeKey)
                .set(NOTIFICATIONS.SEND_AFTER, now.atOffset(ZoneOffset.UTC))
                .onConflictDoNothing()
                .execute();
    }
}
