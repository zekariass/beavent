package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport.Person;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Selling tickets at the door (plan 7.5): cash into the date's drawer, tickets issued at once from the same stock as
 * online orders, a retry that sells nothing twice, cash refunds, and a door role that can sell and do nothing else.
 */
class BoxOfficeTests extends DoorTestSupport {

    Live live(String title) throws Exception {
        return live(
                title,
                true,
                List.of(
                        type("General", "PAID", 50_000, 10),
                        type("Free pass", "FREE", 0, 20),
                        type("Scarce", "PAID", 10_000, 5)));
    }

    String idem() {
        return "sale-" + UUID.randomUUID();
    }

    Map<String, Object> sale(Live live, String typeName, int quantity) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("occurrenceId", live.occurrenceId().toString());
        body.put("items", List.of(Map.of("ticketTypeId", typeId(live, typeName), "quantity", quantity)));
        return body;
    }

    Call sell(Live live, String token, String key, Map<String, Object> body) throws Exception {
        return call(post(doorPath(live, "/box-office/sales")).header("Idempotency-Key", key), body, token);
    }

    /** A request the contract forbids, to see how the server answers it. */
    Call sellInvalid(Live live, String token, Map<String, Object> body) throws Exception {
        return callInvalid(post(doorPath(live, "/box-office/sales")).header("Idempotency-Key", idem()), body, token);
    }

    Call openDrawer(Live live, String token, long floatMinor) throws Exception {
        return call(
                post(doorPath(live, "/box-office/drawer/open")),
                Map.of("occurrenceId", live.occurrenceId().toString(), "openingFloatMinor", floatMinor),
                token);
    }

    JsonNode drawer(Live live, String token) throws Exception {
        Call c = call(get(doorPath(live, "/box-office/drawer?occurrenceId=" + live.occurrenceId())), null, token);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    long expected(Live live, String token) throws Exception {
        return drawer(live, token).get("current").get("expectedMinor").asLong();
    }

    int sold(Live live, String typeName) throws Exception {
        return bucket(live, "sold", typeId(live, typeName));
    }

    int audits(UUID orgId, String action) {
        return count("SELECT count(*) FROM platform.audit_log WHERE org_id = ? AND action = ?", orgId, action);
    }

    Call refund(Live live, String token, String orderId, String key, Map<String, Object> body) throws Exception {
        return call(
                post(doorPath(live, "/box-office/sales/" + orderId + "/refunds"))
                        .header("Idempotency-Key", key),
                body,
                token);
    }

    Map<String, Object> because(String note) {
        return Map.of("reason", "CUSTOMER_REQUEST", "note", note);
    }

    @Test
    void aCashSaleIssuesTheTicketsAndFillsTheDrawer() throws Exception {
        Live live = live("Door Sale");
        Person desk = staff(live, "BOX_OFFICE", live.occurrenceId());
        String token = desk.token();

        // What the door can sell, with the drawer still closed: paid tickets cannot be sold yet.
        Call menu = call(get(doorPath(live, "/box-office?occurrenceId=" + live.occurrenceId())), null, token);
        assertThat(menu.status()).as(menu.raw()).isEqualTo(200);
        assertThat(menu.body().get("tickets")).hasSize(3);
        assertThat(menu.body().has("drawer")).isFalse();
        Call closed = sell(live, token, idem(), sale(live, "General", 1));
        assertThat(closed.status()).as(closed.raw()).isEqualTo(409);
        assertThat(sold(live, "General")).isZero();

        // The drawer of the date opens with a float.
        assertThat(openDrawer(live, token, 100_000).status()).isEqualTo(201);
        assertThat(openDrawer(live, token, 100_000).status()).isEqualTo(409);

        Call quote = call(post(doorPath(live, "/box-office/quote")), sale(live, "General", 2), token);
        assertThat(quote.status()).as(quote.raw()).isEqualTo(200);
        long total = quote.body().get("totalMinor").asLong();
        assertThat(total).isGreaterThanOrEqualTo(100_000);

        Map<String, Object> request = sale(live, "General", 2);
        request.put("cashTenderedMinor", total + 25_000);
        request.put("buyerName", "Selam Bekele");
        request.put("buyerPhone", "0911223344");
        request.put("language", "en");
        String key = idem();
        Call made = sell(live, token, key, request);
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        JsonNode sold = made.body();
        assertThat(sold.get("replayed").asBoolean()).isFalse();
        assertThat(sold.get("totalMinor").asLong()).isEqualTo(total);
        assertThat(sold.get("changeMinor").asLong()).isEqualTo(25_000);
        assertThat(sold.get("receiptNumber").asString()).startsWith("R");
        assertThat(sold.get("sms").asString()).isEqualTo("SENT");
        JsonNode tickets = sold.get("tickets");
        assertThat(tickets).hasSize(2);
        assertThat(tickets.get(0).get("status").asString()).isEqualTo("VALID");
        assertThat(tickets.get(0).get("qrSecret").asString()).startsWith("BV1.");
        assertThat(tickets.get(0).get("holderName").asString()).isEqualTo("Selam Bekele");
        String orderId = sold.get("orderId").asString();

        // It is an order of the channel BOX_OFFICE, completed, paid in cash into the drawer, and a receipt exists.
        Map<String, Object> order = system.resultQuery(
                        "SELECT channel, status, payment_status, total_minor, paid_minor FROM commerce.orders WHERE id = ?::uuid",
                        orderId)
                .fetchOne()
                .intoMap();
        assertThat(order.get("channel")).isEqualTo("BOX_OFFICE");
        assertThat(order.get("status")).isEqualTo("COMPLETED");
        assertThat(order.get("payment_status")).isEqualTo("PAID");
        assertThat(((Number) order.get("paid_minor")).longValue()).isEqualTo(total);
        assertThat(count(
                        "SELECT count(*) FROM payments.payment_attempts a JOIN payments.payment_intents i ON i.id = a.intent_id"
                                + " WHERE i.order_id = ?::uuid AND a.method_code = 'CASH' AND a.status = 'SUCCEEDED'",
                        orderId))
                .isEqualTo(1);
        assertThat(expected(live, token)).isEqualTo(100_000 + total);
        assertThat(sold(live, "General")).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid", orderId))
                .isEqualTo(2);
        assertThat(sms.lastMessageTo(ethiopian("0911223344")))
                .contains(tickets.get(0).get("serial").asString())
                .contains(tickets.get(1).get("serial").asString());
        Call receipt = call(get(doorPath(live, "/box-office/sales/" + orderId + "/receipt")), null, token);
        assertThat(receipt.status()).as(receipt.raw()).isEqualTo(200);
        assertThat(receipt.body().get("totalMinor").asLong()).isEqualTo(total);

        // The same key again is the same sale: nothing is sold, taken or issued twice, and the tickets show again.
        Call retry = sell(live, token, key, request);
        assertThat(retry.status()).as(retry.raw()).isEqualTo(200);
        assertThat(retry.body().get("replayed").asBoolean()).isTrue();
        assertThat(retry.body().get("orderId").asString()).isEqualTo(orderId);
        assertThat(retry.body().get("tickets").get(0).get("qrSecret").asString())
                .isEqualTo(tickets.get(0).get("qrSecret").asString());
        assertThat(sold(live, "General")).isEqualTo(2);
        assertThat(expected(live, token)).isEqualTo(100_000 + total);
        // The same key with another sale is refused.
        Call reused = sell(live, token, key, sale(live, "General", 1));
        assertThat(reused.status()).isEqualTo(422);

        // Cash that falls short is refused before anything is sold.
        Map<String, Object> short_ = sale(live, "General", 1);
        short_.put("cashTenderedMinor", 1_000);
        assertThat(sell(live, token, idem(), short_).status()).isEqualTo(400);
        assertThat(sold(live, "General")).isEqualTo(2);

        // The tickets are good at the door: a scanner admits one, once.
        open(live);
        Gate gate = gate(live, "Door phone", "Main gate", null);
        Ticket first = new Ticket(
                tickets.get(0).get("id").asString(),
                tickets.get(0).get("serial").asString(),
                tickets.get(0).get("qrSecret").asString(),
                sha256(tickets.get(0).get("qrSecret").asString()));
        assertThat(scanQr(gate, first, "IN").get("result").asString()).isEqualTo("ADMITTED");
        assertThat(scanQr(gate, first, "IN").get("result").asString()).isEqualTo("ALREADY_INSIDE");

        // The counters follow the sale, and it is all audited.
        JsonNode counters = counters(live, owner(live), "").get("totals");
        assertThat(counters.get("sold").asInt()).isEqualTo(2);
        assertThat(counters.get("inside").asInt()).isEqualTo(1);
        UUID org = live.salon().id();
        assertThat(audits(org, "box_office.sold")).isEqualTo(1);
        assertThat(audits(org, "box_office.drawer_opened")).isEqualTo(1);

        // Counting the drawer: it closes level.
        long expected = expected(live, token);
        Call closing = call(
                post(doorPath(
                        live,
                        "/box-office/drawer/"
                                + drawer(live, token).get("current").get("id").asString() + "/close")),
                Map.of("countedMinor", expected),
                token);
        assertThat(closing.status()).as(closing.raw()).isEqualTo(200);
        assertThat(closing.body().get("varianceMinor").asLong()).isZero();
        assertThat(drawer(live, token).has("current")).isFalse();
    }

    static String ethiopian(String local) {
        return "+251" + local.substring(1);
    }

    @Test
    void freeTicketsNeedNoDrawerAndNoReceipt() throws Exception {
        Live live = live("Free Door");
        Person desk = staff(live, "BOX_OFFICE", null);
        Call made = sell(live, desk.token(), idem(), sale(live, "Free pass", 3));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        assertThat(made.body().get("totalMinor").asLong()).isZero();
        assertThat(made.body().get("tickets")).hasSize(3);
        assertThat(made.body().has("receiptNumber")).isFalse();
        assertThat(made.body().get("sms").asString()).isEqualTo("NOT_ASKED");
        assertThat(sold(live, "Free pass")).isEqualTo(3);
    }

    @Test
    void thePlacesAreTheSameAsOnline() throws Exception {
        Live live = live("Shared Stock");
        Person desk = staff(live, "BOX_OFFICE", null);
        String token = desk.token();
        openDrawer(live, token, 0);
        String scarce = typeId(live, "Scarce"); // five places

        // An online order waiting for payment holds three of them: the door has two left, and sees it.
        Person online = newPerson();
        Call waiting = place(live, scarce, 3, online.token());
        assertThat(waiting.status()).as(waiting.raw()).isEqualTo(201);
        Call menu = call(get(doorPath(live, "/box-office?occurrenceId=" + live.occurrenceId())), null, token);
        assertThat(option(menu.body().get("tickets"), "Scarce").get("left").asInt())
                .isEqualTo(2);
        assertThat(sell(live, token, idem(), sale(live, "Scarce", 3)).status()).isEqualTo(409);
        assertThat(sell(live, token, idem(), sale(live, "Scarce", 2)).status()).isEqualTo(201);
        assertThat(sell(live, token, idem(), sale(live, "Scarce", 1)).status()).isEqualTo(409);
        assertThat(sold(live, "Scarce")).isEqualTo(2);

        // The online buyer lets go: the places are back for the door.
        assertThat(call(post("/v1/me/event-orders/" + waiting.text("id") + "/cancel"), null, online.token())
                        .status())
                .isEqualTo(200);
        assertThat(sell(live, token, idem(), sale(live, "Scarce", 3)).status()).isEqualTo(201);
        assertThat(sold(live, "Scarce")).isEqualTo(5);
        // And online, nothing is left.
        assertThat(place(live, scarce, 1, newPerson().token()).status()).isEqualTo(409);
    }

    @Test
    void twoWindowsSellingTheLastPlacesNeverOversell() throws Exception {
        Live live = live("Race At The Door");
        Person desk = staff(live, "BOX_OFFICE", null);
        String token = desk.token();
        openDrawer(live, token, 0);
        List<Map<String, Object>> bodies = new ArrayList<>();
        for (int i = 0; i < 9; i++) bodies.add(sale(live, "Scarce", 1)); // five places, nine buyers at once
        ExecutorService pool = Executors.newFixedThreadPool(9);
        try {
            List<Future<Call>> calls = new ArrayList<>();
            for (Map<String, Object> body : bodies) {
                String key = idem();
                Callable<Call> task = () -> sell(live, token, key, body);
                calls.add(pool.submit(task));
            }
            int made = 0;
            int soldOut = 0;
            for (Future<Call> f : calls) {
                Call c = f.get();
                if (c.status() == 201) made++;
                else if (c.status() == 409 && "SOLD_OUT".equals(c.text("code"))) soldOut++;
                else throw new AssertionError("unexpected " + c.status() + " " + c.raw());
            }
            assertThat(made).isEqualTo(5);
            assertThat(soldOut).isEqualTo(4);
        } finally {
            pool.shutdown();
        }
        assertThat(sold(live, "Scarce")).isEqualTo(5);
        assertThat(count(
                        "SELECT count(*) FROM events.tickets t JOIN events.ticket_types tt ON tt.id = t.ticket_type_id"
                                + " WHERE t.event_id = ?::uuid AND tt.name_i18n->>'en' = 'Scarce'",
                        live.eventId()))
                .isEqualTo(5);
        // What the buyers who got a place paid is exactly what is in the drawer.
        assertThat(expected(live, token))
                .isEqualTo(system.resultQuery(
                                "SELECT coalesce(sum(total_minor), 0) FROM commerce.orders WHERE channel = 'BOX_OFFICE'"
                                        + " AND org_id = ?",
                                live.salon().id())
                        .fetchOne(0, Long.class));

        // One sale sent twice at the same moment is one sale.
        String key = idem();
        Map<String, Object> free = sale(live, "Free pass", 2);
        ExecutorService twins = Executors.newFixedThreadPool(2);
        try {
            Future<Call> a = twins.submit(() -> sell(live, token, key, free));
            Future<Call> b = twins.submit(() -> sell(live, token, key, free));
            Call x = a.get();
            Call y = b.get();
            assertThat(List.of(x.status(), y.status())).contains(201);
            assertThat(x.status()).as(x.raw()).isIn(200, 201);
            assertThat(y.status()).as(y.raw()).isIn(200, 201);
        } finally {
            twins.shutdown();
        }
        assertThat(sold(live, "Free pass")).isEqualTo(2);
    }

    @Test
    void cashGoesBackFromTheDrawerAndThePlacesGoBackOnSale() throws Exception {
        Live live = live("Refunds At The Door");
        Person desk = staff(live, "BOX_OFFICE", null);
        String token = desk.token();
        String owner = owner(live);
        openDrawer(live, token, 50_000);
        Call made = sell(live, token, idem(), sale(live, "General", 2));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        String orderId = made.text("orderId");
        long total = made.body().get("totalMinor").asLong();
        String lineId = system.resultQuery(
                        "SELECT id FROM commerce.order_lines WHERE order_id = ?::uuid AND line_type = 'TICKET'",
                        orderId)
                .fetchOne(0, String.class);
        String first = made.body().get("tickets").get(0).get("id").asString();
        String second = made.body().get("tickets").get(1).get("id").asString();
        long afterSale = expected(live, token);
        assertThat(afterSale).isEqualTo(50_000 + total);

        // The door role sells and nothing more: it cannot give money back.
        Call refused = refund(live, token, orderId, idem(), because("Changed their mind"));
        assertThat(refused.status()).isEqualTo(403);
        assertThat(sold(live, "General")).isEqualTo(2);

        // The organizer gives back one of the two tickets, in cash, from the open drawer.
        String key = idem();
        Map<String, Object> one = new HashMap<>(because("Changed their mind"));
        one.put("lines", List.of(Map.of("orderLineId", lineId, "quantity", 1)));
        Call given = refund(live, owner, orderId, key, one);
        assertThat(given.status()).as(given.raw()).isEqualTo(200);
        long back = given.body().get("cashBackMinor").asLong();
        assertThat(back).isEqualTo(total / 2);
        assertThat(given.body().get("ticketsTakenBack").asInt()).isEqualTo(1);
        assertThat(given.body().get("repeated").asBoolean()).isFalse();
        assertThat(expected(live, token)).isEqualTo(afterSale - back);
        // The highest unit is the one taken back; the other is still good, and the place is on sale again.
        Map<String, String> states = new HashMap<>();
        system.resultQuery("SELECT id::text, status FROM events.tickets WHERE order_id = ?::uuid", orderId)
                .forEach(r -> states.put(r.get(0, String.class), r.get(1, String.class)));
        assertThat(states.values()).containsExactlyInAnyOrder("VALID", "REFUNDED");
        assertThat(sold(live, "General")).isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM commerce.cash_movements m JOIN commerce.cash_drawer_sessions s ON s.id = m.session_id"
                                + " WHERE s.org_id = ? AND m.kind = 'REFUND'",
                        live.salon().id()))
                .isEqualTo(1);
        // The same request again gives back nothing more.
        Call again = refund(live, owner, orderId, key, one);
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        assertThat(again.body().get("repeated").asBoolean()).isTrue();
        assertThat(expected(live, token)).isEqualTo(afterSale - back);
        assertThat(sold(live, "General")).isEqualTo(1);

        // The ticket given back is refused at the door; the other one is let in.
        open(live);
        Gate gate = gate(live, "Door", null, null);
        String refunded = states.get(first).equals("REFUNDED") ? first : second;
        String valid = refunded.equals(first) ? second : first;
        JsonNode sale = made.body();
        Ticket gone = ticket(sale, refunded);
        Ticket good = ticket(sale, valid);
        assertThat(scanQr(gate, gone, "IN").get("result").asString()).isEqualTo("VOID");
        assertThat(scanQr(gate, good, "IN").get("result").asString()).isEqualTo("ADMITTED");

        // Everything that is left is given back too, and then there is nothing more.
        Call rest = refund(live, owner, orderId, idem(), because("The rest, please"));
        assertThat(rest.status()).as(rest.raw()).isEqualTo(200);
        assertThat(rest.body().get("refundedMinor").asLong()).isEqualTo(total - back);
        assertThat(sold(live, "General")).isZero();
        assertThat(refund(live, owner, orderId, idem(), because("Once more")).status())
                .isEqualTo(409);
        assertThat(expected(live, token)).isEqualTo(50_000);
        assertThat(audits(live.salon().id(), "box_office.refunded")).isEqualTo(2);

        // With the drawer closed, cash cannot go back (and it must not be taken from nowhere).
        Call sale2 = sell(live, token, idem(), sale(live, "General", 1));
        assertThat(sale2.status()).isEqualTo(201);
        String current = drawer(live, token).get("current").get("id").asString();
        assertThat(call(
                                post(doorPath(live, "/box-office/drawer/" + current + "/close")),
                                Map.of("countedMinor", expected(live, token)),
                                token)
                        .status())
                .isEqualTo(200);
        assertThat(refund(live, owner, sale2.text("orderId"), idem(), because("Closed drawer"))
                        .status())
                .isEqualTo(409);
    }

    @Test
    void aCashRefundAboveBr5000AtTheDoorNeedsAFreshCodeAndOneAtTheLimitDoesNot() throws Exception {
        // Eight tickets of Br 2,500: two come to exactly Br 5,000, three to Br 7,500.
        Live live = live("Big Door Refunds", true, List.of(type("Gold", "PAID", 250_000, 20)));
        Person desk = staff(live, "BOX_OFFICE", null);
        String owner = owner(live);
        openDrawer(live, desk.token(), 50_000);
        Call made = sell(live, desk.token(), idem(), sale(live, "Gold", 8));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        String orderId = made.text("orderId");
        String lineId = system.resultQuery(
                        "SELECT id FROM commerce.order_lines WHERE order_id = ?::uuid AND line_type = 'TICKET'",
                        orderId)
                .fetchOne(0, String.class);
        long afterSale = expected(live, desk.token());
        Function<Integer, Map<String, Object>> tickets = quantity -> {
            Map<String, Object> body = new HashMap<>(because("Cannot come"));
            body.put("lines", List.of(Map.of("orderLineId", lineId, "quantity", quantity)));
            return body;
        };

        // Exactly at the threshold: no code.
        Call atLimit = refund(live, owner, orderId, idem(), tickets.apply(2));
        assertThat(atLimit.status()).as(atLimit.raw()).isEqualTo(200);
        assertThat(atLimit.body().get("cashBackMinor").asLong()).isEqualTo(500_000);

        // Above it: the answer tells the client to ask for a code, and no cash leaves the drawer.
        String key = idem();
        Call over = refund(live, owner, orderId, key, tickets.apply(3));
        assertThat(over.status()).isEqualTo(403);
        assertThat(over.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(expected(live, desk.token())).isEqualTo(afterSale - 500_000);
        assertThat(sold(live, "Gold")).isEqualTo(6);
        // Too old a code is refused; a code of someone who may not refund does not help (the door role cannot refund).
        assertThat(refund(live, staleStepUp(live.salon().owner()), orderId, key, tickets.apply(3))
                        .status())
                .isEqualTo(401);
        assertThat(refund(live, stepUp(desk), orderId, key, tickets.apply(3)).status())
                .isEqualTo(403);
        assertThat(sold(live, "Gold")).isEqualTo(6);

        // With a fresh code it goes through; the same request again gives back nothing more and needs no new code.
        Call given = refund(live, stepUp(live.salon().owner()), orderId, key, tickets.apply(3));
        assertThat(given.status()).as(given.raw()).isEqualTo(200);
        assertThat(given.body().get("cashBackMinor").asLong()).isEqualTo(750_000);
        Call again = refund(live, owner, orderId, key, tickets.apply(3));
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        assertThat(again.body().get("repeated").asBoolean()).isTrue();
        assertThat(expected(live, desk.token())).isEqualTo(afterSale - 1_250_000);
        assertThat(sold(live, "Gold")).isEqualTo(3);
    }

    Ticket ticket(JsonNode sale, String id) throws Exception {
        for (JsonNode t : sale.get("tickets")) {
            if (t.get("id").asString().equals(id)) {
                String qr = t.get("qrSecret").asString();
                return new Ticket(id, t.get("serial").asString(), qr, sha256(qr));
            }
        }
        throw new AssertionError("no ticket " + id);
    }

    @Test
    void theBoxOfficeRoleCanSellAndNothingElse() throws Exception {
        Live live = live("Only Selling");
        Live other = live("Other Event Of Another Organizer");
        Person desk = staff(live, "BOX_OFFICE", live.occurrenceId());
        String token = desk.token();
        openDrawer(live, token, 10_000);
        Call made = sell(live, token, idem(), sale(live, "General", 1));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        String orderId = made.text("orderId");

        String org = live.salon().path("");
        // Not the organization's own till, its walk-in sales, its cash drawer or its refunds.
        assertThat(call(get(org + "/cash-drawer?locationId=" + live.salon().location1()), null, token)
                        .status())
                .isEqualTo(403);
        assertThat(call(
                                post(org + "/sales"),
                                Map.of(
                                        "locationId", live.salon().location1().toString(),
                                        "items",
                                                List.of(Map.of(
                                                        "variantId",
                                                        UUID.randomUUID().toString(),
                                                        "quantity",
                                                        1))),
                                token)
                        .status())
                .isEqualTo(403);
        assertThat(call(get(org + "/orders/" + orderId + "/receipt"), null, token)
                        .status())
                .isEqualTo(403);
        assertThat(call(get(org + "/orders/" + orderId + "/refundable"), null, token)
                        .status())
                .isIn(403, 404);
        assertThat(refund(live, token, orderId, idem(), because("Not for me")).status())
                .isEqualTo(403);
        // Not the event: its details, the guest list, the sales numbers, devices, staff, ticket types.
        assertThat(call(get(doorPath(live, "")), null, token).status()).isEqualTo(403);
        assertThat(call(get(doorPath(live, "/attendees")), null, token).status())
                .isEqualTo(403);
        assertThat(call(get(doorPath(live, "/sales")), null, token).status()).isEqualTo(403);
        assertThat(call(get(doorPath(live, "/staff")), null, token).status()).isEqualTo(403);
        assertThat(call(post(doorPath(live, "/devices")), Map.of("name", "Mine"), token)
                        .status())
                .isEqualTo(403);
        assertThat(call(post(doorPath(live, "/ticket-types")), type("Free for me", "FREE", 0, 1), token)
                        .status())
                .isEqualTo(403);
        assertThat(call(
                                post(doorPath(
                                        live,
                                        "/tickets/"
                                                + made.body()
                                                        .get("tickets")
                                                        .get(0)
                                                        .get("id")
                                                        .asString() + "/void")),
                                Map.of("reason", "No"),
                                token)
                        .status())
                .isEqualTo(403);
        // Not other events of the organizer, nor another organization's.
        Call otherEvent = call(get(live.salon().path("/events/" + other.eventId() + "/box-office")), null, token);
        assertThat(otherEvent.status()).isIn(403, 404);
        assertThat(call(get(other.salon().path("/events/" + other.eventId() + "/box-office")), null, token)
                        .status())
                .isIn(403, 404);
        // Nor a sale or drawer of another date or event (a date assigned to them only).
        assertThat(call(get(doorPath(live, "/box-office/sales/" + UUID.randomUUID())), null, token)
                        .status())
                .isEqualTo(404);
        // Nobody signed in, nobody sells.
        assertThat(callInvalid(
                                post(doorPath(live, "/box-office/sales")).header("Idempotency-Key", idem()),
                                sale(live, "General", 1),
                                null)
                        .status())
                .isEqualTo(401);
        // Door staff who only scan cannot sell.
        Person scanner = staff(live, "CHECK_IN", null);
        assertThat(sell(live, scanner.token(), idem(), sale(live, "Free pass", 1))
                        .status())
                .isEqualTo(403);
        assertThat(call(get(doorPath(live, "/box-office?occurrenceId=" + live.occurrenceId())), null, scanner.token())
                        .status())
                .isEqualTo(403);
        // The sale made was the only one.
        assertThat(count(
                        "SELECT count(*) FROM events.box_office_sales WHERE org_id = ?",
                        live.salon().id()))
                .isEqualTo(1);
    }

    @Test
    void anOrganizerWithTheRightsAlsoSellsAndTheDrawerNeedsItsOwnRight() throws Exception {
        Live live = live("Owner At The Door");
        String owner = owner(live);
        assertThat(openDrawer(live, owner, 0).status()).isEqualTo(201);
        Call made = sell(live, owner, idem(), sale(live, "General", 1));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        // A date that is not the event's, a ticket type that is not for sale, a sale of nothing.
        Map<String, Object> wrongDate = sale(live, "General", 1);
        wrongDate.put("occurrenceId", UUID.randomUUID().toString());
        assertThat(sell(live, owner, idem(), wrongDate).status()).isEqualTo(404);
        Map<String, Object> nothing = sale(live, "General", 1);
        nothing.put("items", List.of());
        assertThat(sellInvalid(live, owner, nothing).status()).isEqualTo(400);
        Map<String, Object> strange = sale(live, "General", 1);
        strange.put("items", List.of(Map.of("ticketTypeId", UUID.randomUUID().toString(), "quantity", 1)));
        assertThat(sell(live, owner, idem(), strange).status()).isEqualTo(400);
        Map<String, Object> badPhone = sale(live, "General", 1);
        badPhone.put("buyerPhone", "12");
        assertThat(sell(live, owner, idem(), badPhone).status()).isEqualTo(400);
        // The sales of the date, newest first.
        Call list = call(get(doorPath(live, "/box-office/sales?occurrenceId=" + live.occurrenceId())), null, owner);
        assertThat(list.body().get("items")).hasSize(1);
        assertThat(list.body().get("items").get(0).get("ticketsValid").asInt()).isEqualTo(1);
        // Cash put in and taken out of the drawer.
        String session = drawer(live, owner).get("current").get("id").asString();
        long before = expected(live, owner);
        assertThat(call(
                                post(doorPath(live, "/box-office/drawer/" + session + "/movements")),
                                Map.of("kind", "DROP", "amountMinor", 10_000, "note", "To the safe"),
                                owner)
                        .status())
                .isEqualTo(200);
        assertThat(expected(live, owner)).isEqualTo(before - 10_000);
        assertThat(call(
                                post(doorPath(live, "/box-office/drawer/" + session + "/movements")),
                                Map.of("kind", "PAY_OUT", "amountMinor", before * 2),
                                owner)
                        .status())
                .isEqualTo(422);
        // A drawer session of another event is not reachable through this one.
        Live other = live("Somebody Else's Drawer");
        assertThat(call(
                                post(other.salon()
                                        .path("/events/" + other.eventId() + "/box-office/drawer/" + session
                                                + "/close")),
                                Map.of("countedMinor", 0),
                                owner(other))
                        .status())
                .isEqualTo(404);
    }

    @Test
    void aSaleShowsItsLinesAndTicketsAreGivenBackByQuantityOnceEachAndNeverMoreThanSold() throws Exception {
        Live live = live("Partial Refunds");
        String token = staff(live, "BOX_OFFICE", null).token();
        String owner = owner(live);
        openDrawer(live, token, 50_000);
        Call made = sell(live, token, idem(), sale(live, "General", 3));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        String orderId = made.text("orderId");
        long total = made.body().get("totalMinor").asLong();
        JsonNode line = made.body().get("lines").get(0);
        assertThat(made.body().get("lines")).hasSize(1);
        assertThat(line.get("name").get("en").asString()).isEqualTo("General");
        assertThat(line.get("quantity").asInt()).isEqualTo(3);
        assertThat(line.get("unitPriceMinor").asLong()).isEqualTo(50_000);
        assertThat(line.get("totalMinor").asLong()).isEqualTo(total);
        assertThat(line.get("refundedQuantity").asInt()).isZero();
        assertThat(line.get("refundableQuantity").asInt()).isEqualTo(3);
        assertThat(line.get("refundableMinor").asLong()).isEqualTo(total);
        String lineId = line.get("id").asString();
        long afterSale = expected(live, token);

        // One ticket back, by quantity: a third of the line, one ticket voided, the drawer gives that cash.
        Map<String, Object> one = new HashMap<>(because("One of three"));
        one.put("lines", List.of(Map.of("orderLineId", lineId, "quantity", 1)));
        Call first = refund(live, owner, orderId, idem(), one);
        assertThat(first.status()).as(first.raw()).isEqualTo(200);
        long back = first.body().get("cashBackMinor").asLong();
        assertThat(back).isEqualTo(total / 3);
        assertThat(first.body().get("ticketsTakenBack").asInt()).isEqualTo(1);
        assertThat(expected(live, token)).isEqualTo(afterSale - back);
        JsonNode read = call(get(doorPath(live, "/box-office/sales/" + orderId)), null, token)
                .body()
                .get("lines")
                .get(0);
        assertThat(read.get("refundedQuantity").asInt()).isEqualTo(1);
        assertThat(read.get("refundableQuantity").asInt()).isEqualTo(2);
        assertThat(read.get("refundedMinor").asLong()).isEqualTo(back);
        assertThat(read.get("refundableMinor").asLong()).isEqualTo(total - back);
        assertThat(sold(live, "General")).isEqualTo(2);

        // More than is left, or a line that is not the sale's, is refused and moves nothing.
        Map<String, Object> tooMany = new HashMap<>(because("Too many"));
        tooMany.put("lines", List.of(Map.of("orderLineId", lineId, "quantity", 3)));
        assertThat(refund(live, owner, orderId, idem(), tooMany).status()).isEqualTo(400);
        Map<String, Object> stranger = new HashMap<>(because("Not this sale"));
        stranger.put("lines", List.of(Map.of("orderLineId", UUID.randomUUID().toString(), "quantity", 1)));
        assertThat(refund(live, owner, orderId, idem(), stranger).status()).isEqualTo(400);
        assertThat(expected(live, token)).isEqualTo(afterSale - back);

        // The other two, under one key; sending it twice gives back nothing more, even though nothing is left now.
        String key = idem();
        Map<String, Object> rest = new HashMap<>(because("The other two"));
        rest.put("lines", List.of(Map.of("orderLineId", lineId, "quantity", 2)));
        Call second = refund(live, owner, orderId, key, rest);
        assertThat(second.status()).as(second.raw()).isEqualTo(200);
        assertThat(second.body().get("cashBackMinor").asLong()).isEqualTo(total - back);
        assertThat(second.body().get("repeated").asBoolean()).isFalse();
        Call again = refund(live, owner, orderId, key, rest);
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        assertThat(again.body().get("repeated").asBoolean()).isTrue();
        assertThat(again.body().get("cashBackMinor").asLong()).isEqualTo(total - back);
        assertThat(expected(live, token)).isEqualTo(50_000);
        assertThat(refund(live, owner, orderId, idem(), rest).status()).isEqualTo(400);
        assertThat(refund(live, owner, orderId, idem(), because("All of it")).status())
                .isEqualTo(409);
        assertThat(sold(live, "General")).isZero();
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND status = 'VALID'",
                                orderId)
                        .fetchOne(0, Integer.class))
                .isZero();
    }

    @Test
    void theDoorAnswersCarryTheZoneOfTheEvent() throws Exception {
        Live live = live("Zone Of The Event");
        system.execute("UPDATE events.occurrences SET timezone = 'Africa/Nairobi' WHERE id = ?", live.occurrenceId());
        String token = staff(live, "BOX_OFFICE", null).token();
        String zone = "Africa/Nairobi";
        openDrawer(live, token, 50_000);
        assertThat(drawer(live, token).get("timezone").asString()).isEqualTo(zone);
        Call made = sell(live, token, idem(), sale(live, "General", 1));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        assertThat(made.body().get("timezone").asString()).isEqualTo(zone);
        String orderId = made.text("orderId");
        assertThat(call(get(doorPath(live, "/box-office/sales/" + orderId)), null, token)
                        .body()
                        .get("timezone")
                        .asString())
                .isEqualTo(zone);
        Call list = call(get(doorPath(live, "/box-office/sales?occurrenceId=" + live.occurrenceId())), null, token);
        assertThat(list.body().get("items").get(0).get("timezone").asString()).isEqualTo(zone);
        Call receipt = call(get(doorPath(live, "/box-office/sales/" + orderId + "/receipt")), null, token);
        assertThat(receipt.status()).as(receipt.raw()).isEqualTo(200);
        assertThat(receipt.body().get("timezone").asString()).isEqualTo(zone);
        assertThat(counters(live, owner(live), "").get("timezone").asString()).isEqualTo(zone);
        assertThat(counters(live, owner(live), "")
                        .get("dates")
                        .get(0)
                        .get("timezone")
                        .asString())
                .isEqualTo(zone);

        Gate gate = gate(live, "Phone", null, null);
        assertThat(device(get("/v1/door/device"), null, gate.credential())
                        .body()
                        .get("event")
                        .get("timezone")
                        .asString())
                .isEqualTo(zone);
        assertThat(device(get("/v1/door/manifest"), null, gate.credential())
                        .body()
                        .get("occurrences")
                        .get(0)
                        .get("timezone")
                        .asString())
                .isEqualTo(zone);
        assertThat(device(get("/v1/door/counters"), null, gate.credential())
                        .body()
                        .get("dates")
                        .get(0)
                        .get("timezone")
                        .asString())
                .isEqualTo(zone);
    }

    JsonNode doorEvents(Live live, String token, String query) throws Exception {
        Call c = call(get(live.salon().path("/door-events") + query), null, token);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    static boolean lists(JsonNode page, Live live) {
        for (JsonNode e : page.get("items")) {
            if (e.get("id").asString().equals(live.eventId().toString())) return true;
        }
        return false;
    }

    @Test
    void doorStaffWithoutAssignmentsFindTheOrganizationsEventsAndOnlyTheirs() throws Exception {
        Live live = live("Door Events A");
        Live second = liveIn(live.salon(), "Door Events B", List.of(type("General", "PAID", 50_000, 10)));
        Live elsewhere = live("Door Events Elsewhere");
        Live draft = liveIn(live.salon(), "Door Events Draft", List.of(type("General", "PAID", 50_000, 10)));
        system.execute("UPDATE events.events SET status = 'DRAFT' WHERE id = ?::uuid", draft.eventId());
        Live cancelled = liveIn(live.salon(), "Door Events Cancelled", List.of(type("General", "PAID", 50_000, 10)));
        system.execute("UPDATE events.events SET status = 'CANCELLED' WHERE id = ?::uuid", cancelled.eventId());

        // Organization roles, no assignment: both door roles list the organization's events in this state, nothing
        // else.
        for (String role : List.of("CHECK_IN_STAFF", "BOX_OFFICE")) {
            Person person = newMember(live.salon(), role);
            JsonNode page = doorEvents(live, person.token(), "");
            assertThat(lists(page, live)).as(role).isTrue();
            assertThat(lists(page, second)).as(role).isTrue();
            assertThat(lists(page, elsewhere)).as(role + " other organization").isFalse();
            assertThat(lists(page, draft)).as(role + " draft").isFalse();
            assertThat(lists(page, cancelled)).as(role + " cancelled").isFalse();
            JsonNode mine = null;
            for (JsonNode e : page.get("items")) {
                if (e.get("id").asString().equals(live.eventId().toString())) mine = e;
            }
            assertThat(mine.get("scope").asString()).isEqualTo("ORGANIZATION");
            assertThat(mine.get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
            assertThat(mine.get("dates")).hasSize(1);
            assertThat(mine.get("dates").get(0).get("occurrenceId").asString())
                    .isEqualTo(live.occurrenceId().toString());
            assertThat(mine.get("permissions").toString())
                    .contains(role.equals("BOX_OFFICE") ? "pos.sell" : "events.checkin");
        }

        // An assignment to one event: that event only, whatever the organization has. One date only: that date.
        Person assigned = staff(live, "CHECK_IN", null);
        JsonNode own = doorEvents(live, assigned.token(), "");
        assertThat(own.get("items")).hasSize(1);
        assertThat(own.get("items").get(0).get("id").asString())
                .isEqualTo(live.eventId().toString());
        assertThat(own.get("items").get(0).get("scope").asString()).isEqualTo("EVENT");
        Person dated = staff(second, "BOX_OFFICE", second.occurrenceId());
        JsonNode oneDate = doorEvents(live, dated.token(), "");
        assertThat(oneDate.get("items")).hasSize(1);
        assertThat(oneDate.get("items").get(0).get("scope").asString()).isEqualTo("DATES");
        assertThat(oneDate.get("items").get(0).get("dates")).hasSize(1);

        // Another organization's owner is no member here; the owner of this one sees everything that is on sale.
        assertThat(call(get(live.salon().path("/door-events")), null, owner(elsewhere))
                        .status())
                .isIn(403, 404);
        assertThat(lists(doorEvents(live, owner(live), "?limit=50"), second)).isTrue();

        // Paged: one at a time, every event once, no draft.
        List<String> seen = new java.util.ArrayList<>();
        String cursor = null;
        for (int i = 0; i < 10; i++) {
            JsonNode page = doorEvents(live, owner(live), "?limit=1" + (cursor == null ? "" : "&cursor=" + cursor));
            assertThat(page.get("items").size()).isLessThanOrEqualTo(1);
            page.get("items").forEach(e -> seen.add(e.get("id").asString()));
            if (!page.hasNonNull("nextCursor")) break;
            cursor = page.get("nextCursor").asString();
        }
        assertThat(seen)
                .containsExactlyInAnyOrder(
                        live.eventId().toString(), second.eventId().toString());
        assertThat(call(get(live.salon().path("/door-events?cursor=oops")), null, owner(live))
                        .status())
                .isEqualTo(400);
    }
}
