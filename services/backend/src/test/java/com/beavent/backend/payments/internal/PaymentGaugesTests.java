package com.beavent.backend.payments.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTenants;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/** Payment success rate, polling backlog and notification backlog, read inside transactions that are rolled back. */
class PaymentGaugesTests extends ApiTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    /** One attempt that ended as told, on its own intent (a payment can succeed only once). */
    static void attempt(DSLContext db, UUID org, UUID account, String status, String failureCode, String completedAt) {
        UUID intent = UUID.randomUUID();
        db.execute(
                "INSERT INTO payments.payment_intents (id, org_id, purpose, collection_mode, amount_minor, currency_code,"
                        + " idempotency_key) VALUES (?, ?, 'PAYMENT_LINK', 'PLATFORM_COLLECTS', 10000, 'ETB', ?)",
                intent,
                org,
                "gauge-" + intent);
        db.execute(
                "INSERT INTO payments.payment_attempts (org_id, intent_id, provider_account_id, method_code, interaction,"
                        + " amount_minor, currency_code, status, failure_code, idempotency_key, completed_at)"
                        + " VALUES (?, ?, ?, 'PROVIDER_CHECKOUT', 'REDIRECT', 10000, 'ETB', ?, ?, ?, ?::timestamptz)",
                org,
                intent,
                account,
                status,
                failureCode,
                "gauge-attempt-" + intent,
                completedAt);
    }

    @Test
    void attemptsAreCountedByProviderAndByWhoseFaultTheFailureWas() {
        Map<List<String>, Long> counted = transactions.execute(status -> {
            UUID org = new TestTenants(system).organization(new TestTenants(system).user());
            UUID account = system.resultQuery("SELECT id FROM payments.provider_accounts ORDER BY created_at LIMIT 1")
                    .fetchOne(0, UUID.class);
            String provider = system.resultQuery(
                            "SELECT provider_code FROM payments.provider_accounts WHERE id = ?", account)
                    .fetchOne(0, String.class);
            String recently = Instant.now().minusSeconds(120).toString();
            attempt(system, org, account, "SUCCEEDED", null, recently);
            attempt(system, org, account, "SUCCEEDED_DUPLICATE", null, recently);
            attempt(system, org, account, "FAILED", "PROVIDER_UNAVAILABLE", recently);
            attempt(system, org, account, "FAILED", "CUSTOMER_DECLINED", recently);
            attempt(system, org, account, "EXPIRED", null, recently);
            // Finished long ago: outside the one-hour window.
            attempt(
                    system,
                    org,
                    account,
                    "FAILED",
                    "PROVIDER_UNAVAILABLE",
                    Instant.now().minusSeconds(3 * 3600).toString());
            Map<List<String>, Long> read = PaymentGauges.attemptsByOutcome(system, Instant.now());
            status.setRollbackOnly();
            return read.entrySet().stream()
                    .filter(e -> e.getKey().getFirst().equals(provider))
                    .collect(java.util.stream.Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        });

        // Other tests may have attempts of their own in the same hour, so each outcome is at least what was made here.
        for (String outcome : List.of("SUCCEEDED", "DUPLICATE", "FAILED_PLATFORM", "FAILED_CUSTOMER", "EXPIRED")) {
            assertThat(counted.entrySet().stream()
                            .filter(e -> e.getKey().get(1).equals(outcome))
                            .mapToLong(Map.Entry::getValue)
                            .sum())
                    .as(outcome)
                    .isGreaterThanOrEqualTo(1);
        }
    }

    @Test
    void notificationsWaitingAndGivenUpOnAreCounted() {
        PaymentGauges.Webhooks webhooks = transactions.execute(status -> {
            String account = system.resultQuery("SELECT provider_code FROM payments.provider_accounts LIMIT 1")
                    .fetchOne(0, String.class);
            for (String[] row :
                    new String[][] {{"RECEIVED", "2 hours"}, {"FAILED", "10 minutes"}, {"DEAD", "1 hour"}}) {
                system.execute(
                        "INSERT INTO payments.webhook_events (provider_code, dedupe_key, signature_valid, payload, status,"
                                + " received_at) VALUES (?, ?, true, '{}'::jsonb, ?, now() - ?::interval)",
                        account,
                        "gauge-" + UUID.randomUUID(),
                        row[0],
                        row[1]);
            }
            PaymentGauges.Webhooks read = PaymentGauges.webhooks(system, Instant.now());
            status.setRollbackOnly();
            return read;
        });

        assertThat(webhooks.pendingByStatus().get("RECEIVED")).isGreaterThanOrEqualTo(1);
        assertThat(webhooks.pendingByStatus().get("FAILED")).isGreaterThanOrEqualTo(1);
        assertThat(webhooks.oldestPendingAgeSeconds()).isGreaterThanOrEqualTo(2 * 3600 - 60);
        assertThat(webhooks.deadRecently()).isGreaterThanOrEqualTo(1);
    }

    @Test
    void theLookupBacklogReadsWithoutError() {
        PaymentGauges.Polling polling = PaymentGauges.polling(system);

        assertThat(polling.open()).isGreaterThanOrEqualTo(polling.due());
        assertThat(polling.oldestDueAgeSeconds()).isGreaterThanOrEqualTo(0);
    }
}
