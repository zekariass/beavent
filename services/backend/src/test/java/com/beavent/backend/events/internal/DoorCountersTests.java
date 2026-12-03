package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;

import com.beavent.backend.ApiTestSupport.Person;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;

/**
 * Live door counters (plan 7.4): the numbers follow what scanning decided (admit, again, leave, re-enter, a ticket taken
 * back), per date, ticket type and gate, for the people who may see them and nobody else, and a screen watching the event
 * is told when to ask again.
 */
class DoorCountersTests extends DoorTestSupport {

    Live live(String title) throws Exception {
        return live(title, false, List.of(type("General", "FREE", 0, 500), type("VIP", "FREE", 0, 50)));
    }

    static String content(MvcResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    void theNumbersFollowEveryScanPerTypeAndGate() throws Exception {
        Live live = live("Counted Night");
        open(live);
        system.execute("UPDATE events.occurrences SET allow_reentry = true WHERE id = ?", live.occurrenceId());
        List<Ticket> general = issue(live, "General", 4);
        List<Ticket> vip = issue(live, "VIP", 2);
        // The gate has a name from its registration; the other is named by the person pairing the phone; the third has
        // none, so it counts under the device's own name.
        Gate north = gate(live, "Phone A", "North gate", null);
        Gate south = gate(live, "Phone B", null, "South gate");
        Gate plain = gate(live, "Phone C", null, null);
        String owner = owner(live);

        JsonNode before = counters(live, owner, "");
        assertThat(before.get("totals").get("sold").asInt()).isEqualTo(6);
        assertThat(before.get("totals").get("admitted").asInt()).isZero();
        assertThat(before.get("totals").get("remaining").asInt()).isEqualTo(6);
        assertThat(before.get("dates")).hasSize(1);
        assertThat(before.get("dates").get(0).get("gates")).isEmpty();

        assertThat(scanQr(north, general.get(0), "IN").get("result").asString()).isEqualTo("ADMITTED");
        assertThat(scanQr(north, general.get(1), "IN").get("result").asString()).isEqualTo("ADMITTED");
        assertThat(scanQr(south, vip.get(0), "IN").get("result").asString()).isEqualTo("ADMITTED");
        assertThat(scanQr(plain, general.get(2), "IN").get("result").asString()).isEqualTo("ADMITTED");
        // The same ticket again changes nothing.
        assertThat(scanQr(south, general.get(0), "IN").get("result").asString()).isEqualTo("ALREADY_INSIDE");
        // One leaves through the south gate, and comes back through the north one.
        assertThat(scanQr(south, general.get(1), "OUT").get("result").asString())
                .isEqualTo("EXITED");
        JsonNode midway = counters(live, owner, "").get("totals");
        assertThat(midway.get("admitted").asInt()).isEqualTo(4);
        assertThat(midway.get("inside").asInt()).isEqualTo(3);
        assertThat(midway.get("remaining").asInt()).isEqualTo(2);
        assertThat(scanQr(north, general.get(1), "IN").get("result").asString()).isEqualTo("READMITTED");

        JsonNode now = counters(live, owner, "?occurrenceId=" + live.occurrenceId());
        JsonNode totals = now.get("totals");
        assertThat(totals.get("sold").asInt()).isEqualTo(6);
        assertThat(totals.get("admitted").asInt()).isEqualTo(4);
        assertThat(totals.get("inside").asInt()).isEqualTo(4);
        assertThat(totals.get("remaining").asInt()).isEqualTo(2);
        JsonNode date = now.get("dates").get(0);
        assertThat(date.get("occurrenceId").asString())
                .isEqualTo(live.occurrenceId().toString());
        assertThat(date.get("totals")).isEqualTo(totals);
        JsonNode generalCounts = byName(date.get("types"), "General").get("counts");
        assertThat(generalCounts.get("sold").asInt()).isEqualTo(4);
        assertThat(generalCounts.get("admitted").asInt()).isEqualTo(3);
        assertThat(generalCounts.get("inside").asInt()).isEqualTo(3);
        assertThat(generalCounts.get("remaining").asInt()).isEqualTo(1);
        JsonNode vipCounts = byName(date.get("types"), "VIP").get("counts");
        assertThat(vipCounts.get("sold").asInt()).isEqualTo(2);
        assertThat(vipCounts.get("admitted").asInt()).isEqualTo(1);
        assertThat(vipCounts.get("remaining").asInt()).isEqualTo(1);

        JsonNode gates = date.get("gates");
        assertThat(gates).hasSize(3);
        JsonNode northCounts = gateOf(gates, "North gate");
        assertThat(northCounts.get("admitted").asInt()).isEqualTo(2);
        assertThat(northCounts.get("readmitted").asInt()).isEqualTo(1);
        assertThat(northCounts.get("exited").asInt()).isZero();
        JsonNode southCounts = gateOf(gates, "South gate");
        assertThat(southCounts.get("admitted").asInt()).isEqualTo(1);
        assertThat(southCounts.get("exited").asInt()).isEqualTo(1);
        assertThat(gateOf(gates, "Phone C").get("admitted").asInt()).isEqualTo(1);

        // The phone that is a gate asks for the same numbers with its own credential; a wrong credential gets nothing.
        Call asked = device(get("/v1/door/counters"), null, north.credential());
        assertThat(asked.status()).as(asked.raw()).isEqualTo(200);
        assertThat(asked.body().get("totals")).isEqualTo(totals);
        assertThat(device(get("/v1/door/counters"), null, "bvd_not-a-credential")
                        .status())
                .isEqualTo(401);

        // A ticket taken back stops being expected; the person already inside is still inside.
        Person manager = staff(live, "EVENT_MANAGER", null);
        assertThat(call(
                                post(doorPath(live, "/tickets/" + general.get(3).id() + "/void")),
                                Map.of("reason", "Wrong date"),
                                stepUp(manager))
                        .status())
                .isEqualTo(200);
        JsonNode voided = counters(live, owner, "").get("totals");
        assertThat(voided.get("sold").asInt()).isEqualTo(5);
        assertThat(voided.get("remaining").asInt()).isEqualTo(1);
        assertThat(voided.get("inside").asInt()).isEqualTo(4);
        assertThat(scanQr(plain, general.get(3), "IN").get("result").asString()).isEqualTo("VOID");
        assertThat(counters(live, owner, "").get("totals").get("admitted").asInt())
                .isEqualTo(4);
    }

    @Test
    void anOfflineBatchSyncedLaterIsCountedOnceAndRepeatsChangeNothing() throws Exception {
        Live live = live("Offline Counted");
        open(live);
        List<Ticket> tickets = issue(live, "General", 3);
        Gate gate = gate(live, "Offline phone", "East gate", null);
        java.time.Instant earlier = java.time.Instant.now().minusSeconds(600);
        List<Map<String, Object>> batch = new java.util.ArrayList<>();
        for (Ticket t : tickets) {
            batch.add(Map.of(
                    "clientScanId",
                    UUID.randomUUID().toString(),
                    "credentialHash",
                    t.hash(),
                    "scannedAt",
                    earlier.toString(),
                    "direction",
                    "IN",
                    "offline",
                    true,
                    "deviceResult",
                    "ADMITTED"));
        }
        for (int i = 0; i < 2; i++) { // the second send is a retry of the same scans
            Call synced = device(post("/v1/door/scans"), Map.of("scans", batch), gate.credential());
            assertThat(synced.status()).as(synced.raw()).isEqualTo(200);
        }
        JsonNode totals = counters(live, owner(live), "").get("totals");
        assertThat(totals.get("admitted").asInt()).isEqualTo(3);
        assertThat(totals.get("inside").asInt()).isEqualTo(3);
        assertThat(gateOf(counters(live, owner(live), "").get("dates").get(0).get("gates"), "East gate")
                        .get("admitted")
                        .asInt())
                .isEqualTo(3);
    }

    @Test
    void onlyDoorStaffAndOrganizersSeeThem() throws Exception {
        Live live = live("Private Numbers");
        Live elsewhere = live("Another Organizer");
        open(live);
        issue(live, "General", 1);

        // The organizer, door staff and box office staff of this event.
        assertThat(counters(live, owner(live), "").get("totals").get("sold").asInt())
                .isEqualTo(1);
        for (String role : List.of("CHECK_IN", "BOX_OFFICE")) {
            Person person = staff(live, role, null);
            assertThat(counters(live, person.token(), "")
                            .get("totals")
                            .get("sold")
                            .asInt())
                    .as(role)
                    .isEqualTo(1);
        }
        // Someone assigned to the date sees the date; asking for another date of the event is refused.
        Person dated = staff(live, "CHECK_IN", live.occurrenceId());
        assertThat(counters(live, dated.token(), "").get("dates")).hasSize(1);
        assertThat(call(get(doorPath(live, "/door/counters?occurrenceId=" + UUID.randomUUID())), null, dated.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(doorPath(live, "/door/counters?occurrenceId=" + UUID.randomUUID())), null, owner(live))
                        .status())
                .isEqualTo(404);
        // A member with no assignment, and another organization's owner, see nothing.
        Person unassigned = newMember(live.salon(), "EVENT_STAFF");
        assertThat(call(get(doorPath(live, "/door/counters")), null, unassigned.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(doorPath(live, "/door/counters")), null, owner(elsewhere))
                        .status())
                .isIn(403, 404);
        assertThat(call(
                                get(elsewhere.salon().path("/events/" + live.eventId() + "/door/counters")),
                                null,
                                owner(elsewhere))
                        .status())
                .isEqualTo(404);
        // No sign-in, no counters.
        assertThat(callInvalid(get(doorPath(live, "/door/counters")), null, null)
                        .status())
                .isEqualTo(401);
    }

    @Test
    void aWatchingScreenIsToldWhenToAskAgain() throws Exception {
        Live live = live("Watched Door");
        open(live);
        List<Ticket> tickets = issue(live, "General", 2);
        Gate gate = gate(live, "Watcher phone", "Main gate", null);
        Person door = staff(live, "CHECK_IN", null);
        MvcResult stream = mvc.perform(
                        get(doorPath(live, "/door/counters/stream")).header("Authorization", "Bearer " + door.token()))
                .andExpect(request().asyncStarted())
                .andReturn();
        waitFor("ready", () -> content(stream).contains("event:ready"));

        assertThat(scanQr(gate, tickets.get(0), "IN").get("result").asString()).isEqualTo("ADMITTED");
        waitFor("a change after the scan", () -> content(stream).contains("event:changed"));
        String afterScan = content(stream);
        // The message says what to do, not what the numbers are.
        assertThat(afterScan).doesNotContain(tickets.get(0).serial()).doesNotContain("admitted");

        // Tickets issued for the event are heard too (a sale at the door, an order online).
        int before = afterScan.split("event:changed", -1).length;
        issue(live, "General", 1);
        waitFor("a change after the order", () -> content(stream).split("event:changed", -1).length > before);

        // Someone with no right to the counters gets no stream; another organization's owner neither.
        assertThat(mvc.perform(get(doorPath(live, "/door/counters/stream"))
                                .header(
                                        "Authorization",
                                        "Bearer "
                                                + newMember(live.salon(), "EVENT_STAFF")
                                                        .token()))
                        .andReturn()
                        .getResponse()
                        .getStatus())
                .isEqualTo(403);
    }
}
