package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport.Person;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/** What the door tests (live counters, box office) share: devices at gates, scans, door staff and tickets to scan. */
abstract class DoorTestSupport extends EventSalesTestSupport {

    record Ticket(String id, String serial, String qr, String hash) {}

    record Gate(String credential, String deviceId) {}

    /** Each test class pairs from its own address, so the per-address limit does not reach another. */
    final String ip = "192.0.2." + ThreadLocalRandom.current().nextInt(1, 250);

    static String sha256(String text) throws Exception {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    static String owner(Live live) {
        return live.salon().owner().token();
    }

    /** The scan window of the date opens: it started half an hour ago and ends in two hours. */
    void open(Live live) {
        system.execute(
                "UPDATE events.occurrences SET doors_open_at = NULL, starts_at = now() - interval '30 minutes',"
                        + " ends_at = now() + interval '2 hours' WHERE id = ?",
                live.occurrenceId());
    }

    /** Free tickets of a new buyer, with the QR text each holds. */
    List<Ticket> issue(Live live, String typeName, int units) throws Exception {
        Person buyer = newPerson();
        Call placed = place(live, typeId(live, typeName), units, buyer.token());
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        List<Ticket> tickets = new ArrayList<>();
        Call list = call(get("/v1/me/tickets?orderId=" + placed.text("id")), null, buyer.token());
        for (JsonNode t : list.body().get("items")) {
            JsonNode one = call(get("/v1/me/tickets/" + t.get("id").asString()), null, buyer.token())
                    .body();
            String qr = one.get("qrSecret").asString();
            tickets.add(new Ticket(one.get("id").asString(), one.get("serial").asString(), qr, sha256(qr)));
        }
        return tickets;
    }

    /** A device at a gate: registered with the gate's name (or not), and paired. */
    Gate gate(Live live, String name, String gateAtRegistration, String gateAtPairing) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("offlineEnabled", true);
        if (gateAtRegistration != null) body.put("gateName", gateAtRegistration);
        Call registered = call(post(path(live.salon(), "/" + live.eventId() + "/devices")), body, owner(live));
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        Map<String, Object> pair = new HashMap<>();
        pair.put("code", registered.text("pairingCode"));
        pair.put("installationId", "installation-" + UUID.randomUUID());
        pair.put("platform", "ANDROID");
        if (gateAtPairing != null) pair.put("gateName", gateAtPairing);
        Call paired = call(
                post("/v1/door/pair").with(r -> {
                    r.setRemoteAddr(ip);
                    return r;
                }),
                pair,
                null);
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);
        return new Gate(
                paired.text("credential"),
                registered.body().get("device").get("id").asString());
    }

    Call device(MockHttpServletRequestBuilder request, Object body, String credential) throws Exception {
        return call(request.header("Authorization", "Device " + credential), body, null);
    }

    JsonNode scanQr(Gate gate, Ticket t, String direction) throws Exception {
        Map<String, Object> s = new HashMap<>();
        s.put("clientScanId", UUID.randomUUID().toString());
        s.put("qr", t.qr());
        s.put("scannedAt", java.time.Instant.now().toString());
        s.put("direction", direction);
        s.put("offline", false);
        Call c = device(post("/v1/door/scans"), Map.of("scans", List.of(s)), gate.credential());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body().get("results").get(0);
    }

    String memberId(Live live, Person person) throws Exception {
        for (JsonNode m : call(get(live.salon().path("/members")), null, owner(live))
                .body()
                .get("items")) {
            if (person.phone().equals(m.path("phone").asString(null)))
                return m.get("id").asString();
        }
        throw new AssertionError("no member " + person.phone());
    }

    /** A person who joined with the door-only role and is assigned the event (and a date, when given). */
    Person staff(Live live, String eventRole, UUID occurrenceId) throws Exception {
        Person person = newMember(live.salon(), "EVENT_STAFF");
        Map<String, Object> body = new HashMap<>();
        body.put("memberId", memberId(live, person));
        body.put("role", eventRole);
        if (occurrenceId != null) body.put("occurrenceId", occurrenceId.toString());
        Call assigned = call(post(path(live.salon(), "/" + live.eventId() + "/staff")), body, owner(live));
        assertThat(assigned.status()).as(assigned.raw()).isEqualTo(201);
        return person;
    }

    String doorPath(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    JsonNode counters(Live live, String token, String query) throws Exception {
        Call c = call(get(doorPath(live, "/door/counters" + query)), null, token);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    static JsonNode byName(JsonNode types, String name) {
        for (JsonNode t : types) {
            if (t.get("name").get("en").asString().equals(name)) return t;
        }
        throw new AssertionError("no type " + name);
    }

    static JsonNode gateOf(JsonNode gates, String name) {
        for (JsonNode g : gates) {
            if (g.has("gate") && g.get("gate").asString().equals(name)) return g;
        }
        throw new AssertionError("no gate " + name);
    }
}
