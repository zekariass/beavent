package com.beavent.backend.events.internal;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.ref.Tables.MARKETS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.TestAddresses;
import com.beavent.backend.TestTimes;
import com.beavent.backend.events.Lifecycle;
import com.beavent.backend.ledger.Ledger;
import com.beavent.backend.ledger.Ledger.Links;
import com.beavent.backend.ledger.Ledger.Posting;
import com.beavent.backend.ledger.Postings;
import com.beavent.backend.payments.Recoveries;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * What an organizer does while an event runs (plan 6.6): the attendee list and its spreadsheet, the sales numbers, pausing,
 * postponing and cancelling with refunds for everyone, and taking one ticket back. Every test makes its own organizer, so
 * what one does never reaches another, and nothing is left behind in a table the others read.
 */
class OrganizerOperationsTests extends EventSalesTestSupport {

    @Autowired
    Lifecycle lifecycle;

    @Autowired
    Ledger ledger;

    @Autowired
    Recoveries recoveries;

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    /** Each test works from its own address, so the per-address limits of one do not reach another. */
    final String ip = TestAddresses.next();

    // --- helpers ----------------------------------------------------------------------------------------------

    record Buyer(Person person, String orderId) {}

    static MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request, String address) {
        return request.with(r -> {
            r.setRemoteAddr(address);
            return r;
        });
    }

    String owner(Live live) {
        return live.salon().owner().token();
    }

    private final Map<UUID, String> freshOwners = new HashMap<>();
    private final Map<UUID, Instant> freshAt = new HashMap<>();

    /**
     * The owner after a fresh one-time code: cancelling, postponing and voiding a ticket ask for one (SEC-06). A code
     * is good for five minutes, so one serves the actions of a test (a phone number may ask for only a few codes an
     * hour).
     */
    String fresh(Live live) throws Exception {
        UUID org = org(live);
        Instant at = freshAt.get(org);
        if (at == null || at.isBefore(Instant.now().minus(2, ChronoUnit.MINUTES))) {
            freshOwners.put(org, stepUp(live.salon().owner()));
            freshAt.put(org, Instant.now());
        }
        return freshOwners.get(org);
    }

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    UUID org(Live live) {
        return live.salon().id();
    }

    /** A person buys {@code quantity} tickets of the type and pays when it is a paid one. */
    Buyer buy(Live live, String typeName, int quantity, boolean pay) throws Exception {
        Person buyer = newPerson();
        Call placed = place(live, typeId(live, typeName), quantity, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        String orderId = placed.text("id");
        if (pay && placed.body().get("totalMinor").asLong() > 0) {
            String nonce = call(
                            post("/v1/me/event-orders/" + orderId + "/payment"),
                            Map.of("language", "en"),
                            buyer.token())
                    .text("attemptId");
            arifpay.pay(nonce);
            assertThat(call(post("/v1/me/event-orders/" + orderId + "/payment/check"), null, buyer.token())
                            .text("status"))
                    .isEqualTo("CONFIRMED");
        }
        return new Buyer(buyer, orderId);
    }

    /** A guest buys with a phone number the one-time code proved; returns the order id (the key goes to {@code key}). */
    String guest(Live live, String phone, String name, String typeId, int quantity, String[] key) throws Exception {
        String challenge = requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("challengeId", challenge);
        body.put("code", lastCode(phone));
        body.put("items", List.of(Map.of("ticketTypeId", typeId, "quantity", quantity)));
        Call placed = call(
                from(post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders"), ip),
                body,
                null);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        key[0] = placed.text("accessKey");
        return placed.body().get("order").get("id").asString();
    }

    JsonNode attendees(Live live, String query, String token) throws Exception {
        Call c = call(get(url(live, "/attendees" + query)), null, token);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    Lifecycle.Action action(Call c) {
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return json.readValue(c.raw(), Lifecycle.Action.class);
    }

    int outbox(String type, String eventId) {
        return count(
                "SELECT count(*) FROM platform.outbox WHERE event_type = ? AND payload ->> 'eventId' = ?",
                type,
                eventId);
    }

    int audit(String action, UUID orgId) {
        return count("SELECT count(*) FROM platform.audit_log WHERE action = ? AND org_id = ?", action, orgId);
    }

    int tickets(Live live, String status) {
        return count(
                "SELECT count(*) FROM events.tickets WHERE event_id = ?::uuid AND status = ?", live.eventId(), status);
    }

    /** Takes the ticket's QR text, as its holder sees it. */
    String qrOf(Person holder, String ticketId) throws Exception {
        return call(get("/v1/me/tickets/" + ticketId), null, holder.token()).text("qrSecret");
    }

    String firstTicketOf(Person holder, String orderId) throws Exception {
        return call(get("/v1/me/tickets?orderId=" + orderId), null, holder.token())
                .body()
                .get("items")
                .get(0)
                .get("id")
                .asString();
    }

    /** A paired scanner of the event; answers the credential. */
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

    JsonNode scan(String credential, String qr) throws Exception {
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
        return c.body().get("results").get(0);
    }

    /** The date opens for scanning: it began half an hour ago. */
    void open(Live live) {
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '30 minutes',"
                        + " ends_at = now() + interval '2 hours' WHERE id = ?",
                live.occurrenceId());
    }

    /** A person on the finance team, signed in to the admin console. */
    Person financeStaff() throws Exception {
        Person person = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userOf(person))
                .set(USER_STAFF_ROLES.ROLE_CODE, "FINANCE")
                .set(
                        USER_STAFF_ROLES.MARKET_ID,
                        system.select(MARKETS.ID)
                                .from(MARKETS)
                                .where(MARKETS.CODE.eq("ET"))
                                .fetchSingle(MARKETS.ID))
                .execute();
        ageChallenges(person.phone());
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    UUID userOf(Person person) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
    }

    // --- the attendee list ------------------------------------------------------------------------------------

    /**
     * An order number is seven digits with leading zeros ({@code 0000002}); typed into the search it must find that
     * order and nothing else, even when another buyer's phone number happens to end in the digits that are left once
     * the zeros are taken off. The phones are fixed here, so this does not depend on luck.
     */
    @Test
    void anOrderNumberFindsOnlyThatOrderEvenWhenAPhoneEndsInItsLastDigits() throws Exception {
        Live live = live("Number Search", false, List.of(type("General", "FREE", 0, 50)));
        String general = typeId(live, "General");
        // The first order of a new organizer is number 0000001, the second 0000002; the first buyer's phone ends in 2.
        String endsInTwo = newPhone().substring(0, 12) + "2";
        String first = guest(live, endsInTwo, "Hana Girma", general, 2, new String[1]);
        String second = guest(live, newPhone(), "Sara Tadesse", general, 1, new String[1]);
        String number = system.resultQuery("SELECT number FROM commerce.orders WHERE id = ?::uuid", second)
                .fetchOne(0, String.class);
        assertThat(number).isEqualTo("0000002");
        assertThat(first).isNotEqualTo(second);

        JsonNode byOrder = attendees(live, "?q=" + number, owner(live));
        assertThat(byOrder.get("matching").asInt()).as(byOrder.toString()).isEqualTo(1);
        assertThat(byOrder.get("items").get(0).get("holderName").asString()).isEqualTo("Sara Tadesse");
    }

    @Test
    void theAttendeeListSearchesPagesFiltersAndKeepsContactDetailsToThoseWhoMaySeeThem() throws Exception {
        Live live = live("Who Comes", true, List.of(type("General", "FREE", 0, 50), type("VIP", "PAID", 200_000, 10)));
        String general = typeId(live, "General");
        String[] key = new String[1];
        String guestPhone = newPhone();
        String guestOrder = guest(live, guestPhone, "Abebe Kebede", general, 2, key);
        Buyer free = buy(live, "General", 3, false);
        Buyer vip = buy(live, "VIP", 1, true);
        assertThat(guestOrder).isNotBlank();

        JsonNode all = attendees(live, "", owner(live));
        assertThat(all.get("matching").asInt()).isEqualTo(6);
        assertThat(all.get("items")).hasSize(6);
        JsonNode first = all.get("items").get(0);
        assertThat(first.get("status").asString()).isEqualTo("VALID");
        assertThat(first.get("checkIn").asString()).isEqualTo("NOT_ARRIVED");
        assertThat(first.get("startsAt").asString()).isNotBlank();
        assertThat(call(get(url(live, "/attendees")), null, owner(live)).raw())
                .as("the owner may see contact details")
                .contains("\"phone\"");

        // Pages of two, to the end, without a ticket twice.
        Set<String> seen = new HashSet<>();
        String cursor = null;
        int pages = 0;
        do {
            JsonNode page = attendees(live, "?limit=2" + (cursor == null ? "" : "&cursor=" + cursor), owner(live));
            assertThat(page.get("matching").asInt()).isEqualTo(6);
            for (JsonNode a : page.get("items"))
                assertThat(seen.add(a.get("ticketId").asString())).isTrue();
            cursor = page.has("nextCursor") ? page.get("nextCursor").asString() : null;
            pages++;
        } while (cursor != null);
        assertThat(seen).hasSize(6);
        assertThat(pages).isEqualTo(3);
        assertThat(call(get(url(live, "/attendees?cursor=not-a-cursor")), null, owner(live))
                        .status())
                .isEqualTo(400);

        // Search by a part of the name, a serial, an order number and the end of the phone number.
        assertThat(attendees(live, "?q=kebede", owner(live)).get("matching").asInt())
                .isEqualTo(2);
        String serial = all.get("items").get(0).get("serial").asString();
        assertThat(attendees(live, "?q=" + serial.toLowerCase().replace("-", " "), owner(live))
                        .get("matching")
                        .asInt())
                .isEqualTo(1);
        String number = system.resultQuery("SELECT number FROM commerce.orders WHERE id = ?::uuid", vip.orderId())
                .fetchOne(0, String.class);
        JsonNode byOrder = attendees(live, "?q=" + number, owner(live));
        assertThat(byOrder.get("matching").asInt()).isEqualTo(1);
        assertThat(byOrder.get("items").get(0).get("ticketType").get("en").asString())
                .isEqualTo("VIP");
        String tail = guestPhone.substring(guestPhone.length() - 6);
        assertThat(attendees(live, "?q=" + tail, owner(live)).get("matching").asInt())
                .isEqualTo(2);
        assertThat(attendees(live, "?ticketTypeId=" + typeId(live, "VIP"), owner(live))
                        .get("matching")
                        .asInt())
                .isEqualTo(1);
        assertThat(attendees(live, "?occurrenceId=" + live.occurrenceId(), owner(live))
                        .get("matching")
                        .asInt())
                .isEqualTo(6);
        assertThat(attendees(live, "?occurrenceId=" + UUID.randomUUID(), owner(live))
                        .get("matching")
                        .asInt())
                .isZero();
        assertThat(callInvalid(get(url(live, "/attendees?status=BOGUS")), null, owner(live))
                        .status())
                .isEqualTo(400);

        // Who came in: one ticket is scanned at the door.
        open(live);
        String credential = gate(live);
        String ticketId = firstTicketOf(free.person(), free.orderId());
        assertThat(scan(credential, qrOf(free.person(), ticketId)).get("result").asString())
                .isEqualTo("ADMITTED");
        JsonNode inside = attendees(live, "?checkedIn=true", owner(live));
        assertThat(inside.get("matching").asInt()).isEqualTo(1);
        assertThat(inside.get("items").get(0).get("checkIn").asString()).isEqualTo("INSIDE");
        assertThat(inside.get("items").get(0).get("entryCount").asInt()).isEqualTo(1);
        assertThat(attendees(live, "?checkedIn=false", owner(live))
                        .get("matching")
                        .asInt())
                .isEqualTo(5);

        // Voiding one ticket shows in the status filter.
        assertThat(attendees(live, "?status=VOID", owner(live)).get("matching").asInt())
                .isZero();
        action(call(
                post(url(
                        live,
                        "/tickets/" + all.get("items").get(1).get("ticketId").asString() + "/void")),
                Map.of("reason", "Comp ticket was a mistake"),
                fresh(live)));
        assertThat(attendees(live, "?status=VOID", owner(live)).get("matching").asInt())
                .isEqualTo(1);
        assertThat(attendees(live, "?status=VALID", owner(live)).get("matching").asInt())
                .isEqualTo(5);

        // Rights: an event manager sees the list but not the phone numbers; a manager sees them; door staff, a stranger
        // from another organization and someone not signed in see nothing.
        Person eventManager = newMember(live.salon(), "EVENT_MANAGER");
        Call asEventManager = call(get(url(live, "/attendees")), null, eventManager.token());
        assertThat(asEventManager.status()).isEqualTo(200);
        assertThat(asEventManager.body().get("matching").asInt()).isEqualTo(6);
        assertThat(asEventManager.raw()).doesNotContain("\"phone\"").doesNotContain("\"email\"");
        Person manager = newMember(live.salon(), "MANAGER");
        assertThat(call(get(url(live, "/attendees")), null, manager.token()).raw())
                .contains("\"phone\"");
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(get(url(live, "/attendees")), null, door.token()).status())
                .isEqualTo(403);
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                get(other.path("/events/" + live.eventId() + "/attendees")),
                                null,
                                other.owner().token())
                        .status())
                .as("an event of another organization is not found")
                .isEqualTo(404);
        assertThat(call(get(url(live, "/attendees")), null, null).status()).isEqualTo(401);
    }

    @Test
    void theSpreadsheetNeedsAFreshCodeIsAuditedAndKeepsContactDetailsBack() throws Exception {
        Live live = live("Spreadsheet Night", false, List.of(type("General", "FREE", 0, 50)));
        String[] key = new String[1];
        guest(live, newPhone(), "Abebe Kebede", typeId(live, "General"), 2, key);
        buy(live, "General", 1, false);

        // A signed-in session is not enough: the spreadsheet carries people's phone numbers.
        Call plain = call(get(url(live, "/attendees/export")), null, owner(live));
        assertThat(plain.status()).isEqualTo(403);
        assertThat(plain.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(audit("event.attendees_exported", org(live))).isZero();

        ageChallenges(live.salon().owner().phone());
        String fresh = stepUp(live.salon().owner());
        var response = mvc.perform(get(url(live, "/attendees/export")).header("Authorization", "Bearer " + fresh))
                .andReturn()
                .getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentType()).startsWith("text/csv");
        assertThat(response.getHeader("Content-Disposition")).contains("attendees-");
        assertThat(response.getHeader("Cache-Control")).contains("no-store");
        String csv = response.getContentAsString(StandardCharsets.UTF_8);
        String[] lines = csv.split("\r\n");
        assertThat(lines[0])
                .isEqualTo(
                        "serial,name,phone,email,order,ticket,date,time,status,checked_in,entries,first_entry_date,first_entry_time");
        assertThat(lines).hasSize(4);
        assertThat(lines[1]).contains(",General,").contains(",VALID,no,0,");
        assertThat(csv)
                .as("the owner's spreadsheet has the phone numbers, made safe for a spreadsheet")
                .contains(",'+251");
        assertThat(audit("event.attendees_exported", org(live))).isEqualTo(1);

        // An event manager, with a fresh code, gets the list without the contact details.
        Person eventManager = newMember(live.salon(), "EVENT_MANAGER");
        ageChallenges(eventManager.phone());
        String managerFresh = stepUp(eventManager);
        String managerCsv = mvc.perform(get(url(live, "/attendees/export?status=VALID"))
                        .header("Authorization", "Bearer " + managerFresh))
                .andReturn()
                .getResponse()
                .getContentAsString(StandardCharsets.UTF_8);
        String[] managerLines = managerCsv.split("\r\n");
        assertThat(managerLines).hasSize(4);
        for (int i = 1; i < managerLines.length; i++) {
            assertThat(managerLines[i].split(",", -1)[2])
                    .as("no phone for an event manager")
                    .isEmpty();
        }
        assertThat(audit("event.attendees_exported", org(live))).isEqualTo(2);

        // Door staff may not, even with a fresh code; cells that read as formulas are made harmless.
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        ageChallenges(door.phone());
        assertThat(call(get(url(live, "/attendees/export")), null, stepUp(door)).status())
                .isEqualTo(403);
        assertThat(AttendeeService.cell("=HYPERLINK(\"x\")")).isEqualTo("\"'=HYPERLINK(\"\"x\"\")\"");
        assertThat(AttendeeService.cell("Kebede, Abebe")).isEqualTo("\"Kebede, Abebe\"");
        assertThat(AttendeeService.cell("+251911")).isEqualTo("'+251911");
        assertThat(AttendeeService.cell(null)).isEmpty();
    }

    // --- the numbers ------------------------------------------------------------------------------------------

    @Test
    void theSalesNumbersMatchTheOrdersTheRefundsAndTheTicketsLeft() throws Exception {
        Live live = live("Numbers Night", true, List.of(type("Regular", "PAID", 50_000, 10)));
        String regular = typeId(live, "Regular");
        Buyer first = buy(live, "Regular", 2, true);
        Buyer second = buy(live, "Regular", 3, true);
        Buyer waiting = buy(live, "Regular", 1, false); // waiting for payment
        assertThat(waiting.orderId()).isNotBlank();
        // The organizer keeps two back.
        assertThat(call(
                                post(url(live, "/holds")),
                                Map.of(
                                        "occurrenceId",
                                        live.occurrenceId().toString(),
                                        "ticketTypeId",
                                        regular,
                                        "name",
                                        "Sponsor",
                                        "quantity",
                                        2),
                                owner(live))
                        .status())
                .isEqualTo(201);

        JsonNode sales = call(get(url(live, "/sales")), null, owner(live)).body();
        assertThat(sales.get("currency").asString()).isEqualTo("ETB");
        JsonNode date = sales.get("dates").get(0);
        assertThat(date.get("occurrenceId").asString())
                .isEqualTo(live.occurrenceId().toString());
        JsonNode type = date.get("types").get(0);
        assertThat(type.get("quantity").asInt()).isEqualTo(10);
        assertThat(type.get("sold").asInt()).isEqualTo(5);
        assertThat(type.get("reserved").asInt()).isEqualTo(1);
        assertThat(type.get("held").asInt()).isEqualTo(2);
        assertThat(type.get("takenBack").asInt()).isZero();
        assertThat(type.get("remaining").asInt()).isEqualTo(2);
        assertThat(sales.get("ticketsSold").asInt()).isEqualTo(5);
        assertThat(sales.get("orders").asInt()).isEqualTo(2);

        // The money is the orders': what buyers paid, the tax and the fees inside it, in whole minor units.
        long gross = 0;
        long tax = 0;
        long buyerFees = 0;
        long sellerFees = 0;
        for (Buyer b : List.of(first, second)) {
            Map<String, Object> o = system.fetch(
                            "SELECT total_minor, tax_minor,"
                                    + " (SELECT coalesce(sum(total_minor), 0) FROM commerce.order_lines"
                                    + "   WHERE order_id = o.id AND line_type = 'BUYER_FEE') AS buyer_fee,"
                                    + " (SELECT coalesce(sum(amount_minor + vat_minor), 0) FROM billing.fee_assessments"
                                    + "   WHERE order_id = o.id AND payer = 'SELLER') AS seller_fee"
                                    + " FROM commerce.orders o WHERE id = ?::uuid",
                            b.orderId())
                    .intoMaps()
                    .get(0);
            gross += (Long) o.get("total_minor");
            tax += (Long) o.get("tax_minor");
            buyerFees += ((Number) o.get("buyer_fee")).longValue();
            sellerFees += ((Number) o.get("seller_fee")).longValue();
        }
        JsonNode money = sales.get("money");
        assertThat(money.get("grossMinor").asLong()).isEqualTo(gross).isPositive();
        assertThat(money.get("refundedMinor").asLong()).isZero();
        assertThat(money.get("taxMinor").asLong()).isEqualTo(tax);
        assertThat(money.get("buyerFeesMinor").asLong()).isEqualTo(buyerFees);
        assertThat(money.get("sellerFeesMinor").asLong()).isEqualTo(sellerFees);
        assertThat(money.get("netMinor").asLong()).isEqualTo(gross - tax - buyerFees - sellerFees);
        assertThat(date.get("money").get("grossMinor").asLong()).isEqualTo(gross);
        assertThat(type.get("grossMinor").asLong()).isPositive();

        // The business gives one ticket of the second order back: the refund shows, the tax and fees follow what is
        // kept.
        String lineId = null;
        for (JsonNode l : call(get(live.salon().path("/orders/" + second.orderId() + "/refundable")), null, owner(live))
                .body()
                .get("lines")) {
            if (l.get("type").asString().equals("TICKET")) lineId = l.get("id").asString();
        }
        Call back = call(
                post(live.salon().path("/orders/" + second.orderId() + "/refunds")),
                Map.of(
                        "lines",
                        List.of(Map.of("lineId", lineId, "quantity", 1)),
                        "reason",
                        "GOODWILL",
                        "note",
                        "Cannot come",
                        "key",
                        "ops-numbers-1"),
                owner(live));
        assertThat(back.status()).as(back.raw()).isEqualTo(201);
        waitFor("the refunded ticket is taken back", () -> tickets(live, "REFUNDED") == 1);
        long refunded = system.resultQuery(
                        "SELECT coalesce(sum(amount_minor), 0) FROM payments.refunds WHERE order_id = ?::uuid",
                        second.orderId())
                .fetchOne(0, Long.class);
        assertThat(refunded).isPositive();
        JsonNode after = call(get(url(live, "/sales")), null, owner(live)).body();
        JsonNode m = after.get("money");
        assertThat(m.get("grossMinor").asLong()).isEqualTo(gross);
        assertThat(m.get("refundedMinor").asLong()).isEqualTo(refunded);
        assertThat(m.get("netMinor").asLong())
                .isEqualTo(m.get("grossMinor").asLong()
                        - m.get("refundedMinor").asLong()
                        - m.get("taxMinor").asLong()
                        - m.get("buyerFeesMinor").asLong()
                        - m.get("sellerFeesMinor").asLong());
        assertThat(m.get("taxMinor").asLong()).isLessThanOrEqualTo(tax);
        assertThat(after.get("dates").get(0).get("types").get(0).get("sold").asInt())
                .isEqualTo(4);
        assertThat(after.get("dates")
                        .get(0)
                        .get("types")
                        .get(0)
                        .get("takenBack")
                        .asInt())
                .isEqualTo(1);
        assertThat(after.get("dates").get(0).get("money").get("netMinor").asLong())
                .isEqualTo(m.get("netMinor").asLong());

        // Who may see them: a viewer reads the numbers, door staff do not, and nobody sees another organizer's.
        Person viewer = newMember(live.salon(), "VIEWER");
        assertThat(call(get(url(live, "/sales")), null, viewer.token()).status())
                .isEqualTo(200);
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(get(url(live, "/sales")), null, door.token()).status()).isEqualTo(403);
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                get(other.path("/events/" + live.eventId() + "/sales")),
                                null,
                                other.owner().token())
                        .status())
                .isEqualTo(404);
    }

    // --- pause and resume -------------------------------------------------------------------------------------

    @Test
    void pausingStopsNewOrdersResumingOpensThemAndRepeatingChangesNothing() throws Exception {
        Live live = live("Pause Night", false, List.of(type("General", "FREE", 0, 50)));
        String general = typeId(live, "General");
        Person buyer = newPerson();

        Lifecycle.Action paused =
                action(call(post(url(live, "/pause")), Map.of("reason", "A problem at the venue"), owner(live)));
        assertThat(paused.kind()).isEqualTo("PAUSE");
        assertThat(paused.eventStatus()).isEqualTo("SALES_PAUSED");
        assertThat(paused.repeated()).isFalse();
        assertThat(call(get(url(live, "")), null, owner(live)).text("status")).isEqualTo("SALES_PAUSED");
        Call refused = place(live, general, 1, buyer.token());
        assertThat(refused.status()).isEqualTo(409);

        Lifecycle.Action again = action(call(post(url(live, "/pause")), Map.of(), owner(live)));
        assertThat(again.repeated()).isTrue();
        assertThat(again.id()).isEqualTo(paused.id());
        assertThat(outbox("event.paused", live.eventId())).isEqualTo(1);
        assertThat(audit("event.sales_paused", org(live))).isEqualTo(1);

        Lifecycle.Action resumed = action(call(post(url(live, "/resume")), null, owner(live)));
        assertThat(resumed.kind()).isEqualTo("RESUME");
        assertThat(resumed.eventStatus()).isEqualTo("PUBLISHED");
        assertThat(place(live, general, 1, buyer.token()).status()).isEqualTo(201);
        assertThat(action(call(post(url(live, "/resume")), null, owner(live))).repeated())
                .isTrue();
        assertThat(outbox("event.resumed", live.eventId())).isEqualTo(1);

        // A fresh event that was never paused cannot be "resumed"; the history lists what was done.
        Live other = live("Never Paused", false, List.of(type("General", "FREE", 0, 5)));
        assertThat(call(post(url(other, "/resume")), null, owner(other)).status())
                .isEqualTo(409);
        JsonNode history =
                call(get(url(live, "/lifecycle")), null, owner(live)).body().get("items");
        assertThat(history).hasSize(2);
        assertThat(history.get(0).get("kind").asString()).isEqualTo("RESUME");

        // Rights: a manager may write the event but not pause it; an event manager may; door staff may not.
        Person manager = newMember(live.salon(), "MANAGER");
        assertThat(call(post(url(live, "/pause")), Map.of(), manager.token()).status())
                .isEqualTo(403);
        Person eventManager = newMember(live.salon(), "EVENT_MANAGER");
        assertThat(action(call(post(url(live, "/pause")), Map.of(), eventManager.token()))
                        .eventStatus())
                .isEqualTo("SALES_PAUSED");
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(post(url(live, "/resume")), null, door.token()).status())
                .isEqualTo(403);
        assertThat(call(post(url(live, "/resume")), null, null).status()).isEqualTo(401);
        Salon stranger = newSalon("Stranger " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                post(stranger.path("/events/" + live.eventId() + "/resume")),
                                null,
                                stranger.owner().token())
                        .status())
                .isEqualTo(404);
    }

    // --- postponing -------------------------------------------------------------------------------------------

    @Test
    void postponingMovesTheDateKeepsTicketsValidTellsHoldersAndOpensARefundWindow() throws Exception {
        Live live = live("Moved Night", true, List.of(type("Regular", "PAID", 80_000, 20)));
        Buyer going = buy(live, "Regular", 2, true);
        Buyer leaving = buy(live, "Regular", 1, true);
        String[] key = new String[1];
        String guestOrder = guest(live, newPhone(), "Hana Tesfaye", typeId(live, "Regular"), 1, key);
        // The guest order is waiting for payment: it is told nothing and has nothing to get back.
        Instant newStart = TestTimes.addisMorning(20);
        Map<String, Object> body = new HashMap<>();
        body.put("startsAt", newStart.toString());
        body.put("endsAt", newStart.plus(3, ChronoUnit.HOURS).toString());
        body.put("reason", "The hall is not ready");

        // What is refused: the past, an end before the start, a date that is not this event's, a stranger.
        Map<String, Object> past = new HashMap<>(body);
        past.put("startsAt", Instant.now().minus(1, ChronoUnit.DAYS).toString());
        assertThat(call(post(url(live, "/postpone")), past, owner(live)).status())
                .isEqualTo(400);
        Map<String, Object> backwards = new HashMap<>(body);
        backwards.put("endsAt", newStart.minus(1, ChronoUnit.HOURS).toString());
        assertThat(call(post(url(live, "/postpone")), backwards, owner(live)).status())
                .isEqualTo(400);
        Map<String, Object> elsewhere = new HashMap<>(body);
        elsewhere.put("occurrenceId", UUID.randomUUID().toString());
        assertThat(call(post(url(live, "/postpone")), elsewhere, owner(live)).status())
                .isEqualTo(404);
        Person manager = newMember(live.salon(), "MANAGER");
        assertThat(call(post(url(live, "/postpone")), body, manager.token()).status())
                .isEqualTo(403);

        Instant before = system.resultQuery(
                        "SELECT starts_at FROM events.occurrences WHERE id = ?", live.occurrenceId())
                .fetchOne(0, java.time.OffsetDateTime.class)
                .toInstant();
        Lifecycle.Action moved = action(call(post(url(live, "/postpone")), body, fresh(live)));
        assertThat(moved.kind()).isEqualTo("POSTPONE");
        assertThat(moved.oldStartsAt()).isEqualTo(before);
        assertThat(moved.newStartsAt()).isEqualTo(newStart);
        assertThat(moved.refundWindowEndsAt())
                .isAfter(Instant.now().plus(13, ChronoUnit.DAYS))
                .isBefore(newStart.plusSeconds(1));
        assertThat(moved.repeated()).isFalse();

        // The date moved, its first date stays on record, tickets stay valid and unchanged.
        Map<String, Object> occurrence = system.fetch(
                        "SELECT starts_at, lower(postponed_from) AS was FROM events.occurrences WHERE id = ?",
                        live.occurrenceId())
                .intoMaps()
                .get(0);
        assertThat(((java.time.OffsetDateTime) occurrence.get("starts_at")).toInstant())
                .isEqualTo(newStart);
        assertThat(((java.time.OffsetDateTime) occurrence.get("was")).toInstant())
                .isEqualTo(before);
        assertThat(tickets(live, "VALID")).isEqualTo(3);
        assertThat(Instant.parse(call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug()), null, null)
                        .body()
                        .get("schedule")
                        .get("startsAt")
                        .asString()))
                .isEqualTo(newStart);
        // The public page says the date was moved (the status stays PUBLISHED) and until when the money can be asked
        // for.
        var page = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug()), null, null)
                .body();
        assertThat(page.get("status").asString()).isEqualTo("PUBLISHED");
        assertThat(Instant.parse(page.get("postponement").get("from").asString()))
                .isEqualTo(before);
        assertThat(Instant.parse(
                        page.get("postponement").get("refundWindowEndsAt").asString()))
                .isEqualTo(moved.refundWindowEndsAt());

        // Repeating is the same action; changing nothing is told to the organizer.
        Lifecycle.Action repeat = action(call(post(url(live, "/postpone")), body, owner(live)));
        assertThat(repeat.repeated()).isTrue();
        assertThat(repeat.id()).isEqualTo(moved.id());
        assertThat(outbox("event.postponed", live.eventId())).isEqualTo(1);
        assertThat(audit("event.postponed", org(live))).isEqualTo(1);

        // The holders are told, once each, in the language they read (the buyers are new people: English).
        waitFor(
                "two messages about the new date",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE template_code = 'EVENT_POSTPONED'"
                                        + " AND org_id = ?::uuid",
                                live.salon().id())
                        == 2);
        String text = system.resultQuery(
                        "SELECT data::text FROM comms.notifications WHERE template_code = 'EVENT_POSTPONED'"
                                + " AND recipient_user_id = ?::uuid",
                        userOf(going.person()))
                .fetchOne(0, String.class);
        assertThat(text).contains("Moved Night").contains("refundUntil");

        // One holder cannot come: the whole order goes back the way a cancellation does, and its tickets are taken
        // back.
        Person stranger = newPerson();
        assertThat(call(
                                post("/v1/me/event-orders/" + leaving.orderId() + "/postponement-refund"),
                                null,
                                stranger.token())
                        .status())
                .isEqualTo(404);
        Call claimed = call(
                post("/v1/me/event-orders/" + leaving.orderId() + "/postponement-refund"),
                null,
                leaving.person().token());
        assertThat(claimed.status()).as(claimed.raw()).isEqualTo(200);
        long total = system.resultQuery("SELECT total_minor FROM commerce.orders WHERE id = ?::uuid", leaving.orderId())
                .fetchOne(0, Long.class);
        assertThat(claimed.body().get("refundedMinor").asLong()).isEqualTo(total);
        Map<String, Object> refund = system.fetch(
                        "SELECT reason, status, amount_minor FROM payments.refunds WHERE order_id = ?::uuid",
                        leaving.orderId())
                .intoMaps()
                .get(0);
        assertThat(refund.get("reason")).isEqualTo("EVENT_POSTPONED");
        assertThat(refund.get("status")).isEqualTo("APPROVED");
        assertThat((Long) refund.get("amount_minor")).isEqualTo(total);
        waitFor(
                "the ticket of the refunded order is taken back",
                () -> count(
                                "SELECT count(*) FROM events.tickets WHERE order_id = ?::uuid AND status = 'REFUNDED'",
                                leaving.orderId())
                        == 1);
        assertThat(call(
                                post("/v1/me/event-orders/" + leaving.orderId() + "/postponement-refund"),
                                null,
                                leaving.person().token())
                        .status())
                .as("asking again changes nothing")
                .isEqualTo(200);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE order_id = ?::uuid", leaving.orderId()))
                .isEqualTo(1);
        // The others keep their tickets.
        assertThat(tickets(live, "VALID")).isEqualTo(2);

        // After the window the money stays: another order cannot ask any more.
        system.execute(
                "UPDATE events.lifecycle_actions SET refund_window_ends_at = now() - interval '1 minute' WHERE id = ?::uuid",
                moved.id());
        Call late = call(
                post("/v1/me/event-orders/" + going.orderId() + "/postponement-refund"),
                null,
                going.person().token());
        assertThat(late.status()).isEqualTo(409);
        assertThat(guestOrder).isNotBlank();
        Call guestLate = call(
                from(post("/v1/public/event-orders/" + guestOrder + "/postponement-refund"), ip)
                        .header("X-Order-Key", key[0]),
                null,
                null);
        assertThat(guestLate.status()).isEqualTo(409);
        assertThat(call(
                                from(post("/v1/public/event-orders/" + guestOrder + "/postponement-refund"), ip)
                                        .header("X-Order-Key", "not-the-key"),
                                null,
                                null)
                        .status())
                .isEqualTo(404);
    }

    // --- cancelling -------------------------------------------------------------------------------------------

    @Test
    void cancellingTakesEveryTicketBackRefundsEveryoneWhoPaidAndTheDoorSeesThemVoid() throws Exception {
        Live live = live(
                "Cancelled Night", true, List.of(type("General", "FREE", 0, 20), type("Regular", "PAID", 60_000, 20)));
        String general = typeId(live, "General");
        String regularType = typeId(live, "Regular");
        Buyer paid1 = buy(live, "Regular", 2, true);
        Buyer paid2 = buy(live, "Regular", 1, true);
        Buyer freeOne = buy(live, "General", 2, false);
        Buyer waiting = buy(live, "Regular", 1, false); // never paid
        open(live);
        String credential = gate(live);
        String ticketId = firstTicketOf(paid1.person(), paid1.orderId());
        String qr = qrOf(paid1.person(), ticketId);
        String freeTicket = firstTicketOf(freeOne.person(), freeOne.orderId());
        String freeQr = qrOf(freeOne.person(), freeTicket);
        assertThat(scan(credential, freeQr).get("result").asString()).isEqualTo("ADMITTED");
        long held = ledger.sellerBalance(org(live), "ETB").pendingMinor();
        assertThat(held).isPositive();
        long paidTotal = system.resultQuery(
                        "SELECT sum(total_minor) FROM commerce.orders WHERE id IN (?::uuid, ?::uuid)",
                        paid1.orderId(),
                        paid2.orderId())
                .fetchOne(0, Long.class);
        int bucketBefore = bucket(live, "reserved", regularType);
        assertThat(bucketBefore).isEqualTo(1);

        // Door staff and managers without the right cannot; the owner can.
        Person manager = newMember(live.salon(), "MANAGER");
        assertThat(call(post(url(live, "/cancel")), Map.of(), manager.token()).status())
                .isEqualTo(403);
        assertThat(call(post(url(live, "/cancel")), Map.of(), null).status()).isEqualTo(401);
        Lifecycle.Action cancelled =
                action(call(post(url(live, "/cancel")), Map.of("reason", "The artist is ill"), fresh(live)));
        assertThat(cancelled.kind()).isEqualTo("CANCEL");
        assertThat(cancelled.eventStatus()).isEqualTo("CANCELLED");
        assertThat(cancelled.repeated()).isFalse();
        assertThat(cancelled.ticketsVoided()).isEqualTo(5);
        assertThat(cancelled.ordersToRefund()).isEqualTo(2);
        assertThat(cancelled.ordersRefunded()).isEqualTo(2);
        assertThat(cancelled.state()).isEqualTo("DONE");
        assertThat(cancelled.shortfallMinor()).isZero();
        assertThat(cancelled.refundedMinor()).isEqualTo(paidTotal);
        assertThat(cancelled.currency()).isEqualTo("ETB");

        // Tickets are void (cancelled, so the door says so), the date is cancelled, the unpaid order is closed and its
        // tickets are back on sale.
        assertThat(tickets(live, "CANCELLED")).isEqualTo(5);
        assertThat(tickets(live, "VALID")).isZero();
        assertThat(count(
                        "SELECT count(*) FROM events.occurrences WHERE id = ? AND status = 'CANCELLED'",
                        live.occurrenceId()))
                .isEqualTo(1);
        assertThat(orderStatus(waiting.orderId())).isEqualTo("CANCELLED");
        assertThat(bucket(live, "reserved", regularType)).isZero();
        assertThat(call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug()), null, null)
                        .body()
                        .get("status")
                        .asString())
                .isEqualTo("CANCELLED");
        assertThat(place(live, general, 1, newPerson().token()).status()).isIn(404, 409);
        assertThat(call(get("/v1/public/tickets/" + serialOf(ticketId)), null, null)
                        .body()
                        .get("valid")
                        .asBoolean())
                .isFalse();

        // The money: one refund for each paid order, the whole of what was paid, for the organizer's doing, and the
        // seller is owed nothing more for the sale (the fees go back too).
        List<Map<String, Object>> refunds = system.fetch(
                        "SELECT order_id::text AS order_id, amount_minor, reason, status, method FROM payments.refunds"
                                + " WHERE org_id = ?::uuid ORDER BY amount_minor",
                        org(live))
                .intoMaps();
        assertThat(refunds).hasSize(2);
        assertThat(refunds).allSatisfy(r -> {
            assertThat(r.get("reason")).isEqualTo("EVENT_CANCELLED");
            assertThat(r.get("status")).isEqualTo("APPROVED");
        });
        assertThat(refunds.stream().mapToLong(r -> (Long) r.get("amount_minor")).sum())
                .isEqualTo(paidTotal);
        assertThat(ledger.sellerBalance(org(live), "ETB").pendingMinor()).isZero();
        assertThat(ledger.sellerBalance(org(live), "ETB").availableMinor()).isZero();
        assertThat(count(
                        "SELECT count(*) FROM billing.fee_assessments WHERE org_id = ?::uuid AND payer = 'SELLER'"
                                + " AND returned_minor <> amount_minor + vat_minor",
                        org(live)))
                .as("the platform's fees on these sales went back")
                .isZero();

        // The numbers: everything paid was given back.
        JsonNode sales = call(get(url(live, "/sales")), null, owner(live)).body();
        assertThat(sales.get("money").get("refundedMinor").asLong())
                .isEqualTo(sales.get("money").get("grossMinor").asLong())
                .isEqualTo(paidTotal);
        assertThat(sales.get("money").get("netMinor").asLong()).isZero();
        assertThat(sales.get("ticketsSold").asInt()).isZero();

        // The door: the manifest lists them as taken back, a scan says void, an admitted guest is voided too.
        JsonNode manifest = call(
                        get("/v1/door/manifest?since=0").header("Authorization", "Device " + credential), null, null)
                .body();
        Set<String> statuses = new HashSet<>();
        for (JsonNode e : manifest.get("entries")) statuses.add(e.get("status").asString());
        assertThat(statuses).containsExactly("CANCELLED");
        assertThat(scan(credential, qr).get("result").asString()).isEqualTo("VOID");
        assertThat(scan(credential, freeQr).get("result").asString()).isEqualTo("VOID");

        // Holders are told: one message for each of the three orders with tickets (the unpaid one had none).
        waitFor(
                "a message to every holder",
                () -> count(
                                "SELECT count(*) FROM comms.notifications WHERE template_code = 'EVENT_CANCELLED'"
                                        + " AND org_id = ?::uuid",
                                org(live))
                        == 3);
        String refundText = system.resultQuery(
                        "SELECT data::text FROM comms.notifications WHERE template_code = 'EVENT_CANCELLED'"
                                + " AND recipient_user_id = ?::uuid",
                        userOf(paid2.person()))
                .fetchOne(0, String.class);
        assertThat(refundText).contains("Cancelled Night").contains("\"paidMinor\"");

        // Doing it again changes nothing: the same action, no second refund, no second announcement or message.
        Lifecycle.Action repeat = action(call(post(url(live, "/cancel")), Map.of("reason", "Again"), owner(live)));
        assertThat(repeat.repeated()).isTrue();
        assertThat(repeat.id()).isEqualTo(cancelled.id());
        lifecycle.carryOnRefunds(Instant.now());
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isEqualTo(2);
        assertThat(outbox("event.cancelled", live.eventId())).isEqualTo(1);
        assertThat(audit("event.cancelled", org(live))).isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM events.lifecycle_actions WHERE event_id = ?::uuid AND kind = 'CANCEL'",
                        live.eventId()))
                .isEqualTo(1);
        // A date or a ticket of a cancelled event is also settled.
        assertThat(call(
                                post(url(live, "/cancel")),
                                Map.of("occurrenceId", live.occurrenceId().toString()),
                                owner(live))
                        .status())
                .isEqualTo(200);
        assertThat(call(post(url(live, "/pause")), Map.of(), owner(live)).status())
                .isEqualTo(409);
        assertThat(call(
                                post(url(live, "/postpone")),
                                Map.of(
                                        "startsAt",
                                        Instant.now().plus(30, ChronoUnit.DAYS).toString(),
                                        "endsAt",
                                        Instant.now().plus(31, ChronoUnit.DAYS).toString()),
                                owner(live))
                        .status())
                .isEqualTo(409);
        JsonNode history =
                call(get(url(live, "/lifecycle")), null, owner(live)).body().get("items");
        assertThat(history.get(0).get("kind").asString()).isEqualTo("CANCEL");
        assertThat(history.get(0).get("ordersRefunded").asInt()).isEqualTo(2);
    }

    String serialOf(String ticketId) {
        return system.resultQuery("SELECT serial FROM events.tickets WHERE id = ?::uuid", ticketId)
                .fetchOne(0, String.class);
    }

    @Test
    void cancellingOneDateLeavesTheOtherDatesAndTheirTicketsAlone() throws Exception {
        Live live = live("Two Dates", true, List.of(type("Regular", "PAID", 40_000, 20)));
        // A second date, a week after the first.
        UUID second = UUID.randomUUID();
        system.execute(
                "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone, status)"
                        + " SELECT ?, org_id, event_id, starts_at + interval '7 days', ends_at + interval '7 days',"
                        + " timezone, 'SCHEDULED' FROM events.occurrences WHERE id = ?",
                second,
                live.occurrenceId());
        String regular = typeId(live, "Regular");
        Person onFirst = newPerson();
        Person onSecond = newPerson();
        for (Object[] sale : new Object[][] {{onFirst, live.occurrenceId()}, {onSecond, second}}) {
            Person p = (Person) sale[0];
            Call placed = call(
                    post("/v1/me/event-orders"),
                    Map.of(
                            "organizerSlug", live.orgSlug(),
                            "eventSlug", live.slug(),
                            "occurrenceId", sale[1].toString(),
                            "items", List.of(Map.of("ticketTypeId", regular, "quantity", 1))),
                    p.token());
            assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
            String nonce = call(
                            post("/v1/me/event-orders/" + placed.text("id") + "/payment"),
                            Map.of("language", "en"),
                            p.token())
                    .text("attemptId");
            arifpay.pay(nonce);
            assertThat(call(post("/v1/me/event-orders/" + placed.text("id") + "/payment/check"), null, p.token())
                            .text("status"))
                    .isEqualTo("CONFIRMED");
        }
        assertThat(tickets(live, "VALID")).isEqualTo(2);

        // A date that is not this event's is not found; the first date is cancelled.
        assertThat(call(
                                post(url(live, "/cancel")),
                                Map.of("occurrenceId", UUID.randomUUID().toString()),
                                owner(live))
                        .status())
                .isEqualTo(404);
        Lifecycle.Action cancelled = action(call(
                post(url(live, "/cancel")),
                Map.of("occurrenceId", live.occurrenceId().toString(), "reason", "The hall is double booked"),
                fresh(live)));
        assertThat(cancelled.occurrenceId()).isEqualTo(live.occurrenceId());
        assertThat(cancelled.eventStatus()).as("the other date still stands").isEqualTo("PUBLISHED");
        assertThat(cancelled.ticketsVoided()).isEqualTo(1);
        assertThat(cancelled.ordersToRefund()).isEqualTo(1);
        assertThat(cancelled.state()).isEqualTo("DONE");
        assertThat(tickets(live, "CANCELLED")).isEqualTo(1);
        assertThat(tickets(live, "VALID")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM events.occurrences WHERE event_id = ?::uuid AND status = 'CANCELLED'",
                        live.eventId()))
                .isEqualTo(1);
        assertThat(action(call(
                                post(url(live, "/cancel")),
                                Map.of("occurrenceId", live.occurrenceId().toString()),
                                owner(live)))
                        .repeated())
                .isTrue();

        // The list shows each ticket with its own date and status; the numbers split by date.
        JsonNode onTheFirst = attendees(live, "?occurrenceId=" + live.occurrenceId(), owner(live));
        assertThat(onTheFirst.get("items").get(0).get("status").asString()).isEqualTo("CANCELLED");
        JsonNode onTheSecond = attendees(live, "?occurrenceId=" + second, owner(live));
        assertThat(onTheSecond.get("items").get(0).get("status").asString()).isEqualTo("VALID");
        JsonNode sales = call(get(url(live, "/sales")), null, owner(live)).body();
        assertThat(sales.get("dates")).hasSize(2);
        assertThat(sales.get("dates").get(0).get("status").asString()).isEqualTo("CANCELLED");
        assertThat(sales.get("dates").get(0).get("money").get("netMinor").asLong())
                .isZero();
        assertThat(sales.get("dates").get(1).get("money").get("netMinor").asLong())
                .isPositive();

        // Then the whole event: what is left of it goes, and the second date's order is refunded too.
        Lifecycle.Action all = action(call(post(url(live, "/cancel")), Map.of(), fresh(live)));
        assertThat(all.occurrenceId()).isNull();
        assertThat(all.eventStatus()).isEqualTo("CANCELLED");
        assertThat(all.ordersToRefund()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isEqualTo(2);
        assertThat(tickets(live, "VALID")).isZero();
        assertThat(count(
                        "SELECT count(*) FROM events.lifecycle_actions WHERE event_id = ?::uuid AND kind = 'CANCEL'",
                        live.eventId()))
                .isEqualTo(2);
    }

    @Test
    void whenBeaventHoldsTooLittleForTheOrganizerTheRefundsWaitForTheirAdvance() throws Exception {
        Live live = live("Paid Out Night", true, List.of(type("Regular", "PAID", 90_000, 20)));
        Buyer one = buy(live, "Regular", 2, true);
        Buyer two = buy(live, "Regular", 1, true);
        long paid = system.resultQuery(
                        "SELECT sum(total_minor) FROM commerce.orders WHERE id IN (?::uuid, ?::uuid)",
                        one.orderId(),
                        two.orderId())
                .fetchOne(0, Long.class);
        // The organizer already took the money out before the event (a pre-event payout).
        Ledger.SellerBalance held = ledger.sellerBalance(org(live), "ETB");
        long out = held.pendingMinor() + held.availableMinor();
        assertThat(out).isPositive();
        transactions.executeWithoutResult(s -> {
            Postings.Planned release = Postings.released(org(live), held.pendingMinor());
            ledger.post(new Posting(
                    release.kind(),
                    org(live),
                    "ops-test-release:" + org(live),
                    "Test",
                    Links.NONE,
                    "ETB",
                    release.lines()));
            Postings.Planned payout = Postings.payoutInitiated(org(live), out);
            ledger.post(new Posting(
                    payout.kind(),
                    org(live),
                    "ops-test-payout:" + org(live),
                    "Test",
                    Links.NONE,
                    "ETB",
                    payout.lines()));
        });
        assertThat(recoveries.cover(org(live), "ETB", 1_000).shortfallMinor()).isEqualTo(1_000);

        Lifecycle.Action cancelled = action(call(post(url(live, "/cancel")), Map.of(), fresh(live)));
        // Everything that does not need money is done at once; the refunds wait, and say how much is missing.
        assertThat(cancelled.eventStatus()).isEqualTo("CANCELLED");
        assertThat(tickets(live, "CANCELLED")).isEqualTo(3);
        assertThat(cancelled.state()).isEqualTo("AWAITING_PREFUND");
        assertThat(cancelled.ordersToRefund()).isEqualTo(2);
        assertThat(cancelled.ordersRefunded()).isZero();
        assertThat(cancelled.refundNeededMinor()).isPositive().isLessThanOrEqualTo(paid);
        assertThat(cancelled.shortfallMinor()).isEqualTo(cancelled.refundNeededMinor());
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isZero();
        lifecycle.carryOnRefunds(Instant.now());
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .as("nothing moves without the advance")
                .isZero();
        assertThat(call(get(url(live, "/lifecycle")), null, owner(live))
                        .body()
                        .get("items")
                        .get(0)
                        .get("state")
                        .asString())
                .isEqualTo("AWAITING_PREFUND");
        assertThat(action(call(post(url(live, "/cancel")), Map.of(), owner(live)))
                        .state())
                .as("repeating cancels nothing and refunds nothing")
                .isEqualTo("AWAITING_PREFUND");

        // Finance records what the organizer paid in advance (a part first): still not enough, then enough.
        UUID by = userOf(live.salon().owner());
        long need = cancelled.shortfallMinor();
        recoveries.prefund(org(live), "ETB", need / 2, "ADV-" + live.eventId() + "-1", by, Instant.now());
        recoveries.prefund(
                org(live), "ETB", need / 2, "ADV-" + live.eventId() + "-1", by, Instant.now()); // the same transfer
        assertThat(recoveries.cover(org(live), "ETB", need).shortfallMinor()).isEqualTo(need - need / 2);
        lifecycle.carryOnRefunds(Instant.now());
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isZero();
        recoveries.prefund(org(live), "ETB", need - need / 2, "ADV-" + live.eventId() + "-2", by, Instant.now());
        assertThat(recoveries.cover(org(live), "ETB", need).shortfallMinor()).isZero();
        // The sweep may get there first; either way both orders are refunded and the cancellation is done.
        lifecycle.carryOnRefunds(Instant.now());
        waitFor(
                "the refunds of the cancellation",
                () -> count(
                                "SELECT count(*) FROM events.lifecycle_actions WHERE event_id = ?::uuid AND state = 'DONE'"
                                        + " AND kind = 'CANCEL'",
                                live.eventId())
                        == 1);
        Lifecycle.Action done = action(call(post(url(live, "/cancel")), Map.of(), owner(live)));
        assertThat(done.state()).isEqualTo("DONE");
        assertThat(done.ordersRefunded()).isEqualTo(2);
        assertThat(done.refundedMinor()).isEqualTo(paid);
        assertThat(done.shortfallMinor()).isZero();
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isEqualTo(2);
        assertThat(audit("recovery.prefunded", org(live))).isEqualTo(2);
    }

    @Test
    void financeRecordsAnAdvanceThroughTheAdminConsoleWithAFreshCode() throws Exception {
        Live live = live("Advance Night", true, List.of(type("Regular", "PAID", 30_000, 5)));
        buy(live, "Regular", 1, true);
        Person finance = financeStaff();
        Map<String, Object> body =
                Map.of("currency", "ETB", "amountMinor", 25_000, "reference", "CBE-" + live.eventId());
        Call plain = call(post("/v1/admin/orgs/" + org(live) + "/prefunds"), body, finance.token());
        assertThat(plain.text("code")).isEqualTo("STEP_UP_REQUIRED");
        ageChallenges(finance.phone());
        String fresh = stepUp(finance);
        Call recorded = call(post("/v1/admin/orgs/" + org(live) + "/prefunds"), body, fresh);
        assertThat(recorded.status()).as(recorded.raw()).isEqualTo(200);
        assertThat(call(post("/v1/admin/orgs/" + org(live) + "/prefunds"), body, fresh)
                        .status())
                .isEqualTo(200);
        assertThat(audit("recovery.prefunded", org(live))).isEqualTo(1);
        assertThat(ledger.sellerBalance(org(live), "ETB").availableMinor()).isEqualTo(25_000);
        Person owner = live.salon().owner();
        assertThat(call(post("/v1/admin/orgs/" + org(live) + "/prefunds"), body, owner.token())
                        .status())
                .isIn(401, 403);
    }

    // --- a fresh one-time code for the actions that cannot be undone (SEC-06, plan 9.2) --------------------------

    @Test
    void cancellingPostponingAndTakingATicketBackNeedAFreshCodeAndRepeatingNeedsNone() throws Exception {
        Live live = live("Needs A Code", false, List.of(type("General", "FREE", 0, 20)));
        Buyer buyer = buy(live, "General", 2, false);
        String ticket = firstTicketOf(buyer.person(), buyer.orderId());
        Instant start = TestTimes.addisMorning(20);
        Map<String, Object> move = Map.of(
                "startsAt", start.toString(),
                "endsAt", start.plus(3, ChronoUnit.HOURS).toString(),
                "reason", "The hall is busy");
        Map<String, Object> why = Map.of("reason", "Paid by a stolen card");

        // The owner's ordinary session is not enough: the answer tells the client to ask for a code, and nothing
        // changed.
        Call noPostpone = call(post(url(live, "/postpone")), move, owner(live));
        assertThat(noPostpone.status()).isEqualTo(403);
        assertThat(noPostpone.text("code")).isEqualTo("STEP_UP_REQUIRED");
        Call noVoid = call(post(url(live, "/tickets/" + ticket + "/void")), why, owner(live));
        assertThat(noVoid.status()).isEqualTo(403);
        assertThat(noVoid.text("code")).isEqualTo("STEP_UP_REQUIRED");
        Call noCancel = call(post(url(live, "/cancel")), Map.of("reason", "Sorry"), owner(live));
        assertThat(noCancel.status()).isEqualTo(403);
        assertThat(noCancel.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(tickets(live, "VALID")).isEqualTo(2);
        assertThat(tickets(live, "CANCELLED")).isZero();
        assertThat(count(
                        "SELECT count(*) FROM events.lifecycle_actions WHERE event_id = ?::uuid AND kind <> 'PAUSE'",
                        live.eventId()))
                .isZero();

        // A code that is too old, and the code of someone who is not in this business, change nothing either.
        assertThat(call(
                                post(url(live, "/cancel")),
                                Map.of(),
                                staleStepUp(live.salon().owner()))
                        .status())
                .isEqualTo(401);
        Salon stranger = newSalon("Stranger " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(post(url(live, "/cancel")), Map.of(), stepUp(stranger.owner()))
                        .status())
                .isEqualTo(404);
        // A colleague without the right is refused with a code too (rights are the same as before).
        Person manager = newMember(live.salon(), "MANAGER");
        Call asManager = call(post(url(live, "/cancel")), Map.of(), stepUp(manager));
        assertThat(asManager.status()).isEqualTo(403);
        assertThat(asManager.text("code")).isNotEqualTo("STEP_UP_REQUIRED");
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(post(url(live, "/tickets/" + ticket + "/void")), why, stepUp(door))
                        .status())
                .isEqualTo(403);
        assertThat(tickets(live, "VALID")).isEqualTo(2);

        // With a fresh code each works; asking again with the ordinary session is the same action and needs no code.
        Lifecycle.Action voided = action(call(post(url(live, "/tickets/" + ticket + "/void")), why, fresh(live)));
        assertThat(voided.repeated()).isFalse();
        assertThat(action(call(post(url(live, "/tickets/" + ticket + "/void")), why, owner(live)))
                        .repeated())
                .isTrue();
        Lifecycle.Action moved = action(call(post(url(live, "/postpone")), move, fresh(live)));
        assertThat(moved.repeated()).isFalse();
        assertThat(action(call(post(url(live, "/postpone")), move, owner(live))).repeated())
                .isTrue();
        Lifecycle.Action cancelled = action(call(post(url(live, "/cancel")), Map.of("reason", "Sorry"), fresh(live)));
        assertThat(cancelled.repeated()).isFalse();
        assertThat(action(call(post(url(live, "/cancel")), Map.of("reason", "Sorry"), owner(live)))
                        .repeated())
                .isTrue();
        assertThat(audit("event.cancelled", org(live))).isEqualTo(1);
    }

    @Test
    void oneCodeCoversACancellationAndEveryLargeRefundItStarts() throws Exception {
        // Two orders of Br 7,000 each: every refund is above the Br 5,000 that asks for a code of its own.
        Live live = live("Big Night", true, List.of(type("Gold", "PAID", 700_000, 20)));
        Buyer first = buy(live, "Gold", 1, true);
        Buyer second = buy(live, "Gold", 1, true);
        long smallest = system.resultQuery(
                        "SELECT min(total_minor) FROM commerce.orders WHERE id IN (?::uuid, ?::uuid)",
                        first.orderId(),
                        second.orderId())
                .fetchOne(0, Long.class);
        assertThat(smallest).isGreaterThan(500_000);

        Call noCode = call(post(url(live, "/cancel")), Map.of("reason", "The artist is ill"), owner(live));
        assertThat(noCode.status()).isEqualTo(403);
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(count("SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid", org(live)))
                .isZero();
        assertThat(tickets(live, "VALID")).isEqualTo(2);

        Lifecycle.Action cancelled =
                action(call(post(url(live, "/cancel")), Map.of("reason", "The artist is ill"), fresh(live)));
        assertThat(cancelled.state()).isEqualTo("DONE");
        assertThat(cancelled.ordersRefunded()).isEqualTo(2);
        assertThat(cancelled.refundedMinor()).isGreaterThan(2 * 500_000);
        assertThat(count(
                        "SELECT count(*) FROM payments.refunds WHERE org_id = ?::uuid AND amount_minor > 500000",
                        org(live)))
                .as("both refunds are above the threshold and were made on the one code")
                .isEqualTo(2);
    }

    // --- a ticket by hand -------------------------------------------------------------------------------------

    @Test
    void anOrganizerCanTakeOneTicketBackAndTheDoorTurnsItAway() throws Exception {
        Live live = live("Comp Night", false, List.of(type("General", "FREE", 0, 20)));
        Buyer buyer = buy(live, "General", 2, false);
        open(live);
        String credential = gate(live);
        JsonNode mine = call(
                        get("/v1/me/tickets?orderId=" + buyer.orderId()),
                        null,
                        buyer.person().token())
                .body()
                .get("items");
        String voidId = mine.get(0).get("id").asString();
        String keepId = mine.get(1).get("id").asString();
        String voidQr = qrOf(buyer.person(), voidId);
        String keepQr = qrOf(buyer.person(), keepId);

        // Why is needed, and who may.
        assertThat(callInvalid(post(url(live, "/tickets/" + voidId + "/void")), Map.of("reason", ""), owner(live))
                        .status())
                .isEqualTo(400);
        Person door = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(post(url(live, "/tickets/" + voidId + "/void")), Map.of("reason", "Fraud"), door.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(
                                post(url(live, "/tickets/" + UUID.randomUUID() + "/void")),
                                Map.of("reason", "Fraud"),
                                owner(live))
                        .status())
                .isEqualTo(404);
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                post(other.path("/events/" + live.eventId() + "/tickets/" + voidId + "/void")),
                                Map.of("reason", "x"),
                                other.owner().token())
                        .status())
                .isEqualTo(404);

        Lifecycle.Action voided = action(call(
                post(url(live, "/tickets/" + voidId + "/void")),
                Map.of("reason", "Paid by a stolen card"),
                fresh(live)));
        assertThat(voided.kind()).isEqualTo("VOID_TICKET");
        assertThat(voided.ticketId()).isEqualTo(UUID.fromString(voidId));
        assertThat(voided.repeated()).isFalse();
        assertThat(system.resultQuery(
                                "SELECT status || '|' || void_reason FROM events.tickets WHERE id = ?::uuid", voidId)
                        .fetchOne(0, String.class))
                .isEqualTo("VOID|Paid by a stolen card");
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type = 'ticket.voided' AND aggregate_id = ?::uuid"
                                + " AND payload ->> 'status' = 'VOID'",
                        voidId))
                .isEqualTo(1);
        assertThat(action(call(post(url(live, "/tickets/" + voidId + "/void")), Map.of("reason", "Again"), owner(live)))
                        .repeated())
                .isTrue();
        assertThat(audit("ticket.voided_by_organizer", org(live))).isEqualTo(1);

        // The door: the voided ticket is turned away and listed as void; the other one still goes in.
        assertThat(scan(credential, voidQr).get("result").asString()).isEqualTo("VOID");
        assertThat(scan(credential, keepQr).get("result").asString()).isEqualTo("ADMITTED");
        JsonNode manifest = call(
                        get("/v1/door/manifest?since=0").header("Authorization", "Device " + credential), null, null)
                .body();
        List<String> manifestStatuses = new ArrayList<>();
        for (JsonNode e : manifest.get("entries"))
            manifestStatuses.add(e.get("status").asString());
        assertThat(manifestStatuses).containsExactlyInAnyOrder("VOID", "VALID");
        assertThat(attendees(live, "?status=VOID", owner(live))
                        .get("items")
                        .get(0)
                        .get("voidReason")
                        .asString())
                .isEqualTo("Paid by a stolen card");
    }
}
