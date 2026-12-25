package com.beavent.backend.events.internal;

import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProcessedMessages;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.UUID;
import org.jooq.DSLContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What makes and takes back tickets besides the transaction that confirms an order (plan 6.5): an order of tickets
 * confirmed ({@code event_order.confirmed}, from any way of selling) gets its tickets, and a refund
 * ({@code refund.approved}, {@code refund.credited}, {@code refund.succeeded}) takes back those of the units it gave
 * money back for, and puts their places back on sale (so the waitlist can offer them). Both are idempotent, so a message
 * delivered twice, or after the transaction already did the work,
 * changes nothing. A sweep repeats the taking back for orders a refund touched lately, so a missed message is only late.
 */
@Component
class TicketTriggers {

    private static final Logger log = LoggerFactory.getLogger(TicketTriggers.class);
    static final String QUEUE = "beavent.events.tickets";

    @Configuration(proxyBeanMethods = false)
    static class Topology {

        @Bean
        Queue eventsTicketsQueue() {
            return QueueBuilder.durable(QUEUE)
                    .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                    .build();
        }

        @Bean
        Binding eventsTicketsConfirmed(Queue eventsTicketsQueue) {
            return BindingBuilder.bind(eventsTicketsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("event_order.confirmed");
        }

        @Bean
        Binding eventsTicketsRefundApproved(Queue eventsTicketsQueue) {
            return BindingBuilder.bind(eventsTicketsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("refund.approved");
        }

        @Bean
        Binding eventsTicketsRefundCredited(Queue eventsTicketsQueue) {
            return BindingBuilder.bind(eventsTicketsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("refund.credited");
        }

        @Bean
        Binding eventsTicketsRefundSucceeded(Queue eventsTicketsQueue) {
            return BindingBuilder.bind(eventsTicketsQueue)
                    .to(new TopicExchange(Outbox.EXCHANGE))
                    .with("refund.succeeded");
        }
    }

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final TicketIssuance issuance;
    private final ProcessedMessages processedMessages;
    private final JsonMapper json;

    TicketTriggers(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            TicketIssuance issuance,
            ProcessedMessages processedMessages,
            JsonMapper json) {
        this.system = system;
        this.transactions = transactions;
        this.issuance = issuance;
        this.processedMessages = processedMessages;
        this.json = json;
    }

    @RabbitListener(queues = QUEUE)
    void onMessage(Message message) {
        UUID messageId = UUID.fromString(message.getMessageProperties().getMessageId());
        String type = message.getMessageProperties().getReceivedRoutingKey();
        JsonNode body = json.readTree(message.getBody());
        JsonNode order = body.get("orderId");
        if (order == null || order.asString().isBlank()) {
            return; // a refund that is not for an order
        }
        UUID orderId = UUID.fromString(order.asString());
        processedMessages.runOnce("events.tickets", messageId, () -> {
            if (type.equals("event_order.confirmed")) {
                issueIfConfirmed(orderId);
            } else {
                issuance.voidDue(orderId, Instant.now());
                returnPlaces(orderId);
            }
        });
    }

    /** Issues the tickets of an order of tickets that stands (a late message for an order since cancelled issues none). */
    void issueIfConfirmed(UUID orderId) {
        boolean stands = system.resultQuery(
                        "SELECT 1 FROM commerce.orders WHERE id = ? AND status IN ('CONFIRMED','COMPLETED')", orderId)
                .fetch()
                .isNotEmpty();
        if (stands) {
            issuance.issue(system, orderId);
        }
    }

    @Scheduled(fixedDelayString = "${beavent.events.ticket-sweep-interval-ms:30000}")
    void run() {
        try {
            sweep(Instant.now());
        } catch (RuntimeException e) {
            log.warn("The ticket sweep failed; it runs again shortly", e);
        }
    }

    /** Takes back the tickets of orders that a refund or a cancellation touched lately; answers how many. */
    int sweep(Instant now) {
        int taken = 0;
        for (UUID orderId : issuance.candidates()) {
            taken += issuance.voidDue(orderId, now);
            returnPlaces(orderId);
        }
        return taken;
    }

    /** The refunded units' places go back on sale (idempotent: only what has not gone back yet). */
    void returnPlaces(UUID orderId) {
        transactions.executeWithoutResult(s -> OrderInventory.returnRefunded(system, orderId, null));
    }
}
