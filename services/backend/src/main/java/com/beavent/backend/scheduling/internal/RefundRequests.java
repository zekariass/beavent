package com.beavent.backend.scheduling.internal;

import static com.beavent.db.commerce.Tables.REFUND_REQUESTS;
import static com.beavent.db.crm.Tables.CUSTOMERS;
import static com.beavent.db.scheduling.Tables.APPOINTMENTS;

import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.OrgAccess;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A customer asks for money back for a booking they paid for online (plan 5.2); the business approves (all of it or less)
 * or declines with a reason. Approving gives the money back the way a business-started refund does (5.1), but only what
 * was paid online: never cash from the drawer. A booking that was cancelled, declined or missed is settled by its terms
 * (3.6), so a request is for a booking that stands.
 */
@Component
public class RefundRequests {

    static final String PERMISSION = "refunds.create";
    private static final Set<String> ASKABLE = Set.of("CONFIRMED", "ARRIVED", "IN_PROGRESS", "COMPLETED");
    private static final Set<String> REASONS = Set.of("SERVICE_PROBLEM", "CHANGED_PLANS", "OTHER");

    /** A request as the customer sees it. */
    public record Standing(
            UUID id,
            String status,
            long requestedMinor,
            Long approvedMinor,
            String currency,
            String reason,
            String message,
            String decisionNote,
            Instant createdAt,
            Instant decidedAt) {}

    /**
     * What the customer may do about a booking.
     *
     * @param canAsk the booking stands, something paid online can still be given back and no request waits
     * @param askableMinor the most that can be asked for (what was paid online and is not back)
     * @param latest the latest request, whatever became of it; null when there was none
     */
    public record Mine(boolean canAsk, long askableMinor, String currency, Standing latest) {}

    /** A request as the business sees it. */
    public record Item(
            UUID id,
            String status,
            UUID orderId,
            UUID appointmentId,
            String reference,
            String customerName,
            String reason,
            String message,
            long requestedMinor,
            Long approvedMinor,
            long askableMinor,
            String currency,
            String decisionNote,
            Instant createdAt,
            Instant decidedAt) {}

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Refunds refunds;
    private final OrderRefunds orderRefunds;
    private final Outbox outbox;
    private final Audit audit;

    RefundRequests(
            DSLContext dsl,
            TransactionTemplate transactions,
            Refunds refunds,
            OrderRefunds orderRefunds,
            Outbox outbox,
            Audit audit) {
        this.dsl = dsl;
        this.transactions = transactions;
        this.refunds = refunds;
        this.orderRefunds = orderRefunds;
        this.outbox = outbox;
        this.audit = audit;
    }

    // --- the customer ----------------------------------------------------------------------------------------------

    /** The business of one of the caller's bookings (call with the caller's own context, not an organization's). */
    public Optional<UUID> orgOf(UUID appointmentId) {
        return transactions.execute(status -> dsl.select(APPOINTMENTS.ORG_ID)
                .from(APPOINTMENTS)
                .where(APPOINTMENTS.ID.eq(appointmentId))
                .fetchOptional(APPOINTMENTS.ORG_ID));
    }

    public Mine mine(UUID userId, UUID appointmentId) {
        return transactions.execute(status -> mineIn(userId, appointmentId));
    }

    public Mine ask(UUID userId, UUID appointmentId, Long amountMinor, String reason, String message) {
        if (reason == null || !REASONS.contains(reason)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say what it is about.");
        }
        if (message == null || message.strip().length() < 3) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Tell the business what happened.");
        }
        return transactions.execute(status -> {
            var a = appointment(userId, appointmentId);
            Mine now = mineIn(userId, appointmentId);
            if (!now.canAsk()) {
                throw new ApiException(ProblemCode.CONFLICT, "A refund cannot be asked for this booking now.");
            }
            long amount = amountMinor == null ? now.askableMinor() : amountMinor;
            if (amount <= 0 || amount > now.askableMinor()) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED,
                        "That is more than was paid online and can still be given back.");
            }
            dsl.insertInto(REFUND_REQUESTS)
                    .set(REFUND_REQUESTS.ORG_ID, a.getOrgId())
                    .set(REFUND_REQUESTS.ORDER_ID, a.getOrderId())
                    .set(REFUND_REQUESTS.APPOINTMENT_ID, appointmentId)
                    .set(REFUND_REQUESTS.REQUESTED_BY_USER_ID, userId)
                    .set(REFUND_REQUESTS.REASON, reason)
                    .set(REFUND_REQUESTS.MESSAGE, message.strip())
                    .set(REFUND_REQUESTS.REQUESTED_MINOR, amount)
                    .set(REFUND_REQUESTS.CURRENCY_CODE, now.currency())
                    .execute();
            return mineIn(userId, appointmentId);
        });
    }

    /** The customer takes the request back while it waits. */
    public void withdraw(UUID userId, UUID appointmentId) {
        transactions.executeWithoutResult(status -> {
            var a = appointment(userId, appointmentId);
            int done = dsl.update(REFUND_REQUESTS)
                    .set(REFUND_REQUESTS.STATUS, "WITHDRAWN")
                    .where(REFUND_REQUESTS.ORDER_ID.eq(a.getOrderId()))
                    .and(REFUND_REQUESTS.REQUESTED_BY_USER_ID.eq(userId))
                    .and(REFUND_REQUESTS.STATUS.eq("PENDING"))
                    .execute();
            if (done == 0) throw new ApiException(ProblemCode.NOT_FOUND, "No request is waiting.");
        });
    }

    private com.beavent.db.scheduling.tables.records.AppointmentsRecord appointment(UUID userId, UUID appointmentId) {
        var a = dsl.selectFrom(APPOINTMENTS)
                .where(APPOINTMENTS.ID.eq(appointmentId))
                .and(APPOINTMENTS
                        .BOOKED_BY_USER_ID
                        .eq(userId)
                        .or(APPOINTMENTS.CUSTOMER_ID.in(
                                dsl.select(CUSTOMERS.ID).from(CUSTOMERS).where(CUSTOMERS.USER_ID.eq(userId)))))
                .fetchOne();
        if (a == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such appointment.");
        return a;
    }

    private Mine mineIn(UUID userId, UUID appointmentId) {
        var a = appointment(userId, appointmentId);
        long askable = 0;
        String currency = "ETB";
        if (a.getOrderId() != null && ASKABLE.contains(a.getStatus())) {
            for (Refunds.Tender t : refunds.tenders(a.getOrgId(), a.getOrderId())) {
                if (OrderRefunds.online(t)) askable += t.refundableMinor();
            }
        }
        var latest = dsl.selectFrom(REFUND_REQUESTS)
                .where(REFUND_REQUESTS.ORDER_ID.eq(a.getOrderId() == null ? UUID.randomUUID() : a.getOrderId()))
                .and(REFUND_REQUESTS.REQUESTED_BY_USER_ID.eq(userId))
                .orderBy(REFUND_REQUESTS.CREATED_AT.desc())
                .limit(1)
                .fetchOne();
        if (latest != null) currency = latest.getCurrencyCode().trim();
        else if (a.getOrderId() != null) {
            currency = dsl.select(com.beavent.db.commerce.Tables.ORDERS.CURRENCY_CODE)
                    .from(com.beavent.db.commerce.Tables.ORDERS)
                    .where(com.beavent.db.commerce.Tables.ORDERS.ID.eq(a.getOrderId()))
                    .fetchOne(com.beavent.db.commerce.Tables.ORDERS.CURRENCY_CODE)
                    .trim();
        }
        boolean waiting = latest != null && latest.getStatus().equals("PENDING");
        return new Mine(askable > 0 && !waiting, askable, currency, latest == null ? null : standing(latest));
    }

    private static Standing standing(com.beavent.db.commerce.tables.records.RefundRequestsRecord r) {
        return new Standing(
                r.getId(),
                r.getStatus(),
                r.getRequestedMinor(),
                r.getApprovedMinor(),
                r.getCurrencyCode().trim(),
                r.getReason(),
                r.getMessage(),
                r.getDecisionNote(),
                r.getCreatedAt().toInstant(),
                r.getDecidedAt() == null ? null : r.getDecidedAt().toInstant());
    }

    // --- the business ----------------------------------------------------------------------------------------------

    /** Requests of the business: those waiting (the default), or every one ({@code status} {@code ALL}). */
    public List<Item> list(OrgAccess access, String status) {
        access.require(PERMISSION);
        return transactions.execute(s -> {
            var q = dsl.select(
                            REFUND_REQUESTS.asterisk(), APPOINTMENTS.REFERENCE, APPOINTMENTS.ID, CUSTOMERS.DISPLAY_NAME)
                    .from(REFUND_REQUESTS)
                    .leftJoin(APPOINTMENTS)
                    .on(APPOINTMENTS.ORDER_ID.eq(REFUND_REQUESTS.ORDER_ID))
                    .leftJoin(CUSTOMERS)
                    .on(CUSTOMERS.ID.eq(APPOINTMENTS.CUSTOMER_ID))
                    .where(REFUND_REQUESTS.ORG_ID.eq(access.orgId()));
            var rows = "ALL".equals(status)
                    ? q.orderBy(REFUND_REQUESTS.CREATED_AT.desc()).limit(100).fetch()
                    : q.and(REFUND_REQUESTS.STATUS.eq("PENDING"))
                            .orderBy(REFUND_REQUESTS.CREATED_AT)
                            .limit(100)
                            .fetch();
            List<Item> out = new ArrayList<>();
            for (var r : rows) {
                var rr = r.into(REFUND_REQUESTS);
                long askable = rr.getStatus().equals("PENDING") ? askable(access.orgId(), rr.getOrderId()) : 0;
                out.add(new Item(
                        rr.getId(),
                        rr.getStatus(),
                        rr.getOrderId(),
                        r.get(APPOINTMENTS.ID),
                        r.get(APPOINTMENTS.REFERENCE),
                        r.get(CUSTOMERS.DISPLAY_NAME),
                        rr.getReason(),
                        rr.getMessage(),
                        rr.getRequestedMinor(),
                        rr.getApprovedMinor(),
                        askable,
                        rr.getCurrencyCode().trim(),
                        rr.getDecisionNote(),
                        rr.getCreatedAt().toInstant(),
                        rr.getDecidedAt() == null ? null : rr.getDecidedAt().toInstant()));
            }
            return out;
        });
    }

    /** How many requests wait for an answer (for the badge on the console's menu). */
    public int waiting(OrgAccess access) {
        access.require(PERMISSION);
        return transactions.execute(s -> dsl.fetchCount(
                REFUND_REQUESTS, REFUND_REQUESTS.ORG_ID.eq(access.orgId()).and(REFUND_REQUESTS.STATUS.eq("PENDING"))));
    }

    private long askable(UUID orgId, UUID orderId) {
        return refunds.tenders(orgId, orderId).stream()
                .filter(OrderRefunds::online)
                .mapToLong(Refunds.Tender::refundableMinor)
                .sum();
    }

    /**
     * Answers a request. Approving gives back {@code amountMinor} (the whole request when null, never more than was
     * asked or is left to give back) through the payments' own refund; declining needs a reason the customer is told.
     */
    public void decide(OrgAccess access, UUID requestId, boolean approve, Long amountMinor, String note, Instant now) {
        access.require(PERMISSION);
        String said = note == null ? "" : note.strip();
        if (!approve && said.length() < 3) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Tell the customer why it is declined.");
        }
        var request = transactions.execute(s -> dsl.selectFrom(REFUND_REQUESTS)
                .where(REFUND_REQUESTS.ID.eq(requestId), REFUND_REQUESTS.ORG_ID.eq(access.orgId()))
                .fetchOne());
        if (request == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such request.");
        if (!request.getStatus().equals("PENDING")) {
            throw new ApiException(ProblemCode.CONFLICT, "This request has been answered.");
        }
        long amount = 0;
        if (approve) {
            amount = amountMinor == null ? request.getRequestedMinor() : amountMinor;
            if (amount <= 0 || amount > request.getRequestedMinor()) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give back an amount up to what was asked for.");
            }
            // The money first (idempotent per request), then the answer: a failure between them is repaired by
            // answering again.
            orderRefunds.issue(
                    access,
                    request.getOrderId(),
                    new OrderRefunds.Request(
                            null,
                            amount,
                            "CUSTOMER_REQUEST",
                            said.length() >= 3 ? said : "The customer's request, approved",
                            "ORIGINAL",
                            // A problem with the service is the business's doing; the rest is the customer's choice.
                            request.getReason().equals("SERVICE_PROBLEM") ? "SERVICE_PROBLEM" : "CUSTOMER_REQUEST",
                            "request:" + requestId,
                            true),
                    now);
        }
        long given = amount;
        transactions.executeWithoutResult(s -> {
            var update = dsl.update(REFUND_REQUESTS)
                    .set(REFUND_REQUESTS.STATUS, approve ? "APPROVED" : "DECLINED")
                    .set(REFUND_REQUESTS.DECIDED_BY, access.userId())
                    .set(REFUND_REQUESTS.DECIDED_AT, now.atOffset(ZoneOffset.UTC))
                    .set(REFUND_REQUESTS.DECISION_NOTE, said.isEmpty() ? null : said);
            if (approve) update.set(REFUND_REQUESTS.APPROVED_MINOR, given);
            update.where(REFUND_REQUESTS.ID.eq(requestId))
                    .and(REFUND_REQUESTS.STATUS.eq("PENDING"))
                    .execute();
            outbox.publish(new DomainEvent(
                    "scheduling.refund_request",
                    requestId,
                    "refund_request.decided",
                    1,
                    access.orgId(),
                    Map.of(
                            "requestId",
                            requestId.toString(),
                            "orderId",
                            request.getOrderId().toString(),
                            "decision",
                            approve ? "APPROVED" : "DECLINED",
                            "approvedMinor",
                            given,
                            "currency",
                            request.getCurrencyCode().trim(),
                            "note",
                            said)));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    access.userId(),
                    access.orgId(),
                    approve ? "refund_request.approved" : "refund_request.declined",
                    "refund_request",
                    requestId.toString(),
                    null,
                    Map.of("approvedMinor", given, "requestedMinor", request.getRequestedMinor()),
                    said.isEmpty() ? null : said));
        });
    }
}
