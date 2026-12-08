package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.jooq.Record;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * Many payments of one on-sale confirmed at the same moment (docs/ops/load-test-report.md §7): the stock rows of the date
 * are locked only for the end of each confirmation, and the door-manifest number is given at commit. What must not
 * change: every paid order stands exactly once, with exactly its tickets; the counters agree with the movements; nothing
 * is oversold; the manifest numbers of the event run 1..n without a gap or a repeat; every ledger posting balances and
 * the balances agree with the entries; a repeated check changes nothing; and a payment that arrives after its reservation
 * ran out, in the middle of the others, takes its tickets again.
 */
class ConcurrentConfirmationTests extends EventSalesTestSupport {

    private static final int ORDERS = 8;
    private static final int EACH = 2;

    @Autowired
    CheckoutSweeps sweeps;

    @Test
    void paymentsOfOneOnSaleConfirmedTogetherTakeExactlyWhatWasReservedOnce() throws Exception {
        int capacity = ORDERS * EACH;
        Live live = live("Busy Night", true, List.of(type("Regular", "PAID", 1_000, capacity)));
        String regular = typeId(live, "Regular");

        List<Person> buyers = new ArrayList<>();
        List<String> orders = new ArrayList<>();
        List<String> attempts = new ArrayList<>();
        for (int i = 0; i < ORDERS; i++) {
            Person buyer = newPerson();
            Call placed = place(live, regular, EACH, buyer.token());
            assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
            buyers.add(buyer);
            orders.add(placed.text("id"));
            attempts.add(call(post("/v1/me/event-orders/" + placed.text("id") + "/payment"), Map.of(), buyer.token())
                    .text("attemptId"));
        }
        // Every ticket is reserved: one more order finds none.
        assertThat(place(live, regular, 1, newPerson().token()).status()).isEqualTo(409);

        // The last buyer is too slow: the reservation runs out and the tickets go back on sale, nobody takes them, and
        // the payment arrives at the same moment as everybody else's.
        int lateIndex = ORDERS - 1;
        String late = orders.get(lateIndex);
        system.execute("UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", late);
        sweeps.expireUnpaid(Instant.now());
        assertThat(orderStatus(late)).isEqualTo("EXPIRED");
        assertThat(bucket(live, "reserved", regular)).isEqualTo(capacity - EACH);
        for (int i = 0; i < ORDERS; i++) {
            if (i == lateIndex) arifpay.session(attempts.get(i)).status = "SUCCESS"; // the page was still open
            else arifpay.pay(attempts.get(i));
        }

        // Everyone (twice: a double tap) asks at once; the late payment is found through its notification.
        ExecutorService pool = Executors.newFixedThreadPool(ORDERS * 2);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> checks = new ArrayList<>();
            List<Future<?>> others = new ArrayList<>();
            for (int i = 0; i < ORDERS; i++) {
                String order = orders.get(i);
                String token = buyers.get(i).token();
                if (i == lateIndex) {
                    String nonce = attempts.get(i);
                    others.add(pool.submit(() -> {
                        go.await();
                        notify(nonce);
                        return null;
                    }));
                    continue;
                }
                for (int twice = 0; twice < 2; twice++) {
                    checks.add(pool.submit(() -> {
                        go.await();
                        return call(post("/v1/me/event-orders/" + order + "/payment/check"), null, token);
                    }));
                }
            }
            go.countDown();
            for (Future<Call> check : checks) {
                Call answer = check.get();
                assertThat(answer.status()).as(String.valueOf(answer.body())).isEqualTo(200);
                assertThat(answer.text("status")).isEqualTo("CONFIRMED");
            }
            for (Future<?> other : others) other.get();
        } finally {
            pool.shutdownNow();
        }
        waitFor(
                "the late payment takes its tickets again",
                () -> orderStatus(late).equals("CONFIRMED"));

        assertExactlyOnce(live, regular, orders, attempts);

        // Asking again changes nothing.
        for (int i = 0; i < ORDERS; i++) {
            if (i == lateIndex) continue;
            Call again = call(
                    post("/v1/me/event-orders/" + orders.get(i) + "/payment/check"),
                    null,
                    buyers.get(i).token());
            assertThat(again.text("status")).isEqualTo("CONFIRMED");
        }
        notify(attempts.get(lateIndex));
        assertExactlyOnce(live, regular, orders, attempts);
    }

    private void assertExactlyOnce(Live live, String regular, List<String> orders, List<String> attempts) {
        int tickets = ORDERS * EACH;
        String event = live.eventId();
        for (String order : orders) {
            assertThat(orderStatus(order)).isEqualTo("CONFIRMED");
            assertThat(count(
                            "SELECT count(*) FROM platform.outbox WHERE aggregate_id = ?::uuid"
                                    + " AND event_type = 'event_order.confirmed'",
                            order))
                    .as("the order is announced once")
                    .isEqualTo(1);
        }
        // Stock: every unit sold once, nothing reserved, held or oversold, and the counters are the movements' sum.
        assertThat(bucket(live, "sold", regular)).isEqualTo(tickets);
        assertThat(bucket(live, "reserved", regular)).isZero();
        assertThat(bucket(live, "held", regular)).isZero();
        assertThat(count("""
                        SELECT count(*) FROM events.inventory_buckets b
                         WHERE b.event_id = ?::uuid
                           AND (b.sold <> (SELECT coalesce(sum(CASE m.kind WHEN 'RETURN' THEN -m.quantity
                                                                ELSE m.quantity END), 0)
                                             FROM events.inventory_movements m
                                            WHERE m.bucket_id = b.id
                                              AND m.kind IN ('CONFIRM','SELL','HOLD_SELL','RETURN'))
                                OR b.reserved <> (SELECT coalesce(sum(CASE m.kind WHEN 'RESERVE' THEN m.quantity
                                                                    ELSE -m.quantity END), 0)
                                                    FROM events.inventory_movements m
                                                   WHERE m.bucket_id = b.id
                                                     AND m.kind IN ('RESERVE','RELEASE','CONFIRM'))
                                OR b.sold + b.reserved + b.held > coalesce(b.capacity, b.sold + b.reserved + b.held))
                        """, event))
                .as("every bucket's counters are the sum of its movements, within capacity")
                .isZero();
        // Tickets: one per unit, each with a manifest number of its own, 1..n in a row, and the counter at n.
        assertThat(count("SELECT count(*) FROM events.tickets WHERE event_id = ?::uuid AND status = 'VALID'", event))
                .isEqualTo(tickets);
        assertThat(count(
                        "SELECT count(DISTINCT (order_line_id, unit_index, admission_index)) FROM events.tickets"
                                + " WHERE event_id = ?::uuid",
                        event))
                .isEqualTo(tickets);
        Record numbers = system.resultQuery(
                        "SELECT min(manifest_seq), max(manifest_seq), count(DISTINCT manifest_seq), count(*)"
                                + " FROM events.tickets WHERE event_id = ?::uuid",
                        event)
                .fetchOne();
        assertThat(numbers.get(0, Long.class)).isEqualTo(1L);
        assertThat(numbers.get(1, Long.class)).isEqualTo((long) tickets);
        assertThat(numbers.get(2, Integer.class)).isEqualTo(tickets);
        assertThat(count("SELECT seq FROM events.manifest_counters WHERE event_id = ?::uuid", event))
                .isEqualTo(tickets);
        // Money: one capture per payment, nothing refunded, every posting balanced, every balance its entries' sum.
        for (String attempt : attempts) {
            assertThat(count(
                            "SELECT count(*) FROM ledger.transactions WHERE idempotency_key = ?", "capture:" + attempt))
                    .isEqualTo(1);
            assertThat(count("SELECT count(*) FROM payments.refunds WHERE attempt_id = ?::uuid", attempt))
                    .isZero();
        }
        assertThat(count("""
                        SELECT count(*) FROM (
                          SELECT t.id FROM ledger.transactions t JOIN ledger.entries e ON e.transaction_id = t.id
                           WHERE t.payment_attempt_id = ANY (?::uuid[])
                           GROUP BY t.id HAVING sum(e.amount_minor) <> 0) x
                        """, (Object) attempts.toArray(String[]::new))).isZero();
        assertThat(count("""
                        SELECT count(*) FROM ledger.balances b
                         WHERE b.org_id = ?::uuid
                           AND b.balance_minor <> (SELECT sum(e.amount_minor) FROM ledger.entries e
                                                    WHERE e.account_id = b.account_id)
                        """, live.salon().id().toString()))
                .as("the seller's balances are the sum of their entries")
                .isZero();
    }
}
