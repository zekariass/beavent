package com.beavent.backend.payments.internal;

import static com.beavent.db.ledger.Tables.SCHEDULED_RELEASES;
import static com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS;
import static com.beavent.db.payments.Tables.PAYMENT_INTENTS;
import static com.beavent.db.payments.Tables.PROVIDER_ACCOUNTS;
import static com.beavent.db.payments.Tables.REFUNDS;

import com.beavent.backend.ledger.Ledger;
import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.ledger.Ledger.Line;
import com.beavent.backend.ledger.Ledger.Links;
import com.beavent.backend.ledger.Ledger.Posting;
import com.beavent.backend.ledger.Postings;
import com.beavent.backend.payments.PaymentFulfilment;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.payments.StoredValue;
import com.beavent.backend.payments.internal.provider.PaymentProviderAdapter;
import com.beavent.backend.payments.internal.provider.ProviderException;
import com.beavent.backend.payments.internal.provider.RefundRequest;
import com.beavent.backend.payments.internal.provider.RefundResult;
import com.beavent.backend.payments.internal.provider.StatusResult;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.MoneyMath;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.db.payments.tables.records.PaymentAttemptsRecord;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Settles orders that fell through and pays their refunds (plan 3.6). The terms come from the module that sold the
 * order ({@link PaymentFulfilment#settlement}); this class turns them into refund rows, ledger postings and a seller
 * balance that follows: the part refunded comes out of what the business is owed (waiting for release, or already
 * available), less the platform's fees on that part, which are given back. Refunds start {@code APPROVED}: they follow
 * from the terms the customer saw, so nobody has to approve them.
 */
@Component
class RefundService implements Refunds {

    private static final Logger log = LoggerFactory.getLogger(RefundService.class);
    private static final Set<String> VISIBLE = Set.of("REQUESTED", "APPROVED", "PROCESSING", "FAILED", "SUCCEEDED");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Ledger ledger;
    private final Captures captures;
    private final List<PaymentFulfilment> fulfilments;
    private final ActiveProvider providers;
    private final Outbox outbox;
    private final List<StoredValue> storedValues;
    private final RecoveryService recoveries;

    RefundService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Ledger ledger,
            Captures captures,
            List<PaymentFulfilment> fulfilments,
            ActiveProvider providers,
            Outbox outbox,
            List<StoredValue> storedValues,
            RecoveryService recoveries) {
        this.system = system;
        this.transactions = transactions;
        this.ledger = ledger;
        this.captures = captures;
        this.fulfilments = fulfilments;
        this.providers = providers;
        this.outbox = outbox;
        this.storedValues = storedValues;
        this.recoveries = recoveries;
    }

    // --- settling an order -----------------------------------------------------------------------------------------

    @Override
    public void settleOrder(UUID orgId, UUID orderId, Instant now) {
        transactions.executeWithoutResult(status -> {
            var intents = system.selectFrom(PAYMENT_INTENTS)
                    .where(PAYMENT_INTENTS.ORG_ID.eq(orgId), PAYMENT_INTENTS.ORDER_ID.eq(orderId))
                    .and(PAYMENT_INTENTS.STATUS.eq("SUCCEEDED"))
                    .and(PAYMENT_INTENTS.CAPTURED_MINOR.gt(0L))
                    .orderBy(PAYMENT_INTENTS.CREATED_AT)
                    .forUpdate()
                    .fetch();
            if (intents.isEmpty()) return;
            long paid = intents.stream().mapToLong(i -> i.getCapturedMinor()).sum();
            PaymentFulfilment.Settlement terms = null;
            for (PaymentFulfilment f : fulfilments) {
                terms = f.settlement(orgId, orderId, paid, now);
                if (terms != null) break;
            }
            if (terms == null) return;
            long keepLeft = terms.retainMinor();
            for (var intent : intents) {
                long captured = intent.getCapturedMinor();
                long keep = Math.min(captured, keepLeft);
                keepLeft -= keep;
                if (captured - keep > 0) refundIntent(intent, captured - keep, terms, now);
            }
            // What the business keeps is released like any sale, without waiting for a visit that did not happen.
            system.update(SCHEDULED_RELEASES)
                    .set(SCHEDULED_RELEASES.SETTLED, true)
                    .set(SCHEDULED_RELEASES.STATUS, "SCHEDULED")
                    .where(SCHEDULED_RELEASES.ORG_ID.eq(orgId), SCHEDULED_RELEASES.ORDER_ID.eq(orderId))
                    .and(SCHEDULED_RELEASES.STATUS.in("SCHEDULED", "ON_HOLD"))
                    .execute();
        });
    }

    private void refundIntent(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            long refundMinor,
            PaymentFulfilment.Settlement terms,
            Instant now) {
        PaymentAttemptsRecord attempt = system.selectFrom(PAYMENT_ATTEMPTS)
                .where(PAYMENT_ATTEMPTS.INTENT_ID.eq(intent.getId()), PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                .limit(1)
                .fetchOne();
        if (attempt == null) return;
        // The cap trigger runs before a conflict is noticed, so a repeat is recognised here, and so is a payment that
        // was already refunded another way (a duplicate or late payment).
        if (system.fetchExists(REFUNDS, REFUNDS.IDEMPOTENCY_KEY.eq("cancel:" + intent.getId()))) return;
        // Some of the payment may already be back (a duplicate or late payment, or a refund the business made, plan
        // 5.1):
        // only what is left can follow the terms.
        refundMinor = Math.min(refundMinor, intent.getCapturedMinor() - committed(intent.getId()));
        if (refundMinor <= 0) return;
        if (attempt.getMethodCode().equals("GIFT_CARD")
                || attempt.getMethodCode().equals("STORE_CREDIT")) {
            refundInternal(intent, attempt, refundMinor, cause(terms, intent), now);
            return;
        }
        if ("BALANCE".equals(terms.refundTo())
                && !storedValues.isEmpty()
                && intent.getPayerCustomerId() != null
                && !captures.splitAtSource(attempt)) {
            refundToBalance(intent, attempt, refundMinor, cause(terms, intent), now);
            return;
        }
        refundOnline(intent, attempt, refundMinor, cause(terms, intent), now);
    }

    /** A refund of an online payment: started through the provider's API, else paid by hand from the finance queue. */
    private UUID refundOnline(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            long refundMinor,
            Cause cause,
            Instant now) {
        boolean byApi =
                adapterOf(attempt).map(PaymentProviderAdapter::canRefundByApi).orElse(false);
        UUID refundId = system.insertInto(REFUNDS)
                .set(REFUNDS.ORG_ID, intent.getOrgId())
                .set(REFUNDS.INTENT_ID, intent.getId())
                .set(REFUNDS.ATTEMPT_ID, attempt.getId())
                .set(REFUNDS.ORDER_ID, intent.getOrderId())
                .set(REFUNDS.AMOUNT_MINOR, refundMinor)
                .set(REFUNDS.CURRENCY_CODE, attempt.getCurrencyCode().trim())
                .set(REFUNDS.REASON, cause.reason())
                .set(REFUNDS.METHOD, byApi ? "ORIGINAL_METHOD" : "MANUAL_BANK_TRANSFER")
                .set(REFUNDS.STATUS, "APPROVED")
                .set(REFUNDS.REQUESTED_BY, cause.requestedBy())
                .set(REFUNDS.REQUESTER_USER_ID, cause.byUserId())
                .set(REFUNDS.DECIDED_AT, now.atOffset(ZoneOffset.UTC))
                .set(REFUNDS.DECISION_NOTE, cause.note())
                .set(REFUNDS.IDEMPOTENCY_KEY, cause.key())
                .onConflictDoNothing()
                .returning(REFUNDS.ID)
                .fetchOptional(REFUNDS.ID)
                .orElse(null);
        if (refundId == null) return null; // already refunded for this payment
        postInitiated(intent, attempt, refundId, refundMinor);
        outbox.publish(new DomainEvent(
                "payments.refund",
                refundId,
                "refund.approved",
                1,
                intent.getOrgId(),
                Map.of(
                        "refundId",
                        refundId.toString(),
                        "orderId",
                        intent.getOrderId() == null ? "" : intent.getOrderId().toString(),
                        "amountMinor",
                        refundMinor,
                        "currency",
                        attempt.getCurrencyCode().trim())));
        return refundId;
    }

    /** Why a refund is made, who asked, the note kept with it and its idempotency key. */
    private record Cause(String reason, String requestedBy, String note, String key, UUID byUserId) {}

    private static Cause cause(
            PaymentFulfilment.Settlement terms, com.beavent.db.payments.tables.records.PaymentIntentsRecord intent) {
        return new Cause(
                terms.reason(),
                terms.requestedBy(),
                "Under the booking's cancellation terms",
                "cancel:" + intent.getId(),
                null);
    }

    /** What fraction of a refund is the platform's fees on it (rounded, split into fee and VAT). */
    private long[] feesOn(com.beavent.db.payments.tables.records.PaymentIntentsRecord intent, long refundMinor) {
        long captured = intent.getCapturedMinor();
        PlatformShare share = intent.getOrderId() == null
                ? PlatformShare.NONE
                : PlatformShare.of(system, intent.getOrderId(), captured);
        long reversed = share.totalMinor() == 0
                ? 0
                : MoneyMath.allocate(refundMinor, new long[] {share.totalMinor(), captured - share.totalMinor()})[0];
        long vat = reversed == 0 ? 0 : MoneyMath.allocate(reversed, new long[] {share.vatMinor(), share.feeMinor()})[0];
        return new long[] {reversed - vat, vat};
    }

    private UUID insertDoneRefund(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            long refundMinor,
            Cause cause,
            String method,
            Instant now,
            UUID cashSessionId) {
        return system.insertInto(REFUNDS)
                .set(REFUNDS.ORG_ID, intent.getOrgId())
                .set(REFUNDS.INTENT_ID, intent.getId())
                .set(REFUNDS.ATTEMPT_ID, attempt.getId())
                .set(REFUNDS.ORDER_ID, intent.getOrderId())
                .set(REFUNDS.AMOUNT_MINOR, refundMinor)
                .set(REFUNDS.CURRENCY_CODE, attempt.getCurrencyCode().trim())
                .set(REFUNDS.REASON, cause.reason())
                .set(REFUNDS.METHOD, method)
                .set(REFUNDS.STATUS, "SUCCEEDED")
                .set(REFUNDS.REQUESTED_BY, cause.requestedBy())
                .set(REFUNDS.REQUESTER_USER_ID, cause.byUserId())
                .set(REFUNDS.DECIDED_AT, now.atOffset(ZoneOffset.UTC))
                .set(REFUNDS.SUCCEEDED_AT, now.atOffset(ZoneOffset.UTC))
                .set(REFUNDS.CASH_SESSION_ID, cashSessionId)
                .set(REFUNDS.DECISION_NOTE, cause.note())
                .set(REFUNDS.IDEMPOTENCY_KEY, cause.key())
                .returning(REFUNDS.ID)
                .fetchSingle(REFUNDS.ID);
    }

    /** A gift card or balance that paid for part of an order gives back what it spent; the fees on it go back too. */
    private void refundInternal(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            long refundMinor,
            Cause cause,
            Instant now) {
        boolean card = attempt.getMethodCode().equals("GIFT_CARD");
        UUID refundId =
                insertDoneRefund(intent, attempt, refundMinor, cause, card ? "GIFT_CARD" : "STORE_CREDIT", now, null);
        StoredValue values = storedValues.getFirst();
        if (card) {
            values.restoreGiftCard(
                    intent.getOrgId(), attempt.getGiftCardId(), refundMinor, intent.getOrderId(), attempt.getId());
        } else {
            values.restoreBalance(
                    intent.getOrgId(),
                    intent.getPayerCustomerId(),
                    attempt.getCurrencyCode().trim(),
                    refundMinor,
                    intent.getOrderId(),
                    attempt.getId(),
                    refundId);
        }
        if (atVenue(intent)) {
            postVenueFeesBack(intent.getOrgId(), intent.getOrderId(), refundMinor, attempt, refundId);
            publishCredited(intent, attempt, refundId, refundMinor);
            return;
        }
        long[] fees = feesOn(intent, refundMinor);
        if (fees[0] + fees[1] > 0) {
            Postings.Planned p = Postings.tenderFeeReturned(intent.getOrgId(), fees[0], fees[1]);
            ledger.post(new Posting(
                    p.kind(),
                    intent.getOrgId(),
                    "refund-feesback:" + refundId,
                    "Fees given back on a gift card or balance",
                    new Links(attempt.getId(), refundId, null, intent.getOrderId()),
                    attempt.getCurrencyCode().trim(),
                    p.lines()));
        }
        outbox.publish(new DomainEvent(
                "payments.refund",
                refundId,
                "refund.credited",
                1,
                intent.getOrgId(),
                Map.of(
                        "refundId",
                        refundId.toString(),
                        "orderId",
                        intent.getOrderId() == null ? "" : intent.getOrderId().toString(),
                        "amountMinor",
                        refundMinor,
                        "currency",
                        attempt.getCurrencyCode().trim())));
    }

    /**
     * The customer chose to keep a refund as credit with the business: it goes to their balance at once. The business
     * keeps the money (it now owes the customer that credit), and the platform's fees on it are given back, so they are
     * charged only when the credit is spent.
     */
    private void refundToBalance(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            long refundMinor,
            Cause cause,
            Instant now) {
        refundToBalance(intent, attempt, refundMinor, cause, intent.getPayerCustomerId(), now);
    }

    private void refundToBalance(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            long refundMinor,
            Cause cause,
            UUID customerId,
            Instant now) {
        UUID refundId = insertDoneRefund(intent, attempt, refundMinor, cause, "STORE_CREDIT", now, null);
        String currency = attempt.getCurrencyCode().trim();
        storedValues
                .getFirst()
                .creditBalance(
                        intent.getOrgId(),
                        customerId,
                        currency,
                        refundMinor,
                        intent.getOrderId(),
                        attempt.getId(),
                        refundId);
        long[] fees = feesOn(intent, refundMinor);
        long back = fees[0] + fees[1];
        if (back > 0) {
            // The fees come back into what the business is owed: still waiting for release, or already available.
            boolean waiting = intent.getOrderId() != null
                    && system.update(SCHEDULED_RELEASES)
                                    .set(SCHEDULED_RELEASES.AMOUNT_MINOR, SCHEDULED_RELEASES.AMOUNT_MINOR.plus(back))
                                    .set(SCHEDULED_RELEASES.SETTLED, true)
                                    .where(SCHEDULED_RELEASES.ORG_ID.eq(intent.getOrgId()))
                                    .and(SCHEDULED_RELEASES.ORDER_ID.eq(intent.getOrderId()))
                                    .and(SCHEDULED_RELEASES.STATUS.eq("SCHEDULED"))
                                    .execute()
                            > 0;
            java.util.List<Line> lines = new ArrayList<>();
            if (fees[0] > 0) lines.add(new Line(Account.platform(Code.PLATFORM_FEE_REVENUE), fees[0]));
            if (fees[1] > 0) lines.add(new Line(Account.platform(Code.TAX_PAYABLE), fees[1]));
            lines.add(new Line(
                    Account.seller(waiting ? Code.SELLER_PENDING : Code.SELLER_AVAILABLE, intent.getOrgId()), -back));
            ledger.post(new Posting(
                    "ADJUSTMENT",
                    intent.getOrgId(),
                    "refund-credit:" + refundId,
                    "Refund kept as credit with the business",
                    new Links(attempt.getId(), refundId, null, intent.getOrderId()),
                    currency,
                    lines));
        }
        outbox.publish(new DomainEvent(
                "payments.refund",
                refundId,
                "refund.credited",
                1,
                intent.getOrgId(),
                Map.of(
                        "refundId",
                        refundId.toString(),
                        "orderId",
                        intent.getOrderId() == null ? "" : intent.getOrderId().toString(),
                        "amountMinor",
                        refundMinor,
                        "currency",
                        currency)));
    }

    /**
     * The refund comes out of what the business is owed: first what still waits for release, then what is already
     * available (which can go below zero and is then recovered from the next payouts). The platform's fees on the
     * refunded part are given back. With a split at source the business was paid by the provider: the platform funds
     * the refund and the business owes it.
     */
    private void postInitiated(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            UUID refundId,
            long refundMinor) {
        UUID orgId = intent.getOrgId();
        String currency = attempt.getCurrencyCode().trim();
        long captured = intent.getCapturedMinor();
        PlatformShare share = intent.getOrderId() == null
                ? PlatformShare.NONE
                : PlatformShare.of(system, intent.getOrderId(), captured);
        long reversed = share.totalMinor() == 0
                ? 0
                : MoneyMath.allocate(refundMinor, new long[] {share.totalMinor(), captured - share.totalMinor()})[0];
        long reversedVat =
                reversed == 0 ? 0 : MoneyMath.allocate(reversed, new long[] {share.vatMinor(), share.feeMinor()})[0];
        long reversedFee = reversed - reversedVat;
        long sellerPart = refundMinor - reversed;

        boolean split = captures.splitAtSource(attempt);
        long fromPending = 0;
        long fromAvailable = 0;
        if (sellerPart > 0 && !split) {
            fromPending = reduceUnreleased(orgId, intent.getOrderId(), sellerPart);
            fromAvailable = sellerPart - fromPending;
        }
        List<Line> lines = new ArrayList<>();
        if (split) {
            if (sellerPart > 0) lines.add(new Line(Account.seller(Code.SELLER_RECEIVABLE, orgId), sellerPart));
        } else {
            if (fromPending > 0) lines.add(new Line(Account.seller(Code.SELLER_PENDING, orgId), fromPending));
            if (fromAvailable > 0) lines.add(new Line(Account.seller(Code.SELLER_AVAILABLE, orgId), fromAvailable));
        }
        if (reversedFee > 0) lines.add(new Line(Account.platform(Code.PLATFORM_FEE_REVENUE), reversedFee));
        if (reversedVat > 0) lines.add(new Line(Account.platform(Code.TAX_PAYABLE), reversedVat));
        lines.add(new Line(Account.platform(Code.REFUNDS_PAYABLE), -refundMinor));
        ledger.post(new Posting(
                "REFUND_INITIATED",
                orgId,
                "refund-initiated:" + refundId,
                "Refund to the customer",
                new Links(attempt.getId(), refundId, null, intent.getOrderId()),
                currency,
                lines));
    }

    /**
     * Takes {@code amount} off the order's money that waits for release, oldest first; a release emptied this way is
     * cancelled. Returns how much was taken (less than {@code amount} when part was already released).
     */
    private long reduceUnreleased(UUID orgId, UUID orderId, long amount) {
        if (orderId == null) return 0;
        long left = amount;
        var rows = system.selectFrom(SCHEDULED_RELEASES)
                .where(SCHEDULED_RELEASES.ORG_ID.eq(orgId), SCHEDULED_RELEASES.ORDER_ID.eq(orderId))
                .and(SCHEDULED_RELEASES.STATUS.in("SCHEDULED", "ON_HOLD"))
                .orderBy(SCHEDULED_RELEASES.CREATED_AT)
                .forUpdate()
                .fetch();
        for (var row : rows) {
            if (left == 0) break;
            long take = Math.min(row.getAmountMinor(), left);
            left -= take;
            long remaining = row.getAmountMinor() - take;
            var update = system.update(SCHEDULED_RELEASES).set(SCHEDULED_RELEASES.SETTLED, true);
            if (remaining > 0) {
                update.set(SCHEDULED_RELEASES.AMOUNT_MINOR, remaining).set(SCHEDULED_RELEASES.STATUS, "SCHEDULED");
            } else {
                update.set(SCHEDULED_RELEASES.STATUS, "CANCELLED"); // the amount stays: it must be above zero
            }
            update.where(SCHEDULED_RELEASES.ID.eq(row.getId())).execute();
        }
        return amount - left;
    }

    @Override
    public int sweep(Instant now) {
        var held = system.selectDistinct(SCHEDULED_RELEASES.ORG_ID, SCHEDULED_RELEASES.ORDER_ID)
                .from(SCHEDULED_RELEASES)
                .where(SCHEDULED_RELEASES.STATUS.eq("ON_HOLD"), SCHEDULED_RELEASES.SETTLED.isFalse())
                .and(SCHEDULED_RELEASES.ORDER_ID.isNotNull())
                .limit(50)
                .fetch();
        int done = 0;
        for (var r : held) {
            try {
                settleOrder(r.value1(), r.value2(), now);
                done++;
            } catch (RuntimeException e) {
                log.warn("Settling order {} failed; it is tried again at the next run", r.value2(), e);
            }
        }
        return done;
    }

    // --- paying -----------------------------------------------------------------------------------------------------

    @Override
    public void approve(UUID refundId, UUID by, String note) {
        transactions.executeWithoutResult(status -> {
            var r = lock(refundId);
            if (!r.getStatus().equals("REQUESTED")) {
                throw new ApiException(ProblemCode.CONFLICT, "This refund is not waiting for approval.");
            }
            system.update(REFUNDS)
                    .set(REFUNDS.STATUS, "APPROVED")
                    .set(REFUNDS.DECIDED_BY, by)
                    .set(REFUNDS.DECIDED_AT, OffsetDateTime.now(ZoneOffset.UTC))
                    .set(REFUNDS.DECISION_NOTE, note)
                    .set(REFUNDS.UPDATED_AT, OffsetDateTime.now(ZoneOffset.UTC))
                    .where(REFUNDS.ID.eq(refundId))
                    .execute();
        });
    }

    @Override
    public void markPaid(UUID refundId, UUID by, String reference, String note) {
        transactions.executeWithoutResult(status -> {
            var r = lock(refundId);
            if (!Set.of("APPROVED", "PROCESSING", "FAILED").contains(r.getStatus())) {
                throw new ApiException(ProblemCode.CONFLICT, "This refund cannot be marked paid now.");
            }
            if (by != null
                    && r.getMethod().equals("ORIGINAL_METHOD")
                    && !r.getStatus().equals("FAILED")) {
                // The provider is paying it: paying it by hand as well would refund twice.
                throw new ApiException(ProblemCode.CONFLICT, "This refund is being paid through the provider.");
            }
            OffsetDateTime at = OffsetDateTime.now(ZoneOffset.UTC);
            system.update(REFUNDS)
                    .set(REFUNDS.STATUS, "SUCCEEDED")
                    .set(REFUNDS.SUCCEEDED_AT, at)
                    .set(REFUNDS.PROVIDER_REFERENCE, reference)
                    .set(REFUNDS.FAILURE_MESSAGE, (String) null)
                    .set(REFUNDS.DECIDED_BY, by)
                    .set(REFUNDS.DECISION_NOTE, note)
                    .set(REFUNDS.UPDATED_AT, at)
                    .where(REFUNDS.ID.eq(refundId))
                    .execute();
            UUID providerAccount = system.select(PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID)
                    .from(PAYMENT_ATTEMPTS)
                    .where(PAYMENT_ATTEMPTS.ID.eq(r.getAttemptId()))
                    .fetchSingle(PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID);
            String currency = r.getCurrencyCode().trim();
            ledger.post(new Posting(
                    "REFUND_SETTLED",
                    r.getOrgId(),
                    "refund-settled:" + refundId,
                    "Refund paid",
                    new Links(r.getAttemptId(), refundId, null, r.getOrderId()),
                    currency,
                    List.of(
                            new Line(Account.platform(Code.REFUNDS_PAYABLE), r.getAmountMinor()),
                            new Line(Account.clearing(providerAccount), -r.getAmountMinor()))));
            outbox.publish(new DomainEvent(
                    "payments.refund",
                    refundId,
                    "refund.succeeded",
                    1,
                    r.getOrgId(),
                    Map.of(
                            "refundId",
                            refundId.toString(),
                            "orderId",
                            r.getOrderId() == null ? "" : r.getOrderId().toString(),
                            "amountMinor",
                            r.getAmountMinor(),
                            "currency",
                            currency)));
        });
    }

    private com.beavent.db.payments.tables.records.RefundsRecord lock(UUID refundId) {
        var r = system.selectFrom(REFUNDS)
                .where(REFUNDS.ID.eq(refundId))
                .forUpdate()
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND);
        return r;
    }

    // --- through the provider's API (Chapa)
    // ----------------------------------------------------------------------------

    @Override
    public int processApiRefunds(Instant now) {
        int moved = 0;
        List<UUID> start = system.select(REFUNDS.ID)
                .from(REFUNDS)
                .where(REFUNDS.STATUS.eq("APPROVED"), REFUNDS.METHOD.eq("ORIGINAL_METHOD"))
                .orderBy(REFUNDS.CREATED_AT)
                .limit(20)
                .fetch(REFUNDS.ID);
        for (UUID id : start) {
            try {
                if (startThroughApi(id)) moved++;
            } catch (RuntimeException e) {
                log.warn("Starting refund {} failed; it is tried again at the next run", id, e);
            }
        }
        List<UUID> following = system.select(REFUNDS.ID)
                .from(REFUNDS)
                .where(REFUNDS.STATUS.eq("PROCESSING"), REFUNDS.PROVIDER_REFERENCE.isNotNull())
                .orderBy(REFUNDS.UPDATED_AT)
                .limit(20)
                .fetch(REFUNDS.ID);
        for (UUID id : following) {
            try {
                if (followThroughApi(id)) moved++;
            } catch (RuntimeException e) {
                log.warn("Following refund {} failed; it is tried again at the next run", id, e);
            }
        }
        return moved;
    }

    private boolean startThroughApi(UUID refundId) {
        // Claim it first, so a second run does not ask the provider again; the call itself is outside a transaction.
        Boolean claimed = transactions.execute(status -> system.update(REFUNDS)
                        .set(REFUNDS.STATUS, "PROCESSING")
                        .set(REFUNDS.UPDATED_AT, OffsetDateTime.now(ZoneOffset.UTC))
                        .where(REFUNDS.ID.eq(refundId), REFUNDS.STATUS.eq("APPROVED"))
                        .execute()
                == 1);
        if (!Boolean.TRUE.equals(claimed)) return false;
        var r = system.selectFrom(REFUNDS).where(REFUNDS.ID.eq(refundId)).fetchSingle();
        PaymentAttemptsRecord attempt = system.selectFrom(PAYMENT_ATTEMPTS)
                .where(PAYMENT_ATTEMPTS.ID.eq(r.getAttemptId()))
                .fetchSingle();
        var adapter = adapterOf(attempt).orElse(null);
        try {
            if (adapter == null || !adapter.canRefundByApi())
                throw new ProviderException(
                        com.beavent.backend.payments.internal.provider.FailureCode.UNKNOWN_ERROR,
                        "No refund API",
                        false);
            RefundResult result = adapter.refund(new RefundRequest(
                    attempt.getId().toString(), refundId.toString(), r.getAmountMinor(), r.getReason()));
            system.update(REFUNDS)
                    .set(REFUNDS.PROVIDER_REFERENCE, result.providerReference())
                    .where(REFUNDS.ID.eq(refundId))
                    .execute();
        } catch (ProviderException e) {
            // Finance can still pay it by hand from the queue.
            system.update(REFUNDS)
                    .set(REFUNDS.STATUS, "FAILED")
                    .set(REFUNDS.FAILURE_MESSAGE, e.getMessage())
                    .set(REFUNDS.UPDATED_AT, OffsetDateTime.now(ZoneOffset.UTC))
                    .where(REFUNDS.ID.eq(refundId))
                    .execute();
        }
        return true;
    }

    private boolean followThroughApi(UUID refundId) {
        var r = system.selectFrom(REFUNDS).where(REFUNDS.ID.eq(refundId)).fetchSingle();
        PaymentAttemptsRecord attempt = system.selectFrom(PAYMENT_ATTEMPTS)
                .where(PAYMENT_ATTEMPTS.ID.eq(r.getAttemptId()))
                .fetchSingle();
        var adapter = adapterOf(attempt).orElse(null);
        if (adapter == null || !adapter.canRefundByApi()) return false;
        StatusResult answer;
        try {
            answer = adapter.queryRefund(r.getProviderReference());
        } catch (ProviderException e) {
            return false; // the provider cannot be reached: look again next time
        }
        switch (answer.status()) {
            case SUCCEEDED -> {
                markPaid(refundId, null, r.getProviderReference(), "Paid through the provider");
                return true;
            }
            case FAILED, CANCELLED, EXPIRED -> {
                transactions.executeWithoutResult(status -> system.update(REFUNDS)
                        .set(REFUNDS.STATUS, "FAILED")
                        .set(REFUNDS.FAILURE_MESSAGE, "The provider could not refund it")
                        .set(REFUNDS.UPDATED_AT, OffsetDateTime.now(ZoneOffset.UTC))
                        .where(REFUNDS.ID.eq(refundId), REFUNDS.STATUS.eq("PROCESSING"))
                        .execute());
                return true;
            }
            default -> {
                return false;
            }
        }
    }

    private java.util.Optional<PaymentProviderAdapter> adapterOf(PaymentAttemptsRecord attempt) {
        String code = system.select(PROVIDER_ACCOUNTS.PROVIDER_CODE)
                .from(PROVIDER_ACCOUNTS)
                .where(PROVIDER_ACCOUNTS.ID.eq(attempt.getProviderAccountId()))
                .fetchOne(PROVIDER_ACCOUNTS.PROVIDER_CODE);
        return code == null ? java.util.Optional.empty() : providers.byCode(code);
    }

    // --- refunds the business starts (plan 5.1) ---------------------------------------------------------------------

    @Override
    public List<Tender> tenders(UUID orgId, UUID orderId) {
        return system.select(
                        PAYMENT_ATTEMPTS.ID,
                        PAYMENT_ATTEMPTS.METHOD_CODE,
                        PAYMENT_INTENTS.CAPTURED_MINOR,
                        PAYMENT_INTENTS.ID,
                        PAYMENT_ATTEMPTS.COMPLETED_AT,
                        PAYMENT_ATTEMPTS.INITIATED_AT,
                        com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.COLLECT_AT)
                .from(PAYMENT_ATTEMPTS)
                .join(PAYMENT_INTENTS)
                .on(PAYMENT_INTENTS.ID.eq(PAYMENT_ATTEMPTS.INTENT_ID))
                .leftJoin(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE)
                .on(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.ID.eq(PAYMENT_INTENTS.PAYMENT_SCHEDULE_ID))
                .where(PAYMENT_INTENTS.ORG_ID.eq(orgId), PAYMENT_INTENTS.ORDER_ID.eq(orderId))
                .and(PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                .and(PAYMENT_INTENTS.CAPTURED_MINOR.gt(0L))
                .orderBy(PAYMENT_ATTEMPTS.INITIATED_AT.desc(), PAYMENT_ATTEMPTS.ID.desc())
                .fetch(r -> new Tender(
                        r.value1(),
                        r.value2(),
                        "AT_VENUE".equals(r.value7()),
                        r.value3(),
                        committed(r.value4()),
                        (r.value5() == null ? r.value6() : r.value5()).toInstant()));
    }

    /** What has been given back or is on its way for a payment. */
    private long committed(UUID intentId) {
        return system.select(org.jooq.impl.DSL.coalesce(org.jooq.impl.DSL.sum(REFUNDS.AMOUNT_MINOR), 0))
                .from(REFUNDS)
                .where(REFUNDS.INTENT_ID.eq(intentId))
                .and(REFUNDS.STATUS.in("APPROVED", "PROCESSING", "SUCCEEDED"))
                .fetchSingle(0, Long.class);
    }

    @Override
    public Given refundTender(
            UUID orgId,
            UUID attemptId,
            long amountMinor,
            String reason,
            UUID byUserId,
            String note,
            boolean toCredit,
            UUID customerId,
            UUID cashSessionId,
            List<LineShare> lines,
            String key,
            Instant now) {
        return transactions.execute(status -> {
            String idempotencyKey = "order:" + key + ":" + attemptId;
            var existing = system.selectFrom(REFUNDS)
                    .where(REFUNDS.IDEMPOTENCY_KEY.eq(idempotencyKey))
                    .fetchOne();
            if (existing != null) {
                return new Given(
                        existing.getId(),
                        existing.getMethod(),
                        existing.getStatus().equals("SUCCEEDED"),
                        false);
            }
            PaymentAttemptsRecord attempt = system.selectFrom(PAYMENT_ATTEMPTS)
                    .where(PAYMENT_ATTEMPTS.ID.eq(attemptId), PAYMENT_ATTEMPTS.ORG_ID.eq(orgId))
                    .and(PAYMENT_ATTEMPTS.STATUS.eq("SUCCEEDED"))
                    .fetchOne();
            if (attempt == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such payment.");
            var intent = system.selectFrom(PAYMENT_INTENTS)
                    .where(PAYMENT_INTENTS.ID.eq(attempt.getIntentId()))
                    .forUpdate()
                    .fetchSingle();
            if (amountMinor <= 0 || amountMinor > intent.getCapturedMinor() - committed(intent.getId())) {
                throw new ApiException(ProblemCode.CONFLICT, "That is more than is left of this payment to give back.");
            }
            Cause cause = new Cause(reason, "ORGANIZATION", note, idempotencyKey, byUserId);
            String method = attempt.getMethodCode();
            if (method.equals("GIFT_CARD") || method.equals("STORE_CREDIT")) {
                refundInternal(intent, attempt, amountMinor, cause, now);
                return finish(idempotencyKey, orgId, lines);
            }
            if (method.equals("CASH")) {
                if (toCredit) {
                    UUID refundId = insertDoneRefund(intent, attempt, amountMinor, cause, "STORE_CREDIT", now, null);
                    storedValues
                            .getFirst()
                            .creditBalance(
                                    orgId,
                                    customerId,
                                    attempt.getCurrencyCode().trim(),
                                    amountMinor,
                                    intent.getOrderId(),
                                    attempt.getId(),
                                    refundId);
                    postVenueFeesBack(orgId, intent.getOrderId(), amountMinor, attempt, refundId);
                    publishCredited(intent, attempt, refundId, amountMinor);
                } else {
                    UUID refundId = insertDoneRefund(intent, attempt, amountMinor, cause, "CASH", now, cashSessionId);
                    postVenueFeesBack(orgId, intent.getOrderId(), amountMinor, attempt, refundId);
                }
                return finish(idempotencyKey, orgId, lines);
            }
            if (toCredit && !captures.splitAtSource(attempt)) {
                refundToBalance(intent, attempt, amountMinor, cause, customerId, now);
            } else {
                if (captures.splitAtSource(attempt)) {
                    // The platform pays this from its own balance and the business owes it back: not without limit.
                    long[] fees = feesOn(intent, amountMinor);
                    recoveries.requireRoom(orgId, attempt.getCurrencyCode().trim(), amountMinor - fees[0] - fees[1]);
                }
                refundOnline(intent, attempt, amountMinor, cause, now);
            }
            return finish(idempotencyKey, orgId, lines);
        });
    }

    /** The refund just made, with the order lines it is for recorded and their refunded totals moved on. */
    private Given finish(String idempotencyKey, UUID orgId, List<LineShare> lines) {
        var r = system.selectFrom(REFUNDS)
                .where(REFUNDS.IDEMPOTENCY_KEY.eq(idempotencyKey))
                .fetchSingle();
        for (LineShare line : lines) {
            system.insertInto(com.beavent.db.payments.Tables.REFUND_LINES)
                    .set(com.beavent.db.payments.Tables.REFUND_LINES.ORG_ID, orgId)
                    .set(com.beavent.db.payments.Tables.REFUND_LINES.REFUND_ID, r.getId())
                    .set(com.beavent.db.payments.Tables.REFUND_LINES.ORDER_LINE_ID, line.orderLineId())
                    .set(com.beavent.db.payments.Tables.REFUND_LINES.QUANTITY, line.quantity())
                    .set(com.beavent.db.payments.Tables.REFUND_LINES.AMOUNT_MINOR, line.amountMinor())
                    .execute();
            var l = com.beavent.db.commerce.Tables.ORDER_LINES;
            system.update(l)
                    .set(l.REFUNDED_QUANTITY, l.REFUNDED_QUANTITY.plus(line.quantity()))
                    .set(l.REFUNDED_MINOR, l.REFUNDED_MINOR.plus(line.amountMinor()))
                    .where(l.ID.eq(line.orderLineId()), l.ORG_ID.eq(orgId))
                    .execute();
        }
        return new Given(r.getId(), r.getMethod(), r.getStatus().equals("SUCCEEDED"), true);
    }

    /** Whether a payment was taken at the counter (the platform did not touch it) rather than online. */
    private boolean atVenue(com.beavent.db.payments.tables.records.PaymentIntentsRecord intent) {
        if (intent.getPaymentScheduleId() == null) return false;
        return "AT_VENUE"
                .equals(system.select(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.COLLECT_AT)
                        .from(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE)
                        .where(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.ID.eq(intent.getPaymentScheduleId()))
                        .fetchOne(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.COLLECT_AT));
    }

    /**
     * The fees charged to the seller on what was paid at the venue (plan 4.4) are given back in proportion to what is
     * given back: the order's venue fees, less what was already returned, times the share of the venue money that this
     * refund is (so the whole of it is returned only when all the venue money is).
     */
    private void postVenueFeesBack(
            UUID orgId, UUID orderId, long refundMinor, PaymentAttemptsRecord attempt, UUID refundId) {
        if (orderId == null) return;
        var e = com.beavent.db.ledger.Tables.ENTRIES;
        var t = com.beavent.db.ledger.Tables.TRANSACTIONS;
        var a = com.beavent.db.ledger.Tables.ACCOUNTS;
        // What was charged: the receivable the venue-fee posting opened, split into the fee and the VAT on it.
        var charged = system.select(a.CODE, org.jooq.impl.DSL.sum(e.AMOUNT_MINOR))
                .from(e)
                .join(t)
                .on(t.ID.eq(e.TRANSACTION_ID))
                .join(a)
                .on(a.ID.eq(e.ACCOUNT_ID))
                .where(t.ORDER_ID.eq(orderId), t.IDEMPOTENCY_KEY.eq("venuefees:" + orderId))
                .groupBy(a.CODE)
                .fetchMap(r -> r.value1(), r -> r.value2().longValue());
        long fee = -charged.getOrDefault(Code.PLATFORM_FEE_REVENUE.name(), 0L);
        long vat = -charged.getOrDefault(Code.TAX_PAYABLE.name(), 0L);
        if (fee + vat <= 0) return; // no venue fees were charged for this order (yet)
        long returned = -system.select(org.jooq.impl.DSL.coalesce(org.jooq.impl.DSL.sum(e.AMOUNT_MINOR), 0))
                .from(e)
                .join(t)
                .on(t.ID.eq(e.TRANSACTION_ID))
                .join(a)
                .on(a.ID.eq(e.ACCOUNT_ID))
                .where(t.ORDER_ID.eq(orderId), t.IDEMPOTENCY_KEY.like("venuefeesback:%"))
                .and(a.CODE.eq(Code.SELLER_FEES_RECEIVABLE.name()))
                .fetchSingle(0, Long.class);
        long venuePaid = system.select(org.jooq.impl.DSL.coalesce(
                        org.jooq.impl.DSL.sum(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.COLLECTED_MINOR), 0))
                .from(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE)
                .where(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.ORDER_ID.eq(orderId))
                .and(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.COLLECT_AT.eq("AT_VENUE"))
                .and(com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE.STATUS.eq("PAID"))
                .fetchSingle(0, Long.class);
        long tips = system.select(org.jooq.impl.DSL.coalesce(
                        org.jooq.impl.DSL.sum(com.beavent.db.commerce.Tables.ORDER_LINES.TOTAL_MINOR), 0))
                .from(com.beavent.db.commerce.Tables.ORDER_LINES)
                .where(com.beavent.db.commerce.Tables.ORDER_LINES.ORDER_ID.eq(orderId))
                .and(com.beavent.db.commerce.Tables.ORDER_LINES.LINE_TYPE.eq("TIP"))
                .and(com.beavent.db.commerce.Tables.ORDER_LINES.STATUS.eq("ACTIVE"))
                .fetchSingle(0, Long.class);
        long base = venuePaid - tips;
        if (base <= 0) return;
        long charge = fee + vat;
        // Cumulative, so rounding never leaves a coin behind: by the time all the venue money is back, so are all the
        // fees.
        var refunds = REFUNDS;
        var intents = PAYMENT_INTENTS;
        var schedule = com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE;
        long refundedAtVenue = system.select(org.jooq.impl.DSL.coalesce(org.jooq.impl.DSL.sum(refunds.AMOUNT_MINOR), 0))
                .from(refunds)
                .join(intents)
                .on(intents.ID.eq(refunds.INTENT_ID))
                .join(schedule)
                .on(schedule.ID.eq(intents.PAYMENT_SCHEDULE_ID))
                .where(refunds.ORDER_ID.eq(orderId), schedule.COLLECT_AT.eq("AT_VENUE"))
                .and(refunds.STATUS.in("APPROVED", "PROCESSING", "SUCCEEDED"))
                .fetchSingle(0, Long.class);
        long entitled = refundedAtVenue >= base ? charge : Math.multiplyExact(charge, refundedAtVenue) / base;
        long back = Math.min(charge - returned, entitled - returned);
        if (back <= 0) return;
        long[] parts = MoneyMath.allocate(back, new long[] {fee, vat});
        if (parts[0] + parts[1] <= 0) return;
        Postings.Planned p = Postings.venueFeesReturned(orgId, parts[0], parts[1]);
        ledger.post(new Posting(
                p.kind(),
                orgId,
                "venuefeesback:" + refundId,
                "Fees given back on a sale paid at the venue",
                new Links(attempt.getId(), refundId, null, orderId),
                attempt.getCurrencyCode().trim(),
                p.lines()));
    }

    private void publishCredited(
            com.beavent.db.payments.tables.records.PaymentIntentsRecord intent,
            PaymentAttemptsRecord attempt,
            UUID refundId,
            long refundMinor) {
        outbox.publish(new DomainEvent(
                "payments.refund",
                refundId,
                "refund.credited",
                1,
                intent.getOrgId(),
                Map.of(
                        "refundId",
                        refundId.toString(),
                        "orderId",
                        intent.getOrderId() == null ? "" : intent.getOrderId().toString(),
                        "amountMinor",
                        refundMinor,
                        "currency",
                        attempt.getCurrencyCode().trim())));
    }

    // --- what the customer sees
    // ----------------------------------------------------------------------------------------

    @Override
    public Summary summary(UUID orgId, UUID orderId) {
        var rows = system.select(REFUNDS.AMOUNT_MINOR, REFUNDS.STATUS, REFUNDS.CURRENCY_CODE, REFUNDS.METHOD)
                .from(REFUNDS)
                .where(REFUNDS.ORG_ID.eq(orgId), REFUNDS.ORDER_ID.eq(orderId))
                .and(REFUNDS.STATUS.in(VISIBLE))
                .fetch();
        if (rows.isEmpty()) {
            // Settled with nothing to give back: the business kept all of it.
            String currency = system.select(SCHEDULED_RELEASES.CURRENCY_CODE)
                    .from(SCHEDULED_RELEASES)
                    .where(SCHEDULED_RELEASES.ORG_ID.eq(orgId), SCHEDULED_RELEASES.ORDER_ID.eq(orderId))
                    .and(SCHEDULED_RELEASES.SETTLED.isTrue())
                    .limit(1)
                    .fetchOne(SCHEDULED_RELEASES.CURRENCY_CODE);
            return currency == null ? null : new Summary(0, currency.trim(), "NONE");
        }
        long total = rows.stream().mapToLong(r -> r.value1()).sum();
        boolean allSent = rows.stream().allMatch(r -> r.value2().equals("SUCCEEDED"));
        boolean credited = rows.stream()
                .allMatch(r -> r.value4().equals("STORE_CREDIT") || r.value4().equals("GIFT_CARD"));
        return new Summary(
                total, rows.get(0).value3().trim(), credited && allSent ? "CREDITED" : allSent ? "SENT" : "ON_THE_WAY");
    }
}
