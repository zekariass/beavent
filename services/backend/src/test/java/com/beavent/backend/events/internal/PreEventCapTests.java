package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.databind.JsonNode;

/**
 * The cap on online ticket sales before an organizer's first event has taken place (docs/04 §3, plan 6.4): the buyer is
 * told sales are paused, the organizer sees the cap in the sales report, and free tickets are not counted.
 */
class PreEventCapTests extends EventSalesTestSupport {

    @Value("${beavent.events.pre-event-sales-cap-minor}")
    long configuredCap;

    @Value("${beavent.recovery.default-exposure-cap-minor}")
    long recoveryCap;

    @Autowired
    CheckoutSweeps sweeps;

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    void setCap(Live live, long capMinor) {
        system.execute(
                "INSERT INTO trust.risk_profiles (org_id, max_outstanding_receivable_minor, currency_code)"
                        + " VALUES (?::uuid, ?, 'ETB') ON CONFLICT (org_id) DO UPDATE SET"
                        + " max_outstanding_receivable_minor = EXCLUDED.max_outstanding_receivable_minor",
                live.salon().id().toString(),
                capMinor);
    }

    JsonNode report(Live live) throws Exception {
        Call c = call(get(url(live, "/sales")), null, live.salon().owner().token());
        assertThat(c.status()).isEqualTo(200);
        return c.body();
    }

    @Test
    void theCapIsTheOneStageFiveAlreadyConfiguresAndItFollowsTheOrganizersOwnLimit() throws Exception {
        assertThat(configuredCap)
                .as("it follows the refund exposure cap unless set apart")
                .isEqualTo(recoveryCap);
        Live live = live("Cap Default", false, List.of(type("Free", "FREE", 0, 5)));
        JsonNode cap = report(live).get("salesCap");
        assertThat(cap.get("capMinor").asLong()).isEqualTo(configuredCap);
        assertThat(cap.get("soldMinor").asLong()).isZero();
        assertThat(cap.get("reached").asBoolean()).isFalse();
        setCap(live, 123_000);
        assertThat(report(live).get("salesCap").get("capMinor").asLong()).isEqualTo(123_000);
    }

    @Test
    void salesPauseAtTheCapForPaidTicketsWithAClearAnswerAndFreeOnesGoOn() throws Exception {
        Live live = live("Cap Night", true, List.of(type("Regular", "PAID", 50_000, 20), type("Free", "FREE", 0, 20)));
        String regular = typeId(live, "Regular");
        String free = typeId(live, "Free");
        setCap(live, 100_000);
        Person a = newPerson();
        Person b = newPerson();
        String quoteUrl = "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote";
        Map<String, Object> one = Map.of("items", List.of(Map.of("ticketTypeId", regular, "quantity", 1)));

        assertThat(call(post("/v1/me/event-orders"), order(live, regular, 1), a.token())
                        .status())
                .isEqualTo(201);
        assertThat(option(options(live), "Regular")).isNotNull();
        assertThat(call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                        .body()
                        .get("salesPaused")
                        .asBoolean())
                .isFalse();
        // Br 1,000 is the cap: a second ticket still fits, exactly.
        Call second = call(post("/v1/me/event-orders"), order(live, regular, 1), b.token());
        assertThat(second.status()).isEqualTo(201);
        JsonNode atCap = report(live).get("salesCap");
        assertThat(atCap.get("soldMinor").asLong()).isEqualTo(100_000);
        assertThat(atCap.get("reached").asBoolean()).isTrue();

        // One more is refused with a reason a screen can show; the price check says so too; the ticket list says it.
        Call refused = call(post("/v1/me/event-orders"), order(live, regular, 1), a.token());
        assertThat(refused.status()).isEqualTo(409);
        assertThat(refused.body().get("code").asString()).isEqualTo("CONFLICT");
        assertThat(refused.body().get("reason").asString()).isEqualTo("PRE_EVENT_SALES_CAP");
        Call quote = call(post(quoteUrl), one, null);
        assertThat(quote.status()).isEqualTo(409);
        assertThat(quote.body().get("reason").asString()).isEqualTo("PRE_EVENT_SALES_CAP");
        JsonNode tickets = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                .body();
        assertThat(tickets.get("salesPaused").asBoolean()).isTrue();

        // Free tickets take no online money: they are still sold, and what they cost is not counted.
        Call gift = call(post("/v1/me/event-orders"), order(live, free, 2), a.token());
        assertThat(gift.status()).isEqualTo(201);
        assertThat(report(live).get("salesCap").get("soldMinor").asLong()).isEqualTo(100_000);

        // An order let go gives its room back.
        assertThat(call(post("/v1/me/event-orders/" + second.text("id") + "/cancel"), null, b.token())
                        .text("status"))
                .isEqualTo("CANCELLED");
        assertThat(report(live).get("salesCap").get("reached").asBoolean()).isFalse();
        assertThat(call(post("/v1/me/event-orders"), order(live, regular, 1), a.token())
                        .status())
                .isEqualTo(201);
    }

    @Test
    void afterAnEventHasTakenPlaceTheCapNoLongerHolds() throws Exception {
        Live first = live("First Night", true, List.of(type("Free", "FREE", 0, 10)));
        setCap(first, 10_000);
        assertThat(report(first).has("salesCap")).isTrue();
        // Someone holds a ticket and the date goes by.
        assertThat(call(
                                post("/v1/me/event-orders"),
                                order(first, typeId(first, "Free"), 1),
                                newPerson().token())
                        .status())
                .isEqualTo(201);
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '3 days',"
                        + " ends_at = now() - interval '3 days' + interval '3 hours' WHERE event_id = ?::uuid",
                first.eventId());

        assertThat(report(first).has("salesCap"))
                .as("an event took place: no cap")
                .isFalse();
        Live second = liveIn(first.salon(), "Second Night", List.of(type("Big", "PAID", 500_000, 10)));
        Call big = call(
                post("/v1/me/event-orders"),
                order(second, typeId(second, "Big"), 2),
                newPerson().token());
        assertThat(big.status()).as(big.raw()).isEqualTo(201);
        assertThat(report(second).has("salesCap")).isFalse();
        assertThat(call(get("/v1/public/events/" + second.orgSlug() + "/" + second.slug() + "/tickets"), null, null)
                        .body()
                        .get("salesPaused")
                        .asBoolean())
                .isFalse();
    }

    @Test
    void aBurstOfOrdersOfOneNewOrganizerAdmitsExactlyTheCapAndTheRoomComesBackWhenOrdersAreLetGo() throws Exception {
        // Br 500 a ticket, a cap of Br 2,000 (so exactly four fit), ten buyers at the same moment.
        Live live = live("Cap Burst", true, List.of(type("Regular", "PAID", 50_000, 40)));
        String regular = typeId(live, "Regular");
        setCap(live, 200_000);
        int buyers = 10;
        List<Person> people = new ArrayList<>();
        for (int i = 0; i < buyers; i++) people.add(newPerson());

        List<Call> answers = burst(live, regular, people);
        List<Call> placed = answers.stream().filter(c -> c.status() == 201).toList();
        List<Call> refused = answers.stream().filter(c -> c.status() != 201).toList();
        assertThat(placed).as("exactly floor(cap / price) orders get in").hasSize(4);
        assertThat(refused).hasSize(buyers - 4);
        for (Call c : refused) {
            assertThat(c.status()).as(c.raw()).isEqualTo(409);
            assertThat(c.body().get("reason").asString()).isEqualTo("PRE_EVENT_SALES_CAP");
        }
        assertThat(report(live).get("salesCap").get("soldMinor").asLong()).isEqualTo(200_000);
        // What the refused orders took is gone with them: stock, rows, and no hole in the numbers of the orders left.
        assertThat(bucket(live, "reserved", regular)).isEqualTo(4);
        assertThat(count(
                        "SELECT count(*) FROM commerce.orders WHERE org_id = ?::uuid",
                        live.salon().id().toString()))
                .isEqualTo(4);
        List<String> numbers = system.resultQuery(
                        "SELECT number FROM commerce.orders WHERE org_id = ?::uuid ORDER BY number",
                        live.salon().id().toString())
                .fetch(r -> r.get(0, String.class));
        assertThat(numbers).noneMatch(n -> n.startsWith("~"));
        assertThat(numbers).doesNotHaveDuplicates();
        long first = Long.parseLong(numbers.get(0).replaceAll("\\D", ""));
        for (int i = 0; i < numbers.size(); i++) {
            assertThat(Long.parseLong(numbers.get(i).replaceAll("\\D", "")))
                    .as("gapless: " + numbers)
                    .isEqualTo(first + i);
        }

        // One order is cancelled and one runs out of time: two tickets of room come back, no more and no less.
        int cancelledBy = answers.indexOf(placed.get(0));
        assertThat(call(
                                post("/v1/me/event-orders/" + placed.get(0).text("id") + "/cancel"),
                                null,
                                people.get(cancelledBy).token())
                        .text("status"))
                .isEqualTo("CANCELLED");
        String late = placed.get(1).text("id");
        system.execute("UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", late);
        sweeps.expireUnpaid(Instant.now());
        assertThat(orderStatus(late)).isEqualTo("EXPIRED");
        assertThat(report(live).get("salesCap").get("soldMinor").asLong()).isEqualTo(100_000);

        List<Call> second = burst(live, regular, people);
        assertThat(second.stream().filter(c -> c.status() == 201).count())
                .as("room for exactly the two that were let go")
                .isEqualTo(2);
        assertThat(report(live).get("salesCap").get("soldMinor").asLong()).isEqualTo(200_000);
    }

    @Test
    void organizersNeverWaitForEachOther() throws Exception {
        Live a = live("Cap A", true, List.of(type("Regular", "PAID", 50_000, 40)));
        Live b = live("Cap B", true, List.of(type("Regular", "PAID", 50_000, 40)));
        setCap(a, 100_000);
        setCap(b, 100_000);
        List<Call> first = burst(a, typeId(a, "Regular"), List.of(newPerson(), newPerson(), newPerson()));
        List<Call> other = burst(b, typeId(b, "Regular"), List.of(newPerson(), newPerson(), newPerson()));
        assertThat(first.stream().filter(c -> c.status() == 201).count()).isEqualTo(2);
        assertThat(other.stream().filter(c -> c.status() == 201).count()).isEqualTo(2);
    }

    /** One order of one ticket from each person, all released at the same moment. */
    private List<Call> burst(Live live, String typeId, List<Person> people) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(people.size());
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> calls = new ArrayList<>();
            for (Person p : people) {
                calls.add(pool.submit(() -> {
                    go.await();
                    return place(live, typeId, 1, p.token());
                }));
            }
            go.countDown();
            List<Call> answers = new ArrayList<>();
            for (Future<Call> f : calls) answers.add(f.get());
            return answers;
        } finally {
            pool.shutdownNow();
        }
    }
}
