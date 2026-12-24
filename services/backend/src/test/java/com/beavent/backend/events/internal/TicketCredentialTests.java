package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.TestAddresses;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * The ticket credential (plan 6.5, slice 1): one ticket for each admission of a confirmed order, paid, free or guest;
 * the QR text only its holder sees, kept as a hash and a sealed copy; issuing and taking back that can be repeated; and a
 * serial lookup that tells nobody anything.
 */
class TicketCredentialTests extends EventSalesTestSupport {

    @Autowired
    TicketTriggers triggers;

    @Autowired
    TicketIssuance issuance;

    @Autowired
    @com.beavent.backend.platform.SystemDb
    org.springframework.transaction.support.TransactionTemplate systemTransactions;

    /** What the handler of {@code event_order.confirmed} does: issues inside a transaction of the system role. */
    int issueInTransaction(String orderId) {
        return systemTransactions.execute(s -> issuance.issue(system, UUID.fromString(orderId)));
    }

    /** Each test comes from its own address, so the per-address limits of one do not reach another. */
    final String ip = TestAddresses.next();

    static final java.util.regex.Pattern SERIAL =
            java.util.regex.Pattern.compile("^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$");

    // --- helpers ----------------------------------------------------------------------------------------------

    static MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request, String address) {
        return request.with(r -> {
            r.setRemoteAddr(address);
            return r;
        });
    }

    static String sha256(String text) throws Exception {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    Map<String, Object> admitting(String name, String pricing, long price, int quantity, int admissions) {
        Map<String, Object> body = type(name, pricing, price, quantity);
        body.put("admissionsPerUnit", admissions);
        return body;
    }

    String cacheControl(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse().getHeader("Cache-Control");
    }

    JsonNode myTickets(String token, String query) throws Exception {
        Call c = call(get("/v1/me/tickets" + query), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body().get("items");
    }

    JsonNode myTicket(String token, String id) throws Exception {
        Call c = call(get("/v1/me/tickets/" + id), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    int tickets(String orderId, String status) {
        return count("SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND status = ?", orderId, status);
    }

    int announced(String eventType, String orderId) {
        return count(
                "SELECT count(*) FROM platform.outbox WHERE event_type = ? AND payload ->> 'orderId' = ?",
                eventType,
                orderId);
    }

    /** Pays an order of the person through the provider's stub, as the buyer's own page would. */
    void pay(String orderId, Person buyer) throws Exception {
        String nonce = call(
                        post("/v1/me/event-orders/" + orderId + "/payment"), Map.of("language", "en"), buyer.token())
                .text("attemptId");
        arifpay.pay(nonce);
        assertThat(call(post("/v1/me/event-orders/" + orderId + "/payment/check"), null, buyer.token())
                        .text("status"))
                .isEqualTo("CONFIRMED");
    }

    /** The business gives back some units of the order's ticket line. */
    void refundUnits(Live live, String orderId, int units, String key) throws Exception {
        String owner = live.salon().owner().token();
        JsonNode refundable = callInvalid(get(live.salon().path("/orders/" + orderId + "/refundable")), null, owner)
                .body();
        String lineId = null;
        for (JsonNode l : refundable.get("lines")) {
            if (l.get("type").asString().equals("TICKET")) lineId = l.get("id").asString();
        }
        assertThat(lineId).isNotNull();
        Call back = callInvalid(
                post(live.salon().path("/orders/" + orderId + "/refunds")),
                Map.of(
                        "lines",
                        List.of(Map.of("lineId", lineId, "quantity", units)),
                        "reason",
                        "CUSTOMER_REQUEST",
                        "note",
                        "The buyer cannot come",
                        "key",
                        key),
                owner);
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);
    }

    String guestPhoneOrder(Live live, String phone, String typeId, int quantity, String[] outKey) throws Exception {
        String challenge = requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Abebe Kebede");
        body.put("challengeId", challenge);
        body.put("code", lastCode(phone));
        body.put("items", List.of(Map.of("ticketTypeId", typeId, "quantity", quantity)));
        Call placed = call(
                from(post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders"), ip),
                body,
                null);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        outKey[0] = placed.text("accessKey");
        return placed.body().get("order").get("id").asString();
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aFreeOrderGivesOneTicketForEachAdmissionAndOnlyTheHolderSeesTheQrText() throws Exception {
        // A table for 3, two of them: 6 admissions. A single seat, one: 1 more.
        Live live = live(
                "Table Night",
                false,
                List.of(admitting("Table for 3", "FREE", 0, 4, 3), admitting("Single", "FREE", 0, 4, 1)));
        String table = typeId(live, "Table for 3");
        Person buyer = newPerson();
        Call placed = place(live, table, 2, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        String orderId = placed.text("id");

        // Issued in the order's own transaction: the buyer finds them at once, 2 units x 3 admissions.
        assertThat(tickets(orderId, "VALID")).isEqualTo(6);
        JsonNode list = myTickets(buyer.token(), "");
        assertThat(list).hasSize(6);
        Set<String> serials = new java.util.HashSet<>();
        Set<String> places = new java.util.HashSet<>();
        for (JsonNode t : list) {
            assertThat(SERIAL.matcher(t.get("serial").asString()).matches())
                    .as(t.get("serial").asString())
                    .isTrue();
            assertThat(t.get("status").asString()).isEqualTo("VALID");
            assertThat(t.get("orderId").asString()).isEqualTo(orderId);
            assertThat(t.get("ticketType").get("name").get("en").asString()).isEqualTo("Table for 3");
            assertThat(t.get("event").get("title").asString()).isEqualTo("Table Night");
            assertThat(t.get("event").get("occurrenceId").asString())
                    .isEqualTo(live.occurrenceId().toString());
            assertThat(t.has("qrSecret")).as("a list never carries the QR text").isFalse();
            serials.add(t.get("serial").asString());
            places.add(
                    t.get("unitIndex").asInt() + ":" + t.get("admissionIndex").asInt());
        }
        assertThat(serials).hasSize(6);
        assertThat(places).containsExactlyInAnyOrder("1:1", "1:2", "1:3", "2:1", "2:2", "2:3");
        assertThat(myTickets(buyer.token(), "?orderId=" + orderId)).hasSize(6);
        assertThat(myTickets(buyer.token(), "?orderId=" + UUID.randomUUID())).isEmpty();
        assertThat(myTickets(buyer.token(), "?validOnly=true")).hasSize(6);

        // One ticket, opened: with the QR text, whose hash is what the database knows, and a sealed copy.
        String id = list.get(0).get("id").asString();
        JsonNode one = myTicket(buyer.token(), id);
        String qr = one.get("qrSecret").asString();
        assertThat(qr).startsWith("BV1.").hasSize(4 + 43);
        Map<String, Object> row = system.fetch(
                        "SELECT credential_hash, credential_secret_ref, credential_version, holder_user_id::text AS holder,"
                                + " occurrence_id::text AS occ, ticket_type_id::text AS type, order_line_id IS NOT NULL AS line"
                                + " FROM events.tickets WHERE id = ?::uuid",
                        id)
                .intoMaps()
                .get(0);
        assertThat(row.get("credential_hash")).isEqualTo(sha256(qr));
        assertThat((String) row.get("credential_secret_ref"))
                .startsWith("box:v1:")
                .doesNotContain(qr);
        assertThat(row.get("credential_version")).isEqualTo((short) 1);
        assertThat(row.get("holder")).isNotNull();
        assertThat(row.get("occ")).isEqualTo(live.occurrenceId().toString());
        // No two tickets share a secret.
        assertThat(count(
                        "SELECT count(DISTINCT credential_hash) FROM events.tickets WHERE order_id = ?::uuid", orderId))
                .isEqualTo(6);

        // Announced once for each ticket, and the announcement carries no secret and no hash.
        assertThat(announced("ticket.issued", orderId)).isEqualTo(6);
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type = 'ticket.issued'"
                                + " AND (payload::text LIKE '%' || ? || '%' OR payload::text LIKE '%' || ? || '%')",
                        qr, sha256(qr)))
                .isZero();
        JsonNode payload = new tools.jackson.databind.json.JsonMapper()
                .readTree(system.fetchValue(
                                "SELECT payload::text FROM platform.outbox WHERE event_type = 'ticket.issued'"
                                        + " AND aggregate_id = ?::uuid",
                                id)
                        .toString());
        assertThat(payload.propertyNames())
                .containsExactlyInAnyOrder(
                        "ticketId", "orderId", "eventId", "occurrenceId", "ticketTypeId", "serial", "holderUserId");

        // Never cached; only the holder; and only a signed-in person.
        assertThat(cacheControl(get("/v1/me/tickets/" + id).header("Authorization", "Bearer " + buyer.token())))
                .contains("no-store");
        Person stranger = newPerson();
        assertThat(call(get("/v1/me/tickets/" + id), null, stranger.token()).status())
                .isEqualTo(404);
        assertThat(myTickets(stranger.token(), "")).isEmpty();
        assertThat(call(get("/v1/me/tickets/" + id), null, null).status()).isEqualTo(401);
        assertThat(call(get("/v1/me/tickets"), null, null).status()).isEqualTo(401);
        assertThat(call(get("/v1/me/tickets/" + UUID.randomUUID()), null, buyer.token())
                        .status())
                .isEqualTo(404);
    }

    @Test
    void issuingAgainChangesNothingWhenTheOrderIsDeliveredTwiceOrAfterTheTransactionDidTheWork() throws Exception {
        Live live = live("Twice Night", false, List.of(admitting("Open door", "FREE", 0, 9, 2)));
        String open = typeId(live, "Open door");
        Person buyer = newPerson();
        String orderId = place(live, open, 2, buyer.token()).text("id");
        assertThat(tickets(orderId, "VALID")).isEqualTo(4);
        List<String> before = new ArrayList<>();
        for (JsonNode t : myTickets(buyer.token(), ""))
            before.add(t.get("id").asString() + t.get("serial").asString());
        String sampleId = myTickets(buyer.token(), "").get(0).get("id").asString();
        String qr = myTicket(buyer.token(), sampleId).get("qrSecret").asString();

        // The announcement arrives (again): the handler finds every ticket there and makes none.
        systemTransactions.executeWithoutResult(s -> {
            triggers.issueIfConfirmed(UUID.fromString(orderId));
            triggers.issueIfConfirmed(UUID.fromString(orderId));
        });
        assertThat(issueInTransaction(orderId)).isZero();
        assertThat(tickets(orderId, "VALID")).isEqualTo(4);
        assertThat(announced("ticket.issued", orderId)).isEqualTo(4);
        List<String> after = new ArrayList<>();
        for (JsonNode t : myTickets(buyer.token(), ""))
            after.add(t.get("id").asString() + t.get("serial").asString());
        assertThat(after).containsExactlyInAnyOrderElementsOf(before);
        assertThat(myTicket(buyer.token(), sampleId).get("qrSecret").asString())
                .as("the QR text does not change")
                .isEqualTo(qr);

        // If a ticket was missing (a crash between steps), the repeat makes exactly that one.
        system.execute("DELETE FROM events.tickets WHERE id = ?::uuid", sampleId);
        // The repeat makes exactly the missing one, unless the background safety net got there first (then it makes
        // none).
        assertThat(issueInTransaction(orderId)).isBetween(0, 1);
        assertThat(tickets(orderId, "VALID")).isEqualTo(4);

        // The database itself refuses a second ticket for the same unit and admission.
        Map<String, Object> one = system.fetch(
                        "SELECT org_id, order_id, order_line_id, event_id, occurrence_id, ticket_type_id, unit_index,"
                                + " admission_index FROM events.tickets WHERE order_id = ?::uuid LIMIT 1",
                        orderId)
                .intoMaps()
                .get(0);
        org.junit.jupiter.api.Assertions.assertThrows(
                org.springframework.dao.DuplicateKeyException.class,
                () -> system.execute(
                        "INSERT INTO events.tickets (org_id, order_id, order_line_id, unit_index, admission_index,"
                                + " event_id, occurrence_id, ticket_type_id, serial, credential_hash,"
                                + " credential_secret_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ZZZZ-ZZZZ', ?, 'box:v1:x')",
                        one.get("org_id"),
                        one.get("order_id"),
                        one.get("order_line_id"),
                        one.get("unit_index"),
                        one.get("admission_index"),
                        one.get("event_id"),
                        one.get("occurrence_id"),
                        one.get("ticket_type_id"),
                        "f".repeat(64)));
    }

    @Test
    void aPaidOrderHasNoTicketsUntilItIsPaidAndRefundingUnitsTakesTheirTicketsBack() throws Exception {
        Live live = live("Paid Night", true, List.of(admitting("Regular", "PAID", 50_000, 10, 1)));
        String regular = typeId(live, "Regular");
        Person buyer = newPerson();
        String orderId = place(live, regular, 3, buyer.token()).text("id");

        // Reserved only: no ticket yet, and nothing announced.
        assertThat(tickets(orderId, "VALID")).isZero();
        assertThat(myTickets(buyer.token(), "")).isEmpty();
        pay(orderId, buyer);
        assertThat(tickets(orderId, "VALID")).isEqualTo(3);
        assertThat(announced("ticket.issued", orderId)).isEqualTo(3);
        JsonNode mine = myTickets(buyer.token(), "?orderId=" + orderId);
        assertThat(mine).hasSize(3);
        String serial = mine.get(0).get("serial").asString();
        String firstId = mine.get(0).get("id").asString();
        assertThat(call(get("/v1/public/tickets/" + serial), null, null)
                        .body()
                        .get("valid")
                        .asBoolean())
                .isTrue();

        // The business gives one unit back: nothing changes until the taking back runs (the announcement does it at
        // once; the sweep makes sure), then the last unit's ticket is void and says why.
        refundUnits(live, orderId, 1, "refund-one-ticket-1");
        triggers.sweep(
                Instant.now()); // the background sweep or the announcement may have done the work first: assert the
        // state, not
        // who did it
        assertThat(tickets(orderId, "VALID")).isEqualTo(2);
        assertThat(tickets(orderId, "REFUNDED")).isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND status = 'REFUNDED'"
                                + " AND unit_index = 3 AND voided_at IS NOT NULL AND void_reason IS NOT NULL",
                        orderId))
                .isEqualTo(1);
        assertThat(announced("ticket.voided", orderId)).isEqualTo(1);
        assertThat(triggers.sweep(Instant.now()))
                .as("repeating takes back nothing more")
                .isZero();
        assertThat(announced("ticket.voided", orderId)).isEqualTo(1);

        // A taken-back ticket has no QR text and its serial is no longer good; the others are untouched.
        JsonNode voided = null;
        for (JsonNode t : myTickets(buyer.token(), "?orderId=" + orderId)) {
            if (t.get("status").asString().equals("REFUNDED")) voided = t;
        }
        assertThat(voided).isNotNull();
        assertThat(voided.has("voidedAt")).isTrue();
        JsonNode voidedOpen = myTicket(buyer.token(), voided.get("id").asString());
        assertThat(voidedOpen.has("qrSecret")).isFalse();
        assertThat(call(get("/v1/public/tickets/" + voided.get("serial").asString()), null, null)
                        .body()
                        .get("valid")
                        .asBoolean())
                .isFalse();
        assertThat(myTickets(buyer.token(), "?validOnly=true")).hasSize(2);
        assertThat(myTicket(buyer.token(), firstId).get("status").asString()).isEqualTo("VALID");

        // The other two go back too.
        refundUnits(live, orderId, 2, "refund-two-tickets-1");
        triggers.sweep(
                Instant.now()); // the background sweep or the announcement may have done the work first: assert the
        // state, not
        // who did it
        assertThat(tickets(orderId, "VALID")).isZero();
        assertThat(tickets(orderId, "REFUNDED")).isEqualTo(3);
        assertThat(announced("ticket.voided", orderId)).isEqualTo(3);
        assertThat(myTickets(buyer.token(), "?validOnly=true")).isEmpty();
    }

    @Test
    void aCancelledOrderVoidsItsTicketsAsCancelled() throws Exception {
        // 6.6 cancels a date and refunds everyone; whatever cancels the order, its tickets stand no longer.
        Live live = live("Cancelled Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        String open = typeId(live, "Open door");
        Person buyer = newPerson();
        String orderId = place(live, open, 2, buyer.token()).text("id");
        assertThat(tickets(orderId, "VALID")).isEqualTo(2);

        system.execute(
                "UPDATE commerce.orders SET status = 'CANCELLED', updated_at = now() WHERE id = ?::uuid", orderId);
        triggers.sweep(
                Instant.now()); // the background sweep or the announcement may have done the work first: assert the
        // state, not
        // who did it
        assertThat(tickets(orderId, "CANCELLED")).isEqualTo(2);
        assertThat(announced("ticket.voided", orderId)).isEqualTo(2);
        assertThat(myTickets(buyer.token(), "?validOnly=true")).isEmpty();

        // A late "confirmed" message for an order that was cancelled issues nothing.
        system.execute("DELETE FROM events.tickets WHERE order_id = ?::uuid", orderId);
        systemTransactions.executeWithoutResult(s -> triggers.issueIfConfirmed(UUID.fromString(orderId)));
        assertThat(tickets(orderId, "VALID")).isZero();
    }

    @Test
    void aGuestReadsTheTicketsOfTheirOrderWithTheKeyAndTheAccountThatClaimsThemHoldsThem() throws Exception {
        Live live = live("Guest Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        Live other = live("Other Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        String open = typeId(live, "Open door");
        String phone = newPhone();
        String[] key = new String[1];
        String orderId = guestPhoneOrder(live, phone, open, 2, key);
        String[] otherKey = new String[1];
        String otherOrder = guestPhoneOrder(other, newPhone(), typeId(other, "Open door"), 1, otherKey);

        // Issued for the guest order: nobody holds them by account; they are the number's.
        assertThat(tickets(orderId, "VALID")).isEqualTo(2);
        assertThat(count(
                        "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND holder_user_id IS NULL"
                                + " AND holder_name = 'Abebe Kebede' AND holder_phone_e164 = ?",
                        orderId,
                        phone))
                .isEqualTo(2);

        Call read = call(
                from(get("/v1/public/event-orders/" + orderId + "/tickets").header("X-Order-Key", key[0]), ip),
                null,
                null);
        assertThat(read.status()).as(String.valueOf(read.body())).isEqualTo(200);
        assertThat(cacheControl(from(
                        get("/v1/public/event-orders/" + orderId + "/tickets").header("X-Order-Key", key[0]), ip)))
                .contains("no-store");
        JsonNode items = read.body().get("items");
        assertThat(items).hasSize(2);
        for (JsonNode t : items) {
            String qr = t.get("qrSecret").asString();
            assertThat(qr).startsWith("BV1.");
            assertThat(count(
                            "SELECT count(*) FROM events.tickets WHERE id = ?::uuid AND credential_hash = ?",
                            t.get("id").asString(),
                            sha256(qr)))
                    .isEqualTo(1);
        }

        // A wrong key, no key, the key of another order, and an unknown order all find nothing.
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + orderId + "/tickets")
                                                .header("X-Order-Key", "nope"),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + orderId + "/tickets")
                                                .header("X-Order-Key", otherKey[0]),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + otherOrder + "/tickets")
                                                .header("X-Order-Key", key[0]),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + UUID.randomUUID() + "/tickets")
                                                .header("X-Order-Key", key[0]),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
        assertThat(mvc.perform(from(get("/v1/public/event-orders/" + orderId + "/tickets"), ip))
                        .andReturn()
                        .getResponse()
                        .getStatus())
                .as("the key is required")
                .isEqualTo(400);

        // After sign-in the number's orders are claimed: the tickets are the account's, and the key stops working.
        Person hana = new Person(phone, signInWithOtp(phone).text("accessToken"));
        String challenge = requestCode(phone, "CLAIM_GUEST_ORDERS", hana.token(), "WEB_MARKETPLACE");
        Call claimed = call(
                post("/v1/me/event-orders/claim"),
                Map.of("challengeId", challenge, "code", lastCode(phone)),
                hana.token());
        assertThat(claimed.status()).as(String.valueOf(claimed.body())).isEqualTo(200);
        assertThat(myTickets(hana.token(), "")).hasSize(2);
        assertThat(myTicket(hana.token(), items.get(0).get("id").asString())
                        .get("qrSecret")
                        .asString())
                .as("the same QR text; claiming does not change a credential")
                .isEqualTo(items.get(0).get("qrSecret").asString());
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + orderId + "/tickets")
                                                .header("X-Order-Key", key[0]),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
        // The other order is still its guest's.
        assertThat(call(
                                from(
                                        get("/v1/public/event-orders/" + otherOrder + "/tickets")
                                                .header("X-Order-Key", otherKey[0]),
                                        ip),
                                null,
                                null)
                        .status())
                .isEqualTo(200);
    }

    @Test
    void aPersonSeesTheTicketsOfEveryOrganizerTheyBoughtFromAndNobodyElsesAndASerialTellsNothing() throws Exception {
        Live first = live("First Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        Live second = live("Second Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        Person buyer = newPerson();
        Person neighbour = newPerson();
        String a = place(first, typeId(first, "Open door"), 1, buyer.token()).text("id");
        String b = place(second, typeId(second, "Open door"), 2, buyer.token()).text("id");
        String c =
                place(first, typeId(first, "Open door"), 1, neighbour.token()).text("id");

        // Across two organizations, the buyer's own and no others; each order on its own.
        assertThat(myTickets(buyer.token(), "")).hasSize(3);
        assertThat(myTickets(buyer.token(), "?orderId=" + a)).hasSize(1);
        assertThat(myTickets(buyer.token(), "?orderId=" + b)).hasSize(2);
        assertThat(myTickets(buyer.token(), "?orderId=" + c)).isEmpty();
        assertThat(myTickets(neighbour.token(), "")).hasSize(1);
        String theirs = myTickets(neighbour.token(), "").get(0).get("id").asString();
        assertThat(call(get("/v1/me/tickets/" + theirs), null, buyer.token()).status())
                .isEqualTo(404);

        // A serial: a good ticket, a spelling of it, a ticket that is not good, one that never was, and rubbish answer
        // in the same shape. A good ticket's answer carries nothing of it.
        String serial =
                myTickets(buyer.token(), "?orderId=" + a).get(0).get("serial").asString();
        Call good = call(get("/v1/public/tickets/" + serial), null, null);
        assertThat(good.status()).isEqualTo(200);
        assertThat(good.body().propertyNames()).containsExactly("valid");
        assertThat(good.body().get("valid").asBoolean()).isTrue();
        assertThat(good.raw()).doesNotContain(serial).doesNotContain("Night");
        assertThat(call(get("/v1/public/tickets/" + serial.toLowerCase().replace("-", "")), null, null)
                        .body()
                        .get("valid")
                        .asBoolean())
                .as("any spelling")
                .isTrue();
        system.execute(
                "UPDATE events.tickets SET status = 'VOID', voided_at = now(), void_reason = 'Taken back'"
                        + " WHERE serial = ?",
                serial);
        Call voided = call(get("/v1/public/tickets/" + serial), null, null);
        Call unknown = call(get("/v1/public/tickets/ZZZZ-ZZZZ"), null, null);
        Call rubbish = call(get("/v1/public/tickets/not-a-serial"), null, null);
        assertThat(voided.raw())
                .isEqualTo(unknown.raw())
                .isEqualTo(rubbish.raw())
                .isEqualTo("{\"valid\":false}");
        assertThat(voided.status())
                .isEqualTo(unknown.status())
                .isEqualTo(rubbish.status())
                .isEqualTo(200);
        // A ticket for a cancelled date is not good either.
        String other =
                myTickets(buyer.token(), "?orderId=" + b).get(0).get("serial").asString();
        system.execute(
                "UPDATE events.occurrences SET status = 'CANCELLED' WHERE id = ?::uuid",
                second.occurrenceId().toString());
        assertThat(call(get("/v1/public/tickets/" + other), null, null)
                        .body()
                        .get("valid")
                        .asBoolean())
                .isFalse();
    }

    @Autowired
    com.beavent.backend.platform.SecretBox secretBox;

    @Test
    void aTicketCarriesTheEndAndThePlaceAndOnlyTheHolderOfAGoodTicketGetsTheJoinLink() throws Exception {
        Live live = live("Open Night", false, List.of(admitting("Open door", "FREE", 0, 9, 1)));
        Person buyer = newPerson();
        String orderId =
                place(live, typeId(live, "Open door"), 1, buyer.token()).text("id");
        String id =
                myTickets(buyer.token(), "?orderId=" + orderId).get(0).get("id").asString();

        // The end of the date, the doors and the place come with the ticket (no second call for the event page).
        JsonNode one = myTicket(buyer.token(), id);
        Instant start = Instant.parse(one.get("event").get("startsAt").asString());
        assertThat(Instant.parse(one.get("endsAt").asString())).isEqualTo(start.plusSeconds(3 * 3600));
        assertThat(one.get("format").asString()).isEqualTo("IN_PERSON");
        assertThat(one.get("place").get("name").asString()).isNotBlank();
        assertThat(one.get("place").has("area")).isTrue();
        assertThat(myTickets(buyer.token(), "").get(0).get("endsAt").asString())
                .isEqualTo(one.get("endsAt").asString());

        // "Add to calendar": a signed link to the date's file, which opens without signing in.
        String calendar = one.get("calendarPath").asString();
        assertThat(calendar).startsWith("/v1/public/calendar/event-dates/" + live.occurrenceId() + ".ics?expires=");
        Call ics = call(get(calendar + "&lang=en"), null, null);
        assertThat(ics.status()).as(ics.raw()).isEqualTo(200);
        assertThat(ics.raw())
                .startsWith("BEGIN:VCALENDAR\r\n")
                .contains("SUMMARY:Open Night\r\n")
                .contains("DTSTART:"
                        + java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")
                                .withZone(java.time.ZoneOffset.UTC)
                                .format(start)
                        + "\r\n")
                .contains("STATUS:CONFIRMED\r\n")
                .contains("LOCATION:");
        assertThat(call(get(calendar.replaceAll("sig=[^&]+", "sig=AAAA")), null, null)
                        .status())
                .isEqualTo(404);

        // No online part: no join link to give.
        assertThat(call(get("/v1/me/tickets/" + id + "/online"), null, buyer.token())
                        .status())
                .isEqualTo(404);

        // A hybrid event: the link is sealed, never in the ticket, and shown to the holder only.
        String link = "https://meet.example.test/room/" + UUID.randomUUID();
        system.execute("UPDATE events.events SET format = 'HYBRID' WHERE id = ?::uuid", live.eventId());
        system.execute(
                "INSERT INTO events.online_access (org_id, occurrence_id, provider, join_url_secret_ref, instructions)"
                        + " SELECT org_id, id, 'ZOOM', ?, 'Enter with your name.' FROM events.occurrences WHERE id = ?::uuid",
                secretBox.seal(link),
                live.occurrenceId().toString());
        assertThat(myTicket(buyer.token(), id).get("format").asString()).isEqualTo("HYBRID");
        assertThat(call(get("/v1/me/tickets/" + id), null, buyer.token()).raw()).doesNotContain(link);
        assertThat(call(get("/v1/me/tickets"), null, buyer.token()).raw()).doesNotContain(link);
        Call join = call(get("/v1/me/tickets/" + id + "/online"), null, buyer.token());
        assertThat(join.status()).isEqualTo(200);
        assertThat(join.body().get("available").asBoolean()).isTrue();
        assertThat(join.body().get("url").asString()).isEqualTo(link);
        assertThat(join.body().get("provider").asString()).isEqualTo("ZOOM");
        assertThat(join.body().get("instructions").asString()).isEqualTo("Enter with your name.");
        assertThat(cacheControl(
                        get("/v1/me/tickets/" + id + "/online").header("Authorization", "Bearer " + buyer.token())))
                .contains("no-store");
        Person stranger = newPerson();
        assertThat(call(get("/v1/me/tickets/" + id + "/online"), null, stranger.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get("/v1/me/tickets/" + id + "/online"), null, null).status())
                .isEqualTo(401);

        // Before the organizer's reveal time: no link, only when.
        system.execute(
                "UPDATE events.online_access SET reveal_at = now() + interval '2 days' WHERE occurrence_id = ?::uuid",
                live.occurrenceId().toString());
        Call early = call(get("/v1/me/tickets/" + id + "/online"), null, buyer.token());
        assertThat(early.status()).isEqualTo(200);
        assertThat(early.body().get("available").asBoolean()).isFalse();
        assertThat(early.raw()).doesNotContain(link).doesNotContain("Enter with");
        assertThat(early.body().has("revealAt")).isTrue();

        // A ticket taken back opens nothing.
        system.execute(
                "UPDATE events.online_access SET reveal_at = NULL WHERE occurrence_id = ?::uuid",
                live.occurrenceId().toString());
        system.execute(
                "UPDATE events.tickets SET status = 'VOID', voided_at = now(), void_reason = 'x' WHERE id = ?::uuid",
                id);
        assertThat(call(get("/v1/me/tickets/" + id + "/online"), null, buyer.token())
                        .status())
                .isEqualTo(404);
    }
}
