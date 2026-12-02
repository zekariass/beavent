package com.beavent.backend.comms.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTenants;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/** Delivery counts and queue age, read inside a transaction that is rolled back. */
class CommsGaugesTests extends ApiTestSupport {

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    @Test
    void deliveriesAreCountedByChannelAndStatusAndTheQueueHasAnAge() {
        record Read(Map<List<String>, Long> recent, Map<String, CommsGauges.Queue> queues) {}
        Read read = transactions.execute(status -> {
            UUID user = new TestTenants(system).user();
            for (String[] d : new String[][] {{"SMS", "FAILED"}, {"SMS", "SENT"}, {"EMAIL", "QUEUED"}}) {
                UUID notification = UUID.randomUUID();
                system.execute(
                        "INSERT INTO comms.notifications (id, recipient_user_id, category, template_code)"
                                + " VALUES (?, ?, 'TRANSACTIONAL', 'GAUGE_TEST')",
                        notification,
                        user);
                system.execute(
                        "INSERT INTO comms.deliveries (notification_id, channel, destination_masked, status, created_at)"
                                + " VALUES (?, ?, '•••', ?, now() - interval '30 minutes')",
                        notification,
                        d[0],
                        d[1]);
            }
            Read result = new Read(CommsGauges.recentByStatus(system, Instant.now()), CommsGauges.queues(system));
            status.setRollbackOnly();
            return result;
        });

        assertThat(read.recent().get(List.of("SMS", "FAILED"))).isGreaterThanOrEqualTo(1);
        assertThat(read.recent().get(List.of("SMS", "SENT"))).isGreaterThanOrEqualTo(1);
        assertThat(read.queues().get("EMAIL").queued()).isGreaterThanOrEqualTo(1);
        assertThat(read.queues().get("EMAIL").oldestDueSeconds()).isGreaterThanOrEqualTo(30 * 60 - 60);
    }
}
