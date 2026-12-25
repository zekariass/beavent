package com.beavent.backend.payments.internal;

import static com.beavent.db.billing.Tables.FEE_ASSESSMENTS;
import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.ledger.Tables.ACCOUNTS;
import static com.beavent.db.ledger.Tables.ENTRIES;
import static com.beavent.db.ledger.Tables.TRANSACTIONS;
import static com.beavent.db.payments.Tables.PAYMENT_INTENTS;
import static com.beavent.db.payments.Tables.REFUNDS;

import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.MoneyMath;
import com.beavent.backend.platform.SystemDb;
import com.beavent.db.billing.tables.records.FeeAssessmentsRecord;
import java.math.BigDecimal;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * The platform's fee on the part of an order that will never be paid (docs/11 §4): a cancelled vendor booking's rest is
 * not due, so the fee assessed on it when the order was placed is waived. What stays is the fee the order's payments
 * actually took, which the refund that follows the cancellation reduces by the market's policy
 * ({@code billing.fee_refund_policies}): Beavent's fee is the share of what the vendor keeps.
 *
 * <p>Recorded with the statuses the assessments already have, never by changing an amount: each assessment still
 * charged on the order becomes {@code REVERSED} and is replaced by two that add up to it, an {@code ASSESSED} one with
 * the fee and VAT the payments took (read from the ledger, to the santim) on the part paid through Beavent, and a
 * {@code WAIVED} one with the rest on the part not paid. Because the two add up to the original, the rate the order's
 * payments carried ({@link PlatformShare}) is unchanged; because the paid part is the new base, a later refund gives back
 * the fee of what it refunds ({@link FeeReturns}). Nothing is posted: the waived part was never taken from the seller.
 */
@Component
class FeeWaivers {

    /** Ledger transactions that take the platform's fee on a payment (a capture, a split, a gift card or balance). */
    private static final List<String> FEE_TAKING = List.of("PAYMENT_CAPTURED", "FEES_ASSESSED");

    private final DSLContext system;

    FeeWaivers(@SystemDb DSLContext system) {
        this.system = system;
    }

    /** In the caller's transaction; a repeat waives nothing more and answers what was waived. */
    Refunds.Waived waiveUnpaid(UUID orgId, UUID orderId) {
        var order = system.select(ORDERS.TOTAL_MINOR, ORDERS.CURRENCY_CODE)
                .from(ORDERS)
                .where(ORDERS.ID.eq(orderId), ORDERS.ORG_ID.eq(orgId))
                .fetchOne();
        if (order == null) return Refunds.Waived.NONE;
        String currency = order.value2().trim();
        List<FeeAssessmentsRecord> charged = system.selectFrom(FEE_ASSESSMENTS)
                .where(FEE_ASSESSMENTS.ORDER_ID.eq(orderId), FEE_ASSESSMENTS.STATUS.eq("ASSESSED"))
                .orderBy(FEE_ASSESSMENTS.ASSESSED_AT, FEE_ASSESSMENTS.ID)
                .forUpdate()
                .fetch();
        if (system.fetchExists(
                FEE_ASSESSMENTS, FEE_ASSESSMENTS.ORDER_ID.eq(orderId), FEE_ASSESSMENTS.STATUS.eq("WAIVED"))) {
            return waived(orderId, currency);
        }
        long total = order.value1();
        long paid = Math.min(total, paidThroughBeavent(orderId));
        if (charged.isEmpty() || total <= 0 || paid >= total) return Refunds.Waived.NONE;

        // What the order's payments took, fee and VAT apart, spread over the assessments in proportion to each.
        long[] taken = taken(orderId);
        long[] amounts = new long[charged.size()];
        long[] vats = new long[charged.size()];
        for (int i = 0; i < charged.size(); i++) {
            amounts[i] = charged.get(i).getAmountMinor();
            vats[i] = charged.get(i).getVatMinor();
        }
        long[] feeTaken = MoneyMath.allocate(Math.min(taken[0], sum(amounts)), amounts);
        long[] vatTaken = MoneyMath.allocate(Math.min(taken[1], sum(vats)), vats);

        long waivedFee = 0;
        long waivedVat = 0;
        for (int i = 0; i < charged.size(); i++) {
            FeeAssessmentsRecord a = charged.get(i);
            long paidBase = share(a.getBaseMinor(), paid, total);
            long unpaidBase = a.getBaseMinor() - paidBase;
            if (unpaidBase <= 0) continue;
            long keepFee = feeTaken[i];
            long keepVat = vatTaken[i];
            // Never below what a refund already gave back of it (the constraint, and no fee goes negative).
            if (keepFee + keepVat < a.getReturnedMinor()) {
                long[] parts =
                        MoneyMath.allocate(a.getReturnedMinor(), new long[] {a.getVatMinor(), a.getAmountMinor()});
                keepVat = parts[0];
                keepFee = parts[1];
            }
            system.update(FEE_ASSESSMENTS)
                    .set(FEE_ASSESSMENTS.STATUS, "REVERSED")
                    .where(FEE_ASSESSMENTS.ID.eq(a.getId()))
                    .execute();
            insert(
                    a,
                    "ASSESSED",
                    paidBase,
                    keepFee,
                    keepVat,
                    Math.min(a.getBasisRefundedMinor(), paidBase),
                    a.getReturnedMinor(),
                    a.getAssessedAt());
            insert(
                    a,
                    "WAIVED",
                    unpaidBase,
                    a.getAmountMinor() - keepFee,
                    a.getVatMinor() - keepVat,
                    0,
                    0,
                    java.time.OffsetDateTime.now(ZoneOffset.UTC));
            waivedFee += a.getAmountMinor() - keepFee;
            waivedVat += a.getVatMinor() - keepVat;
        }
        return new Refunds.Waived(waivedFee, waivedVat, currency);
    }

    private void insert(
            FeeAssessmentsRecord from,
            String status,
            long base,
            long fee,
            long vat,
            long basisRefunded,
            long returned,
            java.time.OffsetDateTime at) {
        system.insertInto(FEE_ASSESSMENTS)
                .set(FEE_ASSESSMENTS.ORG_ID, from.getOrgId())
                .set(FEE_ASSESSMENTS.FEE_RULE_ID, from.getFeeRuleId())
                .set(FEE_ASSESSMENTS.FEE_CODE, from.getFeeCode())
                .set(FEE_ASSESSMENTS.PAYER, from.getPayer())
                .set(FEE_ASSESSMENTS.ORDER_ID, from.getOrderId())
                .set(FEE_ASSESSMENTS.ORDER_LINE_ID, from.getOrderLineId())
                .set(FEE_ASSESSMENTS.BASE_LINE_ID, from.getBaseLineId())
                .set(FEE_ASSESSMENTS.BASE_MINOR, base)
                .set(FEE_ASSESSMENTS.AMOUNT_MINOR, fee)
                .set(FEE_ASSESSMENTS.VAT_MINOR, vat)
                .set(FEE_ASSESSMENTS.CURRENCY_CODE, from.getCurrencyCode())
                .set(FEE_ASSESSMENTS.STATUS, status)
                .set(FEE_ASSESSMENTS.BASIS_REFUNDED_MINOR, basisRefunded)
                .set(FEE_ASSESSMENTS.RETURNED_MINOR, returned)
                .set(FEE_ASSESSMENTS.ASSESSED_AT, at)
                .execute();
    }

    /** The fee and VAT waived on the order so far. */
    private Refunds.Waived waived(UUID orderId, String currency) {
        var w = system.select(
                        DSL.coalesce(DSL.sum(FEE_ASSESSMENTS.AMOUNT_MINOR), BigDecimal.ZERO),
                        DSL.coalesce(DSL.sum(FEE_ASSESSMENTS.VAT_MINOR), BigDecimal.ZERO))
                .from(FEE_ASSESSMENTS)
                .where(FEE_ASSESSMENTS.ORDER_ID.eq(orderId), FEE_ASSESSMENTS.STATUS.eq("WAIVED"))
                .fetchSingle();
        return new Refunds.Waived(w.value1().longValueExact(), w.value2().longValueExact(), currency);
    }

    /**
     * What was paid through Beavent for the order: every payment that went through, except one that arrived when there
     * was nothing left to honour (it is owed back whole and carried no fee).
     */
    private long paidThroughBeavent(UUID orderId) {
        return system.select(DSL.coalesce(DSL.sum(PAYMENT_INTENTS.CAPTURED_MINOR), BigDecimal.ZERO))
                .from(PAYMENT_INTENTS)
                .where(PAYMENT_INTENTS.ORDER_ID.eq(orderId), PAYMENT_INTENTS.STATUS.eq("SUCCEEDED"))
                .andNotExists(DSL.selectOne()
                        .from(REFUNDS)
                        .where(REFUNDS.IDEMPOTENCY_KEY.eq(
                                DSL.concat(DSL.inline("unfulfilled:"), DSL.cast(PAYMENT_INTENTS.ID, String.class)))))
                .fetchSingle(0, BigDecimal.class)
                .longValueExact();
    }

    /** {fee, vat} the order's payments took, from the ledger (refunds that gave some back are not counted here). */
    private long[] taken(UUID orderId) {
        var sums = system.select(
                        DSL.coalesce(
                                DSL.sum(DSL.when(
                                        ACCOUNTS.CODE.eq(Code.PLATFORM_FEE_REVENUE.name()),
                                        ENTRIES.AMOUNT_MINOR.neg())),
                                BigDecimal.ZERO),
                        DSL.coalesce(
                                DSL.sum(DSL.when(
                                        ACCOUNTS.CODE.eq(Code.TAX_PAYABLE.name()), ENTRIES.AMOUNT_MINOR.neg())),
                                BigDecimal.ZERO))
                .from(ENTRIES)
                .join(TRANSACTIONS)
                .on(TRANSACTIONS.ID.eq(ENTRIES.TRANSACTION_ID))
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(ENTRIES.ACCOUNT_ID))
                .where(TRANSACTIONS.ORDER_ID.eq(orderId))
                .and(TRANSACTIONS.KIND.in(FEE_TAKING))
                .and(ACCOUNTS.CODE.in(Code.PLATFORM_FEE_REVENUE.name(), Code.TAX_PAYABLE.name()))
                .fetchSingle();
        return new long[] {
            Math.max(0, sums.value1().longValueExact()),
            Math.max(0, sums.value2().longValueExact())
        };
    }

    private static long sum(long[] values) {
        long s = 0;
        for (long v : values) s = Math.addExact(s, v);
        return s;
    }

    /** {@code total × numerator / denominator}, rounded half up. */
    private static long share(long total, long numerator, long denominator) {
        if (denominator <= 0) return 0;
        return Math.floorDiv(Math.addExact(Math.multiplyExact(total, numerator) * 2, denominator), denominator * 2);
    }
}
