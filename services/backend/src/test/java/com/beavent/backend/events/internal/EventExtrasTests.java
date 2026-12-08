package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.nio.charset.StandardCharsets;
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
import tools.jackson.databind.JsonNode;

/**
 * Merchandise add-ons for pickup at the event (plan 6.4): the organizer sets them, a buyer adds them to the tickets, they
 * are priced and taxed as order lines of their own, their stock moves through the same inventory movements as tickets
 * (so nothing is oversold), and what an order bought is shown on the order and in the people-coming list.
 */
class EventExtrasTests extends EventSalesTestSupport {

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    String owner(Live live) {
        return live.salon().owner().token();
    }

    Map<String, Object> extra(String name, long price, Integer quantity, Integer max) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", Map.of("en", name, "am", name + " አማ"));
        body.put("description", Map.of("en", "Soft cotton."));
        body.put("pickupNote", Map.of("en", "Merch desk by the main gate."));
        body.put("priceMinor", price);
        if (quantity != null) body.put("quantity", quantity);
        if (max != null) body.put("maxPerOrder", max);
        return body;
    }

    JsonNode makeExtra(Live live, Map<String, Object> body) throws Exception {
        Call c = call(post(url(live, "/extras")), body, owner(live));
        assertThat(c.status()).as(c.raw()).isEqualTo(201);
        return c.body();
    }

    String publicExtras(Live live) {
        return "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/extras";
    }

    Map<String, Object> withExtras(Live live, String typeId, int quantity, String extraId, int extraQuantity) {
        Map<String, Object> body = new HashMap<>(order(live, typeId, quantity));
        body.put("extras", List.of(Map.of("extraId", extraId, "quantity", extraQuantity)));
        return body;
    }

    int extraBucket(Live live, String column, String extraId) {
        return count(
                "SELECT coalesce(sum(" + column + "), 0) FROM events.inventory_buckets WHERE event_id = ?::uuid"
                        + " AND scope = 'EXTRA' AND extra_id = ?::uuid",
                live.eventId(),
                extraId);
    }

    /** Pays a placed order of {@code person} through the provider's stub. */
    void pay(String orderId, Person person) throws Exception {
        String nonce = call(
                        post("/v1/me/event-orders/" + orderId + "/payment"), Map.of("language", "en"), person.token())
                .text("attemptId");
        arifpay.pay(nonce);
        assertThat(call(post("/v1/me/event-orders/" + orderId + "/payment/check"), null, person.token())
                        .text("status"))
                .isEqualTo("CONFIRMED");
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aBuyerAddsAnExtraToTheTicketsAndItIsAnOrderLineWithItsOwnPriceAndStock() throws Exception {
        Live live = live("Merch Night", true, List.of(type("Regular", "PAID", 50_000, 20)));
        String regular = typeId(live, "Regular");
        JsonNode shirt = makeExtra(live, extra("T-shirt", 30_000, 3, 2));
        String shirtId = shirt.get("id").asString();

        // The buyer sees it, with how many are left.
        JsonNode offers = call(get(publicExtras(live)), null, null).body();
        assertThat(offers.get("items")).hasSize(1);
        JsonNode offer = offers.get("items").get(0);
        assertThat(offer.get("name").get("en").asString()).isEqualTo("T-shirt");
        assertThat(offer.get("left").asInt()).isEqualTo(3);
        assertThat(offer.get("maxPerOrder").asInt()).isEqualTo(2);

        // The price: the extra is a line of its own, taxed as goods, with no fee unless a rule names it.
        Map<String, Object> body = withExtras(live, regular, 1, shirtId, 2);
        Call quote = call(
                post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote"),
                Map.of(
                        "items", body.get("items"),
                        "extras", body.get("extras")),
                null);
        assertThat(quote.status()).as(quote.raw()).isEqualTo(200);
        JsonNode lines = quote.body().get("lines");
        assertThat(lines).hasSize(2);
        assertThat(lines.get(0).get("type").asString()).isEqualTo("TICKET");
        assertThat(lines.get(1).get("type").asString()).isEqualTo("EXTRA");
        assertThat(lines.get(1).get("extraId").asString()).isEqualTo(shirtId);
        assertThat(lines.get(1).get("quantity").asInt()).isEqualTo(2);
        assertThat(lines.get(1).get("unitPriceMinor").asLong()).isEqualTo(30_000);
        long total = lines.get(0).get("totalMinor").asLong()
                + lines.get(1).get("totalMinor").asLong();
        assertThat(quote.body().get("totalMinor").asLong()).isEqualTo(total);
        assertThat(extraBucket(live, "reserved", shirtId))
                .as("a price check keeps nothing")
                .isZero();

        // The order keeps the extra reserved for the payment window, then sells it when paid.
        Person buyer = newPerson();
        assertThat(call(post("/v1/me/event-orders"), withExtras(live, regular, 1, shirtId, 3), buyer.token())
                        .status())
                .as("three where an order may take two")
                .isEqualTo(400);
        Call placed = call(post("/v1/me/event-orders"), body, buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        String orderId = placed.text("id");
        assertThat(placed.body().get("totalMinor").asLong()).isEqualTo(total);
        assertThat(placed.body().get("pickups")).hasSize(1);
        assertThat(placed.body()
                        .get("pickups")
                        .get(0)
                        .get("pickupNote")
                        .get("en")
                        .asString())
                .isEqualTo("Merch desk by the main gate.");
        assertThat(extraBucket(live, "reserved", shirtId)).isEqualTo(2);
        assertThat(call(get(publicExtras(live)), null, null)
                        .body()
                        .get("items")
                        .get(0)
                        .get("left")
                        .asInt())
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM commerce.order_lines WHERE order_id = ?::uuid AND line_type = 'EXTRA'"
                                + " AND extra_id = ?::uuid AND parent_line_id IS NOT NULL AND tax_category_code = 'GOODS'",
                        orderId,
                        shirtId))
                .as("an extra is a line of its own, taxed as goods, belonging to the first ticket line")
                .isEqualTo(1);
        pay(orderId, buyer);
        assertThat(extraBucket(live, "sold", shirtId)).isEqualTo(2);
        assertThat(extraBucket(live, "reserved", shirtId)).isZero();

        // The order page shows what to collect.
        JsonNode order =
                call(get("/v1/me/event-orders/" + orderId), null, buyer.token()).body();
        assertThat(order.get("pickups").get(0).get("quantity").asInt()).isEqualTo(2);
        assertThat(order.get("lines")).hasSize(2);

        // What cannot be bought: more than are left, a paused or an unknown add-on, the same add-on twice.
        assertThat(call(post("/v1/me/event-orders"), withExtras(live, regular, 1, shirtId, 2), buyer.token())
                        .status())
                .as("only one left")
                .isEqualTo(409);
        assertThat(call(
                                post("/v1/me/event-orders"),
                                withExtras(live, regular, 1, UUID.randomUUID().toString(), 1),
                                buyer.token())
                        .status())
                .isEqualTo(400);
        Map<String, Object> twice = new HashMap<>(order(live, regular, 1));
        twice.put(
                "extras",
                List.of(Map.of("extraId", shirtId, "quantity", 1), Map.of("extraId", shirtId, "quantity", 1)));
        assertThat(call(post("/v1/me/event-orders"), twice, buyer.token()).status())
                .isEqualTo(400);
        assertThat(call(post("/v1/me/event-orders"), withExtras(live, regular, 1, shirtId, 1), buyer.token())
                        .status())
                .as("the last one")
                .isEqualTo(201);
        assertThat(call(get(publicExtras(live)), null, null)
                        .body()
                        .get("items")
                        .get(0)
                        .get("state")
                        .asString())
                .isEqualTo("SOLD_OUT");
    }

    @Test
    void anUnpaidOrderLetsItsExtrasGoAndTwoBuyersRacingForTheLastOneGetOneBetween() throws Exception {
        Live live = live("Last Shirt", true, List.of(type("Regular", "PAID", 50_000, 50)));
        String regular = typeId(live, "Regular");
        String shirtId = makeExtra(live, extra("Cap", 20_000, 3, 3)).get("id").asString();

        Person patient = newPerson();
        Call held = call(post("/v1/me/event-orders"), withExtras(live, regular, 1, shirtId, 2), patient.token());
        assertThat(held.status()).as(held.raw()).isEqualTo(201);
        assertThat(extraBucket(live, "reserved", shirtId)).isEqualTo(2);
        assertThat(call(post("/v1/me/event-orders/" + held.text("id") + "/cancel"), null, patient.token())
                        .text("status"))
                .isEqualTo("CANCELLED");
        assertThat(extraBucket(live, "reserved", shirtId))
                .as("let go with the tickets")
                .isZero();

        // Five buyers want two each of three: one order takes two, the rest cannot all be served.
        List<Person> buyers = new ArrayList<>();
        for (int i = 0; i < 5; i++) buyers.add(newPerson());
        ExecutorService pool = Executors.newFixedThreadPool(buyers.size());
        List<Call> answers = new ArrayList<>();
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Call>> calls = new ArrayList<>();
            for (Person buyer : buyers) {
                calls.add(pool.submit(() -> {
                    go.await();
                    return call(post("/v1/me/event-orders"), withExtras(live, regular, 1, shirtId, 2), buyer.token());
                }));
            }
            go.countDown();
            for (Future<Call> c : calls) answers.add(c.get());
        } finally {
            pool.shutdownNow();
        }
        long won = answers.stream().filter(c -> c.status() == 201).count();
        assertThat(won).as(answers.stream().map(Call::raw).toList().toString()).isEqualTo(1);
        assertThat(answers.stream()
                        .filter(c -> c.status() != 201)
                        .map(Call::status)
                        .distinct()
                        .toList())
                .allMatch(s -> s == 409);
        assertThat(extraBucket(live, "reserved", shirtId)).isEqualTo(2);
        // The tickets of the orders that lost stayed on sale.
        assertThat(bucket(live, "reserved", regular)).isEqualTo(1);
    }

    @Test
    void feesFollowTheMarketsRulesByLineTypeAndExtrasGetNoneUnlessARuleNamesThem() throws Exception {
        Live live = live("Fee Night", true, List.of(type("Regular", "PAID", 50_000, 50)));
        String regular = typeId(live, "Regular");
        String shirtId =
                makeExtra(live, extra("Hoodie", 30_000, null, null)).get("id").asString();
        system.execute(
                "INSERT INTO billing.fee_rules (market_id, org_id, fee_code, payer, applies_to, percent_bps, currency_code,"
                        + " valid_during) VALUES ((SELECT id FROM ref.markets WHERE code = 'ET'), ?::uuid,"
                        + " 'TICKET_SERVICE_FEE', 'BUYER', ARRAY['TICKET'], 400, 'ETB', tstzrange('2026-01-01', null))",
                live.salon().id().toString());
        Map<String, Object> request = new HashMap<>();
        request.put("items", List.of(Map.of("ticketTypeId", regular, "quantity", 1)));
        request.put("extras", List.of(Map.of("extraId", shirtId, "quantity", 1)));
        String quoteUrl = "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote";

        JsonNode first = call(post(quoteUrl), request, null).body();
        long ticket = first.get("lines").get(0).get("totalMinor").asLong();
        long extra = first.get("lines").get(1).get("totalMinor").asLong();
        assertThat(first.get("feesMinor").asLong())
                .as("a fee on the ticket line only")
                .isEqualTo(fee(ticket));

        // A market that lists the add-on's line type charges on it too, line by line.
        system.execute(
                "UPDATE billing.fee_rules SET applies_to = ARRAY['TICKET','EXTRA'] WHERE org_id = ?::uuid",
                live.salon().id().toString());
        JsonNode second = call(post(quoteUrl), request, null).body();
        assertThat(second.get("feesMinor").asLong()).isEqualTo(fee(ticket) + fee(extra));

        // A promotion does not discount an add-on.
        assertThat(second.get("discountMinor").asLong()).isZero();
    }

    /** 4 % of a line, and 15 % VAT on the fee, each rounded half up. */
    private static long fee(long base) {
        long amount = Math.round(base * 0.04);
        return amount + Math.round(amount * 0.15);
    }

    @Test
    void theOrganizerSeesWhatEachPersonWillCollectInTheListAndTheSpreadsheet() throws Exception {
        Live live = live("Pickup Night", true, List.of(type("Regular", "PAID", 50_000, 50)));
        String regular = typeId(live, "Regular");
        String shirtId =
                makeExtra(live, extra("T-shirt", 30_000, 10, null)).get("id").asString();
        Person buyer = newPerson();
        Call placed = call(post("/v1/me/event-orders"), withExtras(live, regular, 2, shirtId, 2), buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        pay(placed.text("id"), buyer);

        JsonNode list = call(get(url(live, "/attendees")), null, owner(live)).body();
        assertThat(list.get("matching").asInt()).isEqualTo(2);
        int withExtras = 0;
        for (JsonNode a : list.get("items")) {
            if (a.get("extras").size() > 0) {
                withExtras++;
                assertThat(a.get("extras").get(0).get("quantity").asInt()).isEqualTo(2);
                assertThat(a.get("extras").get(0).get("name").get("en").asString())
                        .isEqualTo("T-shirt");
            }
        }
        assertThat(withExtras)
                .as("handed over once for the order, with its first ticket")
                .isEqualTo(1);

        ageChallenges(live.salon().owner().phone());
        var response = mvc.perform(get(url(live, "/attendees/export"))
                        .header("Authorization", "Bearer " + stepUp(live.salon().owner())))
                .andReturn()
                .getResponse();
        String csv = response.getContentAsString(StandardCharsets.UTF_8);
        String[] lines = csv.split("\r\n");
        assertThat(lines[0]).endsWith(",first_entry_time,extras");
        assertThat(csv).contains("2 × T-shirt");
        assertThat(lines).hasSize(3);
    }

    @Test
    void theOrganizerManagesExtrasAndOneThatWasBoughtIsArchivedNotDeleted() throws Exception {
        Live live = live("Manage Extras", true, List.of(type("Regular", "PAID", 50_000, 50)));
        Live other = live("Not Yours", false, List.of(type("Free", "FREE", 0, 5)));
        String regular = typeId(live, "Regular");
        JsonNode cap = makeExtra(live, extra("Cap", 15_000, 5, 2));
        String capId = cap.get("id").asString();
        assertThat(cap.get("stock").get("sold").asInt()).isZero();
        assertThat(extraBucket(live, "capacity", capId)).isEqualTo(5);

        // Bad input.
        Map<String, Object> nameless = extra("Pin", 100, null, null);
        nameless.put("name", Map.of("en", "  "));
        assertThat(call(post(url(live, "/extras")), nameless, owner(live)).status())
                .isEqualTo(400);
        Map<String, Object> badStatus = extra("Pin", 100, null, null);
        badStatus.put("status", "GONE");
        assertThat(callInvalid(post(url(live, "/extras")), badStatus, owner(live))
                        .status())
                .isEqualTo(400);

        // Others cannot see or change them.
        assertThat(call(get(path(other.salon(), "/" + live.eventId() + "/extras")), null, owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                put(path(other.salon(), "/" + other.eventId() + "/extras/" + capId)),
                                extra("X", 1, null, null),
                                owner(other))
                        .status())
                .isEqualTo(404);

        // Paused: no longer offered. Active again: offered.
        Map<String, Object> paused = extra("Cap", 15_000, 5, 2);
        paused.put("status", "PAUSED");
        assertThat(call(put(url(live, "/extras/" + capId)), paused, owner(live)).status())
                .isEqualTo(200);
        assertThat(call(get(publicExtras(live)), null, null).body().get("items"))
                .isEmpty();
        assertThat(call(
                                post("/v1/me/event-orders"),
                                withExtras(live, regular, 1, capId, 1),
                                newPerson().token())
                        .status())
                .as("a paused add-on cannot be bought")
                .isEqualTo(400);
        assertThat(call(put(url(live, "/extras/" + capId)), extra("Cap", 15_000, 5, 2), owner(live))
                        .status())
                .isEqualTo(200);

        // Bought: the stock cannot go below what is taken; a new price is for later orders; deleting archives.
        Person buyer = newPerson();
        Call placed = call(post("/v1/me/event-orders"), withExtras(live, regular, 1, capId, 2), buyer.token());
        assertThat(placed.status()).isEqualTo(201);
        assertThat(call(put(url(live, "/extras/" + capId)), extra("Cap", 15_000, 1, 2), owner(live))
                        .status())
                .as("two are taken")
                .isEqualTo(409);
        Call repriced = call(put(url(live, "/extras/" + capId)), extra("Cap", 20_000, 5, 2), owner(live));
        assertThat(repriced.status()).isEqualTo(200);
        assertThat(repriced.body().get("stock").get("reserved").asInt()).isEqualTo(2);
        assertThat(call(get("/v1/me/event-orders/" + placed.text("id")), null, buyer.token())
                        .body()
                        .get("lines")
                        .get(1)
                        .get("unitPriceMinor")
                        .asLong())
                .as("the order keeps the price it was bought at")
                .isEqualTo(15_000);
        assertThat(call(delete(url(live, "/extras/" + capId)), null, owner(live))
                        .status())
                .isEqualTo(204);
        JsonNode kept = call(get(url(live, "/extras")), null, owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(kept.get("status").asString()).isEqualTo("ARCHIVED");
        assertThat(call(get(publicExtras(live)), null, null).body().get("items"))
                .isEmpty();

        // One never bought is deleted, with its stock.
        String spare = makeExtra(live, extra("Pin", 5_000, 4, null)).get("id").asString();
        assertThat(call(delete(url(live, "/extras/" + spare)), null, owner(live))
                        .status())
                .isEqualTo(204);
        assertThat(count("SELECT count(*) FROM events.extras WHERE id = ?::uuid", spare))
                .isZero();
        assertThat(count("SELECT count(*) FROM events.inventory_buckets WHERE extra_id = ?::uuid", spare))
                .isZero();
    }
}
