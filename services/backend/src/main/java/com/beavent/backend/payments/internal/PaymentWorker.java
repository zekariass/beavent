package com.beavent.backend.payments.internal;

import static com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS;
import static com.beavent.db.payments.Tables.PROVIDER_ACCOUNTS;
import static com.beavent.db.payments.Tables.WEBHOOK_EVENTS;

import com.beavent.backend.payments.internal.provider.NormalizedEvent;
import com.beavent.backend.payments.internal.provider.PaymentProviderAdapter;
import com.beavent.backend.payments.internal.provider.StatusResult;
import com.beavent.backend.platform.SystemDb;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.jooq.DSLContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Keeps payments moving without anyone asking (docs/04 §7): stored provider notifications are turned into a lookup of
 * the attempt they name, and open attempts are looked up on a schedule, so a missing or early notification costs only
 * a few seconds. Both end in {@link PaymentProcessor#apply}, the same transition function.
 *
 * <h2>How it keeps up (load-test finding F1)</h2>
 *
 * The first version read 20 notifications per 2-second tick and looked each payment up one after the other inside a
 * transaction that held a connection and a row lock for the duration of the call: at most about 10 a second, whatever
 * the provider's speed, and a slow provider made it worse. Now:
 *
 * <ul>
 *   <li><b>One claim per batch.</b> A single {@code UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)} takes up
 *       to {@code batch-size} rows and sets a lease ({@code locked_until}); nothing is held while the provider is asked,
 *       so API instances share the work without waiting for each other and a crashed instance's rows are taken again
 *       when the lease ends. The same pattern claims open payments to poll (their {@code next_poll_at} is the lease).
 *   <li><b>One lookup per payment.</b> Notifications of the batch are grouped by the attempt they name; the provider is
 *       asked once per attempt, and not at all for an attempt already paid. The lookup uses our own record of the
 *       payment (the stored session id, else our reference), never an id taken from the notification.
 *   <li><b>Bounded parallelism.</b> Lookups of different payments run {@code parallelism} at a time on the worker's own
 *       threads, not on the shared scheduler thread. Notifications of one payment are never applied concurrently by this
 *       worker, and {@link PaymentProcessor#apply} locks the attempt row, so any number of workers and any order of
 *       answers leave the payment paid once.
 *   <li><b>No waiting between full batches.</b> A stored notification wakes the worker at once ({@link #wake}); the
 *       scheduled run is only the idle heartbeat and the path for other instances' notifications. Rounds repeat while a
 *       batch was full. Notifications and polling run in separate loops, so a slow batch of one never holds up the other.
 *   <li><b>Back-off.</b> A lookup that fails (provider unreachable, a bug) leaves the notification {@code FAILED} with
 *       its lease set to the retry time (2 s, then doubling to 5 minutes), eight tries in all; the payment itself is
 *       still polled meanwhile.
 * </ul>
 */
@Component
class PaymentWorker {

    private static final Logger log = LoggerFactory.getLogger(PaymentWorker.class);
    private static final int GIVE_UP_AFTER = 8;
    private static final Duration FIRST_RETRY = Duration.ofSeconds(2);
    private static final Duration LONGEST_RETRY = Duration.ofMinutes(5);

    /** A notification taken by this worker. */
    private record Claimed(UUID id, String provider, UUID attempt, Instant receivedAt, int attempts) {}

    private final DSLContext system;
    private final ActiveProvider providers;
    private final PaymentProcessor processor;
    private final PaymentMetrics metrics;
    private final PaymentsProperties.Worker settings;
    private final ExecutorService lookups;
    private final Rounds notifications = new Rounds("payment-notifications", this::processNotificationsNow);
    private final Rounds polling = new Rounds("payment-polling", this::pollOpenAttemptsNow);

    PaymentWorker(
            @SystemDb DSLContext system,
            ActiveProvider providers,
            PaymentProcessor processor,
            PaymentMetrics metrics,
            PaymentsProperties properties) {
        this.system = system;
        this.providers = providers;
        this.processor = processor;
        this.metrics = metrics;
        this.settings = properties.worker();
        this.lookups = Executors.newFixedThreadPool(Math.max(1, settings.parallelism()), threads("payment-lookup"));
    }

    private static ThreadFactory threads(String name) {
        AtomicInteger n = new AtomicInteger();
        return task -> {
            Thread thread = new Thread(task, name + "-" + n.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
    }

    @PreDestroy
    void stop() {
        notifications.stop();
        polling.stop();
        lookups.shutdown();
    }

    /** The heartbeat: makes sure a round runs at least this often (other instances' notifications, due polls). */
    @Scheduled(fixedDelayString = "${beavent.payments.worker-interval-ms:1000}")
    void run() {
        notifications.wake();
        polling.wake();
    }

    /** A notification was stored: deal with it now instead of at the next heartbeat. Returns at once. */
    void wake() {
        notifications.wake();
    }

    private int processNotificationsNow() {
        return processNotifications(Instant.now());
    }

    private int pollOpenAttemptsNow() {
        return pollOpenAttempts(Instant.now());
    }

    /**
     * One kind of work on a thread of its own (never the shared scheduler thread): rounds repeat while a batch comes back
     * full, and a request that arrives during a round makes it run again. Notifications and polling have separate loops, so a
     * slow batch of one never holds up the other.
     */
    private final class Rounds {
        private final String name;
        private final java.util.function.IntSupplier round;
        private final ExecutorService thread;
        private final AtomicBoolean running = new AtomicBoolean();
        private final AtomicBoolean again = new AtomicBoolean();

        Rounds(String name, java.util.function.IntSupplier round) {
            this.name = name;
            this.round = round;
            this.thread = Executors.newSingleThreadExecutor(threads(name));
        }

        void wake() {
            again.set(true);
            if (running.compareAndSet(false, true)) {
                try {
                    thread.execute(this::loop);
                } catch (RejectedExecutionException e) {
                    running.set(false); // shutting down
                }
            }
        }

        void stop() {
            thread.shutdown();
        }

        private void loop() {
            try {
                do {
                    again.set(false);
                    try {
                        while (round.getAsInt() >= settings.batchSize()) {
                            // a full batch: more is probably waiting, no pause
                        }
                    } catch (RuntimeException e) {
                        log.warn("Payment worker ({}) failed; it runs again shortly", name, e);
                    }
                } while (again.get());
            } finally {
                running.set(false);
                if (again.get()) wake();
            }
        }
    }

    // --- notifications ----------------------------------------------------------------------------------------------

    /**
     * Claims one batch of stored notifications and deals with them.
     *
     * @return how many were claimed
     */
    int processNotifications(Instant now) {
        List<Claimed> claimed = claimNotifications(now);
        if (claimed.isEmpty()) return 0;
        Map<UUID, List<Claimed>> byAttempt = new LinkedHashMap<>();
        List<Claimed> unmatched = new ArrayList<>();
        for (Claimed row : claimed) {
            UUID attempt;
            try {
                attempt = row.attempt() != null ? row.attempt() : resolve(row);
            } catch (RuntimeException e) {
                failed(List.of(row), e);
                continue;
            }
            if (attempt == null) unmatched.add(row);
            else byAttempt.computeIfAbsent(attempt, a -> new ArrayList<>()).add(row);
        }
        done(unmatched, "IGNORED", "no matching payment attempt");
        List<CompletableFuture<Void>> pending = new ArrayList<>();
        byAttempt.forEach(
                (attempt, rows) -> pending.add(CompletableFuture.runAsync(() -> deal(attempt, rows), lookups)));
        CompletableFuture.allOf(pending.toArray(CompletableFuture[]::new)).join();
        return claimed.size();
    }

    /**
     * Takes up to a batch of waiting notifications, oldest first, and leases them. Rows another instance holds are
     * skipped, not waited for; rows in back-off (their lease is the retry time) are not due yet.
     */
    private List<Claimed> claimNotifications(Instant now) {
        OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
        var due = system.select(WEBHOOK_EVENTS.ID)
                .from(WEBHOOK_EVENTS)
                .where(WEBHOOK_EVENTS.STATUS.in("RECEIVED", "FAILED"))
                .and(WEBHOOK_EVENTS.LOCKED_UNTIL.isNull().or(WEBHOOK_EVENTS.LOCKED_UNTIL.le(at)))
                .orderBy(WEBHOOK_EVENTS.RECEIVED_AT)
                .limit(settings.batchSize())
                .forUpdate()
                .skipLocked();
        return system.update(WEBHOOK_EVENTS)
                .set(WEBHOOK_EVENTS.LOCKED_UNTIL, now.plus(settings.lease()).atOffset(ZoneOffset.UTC))
                .where(WEBHOOK_EVENTS.ID.in(due))
                .returning(
                        WEBHOOK_EVENTS.ID,
                        WEBHOOK_EVENTS.PROVIDER_CODE,
                        WEBHOOK_EVENTS.ATTEMPT_ID,
                        WEBHOOK_EVENTS.RECEIVED_AT,
                        WEBHOOK_EVENTS.ATTEMPTS)
                .fetch()
                .map(r -> new Claimed(
                        r.getId(),
                        r.getProviderCode(),
                        r.getAttemptId(),
                        r.getReceivedAt().toInstant(),
                        r.getAttempts()));
    }

    /** The attempt a notification stored without one names (signed notifications, and rows from before the column). */
    private UUID resolve(Claimed row) {
        PaymentProviderAdapter adapter = providers.byCode(row.provider()).orElse(null);
        if (adapter == null) return null;
        String payload = system.select(WEBHOOK_EVENTS.PAYLOAD)
                .from(WEBHOOK_EVENTS)
                .where(WEBHOOK_EVENTS.ID.eq(row.id()))
                .fetchOne(r -> r.get(WEBHOOK_EVENTS.PAYLOAD).data());
        if (payload == null) return null;
        for (NormalizedEvent event : adapter.parseNotification(payload.getBytes(StandardCharsets.UTF_8))) {
            if (!event.kind().equals("COLLECTION")) continue;
            UUID attempt = attemptOf(event);
            if (attempt != null) return attempt;
        }
        return null;
    }

    private UUID attemptOf(NormalizedEvent event) {
        if (event.reference() != null) {
            try {
                UUID id = UUID.fromString(event.reference());
                if (system.fetchExists(PAYMENT_ATTEMPTS, PAYMENT_ATTEMPTS.ID.eq(id))) return id;
            } catch (IllegalArgumentException ignored) {
                // not ours
            }
        }
        if (event.providerReference() != null) {
            return system.select(PAYMENT_ATTEMPTS.ID)
                    .from(PAYMENT_ATTEMPTS)
                    .where(PAYMENT_ATTEMPTS.PROVIDER_REFERENCE.eq(event.providerReference()))
                    .limit(1)
                    .fetchOne(PAYMENT_ATTEMPTS.ID);
        }
        return null;
    }

    /**
     * Looks the payment up once for all the notifications that name it and applies the answer. The notification only
     * says where to look; the lookup with our key decides (nothing in an unsigned ArifPay notification is trusted).
     */
    private void deal(UUID attempt, List<Claimed> rows) {
        try {
            var stored = system.select(
                            PAYMENT_ATTEMPTS.STATUS,
                            PAYMENT_ATTEMPTS.PROVIDER_REFERENCE,
                            PROVIDER_ACCOUNTS.PROVIDER_CODE)
                    .from(PAYMENT_ATTEMPTS)
                    .join(PROVIDER_ACCOUNTS)
                    .on(PROVIDER_ACCOUNTS.ID.eq(PAYMENT_ATTEMPTS.PROVIDER_ACCOUNT_ID))
                    .where(PAYMENT_ATTEMPTS.ID.eq(attempt))
                    .fetchOne();
            if (stored == null) {
                done(rows, "IGNORED", "no matching payment attempt");
                return;
            }
            String status = stored.value1();
            // A payment already recorded as paid is final: nothing a provider says changes it (see
            // PaymentProcessor.apply).
            if (!status.equals("SUCCEEDED") && !status.equals("SUCCEEDED_DUPLICATE")) {
                PaymentProviderAdapter adapter =
                        providers.byCode(stored.value3()).orElse(null);
                if (adapter == null) {
                    done(rows, "IGNORED", "provider not configured");
                    return;
                }
                StatusResult result = stored.value2() != null
                        ? adapter.queryCollection(stored.value2())
                        : adapter.findCollection(attempt.toString());
                if (result != null) processor.apply(attempt, result, Instant.now());
            }
            done(rows, "PROCESSED", null);
        } catch (RuntimeException e) {
            log.warn("Notifications for attempt {} could not be processed: {}", attempt, e.getMessage());
            failed(rows, e);
        }
    }

    private void done(List<Claimed> rows, String status, String note) {
        if (rows.isEmpty()) return;
        Instant now = Instant.now();
        var finished = system.update(WEBHOOK_EVENTS)
                .set(WEBHOOK_EVENTS.STATUS, status)
                .set(WEBHOOK_EVENTS.PROCESSED_AT, now.atOffset(ZoneOffset.UTC))
                .set(WEBHOOK_EVENTS.LAST_ERROR, note)
                .set(WEBHOOK_EVENTS.ATTEMPTS, WEBHOOK_EVENTS.ATTEMPTS.plus(1))
                .set(WEBHOOK_EVENTS.LOCKED_UNTIL, (OffsetDateTime) null)
                .where(WEBHOOK_EVENTS.ID.in(rows.stream().map(Claimed::id).toList()))
                .and(WEBHOOK_EVENTS.STATUS.in("RECEIVED", "FAILED"))
                .returning(WEBHOOK_EVENTS.PROVIDER_CODE, WEBHOOK_EVENTS.RECEIVED_AT)
                .fetch();
        for (var row : finished) {
            metrics.webhookProcessed(
                    row.getProviderCode(), status, row.getReceivedAt().toInstant(), now);
        }
    }

    /** Leaves the notifications to be tried again later (back-off), or gives up after the last try. */
    private void failed(List<Claimed> rows, RuntimeException e) {
        Instant now = Instant.now();
        for (Claimed row : rows) {
            boolean dead = row.attempts() + 1 >= GIVE_UP_AFTER;
            metrics.webhookFailed(row.provider(), dead);
            system.update(WEBHOOK_EVENTS)
                    .set(WEBHOOK_EVENTS.STATUS, dead ? "DEAD" : "FAILED")
                    .set(WEBHOOK_EVENTS.ATTEMPTS, WEBHOOK_EVENTS.ATTEMPTS.plus(1))
                    .set(WEBHOOK_EVENTS.LAST_ERROR, String.valueOf(e.getMessage()))
                    .set(
                            WEBHOOK_EVENTS.LOCKED_UNTIL,
                            now.plus(backoff(row.attempts())).atOffset(ZoneOffset.UTC))
                    .where(WEBHOOK_EVENTS.ID.eq(row.id()))
                    .execute();
        }
    }

    /** 2 s after the first failure, doubling, never more than 5 minutes. */
    static Duration backoff(int failuresSoFar) {
        long seconds = FIRST_RETRY.toSeconds() << Math.min(Math.max(failuresSoFar, 0), 10);
        return Duration.ofSeconds(Math.min(seconds, LONGEST_RETRY.toSeconds()));
    }

    // --- polling ----------------------------------------------------------------------------------------------------

    /**
     * Claims one batch of open attempts that are due and looks them up. {@code next_poll_at} doubles as the lease: the
     * claim pushes it out, and every way of finishing a look sets the next one.
     *
     * @return how many were claimed
     */
    int pollOpenAttempts(Instant now) {
        var due = system.select(PAYMENT_ATTEMPTS.ID)
                .from(PAYMENT_ATTEMPTS)
                .where(PAYMENT_ATTEMPTS.STATUS.in("CREATED", "AWAITING_CUSTOMER", "PROCESSING", "UNKNOWN"))
                .and(PAYMENT_ATTEMPTS.NEXT_POLL_AT.le(now.atOffset(ZoneOffset.UTC)))
                .orderBy(PAYMENT_ATTEMPTS.NEXT_POLL_AT)
                .limit(settings.batchSize())
                .forUpdate()
                .skipLocked();
        List<UUID> ids = system.update(PAYMENT_ATTEMPTS)
                .set(PAYMENT_ATTEMPTS.NEXT_POLL_AT, now.plus(settings.lease()).atOffset(ZoneOffset.UTC))
                .where(PAYMENT_ATTEMPTS.ID.in(due))
                .returning(PAYMENT_ATTEMPTS.ID)
                .fetch(PAYMENT_ATTEMPTS.ID);
        List<CompletableFuture<Void>> pending = new ArrayList<>();
        for (UUID id : ids) {
            pending.add(CompletableFuture.runAsync(
                    () -> {
                        try {
                            processor.poll(id, Instant.now());
                        } catch (RuntimeException e) {
                            log.warn("Polling attempt {} failed: {}", id, e.getMessage());
                        }
                    },
                    lookups));
        }
        CompletableFuture.allOf(pending.toArray(CompletableFuture[]::new)).join();
        return ids.size();
    }
}
