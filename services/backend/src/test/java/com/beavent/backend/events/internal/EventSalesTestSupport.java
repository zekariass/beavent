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
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** What the tests of buying tickets share: a published event with ticket types, and reading what it holds. */
abstract class EventSalesTestSupport extends ApiTestSupport {

    @Autowired
    FakeArifPay arifpay;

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
        return liveIn(salon, title, types);
    }

    /** A published event of an organization that exists: its first goes through review, a later one is approved too. */
    Live liveIn(Salon salon, String title, List<Map<String, Object>> types) throws Exception {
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
        if (!call(get(path(salon, "/" + id)), null, token).text("status").equals("PUBLISHED")) {
            assertThat(call(
                                    post("/v1/admin/events/" + id + "/decision"),
                                    Map.of("decision", "APPROVE", "reason", "Clear and complete."),
                                    staff())
                            .status())
                    .isEqualTo(200);
        }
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

    JsonNode option(JsonNode items, String name) {
        for (JsonNode item : items) {
            if (item.get("name").get("en").asString().equals(name)) return item;
        }
        return null;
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
