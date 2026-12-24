package com.beavent.backend.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestAddresses;
import com.beavent.backend.TestTimes;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/** Scanner devices and event staff (plan step 7.1). */
class DoorDevicesApiTests extends ApiTestSupport {

    // --- helpers ----------------------------------------------------------------------------------------------

    record Event(String id, UUID occurrenceId, Instant endsAt) {}

    String path(Salon salon, String eventId, String rest) {
        return salon.path("/events/" + eventId + rest);
    }

    /** A draft event with a date in ten days (no ticket needed: devices are set up before the sale ends). */
    Event event(Salon salon, String title) throws Exception {
        String token = salon.owner().token();
        Call created = call(
                post(salon.path("/events")),
                Map.of("title", title, "category", "MUSIC", "kind", "SINGLE", "sourceLanguage", "en"),
                token);
        assertThat(created.status()).as(String.valueOf(created.body())).isEqualTo(201);
        String id = created.text("id");
        assertThat(call(
                                put(path(salon, id, "/translations/en")),
                                Map.of("title", title, "summary", "A night out."),
                                token)
                        .status())
                .isEqualTo(200);
        Instant start = TestTimes.addisMorning(10);
        Instant end = start.plus(3, ChronoUnit.HOURS);
        Call scheduled = call(
                put(path(salon, id, "/schedule")),
                Map.of("startsAt", start.toString(), "endsAt", end.toString(), "timezone", "Africa/Addis_Ababa"),
                token);
        assertThat(scheduled.status()).as(String.valueOf(scheduled.body())).isEqualTo(200);
        return new Event(
                id,
                UUID.fromString(
                        scheduled.body().get("schedule").get("occurrenceId").asString()),
                end);
    }

    Call register(Salon salon, Event event, String name, UUID occurrenceId, String token) throws Exception {
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("name", name);
        if (occurrenceId != null) body.put("occurrenceId", occurrenceId.toString());
        return call(post(path(salon, event.id(), "/devices")), body, token);
    }

    Call devices(Salon salon, Event event, String token) throws Exception {
        return call(get(path(salon, event.id(), "/devices")), null, token);
    }

    /** Each test comes from its own address, so the per-address limit of one does not reach another. */
    final String ip = TestAddresses.next();

    Call pair(String code, String installation) throws Exception {
        return call(
                post("/v1/door/pair").with(r -> {
                    r.setRemoteAddr(ip);
                    return r;
                }),
                Map.of("code", code, "installationId", installation, "platform", "ANDROID", "appVersion", "1.0.0"),
                null);
    }

    Call deviceSelf(String credential) throws Exception {
        MockHttpServletRequestBuilder request = get("/v1/door/device");
        if (credential == null) return callInvalid(request, null, null); // no credential breaks the contract
        request.header("Authorization", "Device " + credential);
        return call(request, null, null);
    }

    static String sha256(String text) throws Exception {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    JsonNode find(Call devices, String deviceId) {
        for (JsonNode d : devices.body().get("items")) {
            if (d.get("id").asString().equals(deviceId)) return d;
        }
        return null;
    }

    String memberId(Salon salon, Person person) throws Exception {
        for (JsonNode m : call(get(salon.path("/members")), null, salon.owner().token())
                .body()
                .get("items")) {
            if (person.phone().equals(m.path("phone").asString(null)))
                return m.get("id").asString();
        }
        throw new AssertionError("no member " + person.phone());
    }

    Call assign(Salon salon, Event event, String memberId, String role, UUID occurrenceId, String token)
            throws Exception {
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("memberId", memberId);
        body.put("role", role);
        if (occurrenceId != null) body.put("occurrenceId", occurrenceId.toString());
        return call(post(path(salon, event.id(), "/staff")), body, token);
    }

    int audits(UUID orgId, String action) {
        return system.resultQuery(
                        "SELECT count(*) FROM platform.audit_log WHERE org_id = ? AND action = ?", orgId, action)
                .fetchOne(0, Integer.class);
    }

    Salon salon(String name) throws Exception {
        return newSalon(name + " " + UUID.randomUUID().toString().substring(0, 6));
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aDeviceIsRegisteredThenPairedWithAOneTimeCodeAndKeepsOnlyHashes() throws Exception {
        Salon salon = salon("Door pair");
        Event event = event(salon, "Gate Night");
        String token = salon.owner().token();

        Call registered = register(salon, event, "Gate 1", null, token);
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        String code = registered.text("pairingCode");
        assertThat(code).matches("[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}");
        String deviceId = registered.body().get("device").get("id").asString();
        assertThat(registered.body().get("device").get("status").asString()).isEqualTo("PENDING");
        assertThat(registered.body().get("device").has("occurrenceId")).isFalse();

        // The code is in no other answer, and the database holds only its hash.
        Call listed = devices(salon, event, token);
        assertThat(listed.status()).isEqualTo(200);
        assertThat(listed.raw()).doesNotContain(code).doesNotContain("pairingCode");
        assertThat(find(listed, deviceId).get("status").asString()).isEqualTo("PENDING");
        String stored = system.resultQuery(
                        "SELECT pairing_code_hash FROM events.checkin_devices WHERE id = ?", UUID.fromString(deviceId))
                .fetchOne(0, String.class);
        assertThat(stored).isEqualTo(sha256(code.replace("-", ""))).doesNotContain(code.replace("-", ""));

        // The device types the code in any case, with or without the dash.
        Call paired = pair(code.toLowerCase().replace("-", " "), "installation-gate-1");
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);
        String credential = paired.text("credential");
        assertThat(credential).startsWith("bvd_").hasSizeGreaterThan(40);
        assertThat(paired.body().get("device").get("status").asString()).isEqualTo("ACTIVE");
        assertThat(paired.body().get("event").get("title").asString()).isEqualTo("Gate Night");
        // Valid until a day after the date ends.
        Instant expires = Instant.parse(paired.text("credentialExpiresAt"));
        assertThat(expires).isEqualTo(event.endsAt().plus(24, ChronoUnit.HOURS));

        // Only the hash of the credential is kept, and the code is gone.
        var row = system.resultQuery(
                        "SELECT credential_hash, pairing_code_hash, installation_id, status FROM events.checkin_devices"
                                + " WHERE id = ?",
                        UUID.fromString(deviceId))
                .fetchOne();
        assertThat(row.get("credential_hash", String.class)).isEqualTo(sha256(credential));
        assertThat(row.get("pairing_code_hash")).isNull();
        assertThat(row.get("installation_id", String.class)).isEqualTo("installation-gate-1");

        // The code works once.
        assertThat(pair(code, "installation-gate-2").status()).isEqualTo(404);

        // The device knows itself and the server's clock.
        Call self = deviceSelf(credential);
        assertThat(self.status()).as(self.raw()).isEqualTo(200);
        assertThat(self.body().get("device").get("id").asString()).isEqualTo(deviceId);
        assertThat(self.body().get("event").get("id").asString()).isEqualTo(event.id());
        assertThat(Instant.parse(self.text("serverTime")))
                .isBetween(Instant.now().minusSeconds(30), Instant.now().plusSeconds(30));
        assertThat(find(devices(salon, event, token), deviceId).get("status").asString())
                .isEqualTo("ACTIVE");

        assertThat(audits(salon.id(), "door.device_registered")).isEqualTo(1);
        assertThat(audits(salon.id(), "door.device_paired")).isEqualTo(1);
        // Neither secret reached the audit trail.
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM platform.audit_log WHERE org_id = ? AND (after_state::text LIKE ?"
                                        + " OR after_state::text LIKE ?)",
                                salon.id(),
                                "%" + credential + "%",
                                "%" + code.replace("-", "") + "%")
                        .fetchOne(0, Integer.class))
                .isZero();
    }

    @Test
    void aPhoneWhoseAnswerWasLostPairsAgainWithTheSameCodeAndNobodyElseCan() throws Exception {
        Salon salon = salon("Door retry");
        Event event = event(salon, "Retry Night");
        String token = salon.owner().token();
        Call registered = register(salon, event, "Gate", null, token);
        String code = registered.text("pairingCode");
        UUID deviceId =
                UUID.fromString(registered.body().get("device").get("id").asString());

        // The server paired the phone, but the answer never reached it.
        Call lost = pair(code, "installation-retry");
        assertThat(lost.status()).as(lost.raw()).isEqualTo(200);
        String first = lost.text("credential");

        // Another phone holding the code gets the same answer as a wrong code, and the try is audited.
        assertThat(pair(code, "installation-other").status()).isEqualTo(404);
        assertThat(audits(salon.id(), "door.device_pairing_refused")).isEqualTo(1);
        assertThat(deviceSelf(first).status())
                .as("a refused try changes nothing")
                .isEqualTo(200);

        // The same phone tries again with the same code (any spelling): a fresh credential, and the first stops
        // working.
        Call again = pair(code.toLowerCase(), "installation-retry");
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        String second = again.text("credential");
        assertThat(second).isNotEqualTo(first).startsWith("bvd_");
        assertThat(again.body().get("device").get("id").asString()).isEqualTo(deviceId.toString());
        assertThat(again.body().get("event").get("title").asString()).isEqualTo("Retry Night");
        assertThat(deviceSelf(first).status()).isEqualTo(401);
        assertThat(deviceSelf(second).status()).isEqualTo(200);
        assertThat(audits(salon.id(), "door.device_pairing_repeated")).isEqualTo(1);
        assertThat(audits(salon.id(), "door.device_paired")).isEqualTo(1);
        // Only hashes are kept, and no secret reaches the audit trail.
        var row = system.resultQuery(
                        "SELECT credential_hash, retry_code_hash FROM events.checkin_devices WHERE id = ?", deviceId)
                .fetchOne();
        assertThat(row.get("credential_hash", String.class)).isEqualTo(sha256(second));
        assertThat(row.get("retry_code_hash", String.class)).isEqualTo(sha256(code.replace("-", "")));
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM platform.audit_log WHERE org_id = ? AND (after_state::text LIKE ?"
                                        + " OR after_state::text LIKE ? OR after_state::text LIKE ?)",
                                salon.id(),
                                "%" + first + "%",
                                "%" + second + "%",
                                "%" + code.replace("-", "") + "%")
                        .fetchOne(0, Integer.class))
                .isZero();

        // After the window the code is dead for everyone.
        system.execute(
                "UPDATE events.checkin_devices SET retry_until = now() - interval '1 second' WHERE id = ?", deviceId);
        assertThat(pair(code, "installation-retry").status()).isEqualTo(404);
        assertThat(deviceSelf(second).status()).as("the phone keeps working").isEqualTo(200);

        // Revoking the device ends the window at once.
        Call other = register(salon, event, "Gate 2", null, token);
        String otherCode = other.text("pairingCode");
        String otherId = other.body().get("device").get("id").asString();
        assertThat(pair(otherCode, "installation-revoked").status()).isEqualTo(200);
        assertThat(call(post(path(salon, event.id(), "/devices/" + otherId + "/revoke")), Map.of(), token)
                        .status())
                .isEqualTo(200);
        assertThat(pair(otherCode, "installation-revoked").status()).isEqualTo(404);
    }

    @Test
    void aWrongOrExpiredCodeDoesNotPairAndANewCodeReplacesTheOldOne() throws Exception {
        Salon salon = salon("Door codes");
        Event event = event(salon, "Code Night");
        String token = salon.owner().token();
        Call registered = register(salon, event, "Gate", null, token);
        String code = registered.text("pairingCode");
        String deviceId = registered.body().get("device").get("id").asString();

        // Wrong code; a shape that is not a code; a missing platform.
        assertThat(pair("ZZZZ-ZZZZ", "installation-1").status()).isEqualTo(404);
        assertThat(pair("12", "installation-1").status()).isEqualTo(404);
        assertThat(callInvalid(post("/v1/door/pair"), Map.of("code", code, "installationId", "installation-1"), null)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post("/v1/door/pair"),
                                Map.of("code", code, "installationId", "installation-1", "platform", "SYMBIAN"),
                                null)
                        .status())
                .isEqualTo(400);

        // The code runs out.
        system.execute(
                "UPDATE events.checkin_devices SET pairing_expires_at = now() - interval '1 minute' WHERE id = ?",
                UUID.fromString(deviceId));
        assertThat(pair(code, "installation-1").status()).isEqualTo(404);
        assertThat(find(devices(salon, event, token), deviceId).get("status").asString())
                .isEqualTo("PAIRING_EXPIRED");

        // A new code works; the old one never does again.
        Call again = call(post(path(salon, event.id(), "/devices/" + deviceId + "/pairing-code")), null, token);
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        String fresh = again.text("pairingCode");
        assertThat(fresh).isNotEqualTo(code);
        assertThat(find(devices(salon, event, token), deviceId).get("status").asString())
                .isEqualTo("PENDING");
        assertThat(pair(code, "installation-1").status()).isEqualTo(404);
        Call paired = pair(fresh, "installation-1");
        assertThat(paired.status()).as(paired.raw()).isEqualTo(200);

        // A device that is paired cannot be given another code; register it again.
        assertThat(call(post(path(salon, event.id(), "/devices/" + deviceId + "/pairing-code")), null, token)
                        .status())
                .isEqualTo(409);
    }

    @Test
    void aRevokedOrExpiredDeviceStopsWorkingAndAPhonePairedAgainReplacesItsOlderDevice() throws Exception {
        Salon salon = salon("Door revoke");
        Event event = event(salon, "Revoke Night");
        String token = salon.owner().token();
        Call first = register(salon, event, "Gate 1", null, token);
        String firstId = first.body().get("device").get("id").asString();
        String credential =
                pair(first.text("pairingCode"), "installation-shared").text("credential");
        assertThat(deviceSelf(credential).status()).isEqualTo(200);

        // Unknown, malformed and missing credentials.
        assertThat(deviceSelf("bvd_notacredential").status()).isEqualTo(401);
        assertThat(deviceSelf(null).status()).isEqualTo(401);
        assertThat(call(get("/v1/door/device").header("Authorization", "Bearer " + credential), null, null)
                        .status())
                .isEqualTo(401);

        // Revoke: at once, with a reason, and again without harm.
        Call revoked = call(
                post(path(salon, event.id(), "/devices/" + firstId + "/revoke")),
                Map.of("reason", "Phone lost"),
                token);
        assertThat(revoked.status()).as(revoked.raw()).isEqualTo(200);
        assertThat(revoked.body().get("status").asString()).isEqualTo("REVOKED");
        assertThat(revoked.body().get("revokeReason").asString()).isEqualTo("Phone lost");
        assertThat(deviceSelf(credential).status()).isEqualTo(401);
        assertThat(call(post(path(salon, event.id(), "/devices/" + firstId + "/revoke")), Map.of(), token)
                        .status())
                .isEqualTo(200);
        assertThat(audits(salon.id(), "door.device_revoked")).isEqualTo(1);
        assertThat(call(post(path(salon, event.id(), "/devices/" + firstId + "/pairing-code")), null, token)
                        .status())
                .isEqualTo(409);

        // Revoking a device that is not paired yet kills its code.
        Call waiting = register(salon, event, "Gate 2", null, token);
        String waitingId = waiting.body().get("device").get("id").asString();
        assertThat(call(post(path(salon, event.id(), "/devices/" + waitingId + "/revoke")), Map.of(), token)
                        .status())
                .isEqualTo(200);
        assertThat(pair(waiting.text("pairingCode"), "installation-other").status())
                .isEqualTo(404);

        // The credential runs out.
        Call third = register(salon, event, "Gate 3", null, token);
        String thirdId = third.body().get("device").get("id").asString();
        String thirdCredential =
                pair(third.text("pairingCode"), "installation-3").text("credential");
        system.execute(
                "UPDATE events.checkin_devices SET credential_expires_at = now() - interval '1 minute' WHERE id = ?",
                UUID.fromString(thirdId));
        assertThat(deviceSelf(thirdCredential).status()).isEqualTo(401);
        assertThat(find(devices(salon, event, token), thirdId).get("status").asString())
                .isEqualTo("EXPIRED");

        // The same phone paired again (a new registration) replaces what it held.
        Call fourth = register(salon, event, "Gate 4", null, token);
        String fourthCredential =
                pair(fourth.text("pairingCode"), "installation-4").text("credential");
        Call fifth = register(salon, event, "Gate 4 again", null, token);
        Call replaced = pair(fifth.text("pairingCode"), "installation-4");
        assertThat(replaced.status()).as(replaced.raw()).isEqualTo(200);
        assertThat(deviceSelf(fourthCredential).status()).isEqualTo(401);
        assertThat(deviceSelf(replaced.text("credential")).status()).isEqualTo(200);
        Call all = devices(salon, event, token);
        assertThat(find(all, fourth.body().get("device").get("id").asString())
                        .get("revokeReason")
                        .asString())
                .isEqualTo("REPLACED");

        // Another device of the event is not touched, and a device of another event is not found.
        Event other = event(salon, "Other Night");
        assertThat(call(post(path(salon, other.id(), "/devices/" + thirdId + "/revoke")), Map.of(), token)
                        .status())
                .isEqualTo(404);
    }

    @Test
    void aDeviceIsScopedToAnEventOrToOneOfItsDates() throws Exception {
        Salon salon = salon("Door scope");
        Event event = event(salon, "Scoped Night");
        Event other = event(salon, "Another Night");
        String token = salon.owner().token();

        Call wide = register(salon, event, "Whole event", null, token);
        Call dated = register(salon, event, "One date", event.occurrenceId(), token);
        assertThat(dated.status()).as(dated.raw()).isEqualTo(201);
        assertThat(dated.body().get("device").get("occurrenceId").asString())
                .isEqualTo(event.occurrenceId().toString());

        // A date of another event is not a date of this one.
        assertThat(register(salon, event, "Wrong date", other.occurrenceId(), token)
                        .status())
                .isEqualTo(422);
        assertThat(register(salon, event, "No date", UUID.randomUUID(), token).status())
                .isEqualTo(422);

        Call wideSelf =
                deviceSelf(pair(wide.text("pairingCode"), "installation-wide").text("credential"));
        assertThat(wideSelf.body().get("device").has("occurrenceId")).isFalse();
        Call datedPaired = pair(dated.text("pairingCode"), "installation-dated");
        Call datedSelf = deviceSelf(datedPaired.text("credential"));
        assertThat(datedSelf.body().get("device").get("occurrenceId").asString())
                .isEqualTo(event.occurrenceId().toString());
        assertThat(datedSelf.body().get("event").get("id").asString()).isEqualTo(event.id());

        // The other event has no devices of this one.
        assertThat(devices(salon, other, token).body().get("items").size()).isZero();
        assertThat(devices(salon, event, token).body().get("items").size()).isEqualTo(2);
        // An unknown event.
        assertThat(call(get(salon.path("/events/" + UUID.randomUUID() + "/devices")), null, token)
                        .status())
                .isEqualTo(404);
    }

    /**
     * Access is checked against the database's now(). An assignment that starts "now" must start at the database's now()
     * too (the start of its own transaction, which is also its created_at), not at this machine's clock: a database
     * clock a few milliseconds behind would answer 403 to a person who has just been added.
     */
    @Test
    void aStaffAssignmentThatStartsNowStartsAtTheDatabasesNowSoAccessIsImmediate() throws Exception {
        Salon salon = salon("Door clock");
        Event event = event(salon, "Clock Night");
        Person door = newMember(salon, "EVENT_STAFF");
        for (int i = 0; i < 5; i++) {
            Call assigned = assign(
                    salon,
                    event,
                    memberId(salon, door),
                    "CHECK_IN",
                    null,
                    salon.owner().token());
            assertThat(assigned.status()).as(assigned.raw()).isEqualTo(201);
            UUID assignment = UUID.fromString(assigned.text("id"));
            assertThat(system.resultQuery(
                                    "SELECT lower(valid_during) = created_at FROM events.staff_assignments WHERE id = ?",
                                    assignment)
                            .fetchOne(0, Boolean.class))
                    .as("starts at the database's now()")
                    .isTrue();
            assertThat(assigned.body().get("active").asBoolean()).isTrue();
            assertThat(devices(salon, event, door.token()).status())
                    .as("access the moment the assignment is made")
                    .isEqualTo(200);
            assertThat(call(
                                    delete(path(salon, event.id(), "/staff/" + assignment)),
                                    null,
                                    salon.owner().token())
                            .status())
                    .isEqualTo(204);
        }
    }

    @Test
    void doorStaffWorkOneEventAndOnlyThatEvent() throws Exception {
        Salon salon = salon("Door staff");
        Event event = event(salon, "Staffed Night");
        Event other = event(salon, "Unstaffed Night");
        String owner = salon.owner().token();
        Call wide = register(salon, event, "Whole event", null, owner);
        Call dated = register(salon, event, "One date", event.occurrenceId(), owner);

        Person door = newMember(salon, "EVENT_STAFF");
        String member = memberId(salon, door);

        // Without an assignment the person has nothing here.
        assertThat(devices(salon, event, door.token()).status()).isEqualTo(403);
        assertThat(call(get(salon.path("/events")), null, door.token()).status())
                .isEqualTo(403);

        // CHECK_IN for the event: sees its devices, cannot register or revoke or see staff, and has nothing elsewhere.
        Call assigned = assign(salon, event, member, "CHECK_IN", null, owner);
        assertThat(assigned.status()).as(assigned.raw()).isEqualTo(201);
        assertThat(assigned.body().get("role").asString()).isEqualTo("CHECK_IN");
        assertThat(assigned.body().get("active").asBoolean()).isTrue();
        assertThat(devices(salon, event, door.token()).body().get("items").size())
                .isEqualTo(2);
        assertThat(register(salon, event, "Mine", null, door.token()).status()).isEqualTo(403);
        assertThat(call(
                                post(path(
                                        salon,
                                        event.id(),
                                        "/devices/"
                                                + wide.body()
                                                        .get("device")
                                                        .get("id")
                                                        .asString() + "/revoke")),
                                Map.of(),
                                door.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(salon, event.id(), "/staff")), null, door.token())
                        .status())
                .isEqualTo(403);
        assertThat(devices(salon, other, door.token()).status()).isEqualTo(403);
        assertThat(register(salon, other, "Elsewhere", null, door.token()).status())
                .isEqualTo(403);
        assertThat(audits(salon.id(), "door.staff_assigned")).isEqualTo(1);

        // The same role again is a duplicate; a role that is not for the door is refused by the contract.
        assertThat(assign(salon, event, member, "CHECK_IN", null, owner).status())
                .isEqualTo(409);
        assertThat(callInvalid(
                                post(path(salon, event.id(), "/staff")),
                                Map.of("memberId", member, "role", "HOST"),
                                owner)
                        .status())
                .isEqualTo(400);
        // A date of another event, and a member who is not on the team.
        assertThat(assign(salon, event, member, "BOX_OFFICE", other.occurrenceId(), owner)
                        .status())
                .isEqualTo(422);
        assertThat(assign(salon, event, UUID.randomUUID().toString(), "CHECK_IN", null, owner)
                        .status())
                .isEqualTo(422);

        // Taking the assignment away takes the access away.
        String assignmentId = assigned.text("id");
        assertThat(call(delete(path(salon, event.id(), "/staff/" + assignmentId)), null, owner)
                        .status())
                .isEqualTo(204);
        assertThat(devices(salon, event, door.token()).status()).isEqualTo(403);
        assertThat(audits(salon.id(), "door.staff_unassigned")).isEqualTo(1);
        assertThat(call(delete(path(salon, event.id(), "/staff/" + assignmentId)), null, owner)
                        .status())
                .isEqualTo(404);

        // One date only: that date's devices, not the whole-event device.
        assertThat(assign(salon, event, member, "CHECK_IN", event.occurrenceId(), owner)
                        .status())
                .isEqualTo(201);
        Call forDate = devices(salon, event, door.token());
        assertThat(forDate.status()).isEqualTo(200);
        assertThat(forDate.body().get("items").size()).isEqualTo(1);
        assertThat(forDate.body().get("items").get(0).get("id").asString())
                .isEqualTo(dated.body().get("device").get("id").asString());
        assertThat(find(forDate, wide.body().get("device").get("id").asString()))
                .isNull();

        // A time-limited assignment holds only while it is valid.
        Person later = newMember(salon, "EVENT_STAFF");
        Call limited = assign(salon, event, memberId(salon, later), "CHECK_IN", null, owner);
        assertThat(devices(salon, event, later.token()).status()).isEqualTo(200);
        system.execute(
                "UPDATE events.staff_assignments SET valid_during = tstzrange(now() - interval '2 hours',"
                        + " now() - interval '1 hour') WHERE id = ?",
                UUID.fromString(limited.text("id")));
        assertThat(devices(salon, event, later.token()).status()).isEqualTo(403);
        Call staff = call(get(path(salon, event.id(), "/staff")), null, owner);
        assertThat(staff.body().get("items").size()).isEqualTo(2);
        assertThat(staff.raw()).contains("\"active\":false");
        // A validUntil in the past cannot be asked for.
        assertThat(call(
                                post(path(salon, event.id(), "/staff")),
                                Map.of(
                                        "memberId",
                                        member,
                                        "role",
                                        "BOX_OFFICE",
                                        "validUntil",
                                        Instant.now().minusSeconds(60).toString()),
                                owner)
                        .status())
                .isEqualTo(400);
    }

    @Test
    void anEventManagerOfOneEventRunsItsDoorButNotTheOrganization() throws Exception {
        Salon salon = salon("Door manager");
        Event event = event(salon, "Managed Night");
        Event other = event(salon, "Not Managed Night");
        String owner = salon.owner().token();

        Person door = newMember(salon, "EVENT_STAFF");
        assertThat(assign(salon, event, memberId(salon, door), "EVENT_MANAGER", null, owner)
                        .status())
                .isEqualTo(201);

        // Registers and revokes devices of that event, sees its staff, and nothing else.
        Call registered = register(salon, event, "Gate", null, door.token());
        assertThat(registered.status()).as(registered.raw()).isEqualTo(201);
        String deviceId = registered.body().get("device").get("id").asString();
        assertThat(call(post(path(salon, event.id(), "/devices/" + deviceId + "/pairing-code")), null, door.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(get(path(salon, event.id(), "/staff")), null, door.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(post(path(salon, event.id(), "/devices/" + deviceId + "/revoke")), Map.of(), door.token())
                        .status())
                .isEqualTo(200);
        assertThat(register(salon, other, "Elsewhere", null, door.token()).status())
                .isEqualTo(403);
        assertThat(call(get(path(salon, other.id(), "/staff")), null, door.token())
                        .status())
                .isEqualTo(403);

        // It does not make them an event manager of the organization, and they cannot assign anyone.
        assertThat(call(get(salon.path("/events")), null, door.token()).status())
                .isEqualTo(403);
        Person friend = newMember(salon, "EVENT_STAFF");
        assertThat(assign(salon, event, memberId(salon, friend), "CHECK_IN", null, door.token())
                        .status())
                .isEqualTo(403);

        // A manager of a date manages that date's devices only.
        Person dateManager = newMember(salon, "EVENT_STAFF");
        assertThat(assign(salon, event, memberId(salon, dateManager), "EVENT_MANAGER", event.occurrenceId(), owner)
                        .status())
                .isEqualTo(201);
        assertThat(register(salon, event, "Whole", null, dateManager.token()).status())
                .isEqualTo(403);
        assertThat(register(salon, event, "Date", event.occurrenceId(), dateManager.token())
                        .status())
                .isEqualTo(201);
        assertThat(call(get(path(salon, event.id(), "/staff")), null, dateManager.token())
                        .status())
                .isEqualTo(403);
    }

    @Test
    void rightsDifferByRoleAndNeverCrossOrganizations() throws Exception {
        Salon salon = salon("Door rights");
        Event event = event(salon, "Rights Night");
        String owner = salon.owner().token();
        Call registered = register(salon, event, "Gate", null, owner);
        String deviceId = registered.body().get("device").get("id").asString();

        Person reception = newMember(salon, "RECEPTIONIST");
        Person manager = newMember(salon, "MANAGER");
        Person eventManager = newMember(salon, "EVENT_MANAGER");
        Person checkIn = newMember(salon, "CHECK_IN_STAFF");

        // The desk has no door rights.
        assertThat(devices(salon, event, reception.token()).status()).isEqualTo(403);
        assertThat(register(salon, event, "Desk", null, reception.token()).status())
                .isEqualTo(403);
        assertThat(call(get(path(salon, event.id(), "/staff")), null, reception.token())
                        .status())
                .isEqualTo(403);

        // Check-in staff of the whole organization see devices but change nothing.
        assertThat(devices(salon, event, checkIn.token()).status()).isEqualTo(200);
        assertThat(register(salon, event, "Mine", null, checkIn.token()).status())
                .isEqualTo(403);
        assertThat(call(post(path(salon, event.id(), "/devices/" + deviceId + "/revoke")), Map.of(), checkIn.token())
                        .status())
                .isEqualTo(403);
        assertThat(assign(salon, event, memberId(salon, reception), "CHECK_IN", null, checkIn.token())
                        .status())
                .isEqualTo(403);

        // A manager and an event manager run devices; only someone holding the role's permissions can hand it out.
        assertThat(register(salon, event, "Manager's", null, manager.token()).status())
                .isEqualTo(201);
        assertThat(register(salon, event, "Event manager's", null, eventManager.token())
                        .status())
                .isEqualTo(201);
        assertThat(assign(salon, event, memberId(salon, reception), "CHECK_IN", null, eventManager.token())
                        .status())
                .isEqualTo(201);
        // BOX_OFFICE carries the till (pos.sell), which the event manager does not hold.
        assertThat(assign(salon, event, memberId(salon, checkIn), "BOX_OFFICE", null, eventManager.token())
                        .status())
                .isEqualTo(403);
        assertThat(assign(salon, event, memberId(salon, checkIn), "BOX_OFFICE", null, manager.token())
                        .status())
                .isEqualTo(201);

        // Another organization sees none of it, whoever they are and whatever the ids.
        Salon other = salon("Door elsewhere");
        String stranger = other.owner().token();
        assertThat(call(get(salon.path("/events/" + event.id() + "/devices")), null, stranger)
                        .status())
                .isEqualTo(404);
        assertThat(call(get(other.path("/events/" + event.id() + "/devices")), null, stranger)
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                post(other.path("/events/" + event.id() + "/devices/" + deviceId + "/revoke")),
                                Map.of(),
                                stranger)
                        .status())
                .isEqualTo(404);
        assertThat(call(post(other.path("/events/" + event.id() + "/devices")), Map.of("name", "Spy"), stranger)
                        .status())
                .isEqualTo(404);
        assertThat(call(get(other.path("/events/" + event.id() + "/staff")), null, stranger)
                        .status())
                .isEqualTo(404);
        // A member of the other organization named as staff here is not found.
        Person foreign = newMember(other, "EVENT_STAFF");
        assertThat(assign(salon, event, memberId(other, foreign), "CHECK_IN", null, owner)
                        .status())
                .isEqualTo(422);
        // Signed out.
        assertThat(call(get(path(salon, event.id(), "/devices")), null, null).status())
                .isEqualTo(401);

        // The device's credential is not a person's token, and a person's token is not a device credential.
        String credential =
                pair(registered.text("pairingCode"), "installation-rights").text("credential");
        assertThat(call(get(salon.path("/events")), null, credential).status()).isEqualTo(401);
        assertThat(call(get("/v1/door/device"), null, owner).status()).isEqualTo(401);
        assertThat(system.resultQuery("SELECT count(*) FROM events.checkin_devices WHERE org_id = ?", other.id())
                        .fetchOne(0, Integer.class))
                .isZero();
        assertThat(List.of(reception, manager, eventManager, checkIn)).hasSize(4);
    }

    @Test
    void guessingPairingCodesIsLimitedPerAddress() throws Exception {
        int refused = 0;
        for (int i = 0; i < 45; i++) {
            // (45 tries: whichever way a ten-minute window boundary falls, one window holds more than 20 of them.)
            int status = pair("ZZZZ-" + (2222 + i), "installation-guess").status();
            if (status == 429) refused++;
            else assertThat(status).isEqualTo(404);
        }
        assertThat(refused).as("more than 20 tries in ten minutes are refused").isGreaterThanOrEqualTo(1);
    }

    @Test
    void aDoorPersonSeesTheEventsTheyAreAssignedToAndTheirPermissionsOnMe() throws Exception {
        Salon salon = salon("My door events");
        Salon elsewhere = salon("Another house");
        Event wide = event(salon, "Whole Night");
        Event dated = event(salon, "Dated Night");
        Event unassigned = event(salon, "Not Mine");
        String owner = salon.owner().token();

        Person door = newMember(salon, "EVENT_STAFF");
        String member = memberId(salon, door);

        // Nothing assigned yet: the list is empty, and the person holds no organization permission at all.
        Call none = call(get("/v1/me/door-assignments"), null, door.token());
        assertThat(none.status()).isEqualTo(200);
        assertThat(none.body().get("items")).isEmpty();
        JsonNode membership = call(get("/v1/me"), null, door.token())
                .body()
                .get("memberships")
                .get(0);
        assertThat(membership.get("roleCode").asString()).isEqualTo("EVENT_STAFF");
        assertThat(membership.get("permissions")).isEmpty();

        assertThat(assign(salon, wide, member, "BOX_OFFICE", null, owner).status())
                .isEqualTo(201);
        assertThat(assign(salon, dated, member, "CHECK_IN", dated.occurrenceId(), owner)
                        .status())
                .isEqualTo(201);

        Call mine = call(get("/v1/me/door-assignments"), null, door.token());
        assertThat(mine.status()).as(mine.raw()).isEqualTo(200);
        JsonNode items = mine.body().get("items");
        assertThat(items).hasSize(2);
        // Soonest first (both dates are ten days out: the older event is created first and truncated to the same
        // minute, so look the two up by event instead of by position).
        JsonNode boxOffice = null;
        JsonNode checkIn = null;
        for (JsonNode item : items) {
            if (item.get("eventId").asString().equals(wide.id())) boxOffice = item;
            if (item.get("eventId").asString().equals(dated.id())) checkIn = item;
        }
        assertThat(boxOffice).isNotNull();
        assertThat(boxOffice.get("role").asString()).isEqualTo("BOX_OFFICE");
        assertThat(boxOffice.get("eventTitle").asString()).isEqualTo("Whole Night");
        assertThat(boxOffice.get("orgId").asString()).isEqualTo(salon.id().toString());
        assertThat(boxOffice.get("orgName").asString()).startsWith("My door events");
        assertThat(boxOffice.has("occurrenceId")).isFalse();
        assertThat(boxOffice.get("permissions"))
                .extracting(JsonNode::asString)
                .containsExactly("events.checkin", "pos.cash_drawer", "pos.sell");
        assertThat(boxOffice.get("dates")).hasSize(1);
        assertThat(boxOffice.get("dates").get(0).get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
        assertThat(checkIn).isNotNull();
        assertThat(checkIn.get("occurrenceId").asString())
                .isEqualTo(dated.occurrenceId().toString());
        assertThat(checkIn.get("permissions")).extracting(JsonNode::asString).containsExactly("events.checkin");

        // Nobody else sees them, and the owner (whose organization role already reaches every event) has no assignment.
        assertThat(call(get("/v1/me/door-assignments"), null, owner).body().get("items"))
                .isEmpty();
        Person stranger = newMember(elsewhere, "EVENT_STAFF");
        assertThat(call(get("/v1/me/door-assignments"), null, stranger.token())
                        .body()
                        .get("items"))
                .isEmpty();
        assertThat(call(get("/v1/me/door-assignments"), null, null).status()).isEqualTo(401);

        // An assignment that no longer holds, an event that is cancelled and a date that is over are not offered.
        system.execute(
                "UPDATE events.staff_assignments SET valid_during = tstzrange(now() - interval '2 hours',"
                        + " now() - interval '1 hour') WHERE event_id = ?",
                UUID.fromString(dated.id()));
        assertThat(call(get("/v1/me/door-assignments"), null, door.token())
                        .body()
                        .get("items"))
                .hasSize(1);
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '3 days',"
                        + " ends_at = now() - interval '2 days' WHERE id = ?",
                wide.occurrenceId());
        assertThat(call(get("/v1/me/door-assignments"), null, door.token())
                        .body()
                        .get("items"))
                .isEmpty();
        assertThat(unassigned.id()).isNotNull();

        // The owner's permissions on /v1/me are every organization permission; a manager's are the role's.
        JsonNode ownerMembership =
                call(get("/v1/me"), null, owner).body().get("memberships").get(0);
        assertThat(ownerMembership.get("permissions"))
                .extracting(JsonNode::asString)
                .contains("events.manage", "events.publish", "refunds.create", "pos.cash_drawer");
        Person manager = newMember(salon, "MANAGER");
        assertThat(call(get("/v1/me"), null, manager.token())
                        .body()
                        .get("memberships")
                        .get(0)
                        .get("permissions"))
                .extracting(JsonNode::asString)
                .contains("events.manage", "refunds.create")
                .doesNotContain("org.billing.manage");
    }
}
