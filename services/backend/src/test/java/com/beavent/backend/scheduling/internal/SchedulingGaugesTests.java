package com.beavent.backend.scheduling.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTenants;
import com.beavent.backend.platform.SystemDb;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/** Holds and unpaid orders past their time, read inside a transaction that is rolled back. */
class SchedulingGaugesTests extends ApiTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    @Autowired
    CalendarStream streams;

    @Test
    void aHoldThatRanOutAndWasNotReleasedShowsAsOverdue() {
        SchedulingGauges.Overdue overdue = transactions.execute(status -> {
            TestTenants tenants = new TestTenants(system);
            UUID org = tenants.organization(tenants.user());
            system.execute(
                    "INSERT INTO scheduling.holds (org_id, holder_key, expires_at, status)"
                            + " VALUES (?, 'gauge-test', now() - interval '2 hours', 'ACTIVE')",
                    org);
            SchedulingGauges.Overdue read = SchedulingGauges.overdueHolds(system);
            status.setRollbackOnly();
            return read;
        });

        assertThat(overdue.count()).isGreaterThanOrEqualTo(1);
        assertThat(overdue.oldestSeconds()).isGreaterThanOrEqualTo(2 * 3600 - 60);
    }

    @Test
    void ordersAndStreamsReadWithoutError() {
        assertThat(SchedulingGauges.overdueOrders(system).count()).isGreaterThanOrEqualTo(0);
        assertThat(SchedulingGauges.activeHolds(system)).isGreaterThanOrEqualTo(0);
        assertThat(streams.connections()).isGreaterThanOrEqualTo(0);
    }
}
