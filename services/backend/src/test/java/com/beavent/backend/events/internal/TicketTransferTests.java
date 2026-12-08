package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.TestAddresses;
import com.beavent.backend.platform.messaging.LoggingEmailGateway;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * Giving a ticket to someone else, and delivering tickets (plan 6.5): the offer, its acceptance with a new QR text that
 * the door sees at once, the ways an offer ends or is refused, who may do what, the messages people get, and the data
 * the wallet's ticket page reads.
 */
class TicketTransferTests extends EventSalesTestSupport {

    @Autowired
    TicketTransferService transferService;

    @Autowired
    LoggingEmailGateway email;

    /** Each test comes from its own address, so the per-address limits of one do not reach another. */
    final String ip = TestAddresses.next();

    static final Pattern LINK = Pattern.compile("/tickets/transfer/([0-9a-f-]{36})#c=([A-Za-z0-9_-]+)");

    // --- helpers ----------------------------------------------------------------------------------------------

    record Held(String id, String serial, String qr, String hash) {}

    record Gate(String credential, String deviceId) {}

    static String sha256(String text) throws Exception {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    Live event(String title) throws Exception {
        return live(title, false, List.of(type("General", "FREE", 0, 200)));
    }

    /**
     * One event for the tests that only buy and give tickets (making an event and getting it approved is most of the time
     * a test takes). Tests that change the event itself (its date, its settings) make their own.
     */
    private static Live shared;

    synchronized Live shared() throws Exception {
        if (shared == null) shared = event("Shared Gift Night");
        return shared;
    }

    /** One free ticket of a new buyer (a signed-in person), with the QR text they were shown. */
    Held buy(Live live, Person buyer) throws Exception {
        Call placed = place(live, typeId(live, "General"), 1, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        return held(
                buyer,
                call(get("/v1/me/tickets?orderId=" + placed.text("id")), null, buyer.token())
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asString());
    }

    Held held(Person who, String ticketId) throws Exception {
        JsonNode one =
                call(get("/v1/me/tickets/" + ticketId), null, who.token()).body();
        String qr = one.get("qrSecret").asString();
        return new Held(ticketId, one.get("serial").asString(), qr, sha256(qr));
    }

    JsonNode ticket(Person who, String ticketId) throws Exception {
        Call c = call(get("/v1/me/tickets/" + ticketId), null, who.token());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    Map<String, Object> to(String phone, String email, String language) {
        Map<String, Object> body = new HashMap<>();
        if (phone != null) body.put("phone", phone);
        if (email != null) body.put("email", email);
        if (language != null) body.put("language", language);
        return body;
    }

    Call offer(Person from, String ticketId, String phone) throws Exception {
        return call(post("/v1/me/tickets/" + ticketId + "/transfers"), to(phone, null, "en"), from.token());
    }

    Call accept(Person who, String transferId) throws Exception {
        return call(post("/v1/me/ticket-transfers/" + transferId + "/accept"), Map.of(), who.token());
    }

    /** The whole gift: offered to the person's phone and accepted by them; the new holder's ticket. */
    Held give(Person from, Held ticket, Person recipient) throws Exception {
        Call offered = offer(from, ticket.id(), recipient.phone());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        Call accepted = accept(recipient, offered.text("id"));
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        return new Held(ticket.id(), ticket.serial(), accepted.text("qrSecret"), sha256(accepted.text("qrSecret")));
    }

    String status(String transferId) {
        return (String) system.fetchValue("SELECT status FROM events.ticket_transfers WHERE id = ?::uuid", transferId);
    }

    /** The text message that reached the number with the word in it (the dispatcher sends a moment later). */
    String textTo(String phone, String containing) throws Exception {
        waitFor("a message to " + phone, () -> sms.messagesTo(phone).stream().anyMatch(m -> m.contains(containing)));
        return sms.messagesTo(phone).stream()
                .filter(m -> m.contains(containing))
                .reduce((a, b) -> b)
                .orElseThrow();
    }

    // The door: a paired device, the manifest and online scans (the same calls the scanner app makes).

    Call device(MockHttpServletRequestBuilder request, Object body, String credential) throws Exception {
        return call(request.header("Authorization", "Device " + credential), body, null);
    }

    Gate gate(Live live) throws Exception {
        Call registered = call(
                post(path(live.salon(), "/" + live.eventId() + "/devices")),
                Map.of("name", "Gate " + UUID.randomUUID().toString().substring(0, 4), "offlineEnabled", true),
                live.salon().owner().token());
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        Call paired = call(
                post("/v1/door/pair").with(r -> {
                    r.setRemoteAddr(ip);
                    return r;
                }),
                Map.of(
                        "code",
                        registered.text("pairingCode"),
                        "installationId",
                        "installation-" + UUID.randomUUID(),
                        "platform",
                        "ANDROID"),
                null);
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);
        return new Gate(
                paired.text("credential"),
                registered.body().get("device").get("id").asString());
    }

    /** The date is open: it began half an hour ago. (A ticket whose date began can no longer be transferred.) */
    void open(Live live) {
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '30 minutes',"
                        + " ends_at = now() + interval '2 hours' WHERE id = ?",
                live.occurrenceId());
    }

    JsonNode scanQr(Gate gate, String qr) throws Exception {
        Map<String, Object> scan = new HashMap<>();
        scan.put("clientScanId", UUID.randomUUID().toString());
        scan.put("qr", qr);
        scan.put("scannedAt", Instant.now().toString());
        scan.put("direction", "IN");
        scan.put("offline", false);
        Call c = device(post("/v1/door/scans"), Map.of("scans", List.of(scan)), gate.credential());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body().get("results").get(0);
    }

    JsonNode entry(JsonNode manifest, String ticketId) {
        for (JsonNode e : manifest.get("entries")) {
            if (e.get("ticketId").asString().equals(ticketId)) return e;
        }
        return null;
    }

    // --- the transfer -----------------------------------------------------------------------------------------

    @Test
    void aTicketIsGivenWithANewQrAndTheDoorRefusesTheOldOneAndAcceptsTheNew() throws Exception {
        Live live = event("Gift Night");
        Person selam = newPerson();
        Person hana = newPerson();
        Held mine = buy(live, selam);
        Gate gate = gate(live);

        // The door knows the ticket by the QR the buyer was shown; its offline list too.
        Call before = device(get("/v1/door/manifest"), null, gate.credential());
        assertThat(before.status()).as(before.raw()).isEqualTo(200);
        long seen = before.body().get("version").asLong();
        assertThat(entry(before.body(), mine.id()).get("hash").asString()).isEqualTo(mine.hash());
        assertThat(entry(before.body(), mine.id()).get("credentialVersion").asInt())
                .isEqualTo(1);

        // The offer: to Hana's phone. While it waits the ticket is still Selam's and her QR still works.
        Call offered = offer(selam, mine.id(), hana.phone());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        String id = offered.text("id");
        assertThat(offered.text("status")).isEqualTo("PENDING");
        assertThat(offered.text("role")).isEqualTo("SENDER");
        assertThat(offered.text("to")).contains("•••").doesNotContain(hana.phone());
        assertThat(offered.raw())
                .as("the code of the link is not in the answer")
                .doesNotContain("code");
        JsonNode waiting = ticket(selam, mine.id());
        assertThat(waiting.get("transfer").get("id").asString()).isEqualTo(id);
        assertThat(waiting.get("qrSecret").asString()).isEqualTo(mine.qr());
        assertThat(myTickets(hana, "")).isEmpty();
        // Hana sees the offer as hers, without the serial or the QR.
        Call incoming = call(get("/v1/me/ticket-transfers"), null, hana.token());
        assertThat(incoming.body().get("items")).hasSize(1);
        assertThat(incoming.body().get("items").get(0).get("id").asString()).isEqualTo(id);
        assertThat(incoming.raw()).doesNotContain(mine.serial()).doesNotContain(mine.qr());
        assertThat(incoming.body().get("items").get(0).get("event").get("title").asString())
                .isEqualTo("Gift Night");
        assertThat(scanQr(gate, "BV1.not-a-ticket").get("result").asString()).isEqualTo("NOT_FOUND");

        // Hana accepts: a new QR, the holder changes, the old text is dead in the same moment.
        Call accepted = accept(hana, id);
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        String fresh = accepted.text("qrSecret");
        assertThat(fresh).startsWith("BV1.").isNotEqualTo(mine.qr());
        assertThat(accepted.body().get("id").asString()).isEqualTo(mine.id());
        assertThat(status(id)).isEqualTo("ACCEPTED");
        Map<String, Object> row = system.fetch(
                        "SELECT credential_hash, credential_secret_ref, credential_version, holder_user_id::text AS holder"
                                + " FROM events.tickets WHERE id = ?::uuid",
                        mine.id())
                .intoMaps()
                .get(0);
        assertThat(row.get("credential_hash")).isEqualTo(sha256(fresh));
        assertThat((String) row.get("credential_secret_ref"))
                .startsWith("box:v1:")
                .doesNotContain(fresh);
        assertThat(row.get("credential_version")).isEqualTo((short) 2);
        assertThat(count("SELECT count(*) FROM events.tickets WHERE credential_hash = ?", mine.hash()))
                .as("the old hash is gone from the table")
                .isZero();
        assertThat(myTickets(hana, "")).hasSize(1);
        assertThat(held(hana, mine.id()).qr()).isEqualTo(fresh);

        // The sender: no longer the holder, no QR, and told who has it.
        JsonNode gone = ticket(selam, mine.id());
        assertThat(gone.has("qrSecret")).isFalse();
        assertThat(gone.has("holderName")).isFalse();
        assertThat(gone.get("transferredAway").has("at")).isTrue();
        assertThat(gone.get("transferBlocked").asString()).isEqualTo("NOT_VALID");
        assertThat(myTickets(selam, "")).hasSize(1); // still listed, as given away
        assertThat(myTickets(selam, "?validOnly=true")).isEmpty();
        assertThat(myTickets(selam, "").get(0).has("qrSecret")).isFalse();
        // Nothing the sender can read gives her the new text.
        assertThat(call(get("/v1/me/tickets/" + mine.id()), null, selam.token()).raw())
                .doesNotContain(fresh);
        assertThat(call(post("/v1/me/ticket-transfers/" + id + "/cancel"), null, selam.token())
                        .status())
                .isEqualTo(409);

        // The announcement: no secret, no hash, and the ticket's number in the door's list moved on.
        JsonNode payload = json.readTree(system.fetchValue(
                        "SELECT payload::text FROM platform.outbox WHERE event_type = 'ticket.transferred'"
                                + " AND aggregate_id = ?::uuid",
                        mine.id())
                .toString());
        assertThat(payload.propertyNames())
                .containsExactlyInAnyOrder(
                        "ticketId",
                        "orderId",
                        "eventId",
                        "occurrenceId",
                        "ticketTypeId",
                        "serial",
                        "transferId",
                        "fromUserId",
                        "toUserId",
                        "credentialVersion");
        assertThat(payload.get("credentialVersion").asInt()).isEqualTo(2);
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type IN ('ticket.transferred',"
                                + " 'ticket.transfer_offered') AND (payload::text LIKE '%' || ? || '%' OR payload::text"
                                + " LIKE '%' || ? || '%' OR payload::text LIKE '%' || ? || '%')",
                        fresh, sha256(fresh), mine.qr()))
                .isZero();
        assertThat(count(
                        "SELECT count(*) FROM platform.audit_log WHERE target_id = ? AND action IN"
                                + " ('ticket.transfer_offered', 'ticket.transferred')",
                        mine.id()))
                .isEqualTo(2);

        // The door, online: the old QR is unknown now, the new one admits.
        open(live);
        assertThat(scanQr(gate, mine.qr()).get("result").asString()).isEqualTo("NOT_FOUND");
        JsonNode in = scanQr(gate, fresh);
        assertThat(in.get("result").asString()).isEqualTo("ADMITTED");
        assertThat(in.get("ticket").get("id").asString()).isEqualTo(mine.id());

        // The door, offline: the next update lists the ticket again, with the new hash and version; a device that keeps
        // one entry for each ticket therefore forgets the old hash.
        Call after = device(get("/v1/door/manifest?since=" + seen), null, gate.credential());
        assertThat(after.status()).as(after.raw()).isEqualTo(200);
        assertThat(after.body().get("full").asBoolean()).isFalse();
        JsonNode changed = entry(after.body(), mine.id());
        assertThat(changed.get("hash").asString()).isEqualTo(sha256(fresh)).isNotEqualTo(mine.hash());
        assertThat(changed.get("credentialVersion").asInt()).isEqualTo(2);
        assertThat(changed.get("status").asString()).isEqualTo("VALID");
        assertThat(changed.get("seq").asLong()).isGreaterThan(seen);
        assertThat(after.raw()).doesNotContain(fresh).doesNotContain(mine.qr());
        // Giving it away again is refused: the person came in.
        assertThat(offer(hana, mine.id(), newPhone()).status()).isEqualTo(422);
        assertThat(ticket(hana, mine.id()).get("transferBlocked").asString()).isEqualTo("USED");
        assertThat(ticket(hana, mine.id()).get("used").asBoolean()).isTrue();
    }

    JsonNode myTickets(Person who, String query) throws Exception {
        Call c = call(get("/v1/me/tickets" + query), null, who.token());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body().get("items");
    }

    @Test
    void theSameOfferTwiceIsOneOfferAndAcceptingTwiceIsOneTransfer() throws Exception {
        Live live = shared();
        Person from = newPerson();
        Person hana = newPerson();
        Held mine = buy(live, from);

        Call first = offer(from, mine.id(), hana.phone());
        assertThat(first.status()).isEqualTo(201);
        Call again = offer(from, mine.id(), hana.phone());
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.text("id")).isEqualTo(first.text("id"));
        assertThat(count("SELECT count(*) FROM events.ticket_transfers WHERE ticket_id = ?::uuid", mine.id()))
                .isEqualTo(1);
        // Someone else while that one waits: cancel first.
        assertThat(offer(from, mine.id(), newPhone()).status()).isEqualTo(409);

        Call one = accept(hana, first.text("id"));
        Call two = accept(hana, first.text("id"));
        assertThat(one.status()).isEqualTo(200);
        assertThat(two.status()).isEqualTo(200);
        assertThat(two.text("qrSecret")).as("the QR is not made again").isEqualTo(one.text("qrSecret"));
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type = 'ticket.transferred'"
                                + " AND aggregate_id = ?::uuid",
                        mine.id()))
                .isEqualTo(1);
        assertThat(count("SELECT credential_version FROM events.tickets WHERE id = ?::uuid", mine.id()))
                .isEqualTo(2);
        // Someone else who is not named and has no code: nothing to see.
        Person other = newPerson();
        assertThat(accept(other, first.text("id")).status()).isEqualTo(404);
    }

    @Test
    void anOfferCanBeCancelledDeclinedOrRunOutAndThenCannotBeAccepted() throws Exception {
        Live live = shared();
        Person from = newPerson();
        Person hana = newPerson();
        Held mine = buy(live, from);

        // Cancelled by the sender (twice is the same), then free to offer again.
        String a = offer(from, mine.id(), hana.phone()).text("id");
        Call cancelled = call(post("/v1/me/ticket-transfers/" + a + "/cancel"), null, from.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(cancelled.text("status")).isEqualTo("CANCELLED");
        assertThat(call(post("/v1/me/ticket-transfers/" + a + "/cancel"), null, from.token())
                        .text("status"))
                .isEqualTo("CANCELLED");
        assertThat(accept(hana, a).status()).isEqualTo(409);
        assertThat(ticket(from, mine.id()).has("transfer")).isFalse();
        assertThat(held(from, mine.id()).qr()).isEqualTo(mine.qr());
        // Only the sender cancels.
        String b = offer(from, mine.id(), hana.phone()).text("id");
        assertThat(call(post("/v1/me/ticket-transfers/" + b + "/cancel"), null, hana.token())
                        .status())
                .isEqualTo(404);

        // Declined by the recipient: the ticket stays, the offer is over.
        Call declined = call(post("/v1/me/ticket-transfers/" + b + "/decline"), Map.of(), hana.token());
        assertThat(declined.status()).as(declined.raw()).isEqualTo(200);
        assertThat(declined.text("status")).isEqualTo("DECLINED");
        assertThat(call(post("/v1/me/ticket-transfers/" + b + "/decline"), Map.of(), hana.token())
                        .text("status"))
                .isEqualTo("DECLINED");
        assertThat(accept(hana, b).status()).isEqualTo(409);
        assertThat(call(get("/v1/me/ticket-transfers"), null, hana.token())
                        .body()
                        .get("items"))
                .isEmpty();

        // Run out: the sweep marks it; before that an offer past its time already reads so and is refused.
        String c = offer(from, mine.id(), hana.phone()).text("id");
        system.execute(
                "UPDATE events.ticket_transfers SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", c);
        assertThat(call(get("/v1/me/ticket-transfers/" + c), null, from.token()).text("status"))
                .isEqualTo("EXPIRED");
        assertThat(call(get("/v1/me/ticket-transfers"), null, hana.token())
                        .body()
                        .get("items"))
                .isEmpty();
        // Not the count: the sweep that runs in the background may have marked it first. The state is what matters.
        transferService.sweep(Instant.now());
        assertThat(status(c)).isEqualTo("EXPIRED");
        assertThat(accept(hana, c).status()).isEqualTo(409);
        assertThat(ticket(from, mine.id()).has("transfer")).isFalse();

        // Another offer after any of those works, and an offer that was never swept is closed by the next one.
        String d = offer(from, mine.id(), hana.phone()).text("id");
        system.execute(
                "UPDATE events.ticket_transfers SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", d);
        Call e = offer(from, mine.id(), newPhone());
        assertThat(e.status()).as(e.raw()).isEqualTo(201);
        assertThat(status(d)).isEqualTo("EXPIRED");
        assertThat(accept(hana, d).status()).isEqualTo(409);

        // Accepting an offer whose time passed marks it, and the ticket stays with the sender.
        assertThat(call(post("/v1/me/ticket-transfers/" + e.text("id") + "/cancel"), null, from.token())
                        .status())
                .isEqualTo(200);
        String f = offer(from, mine.id(), hana.phone()).text("id");
        system.execute(
                "UPDATE events.ticket_transfers SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", f);
        assertThat(accept(hana, f).status()).isEqualTo(409);
        assertThat(status(f)).isEqualTo("EXPIRED");
        assertThat(held(from, mine.id()).qr()).isEqualTo(mine.qr());
    }

    @Test
    void anOfferEndsBeforeTheDateStartsAndOffersWaitingForATakenBackTicketAreCancelled() throws Exception {
        Live live = event("Short Notice");
        Person from = newPerson();
        Person hana = newPerson();
        Held mine = buy(live, from);
        // The date starts in an hour: the offer runs out then, not in three days.
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() + interval '1 hour', ends_at = now() + interval '4 hours'"
                        + " WHERE id = ?",
                live.occurrenceId());
        Call offered = offer(from, mine.id(), hana.phone());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        Instant ends = Instant.parse(offered.text("expiresAt"));
        assertThat(ends).isBefore(Instant.now().plusSeconds(3700));
        assertThat(ends).isAfter(Instant.now().plusSeconds(3000));

        // The organizer takes the ticket back: the waiting offer cannot be accepted any more.
        Call voided = call(
                post(path(live.salon(), "/" + live.eventId() + "/tickets/" + mine.id() + "/void")),
                Map.of("reason", "Fraud"),
                stepUp(live.salon().owner()));
        assertThat(voided.status()).as(voided.raw()).isEqualTo(200);
        assertThat(accept(hana, offered.text("id")).status()).isEqualTo(409);
        transferService.sweep(Instant.now());
        assertThat(status(offered.text("id"))).isEqualTo("CANCELLED");
    }

    @Test
    void aTicketThatCannotBeGivenAwayIsRefusedAndSaysWhy() throws Exception {
        Live live = live(
                "Rules Night",
                false,
                List.of(
                        type("General", "FREE", 0, 100),
                        Map.<String, Object>of(
                                "name",
                                Map.of("en", "Locked"),
                                "pricing",
                                "FREE",
                                "priceMinor",
                                0,
                                "quantity",
                                100,
                                "transferable",
                                false)));
        Person from = newPerson();
        String to = newPhone();

        // A kind of ticket that cannot be transferred.
        Call locked = place(live, typeId(live, "Locked"), 1, from.token());
        String lockedId = call(get("/v1/me/tickets?orderId=" + locked.text("id")), null, from.token())
                .body()
                .get("items")
                .get(0)
                .get("id")
                .asString();
        assertThat(ticket(from, lockedId).get("transferBlocked").asString()).isEqualTo("TYPE_NOT_TRANSFERABLE");
        assertThat(offer(from, lockedId, to).status()).isEqualTo(422);

        // An event that does not allow transfers.
        Held mine = buy(live, from);
        assertThat(ticket(from, mine.id()).has("transferBlocked")).isFalse();
        system.execute("UPDATE events.events SET transfers_enabled = false WHERE id = ?::uuid", live.eventId());
        assertThat(ticket(from, mine.id()).get("transferBlocked").asString()).isEqualTo("TRANSFERS_OFF");
        Call off = offer(from, mine.id(), to);
        assertThat(off.status()).isEqualTo(422);
        assertThat(off.raw()).contains("does not allow transfers");
        system.execute("UPDATE events.events SET transfers_enabled = true WHERE id = ?::uuid", live.eventId());

        // Yourself, and a bad address, and both at once.
        assertThat(offer(from, mine.id(), from.phone()).status()).isEqualTo(422);
        assertThat(callInvalid(post("/v1/me/tickets/" + mine.id() + "/transfers"), to("0911", null, null), from.token())
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post("/v1/me/tickets/" + mine.id() + "/transfers"),
                                to(null, "not-an-email", null),
                                from.token())
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post("/v1/me/tickets/" + mine.id() + "/transfers"),
                                to(to, "a@example.com", null),
                                from.token())
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(post("/v1/me/tickets/" + mine.id() + "/transfers"), Map.of(), from.token())
                        .status())
                .isEqualTo(400);

        // The date began.
        Gate gate = gate(live);
        open(live);
        assertThat(ticket(from, mine.id()).get("transferBlocked").asString()).isEqualTo("STARTED");
        Call started = offer(from, mine.id(), to);
        assertThat(started.status()).isEqualTo(422);
        assertThat(started.raw()).contains("started");
        assertThat(scanQr(gate, mine.qr()).get("result").asString()).isEqualTo("ADMITTED");
        // Once they came in, "used" comes before "started".
        assertThat(ticket(from, mine.id()).get("transferBlocked").asString()).isEqualTo("USED");
        // Nothing was offered along the way.
        assertThat(count("SELECT count(*) FROM events.ticket_transfers WHERE ticket_id = ?::uuid", mine.id()))
                .isZero();
    }

    @Test
    void aTicketIsGivenOnAtMostThreeTimesAndATakenBackTicketIsRefused() throws Exception {
        Live live = shared();
        Person a = newPerson();
        Person b = newPerson();
        Person c = newPerson();
        Person d = newPerson();
        Held t = buy(live, a);
        Held toB = give(a, t, b);
        Held toC = give(b, toB, c);
        Held toD = give(c, toC, d);
        // Each hand has its own QR, and only the last works.
        assertThat(List.of(t.qr(), toB.qr(), toC.qr(), toD.qr())).doesNotHaveDuplicates();
        assertThat(count("SELECT credential_version FROM events.tickets WHERE id = ?::uuid", t.id()))
                .isEqualTo(4);
        assertThat(ticket(d, t.id()).get("transferBlocked").asString()).isEqualTo("LIMIT");
        Call fourth = offer(d, t.id(), newPhone());
        assertThat(fourth.status()).isEqualTo(422);
        assertThat(fourth.raw()).contains("as many times as is allowed");
        // Everyone before sees it as given away.
        for (Person p : List.of(a, b, c)) {
            assertThat(ticket(p, t.id()).has("transferredAway")).isTrue();
            assertThat(ticket(p, t.id()).has("qrSecret")).isFalse();
        }
        // The holder in the middle, and the first, cannot offer it any more.
        assertThat(offer(a, t.id(), newPhone()).status()).isEqualTo(404);
        assertThat(offer(b, t.id(), newPhone()).status()).isEqualTo(404);

        // A ticket the organizer took back is not given.
        Person e = newPerson();
        Held x = buy(live, e);
        assertThat(call(
                                post(path(live.salon(), "/" + live.eventId() + "/tickets/" + x.id() + "/void")),
                                Map.of("reason", "Fraud"),
                                stepUp(live.salon().owner()))
                        .status())
                .isEqualTo(200);
        assertThat(ticket(e, x.id()).get("transferBlocked").asString()).isEqualTo("NOT_VALID");
        assertThat(offer(e, x.id(), newPhone()).status()).isEqualTo(422);
    }

    // --- rights ------------------------------------------------------------------------------------------------

    @Test
    void onlyTheHolderOffersAndOnlyTheNamedPersonOrTheLinkAccepts() throws Exception {
        Live live = shared();
        Person from = newPerson();
        assertThat(call(patch("/v1/me"), Map.of("firstName", "Selam"), from.token())
                        .status())
                .isEqualTo(200);
        Person hana = newPerson();
        Person stranger = newPerson();
        Held mine = buy(live, from);
        String id = offer(from, mine.id(), hana.phone()).text("id");

        // Not the holder: no such ticket. Not signed in: no.
        assertThat(offer(stranger, mine.id(), newPhone()).status()).isEqualTo(404);
        assertThat(call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(newPhone(), null, null), null)
                        .status())
                .isEqualTo(401);
        // The organizer's owner holds no ticket: a transfer of someone's ticket is not theirs to make.
        assertThat(offer(live.salon().owner(), mine.id(), newPhone()).status()).isEqualTo(404);
        // A stranger sees and answers nothing, with or without a wrong code; the sender may look; the named person too.
        assertThat(call(get("/v1/me/ticket-transfers/" + id), null, stranger.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get("/v1/me/ticket-transfers/" + id).header("X-Transfer-Code", "wrong"), null, stranger.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(post("/v1/me/ticket-transfers/" + id + "/decline"), Map.of(), stranger.token())
                        .status())
                .isEqualTo(404);
        assertThat(accept(stranger, id).status()).isEqualTo(404);
        assertThat(call(get("/v1/me/ticket-transfers/" + id), null, from.token())
                        .text("role"))
                .isEqualTo("SENDER");
        Call named = call(get("/v1/me/ticket-transfers/" + id), null, hana.token());
        assertThat(named.text("role")).isEqualTo("RECIPIENT");
        assertThat(named.text("fromName")).isNotBlank().isNotEqualTo("Someone");
        assertThat(named.raw()).doesNotContain(mine.serial());
        // The sender is not the person the offer names: she cannot take her own offer.
        assertThat(accept(from, id).status()).isEqualTo(404);
        assertThat(acceptAnonymously(id).status()).isEqualTo(401);
        // An offer of another person's ticket does not exist for anyone else.
        assertThat(call(post("/v1/me/ticket-transfers/" + UUID.randomUUID() + "/accept"), Map.of(), hana.token())
                        .status())
                .isEqualTo(404);
    }

    Call acceptAnonymously(String transferId) throws Exception {
        return call(post("/v1/me/ticket-transfers/" + transferId + "/accept"), Map.of(), null);
    }

    @Test
    void anAddressWithNoAccountReceivesALinkWhoseCodeLetsAnyAccountAcceptInOneLanguageOrTheOther() throws Exception {
        Live live = shared();
        Person from = newPerson();
        Held mine = buy(live, from);
        String stranger = newPhone();
        Call offered = call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(stranger, null, "am"), from.token());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        String id = offered.text("id");

        // The message went to that number, in Amharic as the sender chose, with a link and its code.
        String text = textTo(stranger, "/tickets/transfer/" + id);
        assertThat(text).contains("ትኬት").contains("Shared Gift Night");
        Matcher link = LINK.matcher(text);
        assertThat(link.find()).as(text).isTrue();
        assertThat(link.group(1)).isEqualTo(id);
        String code = link.group(2);
        // Nothing of the code is kept in the clear in what the platform stores for the message.
        assertThat(count("SELECT count(*) FROM comms.notifications WHERE data::text LIKE '%' || ? || '%'", code))
                .isZero();
        assertThat(count(
                        "SELECT count(*) FROM comms.notifications WHERE dedupe_key = ? AND show_in_app = false"
                                + " AND recipient_phone_e164 = ?",
                        "EVENT_TICKET_TRANSFER_OFFER:" + id,
                        stranger))
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM events.ticket_transfers WHERE id = ?::uuid AND code_hash = ?",
                        id,
                        sha256(code)))
                .isEqualTo(1);

        // A person who signed up with some other number opens the link: with the code, and only with it.
        Person kebede = newPerson();
        Person nobody = newPerson();
        assertThat(call(get("/v1/me/ticket-transfers/" + id), null, kebede.token())
                        .status())
                .isEqualTo(404);
        Call peek = call(get("/v1/me/ticket-transfers/" + id).header("X-Transfer-Code", code), null, kebede.token());
        assertThat(peek.status()).as(peek.raw()).isEqualTo(200);
        assertThat(peek.text("role")).isEqualTo("RECIPIENT");
        assertThat(call(
                                post("/v1/me/ticket-transfers/" + id + "/accept"),
                                Map.of("code", "not-the-code"),
                                nobody.token())
                        .status())
                .isEqualTo(404);
        Call accepted = call(post("/v1/me/ticket-transfers/" + id + "/accept"), Map.of("code", code), kebede.token());
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        assertThat(accepted.text("qrSecret")).isNotEqualTo(mine.qr());
        // Everyone else is too late.
        assertThat(call(post("/v1/me/ticket-transfers/" + id + "/accept"), Map.of("code", code), nobody.token())
                        .status())
                .isEqualTo(409);
        assertThat(count(
                        "SELECT count(*) FROM events.tickets WHERE id = ?::uuid AND holder_user_id = ?::uuid",
                        mine.id(),
                        system.fetchValue("SELECT id FROM iam.users WHERE phone_e164 = ?", kebede.phone())))
                .isEqualTo(1);
    }

    @Test
    void anOfferToAnEmailAddressReachesItAndAnAccountWithThatVerifiedPhoneSeesItWithoutTheLink() throws Exception {
        Live live = shared();
        Person from = newPerson();
        Held mine = buy(live, from);
        String address = "guest-" + UUID.randomUUID().toString().substring(0, 8) + "@example.com";
        Call offered = call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(null, address, "en"), from.token());
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        assertThat(offered.text("to")).startsWith("g•••@");
        waitFor("the email", () -> email.lastMessageTo(address) != null);
        assertThat(email.lastMessageTo(address))
                .contains("sent you a ticket")
                .contains("Shared Gift Night")
                .containsPattern(LINK);

        // An offer to a number that has an account: the account gets it in its own list and inbox, and accepts without
        // the code.
        Person hana = newPerson();
        Call toHana =
                call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(hana.phone(), null, "en"), from.token());
        assertThat(toHana.status()).as(toHana.raw()).isEqualTo(409); // the first offer still waits
        assertThat(call(post("/v1/me/ticket-transfers/" + offered.text("id") + "/cancel"), null, from.token())
                        .status())
                .isEqualTo(200);
        String id = call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(hana.phone(), null, "en"), from.token())
                .text("id");
        assertThat(textTo(hana.phone(), "/tickets/transfer/" + id)).contains("sent you a ticket");
        assertThat(count(
                        "SELECT count(*) FROM events.ticket_transfers WHERE id = ?::uuid AND to_user_id IS NOT NULL",
                        id))
                .isEqualTo(1);
        assertThat(accept(hana, id).status()).isEqualTo(200);
    }

    @Test
    void twoPeopleAcceptingAtOnceMakeOneTransfer() throws Exception {
        Live live = shared();
        Person from = newPerson();
        Held mine = buy(live, from);
        String id = call(post("/v1/me/tickets/" + mine.id() + "/transfers"), to(newPhone(), null, "en"), from.token())
                .text("id");
        Person a = newPerson();
        Person b = newPerson();
        String phone =
                (String) system.fetchValue("SELECT to_phone_e164 FROM events.ticket_transfers WHERE id = ?::uuid", id);
        Matcher link = LINK.matcher(textTo(phone, "/tickets/transfer/" + id));
        assertThat(link.find()).isTrue();
        String real = link.group(2);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Call> asA =
                    () -> call(post("/v1/me/ticket-transfers/" + id + "/accept"), Map.of("code", real), a.token());
            Callable<Call> asB =
                    () -> call(post("/v1/me/ticket-transfers/" + id + "/accept"), Map.of("code", real), b.token());
            Future<Call> fa = pool.submit(asA);
            Future<Call> fb = pool.submit(asB);
            List<Integer> results = List.of(fa.get().status(), fb.get().status());
            assertThat(results).containsExactlyInAnyOrder(200, 409);
        } finally {
            pool.shutdownNow();
        }
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type = 'ticket.transferred' AND aggregate_id = ?::uuid",
                        mine.id()))
                .isEqualTo(1);
        assertThat(count("SELECT credential_version FROM events.tickets WHERE id = ?::uuid", mine.id()))
                .isEqualTo(2);
    }

    // --- a guest ------------------------------------------------------------------------------------------------

    String guestOrder(Live live, String phone, int quantity, String[] key) throws Exception {
        String challenge = requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Abebe Kebede");
        body.put("challengeId", challenge);
        body.put("code", lastCode(phone));
        body.put("items", List.of(Map.of("ticketTypeId", typeId(live, "General"), "quantity", quantity)));
        Call placed = call(
                post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders")
                        .with(r -> {
                            r.setRemoteAddr(ip);
                            return r;
                        }),
                body,
                null);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        key[0] = placed.text("accessKey");
        return placed.body().get("order").get("id").asString();
    }

    Call guestTickets(String orderId, String key) throws Exception {
        return call(get("/v1/public/event-orders/" + orderId + "/tickets").header("X-Order-Key", key), null, null);
    }

    @Test
    void aGuestGivesATicketWithTheKeyOfTheOrderAndKeepsTheOtherOne() throws Exception {
        Live live = shared();
        String[] key = new String[1];
        String orderId = guestOrder(live, newPhone(), 2, key);
        JsonNode both = guestTickets(orderId, key[0]).body().get("items");
        assertThat(both).hasSize(2);
        String giveId = both.get(0).get("id").asString();
        String keepId = both.get(1).get("id").asString();
        String giveQr = both.get(0).get("qrSecret").asString();
        String keepQr = both.get(1).get("qrSecret").asString();
        Person hana = newPerson();

        // The key is the proof: a wrong key, or the other order's ticket, is no ticket.
        String offerPath = "/v1/public/event-orders/" + orderId + "/tickets/" + giveId + "/transfers";
        assertThat(call(post(offerPath).header("X-Order-Key", "wrong-key"), to(hana.phone(), null, "en"), null)
                        .status())
                .isEqualTo(404);
        String[] otherKey = new String[1];
        String otherOrder = guestOrder(live, newPhone(), 1, otherKey);
        assertThat(call(post(offerPath).header("X-Order-Key", otherKey[0]), to(hana.phone(), null, "en"), null)
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                post("/v1/public/event-orders/" + otherOrder + "/tickets/" + giveId + "/transfers")
                                        .header("X-Order-Key", otherKey[0]),
                                to(hana.phone(), null, "en"),
                                null)
                        .status())
                .isEqualTo(404);
        // Not to the number the order was bought with.
        String boughtWith = (String)
                system.fetchValue("SELECT phone_e164 FROM events.guest_orders WHERE order_id = ?::uuid", orderId);
        assertThat(call(post(offerPath).header("X-Order-Key", key[0]), to(boughtWith, null, "en"), null)
                        .status())
                .isEqualTo(422);

        Call offered = call(post(offerPath).header("X-Order-Key", key[0]), to(hana.phone(), null, "en"), null);
        assertThat(offered.status()).as(offered.raw()).isEqualTo(201);
        String id = offered.text("id");
        assertThat(offered.text("fromName")).isEqualTo("Abebe");
        assertThat(guestTickets(orderId, key[0])
                        .body()
                        .get("items")
                        .get(0)
                        .get("transfer")
                        .get("id")
                        .asString())
                .isEqualTo(id);
        // A pending offer can be taken back with the key; nobody else can.
        String cancelPath = "/v1/public/event-orders/" + orderId + "/ticket-transfers/" + id + "/cancel";
        assertThat(call(post(cancelPath).header("X-Order-Key", otherKey[0]), null, null)
                        .status())
                .isEqualTo(404);
        assertThat(call(post(cancelPath).header("X-Order-Key", key[0]), null, null)
                        .text("status"))
                .isEqualTo("CANCELLED");
        assertThat(accept(hana, id).status()).isEqualTo(409);
        String again = call(post(offerPath).header("X-Order-Key", key[0]), to(hana.phone(), null, "en"), null)
                .text("id");

        Call accepted = accept(hana, again);
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        assertThat(accepted.text("qrSecret")).isNotEqualTo(giveQr);
        assertThat(count(
                        "SELECT count(*) FROM platform.outbox WHERE event_type = 'ticket.transferred' AND aggregate_id = ?::uuid"
                                + " AND jsonb_exists(payload, 'fromUserId')",
                        giveId))
                .isZero();

        // The guest's list: the kept ticket as it was, the given one with no QR and "given away".
        JsonNode after = guestTickets(orderId, key[0]).body().get("items");
        JsonNode kept = after.get(0).get("id").asString().equals(keepId) ? after.get(0) : after.get(1);
        JsonNode given = after.get(0).get("id").asString().equals(giveId) ? after.get(0) : after.get(1);
        assertThat(kept.get("qrSecret").asString()).isEqualTo(keepQr);
        assertThat(given.has("qrSecret")).isFalse();
        assertThat(given.has("transferredAway")).isTrue();
        assertThat(guestTickets(orderId, key[0]).raw()).doesNotContain(accepted.text("qrSecret"));

        // The guest claims the order with the number: the given ticket stays with Hana, the kept one is the account's.
        Person guest = newPerson();
        String claimChallenge = requestCode(boughtWith, "CLAIM_GUEST_ORDERS", guest.token(), "WEB_MARKETPLACE");
        Call claimed = call(
                post("/v1/me/event-orders/claim"),
                Map.of("challengeId", claimChallenge, "code", lastCode(boughtWith)),
                guest.token());
        assertThat(claimed.status()).as(claimed.raw()).isEqualTo(200);
        assertThat(myTickets(guest, "").size()).isGreaterThanOrEqualTo(1);
        assertThat(held(hana, giveId).qr()).isEqualTo(accepted.text("qrSecret"));
        assertThat(held(guest, keepId).qr()).isEqualTo(keepQr);
    }

    // --- delivery -------------------------------------------------------------------------------------------------

    @Test
    void theBuyerGetsOneMessageWithTheSerialsInTheirLanguageAndAReplayAddsNothing() throws Exception {
        Live live = live("Delivery Night", false, List.of(type("General", "FREE", 0, 200)));
        Person english = newPerson();
        Person amharic = newPerson();
        system.execute("UPDATE iam.users SET preferred_language = 'en' WHERE phone_e164 = ?", english.phone());
        system.execute("UPDATE iam.users SET preferred_language = 'am' WHERE phone_e164 = ?", amharic.phone());

        Call placed = place(live, typeId(live, "General"), 3, english.token());
        assertThat(placed.status()).isEqualTo(201);
        String orderId = placed.text("id");
        JsonNode mine = myTickets(english, "?orderId=" + orderId);
        assertThat(mine).hasSize(3);
        String text = textTo(english.phone(), "Delivery Night");
        assertThat(text)
                .contains("are ready")
                .contains(mine.get(0).get("serial").asString())
                .contains(mine.get(1).get("serial").asString())
                .contains(mine.get(2).get("serial").asString())
                .contains("/en/account/tickets");
        assertThat(text).as("fits a couple of text messages").hasSizeLessThan(320);

        Call two = place(live, typeId(live, "General"), 1, amharic.token());
        JsonNode second = myTickets(amharic, "?orderId=" + two.text("id"));
        String am = textTo(amharic.phone(), "Delivery Night");
        assertThat(am)
                .contains("ትኬቶችዎ")
                .contains(second.get(0).get("serial").asString())
                .contains("/am/account/tickets");

        // Three announcements, one message; and the same announcement again (a replay) adds none.
        assertThat(count(
                        "SELECT count(*) FROM comms.notifications WHERE dedupe_key = ?",
                        "EVENT_TICKETS_ISSUED:" + orderId))
                .isEqualTo(1);
        UUID replay = UUID.randomUUID();
        system.execute(
                "INSERT INTO platform.outbox (id, org_id, aggregate_type, aggregate_id, event_type, payload)"
                        + " SELECT ?::uuid, org_id, aggregate_type, aggregate_id, event_type, payload FROM platform.outbox"
                        + " WHERE event_type = 'ticket.issued' AND payload ->> 'orderId' = ? LIMIT 1",
                replay.toString(),
                orderId);
        waitFor(
                "the replay to be handled",
                () -> count(
                                "SELECT count(*) FROM platform.processed_messages WHERE consumer = 'comms.tickets'"
                                        + " AND message_id = ?::uuid",
                                replay.toString())
                        == 1);
        assertThat(count(
                        "SELECT count(*) FROM comms.notifications WHERE dedupe_key = ?",
                        "EVENT_TICKETS_ISSUED:" + orderId))
                .isEqualTo(1);
        assertThat(sms.messagesTo(english.phone()).stream()
                        .filter(m -> m.contains("Delivery Night"))
                        .count())
                .isEqualTo(1);
    }

    @Test
    void aGuestGetsTheTicketsByTextWithAKeyThatIsInNoLogAndOpensTheSameTickets() throws Exception {
        Live live = shared();
        String phone = newPhone();
        String[] key = new String[1];
        String orderId = guestOrder(live, phone, 2, key);
        // The guest's number was not signed in: the text is for the number the order was bought with.
        String text = textTo(phone, "Shared Gift Night");
        Matcher link = Pattern.compile("/tickets/open#o=([0-9a-f-]{36})&k=([A-Za-z0-9_-]+)")
                .matcher(text);
        assertThat(link.find()).as(text).isTrue();
        assertThat(link.group(1)).isEqualTo(orderId);
        String token = link.group(2);
        JsonNode tickets = guestTickets(orderId, key[0]).body().get("items");
        assertThat(text).contains(tickets.get(0).get("serial").asString());
        // The key in the link is a second key to the same order; it is kept as a hash, not in the clear anywhere.
        assertThat(count(
                        "SELECT count(*) FROM events.guest_orders WHERE order_id = ?::uuid AND link_hash = ?",
                        orderId,
                        sha256(token)))
                .isEqualTo(1);
        assertThat(count("SELECT count(*) FROM comms.notifications WHERE data::text LIKE '%' || ? || '%'", token))
                .isZero();
        Call byLink = guestTickets(orderId, token);
        assertThat(byLink.status()).as(byLink.raw()).isEqualTo(200);
        assertThat(byLink.body().get("items")).hasSize(2);
        assertThat(guestTickets(orderId, token + "x").status()).isEqualTo(404);
        assertThat(call(get("/v1/public/event-orders/" + orderId).header("X-Order-Key", token), null, null)
                        .status())
                .isEqualTo(200);

        // Claiming the order ends both keys.
        Person guest = newPerson();
        String challenge = requestCode(phone, "CLAIM_GUEST_ORDERS", guest.token(), "WEB_MARKETPLACE");
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", challenge, "code", lastCode(phone)),
                                guest.token())
                        .status())
                .isEqualTo(200);
        assertThat(guestTickets(orderId, token).status()).isEqualTo(404);
        assertThat(guestTickets(orderId, key[0]).status()).isEqualTo(404);
        assertThat(count(
                        "SELECT count(*) FROM events.guest_orders WHERE order_id = ?::uuid AND link_hash IS NOT NULL",
                        orderId))
                .isZero();
    }

    @Test
    void theTicketPageReadsEverythingItNeedsFromOneAnswer() throws Exception {
        Live live = shared();
        Person me = newPerson();
        Held mine = buy(live, me);
        JsonNode t = ticket(me, mine.id());
        assertThat(t.get("status").asString()).isEqualTo("VALID");
        assertThat(t.get("used").asBoolean()).isFalse();
        assertThat(t.has("transferBlocked")).isFalse();
        assertThat(t.has("transfer")).isFalse();
        assertThat(t.has("transferredAway")).isFalse();
        assertThat(t.get("serial").asString()).isEqualTo(mine.serial());
        assertThat(t.get("qrSecret").asString()).isEqualTo(mine.qr());
        assertThat(t.get("event").get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
        assertThat(t.get("event").get("startsAt").asString()).isNotBlank();
        assertThat(t.get("event").get("title").asString()).isEqualTo("Shared Gift Night");
        assertThat(t.get("holderName").asString()).isNotBlank();
        // The list says the same without the QR, and in a pending state names where the offer went.
        String to = newPhone();
        String id = offer(me, mine.id(), to).text("id");
        JsonNode listed = myTickets(me, "").get(0);
        assertThat(listed.get("transfer").get("id").asString()).isEqualTo(id);
        assertThat(listed.get("transfer").get("to").asString()).contains("•••");
        assertThat(listed.has("qrSecret")).isFalse();
    }
}
