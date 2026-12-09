package com.beavent.backend.scheduling.internal;

import static com.beavent.db.billing.Tables.FEE_ASSESSMENTS;
import static com.beavent.db.billing.Tables.FEE_REFUND_POLICIES;
import static com.beavent.db.billing.Tables.FEE_RETURNS;
import static com.beavent.db.commerce.Tables.CASH_MOVEMENTS;
import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.commerce.Tables.ORDER_LINES;
import static com.beavent.db.payments.Tables.REFUNDS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.commerce.CashDrawers;
import com.beavent.backend.commerce.RefundScope;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.stock.Stock;
import com.beavent.backend.tenancy.OrgAccess;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Giving money back for an order the business sold (plan 5.1): the whole of it, some lines (with goods back on the
 * shelf) or an amount. The money goes back the way it came: cash from the open drawer, value back on a gift card or the
 * customer's balance, online payments through the provider (or paid by hand from the finance queue); or all of it as
 * credit with the business. {@link Refunds} does the money and the ledger; this class decides what goes where, checks the
 * drawer, and puts goods back in stock.
 */
@Component
public class OrderRefunds {

    static final String PERMISSION = "refunds.create";
    private static final Set<String> REASONS = Set.of("CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT");

    /** A line that can be refunded, with how much of it already was. */
    public record Line(
            UUID id,
            String type,
            String description,
            int quantity,
            int refundedQuantity,
            long totalMinor,
            long refundedMinor,
            long refundableMinor,
            boolean product) {}

    /**
     * Why what is left to give back is less than what is left of the lines (an open code, today {@code
     * PASS_FUTURE_DATES_ONLY}: a series pass gives back only the dates still to come).
     */
    public record RefundableNote(String code, int itemsLeft, int itemsTotal) {}

    /** A refund that was made for the order. */
    public record Past(UUID id, long amountMinor, String method, String status, String reason, Instant at) {}

    /** What can be refunded for an order and where the money would go. */
    public record Refundable(
            UUID orderId,
            String number,
            String status,
            String currency,
            UUID customerId,
            long paidMinor,
            long refundedMinor,
            long refundableMinor,
            boolean drawerOpen,
            boolean canCredit,
            long feesMinor,
            Map<String, Integer> feeBackBps,
            List<Line> lines,
            List<Past> refunds,
            RefundableNote refundableNote) {}

    public record LineRequest(UUID lineId, int quantity, boolean restock) {}

    /**
     * @param lines the lines to give back, or null for an amount
     * @param destination {@code ORIGINAL} (the way it was paid) or {@code CREDIT} (credit with the business)
     * @param feeCause the kind of refund the market's fee policy looks at, or null to follow {@code reason}
     * @param key repeating a request with the same key gives back nothing more
     * @param onlineOnly give back only what was paid online (a customer's request, plan 5.2), never cash from the drawer
     */
    public record Request(
            List<LineRequest> lines,
            Long amountMinor,
            String reason,
            String note,
            String destination,
            String feeCause,
            String key,
            boolean onlineOnly) {}

    /** One payment's part of a refund. */
    public record Given(String method, long amountMinor, boolean paid) {}

    public record Result(UUID orderId, long refundedMinor, long feeBackMinor, long cashBackMinor, List<Given> given) {}

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Refunds refunds;
    private final CashDrawers drawers;
    private final Stock stock;
    private final Audit audit;
    private final List<RefundScope> scopes;

    OrderRefunds(
            DSLContext dsl,
            TransactionTemplate transactions,
            Refunds refunds,
            CashDrawers drawers,
            Stock stock,
            Audit audit,
            List<RefundScope> scopes) {
        this.dsl = dsl;
        this.transactions = transactions;
        this.refunds = refunds;
        this.drawers = drawers;
        this.stock = stock;
        this.audit = audit;
        this.scopes = scopes;
    }

    /** What a sale's own module says a refund of the whole of it gives back, with the module that said it. */
    private record Owned(RefundScope owner, RefundScope.Scope scope) {}

    private Owned scopeOf(UUID orgId, UUID orderId, Instant now) {
        for (RefundScope owner : scopes) {
            Optional<RefundScope.Scope> scope = owner.scope(orgId, orderId, now);
            if (scope.isPresent()) return new Owned(owner, scope.get());
        }
        return null;
    }

    /** What can be given back for an order. */
    public Refundable refundable(OrgAccess access, UUID orderId) {
        access.require(PERMISSION);
        return transactions.execute(status -> refundableIn(access, orderId));
    }

    private Refundable refundableIn(OrgAccess access, UUID orderId) {
        UUID orgId = access.orgId();
        var order = order(access, orderId);
        List<Refunds.Tender> tenders = refunds.tenders(orgId, orderId);
        Owned owned = scopeOf(orgId, orderId, Instant.now());
        List<Line> lines =
                lines(orderId, owned == null ? Map.of() : owned.scope().lineMinor());
        long tenderLeft =
                tenders.stream().mapToLong(Refunds.Tender::refundableMinor).sum();
        long linesLeft = lines.stream()
                .mapToLong(l -> l.totalMinor() - l.refundedMinor())
                .sum();
        long paid = tenders.stream().mapToLong(Refunds.Tender::paidMinor).sum();
        long refunded = paid - tenderLeft;
        boolean open = order.getLocationId() != null && drawers.current(orgId, order.getLocationId()) != null;
        List<Past> past = dsl.selectFrom(REFUNDS)
                .where(REFUNDS.ORDER_ID.eq(orderId))
                .orderBy(REFUNDS.CREATED_AT.desc())
                .fetch(r -> new Past(
                        r.getId(),
                        r.getAmountMinor(),
                        r.getMethod(),
                        r.getStatus(),
                        r.getReason(),
                        r.getCreatedAt().toInstant()));
        return new Refundable(
                orderId,
                order.getNumber(),
                order.getStatus(),
                order.getCurrencyCode().trim(),
                order.getCustomerId(),
                paid,
                refunded,
                refundableOf(order.getStatus(), tenderLeft, owned == null ? linesLeft : whole(owned, linesLeft)),
                open,
                order.getCustomerId() != null,
                feesOn(orderId),
                feeBackBps(orgId),
                lines,
                past,
                owned == null
                        ? null
                        : new RefundableNote(
                                owned.scope().code(),
                                owned.scope().itemsLeft(),
                                owned.scope().itemsTotal()));
    }

    /** What a refund of the whole of the sale gives back: the scope's amount, never more than is left of the lines. */
    private static long whole(Owned owned, long linesLeft) {
        return Math.min(linesLeft, owned.scope().totalMinor());
    }

    /** Gives money back for an order, and puts goods back in stock when asked. */
    public Result issue(OrgAccess access, UUID orderId, Request request, Instant now) {
        access.require(PERMISSION);
        validate(request);
        UUID orgId = access.orgId();
        String key = request.key() == null || request.key().isBlank()
                ? UUID.randomUUID().toString()
                : request.key().strip();
        boolean credit = "CREDIT".equals(request.destination());

        // A whole refund of a pass made before under this key gives back nothing more (and settles what a stop left).
        Repeat again = transactions.execute(status -> repeated(access, orderId, key, now));
        if (again != null) {
            again.owner().refunded(orgId, orderId, now);
            return again.result();
        }

        // 1. What is asked for, checked against what is left, and where each part of it comes from.
        Plan plan = transactions.execute(status -> plan(access, orderId, request, credit, now));

        // A large refund in one action needs a fresh one-time code (SEC-06, plan 9.2); a small one does not, and
        // neither
        // does repeating a request that was made before. Customer requests are answered here too, so the same rule
        // holds.
        refunds.requireStepUpIfLarge(plan.currency(), plan.totalMinor(), key);

        // 2. The money: each payment gives its part back (idempotent per key), in a transaction of its own.
        List<Refunds.Given> done = new ArrayList<>();
        for (Portion p : plan.portions()) {
            done.add(refunds.refundTender(
                    orgId,
                    p.tender().attemptId(),
                    p.amountMinor(),
                    request.reason(),
                    access.userId(),
                    request.note().strip(),
                    credit,
                    plan.customerId(),
                    p.tender().method().equals("CASH") && !credit ? plan.sessionId() : null,
                    p.lines(),
                    request.feeCause(),
                    key,
                    now));
        }

        // The parts of a pass this refund paid for are settled and their tickets taken back (safe to repeat).
        if (plan.settles() != null) plan.settles().refunded(orgId, orderId, now);

        // 3. Cash out of the drawer, goods back on the shelf, and the audit trail.
        transactions.executeWithoutResult(status -> {
            long cash = 0;
            for (int i = 0; i < done.size(); i++) {
                Refunds.Given g = done.get(i);
                long amount = plan.portions().get(i).amountMinor();
                if (g.method().equals("CASH")) {
                    cash += amount;
                    if (!dsl.fetchExists(CASH_MOVEMENTS, CASH_MOVEMENTS.REFUND_ID.eq(g.refundId()))) {
                        drawers.recordRefund(orgId, plan.sessionId(), g.refundId(), amount, access.userId());
                    }
                }
            }
            boolean created = done.stream().anyMatch(Refunds.Given::created);
            if (created) {
                for (Restock r : plan.restocks()) {
                    stock.restore(orgId, plan.locationId(), r.variantId(), r.quantity(), r.lineId(), access.userId());
                }
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        access.userId(),
                        orgId,
                        "order.refunded",
                        "order",
                        orderId.toString(),
                        null,
                        Map.of(
                                "amountMinor", plan.totalMinor(),
                                "reason", request.reason(),
                                "destination", credit ? "CREDIT" : "ORIGINAL"),
                        request.note().strip()));
            }
        });

        long feeBack = feeBackOf(done.stream().map(Refunds.Given::refundId).toList());
        long cashBack = 0;
        List<Given> given = new ArrayList<>();
        for (int i = 0; i < done.size(); i++) {
            long amount = plan.portions().get(i).amountMinor();
            given.add(new Given(done.get(i).method(), amount, done.get(i).paid()));
            if (done.get(i).method().equals("CASH")) cashBack += amount;
        }
        return new Result(orderId, plan.totalMinor(), feeBack, cashBack, given);
    }

    private long feeBackOf(List<UUID> refundIds) {
        return transactions.execute(status -> dsl.select(org.jooq.impl.DSL.coalesce(
                        org.jooq.impl.DSL.sum(FEE_RETURNS.FEE_MINOR.plus(FEE_RETURNS.VAT_MINOR)),
                        java.math.BigDecimal.ZERO))
                .from(FEE_RETURNS)
                .where(FEE_RETURNS.REFUND_ID.in(refundIds))
                .fetchSingle(0, java.math.BigDecimal.class)
                .longValueExact());
    }

    private record Repeat(RefundScope owner, Result result) {}

    /**
     * The answer to a repeated whole refund of a pass: when a refund under {@code key} already gave back a line that
     * carries the pass's dates, nothing more is given and the answer is what was given then; otherwise null.
     */
    private Repeat repeated(OrgAccess access, UUID orderId, String key, Instant now) {
        UUID orgId = access.orgId();
        order(access, orderId);
        Owned owned = scopeOf(orgId, orderId, now);
        if (owned == null) return null;
        var rows = dsl.selectFrom(REFUNDS)
                .where(REFUNDS.ORDER_ID.eq(orderId))
                .and(REFUNDS.IDEMPOTENCY_KEY.startsWith("order:" + key + ":"))
                .fetch();
        if (rows.isEmpty()) return null;
        var lines = com.beavent.db.payments.Tables.REFUND_LINES;
        boolean whole = dsl.fetchExists(
                lines,
                lines.REFUND_ID
                        .in(rows.map(r -> r.getId()))
                        .and(lines.ORDER_LINE_ID.in(owned.scope().itemLines())));
        if (!whole) return null;
        List<Given> given = new ArrayList<>();
        long total = 0;
        long cash = 0;
        for (var r : rows) {
            given.add(new Given(r.getMethod(), r.getAmountMinor(), r.getStatus().equals("SUCCEEDED")));
            total += r.getAmountMinor();
            if (r.getMethod().equals("CASH")) cash += r.getAmountMinor();
        }
        long feeBack = feeBackOf(rows.map(r -> r.getId()));
        return new Repeat(owned.owner(), new Result(orderId, total, feeBack, cash, given));
    }

    // --- planning --------------------------------------------------------------------------------------------------

    private record Portion(Refunds.Tender tender, long amountMinor, List<Refunds.LineShare> lines) {}

    private record Restock(UUID lineId, UUID variantId, long quantity) {}

    private record Plan(
            List<Portion> portions,
            List<Restock> restocks,
            long totalMinor,
            UUID customerId,
            UUID locationId,
            UUID sessionId,
            String currency,
            RefundScope settles) {}

    private Plan plan(OrgAccess access, UUID orderId, Request request, boolean credit, Instant now) {
        UUID orgId = access.orgId();
        var order = order(access, orderId);
        if (credit && order.getCustomerId() == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "This sale has no client to keep the credit for.");
        }
        List<Refunds.Tender> tenders = refunds.tenders(orgId, orderId).stream()
                .filter(t -> !request.onlineOnly() || online(t))
                .toList();
        long tenderLeft =
                tenders.stream().mapToLong(Refunds.Tender::refundableMinor).sum();
        Owned owned = scopeOf(orgId, orderId, now);
        List<Line> lines =
                lines(orderId, owned == null ? Map.of() : owned.scope().lineMinor());
        long linesLeft = lines.stream()
                .mapToLong(l -> l.totalMinor() - l.refundedMinor())
                .sum();
        long left = refundableOf(order.getStatus(), tenderLeft, linesLeft);
        boolean wholeScope = false;

        // What each requested line comes to: its share of what is left on it.
        List<Refunds.LineShare> wanted = new ArrayList<>();
        List<Restock> restocks = new ArrayList<>();
        long total;
        if (request.lines() != null) {
            Map<UUID, Line> byId = new LinkedHashMap<>();
            lines.forEach(l -> byId.put(l.id(), l));
            Set<UUID> seen = new HashSet<>();
            total = 0;
            for (LineRequest lr : request.lines()) {
                Line line = byId.get(lr.lineId());
                if (line == null || !seen.add(lr.lineId())) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose lines of this sale, each once.");
                }
                int remainingQuantity = line.quantity() - line.refundedQuantity();
                long remainingAmount = line.totalMinor() - line.refundedMinor();
                if (owned != null && owned.scope().lineMinor().containsKey(line.id())) {
                    // A line of a pass is given back whole and only for what the pass still owes: the dates to come.
                    if (lr.quantity() != remainingQuantity) {
                        throw new ApiException(
                                ProblemCode.VALIDATION_FAILED,
                                "A pass is given back whole, for the dates still to come. To give part of its price"
                                        + " back, give an amount.");
                    }
                    long capped =
                            Math.min(remainingAmount, owned.scope().lineMinor().get(line.id()));
                    if (capped <= 0
                            && owned.scope().totalMinor() > 0
                            && !owned.scope().itemLines().contains(line.id())) {
                        continue; // a fee line of a pass with nothing to give back is simply left out
                    }
                    if (capped <= 0) {
                        throw new ApiException(
                                owned.scope().totalMinor() <= 0 ? ProblemCode.CONFLICT : ProblemCode.VALIDATION_FAILED,
                                owned.scope().totalMinor() <= 0
                                        ? "There is nothing left to give back."
                                        : line.description() + " has nothing left to give back.");
                    }
                    wanted.add(new Refunds.LineShare(line.id(), 0, capped));
                    total += capped;
                    wholeScope |= owned.scope().itemLines().contains(line.id());
                    continue;
                }
                if (lr.quantity() < 1 || lr.quantity() > remainingQuantity) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED,
                            "Only " + remainingQuantity + " of " + line.description() + " can still be given back.");
                }
                long amount = lr.quantity() == remainingQuantity
                        ? remainingAmount
                        : Math.multiplyExact(remainingAmount, (long) lr.quantity()) / remainingQuantity;
                if (amount <= 0) {
                    throw new ApiException(
                            ProblemCode.VALIDATION_FAILED, line.description() + " has nothing left to give back.");
                }
                wanted.add(new Refunds.LineShare(line.id(), lr.quantity(), amount));
                total += amount;
                if (lr.restock() && line.product()) {
                    UUID variant = dsl.select(ORDER_LINES.PRODUCT_VARIANT_ID)
                            .from(ORDER_LINES)
                            .where(ORDER_LINES.ID.eq(line.id()))
                            .fetchSingle(ORDER_LINES.PRODUCT_VARIANT_ID);
                    if (variant != null) restocks.add(new Restock(line.id(), variant, lr.quantity()));
                }
            }
        } else {
            total = request.amountMinor();
            if (owned != null && total > 0 && total == owned.scope().totalMinor()) {
                // The amount the business was shown as "what is left" of a pass is the whole refund of it.
                for (Line line : lines) {
                    long part = Math.min(
                            line.totalMinor() - line.refundedMinor(),
                            owned.scope().lineMinor().getOrDefault(line.id(), 0L));
                    if (part > 0 && owned.scope().lineMinor().containsKey(line.id())) {
                        wanted.add(new Refunds.LineShare(line.id(), 0, part));
                        wholeScope |= owned.scope().itemLines().contains(line.id());
                    }
                }
                if (wanted.stream().mapToLong(Refunds.LineShare::amountMinor).sum() != total) {
                    wanted.clear();
                    wholeScope = false;
                }
            }
        }
        if (total <= 0 || total > left) {
            throw new ApiException(
                    ProblemCode.CONFLICT,
                    left <= 0 ? "There is nothing left to give back." : "That is more than is left to give back.");
        }

        // Newest payment first, each as far as it goes; the lines follow the money in the same order.
        List<Portion> portions = new ArrayList<>();
        long toPlace = total;
        int lineIndex = 0;
        long lineLeft = wanted.isEmpty() ? 0 : wanted.getFirst().amountMinor();
        boolean firstPortionOfLine = true;
        long cashNeeded = 0;
        for (Refunds.Tender tender : tenders) {
            if (toPlace == 0) break;
            long take = Math.min(tender.refundableMinor(), toPlace);
            if (take <= 0) continue;
            List<Refunds.LineShare> forThis = new ArrayList<>();
            long fill = take;
            while (fill > 0 && lineIndex < wanted.size()) {
                Refunds.LineShare line = wanted.get(lineIndex);
                long part = Math.min(lineLeft, fill);
                forThis.add(new Refunds.LineShare(line.orderLineId(), firstPortionOfLine ? line.quantity() : 0, part));
                fill -= part;
                lineLeft -= part;
                if (lineLeft == 0) {
                    lineIndex++;
                    firstPortionOfLine = true;
                    if (lineIndex < wanted.size())
                        lineLeft = wanted.get(lineIndex).amountMinor();
                } else {
                    firstPortionOfLine = false;
                }
            }
            portions.add(new Portion(tender, take, forThis));
            if (tender.method().equals("CASH") && !credit) cashNeeded += take;
            toPlace -= take;
        }
        UUID sessionId = null;
        if (cashNeeded > 0) {
            var session = order.getLocationId() == null ? null : drawers.current(orgId, order.getLocationId());
            if (session == null) {
                throw new ApiException(ProblemCode.CONFLICT, "Open the cash drawer first, to give the cash back.");
            }
            if (cashNeeded > session.expectedMinor()) {
                throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "There is not that much cash in the drawer.");
            }
            sessionId = session.id();
        }
        return new Plan(
                portions,
                restocks,
                total,
                order.getCustomerId(),
                order.getLocationId(),
                sessionId,
                order.getCurrencyCode().trim(),
                wholeScope ? owned.owner() : null);
    }

    /** A payment taken online, through the provider (not at the counter, not a gift card or the customer's credit). */
    static boolean online(Refunds.Tender t) {
        return !t.atVenue() && !Set.of("CASH", "GIFT_CARD", "STORE_CREDIT").contains(t.method());
    }

    /** Only a sale that stands (confirmed or completed) can be refunded; never more than was paid or sold. */
    private static long refundableOf(String status, long tenderLeft, long linesLeft) {
        return status.equals("CONFIRMED") || status.equals("COMPLETED") ? Math.min(tenderLeft, linesLeft) : 0;
    }

    private static void validate(Request r) {
        boolean byLines = r.lines() != null && !r.lines().isEmpty();
        boolean byAmount = r.amountMinor() != null && r.amountMinor() > 0;
        if (byLines == byAmount) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose lines to give back, or an amount.");
        }
        if (r.reason() == null || !REASONS.contains(r.reason())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say why the money is given back.");
        }
        if (r.note() == null || r.note().strip().length() < 3) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Write a note about why, for the record.");
        }
        if (r.destination() != null
                && !r.destination().equals("ORIGINAL")
                && !r.destination().equals("CREDIT")) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose where the money goes.");
        }
    }

    /** The platform's fee (with VAT) charged to the business on this sale. */
    private long feesOn(UUID orderId) {
        return dsl.select(org.jooq.impl.DSL.coalesce(
                        org.jooq.impl.DSL.sum(FEE_ASSESSMENTS.AMOUNT_MINOR.plus(FEE_ASSESSMENTS.VAT_MINOR)),
                        java.math.BigDecimal.ZERO))
                .from(FEE_ASSESSMENTS)
                .where(FEE_ASSESSMENTS.ORDER_ID.eq(orderId), FEE_ASSESSMENTS.PAYER.eq("SELLER"))
                .and(FEE_ASSESSMENTS.STATUS.eq("ASSESSED"))
                .fetchSingle(0, java.math.BigDecimal.class)
                .longValueExact();
    }

    /** How much of the platform's fee each kind of refund the business can make gives back, in its market. */
    private Map<String, Integer> feeBackBps(UUID orgId) {
        Map<String, Integer> policy = dsl.select(FEE_REFUND_POLICIES.CAUSE, FEE_REFUND_POLICIES.RETURNED_BPS)
                .from(FEE_REFUND_POLICIES)
                .join(ORGANIZATIONS)
                .on(ORGANIZATIONS.HOME_MARKET_ID.eq(FEE_REFUND_POLICIES.MARKET_ID))
                .where(ORGANIZATIONS.ID.eq(orgId))
                .fetchMap(FEE_REFUND_POLICIES.CAUSE, FEE_REFUND_POLICIES.RETURNED_BPS);
        Map<String, Integer> out = new LinkedHashMap<>();
        out.put("CUSTOMER_REQUEST", policy.getOrDefault("CUSTOMER_REQUEST", 10_000));
        out.put("GOODWILL", policy.getOrDefault("GOODWILL", 10_000));
        out.put("ORDER_ADJUSTMENT", policy.getOrDefault("CORRECTION", 10_000));
        return out;
    }

    private com.beavent.db.commerce.tables.records.OrdersRecord order(OrgAccess access, UUID orderId) {
        var o = dsl.selectFrom(ORDERS)
                .where(ORDERS.ID.eq(orderId), ORDERS.ORG_ID.eq(access.orgId()))
                .fetchOne();
        if (o == null || (o.getLocationId() != null && !access.canAccessLocation(o.getLocationId()))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such sale.");
        }
        return o;
    }

    /** The lines of a sale; {@code caps} says how much of a line can be given back when that is less than its balance. */
    private List<Line> lines(UUID orderId, Map<UUID, Long> caps) {
        return dsl.selectFrom(ORDER_LINES)
                .where(ORDER_LINES.ORDER_ID.eq(orderId))
                .and(ORDER_LINES.STATUS.eq("ACTIVE"))
                .and(ORDER_LINES.LINE_TYPE.ne("TIP"))
                .orderBy(ORDER_LINES.SEQ)
                .fetch(l -> new Line(
                        l.getId(),
                        l.getLineType(),
                        l.getDescription(),
                        l.getQuantity(),
                        l.getRefundedQuantity(),
                        l.getTotalMinor(),
                        l.getRefundedMinor(),
                        Math.min(
                                l.getTotalMinor() - l.getRefundedMinor(), caps.getOrDefault(l.getId(), Long.MAX_VALUE)),
                        l.getLineType().equals("PRODUCT")));
    }
}
