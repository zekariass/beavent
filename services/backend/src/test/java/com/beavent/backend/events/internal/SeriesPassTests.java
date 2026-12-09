package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.TestAddresses;
import com.beavent.backend.events.Lifecycle;
import com.beavent.backend.ledger.Ledger;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * The series pass of a class (plan 6.7): one purchase for every date still to come, a place on each date or none, one
 * ticket per date, and a cancelled (or given-up postponed) date giving back exactly its share once. Every test makes its
 * own organizer and class; dates are whole days from today at 10:00 in Addis Ababa.
 */
class SeriesPassTests extends EventSalesTestSupport {

    @Autowired
    Lifecycle lifecycle;

    @Autowired
    Ledger ledger;

    @Autowired
    TicketIssuance issuance;

    @Autowired
    SeriesPass passes;

    final String ip = TestAddresses.next();

    // --- set-up -------------------------------------------------------------------------------------------------

    /** A published class with {@code dates} dates a day apart (10, 11, … days from now) and a pass on sale. */
    record Series(Live live, List<UUID> dates, String passId) {}

    Series series(String title, int dates, long passPrice, Integer perDate) throws Exception {
        Live live = live(
                title + " " + UUID.randomUUID().toString().substring(0, 6),
                true,
                List.of(type("Drop-in", "PAID", 10_000, 20)));
        system.execute("UPDATE events.events SET kind = 'CLASS_SERIES' WHERE id = ?::uuid", live.eventId());
        List<UUID> all = new ArrayList<>(List.of(live.occurrenceId()));
        for (int i = 1; i < dates; i++) {
            UUID id = UUID.randomUUID();
            system.execute(
                    "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone, status)"
                            + " SELECT ?, org_id, event_id, starts_at + make_interval(days => ?),"
                            + " ends_at + make_interval(days => ?), timezone, 'SCHEDULED' FROM events.occurrences"
                            + " WHERE id = ?",
                    id,
                    i,
                    i,
                    live.occurrenceId());
            all.add(id);
        }
        Map<String, Object> pass = type("Series pass", "PAID", passPrice, perDate);
        pass.put("validity", "ALL_OCCURRENCES");
        Call created = call(post(url(live, "/ticket-types")), pass, owner(live));
        assertThat(created.status()).as(created.raw()).isEqualTo(201);
        assertThat(created.text("validity")).isEqualTo("ALL_OCCURRENCES");
        return new Series(live, all, created.text("id"));
    }

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    String owner(Live live) {
        return live.salon().owner().token();
    }

    UUID org(Live live) {
        return live.salon().id();
    }

    private String fresh;

    String fresh(Live live) throws Exception {
        if (fresh == null) fresh = stepUp(live.salon().owner());
        return fresh;
    }

    JsonNode passOption(Series s, UUID date) throws Exception {
        Call c = call(
                get("/v1/public/events/" + s.live().orgSlug() + "/" + s.live().slug() + "/tickets?occurrenceId="
                        + date),
                null,
                null);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return option(c.body().get("items"), "Series pass");
    }

    Call placePass(Series s, int quantity, String token) throws Exception {
        return call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug", s.live().orgSlug(),
                        "eventSlug", s.live().slug(),
                        "occurrenceId", s.dates().getLast().toString(),
                        "items", List.of(Map.of("ticketTypeId", s.passId(), "quantity", quantity))),
                token);
    }

    record Bought(Person buyer, String orderId) {}

    Bought buyPass(Series s) throws Exception {
        Person buyer = newPerson();
        Call placed = placePass(s, 1, buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        String orderId = placed.text("id");
        String nonce = call(
                        post("/v1/me/event-orders/" + orderId + "/payment"), Map.of("language", "en"), buyer.token())
                .text("attemptId");
        arifpay.pay(nonce);
        assertThat(call(post("/v1/me/event-orders/" + orderId + "/payment/check"), null, buyer.token())
                        .text("status"))
                .isEqualTo("CONFIRMED");
        return new Bought(buyer, orderId);
    }

    long line(String orderId, String type) {
        Long total = system.resultQuery(
                        "SELECT coalesce(sum(total_minor), 0) FROM commerce.order_lines WHERE order_id = ?::uuid"
                                + " AND line_type = ?",
                        orderId,
                        type)
                .fetchOne(0, Long.class);
        return total == null ? 0 : total;
    }

    /** What a pass gives back for its date {@code index} of {@code n}: the ticket line's share and the fee line's. */
    long shareOf(String orderId, int index, int n) {
        return SeriesPass.share(line(orderId, "TICKET"), index, n)
                + SeriesPass.share(line(orderId, "BUYER_FEE"), index, n);
    }

    int ticketsOn(String orderId, UUID date, String status) {
        return count(
                "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND occurrence_id = ? AND status = ?",
                orderId,
                date,
                status);
    }

    int passBucket(Series s, UUID date, String column) {
        return count(
                "SELECT " + column + " FROM events.inventory_buckets WHERE occurrence_id = ? AND scope = 'TICKET_TYPE'"
                        + " AND ticket_type_id = ?::uuid",
                date,
                s.passId());
    }

    Lifecycle.Action action(Call c) {
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return json.readValue(c.raw(), Lifecycle.Action.class);
    }

    int unbalancedTransactions(String orderId) {
        return count(
                "SELECT count(*) FROM (SELECT t.id FROM ledger.transactions t JOIN ledger.entries e"
                        + " ON e.transaction_id = t.id WHERE t.order_id = ?::uuid GROUP BY t.id, e.currency_code"
                        + " HAVING sum(e.amount_minor) <> 0) x",
                orderId);
    }

    static MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request, String address) {
        return request.with(r -> {
            r.setRemoteAddr(address);
            return r;
        });
    }

    String gate(Live live) throws Exception {
        Call registered = call(
                post(url(live, "/devices")),
                Map.of("name", "Gate " + UUID.randomUUID(), "offlineEnabled", true),
                owner(live));
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        Call paired = call(
                from(post("/v1/door/pair"), ip),
                Map.of(
                        "code",
                        registered.text("pairingCode"),
                        "installationId",
                        "installation-" + UUID.randomUUID(),
                        "platform",
                        "ANDROID"),
                null);
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);
        return paired.text("credential");
    }

    String scan(String credential, String qr) throws Exception {
        Map<String, Object> s = new HashMap<>();
        s.put("clientScanId", UUID.randomUUID().toString());
        s.put("qr", qr);
        s.put("scannedAt", Instant.now().toString());
        s.put("direction", "IN");
        s.put("offline", false);
        Call c = call(
                post("/v1/door/scans").header("Authorization", "Device " + credential),
                Map.of("scans", List.of(s)),
                null);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body().get("results").get(0).get("result").asString();
    }

    String ticketOn(String orderId, UUID date) {
        return system.resultQuery(
                        "SELECT id::text FROM events.tickets WHERE order_id = ?::uuid AND occurrence_id = ?",
                        orderId,
                        date)
                .fetchOne(0, String.class);
    }

    String qrOf(Person holder, String ticketId) throws Exception {
        return call(get("/v1/me/tickets/" + ticketId), null, holder.token()).text("qrSecret");
    }

    // --- the rules, without a database ------------------------------------------------------------------------

    @Test
    void sharesAddUpToTheAmountAndALatePassNeverCostsMoreThanThePass() {
        assertThat(SeriesPass.share(100_001, 1, 3)).isEqualTo(33_333);
        assertThat(SeriesPass.share(100_001, 2, 3)).isEqualTo(33_333);
        assertThat(SeriesPass.share(100_001, 3, 3)).isEqualTo(33_335);
        for (long amount : new long[] {0, 1, 7, 99_999, 1_234_567}) {
            for (int n = 1; n <= 9; n++) {
                long sum = 0;
                for (int i = 1; i <= n; i++) sum += SeriesPass.share(amount, i, n);
                assertThat(sum).isEqualTo(amount);
            }
        }
        assertThat(SeriesPass.price(100_000, 4, 4)).isEqualTo(100_000);
        assertThat(SeriesPass.price(100_000, 3, 4)).isEqualTo(75_000);
        assertThat(SeriesPass.price(1_000, 2, 3)).isEqualTo(667); // 666.67, half up
        assertThat(SeriesPass.price(1_000, 1, 3)).isEqualTo(333);
        assertThat(SeriesPass.price(1_000, 0, 3)).isZero();
        assertThat(SeriesPass.price(1_000, 5, 3)).isEqualTo(1_000);
    }

    // --- buying -------------------------------------------------------------------------------------------------

    @Test
    void aPassIsOnlyForAClassAndOnlyAPlainPriceForOnePerson() throws Exception {
        Live single = live("Not a class", true, List.of(type("General", "PAID", 10_000, 20)));
        Map<String, Object> pass = type("Pass", "PAID", 50_000, 10);
        pass.put("validity", "ALL_OCCURRENCES");
        assertThat(call(post(url(single, "/ticket-types")), pass, owner(single)).status())
                .isEqualTo(400);
        Series s = series("Pass rules", 2, 50_000, 10);
        Map<String, Object> donation = new HashMap<>(pass);
        donation.put("pricing", "DONATION");
        donation.put("minPriceMinor", 0);
        assertThat(call(post(url(s.live(), "/ticket-types")), donation, owner(s.live()))
                        .status())
                .isEqualTo(400);
        Map<String, Object> table = new HashMap<>(pass);
        table.put("admissionsPerUnit", 4);
        assertThat(call(post(url(s.live(), "/ticket-types")), table, owner(s.live()))
                        .status())
                .isEqualTo(400);
        Map<String, Object> other = new HashMap<>(pass);
        other.put("validity", "SELECTED_OCCURRENCES");
        assertThat(callInvalid(post(url(s.live(), "/ticket-types")), other, owner(s.live()))
                        .status())
                .isEqualTo(400);
        // A pass is bought on its own.
        Call mixed = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug",
                        s.live().orgSlug(),
                        "eventSlug",
                        s.live().slug(),
                        "occurrenceId",
                        s.dates().getFirst().toString(),
                        "items",
                        List.of(
                                Map.of("ticketTypeId", s.passId(), "quantity", 1),
                                Map.of("ticketTypeId", typeId(s.live(), "Drop-in"), "quantity", 1))),
                newPerson().token());
        assertThat(mixed.status()).as(mixed.raw()).isEqualTo(400);
    }

    @Test
    void aPassTakesAPlaceOnEveryDateOrNoneAndAFullDateMakesItSoldOut() throws Exception {
        Series s = series("Pass places", 3, 90_000, 2);
        JsonNode option = passOption(s, s.dates().getFirst());
        assertThat(option.get("validity").asString()).isEqualTo("ALL_OCCURRENCES");
        assertThat(option.get("datesCovered").asInt()).isEqualTo(3);
        assertThat(option.get("priceMinor").asLong()).isEqualTo(90_000);
        assertThat(option.get("left").asInt()).isEqualTo(2);
        // The same offer on every date's page; the drop-in is a ticket of one date.
        assertThat(passOption(s, s.dates().getLast()).get("datesCovered").asInt())
                .isEqualTo(3);
        assertThat(option(options(s.live()), "Drop-in").get("validity").asString())
                .isEqualTo("SINGLE_OCCURRENCE");

        // The second date is full (both places held for guests): the pass is sold out, and nothing is taken.
        Call hold = call(
                post(url(s.live(), "/holds")),
                Map.of(
                        "occurrenceId",
                        s.dates().get(1).toString(),
                        "ticketTypeId",
                        s.passId(),
                        "name",
                        "Guests",
                        "quantity",
                        2),
                owner(s.live()));
        assertThat(hold.status()).as(hold.raw()).isEqualTo(201);
        assertThat(passOption(s, s.dates().getFirst()).get("state").asString()).isEqualTo("SOLD_OUT");
        Call refused = placePass(s, 1, newPerson().token());
        assertThat(refused.status()).as(refused.raw()).isEqualTo(409);
        assertThat(refused.text("code")).isEqualTo("SOLD_OUT");
        assertThat(refused.raw()).contains("One of the dates this pass covers is full");
        for (UUID date : s.dates()) assertThat(passBucket(s, date, "reserved")).isZero();
        assertThat(call(delete(url(s.live(), "/holds/" + hold.text("id"))), null, owner(s.live()))
                        .status())
                .isIn(200, 204);

        // A pass waiting for payment keeps a place on every date; letting it go gives every one back.
        Person waiting = newPerson();
        Call placed = placePass(s, 1, waiting.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        assertThat(placed.body().get("totalMinor").asLong()).isPositive();
        assertThat(placed.body().get("event").get("occurrenceId").asString())
                .as("the order's date is the first the pass covers, whichever page it was bought on")
                .isEqualTo(s.dates().getFirst().toString());
        assertThat(count("SELECT count(*) FROM events.pass_dates WHERE order_id = ?::uuid", placed.text("id")))
                .isEqualTo(3);
        for (UUID date : s.dates()) assertThat(passBucket(s, date, "reserved")).isEqualTo(1);
        assertThat(call(post("/v1/me/event-orders/" + placed.text("id") + "/cancel"), null, waiting.token())
                        .status())
                .isEqualTo(200);
        for (UUID date : s.dates()) assertThat(passBucket(s, date, "reserved")).isZero();

        // Two buyers race for the last place of the third date (one drop-in, one pass): exactly one gets it, and a pass
        // that loses holds no place on the other dates either.
        assertThat(call(put(url(s.live(), "/capacity")), Map.of("total", 1, "pools", List.of()), owner(s.live()))
                        .status())
                .isEqualTo(200);
        String dropIn = typeId(s.live(), "Drop-in");
        Person passBuyer = newPerson();
        Person dropInBuyer = newPerson();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Call> pass = () -> {
                start.await();
                return placePass(s, 1, passBuyer.token());
            };
            Callable<Call> single = () -> {
                start.await();
                return call(
                        post("/v1/me/event-orders"),
                        Map.of(
                                "organizerSlug", s.live().orgSlug(),
                                "eventSlug", s.live().slug(),
                                "occurrenceId", s.dates().get(2).toString(),
                                "items", List.of(Map.of("ticketTypeId", dropIn, "quantity", 1))),
                        dropInBuyer.token());
            };
            Future<Call> a = pool.submit(pass);
            Future<Call> b = pool.submit(single);
            start.countDown();
            Call passCall = a.get();
            Call singleCall = b.get();
            assertThat(List.of(passCall.status(), singleCall.status())).containsExactlyInAnyOrder(201, 409);
            int passReservations = count(
                    "SELECT count(*) FROM events.inventory_movements m JOIN commerce.orders o ON o.id = m.order_id"
                            + " WHERE o.buyer_user_id = (SELECT id FROM iam.users WHERE phone_e164 = ?)"
                            + " AND m.kind = 'RESERVE'",
                    passBuyer.phone());
            if (passCall.status() == 201) {
                for (UUID date : s.dates())
                    assertThat(passBucket(s, date, "reserved")).isEqualTo(1);
                assertThat(passReservations)
                        .as("the pass's own bucket and the date's, on every date")
                        .isEqualTo(6);
            } else {
                assertThat(passReservations)
                        .as("a pass that lost holds nothing anywhere")
                        .isZero();
                for (UUID date : s.dates())
                    assertThat(passBucket(s, date, "reserved")).isZero();
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aPassBoughtAfterTheFirstDateCoversTheRestAtTheirShareOfThePrice() throws Exception {
        Series s = series("Late pass", 4, 100_000, 10);
        // The first date is over.
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days'"
                        + " + interval '1 hour' WHERE id = ?",
                s.dates().getFirst());
        JsonNode option = passOption(s, s.dates().get(1));
        assertThat(option.get("datesCovered").asInt()).isEqualTo(3);
        assertThat(option.get("priceMinor").asLong()).isEqualTo(75_000);
        Bought b = buyPass(s);
        assertThat(count(
                        "SELECT count(*) FROM commerce.order_lines WHERE order_id = ?::uuid AND line_type = 'TICKET'"
                                + " AND unit_price_minor = 75000",
                        b.orderId()))
                .isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isZero();
        for (UUID date : s.dates().subList(1, 4))
            assertThat(ticketsOn(b.orderId(), date, "VALID")).isEqualTo(1);
        assertThat(passBucket(s, s.dates().getFirst(), "sold")).isZero();
    }

    // --- cancelling a date --------------------------------------------------------------------------------------

    @Test
    void cancellingOneDateGivesBackItsShareOnceWithItsFeesAndLeavesTheOtherDates() throws Exception {
        Series s = series("Cancelled date", 3, 100_001, 10);
        Bought b = buyPass(s);
        // One ticket for each date, each for its own date, issued once however often it is asked.
        assertThat(count("SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(3);
        assertThat(count("SELECT count(DISTINCT date_index) FROM events.tickets WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(3);
        for (UUID date : s.dates())
            assertThat(ticketsOn(b.orderId(), date, "VALID")).isEqualTo(1);
        assertThat(issuance.issue(system, UUID.fromString(b.orderId()))).isZero();
        assertThat(count("SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(3);
        for (UUID date : s.dates()) assertThat(passBucket(s, date, "sold")).isEqualTo(1);

        // The holder's QR texts, as their phone keeps them.
        String qrFirst = qrOf(b.buyer(), ticketOn(b.orderId(), s.dates().getFirst()));
        String qrSecond = qrOf(b.buyer(), ticketOn(b.orderId(), s.dates().get(1)));
        String qrLast = qrOf(b.buyer(), ticketOn(b.orderId(), s.dates().getLast()));
        long pendingBefore = ledger.sellerBalance(org(s.live()), "ETB").pendingMinor();
        long feeReturnedBefore = count(
                "SELECT coalesce(sum(returned_minor), 0) FROM billing.fee_assessments WHERE order_id = ?::uuid",
                b.orderId());
        long share = shareOf(b.orderId(), 2, 3);
        assertThat(share).isPositive();

        Lifecycle.Action cancelled = action(call(
                post(url(s.live(), "/cancel")),
                Map.of("occurrenceId", s.dates().get(1).toString(), "reason", "The teacher is away"),
                fresh(s.live())));
        assertThat(cancelled.eventStatus()).isEqualTo("PUBLISHED");
        assertThat(cancelled.ticketsVoided()).isEqualTo(1);
        assertThat(cancelled.ordersToRefund()).isEqualTo(1);
        assertThat(cancelled.state()).isEqualTo("DONE");
        assertThat(cancelled.refundedMinor()).isEqualTo(share);

        // Exactly the date's share went back, for the pass line and its fee line, once.
        List<Map<String, Object>> refunds = system.fetch(
                        "SELECT amount_minor, reason, status FROM payments.refunds WHERE order_id = ?::uuid",
                        UUID.fromString(b.orderId()))
                .intoMaps();
        assertThat(refunds).hasSize(1);
        assertThat(refunds.getFirst().get("amount_minor")).isEqualTo(share);
        assertThat(refunds.getFirst().get("reason")).isEqualTo("EVENT_CANCELLED");
        assertThat(count(
                        "SELECT coalesce(sum(refunded_minor), 0) FROM commerce.order_lines WHERE order_id = ?::uuid",
                        b.orderId()))
                .isEqualTo((int) share);
        assertThat(count(
                        "SELECT coalesce(sum(refunded_quantity), 0) FROM commerce.order_lines WHERE order_id = ?::uuid",
                        b.orderId()))
                .as("no whole unit of the pass went back")
                .isZero();

        // The platform's fee on that share went back, and the seller's balance gave the rest; every posting balances.
        long feeBack = count(
                "SELECT coalesce(sum(fee_minor + vat_minor), 0) FROM billing.fee_returns WHERE order_id = ?::uuid",
                b.orderId());
        long feeReturned = count(
                        "SELECT coalesce(sum(returned_minor), 0) FROM billing.fee_assessments WHERE order_id = ?::uuid",
                        b.orderId())
                - feeReturnedBefore;
        assertThat(feeReturned).isEqualTo(feeBack);
        long sellerFees = count(
                "SELECT coalesce(sum(amount_minor + vat_minor), 0) FROM billing.fee_assessments WHERE order_id = ?::uuid"
                        + " AND payer = 'SELLER'",
                b.orderId());
        assertThat(feeBack).isLessThan(Math.max(1, sellerFees));
        assertThat(ledger.sellerBalance(org(s.live()), "ETB").pendingMinor())
                .isEqualTo(pendingBefore - (share - feeBack));
        assertThat(unbalancedTransactions(b.orderId())).isZero();

        // The date's ticket is taken back and its place freed; the other dates keep theirs.
        assertThat(ticketsOn(b.orderId(), s.dates().get(1), "CANCELLED")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getLast(), "VALID")).isEqualTo(1);
        assertThat(passBucket(s, s.dates().get(1), "sold")).isZero();
        assertThat(passBucket(s, s.dates().getFirst(), "sold")).isEqualTo(1);
        assertThat(passBucket(s, s.dates().getLast(), "sold")).isEqualTo(1);
        assertThat(system.resultQuery(
                                "SELECT settlement FROM events.pass_dates WHERE order_id = ?::uuid AND occurrence_id = ?",
                                b.orderId(),
                                s.dates().get(1))
                        .fetchOne(0, String.class))
                .isEqualTo("REFUNDED");

        // Cancelling it again, the sweep, and settling the date by hand give back nothing more.
        assertThat(action(call(
                                post(url(s.live(), "/cancel")),
                                Map.of("occurrenceId", s.dates().get(1).toString()),
                                owner(s.live())))
                        .repeated())
                .isTrue();
        lifecycle.carryOnRefunds(Instant.now());
        UUID lineId = system.resultQuery(
                        "SELECT order_line_id FROM events.pass_dates WHERE order_id = ?::uuid LIMIT 1", b.orderId())
                .fetchOne(0, UUID.class);
        assertThat(passes.settle(
                        new SeriesPass.Due(
                                org(s.live()),
                                UUID.fromString(b.orderId()),
                                lineId,
                                s.dates().get(1)),
                        "EVENT_CANCELLED",
                        Instant.now()))
                .isZero();
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(1);

        // The door: the cancelled date's ticket is void; the first date's admits.
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '30 minutes',"
                        + " ends_at = now() + interval '2 hours' WHERE id = ?",
                s.dates().getFirst());
        String credential = gate(s.live());
        assertThat(scan(credential, qrSecond)).isEqualTo("VOID");
        assertThat(scan(credential, qrFirst)).isEqualTo("ADMITTED");
        assertThat(scan(credential, qrLast)).isEqualTo("WRONG_OCCURRENCE");

        // The holder hears about the date, with its share as what comes back.
        waitFor(
                "the message about the cancelled date",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE template_code = 'EVENT_CANCELLED'"
                                        + " AND org_id = ?::uuid",
                                org(s.live()))
                        == 1);
        assertThat(system.resultQuery(
                                "SELECT (data ->> 'paidMinor')::bigint FROM comms.notifications"
                                        + " WHERE template_code = 'EVENT_CANCELLED' AND org_id = ?::uuid",
                                org(s.live()))
                        .fetchOne(0, Long.class))
                .isEqualTo(share);
    }

    @Test
    void aTicketOfOneDateCanBeGivenAwayAndAWholePassRefundGivesBackWhatIsLeft() throws Exception {
        Series s = series("Whole pass", 3, 60_000, 10);
        Bought b = buyPass(s);
        // The first date's ticket goes to a friend; the others stay with the buyer.
        Person friend = newPerson();
        String first = ticketOn(b.orderId(), s.dates().getFirst());
        Call offered = call(
                post("/v1/me/tickets/" + first + "/transfers"),
                Map.of("phone", friend.phone(), "language", "en"),
                b.buyer().token());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        Call accepted =
                call(post("/v1/me/ticket-transfers/" + offered.text("id") + "/accept"), Map.of(), friend.token());
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        assertThat(count(
                        "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND holder_user_id ="
                                + " (SELECT id FROM iam.users WHERE phone_e164 = ?) AND status = 'VALID'",
                        b.orderId(),
                        friend.phone()))
                .isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isEqualTo(1);

        // The last date is cancelled (its share goes back), then the business gives back the whole pass line.
        action(call(
                post(url(s.live(), "/cancel")),
                Map.of("occurrenceId", s.dates().getLast().toString()),
                fresh(s.live())));
        long ticketLine = line(b.orderId(), "TICKET");
        String lineId = system.resultQuery(
                        "SELECT id::text FROM commerce.order_lines WHERE order_id = ?::uuid AND line_type = 'TICKET'",
                        b.orderId())
                .fetchOne(0, String.class);
        Call back = call(
                post(s.live().salon().path("/orders/" + b.orderId() + "/refunds")),
                Map.of(
                        "lines",
                        List.of(Map.of("lineId", lineId, "quantity", 1, "restock", false)),
                        "reason",
                        "CUSTOMER_REQUEST",
                        "note",
                        "The student moved away",
                        "key",
                        "pass-" + b.orderId()),
                fresh(s.live()));
        assertThat(back.status()).as(back.raw()).isEqualTo(201);
        assertThat(back.body().get("refundedMinor").asLong())
                .as("what is left of the pass line once the last date's share went back")
                .isEqualTo(ticketLine - SeriesPass.share(ticketLine, 3, 3));
        issuance.voidDue(UUID.fromString(b.orderId()), Instant.now());
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "REFUNDED"))
                .as("the ticket given away goes back too")
                .isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().get(1), "REFUNDED")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getLast(), "CANCELLED")).isEqualTo(1);
        assertThat(unbalancedTransactions(b.orderId())).isZero();

        // A later cancellation of another date finds nothing left to give back.
        action(call(
                post(url(s.live(), "/cancel")),
                Map.of("occurrenceId", s.dates().get(1).toString()),
                fresh(s.live())));
        assertThat(settlement(b.orderId(), s.dates().get(1)))
                .as("that date was settled by the whole refund already")
                .isEqualTo("REFUNDED/BUSINESS_REFUND");
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(2);
    }

    // --- a whole pass refunded by the business: only the dates still to come
    // ------------------------------------------

    /** A date that has started (three days ago): the holder keeps it whatever happens to the dates to come. */
    void startedDaysAgo(UUID date) {
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '3 days',"
                        + " ends_at = now() - interval '3 days' + interval '1 hour' WHERE id = ?",
                date);
    }

    /** The lines the business gives back for the whole pass: the pass line and its fee line, each whole. */
    List<Map<String, Object>> passLines(String orderId, boolean withFee) {
        List<Map<String, Object>> lines = new ArrayList<>();
        for (var r : system.fetch(
                "SELECT id::text AS id, quantity - refunded_quantity AS left FROM commerce.order_lines"
                        + " WHERE order_id = ?::uuid AND line_type IN ('TICKET'"
                        + (withFee ? ",'BUYER_FEE'" : "") + ") ORDER BY seq",
                orderId)) {
            lines.add(Map.of("lineId", r.get("id"), "quantity", r.get("left"), "restock", false));
        }
        return lines;
    }

    Call refundPass(Series s, String orderId, Map<String, Object> body) throws Exception {
        return call(post(s.live().salon().path("/orders/" + orderId + "/refunds")), body, fresh(s.live()));
    }

    Map<String, Object> wholePass(String orderId, String key, boolean withFee) {
        return Map.of(
                "lines",
                passLines(orderId, withFee),
                "reason",
                "GOODWILL",
                "note",
                "The student moved away",
                "key",
                key);
    }

    JsonNode refundable(Series s, String orderId) throws Exception {
        Call c = call(get(s.live().salon().path("/orders/" + orderId + "/refundable")), null, owner(s.live()));
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    String settlement(String orderId, UUID date) {
        return system.resultQuery(
                        "SELECT settlement || '/' || coalesce(settled_reason, '-') FROM events.pass_dates"
                                + " WHERE order_id = ?::uuid AND occurrence_id = ?",
                        orderId,
                        date)
                .fetchOne(0, String.class);
    }

    @Test
    void aWholePassRefundGivesBackOnlyTheDatesToComeAndNothingForADateAlreadyAttended() throws Exception {
        // Four dates, a price that does not divide: the last date carries the remainder of each line.
        Series s = series("Whole pass future dates", 4, 100_003, 10);
        Bought b = buyPass(s);
        String qrFirst = qrOf(b.buyer(), ticketOn(b.orderId(), s.dates().getFirst()));
        // The first date starts and the holder goes in.
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '30 minutes',"
                        + " ends_at = now() + interval '2 hours' WHERE id = ?",
                s.dates().getFirst());
        assertThat(scan(gate(s.live()), qrFirst)).isEqualTo("ADMITTED");

        long ticket = line(b.orderId(), "TICKET");
        long fee = line(b.orderId(), "BUYER_FEE");
        assertThat(ticket).isPositive();
        long ticketBack =
                SeriesPass.share(ticket, 2, 4) + SeriesPass.share(ticket, 3, 4) + SeriesPass.share(ticket, 4, 4);
        long feeBack = SeriesPass.share(fee, 2, 4) + SeriesPass.share(fee, 3, 4) + SeriesPass.share(fee, 4, 4);
        assertThat(SeriesPass.share(ticket, 4, 4))
                .as("the remainder is on the last date")
                .isGreaterThanOrEqualTo(SeriesPass.share(ticket, 2, 4));
        assertThat(ticketBack).isEqualTo(ticket - SeriesPass.share(ticket, 1, 4));
        long expected = ticketBack + feeBack;

        // What the business is shown as "what is left" is the dates to come, and says why.
        JsonNode quote = refundable(s, b.orderId());
        assertThat(quote.get("refundableMinor").asLong()).isEqualTo(expected);
        assertThat(quote.get("refundableMinor").asLong()).isLessThan(ticket + fee);
        assertThat(quote.get("refundableNote").get("code").asString()).isEqualTo("PASS_FUTURE_DATES_ONLY");
        assertThat(quote.get("refundableNote").get("itemsLeft").asInt()).isEqualTo(3);
        assertThat(quote.get("refundableNote").get("itemsTotal").asInt()).isEqualTo(4);
        long lineQuotes = 0;
        for (JsonNode l : quote.get("lines"))
            lineQuotes += l.get("refundableMinor").asLong();
        assertThat(lineQuotes).isEqualTo(expected);

        // The whole pass: three shares exactly.
        Call back = refundPass(s, b.orderId(), wholePass(b.orderId(), "whole-pass-" + b.orderId(), true));
        assertThat(back.status()).as(back.raw()).isEqualTo(201);
        assertThat(back.body().get("refundedMinor").asLong()).isEqualTo(expected);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(1);
        assertThat(system.resultQuery(
                                "SELECT coalesce(sum(refunded_minor), 0) FROM commerce.order_lines WHERE order_id ="
                                        + " ?::uuid AND line_type = 'TICKET'",
                                b.orderId())
                        .fetchOne(0, Long.class))
                .isEqualTo(ticketBack);
        assertThat(count(
                        "SELECT coalesce(sum(refunded_quantity), 0) FROM commerce.order_lines WHERE order_id ="
                                + " ?::uuid",
                        b.orderId()))
                .as("no whole unit of the pass went back")
                .isZero();
        long feeReturned = count(
                "SELECT coalesce(sum(fee_minor + vat_minor), 0) FROM billing.fee_returns WHERE order_id = ?::uuid",
                b.orderId());
        assertThat(back.body().get("feeBackMinor").asLong()).isEqualTo(feeReturned);
        assertThat(unbalancedTransactions(b.orderId())).isZero();

        // The tickets of the dates to come are taken back; the date already attended keeps its ticket.
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isEqualTo(1);
        for (UUID date : s.dates().subList(1, 4)) {
            assertThat(ticketsOn(b.orderId(), date, "REFUNDED")).isEqualTo(1);
            assertThat(settlement(b.orderId(), date)).isEqualTo("REFUNDED/BUSINESS_REFUND");
        }
        assertThat(settlement(b.orderId(), s.dates().getFirst())).isEqualTo("NONE/-");

        // A repeat with the same key gives back nothing more and answers the same; another key finds nothing left.
        Call repeated = refundPass(s, b.orderId(), wholePass(b.orderId(), "whole-pass-" + b.orderId(), true));
        assertThat(repeated.status()).as(repeated.raw()).isEqualTo(201);
        assertThat(repeated.body().get("refundedMinor").asLong()).isEqualTo(expected);
        Call other = refundPass(s, b.orderId(), wholePass(b.orderId(), "again-" + b.orderId(), true));
        assertThat(other.status()).as(other.raw()).isEqualTo(409);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(1);
        JsonNode after = refundable(s, b.orderId());
        assertThat(after.get("refundableMinor").asLong()).isZero();
        assertThat(after.get("refundableNote").get("itemsLeft").asInt()).isZero();

        // Cancelling a date that was given back pays nothing again.
        action(call(
                post(url(s.live(), "/cancel")),
                Map.of("occurrenceId", s.dates().get(2).toString()),
                fresh(s.live())));
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().get(2), "REFUNDED")).isEqualTo(1);
        assertThat(unbalancedTransactions(b.orderId())).isZero();
    }

    @Test
    void aPassAlreadyPartlyRefundedByACancelledDateIsGivenBackForTheRestOfTheDatesToCome() throws Exception {
        Series s = series("Whole pass after a cancelled date", 4, 100_001, 10);
        Bought b = buyPass(s);
        long ticket = line(b.orderId(), "TICKET");
        long fee = line(b.orderId(), "BUYER_FEE");
        // The last date is cancelled (its share goes back first), the first date has started.
        action(call(
                post(url(s.live(), "/cancel")),
                Map.of("occurrenceId", s.dates().getLast().toString()),
                fresh(s.live())));
        startedDaysAgo(s.dates().getFirst());
        long expected = SeriesPass.share(ticket, 2, 4)
                + SeriesPass.share(ticket, 3, 4)
                + SeriesPass.share(fee, 2, 4)
                + SeriesPass.share(fee, 3, 4);

        JsonNode quote = refundable(s, b.orderId());
        assertThat(quote.get("refundableMinor").asLong()).isEqualTo(expected);
        assertThat(quote.get("refundableNote").get("itemsLeft").asInt()).isEqualTo(2);

        // "Give back what is left" as the amount that was shown is the same whole refund.
        Call back = refundPass(
                s,
                b.orderId(),
                Map.of(
                        "amountMinor",
                        expected,
                        "reason",
                        "GOODWILL",
                        "note",
                        "The student moved away",
                        "key",
                        "rest-" + b.orderId()));
        assertThat(back.status()).as(back.raw()).isEqualTo(201);
        assertThat(back.body().get("refundedMinor").asLong()).isEqualTo(expected);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .as("the cancelled date's share and this")
                .isEqualTo(2);
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().get(1), "REFUNDED")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().get(2), "REFUNDED")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getLast(), "CANCELLED")).isEqualTo(1);
        assertThat(settlement(b.orderId(), s.dates().getLast())).isEqualTo("REFUNDED/EVENT_CANCELLED");
        assertThat(unbalancedTransactions(b.orderId())).isZero();
        // Nothing of the line is given twice: what went back is every line less the started date's share.
        assertThat(system.resultQuery(
                                "SELECT coalesce(sum(refunded_minor), 0) FROM commerce.order_lines WHERE order_id ="
                                        + " ?::uuid",
                                b.orderId())
                        .fetchOne(0, Long.class))
                .isEqualTo(ticket + fee - SeriesPass.share(ticket, 1, 4) - SeriesPass.share(fee, 1, 4));
        assertThat(refundPass(s, b.orderId(), wholePass(b.orderId(), "again-" + b.orderId(), true))
                        .status())
                .isEqualTo(409);
    }

    @Test
    void whenNoDateIsLeftTheWholeRefundIsRefusedButAGoodwillAmountIsStillAllowed() throws Exception {
        Series s = series("Whole pass no date left", 2, 80_000, 10);
        Bought b = buyPass(s);
        for (UUID date : s.dates()) startedDaysAgo(date);

        JsonNode quote = refundable(s, b.orderId());
        assertThat(quote.get("refundableMinor").asLong()).isZero();
        assertThat(quote.get("refundableNote").get("itemsLeft").asInt()).isZero();
        Call refused = refundPass(s, b.orderId(), wholePass(b.orderId(), "none-" + b.orderId(), true));
        assertThat(refused.status()).as(refused.raw()).isEqualTo(409);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isZero();

        // A goodwill amount is the business's choice: it moves money and settles no date.
        Call goodwill = refundPass(
                s,
                b.orderId(),
                Map.of(
                        "amountMinor",
                        1_000,
                        "reason",
                        "GOODWILL",
                        "note",
                        "A gesture",
                        "key",
                        "gesture-" + b.orderId()));
        assertThat(goodwill.status()).as(goodwill.raw()).isEqualTo(201);
        assertThat(goodwill.body().get("refundedMinor").asLong()).isEqualTo(1_000);
        for (UUID date : s.dates()) {
            assertThat(ticketsOn(b.orderId(), date, "VALID")).isEqualTo(1);
            assertThat(settlement(b.orderId(), date)).isEqualTo("NONE/-");
        }
        assertThat(unbalancedTransactions(b.orderId())).isZero();
    }

    @Test
    void aPassSoldAtNoPriceRefundsNothing() throws Exception {
        Series s = series("Free pass refund", 2, 10_000, 10);
        Map<String, Object> free = type("Free pass", "FREE", 0, 10);
        free.put("validity", "ALL_OCCURRENCES");
        Call created = call(post(url(s.live(), "/ticket-types")), free, owner(s.live()));
        assertThat(created.status()).as(created.raw()).isEqualTo(201);
        Person buyer = newPerson();
        Call placed = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug", s.live().orgSlug(),
                        "eventSlug", s.live().slug(),
                        "occurrenceId", s.dates().getLast().toString(),
                        "items", List.of(Map.of("ticketTypeId", created.text("id"), "quantity", 1))),
                buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        String orderId = placed.text("id");
        assertThat(count("SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid", orderId))
                .isEqualTo(2);
        assertThat(refundable(s, orderId).get("refundableMinor").asLong()).isZero();
        Call refused = refundPass(s, orderId, wholePass(orderId, "free-" + orderId, false));
        assertThat(refused.status()).as(refused.raw()).isEqualTo(409);
        for (UUID date : s.dates())
            assertThat(ticketsOn(orderId, date, "VALID")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", orderId))
                .isZero();
    }

    // --- a date that moves --------------------------------------------------------------------------------------

    @Test
    void aMovedDateKeepsItsTicketsUnlessTheHolderGivesItUpInTime() throws Exception {
        Series s = series("Moved date", 3, 90_000, 10);
        Bought b = buyPass(s);
        Instant newStart = Instant.now().plus(40, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);
        Lifecycle.Action moved = action(call(
                post(url(s.live(), "/postpone")),
                Map.of(
                        "occurrenceId", s.dates().get(1).toString(),
                        "startsAt", newStart.toString(),
                        "endsAt", newStart.plus(1, ChronoUnit.HOURS).toString()),
                fresh(s.live())));
        assertThat(moved.kind()).isEqualTo("POSTPONE");
        for (UUID date : s.dates())
            assertThat(ticketsOn(b.orderId(), date, "VALID")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isZero();

        // The holder cannot come on the new day: that date's share goes back and its ticket, the others stay.
        long share = shareOf(b.orderId(), 2, 3);
        Call claimed = call(
                post("/v1/me/event-orders/" + b.orderId() + "/postponement-refund"),
                null,
                b.buyer().token());
        assertThat(claimed.status()).as(claimed.raw()).isEqualTo(200);
        assertThat(claimed.body().get("refundedMinor").asLong()).isEqualTo(share);
        assertThat(ticketsOn(b.orderId(), s.dates().get(1), "REFUNDED")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getFirst(), "VALID")).isEqualTo(1);
        assertThat(ticketsOn(b.orderId(), s.dates().getLast(), "VALID")).isEqualTo(1);
        assertThat(unbalancedTransactions(b.orderId())).isZero();
        // Asking again gives back nothing more.
        Call again = call(
                post("/v1/me/event-orders/" + b.orderId() + "/postponement-refund"),
                null,
                b.buyer().token());
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", b.orderId()))
                .isEqualTo(1);
    }
}
