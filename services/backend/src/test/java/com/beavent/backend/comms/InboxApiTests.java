package com.beavent.backend.comms;

import static com.beavent.backend.comms.NotificationsApiTests.waitFor;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.scheduling.SchedulingTestSupport;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** The in-app inbox (plan step 8.4): what a person was sent, kept as items they can read, page through and remove. */
class InboxApiTests extends SchedulingTestSupport {

    Call book(Shop shop, String hhmm, Person person) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("items", List.of(item(shop.variant(), shop.abebe())));
        body.put("start", at(day(), hhmm).toInstant().toString());
        Call held = call(post("/v1/public/locations/" + shop.salon().location1() + "/holds"), body, null);
        assertThat(held.status()).as(String.valueOf(held.body())).isEqualTo(201);
        Call booked = call(
                post("/v1/me/appointments"),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "holdId", held.text("holdId"),
                        "holderKey", held.text("holderKey")),
                person.token());
        assertThat(booked.status()).as(String.valueOf(booked.body())).isEqualTo(201);
        return booked;
    }

    JsonNode inbox(Person person, String query) throws Exception {
        Call c = call(get("/v1/me/inbox" + query), null, person.token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    int unread(Person person) throws Exception {
        return call(get("/v1/me/inbox/unread"), null, person.token())
                .body()
                .get("unread")
                .asInt();
    }

    /** The inbox once it holds an item with this code (the dispatcher plans messages a moment after the event). */
    JsonNode inboxWith(Person person, String code) throws Exception {
        waitFor(code + " in the inbox", () -> {
            try {
                for (JsonNode item : inbox(person, "").get("items")) {
                    if (code.equals(item.get("code").asString())) return true;
                }
                return false;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        for (JsonNode item : inbox(person, "").get("items")) {
            if (code.equals(item.get("code").asString())) return item;
        }
        throw new AssertionError(code);
    }

    @Test
    void aConfirmationIsInTheInboxWithItsTargetAndCanBeReadAndRemoved() throws Exception {
        Shop shop = shop();
        Person ana = newPerson();
        String visit = book(shop, "10:00", ana).text("id");

        JsonNode item = inboxWith(ana, "APPOINTMENT_CONFIRMED");
        assertThat(item.get("read").asBoolean()).isFalse();
        assertThat(item.get("body").asString()).contains("confirmed");
        assertThat(item.get("title").asString()).contains("booking");
        assertThat(item.get("target").get("type").asString()).isEqualTo("APPOINTMENT");
        assertThat(item.get("target").get("id").asString()).isEqualTo(visit);
        assertThat(unread(ana)).isEqualTo(1);
        assertThat(inbox(ana, "").get("unread").asInt()).isEqualTo(1);

        // The same item in Amharic.
        JsonNode am = inbox(ana, "?language=am").get("items").get(0);
        assertThat(am.get("body").asString()).contains("ተረጋግጧል");

        // Reading it (twice) clears the count; "unread only" is then empty.
        String id = item.get("id").asString();
        assertThat(call(post("/v1/me/inbox/" + id + "/read"), null, ana.token()).status())
                .isEqualTo(204);
        assertThat(call(post("/v1/me/inbox/" + id + "/read"), null, ana.token()).status())
                .isEqualTo(204);
        assertThat(unread(ana)).isZero();
        assertThat(inbox(ana, "?unreadOnly=true").get("items")).isEmpty();
        assertThat(inbox(ana, "").get("items").get(0).get("read").asBoolean()).isTrue();

        // Someone else cannot read or remove it, and does not see it.
        Person ben = newPerson();
        assertThat(call(post("/v1/me/inbox/" + id + "/read"), null, ben.token()).status())
                .isEqualTo(404);
        assertThat(call(delete("/v1/me/inbox/" + id), null, ben.token()).status())
                .isEqualTo(404);
        assertThat(inbox(ben, "").get("items")).isEmpty();

        // Removing it takes it off the list; the notification stays on record.
        assertThat(call(delete("/v1/me/inbox/" + id), null, ana.token()).status())
                .isEqualTo(204);
        assertThat(inbox(ana, "").get("items")).isEmpty();
        assertThat(call(delete("/v1/me/inbox/" + id), null, ana.token()).status())
                .isEqualTo(404);
        assertThat(system.fetchCount(
                        org.jooq.impl.DSL.table("comms.notifications"),
                        org.jooq.impl.DSL.field("id", UUID.class).eq(UUID.fromString(id))))
                .isEqualTo(1);
    }

    @Test
    void aReminderAppearsWhenItIsDueAndAMessageThatNoLongerAppliedNever() throws Exception {
        Shop shop = shop();
        Person cleo = newPerson();
        String visit = book(shop, "10:00", cleo).text("id");
        inboxWith(cleo, "APPOINTMENT_CONFIRMED");

        // Not due yet: not in the inbox.
        UUID reminder = system.resultQuery(
                        "SELECT id FROM comms.notifications WHERE template_code = 'APPOINTMENT_REMINDER_2H'"
                                + " AND data->>'appointmentId' = ?",
                        visit)
                .fetchOne(0, UUID.class);
        assertThat(reminder).isNotNull();
        assertThat(codes(inbox(cleo, ""))).doesNotContain("APPOINTMENT_REMINDER_2H");
        system.execute("UPDATE comms.notifications SET send_after = now() WHERE id = ?", reminder);
        inboxWith(cleo, "APPOINTMENT_REMINDER_2H");

        // A review request for a visit that was reviewed first is suppressed and stays out.
        for (String status : List.of("ARRIVED", "IN_PROGRESS", "COMPLETED")) {
            Call c = call(
                    post(shop.salon().path("/appointments/" + visit + "/status")),
                    Map.of("status", status),
                    shop.salon().owner().token());
            assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        }
        waitFor("the review request", () -> requestFor(visit) != null);
        UUID request = requestFor(visit);
        assertThat(call(post("/v1/me/appointments/" + visit + "/review"), Map.of("rating", 4), cleo.token())
                        .status())
                .isEqualTo(201);
        system.execute("UPDATE comms.notifications SET send_after = now() WHERE id = ?", request);
        waitFor(
                "the request to be handled",
                () -> system.resultQuery("SELECT 1 FROM comms.deliveries WHERE notification_id = ?", request)
                        .fetch()
                        .isNotEmpty());
        assertThat(codes(inbox(cleo, ""))).doesNotContain("APPOINTMENT_REVIEW_REQUEST");
    }

    UUID requestFor(String visit) {
        return system.resultQuery(
                        "SELECT id FROM comms.notifications WHERE template_code = 'APPOINTMENT_REVIEW_REQUEST'"
                                + " AND data->>'appointmentId' = ?",
                        visit)
                .fetchOne(0, UUID.class);
    }

    static List<String> codes(JsonNode page) {
        List<String> codes = new ArrayList<>();
        page.get("items").forEach(i -> codes.add(i.get("code").asString()));
        return codes;
    }

    @Test
    void theListPagesNewestFirstAndSkipsMarketing() throws Exception {
        Shop shop = shop();
        Person dan = newPerson();
        book(shop, "10:00", dan);
        JsonNode first = inboxWith(dan, "APPOINTMENT_CONFIRMED");
        UUID source = UUID.fromString(first.get("id").asString());

        // Four more copies, older and older, plus a campaign message that must not show.
        for (int i = 1; i <= 4; i++) {
            copy(source, "APPOINTMENT_CONFIRMED", Instant.now().minusSeconds(3600L * i), "page" + i);
        }
        copy(source, "MARKETING_CAMPAIGN", Instant.now().minusSeconds(60), "campaign");

        JsonNode page1 = inbox(dan, "?limit=2");
        assertThat(page1.get("items")).hasSize(2);
        assertThat(page1.get("items").get(0).get("id").asString()).isEqualTo(source.toString());
        assertThat(page1.get("unread").asInt()).isEqualTo(5);
        String cursor = page1.get("nextCursor").asString();
        JsonNode page2 = inbox(dan, "?limit=2&cursor=" + cursor);
        JsonNode page3 = inbox(dan, "?limit=2&cursor=" + page2.get("nextCursor").asString());
        assertThat(page2.get("items")).hasSize(2);
        assertThat(page3.get("items")).hasSize(1);
        assertThat(page3.has("nextCursor")).isFalse();
        List<Instant> times = new ArrayList<>();
        for (JsonNode page : List.of(page1, page2, page3)) {
            page.get("items")
                    .forEach(i -> times.add(Instant.parse(i.get("receivedAt").asString())));
        }
        assertThat(times).isSortedAccordingTo(java.util.Comparator.reverseOrder());
        assertThat(call(get("/v1/me/inbox?cursor=nonsense"), null, dan.token()).status())
                .isEqualTo(400);

        // Read everything at once.
        assertThat(call(post("/v1/me/inbox/read-all"), null, dan.token()).status())
                .isEqualTo(204);
        assertThat(unread(dan)).isZero();
    }

    /**
     * A copy of a notification (and a sent delivery) as if it arrived at another time. One statement: the dispatcher
     * runs every 300 ms and sends any notification that has no delivery yet, so a notification inserted first and its
     * delivery second could be sent in between (and the second insert failed with a duplicate key).
     */
    void copy(UUID source, String code, Instant at, String key) {
        UUID id = UUID.randomUUID();
        system.execute(
                "WITH copy AS (INSERT INTO comms.notifications (id, org_id, recipient_user_id, recipient_customer_id,"
                        + " category, template_code, data, dedupe_key, send_after)"
                        + " SELECT ?::uuid, org_id, recipient_user_id, recipient_customer_id, category, ?::text, data,"
                        + " ?::text, ?::timestamptz FROM comms.notifications WHERE id = ? RETURNING id, org_id)"
                        + " INSERT INTO comms.deliveries (org_id, notification_id, channel, destination_masked, status)"
                        + " SELECT org_id, id, 'SMS', '-', 'SENT' FROM copy",
                id,
                code,
                key + ":" + id,
                java.time.OffsetDateTime.ofInstant(at, java.time.ZoneOffset.UTC),
                source);
    }

    @Test
    void theInboxNeedsASignedInPerson() throws Exception {
        assertThat(call(get("/v1/me/inbox"), null, null).status()).isEqualTo(401);
        assertThat(call(get("/v1/me/inbox/unread"), null, null).status()).isEqualTo(401);
        assertThat(call(post("/v1/me/inbox/read-all"), null, null).status()).isEqualTo(401);
    }
}
