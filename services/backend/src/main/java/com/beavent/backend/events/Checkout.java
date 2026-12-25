package com.beavent.backend.events;

import com.beavent.backend.payments.Payments;
import java.time.Instant;
import java.util.List;
import java.util.Map;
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
     * The person a ticket is for, asked for each unit of a ticket type that needs attendee details. The ticket issued
     * for the unit carries this name as its holder.
     *
     * @param unit 1 to the quantity bought of that type
     */
    record Holder(UUID ticketTypeId, int unit, String name) {}

    /**
     * What the buyer answered to a question the organizer asks.
     *
     * @param ticketTypeId an attendee question: the ticket type of the ticket it is about; absent for an order question
     * @param unit an attendee question: which of that type's tickets, from 1
     * @param text the answer to a text question
     * @param choiceKey the answer chosen of a choice question
     */
    record Answer(UUID questionId, UUID ticketTypeId, Integer unit, String text, String choiceKey) {}

    /** An add-on bought with the tickets (plan 6.4): how many of it, for pickup at the event. */
    record ExtraItem(UUID extraId, int quantity) {}

    /**
     * @param occurrenceId the date; the next one when absent (an event with several dates needs it)
     * @param promoCode a discount code the buyer typed
     * @param accessCode a code that unlocks hidden ticket types; the ones chosen that it does not unlock are refused
     * @param extras add-ons for pickup at the event
     * @param holders the name of each person the tickets are for, where the ticket type asks for it
     * @param answers answers to the organizer's questions
     * @param waitlistOfferId the buyer's open waitlist offer: the order buys (some of) the tickets it holds, and nothing
     *     else but add-ons
     */
    record Request(
            UUID occurrenceId,
            List<Item> items,
            String promoCode,
            String accessCode,
            List<ExtraItem> extras,
            List<Holder> holders,
            List<Answer> answers,
            UUID waitlistOfferId) {

        public Request(
                UUID occurrenceId,
                List<Item> items,
                String promoCode,
                String accessCode,
                List<ExtraItem> extras,
                List<Holder> holders,
                List<Answer> answers) {
            this(occurrenceId, items, promoCode, accessCode, extras, holders, answers, null);
        }

        /** An order with nothing to say beyond the tickets and a discount code. */
        public Request(UUID occurrenceId, List<Item> items, String promoCode) {
            this(occurrenceId, items, promoCode, null, List.of(), List.of(), List.of(), null);
        }
    }

    /**
     * One line of what is bought or paid: a ticket type, an add-on, or a fee on them.
     *
     * @param type {@code TICKET}, {@code EXTRA} or {@code BUYER_FEE}
     * @param extraId the add-on, for an {@code EXTRA} line
     */
    record Line(
            String type,
            UUID ticketTypeId,
            UUID extraId,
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

    /**
     * An add-on an order bought, and where to collect it.
     *
     * @param pickupNote the organizer's note on where and when to collect it (each language they wrote)
     */
    record Pickup(UUID extraId, Map<String, String> name, Map<String, String> pickupNote, int quantity) {}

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
     * @param pickups the add-ons it bought, to collect at the event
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
            Payments.Status payment,
            List<Pickup> pickups) {}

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

    /**
     * Who buys without an account: a name, and a one-time code (asked for with the purpose {@code GUEST_CHECKOUT}) that
     * proves the phone number the order is kept against.
     */
    record Guest(String name, UUID challengeId, String code) {}

    /**
     * A guest's order, with the key that reaches it again.
     *
     * @param accessKey given once, here; only its hash is kept. It opens the order, pays it and lets it go until the
     *     order is claimed by an account.
     */
    record GuestOrder(String accessKey, Order order) {}

    /**
     * The guest orders of a phone number taken into an account.
     *
     * @param claimed how many orders became the person's
     * @param orders those orders
     */
    record Claimed(int claimed, List<Summary> orders) {}

    /**
     * Places the order of a person who is not signed in. The phone number is the one the code was sent to; the order
     * and the business's client record are kept against it. Otherwise like {@link #place}: a free order is confirmed,
     * any other keeps the tickets until {@link Order#expiresAt}.
     *
     * @throws com.beavent.backend.platform.ApiException {@code UNAUTHENTICATED} when the code is wrong, expired or used
     *     (the order is checked first, so a code is not used up by an order that cannot be placed), plus everything
     *     {@link #place} refuses
     */
    GuestOrder placeAsGuest(String organizerSlug, String eventSlug, Request request, Guest guest, Instant now);

    /**
     * The buyer ticked "send me news and offers from the business" when ordering: recorded for the business's client
     * record of this order's buyer, on the channels they gave (phone, email), with the time, the source
     * {@code CHECKOUT} and the wording they were shown. Nothing is recorded for an unticked box ({@code null} or
     * {@code agreed = false}).
     */
    void recordNewsAgreement(UUID orderId, com.beavent.backend.marketing.Marketing.Agreement agreement);

    /** The organization of a guest's order, when the key opens it (to bind its context). */
    Optional<UUID> organizationOfGuestOrder(UUID orderId, String accessKey);

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} when the key does not open the order */
    Order guestOrder(UUID orderId, String accessKey, Instant now);

    Payments.Started startGuestPayment(UUID orderId, String accessKey, String language, Instant now);

    Order checkGuestPayment(UUID orderId, String accessKey, Instant now);

    Order cancelGuestOrder(UUID orderId, String accessKey, Instant now);

    /**
     * Takes every unclaimed guest order of the phone number the code was sent to (purpose
     * {@code CLAIM_GUEST_ORDERS}, asked for by this person) into the person's account. A number with no guest orders
     * claims none. The keys of the claimed orders stop working: the account owns them now.
     *
     * @throws com.beavent.backend.platform.ApiException {@code UNAUTHENTICATED} when the code is wrong, expired, used or
     *     was asked for by someone else
     */
    Claimed claimGuestOrders(UUID userId, UUID challengeId, String code, Instant now);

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
