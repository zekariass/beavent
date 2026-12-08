package com.beavent.backend.payments;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * What a paid order is for, implemented by the module that sold it (appointments today; tickets and gift cards later).
 * Called once per captured payment, in the payment's transaction.
 */
public interface PaymentFulfilment {

    enum Outcome {
        /** The order is confirmed (or was already). */
        CONFIRMED,
        /** The order cannot be honoured any more (the time is gone, it was cancelled): the money goes back. */
        REFUND,
        /** This module does not own the order. */
        NOT_MINE
    }

    /**
     * @param late true when the order had already expired or been closed before the payment arrived
     */
    Outcome onPaid(UUID orgId, UUID orderId, long paidMinor, boolean late, Instant now);

    /**
     * Takes the stock an order confirmed by {@link #onPaid} had reserved, if the module keeps it in rows that every sale
     * of the same thing shares (the inventory of an on-sale). Called once, in the same transaction, after
     * {@code onPaid} answered {@code CONFIRMED} and right before the payment is posted to the ledger: such a row stays
     * locked until the commit, so the less that comes after it, the more payments of one on-sale can be confirmed at
     * once (docs/ops/load-test-report.md §7). The order of locks is always the stock, then the ledger's balances.
     * Must be safe when there is nothing (left) to take.
     */
    default void takeStock(UUID orgId, UUID orderId) {}

    /** Whether what was sold has been delivered: the seller's money is released only after it (plan 3.5). */
    enum DeliveryState {
        /** Done: the service took place (or the time has passed without a complaint). */
        DELIVERED,
        /** Not yet: still ahead, or waiting for the business to confirm. */
        PENDING,
        /** Will not happen (cancelled, no-show, expired): the money waits for a decision on the refund. */
        VOID
    }

    /** @param endsAt when the service ends (or ended); the payout delay counts from it */
    record Delivery(DeliveryState state, Instant endsAt) {}

    /** The delivery state of an order this module sold; {@code null} for an order that is not its own. */
    default Delivery delivery(UUID orgId, UUID orderId, Instant now) {
        return null;
    }

    /**
     * What the business's terms say about a sale whose order was cancelled or not attended.
     *
     * @param retainMinor how much of what was paid the business keeps (a late-cancellation or no-show fee); the rest
     *     goes back to the payer
     * @param reason a {@code payments.refunds.reason}
     * @param requestedBy {@code CUSTOMER}, {@code ORGANIZATION} or {@code SYSTEM}
     * @param refundTo {@code ORIGINAL} (back the way it was paid) or {@code BALANCE} (kept as credit with the business)
     */
    record Settlement(long retainMinor, String reason, String requestedBy, String refundTo) {}

    /**
     * How an order that fell through is settled, given what was paid ({@code null}: it did not fall through, or the
     * order is not this module's).
     */
    default Settlement settlement(UUID orgId, UUID orderId, long paidMinor, Instant now) {
        return null;
    }

    /**
     * What an order is for, in words a payer recognises (shown on a payment link's page).
     *
     * @param subject {@code BOOKING} or {@code GIFT_CARD}
     */
    record Description(
            String subject,
            String reference,
            Instant startsAt,
            String timezone,
            List<String> items,
            String locationName) {}

    /** The order described for its payer; {@code null} for an order that is not this module's. */
    default Description describe(UUID orgId, UUID orderId) {
        return null;
    }
}
