package com.beavent.backend.payments.internal;

import static com.beavent.db.billing.Tables.FEE_ASSESSMENTS;
import static com.beavent.db.billing.Tables.FEE_REFUND_POLICIES;
import static com.beavent.db.billing.Tables.FEE_RETURNS;
import static com.beavent.db.commerce.Tables.ORDER_LINES;
import static com.beavent.db.payments.Tables.REFUNDS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.MoneyMath;
import com.beavent.backend.platform.SystemDb;
import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * How much of the platform's fee (and the VAT on it) a refund gives back (plan 5.4, docs/04 §8). A fee is charged on a
 * line, so refunding a line gives back its fee in proportion to the part refunded, and refunding something that carried
 * no fee (a product) gives back none. A refund of an amount, with no lines, is spread over what is left of the sale. The market's policy then says what share of that goes back for this kind of refund. Everything is cumulative
 * per fee, so at 100 % a fully refunded line returns its whole fee to the coin.
 */
@Component
class FeeReturns {

    /** The kinds of refund a market's policy tells apart. */
    static final String BUSINESS_CANCELLED = "BUSINESS_CANCELLED";

    static final String CUSTOMER_CANCELLED = "CUSTOMER_CANCELLED";
    static final String SERVICE_PROBLEM = "SERVICE_PROBLEM";
    static final String CUSTOMER_REQUEST = "CUSTOMER_REQUEST";
    static final String GOODWILL = "GOODWILL";
    static final String CORRECTION = "CORRECTION";

    private final DSLContext system;

    FeeReturns(@SystemDb DSLContext system) {
        this.system = system;
    }

    /** The kind of refund for a business's own reason (the refund's {@code reason}). */
    static String causeOfReason(String reason) {
        return switch (reason) {
            case "CUSTOMER_REQUEST" -> CUSTOMER_REQUEST;
            case "GOODWILL" -> GOODWILL;
            default -> CORRECTION;
        };
    }

    /** The share of the fee that goes back for a kind of refund in the organization's market (all of it when unset). */
    int rateBps(UUID orgId, String cause) {
        Integer bps = system.select(FEE_REFUND_POLICIES.RETURNED_BPS)
                .from(FEE_REFUND_POLICIES)
                .join(ORGANIZATIONS)
                .on(ORGANIZATIONS.HOME_MARKET_ID.eq(FEE_REFUND_POLICIES.MARKET_ID))
                .where(ORGANIZATIONS.ID.eq(orgId), FEE_REFUND_POLICIES.CAUSE.eq(cause))
                .fetchOne(FEE_REFUND_POLICIES.RETURNED_BPS);
        return bps == null ? 10_000 : bps;
    }

    /**
     * What this refund gives back, as {@code {fee, vat}} in minor units; recorded once per refund (a repeat answers what
     * was recorded). Call in the refund's transaction, after the refund row exists.
     *
     * @param lines the order lines the refund is for, or null for a refund of an amount
     */
    long[] back(
            UUID orgId,
            UUID orderId,
            UUID refundId,
            String currency,
            long refundMinor,
            String cause,
            List<Refunds.LineShare> lines) {
        var done = system.selectFrom(FEE_RETURNS)
                .where(FEE_RETURNS.REFUND_ID.eq(refundId))
                .fetchOne();
        if (done != null) return new long[] {done.getFeeMinor(), done.getVatMinor()};
        int rate = rateBps(orgId, cause);
        long fee = 0;
        long vat = 0;
        if (orderId != null) {
            var assessments = system.selectFrom(FEE_ASSESSMENTS)
                    .where(FEE_ASSESSMENTS.ORDER_ID.eq(orderId))
                    .and(FEE_ASSESSMENTS.PAYER.eq("SELLER"))
                    .and(FEE_ASSESSMENTS.STATUS.eq("ASSESSED"))
                    .and(FEE_ASSESSMENTS.BASE_LINE_ID.isNotNull())
                    .and(FEE_ASSESSMENTS.BASE_MINOR.gt(0L))
                    .orderBy(FEE_ASSESSMENTS.ASSESSED_AT, FEE_ASSESSMENTS.ID)
                    .forUpdate()
                    .fetch();
            if (!assessments.isEmpty()) {
                // By lines: each line's part. By an amount: spread over what is left of the sale, so that giving back
                // everything that is left gives back everything that is left of every fee.
                Map<UUID, Long> perLine = lines != null && !lines.isEmpty() ? sum(lines) : null;
                long left = perLine == null ? leftToRefund(orderId, refundId) : 0;
                for (var a : assessments) {
                    long remaining = a.getBaseMinor() - a.getBasisRefundedMinor();
                    long part = perLine != null
                            ? perLine.getOrDefault(a.getBaseLineId(), 0L)
                            : left <= 0 ? 0 : share(remaining, Math.min(refundMinor, left), left);
                    long basis = Math.min(a.getBaseMinor(), a.getBasisRefundedMinor() + part);
                    long basisDelta = basis - a.getBasisRefundedMinor();
                    if (basisDelta <= 0) continue;
                    long total = a.getAmountMinor() + a.getVatMinor();
                    long entitled = share(total, basis, a.getBaseMinor())
                            - share(total, a.getBasisRefundedMinor(), a.getBaseMinor());
                    long back = Math.min(share(entitled, rate, 10_000), total - a.getReturnedMinor());
                    long vatPart = back <= 0
                            ? 0
                            : MoneyMath.allocate(back, new long[] {a.getVatMinor(), a.getAmountMinor()})[0];
                    system.update(FEE_ASSESSMENTS)
                            .set(FEE_ASSESSMENTS.BASIS_REFUNDED_MINOR, a.getBasisRefundedMinor() + basisDelta)
                            .set(FEE_ASSESSMENTS.RETURNED_MINOR, a.getReturnedMinor() + Math.max(0, back))
                            .where(FEE_ASSESSMENTS.ID.eq(a.getId()))
                            .execute();
                    fee += Math.max(0, back) - vatPart;
                    vat += vatPart;
                }
            }
            system.insertInto(FEE_RETURNS)
                    .set(FEE_RETURNS.ORG_ID, orgId)
                    .set(FEE_RETURNS.ORDER_ID, orderId)
                    .set(FEE_RETURNS.REFUND_ID, refundId)
                    .set(FEE_RETURNS.CAUSE, cause)
                    .set(FEE_RETURNS.RATE_BPS, rate)
                    .set(FEE_RETURNS.FEE_MINOR, fee)
                    .set(FEE_RETURNS.VAT_MINOR, vat)
                    .set(FEE_RETURNS.CURRENCY_CODE, currency)
                    .execute();
        }
        return new long[] {fee, vat};
    }

    /** {@code total × numerator / denominator}, rounded half up. */
    private static long share(long total, long numerator, long denominator) {
        if (denominator <= 0) return 0;
        return Math.floorDiv(Math.addExact(Math.multiplyExact(total, numerator) * 2, denominator), denominator * 2);
    }

    private static Map<UUID, Long> sum(List<Refunds.LineShare> lines) {
        Map<UUID, Long> out = new HashMap<>();
        for (var l : lines) out.merge(l.orderLineId(), l.amountMinor(), Long::sum);
        return out;
    }

    /**
     * What was left of the sale (not tips) to give back before this refund. A part whose fee was waived because it will
     * never be paid (the rest of a cancelled vendor booking, {@link FeeWaivers}) cannot be given back either: it is not
     * counted, so a refund still maps onto the part paid one to one.
     */
    private long leftToRefund(UUID orderId, UUID refundId) {
        long sale = system.select(DSL.coalesce(DSL.sum(ORDER_LINES.TOTAL_MINOR), BigDecimal.ZERO))
                .from(ORDER_LINES)
                .where(ORDER_LINES.ORDER_ID.eq(orderId))
                .and(ORDER_LINES.STATUS.eq("ACTIVE"))
                .and(ORDER_LINES.LINE_TYPE.ne("TIP"))
                .fetchSingle(0, BigDecimal.class)
                .longValueExact();
        long before = system.select(DSL.coalesce(DSL.sum(REFUNDS.AMOUNT_MINOR), BigDecimal.ZERO))
                .from(REFUNDS)
                .where(REFUNDS.ORDER_ID.eq(orderId), REFUNDS.ID.ne(refundId))
                .and(REFUNDS.STATUS.in("APPROVED", "PROCESSING", "SUCCEEDED"))
                .fetchSingle(0, BigDecimal.class)
                .longValueExact();
        // One waiver per line, whatever the number of fees on it.
        long waived = system.resultQuery("""
                        SELECT coalesce(sum(m), 0) FROM (
                          SELECT max(base_minor) AS m FROM billing.fee_assessments
                           WHERE order_id = ? AND status = 'WAIVED' AND base_line_id IS NOT NULL
                           GROUP BY base_line_id) w
                        """, orderId)
                .fetchSingle(0, BigDecimal.class)
                .longValueExact();
        return sale - before - waived;
    }
}
