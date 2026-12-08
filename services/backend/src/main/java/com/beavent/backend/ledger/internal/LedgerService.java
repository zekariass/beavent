package com.beavent.backend.ledger.internal;

import static com.beavent.db.ledger.Tables.ACCOUNTS;
import static com.beavent.db.ledger.Tables.BALANCES;
import static com.beavent.db.ledger.Tables.ENTRIES;
import static com.beavent.db.ledger.Tables.TRANSACTIONS;

import com.beavent.backend.ledger.Ledger;
import com.beavent.backend.platform.SystemDb;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;

/**
 * The ledger over the system database role. Posting joins the caller's transaction; the database refuses an
 * unbalanced transaction at commit (V1_13), so a wrong posting never survives.
 */
@Component
class LedgerService implements Ledger {

    /** Which side of the books each account normally sits on, and who owns it. */
    private static final Map<Code, String> NORMAL_SIDE = Map.ofEntries(
            Map.entry(Code.PROVIDER_CLEARING, "DEBIT"),
            Map.entry(Code.SELLER_PENDING, "CREDIT"),
            Map.entry(Code.SELLER_AVAILABLE, "CREDIT"),
            Map.entry(Code.SELLER_RESERVE, "CREDIT"),
            Map.entry(Code.SELLER_FEES_RECEIVABLE, "DEBIT"),
            Map.entry(Code.PLATFORM_FEE_REVENUE, "CREDIT"),
            Map.entry(Code.PLATFORM_PROCESSING_COST, "DEBIT"),
            Map.entry(Code.PLATFORM_PROMO_EXPENSE, "DEBIT"),
            Map.entry(Code.TAX_PAYABLE, "CREDIT"),
            Map.entry(Code.PAYOUTS_IN_TRANSIT, "CREDIT"),
            Map.entry(Code.REFUNDS_PAYABLE, "CREDIT"),
            Map.entry(Code.CUSTOMER_REFUND_PAYABLE, "CREDIT"),
            Map.entry(Code.CASH_AT_SELLER, "DEBIT"),
            Map.entry(Code.SELLER_RECEIVABLE, "DEBIT"),
            Map.entry(Code.SUSPENSE, "DEBIT"));

    private final DSLContext system;

    LedgerService(@SystemDb DSLContext system) {
        this.system = system;
    }

    @Override
    public UUID post(Posting posting) {
        if (posting.lines().size() < 2) {
            throw new IllegalArgumentException("a ledger transaction has at least two lines");
        }
        long sum = posting.lines().stream().mapToLong(Line::amountMinor).sum();
        if (sum != 0) {
            throw new IllegalArgumentException(
                    "ledger transaction " + posting.idempotencyKey() + " is unbalanced by " + sum);
        }
        Links links = posting.links() == null ? Links.NONE : posting.links();
        UUID id = system.insertInto(TRANSACTIONS)
                .set(TRANSACTIONS.KIND, posting.kind())
                .set(TRANSACTIONS.ORG_ID, posting.orgId())
                .set(TRANSACTIONS.PAYMENT_ATTEMPT_ID, links.attemptId())
                .set(TRANSACTIONS.REFUND_ID, links.refundId())
                .set(TRANSACTIONS.PAYOUT_ID, links.payoutId())
                .set(TRANSACTIONS.ORDER_ID, links.orderId())
                .set(TRANSACTIONS.IDEMPOTENCY_KEY, posting.idempotencyKey())
                .set(TRANSACTIONS.DESCRIPTION, posting.description())
                .onConflict(TRANSACTIONS.IDEMPOTENCY_KEY)
                .doNothing()
                .returning(TRANSACTIONS.ID)
                .fetchOptional(TRANSACTIONS.ID)
                .orElse(null);
        if (id == null) {
            // Already posted: the same key means the same posting.
            return system.select(TRANSACTIONS.ID)
                    .from(TRANSACTIONS)
                    .where(TRANSACTIONS.IDEMPOTENCY_KEY.eq(posting.idempotencyKey()))
                    .fetchSingle(TRANSACTIONS.ID);
        }
        // The accounts first, then every entry in one statement: an entry updates its account's balance row, and some
        // of those rows (the provider's clearing account, the platform's revenue) are shared by every payment, so they
        // are locked by the last statement of the posting rather than by the first of a dozen.
        List<UUID> accounts = accounts(posting.lines(), posting.currency());
        var entries = system.insertInto(
                ENTRIES, ENTRIES.TRANSACTION_ID, ENTRIES.ACCOUNT_ID, ENTRIES.AMOUNT_MINOR, ENTRIES.CURRENCY_CODE);
        for (int i = 0; i < posting.lines().size(); i++) {
            entries = entries.values(id, accounts.get(i), posting.lines().get(i).amountMinor(), posting.currency());
        }
        entries.execute();
        return id;
    }

    /** The ids of the lines' accounts, in the lines' order; those used for the first time are created. */
    private List<UUID> accounts(List<Line> lines, String currency) {
        var create = system.insertInto(
                ACCOUNTS,
                ACCOUNTS.OWNER_TYPE,
                ACCOUNTS.ORG_ID,
                ACCOUNTS.PROVIDER_ACCOUNT_ID,
                ACCOUNTS.CODE,
                ACCOUNTS.CURRENCY_CODE,
                ACCOUNTS.NORMAL_SIDE);
        Condition wanted = DSL.falseCondition();
        for (Line line : lines) {
            Account a = line.account();
            create = create.values(
                    ownerOf(a), a.orgId(), a.providerAccountId(), a.code().name(), currency, NORMAL_SIDE.get(a.code()));
            wanted = wanted.or(ACCOUNTS.OWNER_TYPE
                    .eq(ownerOf(a))
                    .and(a.orgId() == null ? ACCOUNTS.ORG_ID.isNull() : ACCOUNTS.ORG_ID.eq(a.orgId()))
                    .and(
                            a.providerAccountId() == null
                                    ? ACCOUNTS.PROVIDER_ACCOUNT_ID.isNull()
                                    : ACCOUNTS.PROVIDER_ACCOUNT_ID.eq(a.providerAccountId()))
                    .and(ACCOUNTS.CODE.eq(a.code().name())));
        }
        create.onConflictDoNothing().execute();
        Map<List<Object>, UUID> ids = new HashMap<>();
        system.select(ACCOUNTS.ID, ACCOUNTS.OWNER_TYPE, ACCOUNTS.ORG_ID, ACCOUNTS.PROVIDER_ACCOUNT_ID, ACCOUNTS.CODE)
                .from(ACCOUNTS)
                .where(ACCOUNTS.CURRENCY_CODE.eq(currency))
                .and(wanted)
                .forEach(r -> ids.put(Arrays.asList(r.value2(), r.value3(), r.value4(), r.value5()), r.value1()));
        List<UUID> result = new ArrayList<>(lines.size());
        for (Line line : lines) {
            Account a = line.account();
            UUID id = ids.get(Arrays.asList(
                    ownerOf(a), a.orgId(), a.providerAccountId(), a.code().name()));
            if (id == null) throw new IllegalStateException("No ledger account " + a + " in " + currency);
            result.add(id);
        }
        return result;
    }

    private static String ownerOf(Account a) {
        return a.orgId() != null ? "ORGANIZATION" : a.providerAccountId() != null ? "PROVIDER_ACCOUNT" : "PLATFORM";
    }

    @Override
    public long balance(Account a, String currency) {
        Long balance = system.select(BALANCES.BALANCE_MINOR)
                .from(BALANCES)
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(BALANCES.ACCOUNT_ID))
                .where(ACCOUNTS.CODE.eq(a.code().name()))
                .and(ACCOUNTS.CURRENCY_CODE.eq(currency))
                .and(a.orgId() == null ? ACCOUNTS.ORG_ID.isNull() : ACCOUNTS.ORG_ID.eq(a.orgId()))
                .and(
                        a.providerAccountId() == null
                                ? ACCOUNTS.PROVIDER_ACCOUNT_ID.isNull()
                                : ACCOUNTS.PROVIDER_ACCOUNT_ID.eq(a.providerAccountId()))
                .fetchOne(BALANCES.BALANCE_MINOR);
        return balance == null ? 0 : balance;
    }

    @Override
    public SellerBalance sellerBalance(UUID orgId, String currency) {
        return new SellerBalance(
                -balance(Account.seller(Code.SELLER_PENDING, orgId), currency),
                -balance(Account.seller(Code.SELLER_AVAILABLE, orgId), currency),
                -balance(Account.seller(Code.SELLER_RESERVE, orgId), currency));
    }

    @Override
    public List<StatementLine> statement(UUID orgId, String currency, UUID before, int limit) {
        var net = DSL.sum(ENTRIES.AMOUNT_MINOR);
        return system.select(
                        TRANSACTIONS.ID,
                        TRANSACTIONS.OCCURRED_AT,
                        TRANSACTIONS.KIND,
                        TRANSACTIONS.DESCRIPTION,
                        TRANSACTIONS.ORDER_ID,
                        net)
                .from(TRANSACTIONS)
                .join(ENTRIES)
                .on(ENTRIES.TRANSACTION_ID.eq(TRANSACTIONS.ID))
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(ENTRIES.ACCOUNT_ID))
                .where(ACCOUNTS.ORG_ID.eq(orgId))
                .and(ACCOUNTS.CURRENCY_CODE.eq(currency))
                .and(ACCOUNTS.CODE.in(
                        Code.SELLER_PENDING.name(), Code.SELLER_AVAILABLE.name(), Code.SELLER_RESERVE.name()))
                .and(before == null ? DSL.noCondition() : TRANSACTIONS.ID.lt(before))
                .groupBy(
                        TRANSACTIONS.ID,
                        TRANSACTIONS.OCCURRED_AT,
                        TRANSACTIONS.KIND,
                        TRANSACTIONS.DESCRIPTION,
                        TRANSACTIONS.ORDER_ID)
                .having(net.ne(java.math.BigDecimal.ZERO))
                .orderBy(TRANSACTIONS.ID.desc())
                .limit(limit)
                .fetch(r -> new StatementLine(
                        r.get(TRANSACTIONS.ID),
                        r.get(TRANSACTIONS.OCCURRED_AT).toInstant(),
                        r.get(TRANSACTIONS.KIND),
                        r.get(TRANSACTIONS.DESCRIPTION),
                        -r.get(net).longValueExact(),
                        r.get(TRANSACTIONS.ORDER_ID)));
    }
}
