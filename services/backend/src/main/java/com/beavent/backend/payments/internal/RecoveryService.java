package com.beavent.backend.payments.internal;

import static com.beavent.db.ledger.Tables.ACCOUNTS;
import static com.beavent.db.ledger.Tables.BALANCES;
import static com.beavent.db.ledger.Tables.ENTRIES;
import static com.beavent.db.ledger.Tables.TRANSACTIONS;
import static com.beavent.db.payments.Tables.ORG_SETTINGS;
import static com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS;
import static com.beavent.db.payments.Tables.REFUND_FLOAT;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;
import static com.beavent.db.trust.Tables.RISK_PROFILES;

import com.beavent.backend.ledger.Ledger;
import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.ledger.Ledger.Links;
import com.beavent.backend.ledger.Ledger.Posting;
import com.beavent.backend.ledger.Postings;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.db.payments.tables.records.PaymentAttemptsRecord;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * {@link Recoveries}: the seller's debts to the platform, how a payment's split carries part of them back, the cap on
 * what the platform will fund, and the refund float (plan 5.3). Runs with the system role; callers check who may ask.
 */
@Service
class RecoveryService implements Recoveries {

    private static final Logger log = LoggerFactory.getLogger(RecoveryService.class);

    /** The attempts that may still be paid: what their split carries is not yet taken, so it is not owed twice. */
    private static final List<String> OPEN =
            List.of("CREATED", "AWAITING_CUSTOMER", "PROCESSING", "AWAITING_VERIFICATION", "UNKNOWN");

    static final int DEFAULT_CAP_BPS = 2000;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Ledger ledger;
    private final ActiveProvider providers;
    private final ProviderAccounts accounts;
    private final RecoveryProperties props;
    private final Audit audit;
    private final Outbox outbox;

    RecoveryService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Ledger ledger,
            ActiveProvider providers,
            ProviderAccounts accounts,
            RecoveryProperties props,
            Audit audit,
            Outbox outbox) {
        this.system = system;
        this.transactions = transactions;
        this.ledger = ledger;
        this.providers = providers;
        this.accounts = accounts;
        this.props = props;
        this.audit = audit;
        this.outbox = outbox;
    }

    // --- a payment's split ---------------------------------------------------------------------------------------

    /**
     * Decides, in the payment's own transaction, how much of a new split-at-source payment goes towards what the seller
     * owes: what they owe less what their other open payments already carry, at most the cap's share of what the seller
     * would be paid from this one. Recorded on the attempt, because the provider's split cannot change afterwards.
     *
     * @param shareMinor the platform's fees (with VAT) on this payment, which the split carries anyway
     * @return the recovery added to the split, usually 0
     */
    long reserve(PaymentAttemptsRecord attempt, long shareMinor) {
        UUID orgId = attempt.getOrgId();
        String currency = attempt.getCurrencyCode().trim();
        var settings = settings(orgId);
        if (settings.mode != Mode.SPLIT_TOP_UP || settings.capBps <= 0) return 0;
        // Two payments opened together must not both count the same debt.
        system.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", "recovery:" + orgId);
        long owed = owed(orgId, currency)
                - system.select(DSL.coalesce(DSL.sum(PAYMENT_ATTEMPTS.RECOVERY_MINOR), DSL.inline(0L)))
                        .from(PAYMENT_ATTEMPTS)
                        .where(PAYMENT_ATTEMPTS.ORG_ID.eq(orgId))
                        .and(PAYMENT_ATTEMPTS.CURRENCY_CODE.eq(currency))
                        .and(PAYMENT_ATTEMPTS.STATUS.in(OPEN))
                        .and(PAYMENT_ATTEMPTS.ID.ne(attempt.getId()))
                        .fetchSingle(0, Long.class);
        long sellers = attempt.getAmountMinor() - shareMinor;
        long cap = Math.min(sellers - 1, sellers * settings.capBps / 10_000);
        long recovery = Math.max(0, Math.min(owed, cap));
        if (recovery > 0) {
            system.update(PAYMENT_ATTEMPTS)
                    .set(PAYMENT_ATTEMPTS.RECOVERY_MINOR, recovery)
                    .where(PAYMENT_ATTEMPTS.ID.eq(attempt.getId()))
                    .execute();
        }
        return recovery;
    }

    /**
     * The payment arrived with its split: the extra it carried pays back the refunds the platform funded, then the fees,
     * in the same transaction as the capture. Once per attempt; what the books no longer show as owed becomes the
     * seller's money.
     */
    void captured(PaymentAttemptsRecord a, UUID orderId) {
        long received = a.getRecoveryMinor();
        if (received <= 0 || a.getProviderAccountId() == null) return;
        pay(
                a.getOrgId(),
                a.getCurrencyCode().trim(),
                Account.clearing(a.getProviderAccountId()),
                received,
                "recovery:" + a.getId(),
                "Paid back from a payment's split",
                new Links(a.getId(), null, null, orderId));
    }

    /** Posts money received from the seller against what they owe: refunds first, then fees, the rest is theirs. */
    private void pay(
            UUID orgId, String currency, Account clearing, long received, String key, String description, Links links) {
        long refunds = Math.min(
                received, Math.max(0, ledger.balance(Account.seller(Code.SELLER_RECEIVABLE, orgId), currency)));
        long fees = Math.min(
                received - refunds,
                Math.max(0, ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, orgId), currency)));
        Postings.Planned p = Postings.recovered(clearing, orgId, received, refunds, fees);
        ledger.post(new Posting(p.kind(), orgId, key, description, links, currency, p.lines()));
    }

    // --- exposure -------------------------------------------------------------------------------------------------

    /** What a seller owes the platform (refunds and fees), in a currency; never negative. */
    private long owed(UUID orgId, String currency) {
        return Math.max(0, ledger.balance(Account.seller(Code.SELLER_RECEIVABLE, orgId), currency))
                + Math.max(0, ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, orgId), currency));
    }

    /** What a seller owes for refunds the platform paid, in a currency; never negative. */
    long refundsOwed(UUID orgId, String currency) {
        return Math.max(0, ledger.balance(Account.seller(Code.SELLER_RECEIVABLE, orgId), currency));
    }

    /**
     * Refuses (and the caller's transaction rolls it back) a refund that made the seller owe more for refunds than
     * their limit allows: the platform stops lending until they have paid some back. A refund that did not add to the
     * debt is never refused.
     *
     * @param before what they owed for refunds before this one
     */
    void requireRoomAfter(UUID orgId, String currency, long before) {
        long after = refundsOwed(orgId, currency);
        long cap = cap(orgId);
        if (after > before && after > cap) {
            log.info("Refund refused for {}: would owe {} of a limit of {}", orgId, after, cap);
            throw new ApiException(
                    ProblemCode.CONSTRAINT_VIOLATION,
                    "Beavent cannot fund this refund right now: the business already owes it for refunds paid on its"
                            + " behalf. Contact Beavent support.");
        }
    }

    private long cap(UUID orgId) {
        Long set = system.select(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR)
                .from(RISK_PROFILES)
                .where(RISK_PROFILES.ORG_ID.eq(orgId))
                .fetchOne(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR);
        return set != null ? set : props.defaultExposureCapMinor();
    }

    // --- the seller's standing -------------------------------------------------------------------------------------

    private record Settings(Mode mode, int capBps) {}

    private Settings settings(UUID orgId) {
        var row = system.select(ORG_SETTINGS.RECOVERY_MODE, ORG_SETTINGS.RECOVERY_CAP_BPS)
                .from(ORG_SETTINGS)
                .where(ORG_SETTINGS.ORG_ID.eq(orgId))
                .limit(1)
                .fetchOne();
        return row == null
                ? new Settings(Mode.SPLIT_TOP_UP, DEFAULT_CAP_BPS)
                : new Settings(Mode.valueOf(row.value1()), row.value2());
    }

    @Override
    public Standing standing(UUID orgId, String currency) {
        String name = system.select(ORGANIZATIONS.DISPLAY_NAME)
                .from(ORGANIZATIONS)
                .where(ORGANIZATIONS.ID.eq(orgId))
                .fetchOne(ORGANIZATIONS.DISPLAY_NAME);
        if (name == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such business.");
        return build(
                orgId,
                name,
                currency,
                Math.max(0, ledger.balance(Account.seller(Code.SELLER_RECEIVABLE, orgId), currency)),
                Math.max(0, ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, orgId), currency)));
    }

    private Standing build(UUID orgId, String name, String currency, long refunds, long fees) {
        Settings s = settings(orgId);
        Long cap = system.select(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR)
                .from(RISK_PROFILES)
                .where(RISK_PROFILES.ORG_ID.eq(orgId))
                .fetchOne(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR);
        // Everything paid back by a split or a transfer: the credits to the two receivable accounts in recoveries.
        Long recovered = system.select(DSL.coalesce(DSL.sum(ENTRIES.AMOUNT_MINOR.neg()), DSL.inline(0L)))
                .from(ENTRIES)
                .join(TRANSACTIONS)
                .on(TRANSACTIONS.ID.eq(ENTRIES.TRANSACTION_ID))
                .join(ACCOUNTS)
                .on(ACCOUNTS.ID.eq(ENTRIES.ACCOUNT_ID))
                .where(TRANSACTIONS.KIND.eq("SELLER_RECOVERY"))
                .and(ACCOUNTS.ORG_ID.eq(orgId))
                .and(ACCOUNTS.CURRENCY_CODE.eq(currency))
                .and(ACCOUNTS.CODE.in(Code.SELLER_RECEIVABLE.name(), Code.SELLER_FEES_RECEIVABLE.name()))
                .fetchSingle(0, Long.class);
        return new Standing(
                orgId,
                name,
                currency,
                refunds,
                fees,
                recovered == null ? 0 : recovered,
                s.mode,
                s.capBps,
                cap != null ? cap : props.defaultExposureCapMinor(),
                cap != null);
    }

    @Override
    public List<Standing> owing(int limit) {
        var debt = DSL.sum(DSL.when(ACCOUNTS.CODE.eq(Code.SELLER_RECEIVABLE.name()), BALANCES.BALANCE_MINOR)
                .otherwise(0L));
        var fees = DSL.sum(DSL.when(ACCOUNTS.CODE.eq(Code.SELLER_FEES_RECEIVABLE.name()), BALANCES.BALANCE_MINOR)
                .otherwise(0L));
        var rows = system.select(ACCOUNTS.ORG_ID, ACCOUNTS.CURRENCY_CODE, ORGANIZATIONS.DISPLAY_NAME, debt, fees)
                .from(ACCOUNTS)
                .join(BALANCES)
                .on(BALANCES.ACCOUNT_ID.eq(ACCOUNTS.ID))
                .join(ORGANIZATIONS)
                .on(ORGANIZATIONS.ID.eq(ACCOUNTS.ORG_ID))
                .where(ACCOUNTS.CODE.in(Code.SELLER_RECEIVABLE.name(), Code.SELLER_FEES_RECEIVABLE.name()))
                .and(BALANCES.BALANCE_MINOR.gt(0L))
                .groupBy(ACCOUNTS.ORG_ID, ACCOUNTS.CURRENCY_CODE, ORGANIZATIONS.DISPLAY_NAME)
                .orderBy(debt.add(fees).desc())
                .limit(limit)
                .fetch();
        List<Standing> out = new ArrayList<>();
        for (var r : rows) {
            out.add(build(
                    r.get(ACCOUNTS.ORG_ID),
                    r.get(ORGANIZATIONS.DISPLAY_NAME),
                    r.get(ACCOUNTS.CURRENCY_CODE).trim(),
                    r.get(debt).longValue(),
                    r.get(fees).longValue()));
        }
        return out;
    }

    @Override
    public void configure(UUID orgId, Mode mode, int capBps, Long exposureCapMinor, UUID byUserId, String reason) {
        if (capBps < 0 || capBps > 10_000) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The share a payment can carry is 0 to 100 percent.");
        }
        if (exposureCapMinor != null && exposureCapMinor < 0) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The limit cannot be negative.");
        }
        transactions.executeWithoutResult(status -> {
            var org = system.select(ORGANIZATIONS.HOME_MARKET_ID)
                    .from(ORGANIZATIONS)
                    .where(ORGANIZATIONS.ID.eq(orgId))
                    .fetchOne();
            if (org == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such business.");
            Settings before = settings(orgId);
            Long capBefore = system.select(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR)
                    .from(RISK_PROFILES)
                    .where(RISK_PROFILES.ORG_ID.eq(orgId))
                    .fetchOne(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR);
            String collection = providers.collectionMode();
            system.insertInto(ORG_SETTINGS)
                    .set(ORG_SETTINGS.ORG_ID, orgId)
                    .set(ORG_SETTINGS.MARKET_ID, org.value1())
                    .set(ORG_SETTINGS.COLLECTION_MODE, collection)
                    .set(ORG_SETTINGS.RECOVERY_MODE, mode.name())
                    .set(ORG_SETTINGS.RECOVERY_CAP_BPS, capBps)
                    .onConflict(ORG_SETTINGS.ORG_ID, ORG_SETTINGS.MARKET_ID)
                    .doUpdate()
                    .set(ORG_SETTINGS.RECOVERY_MODE, mode.name())
                    .set(ORG_SETTINGS.RECOVERY_CAP_BPS, capBps)
                    .set(ORG_SETTINGS.UPDATED_AT, Instant.now().atOffset(ZoneOffset.UTC))
                    .execute();
            system.insertInto(RISK_PROFILES)
                    .set(RISK_PROFILES.ORG_ID, orgId)
                    .set(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR, exposureCapMinor)
                    .set(RISK_PROFILES.REVIEWED_BY, byUserId)
                    .set(RISK_PROFILES.REVIEWED_AT, Instant.now().atOffset(ZoneOffset.UTC))
                    .onConflict(RISK_PROFILES.ORG_ID)
                    .doUpdate()
                    .set(RISK_PROFILES.MAX_OUTSTANDING_RECEIVABLE_MINOR, exposureCapMinor)
                    .set(RISK_PROFILES.REVIEWED_BY, byUserId)
                    .set(RISK_PROFILES.REVIEWED_AT, Instant.now().atOffset(ZoneOffset.UTC))
                    .set(RISK_PROFILES.UPDATED_AT, Instant.now().atOffset(ZoneOffset.UTC))
                    .execute();
            Map<String, Object> was = new java.util.HashMap<>();
            was.put("mode", before.mode.name());
            was.put("capBps", before.capBps);
            was.put("exposureCapMinor", capBefore);
            Map<String, Object> now = new java.util.HashMap<>();
            now.put("mode", mode.name());
            now.put("capBps", capBps);
            now.put("exposureCapMinor", exposureCapMinor);
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    byUserId,
                    orgId,
                    "recovery.configured",
                    "payments.org_settings",
                    orgId.toString(),
                    was,
                    now,
                    reason));
        });
    }

    @Override
    public void record(UUID orgId, String currency, long amountMinor, String reference, UUID byUserId, Instant now) {
        if (amountMinor <= 0) throw new ApiException(ProblemCode.VALIDATION_FAILED, "The amount must be above zero.");
        UUID account = accounts.platformAccount(providers.code())
                .orElseThrow(() -> new ApiException(ProblemCode.PAYMENT_UNAVAILABLE));
        transactions.executeWithoutResult(status -> {
            // Under the same lock as a split, so a payment opening now and this transfer do not count one debt twice.
            system.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", "recovery:" + orgId);
            String key = "recovery-transfer:" + orgId + ":" + reference;
            if (system.fetchExists(TRANSACTIONS, TRANSACTIONS.IDEMPOTENCY_KEY.eq(key))) return; // recorded already
            long owes = owed(orgId, currency);
            if (owes <= 0) {
                throw new ApiException(ProblemCode.CONFLICT, "This business does not owe anything.");
            }
            if (amountMinor > owes) {
                throw new ApiException(ProblemCode.CONFLICT, "That is more than the business owes.");
            }
            pay(
                    orgId,
                    currency,
                    Account.clearing(account),
                    amountMinor,
                    key,
                    "Paid back by transfer: " + reference,
                    Links.NONE);
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    byUserId,
                    orgId,
                    "recovery.recorded",
                    "ledger.transaction",
                    key,
                    Map.of("owedMinor", owes),
                    Map.of("receivedMinor", amountMinor),
                    reference));
        });
    }

    @Override
    public Cover cover(UUID orgId, String currency, long neededMinor) {
        boolean split = providers.collectionMode().equals("PROVIDER_SPLIT");
        long available;
        if (split) {
            available = refundFloat().stream()
                    .filter(f -> f.currency().equals(currency))
                    .mapToLong(FloatStatus::availableMinor)
                    .max()
                    .orElse(0);
        } else {
            var held = ledger.sellerBalance(orgId, currency);
            available = held.pendingMinor() + held.availableMinor();
        }
        available = Math.max(0, available);
        return new Cover(
                split ? "PROVIDER_SPLIT" : "PLATFORM_COLLECTS", available, Math.max(0, neededMinor - available));
    }

    @Override
    public void prefund(UUID orgId, String currency, long amountMinor, String reference, UUID byUserId, Instant now) {
        if (amountMinor <= 0) throw new ApiException(ProblemCode.VALIDATION_FAILED, "The amount must be above zero.");
        UUID account = accounts.platformAccount(providers.code())
                .orElseThrow(() -> new ApiException(ProblemCode.PAYMENT_UNAVAILABLE));
        transactions.executeWithoutResult(status -> {
            system.execute("select pg_advisory_xact_lock(hashtextextended(?, 0))", "recovery:" + orgId);
            String key = "prefund:" + orgId + ":" + reference;
            if (system.fetchExists(TRANSACTIONS, TRANSACTIONS.IDEMPOTENCY_KEY.eq(key))) return; // recorded already
            pay(
                    orgId,
                    currency,
                    Account.clearing(account),
                    amountMinor,
                    key,
                    "Paid in advance for refunds: " + reference,
                    Links.NONE);
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    byUserId,
                    orgId,
                    "recovery.prefunded",
                    "ledger.transaction",
                    key,
                    null,
                    Map.of("receivedMinor", amountMinor),
                    reference));
        });
    }

    // --- the refund float ------------------------------------------------------------------------------------------

    @Override
    public List<FloatStatus> refundFloat() {
        // Only a split at source pays refunds out of the platform's own balance at the provider.
        if (!providers.collectionMode().equals("PROVIDER_SPLIT")) return List.of();
        UUID account = accounts.platformAccount(providers.code()).orElse(null);
        if (account == null) return List.of();
        var stored = system.selectFrom(REFUND_FLOAT)
                .where(REFUND_FLOAT.PROVIDER_ACCOUNT_ID.eq(account))
                .fetchOne();
        List<String> currencies = system.selectDistinct(ACCOUNTS.CURRENCY_CODE)
                .from(ACCOUNTS)
                .where(ACCOUNTS.PROVIDER_ACCOUNT_ID.eq(account))
                .and(ACCOUNTS.CODE.eq(Code.PROVIDER_CLEARING.name()))
                .fetch(r -> r.get(ACCOUNTS.CURRENCY_CODE).trim());
        List<FloatStatus> out = new ArrayList<>();
        for (String currency : currencies) {
            long holds = ledger.balance(Account.clearing(account), currency);
            long promised = -ledger.balance(Account.platform(Code.REFUNDS_PAYABLE), currency);
            long available = holds - Math.max(0, promised);
            boolean low = available < props.floatMinimumMinor();
            out.add(new FloatStatus(
                    account,
                    providers.code(),
                    currency,
                    holds,
                    Math.max(0, promised),
                    available,
                    props.floatMinimumMinor(),
                    low,
                    stored != null && stored.getLow() ? stored.getLowSince().toInstant() : null));
        }
        return out;
    }

    @Override
    public int checkFloat(Instant now) {
        int raised = 0;
        for (FloatStatus f : refundFloat()) {
            raised += transactions.execute(status -> note(f, now));
        }
        return raised;
    }

    /** Stores what the check found, and raises the alert once when the float has just fallen below its minimum. */
    private int note(FloatStatus f, Instant now) {
        var stored = system.selectFrom(REFUND_FLOAT)
                .where(REFUND_FLOAT.PROVIDER_ACCOUNT_ID.eq(f.providerAccountId()))
                .forUpdate()
                .fetchOne();
        boolean wasLow = stored != null && stored.getLow();
        var at = now.atOffset(ZoneOffset.UTC);
        system.insertInto(REFUND_FLOAT)
                .set(REFUND_FLOAT.PROVIDER_ACCOUNT_ID, f.providerAccountId())
                .set(REFUND_FLOAT.CURRENCY_CODE, f.currency())
                .set(REFUND_FLOAT.AVAILABLE_MINOR, f.availableMinor())
                .set(REFUND_FLOAT.MINIMUM_MINOR, f.minimumMinor())
                .set(REFUND_FLOAT.LOW, f.low())
                .set(REFUND_FLOAT.LOW_SINCE, f.low() ? at : null)
                .set(REFUND_FLOAT.CHECKED_AT, at)
                .onConflict(REFUND_FLOAT.PROVIDER_ACCOUNT_ID)
                .doUpdate()
                .set(REFUND_FLOAT.CURRENCY_CODE, f.currency())
                .set(REFUND_FLOAT.AVAILABLE_MINOR, f.availableMinor())
                .set(REFUND_FLOAT.MINIMUM_MINOR, f.minimumMinor())
                .set(REFUND_FLOAT.LOW, f.low())
                .set(REFUND_FLOAT.LOW_SINCE, f.low() ? (wasLow ? stored.getLowSince() : at) : null)
                .set(REFUND_FLOAT.CHECKED_AT, at)
                .execute();
        if (!f.low() || wasLow) return 0;
        log.warn(
                "The refund float at {} is low: {} available of a minimum of {} ({})",
                f.provider(),
                f.availableMinor(),
                f.minimumMinor(),
                f.currency());
        outbox.publish(new DomainEvent(
                "payments.refund_float",
                f.providerAccountId(),
                "refund_float.low",
                1,
                null,
                Map.of(
                        "providerAccountId", f.providerAccountId().toString(),
                        "provider", f.provider(),
                        "currency", f.currency(),
                        "availableMinor", f.availableMinor(),
                        "minimumMinor", f.minimumMinor())));
        return 1;
    }
}
