package com.beavent.backend.platform.messaging;

import static com.beavent.db.platform.Tables.OUTBOX;
import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.ApiTestSupport;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

/** The outbox backlog numbers, read inside a transaction that is rolled back so nothing is left behind. */
class OutboxGaugesTests extends ApiTestSupport {

    @Autowired
    @com.beavent.backend.platform.SystemDb
    TransactionTemplate transactions;

    @Test
    void anUnpublishedEventThatHasFailedBeforeShowsInTheBacklogAndTheFailingCount() {
        OutboxGauges.Reading reading = transactions.execute(status -> {
            system.insertInto(OUTBOX)
                    .set(OUTBOX.AGGREGATE_TYPE, "test.aggregate")
                    .set(OUTBOX.AGGREGATE_ID, UUID.randomUUID())
                    .set(OUTBOX.EVENT_TYPE, "test.gauge")
                    .set(OUTBOX.PAYLOAD, org.jooq.JSONB.valueOf("{}"))
                    .set(OUTBOX.OCCURRED_AT, OffsetDateTime.now().minusHours(3))
                    .set(OUTBOX.ATTEMPTS, (short) 2)
                    .execute();
            OutboxGauges.Reading read = OutboxGauges.read(system);
            status.setRollbackOnly();
            return read;
        });

        // Other tests' events may be in the table too, so only what this one event guarantees is asserted.
        assertThat(reading.backlog()).isGreaterThanOrEqualTo(1);
        assertThat(reading.failing()).isGreaterThanOrEqualTo(1);
        assertThat(reading.oldestAgeSeconds()).isGreaterThanOrEqualTo(3 * 3600 - 60);
    }
}
