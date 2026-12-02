package com.beavent.backend.payments;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * What sellers owe the platform and how it is paid back (plan 5.3, docs/04 §8). With a split at source (Chapa) the
 * provider pays the seller, so a refund is paid from the platform's balance and the seller owes it back
 * ({@code SELLER_RECEIVABLE}); fees on sales paid at the venue are owed too. The seller's next online payments carry an
 * extra amount in their split until it is paid, within a cap per payment, or finance records a transfer the seller made
 * (an invoice). The platform's refund float is watched here as well.
 */
public interface Recoveries {

    /** How a seller pays back: extra in the split of their payments, or by an invoice finance records. */
    enum Mode {
        SPLIT_TOP_UP,
        INVOICE
    }

    /**
     * One seller's debts to the platform.
     *
     * @param refundsOwedMinor refunds the platform paid that the seller owes
     * @param feesOwedMinor fees on sales paid at the venue not yet taken
     * @param recoveredMinor everything paid back so far (from the ledger)
     * @param capBps the most one payment's split carries, as a share of what the seller would get from it
     * @param exposureCapMinor the most the seller may owe for refunds before the platform stops funding more
     * @param exposureCapSet false when it is the platform's default, not set for this seller
     */
    record Standing(
            UUID orgId,
            String organization,
            String currency,
            long refundsOwedMinor,
            long feesOwedMinor,
            long recoveredMinor,
            Mode mode,
            int capBps,
            long exposureCapMinor,
            boolean exposureCapSet) {
        public long owedMinor() {
            return refundsOwedMinor + feesOwedMinor;
        }
    }

    /** The seller's standing in a currency, even when they owe nothing. */
    Standing standing(UUID orgId, String currency);

    /** The sellers that owe the platform something, who owes most first (the caller filters by market). */
    List<Standing> owing(int limit);

    /**
     * Sets how a seller pays back and what the platform risks on them. {@code exposureCapMinor} null puts back the
     * platform's default.
     */
    void configure(UUID orgId, Mode mode, int capBps, Long exposureCapMinor, UUID byUserId, String reason);

    /**
     * Finance records money the seller paid to the platform's account against what they owe (an invoice paid): refunds
     * first, then fees; anything beyond is the seller's. Safe to repeat with the same {@code reference}.
     */
    void record(UUID orgId, String currency, long amountMinor, String reference, UUID byUserId, Instant now);

    /**
     * The refund float at one provider account: what the ledger says the platform holds there, less the refunds it has
     * promised and not yet paid.
     *
     * @param low it is below the minimum
     */
    record FloatStatus(
            UUID providerAccountId,
            String provider,
            String currency,
            long holdsMinor,
            long promisedMinor,
            long availableMinor,
            long minimumMinor,
            boolean low,
            Instant lowSince) {}

    List<FloatStatus> refundFloat();

    /**
     * Whether Beavent can pay refunds of {@code neededMinor} for a seller out of money it holds for them (plan 6.6, the
     * cancellation of an event). With Beavent collecting that is what it holds for the seller (waiting for release and
     * ready to pay out); with a split at source it is the refund float at the provider. What is missing must be paid in
     * advance by the seller (see {@link #prefund}) before the refunds start.
     *
     * @param collection {@code PLATFORM_COLLECTS} or {@code PROVIDER_SPLIT}
     * @param availableMinor what can pay refunds now
     * @param shortfallMinor how much of {@code neededMinor} it cannot pay; zero when it can
     */
    record Cover(String collection, long availableMinor, long shortfallMinor) {}

    Cover cover(UUID orgId, String currency, long neededMinor);

    /**
     * Finance records money the seller paid to Beavent in advance for refunds still to come (a cancelled event). It pays
     * back what they owe first, as {@link #record} does; the rest is held for the seller and pays the refunds. Safe to
     * repeat with the same {@code reference}.
     */
    void prefund(UUID orgId, String currency, long amountMinor, String reference, UUID byUserId, Instant now);

    /** Looks at the float of every provider account and says so, once, when one falls below its minimum. */
    int checkFloat(Instant now);
}
