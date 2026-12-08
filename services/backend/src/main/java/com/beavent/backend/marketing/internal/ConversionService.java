package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.MarketingConversions;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Credits bookings and ticket orders to the message that brought them (see {@link MarketingConversions} for the
 * model). It listens to the announcements other modules already publish ({@code appointment.booked},
 * {@code appointment.accepted}, {@code ticket.issued}), reads the booking or the order, and looks for the person's
 * latest click (and latest message) at the same business inside the window. Everything is read and written with the
 * business of the booking itself, so another business's messages are never credited. Written once per booking and
 * basis ({@code ON CONFLICT DO NOTHING} on the unique indexes), so a repeated announcement adds nothing.
 */
@Component
class ConversionService implements MarketingConversions {

    static final String QUEUE = "beavent.marketing.conversions";
    private static final String CONSUMER = "marketing.conversions";
    static final int MAX_WINDOW_DAYS = 90;

    private final DSLContext system;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;
    private final int windowDays;

    ConversionService(
            @SystemDb DSLContext system,
            ProcessedMessages processedMessages,
            JsonMapper json,
            @Value("${beavent.marketing.attribution-window-days:7}") int windowDays) {
        this.system = system;
        this.processedMessages = processedMessages;
        this.json = json;
        this.windowDays = Math.max(1, Math.min(windowDays, MAX_WINDOW_DAYS));
    }

    @Configuration(proxyBeanMethods = false)
    static class Queues {

        @Bean
        Queue marketingConversionsQueue() {
            return QueueBuilder.durable(QUEUE)
                    .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                    .build();
        }

        @Bean
        Binding marketingConversionsBookedBinding(Queue marketingConversionsQueue) {
            return BindingBuilder.bind(marketingConversionsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("appointment.booked");
        }

        @Bean
        Binding marketingConversionsAcceptedBinding(Queue marketingConversionsQueue) {
            return BindingBuilder.bind(marketingConversionsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("appointment.accepted");
        }

        @Bean
        Binding marketingConversionsTicketBinding(Queue marketingConversionsQueue) {
            return BindingBuilder.bind(marketingConversionsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("ticket.issued");
        }
    }

    @RabbitListener(queues = QUEUE)
    void onEvent(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        JsonNode body = json.readTree(message.getBody());
        processedMessages.runOnce(CONSUMER, messageId, () -> {
            switch (type) {
                case "appointment.booked", "appointment.accepted" ->
                    attributeAppointment(
                            UUID.fromString(body.get("appointmentId").asString()));
                case "ticket.issued" ->
                    attributeOrder(UUID.fromString(body.get("orderId").asString()));
                default -> {}
            }
        });
    }

    @Override
    public int windowDays() {
        return windowDays;
    }

    // --- bookings and orders ----------------------------------------------------------------------------------

    @Override
    public int attributeAppointment(UUID appointmentId) {
        Record a = system.resultQuery("""
                        SELECT a.org_id, a.customer_id, c.user_id, a.created_at, a.status,
                               coalesce((SELECT sum(i.quoted_price_minor
                                                    + coalesce((SELECT sum(ad.price_minor)
                                                                  FROM scheduling.appointment_item_addons ad
                                                                 WHERE ad.appointment_item_id = i.id), 0))
                                           FROM scheduling.appointment_items i
                                          WHERE i.appointment_id = a.id AND i.status <> 'CANCELLED'), 0) AS amount,
                               coalesce((SELECT i.currency_code FROM scheduling.appointment_items i
                                          WHERE i.appointment_id = a.id ORDER BY i.seq LIMIT 1),
                                        (SELECT m.default_currency FROM tenant.organizations o
                                           JOIN ref.markets m ON m.id = o.home_market_id WHERE o.id = a.org_id)) AS currency
                          FROM scheduling.appointments a
                          JOIN crm.customers c ON c.org_id = a.org_id AND c.id = a.customer_id
                         WHERE a.id = ?
                        """, appointmentId).fetchOne();
        if (a == null || !isConfirmed(a.get("status", String.class))) {
            return 0;
        }
        return credit(
                a.get("org_id", UUID.class),
                a.get("customer_id", UUID.class),
                a.get("user_id", UUID.class),
                Outreach.instant(a, "created_at"),
                appointmentId,
                null,
                a.get("amount", Long.class),
                a.get("currency", String.class));
    }

    /** A booking that is still live; one cancelled, expired or declined before the announcement was read earns nothing. */
    private static boolean isConfirmed(String status) {
        return !java.util.List.of("CANCELLED", "EXPIRED", "DECLINED", "PENDING_PAYMENT")
                .contains(status);
    }

    @Override
    public int attributeOrder(UUID orderId) {
        Record o = system.resultQuery("""
                        SELECT o.org_id, o.customer_id, coalesce(o.buyer_user_id, c.user_id) AS user_id, o.created_at,
                               o.status, o.total_minor, o.currency_code
                          FROM commerce.orders o
                          LEFT JOIN crm.customers c ON c.org_id = o.org_id AND c.id = o.customer_id
                         WHERE o.id = ?
                        """, orderId).fetchOne();
        if (o == null
                || java.util.List.of("DRAFT", "PENDING_PAYMENT", "CANCELLED", "EXPIRED")
                        .contains(o.get("status", String.class))) {
            return 0;
        }
        return credit(
                o.get("org_id", UUID.class),
                o.get("customer_id", UUID.class),
                o.get("user_id", UUID.class),
                Outreach.instant(o, "created_at"),
                null,
                orderId,
                o.get("total_minor", Long.class),
                o.get("currency_code", String.class));
    }

    /**
     * Writes the credits for one booking or order made at {@code madeAt}: by the person's latest click within the
     * window (primary), and by the latest message sent to them within it (secondary). The person is the client
     * record and, when it has one, its account; only messages of {@code orgId} are looked at.
     */
    private int credit(
            UUID orgId,
            UUID customerId,
            UUID userId,
            Instant madeAt,
            UUID appointmentId,
            UUID orderId,
            long amountMinor,
            String currency) {
        if (customerId == null && userId == null) {
            return 0;
        }
        Instant from = madeAt.minus(java.time.Duration.ofDays(windowDays));
        int written = 0;
        for (String basis : new String[] {"CLICK", "RECEIVED"}) {
            String time = "CLICK".equals(basis) ? "last_clicked_at" : "queued_at";
            String where = "CLICK".equals(basis) ? "last_clicked_at IS NOT NULL" : "status IN ('SENT','DELIVERED')";
            Record hit = system.resultQuery(
                            "(SELECT id, campaign_id, automation_id, channel, " + time + " AS touched"
                                    + " FROM marketing.campaign_recipients WHERE org_id = ? AND customer_id = ? AND "
                                    + where
                                    + " AND " + time + " <= ?::timestamptz AND " + time + " > ?::timestamptz"
                                    + " ORDER BY " + time + " DESC, id DESC LIMIT 1)"
                                    + " UNION ALL"
                                    + " (SELECT id, campaign_id, automation_id, channel, " + time + " AS touched"
                                    + " FROM marketing.campaign_recipients WHERE org_id = ? AND user_id = ? AND "
                                    + where
                                    + " AND " + time + " <= ?::timestamptz AND " + time + " > ?::timestamptz"
                                    + " ORDER BY " + time + " DESC, id DESC LIMIT 1)"
                                    + " ORDER BY touched DESC, id DESC LIMIT 1",
                            orgId,
                            customerId,
                            madeAt.toString(),
                            from.toString(),
                            orgId,
                            userId,
                            madeAt.toString(),
                            from.toString())
                    .fetchOne();
            if (hit == null) {
                continue;
            }
            written += system.execute(
                    """
                    INSERT INTO marketing.conversions
                      (org_id, basis, campaign_id, automation_id, recipient_id, channel, appointment_id, order_id,
                       customer_id, amount_minor, currency_code, touched_at, attributed_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz)
                    ON CONFLICT DO NOTHING
                    """,
                    orgId,
                    basis,
                    hit.get("campaign_id", UUID.class),
                    hit.get("automation_id", UUID.class),
                    hit.get("id", UUID.class),
                    hit.get("channel", String.class),
                    appointmentId,
                    orderId,
                    customerId,
                    amountMinor,
                    currency,
                    Outreach.instant(hit, "touched").toString(),
                    madeAt.toString());
        }
        return written;
    }
}
