package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.TestAddresses;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * Access codes (plan 6.4): hidden ticket types are listed nowhere until a buyer types a code the organizer made; a wrong
 * code reveals nothing, tries are limited, and a code can have a limit on its orders and a window.
 */
class AccessCodeTests extends EventSalesTestSupport {

    final String ip = TestAddresses.next();

    MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request) {
        return request.with(r -> {
            r.setRemoteAddr(ip);
            return r;
        });
    }

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    String owner(Live live) {
        return live.salon().owner().token();
    }

    String ticketsUrl(Live live) {
        return "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets";
    }

    Map<String, Object> hidden(String name, long price, int quantity) {
        Map<String, Object> t = type(name, price == 0 ? "FREE" : "PAID", price, quantity);
        t.put("visibility", "HIDDEN");
        return t;
    }

    /** A hidden ticket type is not in the public list: find it as the organizer's own data. */
    String hiddenId(Live live, String name) {
        return system.resultQuery(
                        "SELECT id::text FROM events.ticket_types WHERE event_id = ?::uuid AND name_i18n->>'en' = ?",
                        live.eventId(),
                        name)
                .fetchOne(0, String.class);
    }

    Call makeCode(Live live, String code, Integer maxUses, List<String> types) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("code", code);
        body.put("ticketTypeIds", types);
        if (maxUses != null) body.put("maxUses", maxUses);
        return call(post(url(live, "/access-codes")), body, owner(live));
    }

    /** The ticket list as a buyer sees it, with an access code when given. */
    Call list(Live live, String code) throws Exception {
        MockHttpServletRequestBuilder request = from(get(ticketsUrl(live)));
        if (code != null) request = request.header("X-Access-Code", code);
        return call(request, null, null);
    }

    Map<String, Object> body(Live live, String typeId, int quantity, String code) {
        Map<String, Object> body = new HashMap<>(order(live, typeId, quantity));
        if (code != null) body.put("accessCode", code);
        return body;
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aHiddenTicketAppearsOnlyForTheCodeAndAWrongCodeRevealsNothing() throws Exception {
        Live live = live("Secret Night", false, List.of(type("Open", "FREE", 0, 20), hidden("Sponsors", 0, 5)));
        String sponsors = hiddenId(live, "Sponsors");
        assertThat(options(live)).as("not listed").hasSize(1);
        String open = typeId(live, "Open");
        Call made = makeCode(live, "Sponsor-2026", null, List.of(sponsors));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);

        // No code, a wrong code, an unknown one: the same list, and a wrong code says only that it did not work.
        Call plain = list(live, null);
        Call wrong = list(live, "NOPE-9999");
        Call malformed = list(live, "no way!");
        assertThat(plain.body().has("accessCodeStatus")).isFalse();
        for (Call c : List.of(wrong, malformed)) {
            assertThat(c.status()).isEqualTo(200);
            assertThat(c.body().get("accessCodeStatus").asString()).isEqualTo("NOT_VALID");
            assertThat(c.body().get("items")).isEqualTo(plain.body().get("items"));
        }
        assertThat(call(post(url(live, "/ticket-types")), hidden("Other", 0, 1), owner(live))
                        .status())
                .isEqualTo(201);

        // The code (any case) lists the hidden ticket, marked as unlocked; the answer is not cached.
        var response = mvc.perform(from(get(ticketsUrl(live))).header("X-Access-Code", "sponsor-2026"))
                .andReturn()
                .getResponse();
        assertThat(response.getHeader("Cache-Control")).contains("no-store");
        JsonNode unlocked = call(from(get(ticketsUrl(live))).header("X-Access-Code", "SPONSOR-2026"), null, null)
                .body();
        assertThat(unlocked.get("accessCodeStatus").asString()).isEqualTo("APPLIED");
        assertThat(option(unlocked.get("items"), "Sponsors").get("unlocked").asBoolean())
                .isTrue();
        assertThat(option(unlocked.get("items"), "Open").get("unlocked").asBoolean())
                .isFalse();
        assertThat(option(unlocked.get("items"), "Other"))
                .as("a type the code does not unlock")
                .isNull();
        assertThat(plain.raw())
                .as("the open list says nothing of hidden tickets")
                .doesNotContain("Sponsors");

        // Buying it: refused without the code, whatever the reason, and with a wrong code; allowed with the code.
        Person buyer = newPerson();
        Call without = call(post("/v1/me/event-orders"), body(live, sponsors, 1, null), buyer.token());
        Call badCode = call(from(post("/v1/me/event-orders")), body(live, sponsors, 1, "WRONG-CODE"), buyer.token());
        Call unknown = call(
                post("/v1/me/event-orders"),
                body(live, java.util.UUID.randomUUID().toString(), 1, null),
                buyer.token());
        assertThat(without.status()).isEqualTo(400);
        assertThat(badCode.status()).isEqualTo(400);
        assertThat(without.body().get("detail"))
                .as("no different from a ticket that does not exist")
                .isEqualTo(unknown.body().get("detail"));
        Call quote = call(
                from(post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote")),
                Map.of("items", List.of(Map.of("ticketTypeId", sponsors, "quantity", 1)), "accessCode", "sponsor-2026"),
                null);
        assertThat(quote.status()).as(quote.raw()).isEqualTo(200);
        Call placed = call(from(post("/v1/me/event-orders")), body(live, sponsors, 2, "Sponsor-2026"), buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        assertThat(placed.text("status")).isEqualTo("CONFIRMED");
        assertThat(count("SELECT count(*) FROM events.order_access_codes WHERE order_id = ?::uuid", placed.text("id")))
                .isEqualTo(1);
        // The open ticket does not need or use the code.
        Call plainOrder = call(post("/v1/me/event-orders"), body(live, open, 1, null), buyer.token());
        assertThat(plainOrder.status()).isEqualTo(201);
        assertThat(count(
                        "SELECT count(*) FROM events.order_access_codes WHERE order_id = ?::uuid",
                        plainOrder.text("id")))
                .isZero();
    }

    @Test
    void aCodeHasALimitAndAWindowAndCanBeDisabled() throws Exception {
        Live live = live("Limited Night", false, List.of(hidden("Guests", 0, 20), type("Open", "FREE", 0, 5)));
        String guests = typeId(live, "Open"); // visible; the hidden one is found through its code
        String hiddenId = system.resultQuery(
                        "SELECT id::text FROM events.ticket_types WHERE event_id = ?::uuid AND visibility = 'HIDDEN'",
                        live.eventId())
                .fetchOne(0, String.class);
        assertThat(guests).isNotBlank();
        Person buyer = newPerson();

        // Two uses: the third order is refused, and the code stops listing the ticket.
        assertThat(makeCode(live, "TWICE22", 2, List.of(hiddenId)).status()).isEqualTo(201);
        for (int i = 0; i < 2; i++) {
            assertThat(call(from(post("/v1/me/event-orders")), body(live, hiddenId, 1, "TWICE22"), buyer.token())
                            .status())
                    .isEqualTo(201);
        }
        Call third = call(from(post("/v1/me/event-orders")), body(live, hiddenId, 1, "TWICE22"), buyer.token());
        assertThat(third.status()).isEqualTo(400);
        assertThat(list(live, "TWICE22").body().get("accessCodeStatus").asString())
                .isEqualTo("NOT_VALID");
        JsonNode view = call(get(url(live, "/access-codes")), null, owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(view.get("uses").asInt()).isEqualTo(2);

        // A window: not yet, and no longer.
        Instant now = Instant.now();
        Map<String, Object> later = new HashMap<>(Map.of("code", "LATER33", "ticketTypeIds", List.of(hiddenId)));
        later.put("validFrom", now.plus(1, ChronoUnit.DAYS).toString());
        assertThat(call(post(url(live, "/access-codes")), later, owner(live)).status())
                .isEqualTo(201);
        Map<String, Object> gone = new HashMap<>(Map.of("code", "GONE444", "ticketTypeIds", List.of(hiddenId)));
        gone.put("validFrom", now.minus(2, ChronoUnit.DAYS).toString());
        gone.put("validUntil", now.minus(1, ChronoUnit.DAYS).toString());
        assertThat(call(post(url(live, "/access-codes")), gone, owner(live)).status())
                .isEqualTo(201);
        assertThat(list(live, "LATER33").body().get("accessCodeStatus").asString())
                .isEqualTo("NOT_VALID");
        assertThat(list(live, "GONE444").body().get("accessCodeStatus").asString())
                .isEqualTo("NOT_VALID");

        // Disabled, then enabled again.
        Call open = makeCode(live, "OPEN555", null, List.of(hiddenId));
        assertThat(list(live, "OPEN555").body().get("accessCodeStatus").asString())
                .isEqualTo("APPLIED");
        Map<String, Object> off = new HashMap<>(Map.of("code", "OPEN555", "ticketTypeIds", List.of(hiddenId)));
        off.put("status", "DISABLED");
        assertThat(call(put(url(live, "/access-codes/" + open.text("id"))), off, owner(live))
                        .status())
                .isEqualTo(200);
        assertThat(list(live, "OPEN555").body().get("accessCodeStatus").asString())
                .isEqualTo("NOT_VALID");
        off.put("status", "ACTIVE");
        assertThat(call(put(url(live, "/access-codes/" + open.text("id"))), off, owner(live))
                        .status())
                .isEqualTo(200);
        assertThat(list(live, "OPEN555").body().get("accessCodeStatus").asString())
                .isEqualTo("APPLIED");
    }

    @Test
    void theOrganizerMakesCodesForHiddenTypesOnlyAndOthersCannotTouchThem() throws Exception {
        Live live = live("Rules Night", false, List.of(type("Open", "FREE", 0, 20), hidden("Back", 0, 5)));
        Live other = live("Other Night", false, List.of(hidden("Their", 0, 5)));
        String open = typeId(live, "Open");
        String back = system.resultQuery(
                        "SELECT id::text FROM events.ticket_types WHERE event_id = ?::uuid AND visibility = 'HIDDEN'",
                        live.eventId())
                .fetchOne(0, String.class);

        // A code unlocks hidden types of its own event: a visible one, a stranger's, none, or a bad shape are refused.
        assertThat(makeCode(live, "VISIBLE1", null, List.of(open)).status()).isEqualTo(400);
        String theirs = system.resultQuery(
                        "SELECT id::text FROM events.ticket_types WHERE event_id = ?::uuid", other.eventId())
                .fetchOne(0, String.class);
        assertThat(makeCode(live, "THEIRS11", null, List.of(theirs)).status()).isEqualTo(400);
        assertThat(callInvalid(
                                post(url(live, "/access-codes")),
                                Map.of("code", "NOTYPES1", "ticketTypeIds", List.of()),
                                owner(live))
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post(url(live, "/access-codes")),
                                Map.of("code", "x", "ticketTypeIds", List.of(back)),
                                owner(live))
                        .status())
                .isEqualTo(400);
        Call made = makeCode(live, "Back-Door", null, List.of(back));
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        assertThat(makeCode(live, "back-door", null, List.of(back)).status())
                .as("the same code in another case")
                .isEqualTo(409);

        // Someone else's workspace cannot list, change or delete it.
        String id = made.text("id");
        assertThat(call(get(path(other.salon(), "/" + live.eventId() + "/access-codes")), null, owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(delete(path(other.salon(), "/" + other.eventId() + "/access-codes/" + id)), null, owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(get(url(live, "/access-codes")), null, owner(other)).status())
                .isIn(403, 404);

        // A code nobody used is deleted; one an order used is disabled and keeps its record.
        Call spare = makeCode(live, "Spare-One", null, List.of(back));
        assertThat(call(delete(url(live, "/access-codes/" + spare.text("id"))), null, owner(live))
                        .status())
                .isEqualTo(204);
        assertThat(call(get(url(live, "/access-codes")), null, owner(live))
                        .body()
                        .get("items"))
                .hasSize(1);
        assertThat(call(
                                from(post("/v1/me/event-orders")),
                                body(live, back, 1, "Back-Door"),
                                newPerson().token())
                        .status())
                .isEqualTo(201);
        assertThat(call(delete(url(live, "/access-codes/" + id)), null, owner(live))
                        .status())
                .isEqualTo(204);
        JsonNode kept = call(get(url(live, "/access-codes")), null, owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(kept.get("status").asString()).isEqualTo("DISABLED");
        assertThat(kept.get("uses").asInt()).isEqualTo(1);
        Map<String, Object> rename = new HashMap<>(Map.of("code", "Renamed1", "ticketTypeIds", List.of(back)));
        assertThat(call(put(url(live, "/access-codes/" + id)), rename, owner(live))
                        .status())
                .as("a code orders used is not renamed")
                .isEqualTo(409);
    }

    @Test
    void triesAtCodesAreLimited() throws Exception {
        Live live = live("Guess Night", false, List.of(type("Open", "FREE", 0, 20), hidden("Back", 0, 5)));
        int refused = 0;
        for (int i = 0; i < 40; i++) {
            Call c = list(live, "GUESS" + i);
            if (c.status() == 429) refused++;
            else assertThat(c.status()).isEqualTo(200);
        }
        assertThat(refused).as("30 tries in ten minutes from one address").isEqualTo(10);
        // Another address has its own count; a page with no code is not counted at all.
        assertThat(call(
                                get(ticketsUrl(live)).with(r -> {
                                    r.setRemoteAddr(TestAddresses.next());
                                    return r;
                                }),
                                null,
                                null)
                        .status())
                .isEqualTo(200);
        assertThat(call(from(get(ticketsUrl(live))), null, null).status())
                .as("only tries with a code are counted")
                .isEqualTo(200);
    }
}
