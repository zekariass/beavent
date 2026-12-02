package com.beavent.backend.payments.internal;

import com.beavent.backend.platform.GaugeBoard;
import com.beavent.backend.platform.GaugeSource;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * The money side, read from the database once a minute: the refund float at the provider, refunds waiting to be paid,
 * what sellers owe Beavent (with how long since their balance last moved), and what reconciliation could not explain.
 * Amounts are in minor units of the currency in the tag. No gauge names a business or a person.
 */
@Component
class FinanceGauges implements GaugeSource {

    record FloatRow(
            String provider,
            String market,
            String currency,
            long available,
            long minimum,
            boolean low,
            double checkedAgeSeconds) {}

    private final DSLContext system;
    private final GaugeBoard.Series floatAvailable;
    private final GaugeBoard.Series floatMinimum;
    private final GaugeBoard.Series floatLow;
    private final GaugeBoard.Series floatChecked;
    private final GaugeBoard.Series refundCount;
    private final GaugeBoard.Series refundAmount;
    private final GaugeBoard.Series refundOldest;
    private final GaugeBoard.Series receivableAmount;
    private final GaugeBoard.Series receivableSellers;
    private final GaugeBoard.Series exceptions;
    private final GaugeBoard.Series exceptionsOldest;
    private final GaugeBoard.Series statementAge;

    FinanceGauges(@SystemDb DSLContext system, GaugeBoard board) {
        this.system = system;
        String[] floatTags = {"provider", "market", "currency"};
        this.floatAvailable = board.series(
                "beavent.refund.float.available",
                "What Beavent can still pay out in refunds at the provider (minor units)",
                null,
                floatTags);
        this.floatMinimum =
                board.series("beavent.refund.float.minimum", "The float's minimum (minor units)", null, floatTags);
        this.floatLow =
                board.series("beavent.refund.float.low", "1 while the float is below its minimum", null, floatTags);
        this.floatChecked = board.series(
                "beavent.refund.float.checked.age",
                "Seconds since the float was last worked out (the payout worker does it every 5 minutes)",
                "seconds",
                floatTags);
        this.refundCount = board.series(
                "beavent.refunds.open",
                "Refunds not yet paid, by status and method",
                null,
                "status",
                "method",
                "currency");
        this.refundAmount = board.series(
                "beavent.refunds.open.amount",
                "Money in refunds not yet paid (minor units)",
                null,
                "status",
                "method",
                "currency");
        this.refundOldest = board.series(
                "beavent.refunds.open.oldest.age",
                "Age of the oldest refund not yet paid",
                "seconds",
                "status",
                "method",
                "currency");
        this.receivableAmount = board.series(
                "beavent.receivables.amount",
                "What sellers owe Beavent (minor units), by time since the balance last moved",
                null,
                "kind",
                "currency",
                "age");
        this.receivableSellers = board.series(
                "beavent.receivables.sellers",
                "Sellers that owe Beavent, by time since the balance last moved",
                null,
                "kind",
                "currency",
                "age");
        this.exceptions = board.series(
                "beavent.reconciliation.exceptions",
                "Reconciliation exceptions nobody has explained yet",
                null,
                "type");
        this.exceptionsOldest = board.series(
                "beavent.reconciliation.exceptions.oldest.age",
                "Age of the oldest unexplained reconciliation exception",
                "seconds",
                "type");
        this.statementAge = board.series(
                "beavent.reconciliation.statement.age",
                "Seconds since the last provider statement was imported",
                "seconds",
                "provider");
    }

    @Override
    public String name() {
        return "finance";
    }

    @Override
    public Duration interval() {
        return Duration.ofSeconds(60);
    }

    @Override
    public void refresh() {
        Map<List<String>, Long> available = new HashMap<>();
        Map<List<String>, Long> minimum = new HashMap<>();
        Map<List<String>, Long> low = new HashMap<>();
        Map<List<String>, Double> checked = new HashMap<>();
        for (FloatRow f : refundFloat(system)) {
            List<String> key = List.of(f.provider(), f.market(), f.currency());
            available.put(key, f.available());
            minimum.put(key, f.minimum());
            low.put(key, f.low() ? 1L : 0L);
            checked.put(key, f.checkedAgeSeconds());
        }
        floatAvailable.replace(available);
        floatMinimum.replace(minimum);
        floatLow.replace(low);
        floatChecked.replace(checked);

        Map<List<String>, Long> count = new HashMap<>();
        Map<List<String>, Long> amount = new HashMap<>();
        Map<List<String>, Double> oldest = new HashMap<>();
        openRefunds(system, count, amount, oldest);
        refundCount.replace(count);
        refundAmount.replace(amount);
        refundOldest.replace(oldest);

        Map<List<String>, Long> owed = new HashMap<>();
        Map<List<String>, Long> sellers = new HashMap<>();
        receivables(system, owed, sellers);
        receivableAmount.replace(owed);
        receivableSellers.replace(sellers);

        Map<List<String>, Long> open = new HashMap<>();
        Map<List<String>, Double> age = new HashMap<>();
        reconciliationExceptions(system, open, age);
        exceptions.replace(open);
        exceptionsOldest.replace(age);
        statementAge.replace(statementAges(system));
    }

    /** One row per provider account that has a float; empty when refunds go through the provider's balance. */
    static List<FloatRow> refundFloat(DSLContext db) {
        return db.resultQuery("""
                        SELECT a.provider_code, m.code AS market, f.currency_code, f.available_minor, f.minimum_minor, f.low,
                               extract(epoch FROM now() - f.checked_at)::float8 AS checked_age
                          FROM payments.refund_float f
                          JOIN payments.provider_accounts a ON a.id = f.provider_account_id
                          JOIN ref.markets m ON m.id = a.market_id
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch(r -> new FloatRow(
                        r.get("provider_code", String.class),
                        r.get("market", String.class),
                        r.get("currency_code", String.class).trim(),
                        r.get("available_minor", Long.class),
                        r.get("minimum_minor", Long.class),
                        r.get("low", Boolean.class),
                        r.get("checked_age", Double.class)));
    }

    /** The queue index is on (status, created_at): paid and rejected refunds are never read. */
    static void openRefunds(
            DSLContext db,
            Map<List<String>, Long> count,
            Map<List<String>, Long> amount,
            Map<List<String>, Double> oldest) {
        for (Record r : db.resultQuery("""
                        SELECT status, method, currency_code, count(*) AS n, sum(amount_minor)::bigint AS amount,
                               extract(epoch FROM now() - min(created_at))::float8 AS oldest
                          FROM payments.refunds
                         WHERE status IN ('REQUESTED', 'APPROVED', 'PROCESSING', 'FAILED')
                         GROUP BY status, method, currency_code
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            List<String> key = List.of(
                    r.get("status", String.class),
                    r.get("method", String.class),
                    r.get("currency_code", String.class).trim());
            count.put(key, r.get("n", Long.class));
            amount.put(key, r.get("amount", Long.class));
            oldest.put(key, r.get("oldest", Double.class));
        }
    }

    /**
     * Age is the time since the balance last moved (a refund funded, or a recovery received); the ledger keeps no
     * per-debt date. A debt nobody has touched for months lands in the last bucket.
     */
    static void receivables(DSLContext db, Map<List<String>, Long> owed, Map<List<String>, Long> sellers) {
        for (Record r : db.resultQuery("""
                        SELECT a.code AS kind, a.currency_code,
                               CASE WHEN b.updated_at > now() - interval '7 days' THEN '0-7d'
                                    WHEN b.updated_at > now() - interval '30 days' THEN '8-30d'
                                    WHEN b.updated_at > now() - interval '90 days' THEN '31-90d'
                                    ELSE '90d+' END AS age,
                               count(*) AS sellers, sum(b.balance_minor)::bigint AS amount
                          FROM ledger.accounts a
                          JOIN ledger.balances b ON b.account_id = a.id
                         WHERE a.code IN ('SELLER_RECEIVABLE', 'SELLER_FEES_RECEIVABLE') AND b.balance_minor > 0
                         GROUP BY 1, 2, 3
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            List<String> key = List.of(
                    r.get("kind", String.class),
                    r.get("currency_code", String.class).trim(),
                    r.get("age", String.class));
            owed.put(key, r.get("amount", Long.class));
            sellers.put(key, r.get("sellers", Long.class));
        }
    }

    /**
     * Statement lines the matcher could not place, and statements whose closing balance differs from the ledger's with
     * no accepted explanation. (A confirmed payment missing from a statement is found by the console's exceptions
     * list; working it out needs a join per statement, too heavy for a gauge.)
     */
    static void reconciliationExceptions(
            DSLContext db, Map<List<String>, Long> count, Map<List<String>, Double> oldest) {
        for (Record r : db.resultQuery("""
                        SELECT match_status AS type, count(*) AS n,
                               extract(epoch FROM now() - min(occurred_at))::float8 AS oldest
                          FROM payments.statement_lines
                         WHERE match_status IN ('UNMATCHED', 'AMOUNT_MISMATCH', 'MISSING_INTERNALLY')
                         GROUP BY match_status
                        UNION ALL
                        SELECT 'BALANCE_DIFFERENCE', count(*), extract(epoch FROM now() - min(imported_at))::float8
                          FROM payments.provider_statements
                         WHERE difference_minor IS NOT NULL AND difference_minor <> 0 AND balance_note IS NULL
                         HAVING count(*) > 0
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            List<String> key = List.of(r.get("type", String.class));
            count.put(key, r.get("n", Long.class));
            oldest.put(key, r.get("oldest", Double.class));
        }
    }

    static Map<List<String>, Double> statementAges(DSLContext db) {
        Map<List<String>, Double> out = new HashMap<>();
        for (Record r : db.resultQuery("""
                        SELECT a.provider_code, extract(epoch FROM now() - max(s.imported_at))::float8 AS age
                          FROM payments.provider_statements s
                          JOIN payments.provider_accounts a ON a.id = s.provider_account_id
                         GROUP BY a.provider_code
                        """)
                .queryTimeout(GaugeBoard.QUERY_TIMEOUT_SECONDS)
                .fetch()) {
            out.put(List.of(r.get("provider_code", String.class)), r.get("age", Double.class));
        }
        return out;
    }
}
