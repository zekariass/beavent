package com.beavent.backend.events;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * What an organizer does to an event that is on sale (plan step 6.6): pause and resume sales, postpone a date, cancel an
 * event or one date, and take one ticket back by hand. The caller has checked {@code events.publish} (or {@code
 * events.manage} for voiding a ticket). Every action is recorded and audited and repeating it changes nothing: the answer
 * is the first one's, with {@code repeated} set.
 *
 * <p>Cancelling takes every ticket of the event or date back ({@code CANCELLED}, so the door sees them as voided), stops
 * the orders still waiting for payment, tells the holders, and refunds everyone who paid through the payments module's
 * refunds. When Beavent would have to front money it does not hold for the organizer, the refunds wait
 * ({@code AWAITING_PREFUND}) until the organizer has paid the shortfall in advance.
 */
public interface Lifecycle {

    /**
     * One recorded action.
     *
     * @param kind {@code PAUSE}, {@code RESUME}, {@code POSTPONE}, {@code CANCEL} or {@code VOID_TICKET}
     * @param occurrenceId the date it is about; {@code null} for the whole event
     * @param eventStatus the event's status after the action
     * @param state cancelling: {@code REFUNDING} (some payers are still to be refunded), {@code AWAITING_PREFUND} (waiting
     *     for the organizer to pay the shortfall in advance) or {@code DONE}
     * @param refundNeededMinor cancelling: what had to be given back to payers when it was cancelled
     * @param refundedMinor cancelling: what has been given back or is on its way (from the payments)
     * @param shortfallMinor cancelling: what the organizer must still pay in advance before the refunds can start
     * @param ordersRefunded cancelling: how many of the orders to refund have their money on its way or back
     * @param refundWindowEndsAt postponing: until when a holder who cannot come may ask for their money back
     * @param repeated true when this is the answer to a request made before
     */
    record Action(
            UUID id,
            String kind,
            UUID occurrenceId,
            UUID ticketId,
            String reason,
            Instant at,
            String eventStatus,
            Instant oldStartsAt,
            Instant oldEndsAt,
            Instant newStartsAt,
            Instant newEndsAt,
            Instant refundWindowEndsAt,
            String state,
            String currency,
            int ticketsVoided,
            int ordersToRefund,
            int ordersRefunded,
            long refundNeededMinor,
            long refundedMinor,
            long shortfallMinor,
            boolean repeated) {}

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} (not on sale) */
    Action pause(UUID orgId, UUID userId, UUID eventId, String reason, Instant now);

    /** @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} (sales are not paused) */
    Action resume(UUID orgId, UUID userId, UUID eventId, Instant now);

    /**
     * Moves one date to a new time. Tickets stay valid, holders are told, and those who cannot come may ask for their
     * money back until {@code refundWindowDays} after now (14 when absent; 0 = no refund window).
     *
     * @param occurrenceId the date; the only upcoming one when absent
     * @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED} (the new time is not in the future, or
     *     ends before it starts), {@code CONFLICT} (the date was cancelled or is over)
     */
    Action postpone(
            UUID orgId,
            UUID userId,
            UUID eventId,
            UUID occurrenceId,
            Instant newStartsAt,
            Instant newEndsAt,
            Instant newDoorsOpenAt,
            Integer refundWindowDays,
            String reason,
            Instant now);

    /**
     * Cancels the whole event ({@code occurrenceId} absent: every date still to come) or one date. Tickets are taken back
     * at once; the refunds start in the same request for what is small enough and are carried on by a sweep otherwise.
     *
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND}, {@code CONFLICT} (a draft, or over)
     */
    Action cancel(UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, String reason, Instant now);

    /** Takes one ticket back by hand (a comp, a fraud): it is no longer admitted and the door sees it as void. */
    Action voidTicket(UUID orgId, UUID userId, UUID eventId, UUID ticketId, String reason, Instant now);

    /** What was done to the event, newest first (up to 100). */
    List<Action> history(UUID orgId, UUID eventId);

    // --- holders and the system ----------------------------------------------------------------------------

    /**
     * A holder who cannot come to a postponed date asks for the whole order back. Refunds the order's payments the way
     * a cancellation does and takes its tickets back. Idempotent per order.
     *
     * @param userId the signed-in buyer; {@code null} for a guest who proved the order with its key
     * @param refundedMinor what is on its way back
     * @throws com.beavent.backend.platform.ApiException {@code NOT_FOUND} (no such order of the person), {@code CONFLICT}
     *     (not postponed, the window ended, or already refunded)
     */
    record Claim(UUID orderId, long refundedMinor, String currency) {}

    Claim claimPostponementRefund(UUID orderId, UUID userId, Instant now);

    /** The refund window a holder's order has, if its date was postponed and the window is still open. */
    java.util.Optional<Instant> refundWindowOf(UUID orderId, Instant now);

    /**
     * Carries on the refunds of cancellations that are not done: starts them when the organizer has paid in advance,
     * does the next batch, and finishes the cancellation. Returns how many orders were refunded now.
     */
    int carryOnRefunds(Instant now);
}
