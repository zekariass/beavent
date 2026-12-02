package com.beavent.backend.payments.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTenants;
import com.beavent.backend.platform.SystemDb;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/** Float, receivables, refund queue and reconciliation numbers, read inside transactions that are rolled back. */
class FinanceGaugesTests extends ApiTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    private UUID anAccount() {
        return system.resultQuery("SELECT id FROM payments.provider_accounts ORDER BY created_at LIMIT 1")
                .fetchOne(0, UUID.class);
    }

    @Test
    void theRefundFloatIsReadWithItsProviderMarketAndCurrency() {
        FinanceGauges.FloatRow row = transactions.execute(status -> {
            UUID account = anAccount();
            system.execute(
                    "INSERT INTO payments.refund_float (provider_account_id, currency_code, available_minor, minimum_minor,"
                            + " low, low_since, checked_at) VALUES (?, 'ETB', 1500, 5000, true, now(), now() - interval '2 minutes')"
                            + " ON CONFLICT (provider_account_id) DO UPDATE SET currency_code = 'ETB', available_minor = 1500,"
                            + " minimum_minor = 5000, low = true, low_since = now(), checked_at = now() - interval '2 minutes'",
                    account);
            String provider = system.resultQuery(
                            "SELECT provider_code FROM payments.provider_accounts WHERE id = ?", account)
                    .fetchOne(0, String.class);
            FinanceGauges.FloatRow read = FinanceGauges.refundFloat(system).stream()
                    .filter(f -> f.provider().equals(provider))
                    .findFirst()
                    .orElseThrow();
            status.setRollbackOnly();
            return read;
        });

        assertThat(row.market()).isEqualTo("ET");
        assertThat(row.currency()).isEqualTo("ETB");
        assertThat(row.available()).isEqualTo(1500);
        assertThat(row.minimum()).isEqualTo(5000);
        assertThat(row.low()).isTrue();
        assertThat(row.checkedAgeSeconds()).isBetween(100.0, 600.0);
    }

    @Test
    void whatASellerOwesIsGroupedByHowLongSinceTheirBalanceMoved() {
        Map<List<String>, Long> owed = new HashMap<>();
        Map<List<String>, Long> sellers = new HashMap<>();
        transactions.executeWithoutResult(status -> {
            TestTenants tenants = new TestTenants(system);
            UUID org = tenants.organization(tenants.user());
            UUID account = UUID.randomUUID();
            system.execute(
                    "INSERT INTO ledger.accounts (id, owner_type, org_id, code, currency_code, normal_side)"
                            + " VALUES (?, 'ORGANIZATION', ?, 'SELLER_RECEIVABLE', 'ETB', 'DEBIT')",
                    account,
                    org);
            system.execute(
                    "INSERT INTO ledger.balances (account_id, org_id, balance_minor, updated_at)"
                            + " VALUES (?, ?, 12345, now() - interval '100 days')"
                            + " ON CONFLICT (account_id) DO UPDATE SET balance_minor = 12345, updated_at = now() - interval '100 days'",
                    account,
                    org);
            FinanceGauges.receivables(system, owed, sellers);
            status.setRollbackOnly();
        });

        List<String> key = List.of("SELLER_RECEIVABLE", "ETB", "90d+");
        assertThat(owed.get(key)).isGreaterThanOrEqualTo(12345);
        assertThat(sellers.get(key)).isGreaterThanOrEqualTo(1);
    }

    @Test
    void unexplainedStatementLinesAndBalanceDifferencesAreCountedWithTheirAge() {
        Map<List<String>, Long> count = new HashMap<>();
        Map<List<String>, Double> oldest = new HashMap<>();
        Map<List<String>, Double> importAge = new HashMap<>();
        transactions.executeWithoutResult(status -> {
            UUID account = anAccount();
            // A period nobody else uses, so the statement's unique key cannot clash.
            LocalDate from = LocalDate.of(2090, 1, 1)
                    .plusDays(ThreadLocalRandom.current().nextInt(100_000));
            UUID statement = UUID.randomUUID();
            system.execute(
                    "INSERT INTO payments.provider_statements (id, provider_account_id, period, currency_code, source,"
                            + " closing_balance_minor, ledger_balance_minor, difference_minor)"
                            + " VALUES (?, ?, daterange(?::date, (?::date + 1)), 'ETB', 'UPLOAD', 900, 1000, -100)",
                    statement,
                    account,
                    from.toString(),
                    from.toString());
            system.execute(
                    "INSERT INTO payments.statement_lines (statement_id, provider_reference, line_type, amount_minor,"
                            + " occurred_at, match_status) VALUES (?, 'gauge-ref', 'COLLECTION', 500,"
                            + " now() - interval '3 days', 'UNMATCHED')",
                    statement);
            FinanceGauges.reconciliationExceptions(system, count, oldest);
            importAge.putAll(FinanceGauges.statementAges(system));
            status.setRollbackOnly();
        });

        assertThat(count.get(List.of("UNMATCHED"))).isGreaterThanOrEqualTo(1);
        assertThat(oldest.get(List.of("UNMATCHED"))).isGreaterThanOrEqualTo(3 * 86400 - 60);
        assertThat(count.get(List.of("BALANCE_DIFFERENCE"))).isGreaterThanOrEqualTo(1);
        assertThat(importAge).isNotEmpty();
    }

    @Test
    void theRefundQueueReadsWithoutError() {
        Map<List<String>, Long> count = new HashMap<>();
        Map<List<String>, Long> amount = new HashMap<>();
        Map<List<String>, Double> oldest = new HashMap<>();

        FinanceGauges.openRefunds(system, count, amount, oldest);

        assertThat(count.keySet()).isEqualTo(amount.keySet()).isEqualTo(oldest.keySet());
    }
}
