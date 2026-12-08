package com.beavent.backend.payments.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestAddresses;
import com.beavent.backend.TestTenants;
import com.beavent.backend.payments.FakeArifPay;
import com.beavent.backend.payments.internal.provider.StatusResult;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * The payment notification path (plan 9.1 findings F1 and F4): the worker claims and deals with notifications in
 * batches, asks the provider once per payment, applies the answer once however many workers race, and retries with
 * back-off; the endpoint does not store notifications that name none of our payments, keeps one hint waiting per
 * payment, and refuses requests over its limits or while too many are waiting.
 *
 * <p>The background worker of the shared context runs all the time, so nothing here depends on how many rows a call of
 * the test processed: rows the test wants to deal with itself are leased far ahead (the background worker leaves them
 * alone) and handed to {@code processNotifications} with a later clock; everything else waits for the state to be
 * reached, and the intake tests run inside a transaction that is rolled back.
 */
class PaymentNotificationTests extends ApiTestSupport {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @Autowired
    FakeArifPay arifpay;

    @Autowired
    PaymentWorker worker;

    @Autowired
    PaymentProcessor processor;

    @Autowired
    ActiveProvider providers;

    @Autowired
    ProviderAccounts accounts;

    @Autowired
    PaymentMetrics metrics;

    @Autowired
    PaymentsProperties properties;

    @Autowired
    RateLimiter limiter;

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    /** One payment attempt with its session at the (fake) provider. */
    record Payment(UUID attempt, UUID intent, String session) {}

    private Payment payment(boolean paid, String providerReference, OffsetDateTime nextPollAt) throws Exception {
        TestTenants tenants = new TestTenants(system);
        UUID org = tenants.organization(tenants.user());
        UUID account = system.resultQuery(
                        "SELECT id FROM payments.provider_accounts WHERE provider_code = 'ARIFPAY' AND owner = 'PLATFORM'")
                .fetchOne(0, UUID.class);
        UUID attempt = UUID.randomUUID();
        UUID intent = UUID.randomUUID();
        String body = "{\"nonce\":\"" + attempt + "\",\"items\":[{\"name\":\"t\",\"quantity\":1,\"price\":100.00}],"
                + "\"notifyUrl\":\"http://127.0.0.1/none\"}";
        HttpResponse<String> created = HTTP.send(
                HttpRequest.newBuilder(URI.create(arifpay.url() + "/api/checkout/session"))
                        .header("x-arifpay-key", FakeArifPay.KEY)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        JsonNode answer = json.readTree(created.body());
        String session = answer.path("data").path("sessionId").asString();
        assertThat(session).isNotBlank();
        if (paid) arifpay.pay(attempt.toString());
        system.execute(
                "INSERT INTO payments.payment_intents (id, org_id, purpose, collection_mode, amount_minor, currency_code,"
                        + " status, idempotency_key, expires_at) VALUES (?, ?, 'PAYMENT_LINK', 'PLATFORM_COLLECTS', 10000,"
                        + " 'ETB', 'REQUIRES_ACTION', ?, now() + interval '1 hour')",
                intent,
                org,
                "notif-" + intent);
        system.execute(
                "INSERT INTO payments.payment_attempts (id, org_id, intent_id, provider_account_id, method_code,"
                        + " interaction, amount_minor, currency_code, status, provider_reference, idempotency_key,"
                        + " next_poll_at) VALUES (?, ?, ?, ?, 'PROVIDER_CHECKOUT', 'REDIRECT', 10000, 'ETB',"
                        + " 'AWAITING_CUSTOMER', ?, ?, ?::timestamptz)",
                attempt,
                org,
                intent,
                account,
                providerReference != null ? providerReference : session,
                "notif-attempt-" + attempt,
                nextPollAt == null ? null : nextPollAt.toString());
        return new Payment(attempt, intent, session);
    }

    private String body(Payment p, int variant) {
        return "{\"sessionId\":\"" + p.session() + "\",\"nonce\":\"" + p.attempt()
                + "\",\"transactionStatus\":\"SUCCESS\",\"variant\":" + variant + "}";
    }

    /**
     * A stored notification of the payment that the background worker leaves alone (leased for an hour) and that sorts
     * before any other row, so a call with a clock two hours ahead takes it first.
     */
    private UUID leasedHint(Payment p, int variant) {
        UUID id = UUID.randomUUID();
        system.execute(
                "INSERT INTO payments.webhook_events (id, provider_code, dedupe_key, signature_valid, payload, status,"
                        + " attempt_id, received_at, locked_until) VALUES (?, 'ARIFPAY', ?, false, ?::jsonb, 'RECEIVED',"
                        + " ?, now() - interval '1 year', now() + interval '1 hour')",
                id,
                "hint-" + id,
                body(p, variant),
                p.attempt());
        return id;
    }

    private static Instant later() {
        return Instant.now().plus(Duration.ofHours(2));
    }

    private String attemptStatus(Payment p) {
        return system.resultQuery("SELECT status FROM payments.payment_attempts WHERE id = ?", p.attempt())
                .fetchOne(0, String.class);
    }

    private String hintStatus(UUID id) {
        return system.resultQuery("SELECT status FROM payments.webhook_events WHERE id = ?", id)
                .fetchOne(0, String.class);
    }

    private long lookupsOf(Payment p) {
        return arifpay.calls.stream()
                .filter(c -> c.startsWith("GET /api/checkout/session/" + p.session() + " "))
                .count();
    }

    private static void waitFor(String what, BooleanSupplier condition) throws InterruptedException {
        long until = System.currentTimeMillis() + 60_000;
        while (System.currentTimeMillis() < until) {
            if (condition.getAsBoolean()) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Timed out waiting for: " + what);
    }

    // --- the worker --------------------------------------------------------------------------------------------

    @Test
    void aBatchOfNotificationsIsDealtWithInOneRound() throws Exception {
        List<Payment> payments = new ArrayList<>();
        List<UUID> hints = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            Payment p = payment(true, null, null);
            payments.add(p);
            hints.add(leasedHint(p, 0));
        }

        worker.processNotifications(later());

        // One call, no waiting: only this call can have taken the rows.
        for (int i = 0; i < payments.size(); i++) {
            assertThat(attemptStatus(payments.get(i))).as("payment %d", i).isEqualTo("SUCCEEDED");
            assertThat(hintStatus(hints.get(i))).as("notification %d", i).isEqualTo("PROCESSED");
        }
        // Each intent was captured once.
        for (Payment p : payments) {
            assertThat(system.resultQuery(
                                    "SELECT captured_minor FROM payments.payment_intents WHERE id = ?", p.intent())
                            .fetchOne(0, Long.class))
                    .isEqualTo(10_000L);
        }
    }

    @Test
    void oneLookupServesEveryNotificationOfAPaymentAndAPaidPaymentIsNotLookedUpAgain() throws Exception {
        Payment p = payment(true, null, null);
        List<UUID> hints = new ArrayList<>();
        for (int i = 0; i < 5; i++) hints.add(leasedHint(p, i));

        worker.processNotifications(later());

        assertThat(attemptStatus(p)).isEqualTo("SUCCEEDED");
        for (UUID id : hints) assertThat(hintStatus(id)).isEqualTo("PROCESSED");
        assertThat(lookupsOf(p)).as("five notifications, one lookup").isEqualTo(1);

        // Another one after the payment was recorded: acknowledged without asking the provider.
        UUID late = leasedHint(p, 99);
        worker.processNotifications(later());
        assertThat(hintStatus(late)).isEqualTo("PROCESSED");
        assertThat(lookupsOf(p)).isEqualTo(1);
    }

    @Test
    void aNotificationCannotSendTheLookupToAnotherSession() throws Exception {
        Payment unpaid = payment(false, null, null);
        Payment other = payment(true, null, null);
        // Names the unpaid payment's nonce but another payment's session id, as someone who knows a nonce might.
        UUID forged = UUID.randomUUID();
        system.execute(
                "INSERT INTO payments.webhook_events (id, provider_code, dedupe_key, signature_valid, payload, status,"
                        + " attempt_id, received_at, locked_until) VALUES (?, 'ARIFPAY', ?, false, ?::jsonb, 'RECEIVED',"
                        + " ?, now() - interval '1 year', now() + interval '1 hour')",
                forged,
                "forged-" + forged,
                "{\"sessionId\":\"" + other.session() + "\",\"nonce\":\"" + unpaid.attempt()
                        + "\",\"transactionStatus\":\"SUCCESS\"}",
                unpaid.attempt());

        worker.processNotifications(later());

        assertThat(hintStatus(forged)).isEqualTo("PROCESSED");
        // The lookup used the unpaid payment's own session, so it is neither paid nor marked as a mismatch.
        assertThat(attemptStatus(unpaid)).isEqualTo("AWAITING_CUSTOMER");
        assertThat(lookupsOf(other)).isZero();
    }

    @Test
    void severalWorkersConfirmAPaymentOnce() throws Exception {
        Payment p = payment(true, null, null);
        StatusResult paid = providers.adapter().queryCollection(p.session());
        int workers = 8;
        ExecutorService pool = Executors.newFixedThreadPool(workers);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<?>> done = new ArrayList<>();
            for (int i = 0; i < workers; i++) {
                done.add(pool.submit(() -> {
                    go.await();
                    processor.apply(p.attempt(), paid, Instant.now());
                    return null;
                }));
            }
            go.countDown();
            for (Future<?> f : done) f.get();
        } finally {
            pool.shutdownNow();
        }

        assertThat(attemptStatus(p)).isEqualTo("SUCCEEDED");
        assertThat(system.resultQuery("SELECT captured_minor FROM payments.payment_intents WHERE id = ?", p.intent())
                        .fetchOne(0, Long.class))
                .as("captured once, not once per worker")
                .isEqualTo(10_000L);
        assertThat(system.fetchCount(
                        com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS,
                        com.beavent.db.payments.Tables.PAYMENT_ATTEMPTS.INTENT_ID.eq(p.intent())))
                .isEqualTo(1);
        assertThat(system.resultQuery("SELECT count(*) FROM payments.refunds WHERE intent_id = ?", p.intent())
                        .fetchOne(0, Integer.class))
                .as("nothing is refunded as a duplicate")
                .isLessThanOrEqualTo(1);
    }

    @Test
    void aLookupThatFailsLeavesTheNotificationForALaterRetry() throws Exception {
        // The attempt names a session the provider does not know, so every lookup fails.
        Payment p = payment(false, "NO-SUCH-SESSION-" + UUID.randomUUID(), null);
        UUID hint = leasedHint(p, 0);
        try {
            worker.processNotifications(later());

            var row = system.resultQuery(
                            "SELECT status, attempts, locked_until, last_error FROM payments.webhook_events WHERE id = ?",
                            hint)
                    .fetchOne();
            assertThat(row.get("status", String.class)).isEqualTo("FAILED");
            assertThat(row.get("attempts", Integer.class)).isEqualTo(1);
            assertThat(row.get("last_error", String.class)).isNotBlank();
            // Back-off: not claimable at once; the lease is the retry time.
            Instant retryAt = row.get("locked_until", OffsetDateTime.class).toInstant();
            assertThat(retryAt)
                    .isAfter(Instant.now().minusSeconds(1))
                    .isBefore(Instant.now().plusSeconds(30));
        } finally {
            system.execute("DELETE FROM payments.webhook_events WHERE id = ?", hint);
        }
    }

    @Test
    void theRetryDelayDoublesAndStopsGrowing() {
        assertThat(PaymentWorker.backoff(0)).isEqualTo(Duration.ofSeconds(2));
        assertThat(PaymentWorker.backoff(1)).isEqualTo(Duration.ofSeconds(4));
        assertThat(PaymentWorker.backoff(2)).isEqualTo(Duration.ofSeconds(8));
        assertThat(PaymentWorker.backoff(7)).isEqualTo(Duration.ofSeconds(256));
        assertThat(PaymentWorker.backoff(8)).isEqualTo(Duration.ofMinutes(5));
        assertThat(PaymentWorker.backoff(30)).isEqualTo(Duration.ofMinutes(5));
    }

    @Test
    void openPaymentsAreClaimedAndLookedUpInABatch() throws Exception {
        List<Payment> payments = new ArrayList<>();
        // Due long ago, so they sort first; the background worker may take them as well, once each.
        OffsetDateTime due = OffsetDateTime.now(ZoneOffset.UTC).minusYears(1);
        for (int i = 0; i < 6; i++) payments.add(payment(true, null, due));

        worker.pollOpenAttempts(Instant.now());

        waitFor(
                "every open payment is looked up and recorded",
                () -> payments.stream().allMatch(p -> attemptStatus(p).equals("SUCCEEDED")));
        for (Payment p : payments) {
            assertThat(system.resultQuery(
                                    "SELECT captured_minor FROM payments.payment_intents WHERE id = ?", p.intent())
                            .fetchOne(0, Long.class))
                    .isEqualTo(10_000L);
        }
    }

    @Test
    void aStoredNotificationWakesTheWorkerAndConfirmsThePayment() throws Exception {
        Payment p = payment(true, null, null);

        Call answer = call(post("/v1/hooks/arifpay").header("X-Forwarded-For", TestAddresses.next()), body(p, 1), null);

        assertThat(answer.status()).isEqualTo(200);
        waitFor("the payment is recorded", () -> attemptStatus(p).equals("SUCCEEDED"));
        waitFor(
                "the notification is dealt with",
                () -> system
                        .resultQuery("SELECT status FROM payments.webhook_events WHERE attempt_id = ?", p.attempt())
                        .fetch(0, String.class)
                        .stream()
                        .allMatch("PROCESSED"::equals));
    }

    // --- the endpoint ------------------------------------------------------------------------------------------

    private WebhookInbox inbox(RateLimiter limits, int perAddress, int overall, int maxWaiting) {
        PaymentsProperties tuned = new PaymentsProperties(
                properties.provider(),
                properties.environment(),
                properties.requireSellerReadiness(),
                properties.notifyBaseUrl(),
                properties.balanceLinkTtl(),
                properties.connectTimeout(),
                properties.readTimeout(),
                properties.arifpay(),
                properties.chapa(),
                properties.worker(),
                new PaymentsProperties.Hooks(perAddress, overall, maxWaiting));
        return new WebhookInbox(system, providers, accounts, json, metrics, limits, worker, tuned);
    }

    private WebhookInbox inbox() {
        return inbox(limiter, 1_000_000, 1_000_000, 1_000_000);
    }

    private static byte[] bytes(String s) {
        return s.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    private int stored(UUID attempt) {
        return system.resultQuery("SELECT count(*) FROM payments.webhook_events WHERE attempt_id = ?", attempt)
                .fetchOne(0, Integer.class);
    }

    /** Runs the check on data that is never committed: the background worker cannot see it. */
    private void inRolledBackTransaction(Runnable work) {
        transactions.executeWithoutResult(status -> {
            try {
                work.run();
            } finally {
                status.setRollbackOnly();
            }
        });
    }

    @Test
    void aNotificationThatNamesNoPaymentOfOursIsAcknowledgedAndNotStored() {
        String nonce = UUID.randomUUID().toString();
        String unknown =
                "{\"sessionId\":\"S-" + nonce + "\",\"nonce\":\"" + nonce + "\",\"transactionStatus\":\"SUCCESS\"}";
        inRolledBackTransaction(() -> {
            WebhookInbox inbox = inbox();
            assertThat(inbox.receive("ARIFPAY", bytes(unknown), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.UNKNOWN_PAYMENT);
            // Anything else a stranger sends is the same: no session, no nonce, a nonce that is not a payment of ours.
            for (String junk : List.of(
                    "{}",
                    "{\"hello\":\"world\"}",
                    "{\"nonce\":\"not-a-uuid\"}",
                    "{\"nonce\":\"" + UUID.randomUUID() + "\"}",
                    "{\"data\":{\"sessionId\":\"JUNK" + nonce + "\"}}")) {
                assertThat(inbox.receive("ARIFPAY", bytes(junk), Map.of(), TestAddresses.next()))
                        .as(junk)
                        .isEqualTo(WebhookInbox.Outcome.UNKNOWN_PAYMENT);
            }
            assertThat(system.resultQuery(
                                    "SELECT count(*) FROM payments.webhook_events WHERE payload::text LIKE ?",
                                    "%" + nonce + "%")
                            .fetchOne(0, Integer.class))
                    .isZero();
        });
    }

    @Test
    void aNotificationForOneOfOurPaymentsIsStoredAndOnlyOneHintWaitsPerPayment() throws Exception {
        Payment p = payment(false, null, null);
        inRolledBackTransaction(() -> {
            WebhookInbox inbox = inbox();
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.STORED);
            // A different body for the same payment, naming the payment by nonce or by session only.
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 2)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.DUPLICATE);
            assertThat(inbox.receive(
                            "ARIFPAY",
                            bytes("{\"sessionId\":\"" + p.session() + "\",\"transactionStatus\":\"PENDING\"}"),
                            Map.of(),
                            TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.DUPLICATE);
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.DUPLICATE);
            assertThat(stored(p.attempt())).isEqualTo(1);
            var row = system.resultQuery(
                            "SELECT status, signature_valid, attempt_id FROM payments.webhook_events"
                                    + " WHERE attempt_id = ?",
                            p.attempt())
                    .fetchOne();
            assertThat(row.get("status", String.class)).isEqualTo("RECEIVED");
            assertThat(row.get("signature_valid", Boolean.class)).isFalse();

            // Once a worker has claimed it (it is being looked up), a new hint may carry news: it is stored.
            system.execute(
                    "UPDATE payments.webhook_events SET locked_until = now() + interval '1 minute' WHERE attempt_id = ?",
                    p.attempt());
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 3)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.STORED);
            assertThat(stored(p.attempt())).isEqualTo(2);
        });
    }

    @Test
    void requestsOverTheAddressOrTheGlobalLimitAreRefusedAndALimiterOutageLetsThemThrough() throws Exception {
        Payment p = payment(false, null, null);
        Map<String, Integer> hits = new ConcurrentHashMap<>();
        RateLimiter counting = (key, limit, window) -> {
            if (hits.merge(key, 1, Integer::sum) > limit) throw new ApiException(ProblemCode.RATE_LIMITED);
        };
        String mine = TestAddresses.next();
        String yours = TestAddresses.next();
        inRolledBackTransaction(() -> {
            // Three a minute from one address, six overall.
            WebhookInbox inbox = inbox(counting, 3, 6, 1_000_000);
            for (int i = 0; i < 3; i++) {
                assertThat(inbox.receive("ARIFPAY", bytes(body(p, i)), Map.of(), mine))
                        .isNotEqualTo(WebhookInbox.Outcome.RATE_LIMITED);
            }
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 4)), Map.of(), mine))
                    .as("the fourth from one address")
                    .isEqualTo(WebhookInbox.Outcome.RATE_LIMITED);
            // Another address is not affected (this was the fifth request overall)...
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 5)), Map.of(), yours))
                    .isNotEqualTo(WebhookInbox.Outcome.RATE_LIMITED);
            // ...until the whole endpoint is over its limit, whoever asks (an address that is made up each time too).
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 6)), Map.of(), TestAddresses.next()))
                    .isNotEqualTo(WebhookInbox.Outcome.RATE_LIMITED);
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 7)), Map.of(), TestAddresses.next()))
                    .as("the request over the global limit")
                    .isEqualTo(WebhookInbox.Outcome.RATE_LIMITED);

            // A limiter that is down must not drop a provider's notifications.
            RateLimiter down = (key, limit, window) -> {
                throw new IllegalStateException("Redis is down");
            };
            assertThat(inbox(down, 1, 1, 1_000_000).receive("ARIFPAY", bytes(body(p, 8)), Map.of(), mine))
                    .isNotEqualTo(WebhookInbox.Outcome.RATE_LIMITED);
        });
    }

    @Test
    void whileTooManyNotificationsWaitNewOnesAreRefusedBeforeTheyAreStored() throws Exception {
        Payment p = payment(false, null, null);
        Payment other = payment(false, null, null);
        inRolledBackTransaction(() -> {
            // One waiting notification (ours, uncommitted) is the whole allowance.
            leasedHint(other, 0);
            WebhookInbox full = inbox(limiter, 1_000_000, 1_000_000, 1);
            assertThat(full.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.BACKLOG_FULL);
            assertThat(stored(p.attempt())).isZero();

            // A guard with room lets the same notification in.
            WebhookInbox roomy = inbox(limiter, 1_000_000, 1_000_000, 1_000_000);
            assertThat(roomy.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.STORED);
        });
    }

    @Test
    void aDeliveryOfTheSameBodyIsStillStoredOnce() throws Exception {
        Payment p = payment(false, null, null);
        inRolledBackTransaction(() -> {
            WebhookInbox inbox = inbox();
            // The first is waiting, the second has the same bytes: replays are never stored twice, whatever the state.
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.STORED);
            system.execute(
                    "UPDATE payments.webhook_events SET locked_until = now() + interval '1 minute' WHERE attempt_id = ?",
                    p.attempt());
            assertThat(inbox.receive("ARIFPAY", bytes(body(p, 1)), Map.of(), TestAddresses.next()))
                    .isEqualTo(WebhookInbox.Outcome.DUPLICATE);
            assertThat(stored(p.attempt())).isEqualTo(1);
        });
    }
}
