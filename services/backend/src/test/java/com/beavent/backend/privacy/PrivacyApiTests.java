package com.beavent.backend.privacy;

import static com.beavent.db.comms.Tables.NOTIFICATIONS;
import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_PROFILES;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.AUDIT_LOG;
import static com.beavent.db.platform.Tables.DATA_SUBJECT_REQUESTS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTimes;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * B6: a person downloads their data, deletes their account and pauses it. The risks are another person's data (nobody
 * can see, download or delete someone else's), a stolen session (a fresh code for the download and the deletion),
 * money (bookings, orders and payments are kept, without the person's name) and a number that cannot sign up again.
 */
class PrivacyApiTests extends ApiTestSupport {

    @Autowired
    PrivacySweeps sweeps;

    // --- helpers ----------------------------------------------------------------------------------------------

    UUID userId(Person person) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
    }

    JsonNode overview(Person person) throws Exception {
        Call c = call(get("/v1/me/privacy"), null, person.token());
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    int notices(UUID user, String template) {
        return system.fetchCount(
                NOTIFICATIONS, NOTIFICATIONS.RECIPIENT_USER_ID.eq(user), NOTIFICATIONS.TEMPLATE_CODE.eq(template));
    }

    /** Moves a waiting deletion to its due day. */
    void graceOver(UUID user) {
        system.update(DATA_SUBJECT_REQUESTS)
                .set(DATA_SUBJECT_REQUESTS.SCHEDULED_FOR, OffsetDateTime.now().minusMinutes(1))
                .where(
                        DATA_SUBJECT_REQUESTS.USER_ID.eq(user),
                        DATA_SUBJECT_REQUESTS.KIND.eq("ERASURE"),
                        DATA_SUBJECT_REQUESTS.STATUS.in("SCHEDULED", "POSTPONED"))
                .execute();
    }

    Map<String, Object> en() {
        return Map.of("language", "en");
    }

    /** The files of a ZIP by name. */
    static Map<String, String> unzip(byte[] zip) throws Exception {
        Map<String, String> files = new HashMap<>();
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(zip), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                files.put(entry.getName(), new String(in.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return files;
    }

    String moderator() throws Exception {
        Person person = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(person))
                .set(USER_STAFF_ROLES.ROLE_CODE, "MODERATOR")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        return signInWithOtp(person.phone(), "ADMIN_CONSOLE").text("accessToken");
    }

    /** A published event with one free ticket type, ten days from now; returns {organizer slug, event slug, type}. */
    String[] freeEvent() throws Exception {
        Salon salon = newSalon("Privacy " + UUID.randomUUID().toString().substring(0, 6));
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String token = salon.owner().token();
        String id = call(
                        post(salon.path("/events")),
                        Map.of("title", "Open Night", "category", "MUSIC", "kind", "SINGLE", "sourceLanguage", "en"),
                        token)
                .text("id");
        call(
                put(salon.path("/events/" + id + "/translations/en")),
                Map.of("title", "Open Night", "summary", "A night out.", "description", "Come."),
                token);
        Instant start = TestTimes.addisMorning(10);
        call(
                put(salon.path("/events/" + id + "/schedule")),
                Map.of(
                        "startsAt",
                        start.toString(),
                        "endsAt",
                        start.plus(3, ChronoUnit.HOURS).toString(),
                        "timezone",
                        "Africa/Addis_Ababa"),
                token);
        call(
                put(salon.path("/events/" + id + "/venue")),
                Map.of("locationId", salon.location1().toString()),
                token);
        Map<String, Object> type = new HashMap<>();
        type.put("name", Map.of("en", "Open door"));
        type.put("pricing", "FREE");
        type.put("priceMinor", 0);
        type.put("quantity", 20);
        assertThat(call(post(salon.path("/events/" + id + "/ticket-types")), type, token)
                        .status())
                .isEqualTo(201);
        call(post(salon.path("/events/" + id + "/submit")), Map.of(), token);
        if (!call(get(salon.path("/events/" + id)), null, token).text("status").equals("PUBLISHED")) {
            assertThat(call(
                                    post("/v1/admin/events/" + id + "/decision"),
                                    Map.of("decision", "APPROVE", "reason", "Clear and complete."),
                                    moderator())
                            .status())
                    .isEqualTo(200);
        }
        String slug = call(get(salon.path("/events/" + id)), null, token).text("slug");
        String typeId = call(get("/v1/public/events/" + orgSlug + "/" + slug + "/tickets"), null, null)
                .body()
                .get("items")
                .get(0)
                .get("id")
                .asString();
        return new String[] {orgSlug, slug, typeId, id};
    }

    void takeTicket(String[] event, Person buyer) throws Exception {
        Call placed = call(
                post("/v1/me/event-orders"),
                Map.of(
                        "organizerSlug",
                        event[0],
                        "eventSlug",
                        event[1],
                        "items",
                        List.of(Map.of("ticketTypeId", event[2], "quantity", 1))),
                buyer.token());
        assertThat(placed.status()).as(placed.raw()).isIn(200, 201);
    }

    /** The event took place (its date moved into the past). */
    void eventOver(String eventId) {
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days',"
                        + " status = 'COMPLETED' WHERE event_id = ?::uuid",
                eventId);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void downloadAndDeletionNeedAFreshCode() throws Exception {
        Person person = newPerson();
        Call export = call(post("/v1/me/data-exports"), en(), person.token());
        assertThat(export.status()).isEqualTo(403);
        assertThat(export.text("code")).isEqualTo("STEP_UP_REQUIRED");
        Call deletion = call(post("/v1/me/deletion"), en(), person.token());
        assertThat(deletion.status()).isEqualTo(403);
        assertThat(deletion.text("code")).isEqualTo("STEP_UP_REQUIRED");
        Call link = call(post("/v1/me/data-exports/" + UUID.randomUUID() + "/link"), null, person.token());
        assertThat(link.status()).isEqualTo(403);
        // A code from ten minutes ago is not fresh: the short-lived token has run out.
        assertThat(call(post("/v1/me/deletion"), en(), staleStepUp(person)).status())
                .isEqualTo(401);
        assertThat(system.fetchCount(DATA_SUBJECT_REQUESTS, DATA_SUBJECT_REQUESTS.USER_ID.eq(userId(person))))
                .isZero();
    }

    @Test
    void theDownloadHoldsThePersonsOwnDataAndNoSecrets() throws Exception {
        Person person = newPerson();
        Person other = newPerson();
        UUID me = userId(person);
        assertThat(call(
                                patch("/v1/me"),
                                Map.of("firstName", "Hana", "lastName", "Tesfaye", "preferredLanguage", "en"),
                                person.token())
                        .status())
                .isEqualTo(200);
        call(patch("/v1/me"), Map.of("firstName", "Other", "lastName", "Person"), other.token());

        String step = stepUp(person);
        Call asked = call(post("/v1/me/data-exports"), en(), step);
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        assertThat(asked.text("status")).isEqualTo("QUEUED");
        String exportId = asked.text("id");
        // Asking again while it is made is the same download.
        assertThat(call(post("/v1/me/data-exports"), en(), step).text("id")).isEqualTo(exportId);

        assertThat(sweeps.buildExports(Instant.now())).isGreaterThanOrEqualTo(1);
        JsonNode view = overview(person);
        assertThat(view.get("exports").get(0).get("id").asString()).isEqualTo(exportId);
        assertThat(view.get("exports").get(0).get("status").asString()).isEqualTo("READY");
        assertThat(view.get("exports").get(0).has("expiresAt")).isTrue();
        assertThat(notices(me, "SECURITY_DATA_EXPORT_READY")).isEqualTo(1);

        // Someone else cannot open it, even with a fresh code of their own.
        Call stolen = call(post("/v1/me/data-exports/" + exportId + "/link"), null, stepUp(other));
        assertThat(stolen.status()).isEqualTo(404);
        // Nor without a fresh code of the owner.
        assertThat(call(post("/v1/me/data-exports/" + exportId + "/link"), null, person.token())
                        .status())
                .isEqualTo(403);

        Call link = call(post("/v1/me/data-exports/" + exportId + "/link"), null, step);
        assertThat(link.status()).as(link.raw()).isEqualTo(200);
        assertThat(system.fetchCount(
                        AUDIT_LOG, AUDIT_LOG.ACTION.eq("privacy.export_downloaded"), AUDIT_LOG.TARGET_ID.eq(exportId)))
                .isEqualTo(1);
        HttpResponse<byte[]> file = HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(URI.create(link.text("url")))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofByteArray());
        assertThat(file.statusCode()).isEqualTo(200);
        Map<String, String> files = unzip(file.body());
        assertThat(files).containsKeys("beavent-data.json", "beavent-data.html");
        String text = files.get("beavent-data.json");
        JsonNode data = json.readTree(text);
        assertThat(data.get("format").asString()).isEqualTo("beavent.personal-data.v1");
        assertThat(data.get("profile").get("phone").asString()).isEqualTo(person.phone());
        assertThat(data.get("profile").get("givenName").asString()).isEqualTo("Hana");
        assertThat(data.get("sessions")).isNotEmpty();
        assertThat(data.get("devices")).isNotEmpty();
        assertThat(data.has("bookings") && data.has("orders") && data.has("payments") && data.has("refunds"))
                .isTrue();
        assertThat(data.has("giftCards") && data.has("vendorBookings") && data.has("inbox"))
                .isTrue();
        // Nothing of the other person, and no secret: tokens, hashes, push tokens.
        assertThat(text).doesNotContain(other.phone(), "Other", person.token(), "test-" + person.phone());
        assertThat(text).doesNotContainIgnoringCase("hash").doesNotContainIgnoringCase("secret");
        assertThat(text).doesNotContain("pushToken", "refreshToken", "installationId");
        assertThat(files.get("beavent-data.html")).contains("Hana", "Your Beavent data");
    }

    @Test
    void downloadsAreLimitedPerDay() throws Exception {
        Person person = newPerson();
        String step = stepUp(person);
        for (int i = 0; i < 2; i++) {
            assertThat(call(post("/v1/me/data-exports"), en(), step).status()).isEqualTo(202);
            // Built before the next ask (one at a time).
            system.update(DATA_SUBJECT_REQUESTS)
                    .set(DATA_SUBJECT_REQUESTS.STATUS, "COMPLETED")
                    .where(
                            DATA_SUBJECT_REQUESTS.USER_ID.eq(userId(person)),
                            DATA_SUBJECT_REQUESTS.STATUS.eq("RECEIVED"))
                    .execute();
        }
        Call third = call(post("/v1/me/data-exports"), en(), step);
        assertThat(third.status()).isEqualTo(429);
        assertThat(third.body().get("retryAfterSeconds").asLong()).isPositive();
        JsonNode view = overview(person);
        assertThat(view.get("exportsLeft").asInt()).isZero();
        assertThat(view.has("nextExportAt")).isTrue();
    }

    @Test
    void openItemsRefuseTheDeletion() throws Exception {
        // The only owner of a business.
        Salon salon = newSalon("Sole Owner " + UUID.randomUUID().toString().substring(0, 6));
        Person owner = salon.owner();
        JsonNode view = overview(owner);
        assertThat(view.get("blockers").get(0).get("kind").asString()).isEqualTo("SOLE_OWNER");
        assertThat(view.get("blockers").get(0).get("names").get(0).asString()).startsWith("Sole Owner");
        Call refused = call(post("/v1/me/deletion"), en(), stepUp(owner));
        assertThat(refused.status()).as(refused.raw()).isEqualTo(409);
        assertThat(refused.text("reason")).isEqualTo("OPEN_OBLIGATIONS");
        assertThat(refused.body().get("blockers").get(0).get("kind").asString()).isEqualTo("SOLE_OWNER");

        // An upcoming ticket.
        String[] event = freeEvent();
        Person fan = newPerson();
        takeTicket(event, fan);
        Call ticketRefused = call(post("/v1/me/deletion"), en(), stepUp(fan));
        assertThat(ticketRefused.status()).isEqualTo(409);
        assertThat(ticketRefused.body().get("blockers").get(0).get("kind").asString())
                .isEqualTo("UPCOMING_TICKET");

        // A staff member.
        Person staff = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(staff))
                .set(USER_STAFF_ROLES.ROLE_CODE, "SUPPORT_AGENT")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        Call staffRefused = call(post("/v1/me/deletion"), en(), stepUp(staff));
        assertThat(staffRefused.status()).isEqualTo(409);
        assertThat(staffRefused.body().get("blockers").get(0).get("kind").asString())
                .isEqualTo("STAFF_ROLE");
        for (Person p : List.of(owner, fan, staff)) {
            assertThat(system.fetchCount(DATA_SUBJECT_REQUESTS, DATA_SUBJECT_REQUESTS.USER_ID.eq(userId(p))))
                    .isZero();
        }
    }

    @Test
    void theGracePeriodCanBeCancelledAndRestoresThePause() throws Exception {
        Person person = newPerson();
        UUID me = userId(person);
        Call asked = call(post("/v1/me/deletion"), en(), stepUp(person));
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        assertThat(asked.text("status")).isEqualTo("SCHEDULED");
        Instant at = Instant.parse(asked.text("scheduledFor"));
        assertThat(at)
                .isBetween(
                        Instant.now().plus(Duration.ofDays(14)).minusSeconds(120),
                        Instant.now().plus(Duration.ofDays(14)));
        assertThat(notices(me, "SECURITY_DELETION_SCHEDULED")).isEqualTo(1);
        JsonNode view = overview(person);
        assertThat(view.get("paused").asBoolean()).isTrue();
        assertThat(view.get("deletion").get("status").asString()).isEqualTo("SCHEDULED");
        assertThat(view.get("gracePeriodDays").asInt()).isEqualTo(14);

        // Signed in again, the person keeps the account.
        Call kept = call(post("/v1/me/deletion/cancel"), null, person.token());
        assertThat(kept.status()).as(kept.raw()).isEqualTo(200);
        assertThat(kept.body().get("paused").asBoolean()).isFalse();
        assertThat(kept.body().has("deletion")).isFalse();
        assertThat(notices(me, "SECURITY_DELETION_CANCELLED")).isEqualTo(1);
        assertThat(call(post("/v1/me/deletion/cancel"), null, person.token()).status())
                .isEqualTo(404);
        // Nothing happens on the due day.
        graceOver(me);
        sweeps.runErasures(Instant.now());
        assertThat(system.fetchValue(USERS.STATUS, USERS.ID.eq(me))).isEqualTo("ACTIVE");

        // A pause the person chose stays when a later deletion is cancelled.
        assertThat(call(put("/v1/me/pause"), null, person.token())
                        .body()
                        .get("paused")
                        .asBoolean())
                .isTrue();
        call(post("/v1/me/deletion"), en(), stepUp(person));
        assertThat(call(post("/v1/me/deletion/cancel"), null, person.token())
                        .body()
                        .get("paused")
                        .asBoolean())
                .isTrue();
        assertThat(call(delete("/v1/me/pause"), null, person.token())
                        .body()
                        .get("paused")
                        .asBoolean())
                .isFalse();
    }

    @Test
    void erasureKeepsTheMoneyRecordsWithoutThePersonAndFreesTheNumber() throws Exception {
        String[] event = freeEvent();
        Person person = newPerson();
        UUID me = userId(person);
        call(patch("/v1/me"), Map.of("firstName", "Selam", "lastName", "Bekele"), person.token());
        takeTicket(event, person);
        eventOver(event[3]);
        UUID order = system.resultQuery("SELECT id FROM commerce.orders WHERE buyer_user_id = ?", me)
                .fetchOne(0, UUID.class);
        system.execute(
                "UPDATE commerce.orders SET buyer_name = 'Selam Bekele', buyer_note = 'aisle seat' WHERE id = ?",
                order);

        Call asked = call(post("/v1/me/deletion"), en(), stepUp(person));
        assertThat(asked.status()).as(asked.raw()).isEqualTo(202);
        // Before the due day nothing happens.
        assertThat(sweeps.runErasures(Instant.now())).isZero();
        graceOver(me);
        assertThat(sweeps.runErasures(Instant.now())).isGreaterThanOrEqualTo(1);

        assertThat(system.fetchValue(
                        DATA_SUBJECT_REQUESTS.STATUS,
                        DATA_SUBJECT_REQUESTS.USER_ID.eq(me).and(DATA_SUBJECT_REQUESTS.KIND.eq("ERASURE"))))
                .isEqualTo("COMPLETED");
        var user = system.selectFrom(USERS).where(USERS.ID.eq(me)).fetchSingle();
        assertThat(user.getStatus()).isEqualTo("CLOSED");
        assertThat(user.getPhoneE164()).isNull();
        assertThat(user.getEmail()).isNull();
        assertThat(system.fetchValue(USER_PROFILES.FIRST_NAME, USER_PROFILES.USER_ID.eq(me)))
                .isNull();
        // The order and the ticket stay, pointing at the closed account, without the name and the note.
        var kept = system.resultQuery(
                        "SELECT buyer_user_id, buyer_name, buyer_note, total_minor FROM commerce.orders WHERE id = ?",
                        order)
                .fetchSingle();
        assertThat(kept.get("buyer_user_id", UUID.class)).isEqualTo(me);
        assertThat(kept.get("buyer_name", String.class)).isNull();
        assertThat(kept.get("buyer_note", String.class)).isNull();
        assertThat(system.resultQuery(
                                "SELECT count(*)::int FROM events.tickets WHERE order_id = ? AND holder_name IS NULL",
                                order)
                        .fetchOne(0, Integer.class))
                .isEqualTo(1);
        // Signed out everywhere at once.
        assertThat(call(get("/v1/me"), null, person.token()).status()).isEqualTo(401);
        // The number signs up again as a new account.
        Call again = signInWithOtp(person.phone());
        assertThat(again.status()).as(again.raw()).isEqualTo(200);
        assertThat(userId(person)).isNotEqualTo(me);
        assertThat(system.fetchCount(
                        AUDIT_LOG,
                        AUDIT_LOG.ACTION.eq("privacy.account_erased"),
                        AUDIT_LOG.TARGET_ID.eq(asked.text("id"))))
                .isEqualTo(1);
        // Repeating changes nothing.
        assertThat(sweeps.runErasures(Instant.now())).isZero();
    }

    @Test
    void somethingOpenedInTheGracePeriodPostponesTheDeletion() throws Exception {
        String[] event = freeEvent();
        Person person = newPerson();
        UUID me = userId(person);
        assertThat(call(post("/v1/me/deletion"), en(), stepUp(person)).status()).isEqualTo(202);
        takeTicket(event, person);
        graceOver(me);
        sweeps.runErasures(Instant.now());
        assertThat(system.fetchValue(USERS.STATUS, USERS.ID.eq(me))).isEqualTo("ACTIVE");
        JsonNode deletion = overview(person).get("deletion");
        assertThat(deletion.get("status").asString()).isEqualTo("POSTPONED");
        assertThat(deletion.get("blockers").get(0).get("kind").asString()).isEqualTo("UPCOMING_TICKET");
        assertThat(notices(me, "SECURITY_DELETION_POSTPONED")).isEqualTo(1);
        // Once the event is over, the next look erases the account.
        eventOver(event[3]);
        graceOver(me);
        sweeps.runErasures(Instant.now());
        assertThat(system.fetchValue(USERS.STATUS, USERS.ID.eq(me))).isEqualTo("CLOSED");
    }

    @Test
    void staffSeeRequestsMaskedAndRetryAFailedOne() throws Exception {
        Person person = newPerson();
        UUID me = userId(person);
        assertThat(call(post("/v1/me/data-exports"), en(), stepUp(person)).status())
                .isEqualTo(202);
        UUID request = system.fetchValue(DATA_SUBJECT_REQUESTS.ID, DATA_SUBJECT_REQUESTS.USER_ID.eq(me));
        system.update(DATA_SUBJECT_REQUESTS)
                .set(DATA_SUBJECT_REQUESTS.STATUS, "FAILED")
                .set(DATA_SUBJECT_REQUESTS.ATTEMPTS, 5)
                .set(DATA_SUBJECT_REQUESTS.LAST_ERROR, "IllegalStateException")
                .where(DATA_SUBJECT_REQUESTS.ID.eq(request))
                .execute();

        Person staff = newPerson();
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(staff))
                .set(USER_STAFF_ROLES.ROLE_CODE, "OPS_ADMIN")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        String console = signInWithOtp(staff.phone(), "ADMIN_CONSOLE").text("accessToken");
        JsonNode mine = null;
        for (JsonNode item : allItems("/v1/admin/privacy-requests?status=FAILED", console)) {
            if (item.get("id").asString().equals(request.toString())) mine = item;
        }
        assertThat(mine).isNotNull();
        assertThat(mine.get("phone").asString()).contains("•").doesNotContain(person.phone());
        assertThat(mine.get("lastError").asString()).isEqualTo("IllegalStateException");

        // A person cannot use the staff list.
        assertThat(call(get("/v1/admin/privacy-requests"), null, person.token()).status())
                .isEqualTo(403);
        Call retried = call(
                post("/v1/admin/privacy-requests/" + request + "/retry"),
                Map.of("reason", "Storage was down."),
                console);
        assertThat(retried.status()).as(retried.raw()).isEqualTo(204);
        assertThat(system.fetchValue(DATA_SUBJECT_REQUESTS.STATUS, DATA_SUBJECT_REQUESTS.ID.eq(request)))
                .isEqualTo("RECEIVED");
        assertThat(call(
                                post("/v1/admin/privacy-requests/" + request + "/retry"),
                                Map.of("reason", "Storage was down."),
                                console)
                        .status())
                .isEqualTo(409);
        assertThat(system.fetchCount(
                        AUDIT_LOG,
                        AUDIT_LOG.ACTION.eq("privacy_request.retried"),
                        AUDIT_LOG.TARGET_ID.eq(request.toString())))
                .isEqualTo(1);
    }

    @Test
    void aPausedPersonGetsNoOptionalMessagesUntilTheyResume() throws Exception {
        Person person = newPerson();
        UUID me = userId(person);
        JsonNode paused = call(put("/v1/me/pause"), null, person.token()).body();
        assertThat(paused.get("paused").asBoolean()).isTrue();
        assertThat(system.fetchValue(USERS.PAUSED_AT, USERS.ID.eq(me))).isNotNull();
        // Repeating changes nothing.
        assertThat(call(put("/v1/me/pause"), null, person.token()).status()).isEqualTo(200);
        // A business's marketing message is not sent while paused.
        Salon salon = newSalon("Pause " + UUID.randomUUID().toString().substring(0, 6));
        UUID campaign = UUID.randomUUID();
        String token = "privacy-" + UUID.randomUUID();
        system.execute(
                "INSERT INTO marketing.campaigns (id, org_id, name, channel, audience, content, status)"
                        + " VALUES (?, ?, 'News', 'SMS', 'FOLLOWERS', '{}'::jsonb, 'SENDING')",
                campaign,
                salon.id());
        system.execute(
                "INSERT INTO marketing.campaign_recipients (org_id, campaign_id, user_id, destination_hash, status,"
                        + " token, channel) VALUES (?, ?, ?, 'test', 'QUEUED', ?, 'SMS')",
                salon.id(),
                campaign,
                me,
                token);
        UUID message = UUID.randomUUID();
        system.insertInto(NOTIFICATIONS)
                .set(NOTIFICATIONS.ID, message)
                .set(NOTIFICATIONS.ORG_ID, salon.id())
                .set(NOTIFICATIONS.RECIPIENT_USER_ID, me)
                .set(NOTIFICATIONS.CATEGORY, "MARKETING")
                .set(NOTIFICATIONS.TEMPLATE_CODE, "MARKETING_CAMPAIGN")
                .set(NOTIFICATIONS.DATA, org.jooq.JSONB.valueOf("{\"token\": \"" + token + "\", \"channel\": \"SMS\"}"))
                .execute();
        Instant deadline = Instant.now().plusSeconds(60);
        String error = null;
        while (error == null && Instant.now().isBefore(deadline)) {
            error = system.resultQuery("SELECT error FROM comms.deliveries WHERE notification_id = ?", message)
                    .fetchOne(0, String.class);
            if (error == null) Thread.sleep(250);
        }
        assertThat(error).isEqualTo("paused by the person");
        JsonNode resumed = call(delete("/v1/me/pause"), null, person.token()).body();
        assertThat(resumed.get("paused").asBoolean()).isFalse();
        assertThat(system.fetchCount(
                        AUDIT_LOG,
                        AUDIT_LOG.ACTION.in("privacy.paused", "privacy.unpaused"),
                        AUDIT_LOG.ACTOR_USER_ID.eq(me)))
                .isEqualTo(2);
    }
}
