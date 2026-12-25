package com.beavent.backend.comms.internal;

import com.beavent.backend.platform.Outbox;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class CommsConfiguration {

    static final String APPOINTMENTS_QUEUE = "beavent.comms.appointments";
    static final String WAITLIST_QUEUE = "beavent.comms.waitlist";
    static final String PAYOUTS_QUEUE = "beavent.comms.payouts";
    static final String EVENTS_QUEUE = "beavent.comms.events";
    static final String TICKETS_QUEUE = "beavent.comms.tickets";
    static final String EVENT_WAITLIST_QUEUE = "beavent.comms.event-waitlist";

    /** A payout account was added or changed: the people who manage payouts are told (plan 3.4). */
    @Bean
    Queue commsPayoutsQueue() {
        return QueueBuilder.durable(PAYOUTS_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsPayoutsBinding(Queue commsPayoutsQueue) {
        return BindingBuilder.bind(commsPayoutsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("payout_account.*");
    }

    /** A payout was paid, failed or rejected (plan 3.5). */
    @Bean
    Binding commsPayoutOutcomeBinding(Queue commsPayoutsQueue) {
        return BindingBuilder.bind(commsPayoutsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("payout.*");
    }

    @Bean
    Queue commsWaitlistQueue() {
        return QueueBuilder.durable(WAITLIST_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsWaitlistBinding(Queue commsWaitlistQueue) {
        return BindingBuilder.bind(commsWaitlistQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("waitlist.*");
    }

    @Bean
    Queue commsAppointmentsQueue() {
        return QueueBuilder.durable(APPOINTMENTS_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsAppointmentsBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("appointment.*");
    }

    /** A payment link was made for a booking: the customer gets it (plan 3.7). */
    @Bean
    Binding commsPaymentLinksBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("payment_link.created");
    }

    /** A gift card was delivered (plan 3.8) and a refund went to a balance or card: the customer is told. */
    @Bean
    Binding commsGiftCardsBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("gift_card.delivered");
    }

    /** A receipt was sent to the customer (plan 4.3). */
    @Bean
    Binding commsReceiptsBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("receipt.sent");
    }

    @Bean
    Binding commsRefundCreditedBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("refund.credited");
    }

    /** A refund was paid: the customer is told (plan 3.6). */
    @Bean
    Binding commsRefundsBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("refund.succeeded");
    }

    /** The business answered a customer's request for a refund: the customer is told (plan 5.2). */
    @Bean
    Binding commsRefundRequestDecidedBinding(Queue commsAppointmentsQueue) {
        return BindingBuilder.bind(commsAppointmentsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("refund_request.decided");
    }

    /** An event or a date was cancelled, or a date moved: the people holding tickets are told (plan 6.6). */
    @Bean
    Queue commsEventsQueue() {
        return QueueBuilder.durable(EVENTS_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsEventCancelledBinding(Queue commsEventsQueue) {
        return BindingBuilder.bind(commsEventsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event.cancelled");
    }

    @Bean
    Binding commsEventDateCancelledBinding(Queue commsEventsQueue) {
        return BindingBuilder.bind(commsEventsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event.date_cancelled");
    }

    @Bean
    Binding commsEventPostponedBinding(Queue commsEventsQueue) {
        return BindingBuilder.bind(commsEventsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event.postponed");
    }

    /** One date of a class got another instructor or room: the people holding tickets for it are told (plan 6.7). */
    @Bean
    Binding commsClassDateChangedBinding(Queue commsEventsQueue) {
        return BindingBuilder.bind(commsEventsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event.class_date_changed");
    }

    /** Tickets were issued for an order, or one was offered to someone: the buyer and the person offered are told (plan 6.5). */
    @Bean
    Queue commsTicketsQueue() {
        return QueueBuilder.durable(TICKETS_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsTicketIssuedBinding(Queue commsTicketsQueue) {
        return BindingBuilder.bind(commsTicketsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("ticket.issued");
    }

    @Bean
    Binding commsTicketOfferedBinding(Queue commsTicketsQueue) {
        return BindingBuilder.bind(commsTicketsQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("ticket.transfer_offered");
    }

    /** An event's waitlist offered tickets or closed, or an event someone asked about went on sale (B7). */
    @Bean
    Queue commsEventWaitlistQueue() {
        return QueueBuilder.durable(EVENT_WAITLIST_QUEUE)
                .deadLetterExchange(Outbox.DEAD_LETTER_EXCHANGE)
                .build();
    }

    @Bean
    Binding commsEventWaitlistBinding(Queue commsEventWaitlistQueue) {
        return BindingBuilder.bind(commsEventWaitlistQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event_waitlist.*");
    }

    @Bean
    Binding commsSaleReminderBinding(Queue commsEventWaitlistQueue) {
        return BindingBuilder.bind(commsEventWaitlistQueue)
                .to(new TopicExchange(Outbox.EXCHANGE))
                .with("event_reminder.*");
    }

    /** The email provider's bounce and complaint notices; signed, so no sign-in. */
    @Bean
    com.beavent.backend.platform.PublicEndpoints emailHooksPublicEndpoints() {
        return () -> java.util.List.of("/v1/hooks/zeptomail");
    }
}
