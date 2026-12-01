package com.beavent.backend.payments.internal;

import static com.beavent.db.billing.Tables.FEE_ASSESSMENTS;
import static com.beavent.db.billing.Tables.FEE_RETURNS;
import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.ledger.Tables.ACCOUNTS;
import static com.beavent.db.ledger.Tables.ENTRIES;
import static com.beavent.db.ledger.Tables.TRANSACTIONS;
import static com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS;
import static com.beavent.db.payments.Tables.PAYMENT_INTENTS;
import static com.beavent.db.payments.Tables.PAYOUTS;
import static com.beavent.db.payments.Tables.PROVIDER_ACCOUNTS;
import static com.beavent.db.payments.Tables.REFUNDS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.payments.SellerFinance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Service;

/** {@link SellerFinance}: reads the payments, refunds, fees and ledger of one business for a period. */
@Service
class SellerFinanceService implements SellerFinance {

    private static final int MAX_DAYS = 366;
    private static final List<String> COUNTED = List.of("APPROVED", "PROCESSING", "SUCCEEDED");

    private final DSLContext system;
    private final PayoutsProperties props;
    private final Recoveries recoveries;
    private final ActiveProvider providers;

    SellerFinanceService(
            @SystemDb DSLContext system, PayoutsProperties props, Recoveries recoveries, ActiveProvider providers) {
        this.system = system;
        this.props = props;
        this.recoveries = recoveries;
        this.providers = providers;
    }

    @Override
    public String currency(UUID orgId) {
        String code = system.select(com.beavent.db.ref.Tables.MARKETS.DEFAULT_CURRENCY)
                .from(ORGANIZATIONS)
                .join(com.beavent.db.ref.Tables.MARKETS)
                .on(com.beavent.db.ref.Tables.MARKETS.ID.eq(ORGANIZATIONS.HOME_MARKET_ID))
                .where(ORGANIZATIONS.ID.eq(orgId))
                .fetchOne(com.beavent.db.ref.Tables.MARKETS.DEFAULT_CURRENCY);
        if (code == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such business.");
        return code.trim();
    }

    private Instant start(LocalDate day) {
        return day.atStartOfDay(props.zone()).toInstant();
    }

    private void check(LocalDate from, LocalDate to) {
        if (from == null || to == null || to.isBefore(from)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a period that starts before it ends.");
        }
        if (from.plusDays(MAX_DAYS).isBefore(to)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "A period is at most a year.");
        }
    }

    @Override
    public Period period(UUID orgId, LocalDate from, LocalDate to) {
        check(from, to);
        String currency = currency(orgId);
        var begin = start(from).atOffset(ZoneOffset.UTC);
        var end = start(to.plusDays(1)).atOffset(ZoneOffset.UTC);

        var taken = system.select(
                        PAYMENT_ATTEMPTS.METHOD_CODE,
                        PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID.isNotNull(),
                        DSL.sum(PAYMENT_ATTEMPTS.AMOUNT_MINOR),
                        DSL.count())
                .from(PAYMENT_ATTEMPTS)
                .where(PAYMENT_ATTEMPTS.ORG_ID.eq(orgId), PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                .and(PAYMENT_ATTEMPTS.COMPLETED_AT.ge(begin).and(PAYMENT_ATTEMPTS.COMPLETED_AT.lt(end)))
                .groupBy(PAYMENT_ATTEMPTS.METHOD_CODE, PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID.isNotNull())
                .fetch();
        List<Method> methods = new ArrayList<>();
        long online = 0;
        long venue = 0;
        for (var r : taken) {
            boolean viaProvider = r.value2();
            long amount = r.value3().longValueExact();
            if (viaProvider) online += amount;
            else venue += amount;
            methods.add(new Method(r.value1(), !viaProvider, amount, r.value4()));
        }
        methods.sort(Comparator.comparingLong(Method::amountMinor).reversed());

        var refunds = system.select(DSL.coalesce(DSL.sum(REFUNDS.AMOUNT_MINOR), BigDecimal.ZERO), DSL.count())
                .from(REFUNDS)
                .where(REFUNDS.ORG_ID.eq(orgId), REFUNDS.STATUS.in(COUNTED))
                .and(REFUNDS.CREATED_AT.ge(begin).and(REFUNDS.CREATED_AT.lt(end)))
                .fetchSingle();

        long charged = sum(system.select(DSL.coalesce(
                        DSL.sum(FEE_ASSESSMENTS.AMOUNT_MINOR.plus(FEE_ASSESSMENTS.VAT_MINOR)), BigDecimal.ZERO))
                .from(FEE_ASSESSMENTS)
                .where(FEE_ASSESSMENTS.ORG_ID.eq(orgId), FEE_ASSESSMENTS.PAYER.eq("SELLER"))
                .and(FEE_ASSESSMENTS.STATUS.eq("ASSESSED"))
                .and(FEE_ASSESSMENTS.ASSESSED_AT.ge(begin).and(FEE_ASSESSMENTS.ASSESSED_AT.lt(end)))
                .fetchSingle(0, BigDecimal.class));
        long returned = sum(
                system.select(DSL.coalesce(DSL.sum(FEE_RETURNS.FEE_MINOR.plus(FEE_RETURNS.VAT_MINOR)), BigDecimal.ZERO))
                        .from(FEE_RETURNS)
                        .where(FEE_RETURNS.ORG_ID.eq(orgId))
                        .and(FEE_RETURNS.CREATED_AT.ge(begin).and(FEE_RETURNS.CREATED_AT.lt(end)))
                        .fetchSingle(0, BigDecimal.class));

        boolean split = providers.collectionMode().equals("PROVIDER_SPLIT");
        long paid = split
                ? providerSettled(orgId, begin, end)
                : sum(system.select(DSL.coalesce(DSL.sum(PAYOUTS.AMOUNT_MINOR), BigDecimal.ZERO))
                        .from(PAYOUTS)
                        .where(PAYOUTS.ORG_ID.eq(orgId), PAYOUTS.PURPOSE.eq("SETTLEMENT"), PAYOUTS.STATUS.eq("PAID"))
                        .and(PAYOUTS.PAID_AT.ge(begin).and(PAYOUTS.PAID_AT.lt(end)))
                        .fetchSingle(0, BigDecimal.class));

        Recoveries.Standing owes = recoveries.standing(orgId, currency);
        long paidBack = sum(system.select(DSL.coalesce(DSL.sum(ENTRIES.AMOUNT_MINOR.neg()), BigDecimal.ZERO))
                .from(ENTRIES)
                .join(TRANSACTIONS)
                .on(TRANSACTIONS.ID.eq(ENTRIES.TRANSACTION_ID))
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(ENTRIES.ACCOUNT_ID))
                .where(TRANSACTIONS.ORG_ID.eq(orgId), TRANSACTIONS.KIND.in("SELLER_RECOVERY", "FEE_COLLECTED"))
                .and(ACCOUNTS.CODE.in(Code.SELLER_RECEIVABLE.name(), Code.SELLER_FEES_RECEIVABLE.name()))
                .and(TRANSACTIONS.OCCURRED_AT.ge(begin).and(TRANSACTIONS.OCCURRED_AT.lt(end)))
                .fetchSingle(0, BigDecimal.class));

        return new Period(
                currency,
                from,
                to,
                providers.collectionMode(),
                online,
                venue,
                methods,
                refunds.value1().longValueExact(),
                refunds.value2(),
                charged,
                returned,
                paid,
                split,
                owes.refundsOwedMinor(),
                owes.feesOwedMinor(),
                paidBack);
    }

    private static long sum(BigDecimal value) {
        return value.longValueExact();
    }

    /**
     * With a split at source the provider pays the business as each payment is made: what the payment came to, less the
     * platform's fees and what it carried towards the business's debts. Calculated, because Beavent does not see the
     * provider's own settlement.
     */
    private long providerSettled(UUID orgId, java.time.OffsetDateTime begin, java.time.OffsetDateTime end) {
        var rows = system.select(
                        PAYMENT_ATTEMPTS.AMOUNT_MINOR, PAYMENT_ATTEMPTS.RECOVERY_MINOR, PAYMENT_INTENTS.ORDER_ID)
                .from(PAYMENT_ATTEMPTS)
                .join(PAYMENT_INTENTS)
                .on(PAYMENT_INTENTS.ID.eq(PAYMENT_ATTEMPTS.INTENT_ID))
                .join(PROVIDER_ACCOUNTS)
                .on(PROVIDER_ACCOUNTS.ID.eq(PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID))
                .where(PAYMENT_ATTEMPTS.ORG_ID.eq(orgId), PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                .and(PROVIDER_ACCOUNTS.PROVIDER_CODE.eq("CHAPA"))
                .and(PAYMENT_ATTEMPTS.COMPLETED_AT.ge(begin).and(PAYMENT_ATTEMPTS.COMPLETED_AT.lt(end)))
                .fetch();
        long total = 0;
        for (var r : rows) {
            PlatformShare share =
                    r.value3() == null ? PlatformShare.NONE : PlatformShare.of(system, r.value3(), r.value1());
            total += r.value1() - share.totalMinor() - r.value2();
        }
        return total;
    }

    @Override
    public List<Line> lines(UUID orgId, LocalDate from, LocalDate to) {
        check(from, to);
        var begin = start(from).atOffset(ZoneOffset.UTC);
        var end = start(to.plusDays(1)).atOffset(ZoneOffset.UTC);
        List<Line> out = new ArrayList<>();
        var paymentRows = system.select(
                        PAYMENT_ATTEMPTS.COMPLETED_AT,
                        ORDERS.NUMBER,
                        PAYMENT_ATTEMPTS.METHOD_CODE,
                        PAYMENT_ATTEMPTS.AMOUNT_MINOR,
                        PAYMENT_ATTEMPTS.RECOVERY_MINOR)
                .from(PAYMENT_ATTEMPTS)
                .join(PAYMENT_INTENTS)
                .on(PAYMENT_INTENTS.ID.eq(PAYMENT_ATTEMPTS.INTENT_ID))
                .leftJoin(ORDERS)
                .on(ORDERS.ID.eq(PAYMENT_INTENTS.ORDER_ID))
                .where(PAYMENT_ATTEMPTS.ORG_ID.eq(orgId), PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                .and(PAYMENT_ATTEMPTS.COMPLETED_AT.ge(begin).and(PAYMENT_ATTEMPTS.COMPLETED_AT.lt(end)))
                .fetch();
        for (var r : paymentRows) {
            out.add(new Line(
                    r.value1().toInstant(),
                    "PAYMENT",
                    r.value2(),
                    r.value3(),
                    r.value4(),
                    r.value5() > 0 ? "carried " + r.value5() + " towards what is owed to Beavent" : null));
        }
        var refundRows = system.select(
                        REFUNDS.CREATED_AT, ORDERS.NUMBER, REFUNDS.METHOD, REFUNDS.AMOUNT_MINOR, REFUNDS.REASON)
                .from(REFUNDS)
                .leftJoin(ORDERS)
                .on(ORDERS.ID.eq(REFUNDS.ORDER_ID))
                .where(REFUNDS.ORG_ID.eq(orgId), REFUNDS.STATUS.in(COUNTED))
                .and(REFUNDS.CREATED_AT.ge(begin).and(REFUNDS.CREATED_AT.lt(end)))
                .fetch();
        for (var r : refundRows) {
            out.add(new Line(r.value1().toInstant(), "REFUND", r.value2(), r.value3(), -r.value4(), r.value5()));
        }
        var feeRows = system.select(
                        FEE_ASSESSMENTS.ASSESSED_AT,
                        ORDERS.NUMBER,
                        FEE_ASSESSMENTS.FEE_CODE,
                        FEE_ASSESSMENTS.AMOUNT_MINOR.plus(FEE_ASSESSMENTS.VAT_MINOR))
                .from(FEE_ASSESSMENTS)
                .leftJoin(ORDERS)
                .on(ORDERS.ID.eq(FEE_ASSESSMENTS.ORDER_ID))
                .where(FEE_ASSESSMENTS.ORG_ID.eq(orgId), FEE_ASSESSMENTS.PAYER.eq("SELLER"))
                .and(FEE_ASSESSMENTS.STATUS.eq("ASSESSED"))
                .and(FEE_ASSESSMENTS.ASSESSED_AT.ge(begin).and(FEE_ASSESSMENTS.ASSESSED_AT.lt(end)))
                .fetch();
        for (var r : feeRows) {
            out.add(new Line(r.value1().toInstant(), "FEE", r.value2(), r.value3(), -r.value4(), null));
        }
        var backRows = system.select(
                        FEE_RETURNS.CREATED_AT,
                        ORDERS.NUMBER,
                        FEE_RETURNS.CAUSE,
                        FEE_RETURNS.FEE_MINOR.plus(FEE_RETURNS.VAT_MINOR))
                .from(FEE_RETURNS)
                .leftJoin(ORDERS)
                .on(ORDERS.ID.eq(FEE_RETURNS.ORDER_ID))
                .where(FEE_RETURNS.ORG_ID.eq(orgId))
                .and(FEE_RETURNS.CREATED_AT.ge(begin).and(FEE_RETURNS.CREATED_AT.lt(end)))
                .and(FEE_RETURNS.FEE_MINOR.plus(FEE_RETURNS.VAT_MINOR).gt(0L))
                .fetch();
        for (var r : backRows) {
            out.add(new Line(r.value1().toInstant(), "FEE_RETURNED", r.value2(), null, r.value4(), r.value3()));
        }
        var payoutRows = system.select(PAYOUTS.PAID_AT, PAYOUTS.AMOUNT_MINOR)
                .from(PAYOUTS)
                .where(PAYOUTS.ORG_ID.eq(orgId), PAYOUTS.PURPOSE.eq("SETTLEMENT"), PAYOUTS.STATUS.eq("PAID"))
                .and(PAYOUTS.PAID_AT.ge(begin).and(PAYOUTS.PAID_AT.lt(end)))
                .fetch();
        for (var r : payoutRows) {
            out.add(new Line(r.value1().toInstant(), "PAYOUT", null, "BANK", -r.value2(), "paid to your bank"));
        }
        var backFromSeller = system.select(
                        TRANSACTIONS.OCCURRED_AT, TRANSACTIONS.KIND, DSL.sum(ENTRIES.AMOUNT_MINOR.neg()))
                .from(ENTRIES)
                .join(TRANSACTIONS)
                .on(TRANSACTIONS.ID.eq(ENTRIES.TRANSACTION_ID))
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(ENTRIES.ACCOUNT_ID))
                .where(TRANSACTIONS.ORG_ID.eq(orgId), TRANSACTIONS.KIND.in("SELLER_RECOVERY", "FEE_COLLECTED"))
                .and(ACCOUNTS.CODE.in(Code.SELLER_RECEIVABLE.name(), Code.SELLER_FEES_RECEIVABLE.name()))
                .and(TRANSACTIONS.OCCURRED_AT.ge(begin).and(TRANSACTIONS.OCCURRED_AT.lt(end)))
                .groupBy(TRANSACTIONS.ID, TRANSACTIONS.OCCURRED_AT, TRANSACTIONS.KIND)
                .fetch();
        for (var r : backFromSeller) {
            out.add(new Line(
                    r.value1().toInstant(),
                    "PAID_BACK",
                    null,
                    null,
                    -r.value3().longValueExact(),
                    r.value2().equals("FEE_COLLECTED") ? "fees taken from a payout" : "paid back to Beavent"));
        }
        out.sort(Comparator.comparing(Line::at));
        return out;
    }
}
