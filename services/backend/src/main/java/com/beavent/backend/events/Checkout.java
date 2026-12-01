package com.beavent.backend.events;

import com.beavent.backend.payments.Payments;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Buying tickets (plan step 6.4): what an order of tickets costs, placing it (the tickets are reserved for a few
 * minutes and a free order is confirmed at once), paying it, and letting it go when it is not paid in time. Selling
 * runs on the application role under row-level security: call with the organization's context bound.
 */
public interface Checkout {

    /**
     * @param amountMinor donation and pay-what-you-want only: what the buyer gives for each; the suggested amount when
     *     absent
     */
    record Item(UUID ticketTypeId, int quantity, Long amountMinor) {}

    /**
     * @param occurrenceId the date; the next one when absent (an event with several dates needs it)
     * @param promoCode a discount code the buyer typed
     */
    record Request(UUID occurrenceId, List<Item> items, String promoCode) {}

    /**
     * One line of what is bought or paid: a ticket type, or a fee on it.
     *
     * @param type {@code TICKET} or {@code BUYER_FEE}
     */
    record Line(
            String type,
            UUID ticketTypeId,
            String description,
            int quantity,
            long unitPriceMinor,
            long discountMinor,
            long totalMinor) {}

    /**
     * The all-in price (docs/04): what the buyer pays, fees and tax included.
     *
     * @param promoStatus {@code APPLIED}, {@code UNKNOWN}, {@code EXPIRED}, {@code USED_UP}, {@code NOT_ELIGIBLE} or
     *     {@code NOT_APPLICABLE}; absent when no code was typed
     */
    record Quote(
            UUID occurrenceId,
            String currency,
            List<Line> lines,
            long subtotalMinor,
            long discountMinor,
            long taxMinor,
            long feesMinor,
            long totalMinor,
            String promoCode,
            String promoStatus) {}

    /** The event an order is for. */
    record EventRef(
            UUID eventId,
            String organizerSlug,
            String eventSlug,
            String title,
            UUID occurrenceId,
            Instant startsAt,
            String timezone,
            String slotLabel) {}

    /**
     * A buyer's order.
     *
     * @param status {@code PENDING_PAYMENT}, {@code CONFIRMED}, {@code EXPIRED}, {@code CANCELLED}
     * @param paymentStatus {@code UNPAID}, {@code PAID}, {@code NOT_REQUIRED}, {@code PARTIALLY_REFUNDED} …
     * @param expiresAt until when the tickets are kept for an unpaid order
     * @param payment where the online payment stands, for an order waiting for it
     */
    record Order(
            UUID id,
            String number,
            String status,
            String paymentStatus,
            String currency,
            long totalMinor,
            Instant expiresAt,
            Instant placedAt,
            EventRef event,
            List<Line> lines,
            Payments.Status payment) {}

    /** A line of the list of a person's orders. */
    record Summary(
            UUID id,
            String number,
            String status,
            String paymentStatus,
            String currency,
            long totalMinor,
            Instant placedAt,
            EventRef event) {}

    /**
     * What the tickets cost. Anyone can ask; nothing is reserved.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code VALIDATION_FAILED}, {@code SOLD_OUT}
     *     when a ticket type is not on sale or not enough are left
     */
    Quote quote(String organizerSlug, String eventSlug, Request request, Instant now);

    /**
     * Places the signed-in person's order. A free order is confirmed; any other waits for payment and keeps the tickets
     * until {@link Order#expiresAt}.
     *
     * @throws com.beavent.backend.platform.ApiException {@code SOLD_OUT} when someone took the last tickets,
     *     {@code PAYMENT_UNAVAILABLE} when the organizer cannot take online payments yet
     */
    Order place(UUID userId, String organizerSlug, String eventSlug, Request request, Instant now);

    /** The organization that sells an event (to bind its context). */
    Optional<UUID> organizationOfEvent(String organizerSlug, String eventSlug);

    /** The organization an order of this person belongs to (to bind its context). */
    Optional<UUID> organizationOf(UUID userId, UUID orderId);

    Order order(UUID userId, UUID orderId, Instant now);

    List<Summary> mine(UUID userId);

    /** Starts (or resumes) the online payment of an unpaid order: the provider's page to send the person to. */
    Payments.Started startPayment(UUID userId, UUID orderId, String language, Instant now);

    /** The person came back from the provider's page: asks the provider now and shows where the order stands. */
    Order checkPayment(UUID userId, UUID orderId, Instant now);

    /** Lets an unpaid order go: the tickets go back on sale. A paid order is refunded through its own rules, not here. */
    Order cancel(UUID userId, UUID orderId, Instant now);
}
