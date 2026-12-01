package com.beavent.backend.payments;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * A business's money for a period (plan 5.5): what it took, what went back, what Beavent charged and gave back, what
 * reached its bank, and what it owes Beavent. Read from the payments and the ledger; the same for both ways money
 * moves (Beavent collects, or the provider splits at source).
 */
public interface SellerFinance {

    /** What was taken with one way of paying. */
    record Method(String method, boolean atVenue, long amountMinor, long count) {}

    /**
     * @param from first day of the period (the business's time zone), inclusive
     * @param to last day, inclusive
     * @param collection {@code PLATFORM_COLLECTS} (Beavent holds the money and pays out) or {@code PROVIDER_SPLIT}
     *     (the provider pays the business at source)
     * @param takenOnlineMinor money taken through the payment provider
     * @param takenAtVenueMinor money taken at the counter: cash, gift cards, credit
     * @param refundedMinor money given back (made or on its way)
     * @param feesChargedMinor Beavent's fees (with VAT) charged on the business's sales in the period
     * @param feesReturnedMinor Beavent's fees given back with refunds in the period
     * @param paidToYouMinor reached the bank: payouts paid, or with a split at source what the provider's splits sent,
     *     calculated from the payments (the provider's own statement is the last word)
     * @param paidToYouCalculated true when {@code paidToYouMinor} is calculated, not a payout Beavent made
     * @param owedRefundsMinor what the business owes Beavent now for refunds it paid on its behalf
     * @param owedFeesMinor what it owes now in fees on sales paid at the venue
     * @param paidBackMinor paid back in the period: carried in payments' splits, transfers, taken from payouts
     */
    record Period(
            String currency,
            LocalDate from,
            LocalDate to,
            String collection,
            long takenOnlineMinor,
            long takenAtVenueMinor,
            List<Method> methods,
            long refundedMinor,
            long refundsCount,
            long feesChargedMinor,
            long feesReturnedMinor,
            long paidToYouMinor,
            boolean paidToYouCalculated,
            long owedRefundsMinor,
            long owedFeesMinor,
            long paidBackMinor) {}

    /** The report for a period of at most a year. */
    Period period(UUID orgId, LocalDate from, LocalDate to);

    /** One line of the export: when, what, which sale, how, how much (signed: money in is positive), and a note. */
    record Line(Instant at, String type, String reference, String method, long amountMinor, String note) {}

    /** Everything that moved in the period, oldest first, for the business's accountant. */
    List<Line> lines(UUID orgId, LocalDate from, LocalDate to);

    /** The business's currency for reports. */
    String currency(UUID orgId);
}
