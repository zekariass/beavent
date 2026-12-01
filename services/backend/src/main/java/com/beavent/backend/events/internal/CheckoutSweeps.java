package com.beavent.backend.events.internal;

import com.beavent.backend.payments.Payments;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Orders for tickets that were not paid in time (plan 6.4): the tickets go back on sale, the order closes and the
 * payment stops. A payment that still arrives is a late payment ({@link EventFulfilment}). Idempotent and claimed with
 * {@code SKIP LOCKED}, so several API instances can run it at once.
 */
@Component
class CheckoutSweeps {

    private static final int BATCH = 100;
    private static final Logger log = LoggerFactory.getLogger(CheckoutSweeps.class);

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Outbox outbox;
    private final Payments payments;

    CheckoutSweeps(
            @SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Outbox outbox, Payments payments) {
        this.system = system;
        this.transactions = transactions;
        this.outbox = outbox;
        this.payments = payments;
    }

    @Scheduled(fixedDelayString = "${beavent.events.sweep-interval-ms:30000}")
    void run() {
        try {
            expireUnpaid(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Ticket order sweep failed; it runs again shortly", e);
        }
    }

    /** Closes the orders whose payment window has ended; answers how many. */
    int expireUnpaid(Instant now) {
        return transactions.execute(status -> {
            var due = system.resultQuery("""
                            SELECT o.id, o.org_id FROM commerce.orders o
                             WHERE o.status = 'PENDING_PAYMENT' AND o.expires_at <= ?::timestamptz
                               AND EXISTS (SELECT 1 FROM commerce.order_lines l
                                            WHERE l.order_id = o.id AND l.line_type = 'TICKET')
                             ORDER BY o.expires_at LIMIT ? FOR UPDATE OF o SKIP LOCKED
                            """, now.atOffset(ZoneOffset.UTC).toString(), BATCH)
                    .fetch();
            for (Record o : due) {
                UUID orderId = o.get("id", UUID.class);
                UUID orgId = o.get("org_id", UUID.class);
                OrderInventory.release(system, orgId, orderId, null);
                close(system, orgId, orderId, "EXPIRED", null, now);
                payments.cancel(orgId, orderId, "EXPIRED");
                outbox.publish(new DomainEvent(
                        "events.order", orderId, "event_order.expired", 1, orgId, Map.of("orderId", orderId)));
            }
            return due.size();
        });
    }

    /** Closes an order that was waiting for payment. */
    static void close(DSLContext db, UUID orgId, UUID orderId, String orderStatus, UUID actor, Instant now) {
        db.execute(
                "UPDATE commerce.orders SET status = ?, cancelled_at = ?::timestamptz, cancel_reason = ?,"
                        + " version = version + 1, updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'",
                orderStatus,
                now.atOffset(ZoneOffset.UTC).toString(),
                orderStatus.equals("EXPIRED") ? "Not paid in time" : "Cancelled before payment",
                orderId);
        db.execute(
                "INSERT INTO commerce.order_status_history (org_id, order_id, from_status, to_status, actor_user_id,"
                        + " actor_kind) VALUES (?, ?, 'PENDING_PAYMENT', ?, ?, ?)",
                orgId,
                orderId,
                orderStatus,
                actor,
                actor == null ? "SYSTEM" : "CUSTOMER");
    }
}
