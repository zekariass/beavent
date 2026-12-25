package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * The waitlist of a sold-out ticket type and "remind me" (B7): joining, offers in join order when tickets come back (a
 * refund here), buying with the offer, an offer that runs out and moves on, leaving, the organizer turning it off, and
 * many offers, sweeps and buyers at once never selling more than there is.
 */
class EventWaitlistTests extends EventSalesTestSupport {

    @Autowired
    EventWaitlistService waitlist;

    @Autowired
    TicketTriggers triggers;

    // --- helpers ----------------------------------------------------------------------------------------------

    void settings(Live live, boolean waitlistOn) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("refundPolicy", "UNTIL_1_DAY");
        body.put("maxTicketsPerOrder", 10);
        body.put("waitlist", waitlistOn);
        body.put("transfers", true);
        body.put("askMarketingConsent", false);
        Call saved = call(
                put(path(live.salon(), "/" + live.eventId() + "/settings")),
                body,
                live.salon().owner().token());
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
    }

    Call join(Live live, String typeId, int quantity, boolean consent, String token) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("organizerSlug", live.orgSlug());
        body.put("eventSlug", live.slug());
        body.put("ticketTypeId", typeId);
        body.put("quantity", quantity);
        body.put("consent", consent);
        return call(post("/v1/me/event-waitlist"), body, token);
    }

    Call buyFromOffer(Live live, String typeId, int quantity, String offerId, String token) throws Exception {
        Map<String, Object> body = new HashMap<>(order(live, typeId, quantity));
        body.put("waitlistOfferId", offerId);
        return call(post("/v1/me/event-orders"), body, token);
    }

    JsonNode entry(String id, String token) throws Exception {
        Call c = call(get("/v1/me/event-waitlist/" + id), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    /** A refund of some units of the order's ticket line, as the refund service records it, then its places go back. */
    void refund(String orderId, int units) {
        system.execute(
                "UPDATE commerce.order_lines SET refunded_quantity = refunded_quantity + ? WHERE order_id = ?::uuid"
                        + " AND line_type = 'TICKET'",
                units,
                orderId);
        triggers.returnPlaces(UUID.fromString(orderId));
    }

    /**
     * The offers made on this event's waitlist (in one status, or all): a sweep goes over every event, so what it returns
     * counts other tests' offers too.
     */
    int offers(Live live, String status) {
        return count(
                "SELECT count(*) FROM commerce.waitlist_offers o JOIN commerce.waitlist_entries w ON w.id = o.entry_id"
                        + " WHERE w.occurrence_id = ? AND (?::text IS NULL OR o.status = ?::text)",
                live.occurrenceId(),
                status,
                status);
    }

    int used(Live live, String typeId) {
        return bucket(live, "sold", typeId) + bucket(live, "reserved", typeId) + bucket(live, "held", typeId);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aSoldOutTypeTakesAWaitlistAndARefundedTicketIsOfferedToTheFirstPersonWhoBuysIt() throws Exception {
        Live live = live("Waitlist Night", false, List.of(type("Floor", "FREE", 0, 2), type("Balcony", "FREE", 0, 5)));
        String floor = typeId(live, "Floor");
        String balcony = typeId(live, "Balcony");
        Person first = newPerson();
        Person b = newPerson();
        Person c = newPerson();

        // No waitlist until the organizer keeps one.
        Call bought = place(live, floor, 2, first.token());
        assertThat(bought.status()).as(String.valueOf(bought.body())).isEqualTo(201);
        assertThat(join(live, floor, 1, true, b.token()).status()).isEqualTo(409);
        settings(live, true);
        JsonNode tickets = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                .body();
        assertThat(tickets.get("waitlist").asBoolean()).isTrue();
        assertThat(option(tickets.get("items"), "Floor").get("state").asString())
                .isEqualTo("SOLD_OUT");

        // Joining needs the person's agreement, a sold-out type and a number within the order limits.
        assertThat(join(live, floor, 1, false, b.token()).status()).isEqualTo(400);
        assertThat(join(live, balcony, 1, true, b.token()).status())
                .as("on sale: buy it")
                .isEqualTo(409);
        assertThat(join(live, floor, 11, true, b.token()).status()).isEqualTo(400);
        Call joined = join(live, floor, 1, true, b.token());
        assertThat(joined.status()).as(String.valueOf(joined.body())).isEqualTo(201);
        assertThat(joined.text("status")).isEqualTo("WAITING");
        assertThat(joined.body().get("position").asInt()).isEqualTo(1);
        assertThat(join(live, floor, 1, true, b.token()).text("id"))
                .as("joining again answers the same entry")
                .isEqualTo(joined.text("id"));
        Call second = join(live, floor, 2, true, c.token());
        assertThat(second.body().get("position").asInt()).isEqualTo(2);
        assertThat(call(get("/v1/me/event-waitlist"), null, b.token()).body().get("items"))
                .hasSize(1);

        // Nothing is free yet: the sweep offers nothing.
        waitlist.sweep(Instant.now());
        assertThat(offers(live, null)).isZero();

        // One ticket is refunded: its place goes back, but the public cannot take it from the people waiting.
        refund(bought.text("id"), 1);
        assertThat(bucket(live, "sold", floor)).isEqualTo(1);
        assertThat(option(options(live), "Floor").get("state").asString()).isEqualTo("SOLD_OUT");
        assertThat(place(live, floor, 1, newPerson().token()).status()).isEqualTo(409);
        refund(bought.text("id"), 0); // repeating the return gives nothing back twice
        assertThat(bucket(live, "sold", floor)).isEqualTo(1);

        // The first person gets the offer, held for them; the second still waits.
        waitlist.sweep(Instant.now());
        assertThat(offers(live, "OPEN")).isEqualTo(1);
        JsonNode offered = entry(joined.text("id"), b.token());
        assertThat(offered.get("status").asString()).isEqualTo("OFFERED");
        assertThat(offered.get("offer").get("quantity").asInt()).isEqualTo(1);
        assertThat(offered.get("offer").get("status").asString()).isEqualTo("OPEN");
        assertThat(bucket(live, "held", floor)).isEqualTo(1);
        assertThat(entry(second.text("id"), c.token()).get("status").asString()).isEqualTo("WAITING");
        waitlist.sweep(Instant.now());
        assertThat(offers(live, null)).as("an offer is made once").isEqualTo(1);
        String offerId = offered.get("offer").get("id").asString();
        waitFor(
                "the offer message",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE template_code = 'EVENT_WAITLIST_OFFER'"
                                        + " AND dedupe_key = ?",
                                "EVENT_WAITLIST_OFFER:" + offerId)
                        == 1);

        // The organizer sees the counts and the open offer, without names.
        JsonNode overview = call(
                        get(path(live.salon(), "/" + live.eventId() + "/waitlist")),
                        null,
                        live.salon().owner().token())
                .body();
        assertThat(overview.get("enabled").asBoolean()).isTrue();
        assertThat(overview.get("offerMinutes").asInt()).isEqualTo(30);
        assertThat(overview.get("types").get(0).get("waitingPeople").asInt()).isEqualTo(1);
        assertThat(overview.get("types").get(0).get("waitingTickets").asInt()).isEqualTo(2);
        assertThat(overview.get("types").get(0).get("offeredTickets").asInt()).isEqualTo(1);
        assertThat(overview.get("offers")).hasSize(1);
        assertThat(call(get(path(live.salon(), "/" + live.eventId() + "/waitlist")), null, b.token())
                        .status())
                .as("someone outside the organization does not see it exists")
                .isEqualTo(404);

        // Somebody else cannot use the offer; the person cannot buy more than it holds, or other tickets with it.
        assertThat(buyFromOffer(live, floor, 1, offerId, c.token()).status()).isEqualTo(404);
        assertThat(buyFromOffer(live, floor, 2, offerId, b.token()).status()).isEqualTo(400);
        assertThat(buyFromOffer(live, balcony, 1, offerId, b.token()).status()).isEqualTo(400);

        // They buy it: the hold becomes the order's, nothing is counted twice.
        Call mine = buyFromOffer(live, floor, 1, offerId, b.token());
        assertThat(mine.status()).as(String.valueOf(mine.body())).isEqualTo(201);
        assertThat(mine.text("status")).isEqualTo("CONFIRMED");
        assertThat(bucket(live, "held", floor)).isZero();
        assertThat(bucket(live, "sold", floor)).isEqualTo(2);
        JsonNode converted = entry(joined.text("id"), b.token());
        assertThat(converted.get("status").asString()).isEqualTo("CONVERTED");
        assertThat(converted.get("closedReason").asString()).isEqualTo("BOUGHT");
        assertThat(converted.get("offer").get("status").asString()).isEqualTo("ACCEPTED");
        assertThat(converted.get("offer").get("orderId").asString()).isEqualTo(mine.text("id"));
        assertThat(buyFromOffer(live, floor, 1, offerId, b.token()).status())
                .as("an offer buys once")
                .isEqualTo(409);
        assertThat(count(
                        "SELECT count(*) FROM platform.audit_log WHERE action = 'event.waitlist_offered'"
                                + " AND target_id = ?",
                        offerId))
                .isEqualTo(1);
    }

    @Test
    void anOfferThatIsNotUsedRunsOutAndGoesToTheNextPersonAndLeavingLetsItGo() throws Exception {
        Live live = live("Short Hold", false, List.of(type("Seat", "FREE", 0, 1)));
        String seat = typeId(live, "Seat");
        settings(live, true);
        Call bought = place(live, seat, 1, newPerson().token());
        Person b = newPerson();
        Person c = newPerson();
        Person d = newPerson();
        String bEntry = join(live, seat, 1, true, b.token()).text("id");
        String cEntry = join(live, seat, 1, true, c.token()).text("id");
        String dEntry = join(live, seat, 1, true, d.token()).text("id");

        refund(bought.text("id"), 1);
        Instant now = Instant.now();
        waitlist.sweep(now);
        assertThat(offers(live, "OPEN")).isEqualTo(1);
        String bOffer = entry(bEntry, b.token()).get("offer").get("id").asString();

        // Thirty minutes later the offer ran out: the ticket goes to the next person in the same sweep.
        waitlist.sweep(now.plus(Duration.ofMinutes(31)));
        assertThat(offers(live, "OPEN")).isEqualTo(1);
        assertThat(offers(live, null)).isEqualTo(2);
        JsonNode gone = entry(bEntry, b.token());
        assertThat(gone.get("status").asString()).isEqualTo("EXPIRED");
        assertThat(gone.get("closedReason").asString()).isEqualTo("OFFER_EXPIRED");
        assertThat(gone.get("offer").get("status").asString()).isEqualTo("EXPIRED");
        assertThat(buyFromOffer(live, seat, 1, bOffer, b.token()).status()).isEqualTo(409);
        assertThat(entry(cEntry, c.token()).get("status").asString()).isEqualTo("OFFERED");
        assertThat(bucket(live, "held", seat)).isEqualTo(1);

        // The second person leaves: the offer is let go and the third person is offered the ticket.
        assertThat(call(delete("/v1/me/event-waitlist/" + cEntry), null, c.token())
                        .status())
                .isEqualTo(204);
        JsonNode left = entry(cEntry, c.token());
        assertThat(left.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(left.get("closedReason").asString()).isEqualTo("LEFT");
        assertThat(left.get("offer").get("status").asString()).isEqualTo("DECLINED");
        assertThat(bucket(live, "held", seat)).isZero();
        assertThat(call(delete("/v1/me/event-waitlist/" + cEntry), null, c.token())
                        .status())
                .as("leaving twice is fine")
                .isEqualTo(204);
        assertThat(call(delete("/v1/me/event-waitlist/" + dEntry), null, b.token())
                        .status())
                .as("someone else's entry")
                .isEqualTo(404);
        waitlist.sweep(now.plus(Duration.ofMinutes(32)));
        assertThat(offers(live, "OPEN")).isEqualTo(1);
        assertThat(entry(dEntry, d.token()).get("status").asString()).isEqualTo("OFFERED");
        assertThat(used(live, seat)).isEqualTo(1);
    }

    @Test
    void turningTheWaitlistOffClosesWhoWaitsAndTellsThemButKeepsTheOpenOffer() throws Exception {
        Live live = live("Closing Line", false, List.of(type("Pit", "FREE", 0, 1)));
        String pit = typeId(live, "Pit");
        settings(live, true);
        Call bought = place(live, pit, 1, newPerson().token());
        Person b = newPerson();
        Person c = newPerson();
        String bEntry = join(live, pit, 1, true, b.token()).text("id");
        String cEntry = join(live, pit, 1, true, c.token()).text("id");
        refund(bought.text("id"), 1);
        waitlist.sweep(Instant.now());
        assertThat(offers(live, "OPEN")).isEqualTo(1);

        settings(live, false);
        JsonNode closed = entry(cEntry, c.token());
        assertThat(closed.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(closed.get("closedReason").asString()).isEqualTo("WAITLIST_CLOSED");
        assertThat(entry(bEntry, b.token()).get("status").asString())
                .as("the open offer stays")
                .isEqualTo("OFFERED");
        waitFor(
                "the closed message",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE dedupe_key = ?",
                                "EVENT_WAITLIST_CLOSED:" + cEntry)
                        == 1);
        assertThat(join(live, pit, 1, true, newPerson().token()).status()).isEqualTo(409);
        assertThat(count(
                        "SELECT count(*) FROM platform.audit_log WHERE action = 'event.waitlist_closed'"
                                + " AND target_id = ?",
                        live.eventId()))
                .isEqualTo(1);
    }

    @Test
    void remindMeTellsOnceWhenSalesOpen() throws Exception {
        Map<String, Object> later = type("Early", "FREE", 0, 10);
        Instant opens = Instant.now().plus(Duration.ofDays(2));
        later.put("salesStartAt", opens.toString());
        Live live = live("Not Yet", false, List.of(later));
        Person p = newPerson();
        Map<String, Object> body = Map.of("organizerSlug", live.orgSlug(), "eventSlug", live.slug());

        Call asked = call(post("/v1/me/event-reminders"), body, p.token());
        assertThat(asked.status()).as(String.valueOf(asked.body())).isEqualTo(201);
        assertThat(asked.text("status")).isEqualTo("ACTIVE");
        assertThat(call(post("/v1/me/event-reminders"), body, p.token()).text("id"))
                .isEqualTo(asked.text("id"));
        assertThat(call(get("/v1/me/event-reminders"), null, p.token()).body().get("items"))
                .hasSize(1);

        // Before sales open nothing is sent; once they did, one message, however many sweeps.
        waitlist.sweep(Instant.now());
        assertThat(waitlist.remind(opens.plus(Duration.ofMinutes(1)))).isEqualTo(1);
        assertThat(waitlist.remind(opens.plus(Duration.ofMinutes(2)))).isZero();
        String id = asked.text("id");
        waitFor(
                "the sales-open message",
                () -> count("SELECT count(*) FROM comms.notifications WHERE dedupe_key = ?", "EVENT_SALES_OPEN:" + id)
                        == 1);
        JsonNode mine = call(get("/v1/me/event-reminders?eventId=" + live.eventId()), null, p.token())
                .body();
        assertThat(mine.get("items").get(0).get("status").asString()).isEqualTo("SENT");

        // A reminder can be cancelled before it is sent.
        Person q = newPerson();
        String other = call(post("/v1/me/event-reminders"), body, q.token()).text("id");
        assertThat(call(delete("/v1/me/event-reminders/" + other), null, q.token())
                        .status())
                .isEqualTo(204);
        assertThat(call(get("/v1/me/event-reminders"), null, q.token()).body().get("items"))
                .isEmpty();
        assertThat(call(delete("/v1/me/event-reminders/" + other), null, p.token())
                        .status())
                .isEqualTo(404);
    }

    @Test
    void sweepsOffersAndBuyersAtOnceNeverSellMoreThanThereIs() throws Exception {
        int capacity = 6;
        Live live = live("Rush", true, List.of(type("General", "PAID", 1_000, capacity)));
        String general = typeId(live, "General");
        settings(live, true);
        List<Call> first = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            Call placed = place(live, general, 2, newPerson().token());
            assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
            first.add(placed);
        }
        // Three orders hold every ticket, unpaid; ten people wait for one ticket each.
        List<Person> waiting = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            Person p = newPerson();
            assertThat(join(live, general, 1, true, p.token()).status()).isEqualTo(201);
            waiting.add(p);
        }
        // Two orders run out: four tickets come back.
        for (int i = 0; i < 2; i++) {
            system.execute(
                    "UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid",
                    first.get(i).text("id"));
        }

        // At once: four sweeps (two API instances, twice), the order sweep, and five people trying to buy.
        ExecutorService pool = Executors.newFixedThreadPool(10);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Integer>> sweeps = new ArrayList<>();
            List<Future<Call>> buyers = new ArrayList<>();
            sweeps.add(pool.submit(() -> {
                go.await();
                return new CheckoutSweepsProbe().run();
            }));
            for (int i = 0; i < 4; i++) {
                sweeps.add(pool.submit(() -> {
                    go.await();
                    return waitlist.sweep(Instant.now());
                }));
            }
            for (int i = 0; i < 5; i++) {
                buyers.add(pool.submit(() -> {
                    go.await();
                    return place(live, general, 1, newPerson().token());
                }));
            }
            go.countDown();
            for (Future<Integer> f : sweeps) f.get();
            for (Future<Call> f : buyers) {
                assertThat(f.get().status())
                        .as("the public waits behind the waitlist")
                        .isEqualTo(409);
            }
        } finally {
            pool.shutdownNow();
        }
        // Whatever ran first, a last sweep makes every offer there is room for.
        waitlist.sweep(Instant.now());
        assertThat(used(live, general)).isLessThanOrEqualTo(capacity);
        assertThat(bucket(live, "reserved", general)).isEqualTo(2);
        assertThat(bucket(live, "held", general)).isEqualTo(4);
        assertThat(count(
                        "SELECT count(*) FROM commerce.waitlist_offers o JOIN commerce.waitlist_entries w"
                                + " ON w.id = o.entry_id WHERE w.ticket_type_id = ?::uuid AND o.status = 'OPEN'",
                        general))
                .isEqualTo(4);

        // The four with an offer buy at the same moment as more sweeps run: each order takes its held ticket once.
        List<String[]> offers = new ArrayList<>();
        for (Person p : waiting) {
            JsonNode items =
                    call(get("/v1/me/event-waitlist"), null, p.token()).body().get("items");
            JsonNode offer = items.get(0).get("offer");
            if (offer != null && offer.get("status").asString().equals("OPEN")) {
                offers.add(new String[] {p.token(), offer.get("id").asString()});
            }
        }
        assertThat(offers).hasSize(4);
        ExecutorService again = Executors.newFixedThreadPool(8);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> orders = new ArrayList<>();
            for (String[] o : offers) {
                orders.add(again.submit(() -> {
                    go.await();
                    return buyFromOffer(live, general, 1, o[1], o[0]);
                }));
                orders.add(again.submit(() -> {
                    go.await();
                    return buyFromOffer(live, general, 1, o[1], o[0]); // a double tap
                }));
            }
            List<Future<Integer>> sweeps = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                sweeps.add(again.submit(() -> {
                    go.await();
                    return waitlist.sweep(Instant.now());
                }));
            }
            go.countDown();
            int placed = 0;
            for (Future<Call> f : orders) {
                int status = f.get().status();
                assertThat(status).isIn(201, 409);
                if (status == 201) placed++;
            }
            for (Future<Integer> f : sweeps) f.get();
            assertThat(placed).as("one order per offer").isEqualTo(4);
        } finally {
            again.shutdownNow();
        }
        assertThat(bucket(live, "held", general)).isZero();
        assertThat(bucket(live, "reserved", general)).isEqualTo(6);
        assertThat(used(live, general)).isEqualTo(capacity);
        // The counters agree with the movements.
        assertThat(count(
                        "SELECT coalesce(sum(CASE kind WHEN 'HOLD' THEN quantity WHEN 'UNHOLD' THEN -quantity"
                                + " WHEN 'HOLD_SELL' THEN -quantity ELSE 0 END), 0) FROM events.inventory_movements m"
                                + " JOIN events.inventory_buckets b ON b.id = m.bucket_id WHERE b.scope = 'TICKET_TYPE'"
                                + " AND b.ticket_type_id = ?::uuid",
                        general))
                .isZero();
    }

    /** The unpaid-order sweep, run from a test thread. */
    private final class CheckoutSweepsProbe {
        int run() {
            return checkoutSweeps.expireUnpaid(Instant.now());
        }
    }

    @Autowired
    CheckoutSweeps checkoutSweeps;
}
