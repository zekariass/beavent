package com.beavent.backend.payments;

import java.time.Instant;
import java.util.UUID;

/**
 * Giving deposits back (plan 3.6, docs/04 §8). When a booking is cancelled, declined or not attended, the business's
 * terms decide what it keeps and the rest is refunded. With Chapa the provider's refund API pays it; with ArifPay
 * finance pays it by hand from a queue and marks it paid. Every step posts to the ledger.
 */
public interface Refunds {

    /**
     * Settles an order that fell through, once: refunds what the terms give back, records what the business keeps and
     * adjusts what it is owed. Safe to repeat; does nothing for an order that is still on.
     */
    void settleOrder(UUID orgId, UUID orderId, Instant now);

    /**
     * The platform's fee and the VAT on it that {@link #waiveUnpaidFees} waived on an order ({@code currency} is null
     * when nothing was).
     */
    record Waived(long feeMinor, long vatMinor, String currency) {
        public static final Waived NONE = new Waived(0, 0, null);

        public long totalMinor() {
            return feeMinor + vatMinor;
        }
    }

    /**
     * An order that fell through with part of it never paid through Beavent (a cancelled vendor booking's rest, docs/11
     * §4): that part is not due, so the fee assessed on it when the order was placed is waived and the order's fee is
     * what its payments took. Call it before {@link #settleOrder}, whose refunds then give back the fee of what they
     * refund by the market's policy. Nothing moves in the ledger (the waived part was never taken from the seller).
     * Runs in the caller's transaction; a repeat waives nothing more and answers what was waived.
     */
    Waived waiveUnpaidFees(UUID orgId, UUID orderId);

    /** Settles the orders whose money was put on hold for a decision (the safety net behind the events). */
    int sweep(Instant now);

    /** Starts approved refunds through the provider's API and follows the ones it is working on; returns how many moved. */
    int processApiRefunds(Instant now);

    /**
     * What has been refunded or is on its way for an order.
     *
     * @param state {@code ON_THE_WAY}, {@code SENT} (all of it paid), {@code CREDITED} (all of it back on a gift card or in
     *     the customer's balance) or {@code NONE} (settled, and the business kept all of it)
     */
    record Summary(long amountMinor, String currency, String state) {}

    /** The order's refund as the customer sees it; {@code null} while the order is not settled and nothing is refunded. */
    Summary summary(UUID orgId, UUID orderId);

    // --- the finance desk (the caller checks who may, and audits it) ----------------------------------------------

    /** Approves a refund that waits for a decision (a duplicate payment). */
    void approve(UUID refundId, UUID byUserId, String note);

    /**
     * Records that the refund was paid to the customer by hand ({@code reference}: the transfer's reference); the
     * money leaves the provider account in the ledger and the customer is told.
     */
    void markPaid(UUID refundId, UUID byUserId, String reference, String note);

    // --- refunds the business starts (plan 5.1) ---------------------------------------------------------------------

    /**
     * One payment of an order, as far as giving it back goes.
     *
     * @param method how it was paid: {@code CASH}, {@code GIFT_CARD}, {@code STORE_CREDIT} or a provider's method
     * @param atVenue taken at the counter, not online
     * @param paidMinor what the payment brought in
     * @param refundedMinor what has been given back or is on its way
     */
    record Tender(UUID attemptId, String method, boolean atVenue, long paidMinor, long refundedMinor, Instant paidAt) {
        public long refundableMinor() {
            return paidMinor - refundedMinor;
        }
    }

    /** The order's payments that went through, newest first. */
    java.util.List<Tender> tenders(UUID orgId, UUID orderId);

    /**
     * What a payment gave back: the refund, how it is given ({@code CASH}, {@code STORE_CREDIT}, {@code GIFT_CARD},
     * {@code ORIGINAL_METHOD} through the provider, {@code MANUAL_BANK_TRANSFER} paid by finance) and whether the customer
     * already has it ({@code paid}); {@code created} is false when the same request was made before.
     */
    record Given(UUID refundId, String method, boolean paid, boolean created) {}

    /** The part of a refund that is for an order line: how many of it and how much. */
    record LineShare(UUID orderLineId, int quantity, long amountMinor) {}

    /**
     * Gives {@code amountMinor} of one payment back: cash from the drawer ({@code cashSessionId}; the caller records the
     * drawer movement), value back on a gift card or balance, or through the provider (by API, else by hand from the
     * finance queue). With {@code toCredit} the money stays with the business as credit for {@code customerId}.
     * The platform's fees on the lines refunded are given back as the market's policy says (plan 5.4) and the seller's balances follow. {@code lines} says which order lines the money is
     * for (their refunded totals follow in the same transaction). Idempotent per {@code key} and payment.
     *
     * @param reason a {@code payments.refunds.reason}
     * @param feeCause the kind of refund the market's fee policy looks at ({@code CUSTOMER_REQUEST}, {@code
     *     SERVICE_PROBLEM}, {@code GOODWILL}, {@code CORRECTION}), or null to follow {@code reason}
     * @throws com.beavent.backend.platform.ApiException {@code CONFLICT} when more than is left of the payment is asked
     */
    Given refundTender(
            UUID orgId,
            UUID attemptId,
            long amountMinor,
            String reason,
            UUID byUserId,
            String note,
            boolean toCredit,
            UUID customerId,
            UUID cashSessionId,
            java.util.List<LineShare> lines,
            String feeCause,
            String key,
            Instant now);

    /**
     * Asks for a fresh one-time code (step-up) when the refund the business is about to make is large: more than {@code
     * beavent.refunds.step-up-threshold-minor} of ETB in this one action (the amount of the refund, not the order's
     * total), or any amount in another currency. Nothing is asked when a refund was already made with {@code key}: a
     * repeated request gives back nothing more. Call it before any money moves; the caller has checked who may refund.
     *
     * @param key the key the refund is made under (the one given to {@link #refundTender})
     * @throws com.beavent.backend.platform.ApiException {@code STEP_UP_REQUIRED} (403) without a fresh code
     */
    void requireStepUpIfLarge(String currency, long amountMinor, String key);
}
