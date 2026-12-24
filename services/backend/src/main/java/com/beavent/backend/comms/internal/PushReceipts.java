package com.beavent.backend.comms.internal;

import com.beavent.backend.platform.PushGateway;
import com.beavent.backend.platform.SystemDb;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Checks what became of every push the provider accepted. Expo says "ok" at once and only later whether Apple or Google
 * took the message, so a phone that uninstalled the app shows up here, not at send time. A receipt of
 * {@code DeviceNotRegistered} makes the phone forget its token; every other error is counted
 * ({@code beavent.push.receipt.errors}) and logged: {@code InvalidCredentials} (the Apple or Google key in the Expo
 * project is wrong or expired; every push fails until it is fixed) is logged as an error. Expo keeps receipts for 24
 * hours: a ticket with none by then is marked EXPIRED. Runs often and claims rows with a short lease, so two instances
 * do not fetch the same ones.
 */
@Component
class PushReceipts {

    private static final Logger log = LoggerFactory.getLogger(PushReceipts.class);
    private static final Duration LEASE = Duration.ofMinutes(5);
    private static final Duration EXPIRES_AFTER = Duration.ofHours(24);
    private static final Duration KEEP = Duration.ofDays(7);
    private static final int BATCH = 1000;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final PushGateway push;
    private final MeterRegistry meters;

    PushReceipts(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            PushGateway push,
            MeterRegistry meters) {
        this.system = system;
        this.transactions = transactions;
        this.push = push;
        this.meters = meters;
    }

    @Scheduled(fixedDelayString = "${beavent.push.receipts-interval-ms:60000}")
    void run() {
        try {
            sweep(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Push receipt check failed; it runs again shortly", e);
        }
    }

    /** One round; returns how many receipts were settled. */
    int sweep(Instant now) {
        Map<String, String> due = claim(now);
        if (due.isEmpty()) return 0;
        Map<String, PushGateway.Receipt> receipts = push.receipts(due.keySet());
        int settled = 0;
        for (var ticket : due.entrySet()) {
            PushGateway.Receipt receipt = receipts.get(ticket.getKey());
            if (receipt == null) {
                if (expired(ticket.getKey(), now)) {
                    system.execute(
                            "UPDATE comms.push_receipts SET status = 'EXPIRED', checked_at = now() WHERE ticket_id = ?",
                            ticket.getKey());
                    settled++;
                }
                continue; // no receipt yet; the lease runs out and it is asked for again
            }
            settled++;
            if (receipt.ok()) {
                system.execute(
                        "UPDATE comms.push_receipts SET status = 'OK', checked_at = now() WHERE ticket_id = ?",
                        ticket.getKey());
                continue;
            }
            transactions.executeWithoutResult(status -> {
                system.execute(
                        "UPDATE comms.push_receipts SET status = 'ERROR', error = ?, checked_at = now()"
                                + " WHERE ticket_id = ?",
                        receipt.error(),
                        ticket.getKey());
                if ("DeviceNotRegistered".equals(receipt.error())) {
                    system.execute(
                            "UPDATE iam.devices SET push_token = NULL, updated_at = now() WHERE push_token = ?",
                            ticket.getValue());
                }
            });
            meters.counter("beavent.push.receipt.errors", "error", receipt.error())
                    .increment();
            if ("InvalidCredentials".equals(receipt.error())) {
                log.error("Expo reports InvalidCredentials: the Apple (APNs) or Google (FCM) credentials in the Expo"
                        + " project are missing or wrong, so pushes to that app are not delivered");
            } else if (!"DeviceNotRegistered".equals(receipt.error())) {
                log.warn("Push receipt error: {}", receipt.error());
            }
        }
        system.execute(
                "DELETE FROM comms.push_receipts WHERE status <> 'PENDING' AND created_at < ?::timestamptz",
                now.minus(KEEP).atOffset(ZoneOffset.UTC).toString());
        return settled;
    }

    /** The due tickets and their tokens, leased so no other instance takes them for a few minutes. */
    private Map<String, String> claim(Instant now) {
        return transactions.execute(status -> {
            var rows = system.resultQuery(
                            "SELECT id, ticket_id, push_token FROM comms.push_receipts WHERE status = 'PENDING'"
                                    + " AND check_after <= ?::timestamptz ORDER BY check_after LIMIT ? FOR UPDATE SKIP LOCKED",
                            now.atOffset(ZoneOffset.UTC).toString(),
                            BATCH)
                    .fetch();
            Map<String, String> due = new HashMap<>();
            List<UUID> ids = rows.getValues("id", UUID.class);
            for (var r : rows) due.put(r.get("ticket_id", String.class), r.get("push_token", String.class));
            if (!ids.isEmpty()) {
                system.execute(
                        "UPDATE comms.push_receipts SET check_after = ?::timestamptz WHERE id = ANY (?)",
                        now.plus(LEASE).atOffset(ZoneOffset.UTC).toString(),
                        ids.toArray(UUID[]::new));
            }
            return due;
        });
    }

    private boolean expired(String ticketId, Instant now) {
        OffsetDateTime created = system.resultQuery(
                        "SELECT created_at FROM comms.push_receipts WHERE ticket_id = ?", ticketId)
                .fetchOne(0, OffsetDateTime.class);
        return created != null && created.toInstant().isBefore(now.minus(EXPIRES_AFTER));
    }
}
