package com.beavent.backend.events.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.payments.FakeArifPay;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Buying tickets (plan 6.4): what they cost, an order that keeps them for the payment window, a free order confirmed at
 * once, payment through the provider, and the tickets going back on sale when nobody pays.
 */
class EventCheckoutTests extends ApiTestSupport {

    @Autowired
    FakeArifPay arifpay;

    @Autowired
    CheckoutSweeps sweeps;

    // --- helpers ----------------------------------------------------------------------------------------------

    record Live(Salon salon, String orgSlug, String eventId, String slug, UUID occurrenceId) {}

    String path(Salon salon, String rest) {
        return salon.path("/events" + rest);
    }

    Map<String, Object> type(String name, String pricing, long price, Integer quantity) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", Map.of("en", name));
        body.put("pricing", pricing);
        body.put("priceMinor", price);
        if (quantity != null) body.put("quantity", quantity);
        return body;
    }

    String staff() throws Exception {
        Person person = newPerson();
        UUID user = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, user)
                .set(USER_STAFF_ROLES.ROLE_CODE, "MODERATOR")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        return signedIn.text("accessToken");
    }

    /** A published event of a new organization, with the ticket types given (name, pricing, price, quantity). */
    Live live(String title, boolean paymentsReady, List<Map<String, Object>> types) throws Exception {
        Salon salon = newSalon("Checkout " + UUID.randomUUID().toString().substring(0, 6));
        if (paymentsReady) makePaymentsReady(salon);
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String token = salon.owner().token();
        Call created = call(
                post(path(salon, "")),
                Map.of("title", title, "category", "MUSIC", "kind", "SINGLE", "sourceLanguage", "en"),
                token);
        assertThat(created.status()).as(String.valueOf(created.body())).isEqualTo(201);
        String id = created.text("id");
        assertThat(call(
                                put(path(salon, "/" + id + "/translations/en")),
                                Map.of("title", title, "summary", "A night out.", "description", "Come."),
                                token)
                        .status())
                .isEqualTo(200);
        Instant start = Instant.now().plus(10, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MINUTES);
        assertThat(call(
                                put(path(salon, "/" + id + "/schedule")),
                                Map.of(
                                        "startsAt",
                                        start.toString(),
                                        "endsAt",
                                        start.plus(3, ChronoUnit.HOURS).toString(),
                                        "timezone",
                                        "Africa/Addis_Ababa"),
                                token)
                        .status())
                .isEqualTo(200);
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("locationId", salon.location1().toString()),
                                token)
                        .status())
                .isEqualTo(200);
        for (Map<String, Object> t : types) {
            Call c = call(post(path(salon, "/" + id + "/ticket-types")), t, token);
            assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        }
        assertThat(call(post(path(salon, "/" + id + "/submit")), Map.of(), token)
                        .status())
                .isEqualTo(200);
        assertThat(call(
                                post("/v1/admin/events/" + id + "/decision"),
                                Map.of("decision", "APPROVE", "reason", "Clear and complete."),
                                staff())
                        .status())
                .isEqualTo(200);
        JsonNode event = call(get(path(salon, "/" + id)), null, token).body();
        assertThat(event.get("status").asString()).isEqualTo("PUBLISHED");
        return new Live(
                salon,
                orgSlug,
                id,
                event.get("slug").asString(),
                UUID.fromString(event.get("schedule").get("occurrenceId").asString()));
    }

    JsonNode options(Live live) throws Exception {
        return call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                .body()
                .get("items");
    }

    String typeId(Live live, String name) throws Exception {
        for (JsonNode item : options(live)) {
            if (item.get("name").get("en").asString().equals(name))
                return item.get("id").asString();
        }
        throw new AssertionError("no ticket type " + name);
    }

    Map<String, Object> order(Live live, String typeId, int quantity) {
        return Map.of(
                "organizerSlug", live.orgSlug(),
                "eventSlug", live.slug(),
                "items", List.of(Map.of("ticketTypeId", typeId, "quantity", quantity)));
    }

    Call place(Live live, String typeId, int quantity, String token) throws Exception {
        return call(post("/v1/me/event-orders"), order(live, typeId, quantity), token);
    }

    int count(String sql, Object... binds) {
        return system.resultQuery(sql, binds).fetchOne(0, Integer.class);
    }

    int bucket(Live live, String column, String typeId) {
        return count(
                "SELECT " + column + " FROM events.inventory_buckets WHERE event_id = ?::uuid AND scope = 'TICKET_TYPE'"
                        + " AND ticket_type_id = ?::uuid",
                live.eventId(),
                typeId);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void whatTicketsCostIsShownToAnyoneAndAFreeOrderIsConfirmedAtOnce() throws Exception {
        Map<String, Object> paused = type("Paused", "FREE", 0, 5);
        paused.put("status", "PAUSED");
        Live live = live("Free Night", false, List.of(type("Open door", "FREE", 0, 5), paused));
        String open = typeId(live, "Open door");

        // Anyone can ask what two tickets cost; nothing is reserved.
        Call quote = call(
                post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote"),
                Map.of("items", List.of(Map.of("ticketTypeId", open, "quantity", 2))),
                null);
        assertThat(quote.status()).as(String.valueOf(quote.body())).isEqualTo(200);
        assertThat(quote.body().get("totalMinor").asLong()).isZero();
        assertThat(quote.body().get("currency").asString()).isEqualTo("ETB");
        assertThat(quote.body().get("lines")).hasSize(1);
        assertThat(bucket(live, "reserved", open)).isZero();

        // A free order stands at once and takes the tickets; there is nothing to pay.
        Person buyer = newPerson();
        Call placed = place(live, open, 2, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        assertThat(placed.text("status")).isEqualTo("CONFIRMED");
        assertThat(placed.text("paymentStatus")).isEqualTo("NOT_REQUIRED");
        assertThat(placed.body().get("event").get("title").asString()).isEqualTo("Free Night");
        assertThat(placed.body().has("payment")).isFalse();
        assertThat(bucket(live, "sold", open)).isEqualTo(2);
        assertThat(option(options(live), "Open door").get("left").asInt()).isEqualTo(3);

        // The person sees it; nobody else does.
        String id = placed.text("id");
        assertThat(call(get("/v1/me/event-orders/" + id), null, buyer.token()).text("number"))
                .isNotBlank();
        assertThat(call(get("/v1/me/event-orders/" + id), null, newPerson().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get("/v1/me/event-orders"), null, buyer.token())
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asString())
                .isEqualTo(id);
        // The organizer has a client record of the buyer now.
        assertThat(count(
                        "SELECT count(*) FROM crm.customers WHERE org_id = ?::uuid AND user_id IS NOT NULL",
                        live.salon().id().toString()))
                .isEqualTo(1);

        // What cannot be bought: more than are left, a paused type, no tickets, a signed-out buyer.
        assertThat(place(live, open, 4, buyer.token()).status())
                .as("only 3 left")
                .isEqualTo(409);
        assertThat(place(live, typeId(live, "Paused"), 1, buyer.token()).status())
                .isEqualTo(409);
        assertThat(call(post("/v1/me/event-orders"), order(live, open, 1), null).status())
                .isEqualTo(401);
        Map<String, Object> empty = new HashMap<>(order(live, open, 1));
        empty.put("items", List.of());
        assertThat(callInvalid(post("/v1/me/event-orders"), empty, buyer.token())
                        .status())
                .isEqualTo(400);
        assertThat(place(live, UUID.randomUUID().toString(), 1, buyer.token()).status())
                .isEqualTo(400);
    }

    JsonNode option(JsonNode items, String name) {
        for (JsonNode item : items) {
            if (item.get("name").get("en").asString().equals(name)) return item;
        }
        return null;
    }

    @Test
    void aPaidOrderKeepsTheTicketsUntilItIsPaidAndThenTakesThem() throws Exception {
        Live live = live("Paid Night", true, List.of(type("Regular", "PAID", 50_000, 10)));
        String regular = typeId(live, "Regular");
        Person buyer = newPerson();

        Call quote = call(
                post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote"),
                Map.of("items", List.of(Map.of("ticketTypeId", regular, "quantity", 2))),
                null);
        // The all-in price: the two tickets and the platform's fee on them (docs/04).
        long total = quote.body().get("totalMinor").asLong();
        assertThat(quote.body().get("subtotalMinor").asLong()).isEqualTo(100_000);
        assertThat(total).isEqualTo(100_000 + quote.body().get("feesMinor").asLong());

        // The order waits for payment and keeps the two tickets.
        Call placed = place(live, regular, 2, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        assertThat(placed.text("status")).isEqualTo("PENDING_PAYMENT");
        assertThat(placed.body().get("totalMinor").asLong()).isEqualTo(total);
        assertThat(placed.body().has("expiresAt")).isTrue();
        assertThat(placed.body().get("payment").get("state").asString()).isEqualTo("AWAITING_PAYMENT");
        assertThat(placed.body().get("payment").get("dueNowMinor").asLong()).isEqualTo(total);
        String id = placed.text("id");
        assertThat(bucket(live, "reserved", regular)).isEqualTo(2);
        assertThat(option(options(live), "Regular").get("left").asInt()).isEqualTo(8);

        // The provider's page is for exactly what is due; asking again reopens the same one.
        Call started = call(post("/v1/me/event-orders/" + id + "/payment"), Map.of("language", "en"), buyer.token());
        assertThat(started.status()).as(String.valueOf(started.body())).isEqualTo(200);
        assertThat(started.text("redirectUrl")).startsWith(arifpay.url() + "/pay/");
        assertThat(started.body().get("amountMinor").asLong()).isEqualTo(total);
        String nonce = started.text("attemptId");
        assertThat(call(post("/v1/me/event-orders/" + id + "/payment"), Map.of(), buyer.token())
                        .text("attemptId"))
                .isEqualTo(nonce);
        // Someone else cannot pay or cancel it.
        assertThat(call(
                                post("/v1/me/event-orders/" + id + "/payment"),
                                Map.of(),
                                newPerson().token())
                        .status())
                .isEqualTo(404);

        // Not paid yet: checking leaves it waiting. Then the payer approves and the order stands.
        assertThat(call(post("/v1/me/event-orders/" + id + "/payment/check"), null, buyer.token())
                        .text("status"))
                .isEqualTo("PENDING_PAYMENT");
        arifpay.pay(nonce);
        JsonNode paid = call(post("/v1/me/event-orders/" + id + "/payment/check"), null, buyer.token())
                .body();
        assertThat(paid.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(paid.get("paymentStatus").asString()).isEqualTo("PAID");
        assertThat(bucket(live, "reserved", regular)).isZero();
        assertThat(bucket(live, "sold", regular)).isEqualTo(2);
        // Paid: it cannot be paid again or let go here.
        assertThat(call(post("/v1/me/event-orders/" + id + "/payment"), Map.of(), buyer.token())
                        .status())
                .isEqualTo(409);
        assertThat(call(post("/v1/me/event-orders/" + id + "/cancel"), null, buyer.token())
                        .status())
                .isEqualTo(409);
    }

    @Test
    void anOrderThatIsNotPaidInTimeOrIsCancelledGivesTheTicketsBack() throws Exception {
        Live live = live("Unpaid Night", true, List.of(type("Regular", "PAID", 50_000, 4)));
        String regular = typeId(live, "Regular");

        // Cancelled by the buyer: the tickets are back at once.
        Person first = newPerson();
        String cancelled = place(live, regular, 2, first.token()).text("id");
        assertThat(bucket(live, "reserved", regular)).isEqualTo(2);
        JsonNode closed = call(post("/v1/me/event-orders/" + cancelled + "/cancel"), null, first.token())
                .body();
        assertThat(closed.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(bucket(live, "reserved", regular)).isZero();

        // Two orders take the four tickets; a third finds none left.
        Person a = newPerson();
        Person b = newPerson();
        String orderA = place(live, regular, 2, a.token()).text("id");
        place(live, regular, 2, b.token());
        assertThat(place(live, regular, 1, newPerson().token()).status()).isEqualTo(409);

        // A reservation that ran out is let go by the sweep, and the tickets can be bought again.
        system.execute(
                "UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", orderA);
        assertThat(sweeps.expireUnpaid(Instant.now())).isGreaterThanOrEqualTo(1);
        assertThat(call(get("/v1/me/event-orders/" + orderA), null, a.token()).text("status"))
                .isEqualTo("EXPIRED");
        assertThat(bucket(live, "reserved", regular)).isEqualTo(2);
        assertThat(place(live, regular, 2, newPerson().token()).status()).isEqualTo(201);
        assertThat(sweeps.expireUnpaid(Instant.now())).as("nothing more is due").isZero();
    }

    @Test
    void aPaymentThatArrivesAfterTheReservationRanOutIsHonouredIfTheTicketsAreStillThereAndRefundedIfNot()
            throws Exception {
        Live live = live("Late Night", true, List.of(type("Regular", "PAID", 50_000, 2)));
        String regular = typeId(live, "Regular");

        // Late, tickets still there: the order stands.
        Person buyer = newPerson();
        String id = place(live, regular, 2, buyer.token()).text("id");
        String nonce = call(post("/v1/me/event-orders/" + id + "/payment"), Map.of(), buyer.token())
                .text("attemptId");
        system.execute("UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", id);
        sweeps.expireUnpaid(Instant.now());
        assertThat(bucket(live, "reserved", regular)).isZero();
        arifpay.session(nonce).status = "SUCCESS"; // the provider's page was still open
        notify(nonce);
        waitFor("the late payment confirms the order", () -> orderStatus(id).equals("CONFIRMED"));
        assertThat(bucket(live, "sold", regular)).isEqualTo(2);

        // Late, tickets gone: the money goes back and the order does not stand.
        Live gone = live("Gone Night", true, List.of(type("Regular", "PAID", 50_000, 2)));
        String goneType = typeId(gone, "Regular");
        Person slow = newPerson();
        String slowId = place(gone, goneType, 2, slow.token()).text("id");
        String slowNonce = call(post("/v1/me/event-orders/" + slowId + "/payment"), Map.of(), slow.token())
                .text("attemptId");
        system.execute(
                "UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", slowId);
        sweeps.expireUnpaid(Instant.now());
        // Someone else takes both tickets (the organizer keeps them back).
        assertThat(call(
                                post(path(gone.salon(), "/" + gone.eventId() + "/holds")),
                                Map.of("ticketTypeId", goneType, "name", "Press", "quantity", 2),
                                gone.salon().owner().token())
                        .status())
                .isEqualTo(201);
        arifpay.session(slowNonce).status = "SUCCESS";
        notify(slowNonce);
        waitFor(
                "the late payment is refunded",
                () -> count("SELECT count(*) FROM payments.refunds WHERE attempt_id = ?::uuid", slowNonce) > 0);
        assertThat(orderStatus(slowId)).isEqualTo("EXPIRED");
        assertThat(bucket(gone, "sold", goneType)).isZero();
    }

    /** ArifPay's notification: unsigned, and only a cue to look the session up. */
    void notify(String nonce) throws Exception {
        FakeArifPay.Session s = arifpay.session(nonce);
        assertThat(call(
                                post("/v1/hooks/arifpay"),
                                Map.of("sessionId", s.sessionId, "nonce", nonce, "transactionStatus", "SUCCESS"),
                                null)
                        .status())
                .isEqualTo(200);
    }

    String orderStatus(String id) {
        return (String) system.fetchValue("select status from commerce.orders where id = ?::uuid", UUID.fromString(id));
    }

    static void waitFor(String what, java.util.function.BooleanSupplier done) throws Exception {
        long until = System.currentTimeMillis() + 20_000;
        while (System.currentTimeMillis() < until) {
            if (done.getAsBoolean()) return;
            Thread.sleep(250);
        }
        throw new AssertionError("Timed out waiting for: " + what);
    }
}
