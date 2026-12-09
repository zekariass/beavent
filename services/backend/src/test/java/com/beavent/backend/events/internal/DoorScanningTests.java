package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport.Person;
import com.beavent.backend.TestAddresses;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * The offline manifest and scanning (plan 7.2 and 7.3): a signed manifest of the device's tickets that grows by changes,
 * and the server's judgement of every scan, online or synced from offline.
 */
class DoorScanningTests extends EventSalesTestSupport {

    // --- helpers ----------------------------------------------------------------------------------------------

    record Ticket(String id, String serial, String qr, String hash) {}

    record Gate(String credential, String deviceId) {}

    /** Each test pairs from its own address, so the per-address limit of one does not reach another. */
    final String ip = TestAddresses.next();

    static String sha256(String text) throws Exception {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    Live live(String title) throws Exception {
        return live(title, false, List.of(type("General", "FREE", 0, 500), admitting("Big table", 100)));
    }

    Map<String, Object> admitting(String name, int admissions) {
        Map<String, Object> body = type(name, "FREE", 0, 5);
        body.put("admissionsPerUnit", admissions);
        return body;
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

    Call device(MockHttpServletRequestBuilder request, Object body, String credential) throws Exception {
        return call(request.header("Authorization", "Device " + credential), body, null);
    }

    Gate gate(Live live, String name, UUID occurrenceId, boolean offline) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("offlineEnabled", offline);
        if (occurrenceId != null) body.put("occurrenceId", occurrenceId.toString());
        Call registered = call(post(path(live.salon(), "/" + live.eventId() + "/devices")), body, owner(live));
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

    static String owner(Live live) {
        return live.salon().owner().token();
    }

    Call manifest(Gate gate, String query) throws Exception {
        return device(get("/v1/door/manifest" + query), null, gate.credential());
    }

    Call scans(Gate gate, List<Map<String, Object>> scans) throws Exception {
        return device(post("/v1/door/scans"), Map.of("scans", scans), gate.credential());
    }

    Map<String, Object> scan(Ticket t, String direction, Instant at, boolean offline) {
        Map<String, Object> s = new HashMap<>();
        s.put("clientScanId", UUID.randomUUID().toString());
        s.put("credentialHash", t.hash());
        s.put("scannedAt", at.toString());
        s.put("direction", direction);
        s.put("offline", offline);
        return s;
    }

    Map<String, Object> scanQr(Ticket t, String direction) {
        Map<String, Object> s = scan(t, direction, Instant.now(), false);
        s.remove("credentialHash");
        s.put("qr", t.qr());
        return s;
    }

    JsonNode one(Call c) {
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body().get("results").get(0);
    }

    JsonNode scanOne(Gate gate, Map<String, Object> scan) throws Exception {
        return one(scans(gate, List.of(scan)));
    }

    static PublicKey publicKey(String rawBase64) throws Exception {
        byte[] prefix = HexFormat.of().parseHex("302a300506032b6570032100");
        byte[] raw = Base64.getDecoder().decode(rawBase64);
        byte[] der = new byte[prefix.length + raw.length];
        System.arraycopy(prefix, 0, der, 0, prefix.length);
        System.arraycopy(raw, 0, der, prefix.length, raw.length);
        return KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(der));
    }

    /**
     * What a device does with a manifest: recompute the digest of the lines it was sent, rebuild the signed header and
     * check the signature with the public key it holds.
     */
    static boolean verifies(JsonNode m, PublicKey key) throws Exception {
        StringBuilder lines = new StringBuilder();
        for (JsonNode o : m.get("occurrences")) {
            lines.append("O|%s|%s|%s|%s|%s|%s\n"
                    .formatted(
                            o.get("id").asString(),
                            o.get("startsAt").asString(),
                            o.get("endsAt").asString(),
                            o.has("doorsOpenAt") && !o.get("doorsOpenAt").isNull()
                                    ? o.get("doorsOpenAt").asString()
                                    : "*",
                            o.get("allowReentry").asBoolean(),
                            o.get("status").asString()));
        }
        for (JsonNode e : m.get("entries")) {
            lines.append("T|%s|%s|%s|%s|%s|%d|%d\n"
                    .formatted(
                            e.get("ticketId").asString(),
                            e.get("hash").asString(),
                            e.get("serial").asString(),
                            e.get("status").asString(),
                            e.has("occurrenceId") && !e.get("occurrenceId").isNull()
                                    ? e.get("occurrenceId").asString()
                                    : "*",
                            e.get("credentialVersion").asInt(),
                            e.get("seq").asLong()));
        }
        String digest = sha256(lines.toString());
        if (!digest.equals(m.get("digest").asString())) return false;
        String header = String.join(
                "\n",
                m.get("format").asString(),
                "key=" + m.get("keyId").asString(),
                "device=" + m.get("deviceId").asString(),
                "event=" + m.get("eventId").asString(),
                "occurrence="
                        + (m.has("occurrenceId") && !m.get("occurrenceId").isNull()
                                ? m.get("occurrenceId").asString()
                                : "*"),
                "since=" + m.get("since").asLong(),
                "version=" + m.get("version").asLong(),
                "full=" + m.get("full").asBoolean(),
                "more=" + m.get("hasMore").asBoolean(),
                "generated=" + m.get("generatedAt").asString(),
                "digest=" + digest);
        Signature signature = Signature.getInstance("Ed25519");
        signature.initVerify(key);
        signature.update(header.getBytes(StandardCharsets.UTF_8));
        return signature.verify(Base64.getDecoder().decode(m.get("signature").asString()));
    }

    JsonNode entry(JsonNode manifest, String ticketId) {
        for (JsonNode e : manifest.get("entries")) {
            if (e.get("ticketId").asString().equals(ticketId)) return e;
        }
        return null;
    }

    PublicKey keyOf(Gate gate) throws Exception {
        Call key = device(get("/v1/door/manifest/key"), null, gate.credential());
        assertThat(key.status()).as(key.raw()).isEqualTo(200);
        assertThat(key.text("algorithm")).isEqualTo("Ed25519");
        return publicKey(key.text("publicKey"));
    }

    // --- 7.2 --------------------------------------------------------------------------------------------------

    @Test
    void theManifestIsSignedWholeFirstThenOnlyChangesAndKeepsTakenBackTickets() throws Exception {
        Live live = live("Manifest Night");
        List<Ticket> first = issue(live, "General", 3);
        Gate gate = gate(live, "Gate 1", null, true);
        PublicKey key = keyOf(gate);

        Call whole = manifest(gate, "");
        assertThat(whole.status()).as(whole.raw()).isEqualTo(200);
        JsonNode m = whole.body();
        assertThat(m.get("full").asBoolean()).isTrue();
        assertThat(m.get("hasMore").asBoolean()).isFalse();
        assertThat(m.get("entries")).hasSize(3);
        assertThat(m.get("version").asLong()).isEqualTo(3);
        assertThat(m.get("occurrences")).hasSize(1);
        assertThat(m.get("deviceId").asString()).isEqualTo(gate.deviceId());
        // Hashes and serials only: no QR text, no name, in the whole answer.
        for (Ticket t : first) {
            JsonNode e = entry(m, t.id());
            assertThat(e.get("hash").asString()).isEqualTo(t.hash());
            assertThat(e.get("serial").asString()).isEqualTo(t.serial());
            assertThat(e.get("status").asString()).isEqualTo("VALID");
            assertThat(whole.raw()).doesNotContain(t.qr());
        }
        assertThat(whole.raw()).doesNotContain("holderName");
        assertThat(verifies(m, key))
                .as("the signature checks with the published key")
                .isTrue();
        assertThat(m.get("keyId").asString())
                .isEqualTo(call(
                                get("/v1/door/manifest/key").header("Authorization", "Device " + gate.credential()),
                                null,
                                null)
                        .text("keyId"));

        // A change in the signed text, or in an entry, is noticed.
        ((tools.jackson.databind.node.ObjectNode) m.get("entries").get(0)).put("status", "VOID");
        assertThat(verifies(m, key)).isFalse();
        JsonNode again = manifest(gate, "").body();
        ((tools.jackson.databind.node.ObjectNode) again).put("version", 99);
        assertThat(verifies(again, key)).isFalse();

        // Only what changed since the version the device holds: new tickets, then a ticket taken back.
        long version = whole.body().get("version").asLong();
        List<Ticket> second = issue(live, "General", 2);
        JsonNode delta = manifest(gate, "?since=" + version).body();
        assertThat(delta.get("full").asBoolean()).isFalse();
        assertThat(delta.get("since").asLong()).isEqualTo(version);
        assertThat(delta.get("entries")).hasSize(2);
        assertThat(entry(delta, second.get(0).id())).isNotNull();
        assertThat(entry(delta, first.get(0).id())).isNull();
        assertThat(delta.get("version").asLong()).isEqualTo(version + 2);
        assertThat(verifies(delta, key)).isTrue();

        version = delta.get("version").asLong();
        assertThat(manifest(gate, "?since=" + version).body().get("entries")).isEmpty();
        system.execute(
                "UPDATE events.tickets SET status = 'REFUNDED', voided_at = now(), void_reason = 'test' WHERE id = ?::uuid",
                first.get(1).id());
        JsonNode voided = manifest(gate, "?since=" + version).body();
        assertThat(voided.get("entries")).hasSize(1);
        assertThat(voided.get("entries").get(0).get("ticketId").asString())
                .isEqualTo(first.get(1).id());
        assertThat(voided.get("entries").get(0).get("status").asString()).isEqualTo("REFUNDED");
        assertThat(verifies(voided, key)).isTrue();
        // The whole manifest keeps the taken-back ticket too, so the device rejects it as taken back, not as unknown.
        JsonNode all = manifest(gate, "").body();
        assertThat(all.get("entries")).hasSize(5);
        assertThat(entry(all, first.get(1).id()).get("status").asString()).isEqualTo("REFUNDED");

        // A version from the future (a restored server, a wrong phone) means start again.
        JsonNode ahead = manifest(gate, "?since=100000").body();
        assertThat(ahead.get("full").asBoolean()).isTrue();
        assertThat(ahead.get("entries")).hasSize(5);
        assertThat(ahead.get("version").asLong()).isEqualTo(6);
        assertThat(verifies(ahead, key)).isTrue();

        // The server remembers what it gave.
        assertThat(count("SELECT manifest_version FROM events.checkin_devices WHERE id = ?::uuid", gate.deviceId()))
                .as("five tickets, one of them changed once more")
                .isEqualTo(6);
        assertThat(system.resultQuery(
                                "SELECT last_sync_at IS NOT NULL FROM events.checkin_devices WHERE id = ?::uuid",
                                gate.deviceId())
                        .fetchOne(0, Boolean.class))
                .isTrue();
    }

    @Test
    void aLongManifestComesInPagesAndADateDeviceListsItsOwnDateOnly() throws Exception {
        Live live = live("Paged Night");
        // Two tables of 100: 200 tickets, so the smallest page of 100 is cut short.
        assertThat(place(live, typeId(live, "Big table"), 2, newPerson().token())
                        .status())
                .isEqualTo(201);
        assertThat(count("SELECT count(*) FROM events.tickets WHERE event_id = ?::uuid", live.eventId()))
                .isEqualTo(200);
        Gate gate = gate(live, "Gate wide", null, true);
        PublicKey key = keyOf(gate);

        JsonNode page1 = manifest(gate, "?limit=100").body();
        assertThat(page1.get("entries")).hasSize(100);
        assertThat(page1.get("hasMore").asBoolean()).isTrue();
        assertThat(page1.get("full").asBoolean()).isTrue();
        assertThat(verifies(page1, key)).isTrue();
        JsonNode page2 = manifest(
                        gate, "?limit=100&since=" + page1.get("version").asLong())
                .body();
        assertThat(page2.get("entries")).hasSize(100);
        assertThat(page2.get("hasMore").asBoolean()).isFalse();
        assertThat(page2.get("full").asBoolean()).isFalse();
        assertThat(page2.get("version").asLong()).isEqualTo(200);
        assertThat(verifies(page2, key)).isTrue();
        assertThat(page1.get("entries").get(99).get("seq").asLong() + 1)
                .isEqualTo(page2.get("entries").get(0).get("seq").asLong());

        // A second date: a device of the first date does not list tickets of the second, one of the whole event does.
        UUID second = UUID.randomUUID();
        system.execute(
                "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone)"
                        + " SELECT ?, org_id, event_id, starts_at + interval '1 day', ends_at + interval '1 day', timezone"
                        + " FROM events.occurrences WHERE id = ?",
                second,
                live.occurrenceId());
        system.execute(
                "UPDATE events.tickets SET occurrence_id = ? WHERE id IN (SELECT id FROM events.tickets"
                        + " WHERE event_id = ?::uuid ORDER BY manifest_seq LIMIT 7)",
                second,
                live.eventId());
        Gate dated = gate(live, "Gate day one", live.occurrenceId(), true);
        JsonNode mine = manifest(dated, "?limit=1000").body();
        assertThat(mine.get("entries")).hasSize(193);
        assertThat(mine.get("occurrences")).hasSize(1);
        assertThat(mine.get("occurrenceId").asString())
                .isEqualTo(live.occurrenceId().toString());
        assertThat(verifies(mine, keyOf(dated))).isTrue();
        JsonNode wide = manifest(gate, "?limit=1000").body();
        assertThat(wide.get("entries")).hasSize(200);
        assertThat(wide.get("occurrences")).hasSize(2);
    }

    @Test
    void theSigningKeyIsFromTheEnvironmentsSecretsAndStaysTheSame() {
        String secrets = Base64.getEncoder().encodeToString(new byte[32]);
        String other = Base64.getEncoder().encodeToString("0123456789abcdef0123456789abcdef".getBytes());
        ManifestSigner a = new ManifestSigner(secrets, "");
        ManifestSigner b = new ManifestSigner(secrets, "");
        ManifestSigner c = new ManifestSigner(other, "");
        assertThat(a.publicKeyBase64()).isEqualTo(b.publicKeyBase64()).isNotEqualTo(c.publicKeyBase64());
        assertThat(a.keyId()).isEqualTo(b.keyId()).hasSize(16);
        // A key of its own can be named, and then does not depend on the sealing key.
        String seed = Base64.getEncoder().encodeToString("abcdefghijklmnopqrstuvwxyz012345".getBytes());
        assertThat(new ManifestSigner(secrets, seed).publicKeyBase64())
                .isEqualTo(new ManifestSigner(other, seed).publicKeyBase64())
                .isNotEqualTo(a.publicKeyBase64());
        // The same input signs to the same text (Ed25519 is deterministic), and a wrong seed size is refused.
        assertThat(a.sign("x")).isEqualTo(b.sign("x"));
        org.junit.jupiter.api.Assertions.assertThrows(
                IllegalStateException.class,
                () -> new ManifestSigner(secrets, Base64.getEncoder().encodeToString(new byte[8])));
    }

    @Test
    void aRevokedExpiredOrNotOfflineDeviceGetsNothing() throws Exception {
        Live live = live("Closed Gates");
        issue(live, "General", 1);
        Gate revoked = gate(live, "Revoked", null, true);
        Gate expired = gate(live, "Expired", null, true);
        Gate online = gate(live, "Online only", null, false);

        assertThat(manifest(revoked, "").status()).isEqualTo(200);
        assertThat(call(
                                post(path(
                                        live.salon(),
                                        "/" + live.eventId() + "/devices/" + revoked.deviceId() + "/revoke")),
                                Map.of(),
                                owner(live))
                        .status())
                .isEqualTo(200);
        assertThat(manifest(revoked, "").status()).isEqualTo(401);
        assertThat(scans(revoked, List.of(scanQr(new Ticket("x", "x", "BV1.x", "x"), "IN")))
                        .status())
                .isEqualTo(401);

        system.execute(
                "UPDATE events.checkin_devices SET credential_expires_at = now() - interval '1 minute' WHERE id = ?::uuid",
                expired.deviceId());
        assertThat(manifest(expired, "").status()).isEqualTo(401);
        assertThat(scans(expired, List.of(scanQr(new Ticket("x", "x", "BV1.x", "x"), "IN")))
                        .status())
                .isEqualTo(401);
        assertThat(device(get("/v1/door/manifest/key"), null, expired.credential())
                        .status())
                .isEqualTo(401);

        // A device that is not set up for offline use is refused a manifest, but scans online.
        assertThat(manifest(online, "").status()).isEqualTo(403);
        open(live);
        Ticket t = issue(live, "General", 1).get(0);
        assertThat(scanOne(online, scanQr(t, "IN")).get("result").asString()).isEqualTo("ADMITTED");

        // No credential, a person's token and a made-up credential.
        assertThat(callInvalid(get("/v1/door/manifest"), null, null).status()).isEqualTo(401);
        assertThat(call(get("/v1/door/manifest"), null, owner(live)).status()).isEqualTo(401);
        assertThat(device(get("/v1/door/manifest"), null, "bvd_nonsense").status())
                .isEqualTo(401);
    }

    // --- 7.3 --------------------------------------------------------------------------------------------------

    @Test
    void theServerJudgesEveryScanAndKeepsWhoIsInside() throws Exception {
        Live live = live("Door Night");
        open(live);
        List<Ticket> tickets = issue(live, "General", 6);
        Gate gate = gate(live, "Gate 1", null, true);
        Ticket t = tickets.get(0);

        // First entry; the same ticket again is a duplicate.
        JsonNode in = scanOne(gate, scanQr(t, "IN"));
        assertThat(in.get("result").asString()).isEqualTo("ADMITTED");
        assertThat(in.get("replay").asBoolean()).isFalse();
        assertThat(in.get("entryCount").asInt()).isEqualTo(1);
        assertThat(in.get("ticket").get("serial").asString()).isEqualTo(t.serial());
        assertThat(in.get("ticket").get("ticketType").get("en").asString()).isEqualTo("General");
        assertThat(in.toString()).doesNotContain(t.qr());
        assertThat(scanOne(gate, scanQr(t, "IN")).get("result").asString()).isEqualTo("ALREADY_INSIDE");

        // Leaving, then coming back: refused while the date does not allow re-entry, allowed when it does.
        assertThat(scanOne(gate, scanQr(t, "OUT")).get("result").asString()).isEqualTo("EXITED");
        JsonNode back = scanOne(gate, scanQr(t, "IN"));
        assertThat(back.get("result").asString()).isEqualTo("ALREADY_INSIDE");
        assertThat(back.get("detail").asString()).isEqualTo("REENTRY_NOT_ALLOWED");
        system.execute("UPDATE events.occurrences SET allow_reentry = true WHERE id = ?", live.occurrenceId());
        JsonNode again = scanOne(gate, scanQr(t, "IN"));
        assertThat(again.get("result").asString()).isEqualTo("READMITTED");
        assertThat(again.get("entryCount").asInt()).isEqualTo(2);
        assertThat(system.resultQuery(
                                "SELECT state || ':' || entry_count FROM events.admissions WHERE ticket_id = ?::uuid",
                                t.id())
                        .fetchOne(0, String.class))
                .isEqualTo("INSIDE:2");

        // By hand, with the serial in whatever spelling a person types it.
        Ticket byHand = tickets.get(1);
        Map<String, Object> typed = scan(byHand, "IN", Instant.now(), false);
        typed.remove("credentialHash");
        typed.put("serial", byHand.serial().toLowerCase().replace("-", " "));
        JsonNode manual = scanOne(gate, typed);
        assertThat(manual.get("result").asString()).isEqualTo("ADMITTED");
        assertThat(system.resultQuery(
                                "SELECT lookup FROM events.scans WHERE id = ?::uuid",
                                manual.get("scanId").asString())
                        .fetchOne(0, String.class))
                .isEqualTo("SERIAL");

        // Unknown, not from this QR format, a taken-back ticket, and someone leaving who never came in.
        Map<String, Object> unknown = scan(t, "IN", Instant.now(), false);
        unknown.put("credentialHash", "0".repeat(64));
        JsonNode nope = scanOne(gate, unknown);
        assertThat(nope.get("result").asString()).isEqualTo("NOT_FOUND");
        assertThat(nope.has("ticket")).isFalse();
        Map<String, Object> junk = scanQr(t, "IN");
        junk.put("qr", "not-a-ticket");
        assertThat(scanOne(gate, junk).get("result").asString()).isEqualTo("NOT_FOUND");
        system.execute(
                "UPDATE events.tickets SET status = 'CANCELLED', voided_at = now() WHERE id = ?::uuid",
                tickets.get(2).id());
        JsonNode cancelled = scanOne(gate, scanQr(tickets.get(2), "IN"));
        assertThat(cancelled.get("result").asString()).isEqualTo("VOID");
        assertThat(cancelled.get("detail").asString()).isEqualTo("CANCELLED");
        JsonNode never = scanOne(gate, scanQr(tickets.get(3), "OUT"));
        assertThat(never.get("result").asString()).isEqualTo("CONFLICT");
        assertThat(never.get("detail").asString()).isEqualTo("EXIT_WITHOUT_ENTRY");
        assertThat(count(
                        "SELECT count(*) FROM events.scan_conflicts WHERE ticket_id = ?::uuid",
                        tickets.get(3).id()))
                .isZero();

        // Another organization's ticket is just unknown here.
        Live elsewhere = live("Other Night");
        Ticket foreign = issue(elsewhere, "General", 1).get(0);
        assertThat(scanOne(gate, scanQr(foreign, "IN")).get("result").asString())
                .isEqualTo("NOT_FOUND");

        // Sent out of order after being offline, a batch is judged in the order it happened and answered in the order
        // sent.
        Ticket late = tickets.get(4);
        Instant entered = Instant.now().minus(20, ChronoUnit.MINUTES);
        List<Map<String, Object>> batch =
                List.of(scan(late, "OUT", entered.plus(10, ChronoUnit.MINUTES), true), scan(late, "IN", entered, true));
        JsonNode results = scans(gate, batch).body().get("results");
        assertThat(results.get(0).get("result").asString()).isEqualTo("EXITED");
        assertThat(results.get(1).get("result").asString()).isEqualTo("ADMITTED");
        assertThat(results.get(0).get("clientScanId").asString())
                .isEqualTo(batch.get(0).get("clientScanId"));

        // A date that has not opened yet (the doors open two hours before the start by default).
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() + interval '1 day', ends_at = now() + interval '2 days'"
                        + " WHERE id = ?",
                live.occurrenceId());
        assertThat(scanOne(gate, scanQr(tickets.get(5), "IN")).get("result").asString())
                .isEqualTo("NOT_YET_OPEN");
        // An offline scan is judged at the time the device scanned, not when it arrived.
        assertThat(scanOne(gate, scan(tickets.get(5), "IN", Instant.now().minus(30, ChronoUnit.DAYS), true))
                        .get("result")
                        .asString())
                .isEqualTo("NOT_YET_OPEN");
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'"
                        + " WHERE id = ?",
                live.occurrenceId());
        JsonNode over = scanOne(gate, scanQr(tickets.get(5), "IN"));
        assertThat(over.get("result").asString()).isEqualTo("WRONG_OCCURRENCE");
        assertThat(over.get("detail").asString()).isEqualTo("DATE_OVER");
    }

    @Test
    void aTicketForAnotherDateIsTheWrongDate() throws Exception {
        Live live = live("Two Dates");
        open(live);
        List<Ticket> tickets = issue(live, "General", 3);
        UUID second = UUID.randomUUID();
        system.execute(
                "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone)"
                        + " SELECT ?, org_id, event_id, now() + interval '1 day', now() + interval '1 day 3 hours', timezone"
                        + " FROM events.occurrences WHERE id = ?",
                second,
                live.occurrenceId());
        system.execute(
                "UPDATE events.tickets SET occurrence_id = ? WHERE id = ?::uuid",
                second,
                tickets.get(0).id());

        Gate dayOne = gate(live, "Day one", live.occurrenceId(), true);
        JsonNode wrong = scanOne(dayOne, scanQr(tickets.get(0), "IN"));
        assertThat(wrong.get("result").asString()).isEqualTo("WRONG_OCCURRENCE");
        assertThat(scanOne(dayOne, scanQr(tickets.get(1), "IN")).get("result").asString())
                .isEqualTo("ADMITTED");

        // A device for the whole event says which date it works; without it the date that is open is taken.
        Gate wide = gate(live, "Whole event", null, true);
        Map<String, Object> named = scanQr(tickets.get(0), "IN");
        named.put("occurrenceId", live.occurrenceId().toString());
        assertThat(scanOne(wide, named).get("result").asString()).isEqualTo("WRONG_OCCURRENCE");
        assertThat(scanOne(wide, scanQr(tickets.get(2), "IN")).get("result").asString())
                .isEqualTo("ADMITTED");
        assertThat(scanOne(wide, scanQr(tickets.get(0), "IN")).get("result").asString())
                .as("the date that is open is day one, this ticket is for the next")
                .isEqualTo("WRONG_OCCURRENCE");
        // A date of another event is not a date of this one: nothing is recorded.
        Map<String, Object> strange = scanQr(tickets.get(0), "IN");
        strange.put("occurrenceId", UUID.randomUUID().toString());
        JsonNode refused = scanOne(wide, strange);
        assertThat(refused.get("error").asString()).isEqualTo("OCCURRENCE_UNKNOWN");
        assertThat(refused.has("result")).isFalse();
        assertThat(count(
                        "SELECT count(*) FROM events.scans WHERE client_scan_id = ?::uuid",
                        strange.get("clientScanId")))
                .isZero();
    }

    @Test
    void sendingTheSameScansAgainChangesNothing() throws Exception {
        Live live = live("Sync Night");
        open(live);
        List<Ticket> tickets = issue(live, "General", 3);
        Gate gate = gate(live, "Gate", null, true);
        Instant at = Instant.now().minus(10, ChronoUnit.MINUTES);
        List<Map<String, Object>> batch = List.of(
                scan(tickets.get(0), "IN", at, true),
                scan(tickets.get(1), "IN", at.plusSeconds(5), true),
                scan(tickets.get(0), "IN", at.plusSeconds(9), true));

        JsonNode first = scans(gate, batch).body().get("results");
        assertThat(first.get(0).get("result").asString()).isEqualTo("ADMITTED");
        assertThat(first.get(1).get("result").asString()).isEqualTo("ADMITTED");
        assertThat(first.get(2).get("result").asString()).isEqualTo("ALREADY_INSIDE");
        int recorded = count("SELECT count(*) FROM events.scans WHERE device_id = ?::uuid", gate.deviceId());
        assertThat(recorded).isEqualTo(3);

        // The phone did not hear the answer and sends all of it again, with one new scan.
        List<Map<String, Object>> retry = new ArrayList<>(batch);
        retry.add(scan(tickets.get(2), "IN", at.plusSeconds(20), true));
        JsonNode second = scans(gate, retry).body().get("results");
        for (int i = 0; i < 3; i++) {
            assertThat(second.get(i).get("replay").asBoolean()).isTrue();
            assertThat(second.get(i).get("result").asString())
                    .isEqualTo(first.get(i).get("result").asString());
            assertThat(second.get(i).get("scanId").asString())
                    .isEqualTo(first.get(i).get("scanId").asString());
        }
        assertThat(second.get(3).get("replay").asBoolean()).isFalse();
        assertThat(second.get(3).get("result").asString()).isEqualTo("ADMITTED");
        assertThat(count("SELECT count(*) FROM events.scans WHERE device_id = ?::uuid", gate.deviceId()))
                .isEqualTo(4);
        assertThat(count(
                        "SELECT count(*) FROM events.admissions WHERE ticket_id IN (?::uuid, ?::uuid, ?::uuid)",
                        tickets.get(0).id(),
                        tickets.get(1).id(),
                        tickets.get(2).id()))
                .isEqualTo(3);
        assertThat(count(
                        "SELECT entry_count FROM events.admissions WHERE ticket_id = ?::uuid",
                        tickets.get(0).id()))
                .isEqualTo(1);

        // Another device may use the same scan ids: they belong to the device.
        Gate other = gate(live, "Other gate", null, true);
        assertThat(scans(other, List.of(batch.get(1)))
                        .body()
                        .get("results")
                        .get(0)
                        .get("replay")
                        .asBoolean())
                .isFalse();
        // Bad requests: nothing to scan, a ticket named twice, the future.
        assertThat(callInvalid(
                                post("/v1/door/scans").header("Authorization", "Device " + gate.credential()),
                                Map.of("scans", List.of()),
                                null)
                        .status())
                .isEqualTo(400);
        Map<String, Object> twice = scan(tickets.get(0), "IN", at, true);
        twice.put("serial", tickets.get(0).serial());
        assertThat(scans(gate, List.of(twice)).status()).isEqualTo(400);
        assertThat(scans(gate, List.of(scan(tickets.get(0), "IN", Instant.now().plus(3, ChronoUnit.DAYS), true)))
                        .status())
                .isEqualTo(400);
    }

    @Test
    void twoOfflineDevicesThatAdmittedTheSameTicketAreFlaggedAndTheGuestStaysIn() throws Exception {
        Live live = live("Double Door");
        open(live);
        Ticket t = issue(live, "General", 1).get(0);
        Gate left = gate(live, "Left door", null, true);
        Gate right = gate(live, "Right door", null, true);

        // Neither could know about the other; each let the person in and said so.
        Map<String, Object> a = scan(t, "IN", Instant.now().minus(8, ChronoUnit.MINUTES), true);
        a.put("deviceResult", "ADMITTED");
        Map<String, Object> b = scan(t, "IN", Instant.now().minus(7, ChronoUnit.MINUTES), true);
        b.put("deviceResult", "ADMITTED");

        assertThat(scanOne(left, a).get("result").asString()).isEqualTo("ADMITTED");
        JsonNode flagged = scanOne(right, b);
        assertThat(flagged.get("result").asString()).isEqualTo("CONFLICT");
        assertThat(flagged.get("detail").asString()).isEqualTo("OFFLINE_DOUBLE_ADMISSION");
        assertThat(system.resultQuery(
                                "SELECT state || ':' || entry_count FROM events.admissions WHERE ticket_id = ?::uuid",
                                t.id())
                        .fetchOne(0, String.class))
                .as("the person stays inside, once")
                .isEqualTo("INSIDE:1");
        assertThat(count("SELECT count(*) FROM events.scans WHERE ticket_id = ?::uuid", t.id()))
                .isEqualTo(2);
        var conflict = system.resultQuery(
                        "SELECT first_scan_id::text AS f, second_scan_id::text AS s FROM events.scan_conflicts WHERE ticket_id = ?::uuid",
                        t.id())
                .fetchOne();
        assertThat(conflict.get("f", String.class)).isNotNull();
        assertThat(conflict.get("s", String.class))
                .isEqualTo(flagged.get("scanId").asString());

        // Syncing again adds no second flag.
        assertThat(scanOne(right, b).get("replay").asBoolean()).isTrue();
        assertThat(count("SELECT count(*) FROM events.scan_conflicts WHERE ticket_id = ?::uuid", t.id()))
                .isEqualTo(1);

        // A device that knew (it scanned the person in before and says "already inside") is a plain duplicate.
        Map<String, Object> known = scan(t, "IN", Instant.now().minus(5, ChronoUnit.MINUTES), true);
        known.put("deviceResult", "ALREADY_INSIDE");
        assertThat(scanOne(right, known).get("result").asString()).isEqualTo("ALREADY_INSIDE");

        // The door manager sees the pair, with the devices and when each scanned.
        Call listed = call(get(path(live.salon(), "/" + live.eventId() + "/door/conflicts")), null, owner(live));
        assertThat(listed.status()).as(listed.raw()).isEqualTo(200);
        JsonNode items = listed.body().get("items");
        assertThat(items).hasSize(1);
        assertThat(items.get(0).get("serial").asString()).isEqualTo(t.serial());
        assertThat(items.get(0).get("first").get("deviceName").asString()).isEqualTo("Left door");
        assertThat(items.get(0).get("second").get("deviceName").asString()).isEqualTo("Right door");
        assertThat(items.get(0).get("second").get("scanId").asString())
                .isEqualTo(flagged.get("scanId").asString());
    }

    @Test
    void doorStaffFindTicketsByNamePhoneOrSerialWithinTheirRights() throws Exception {
        Live live = live("Lookup Night");
        open(live);
        List<Ticket> tickets = issue(live, "General", 3);
        system.execute(
                "UPDATE events.tickets SET holder_name = 'Abebe Kebede', holder_phone_e164 = '+251911223344'"
                        + " WHERE id = ?::uuid",
                tickets.get(0).id());
        system.execute(
                "UPDATE events.tickets SET holder_name = 'Tigist Haile', holder_phone_e164 = '+251922334455'"
                        + " WHERE id = ?::uuid",
                tickets.get(1).id());
        UUID second = UUID.randomUUID();
        system.execute(
                "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone)"
                        + " SELECT ?, org_id, event_id, now() + interval '1 day', now() + interval '1 day 3 hours', timezone"
                        + " FROM events.occurrences WHERE id = ?",
                second,
                live.occurrenceId());
        system.execute(
                "UPDATE events.tickets SET occurrence_id = ?, holder_name = 'Abebe Girma' WHERE id = ?::uuid",
                second,
                tickets.get(2).id());
        Gate gate = gate(live, "Gate", null, true);
        scanOne(gate, scanQr(tickets.get(0), "IN"));

        String base = "/" + live.eventId() + "/door/tickets?q=";
        Call byName = call(get(path(live.salon(), base + "kebe")), null, owner(live));
        assertThat(byName.status()).as(byName.raw()).isEqualTo(200);
        assertThat(byName.body().get("items")).hasSize(1);
        JsonNode hit = byName.body().get("items").get(0);
        assertThat(hit.get("ticketId").asString()).isEqualTo(tickets.get(0).id());
        assertThat(hit.get("serial").asString()).isEqualTo(tickets.get(0).serial());
        assertThat(hit.get("holderName").asString()).isEqualTo("Abebe Kebede");
        assertThat(hit.get("admission").asString()).isEqualTo("INSIDE");
        assertThat(hit.get("entryCount").asInt()).isEqualTo(1);
        assertThat(hit.get("ticketType").get("en").asString()).isEqualTo("General");
        // The phone is only hinted at, and no email is given.
        assertThat(hit.get("phoneHint").asString()).endsWith("344");
        assertThat(byName.raw()).doesNotContain("911223344").doesNotContain("Email");
        assertThat(call(get(path(live.salon(), base + "ABEBE")), null, owner(live))
                        .body()
                        .get("items"))
                .hasSize(2);

        // By the end of the phone number, in the local spelling too, and by serial in any spelling.
        for (String phone : List.of("911223344", "0911223344", "251911223344", "223344")) {
            Call c = call(get(path(live.salon(), base + phone)), null, owner(live));
            assertThat(c.body().get("items")).as(phone).hasSize(1);
            assertThat(c.body().get("items").get(0).get("ticketId").asString())
                    .isEqualTo(tickets.get(0).id());
        }
        String typed = tickets.get(1).serial().toLowerCase().replace("-", "");
        Call bySerial = call(get(path(live.salon(), base + typed)), null, owner(live));
        assertThat(bySerial.body().get("items")).hasSize(1);
        assertThat(bySerial.body().get("items").get(0).get("holderName").asString())
                .isEqualTo("Tigist Haile");
        assertThat(bySerial.body().get("items").get(0).get("admission").asString())
                .isEqualTo("NONE");
        // Too little to search by, and nothing found.
        assertThat(call(get(path(live.salon(), base + "a")), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();
        assertThat(call(get(path(live.salon(), base + "123")), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();
        assertThat(call(get(path(live.salon(), base + "Zzzzz")), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();
        // A wildcard is text, not a pattern.
        assertThat(call(get(path(live.salon(), base + "%25%25")), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();

        // Rights: the desk and a person with no assignment have none; check-in staff of the organization may; a person
        // assigned to one date sees that date's tickets only; another organization sees nothing.
        Person desk = newMember(live.salon(), "RECEPTIONIST");
        Person unassigned = newMember(live.salon(), "EVENT_STAFF");
        Person checkIn = newMember(live.salon(), "CHECK_IN_STAFF");
        Person dateOne = newMember(live.salon(), "EVENT_STAFF");
        Person dateTwo = newMember(live.salon(), "EVENT_STAFF");
        assertThat(call(get(path(live.salon(), base + "abebe")), null, desk.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(live.salon(), base + "abebe")), null, unassigned.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(live.salon(), "/" + live.eventId() + "/door/conflicts")), null, desk.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(live.salon(), base + "abebe")), null, checkIn.token())
                        .body()
                        .get("items"))
                .hasSize(2);
        assignDate(live, dateOne, live.occurrenceId());
        assignDate(live, dateTwo, second);
        JsonNode day1 = call(get(path(live.salon(), base + "abebe")), null, dateOne.token())
                .body()
                .get("items");
        assertThat(day1).hasSize(1);
        assertThat(day1.get(0).get("ticketId").asString())
                .isEqualTo(tickets.get(0).id());
        JsonNode day2 = call(get(path(live.salon(), base + "abebe")), null, dateTwo.token())
                .body()
                .get("items");
        assertThat(day2).hasSize(1);
        assertThat(day2.get(0).get("ticketId").asString())
                .isEqualTo(tickets.get(2).id());
        assertThat(call(get(path(live.salon(), "/" + live.eventId() + "/door/conflicts")), null, dateOne.token())
                        .status())
                .isEqualTo(200);

        Live other = live("Elsewhere Night");
        assertThat(call(
                                get(other.salon().path("/events/" + live.eventId() + "/door/tickets?q=abebe")),
                                null,
                                owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                get(live.salon().path("/events/" + live.eventId() + "/door/tickets?q=abebe")),
                                null,
                                owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(get(path(live.salon(), base + "abebe")), null, null).status())
                .isEqualTo(401);
        // A device is not a person.
        assertThat(device(get(path(live.salon(), base + "abebe")), null, gate.credential())
                        .status())
                .isEqualTo(401);
    }

    void assignDate(Live live, Person person, UUID occurrenceId) throws Exception {
        String memberId = null;
        for (JsonNode m : call(get(live.salon().path("/members")), null, owner(live))
                .body()
                .get("items")) {
            if (person.phone().equals(m.path("phone").asString(null)))
                memberId = m.get("id").asString();
        }
        assertThat(memberId).isNotNull();
        Call assigned = call(
                post(path(live.salon(), "/" + live.eventId() + "/staff")),
                Map.of("memberId", memberId, "role", "CHECK_IN", "occurrenceId", occurrenceId.toString()),
                owner(live));
        assertThat(assigned.status()).as(assigned.raw()).isEqualTo(201);
    }

    /** Two offline devices each let the ticket in: the second scan is the conflict. */
    private void doubleEntry(Gate left, Gate right, Ticket t, int minutesAgo) throws Exception {
        Map<String, Object> a = scan(t, "IN", Instant.now().minus(minutesAgo + 1, ChronoUnit.MINUTES), true);
        a.put("deviceResult", "ADMITTED");
        Map<String, Object> b = scan(t, "IN", Instant.now().minus(minutesAgo, ChronoUnit.MINUTES), true);
        b.put("deviceResult", "ADMITTED");
        assertThat(scanOne(left, a).get("result").asString()).isEqualTo("ADMITTED");
        assertThat(scanOne(right, b).get("result").asString()).isEqualTo("CONFLICT");
    }

    @Test
    void aDoubleEntryIsDecidedOnceByADoorManagerAndNothingElseChanges() throws Exception {
        Live live = live("Decided Door");
        open(live);
        List<Ticket> tickets = issue(live, "General", 2);
        Gate left = gate(live, "Left door", null, true);
        Gate right = gate(live, "Right door", null, true);
        doubleEntry(left, right, tickets.get(0), 8);
        String conflicts = "/" + live.eventId() + "/door/conflicts";
        JsonNode listed = call(get(path(live.salon(), conflicts)), null, owner(live))
                .body()
                .get("items");
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).has("resolution")).isFalse();
        String id = listed.get(0).get("id").asString();
        String resolve = conflicts + "/" + id + "/resolve";
        Map<String, Object> first = Map.of("decision", "FIRST_STANDS", "note", "The left door saw the holder's face.");

        // Scanners see the list but do not decide: that is the door manager's.
        Person checkIn = newMember(live.salon(), "CHECK_IN_STAFF");
        assertThat(call(get(path(live.salon(), conflicts)), null, checkIn.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(post(path(live.salon(), resolve)), first, checkIn.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(post(path(live.salon(), resolve)), first, null).status())
                .isEqualTo(401);
        // Another organization finds nothing; an unknown double entry is not found.
        Live other = live("Elsewhere Door");
        assertThat(call(
                                post(other.salon()
                                        .path("/events/" + live.eventId() + "/door/conflicts/" + id + "/resolve")),
                                first,
                                owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(post(path(live.salon(), conflicts + "/" + UUID.randomUUID() + "/resolve")), first, owner(live))
                        .status())
                .isEqualTo(404);
        // A decision needs one of the two answers and a reason.
        assertThat(callInvalid(
                                post(path(live.salon(), resolve)),
                                Map.of("decision", "BOTH", "note", "Why not"),
                                owner(live))
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post(path(live.salon(), resolve)),
                                Map.of("decision", "FIRST_STANDS", "note", "x"),
                                owner(live))
                        .status())
                .isEqualTo(400);

        // The owner decides; the answer names who and why.
        Call decided = call(post(path(live.salon(), resolve)), first, owner(live));
        assertThat(decided.status()).as(decided.raw()).isEqualTo(200);
        JsonNode resolution = decided.body().get("resolution");
        assertThat(resolution.get("decision").asString()).isEqualTo("FIRST_STANDS");
        assertThat(resolution.get("note").asString()).isEqualTo("The left door saw the holder's face.");
        assertThat(resolution.get("resolvedByName").asString()).isNotBlank();
        // The same decision again is answered with the first (nothing is written twice); the other one is refused.
        Call again = call(post(path(live.salon(), resolve)), first, owner(live));
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.body().get("resolution").get("resolvedAt").asString())
                .isEqualTo(resolution.get("resolvedAt").asString());
        assertThat(call(
                                post(path(live.salon(), resolve)),
                                Map.of("decision", "SECOND_STANDS", "note", "Changed my mind."),
                                owner(live))
                        .status())
                .isEqualTo(409);
        assertThat(count("SELECT count(*) FROM events.scan_conflict_resolutions WHERE conflict_id = ?::uuid", id))
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM platform.audit_log WHERE org_id = ?::uuid AND action = 'door.conflict_resolved'",
                        live.salon().id().toString()))
                .isEqualTo(1);

        // It is a record only: the person is still inside once, both scans are kept, the ticket is still good.
        assertThat(system.resultQuery(
                                "SELECT state || ':' || entry_count FROM events.admissions WHERE ticket_id = ?::uuid",
                                tickets.get(0).id())
                        .fetchOne(0, String.class))
                .isEqualTo("INSIDE:1");
        assertThat(count(
                        "SELECT count(*) FROM events.scans WHERE ticket_id = ?::uuid",
                        tickets.get(0).id()))
                .isEqualTo(2);
        assertThat(system.resultQuery(
                                "SELECT status FROM events.tickets WHERE id = ?::uuid",
                                tickets.get(0).id())
                        .fetchOne(0, String.class))
                .isEqualTo("VALID");

        // Open and resolved can be listed apart; a decision cannot be rewritten or removed.
        assertThat(call(get(path(live.salon(), conflicts + "?state=OPEN")), null, owner(live))
                        .body()
                        .get("items"))
                .isEmpty();
        JsonNode done = call(get(path(live.salon(), conflicts + "?state=RESOLVED")), null, owner(live))
                .body()
                .get("items");
        assertThat(done).hasSize(1);
        assertThat(done.get(0).get("resolution").get("decision").asString()).isEqualTo("FIRST_STANDS");
        assertThat(callInvalid(get(path(live.salon(), conflicts + "?state=ALL")), null, owner(live))
                        .status())
                .isEqualTo(400);
        assertThatThrownBy(() -> system.execute(
                        "UPDATE events.scan_conflict_resolutions SET decision = 'SECOND_STANDS' WHERE conflict_id = ?::uuid",
                        id))
                .hasMessageContaining("");

        // A second double entry: a manager assigned to this date only may decide it; the second answer is the other
        // one.
        doubleEntry(left, right, tickets.get(1), 5);
        Person dateManager = newMember(live.salon(), "EVENT_STAFF");
        assignRole(live, dateManager, "EVENT_MANAGER", live.occurrenceId());
        JsonNode open = call(get(path(live.salon(), conflicts + "?state=OPEN")), null, dateManager.token())
                .body()
                .get("items");
        assertThat(open).hasSize(1);
        Call byManager = call(
                post(path(live.salon(), conflicts + "/" + open.get(0).get("id").asString() + "/resolve")),
                Map.of("decision", "SECOND_STANDS", "note", "The right door checked the ID."),
                dateManager.token());
        assertThat(byManager.status()).as(byManager.raw()).isEqualTo(200);
        assertThat(byManager.body().get("resolution").get("decision").asString())
                .isEqualTo("SECOND_STANDS");
    }

    void assignRole(Live live, Person person, String role, UUID occurrenceId) throws Exception {
        String memberId = null;
        for (JsonNode m : call(get(live.salon().path("/members")), null, owner(live))
                .body()
                .get("items")) {
            if (person.phone().equals(m.path("phone").asString(null)))
                memberId = m.get("id").asString();
        }
        assertThat(memberId).isNotNull();
        Call assigned = call(
                post(path(live.salon(), "/" + live.eventId() + "/staff")),
                Map.of("memberId", memberId, "role", role, "occurrenceId", occurrenceId.toString()),
                owner(live));
        assertThat(assigned.status()).as(assigned.raw()).isEqualTo(201);
    }

    // --- who entered, at which gate (owner decision, 9 Dec 2026) -------------------------------------------------

    /** A gate set up the way a phone is: registered with the given fields, then paired with the given fields. */
    Gate gateWho(Live live, String name, Map<String, Object> register, Map<String, Object> pair) throws Exception {
        Map<String, Object> body = new HashMap<>(register);
        body.put("name", name);
        body.put("offlineEnabled", true);
        Call registered = call(post(path(live.salon(), "/" + live.eventId() + "/devices")), body, owner(live));
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        Map<String, Object> pairing = new HashMap<>(pair);
        pairing.put("code", registered.text("pairingCode"));
        pairing.put("installationId", "installation-" + UUID.randomUUID());
        pairing.put("platform", "ANDROID");
        Call paired = call(
                post("/v1/door/pair").with(r -> {
                    r.setRemoteAddr(ip);
                    return r;
                }),
                pairing,
                null);
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);
        return new Gate(
                paired.text("credential"),
                registered.body().get("device").get("id").asString());
    }

    static boolean absent(JsonNode node) {
        return node == null || node.isMissingNode() || node.isNull();
    }

    @Test
    void aDuplicateAnswerSaysWhenWhereAndByWhomTheTicketFirstCameIn() throws Exception {
        Live live = live("Who Entered");
        open(live);
        List<Ticket> tickets = issue(live, "General", 3);
        String ownerPhone = live.salon().owner().phone();
        // The staff name is a given name and an initial; the registering person's contact details never appear.
        system.execute(
                "INSERT INTO iam.user_profiles (user_id, first_name, last_name, display_name)"
                        + " SELECT id, 'Sara', 'Mekonnen', 'Sara Mekonnen' FROM iam.users WHERE phone_e164 = ?"
                        + " ON CONFLICT (user_id) DO UPDATE SET first_name = 'Sara', last_name = 'Mekonnen'",
                ownerPhone);
        Gate north = gateWho(live, "Phone 1", Map.of("gateName", "North gate"), Map.of("staffName", "Abel T."));
        Gate mine = gateWho(live, "Phone 2", Map.of("forMe", true), Map.of());
        Gate unnamed = gateWho(live, "Phone 3", Map.of(), Map.of());
        String zone = system.resultQuery("SELECT timezone FROM events.occurrences WHERE id = ?", live.occurrenceId())
                .fetchOne(0, String.class);

        Ticket t = tickets.get(0);
        JsonNode first = scanOne(north, scanQr(t, "IN"));
        assertThat(first.get("result").asString()).isEqualTo("ADMITTED");
        assertThat(absent(first.path("earlierAdmission"))).isTrue();
        Instant admittedAt = system.resultQuery(
                        "SELECT first_admitted_at FROM events.admissions WHERE ticket_id = ?::uuid", t.id())
                .fetchOne(0, java.time.OffsetDateTime.class)
                .toInstant();

        Map<String, Object> again = scanQr(t, "IN");
        JsonNode dup = scanOne(mine, again);
        assertThat(dup.get("result").asString()).isEqualTo("ALREADY_INSIDE");
        JsonNode earlier = dup.get("earlierAdmission");
        assertThat(earlier.get("gate").asString()).isEqualTo("North gate");
        assertThat(earlier.get("staffName").asString()).isEqualTo("Abel T.");
        assertThat(earlier.get("timezone").asString()).isEqualTo(zone);
        assertThat(Instant.parse(earlier.get("at").asString()).truncatedTo(ChronoUnit.MICROS))
                .isEqualTo(admittedAt.truncatedTo(ChronoUnit.MICROS));
        // Sending the same scan again returns the first answer, with the same details.
        JsonNode replay = scanOne(mine, again);
        assertThat(replay.get("replay").asBoolean()).isTrue();
        assertThat(replay.get("earlierAdmission").get("staffName").asString()).isEqualTo("Abel T.");
        assertThat(dup.toString() + replay).doesNotContain(ownerPhone);

        // A phone registered "for me" carries the registering person's short name onto its own scans.
        Ticket second = tickets.get(1);
        assertThat(scanOne(mine, scanQr(second, "IN")).get("result").asString()).isEqualTo("ADMITTED");
        JsonNode byMine = scanOne(north, scanQr(second, "IN")).get("earlierAdmission");
        assertThat(byMine.get("staffName").asString()).isEqualTo("Sara M.");
        assertThat(byMine.get("gate").asString()).isEqualTo("Phone 2");

        // A phone with no staff name still answers when and where; the name is simply absent.
        Ticket third = tickets.get(2);
        assertThat(scanOne(unnamed, scanQr(third, "IN")).get("result").asString())
                .isEqualTo("ADMITTED");
        JsonNode noName = scanOne(north, scanQr(third, "IN")).get("earlierAdmission");
        assertThat(absent(noName.path("staffName"))).isTrue();
        assertThat(noName.get("gate").asString()).isEqualTo("Phone 3");

        // The door lookup and the attendee list carry the same facts.
        JsonNode hit = call(
                        get(path(live.salon(), "/" + live.eventId() + "/door/tickets?q=" + t.serial())),
                        null,
                        owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(hit.get("firstAdmission").get("gate").asString()).isEqualTo("North gate");
        assertThat(hit.get("firstAdmission").get("staffName").asString()).isEqualTo("Abel T.");
        JsonNode attendee = null;
        for (JsonNode a : call(get(path(live.salon(), "/" + live.eventId() + "/attendees")), null, owner(live))
                .body()
                .get("items")) {
            if (a.get("ticketId").asString().equals(t.id())) attendee = a;
        }
        assertThat(attendee).isNotNull();
        assertThat(attendee.get("firstAdmittedGate").asString()).isEqualTo("North gate");
        assertThat(attendee.get("firstAdmittedBy").asString()).isEqualTo("Abel T.");
    }

    @Test
    void aDoubleEntryNamesTheGateAndStaffOfBothScans() throws Exception {
        Live live = live("Who Double");
        open(live);
        Ticket t = issue(live, "General", 1).get(0);
        Gate left = gateWho(live, "Left phone", Map.of("gateName", "Left door"), Map.of("staffName", "Abel T."));
        Gate right = gateWho(live, "Right phone", Map.of("gateName", "Right door"), Map.of("staffName", "Hana B."));
        Map<String, Object> a = scan(t, "IN", Instant.now().minus(8, ChronoUnit.MINUTES), true);
        a.put("deviceResult", "ADMITTED");
        Map<String, Object> b = scan(t, "IN", Instant.now().minus(7, ChronoUnit.MINUTES), true);
        b.put("deviceResult", "ADMITTED");
        scanOne(left, a);
        JsonNode flagged = scanOne(right, b);
        assertThat(flagged.get("result").asString()).isEqualTo("CONFLICT");
        assertThat(flagged.get("earlierAdmission").get("gate").asString()).isEqualTo("Left door");
        assertThat(flagged.get("earlierAdmission").get("staffName").asString()).isEqualTo("Abel T.");

        JsonNode item = call(get(path(live.salon(), "/" + live.eventId() + "/door/conflicts")), null, owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(item.get("first").get("gate").asString()).isEqualTo("Left door");
        assertThat(item.get("first").get("staffName").asString()).isEqualTo("Abel T.");
        assertThat(item.get("second").get("gate").asString()).isEqualTo("Right door");
        assertThat(item.get("second").get("staffName").asString()).isEqualTo("Hana B.");
    }
}
