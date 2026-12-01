package com.beavent.backend.events;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** Writing, dating, placing and publishing events (plan step 6.1). */
class EventsApiTests extends ApiTestSupport {

    @Autowired
    Events events;

    // --- helpers ----------------------------------------------------------------------------------------------

    String path(Salon salon, String rest) {
        return salon.path("/events" + rest);
    }

    Call create(Salon salon, String title, String kind) throws Exception {
        return call(
                post(path(salon, "")),
                Map.of("title", title, "category", "MUSIC", "kind", kind, "sourceLanguage", "en"),
                salon.owner().token());
    }

    String draft(Salon salon, String title) throws Exception {
        Call c = create(salon, title, "SINGLE");
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        return c.text("id");
    }

    Instant soon(int days) {
        return Instant.now().plus(days, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MINUTES);
    }

    Call schedule(Salon salon, String id, Instant start, Instant end) throws Exception {
        return call(
                put(path(salon, "/" + id + "/schedule")),
                Map.of("startsAt", start.toString(), "endsAt", end.toString(), "timezone", "Africa/Addis_Ababa"),
                salon.owner().token());
    }

    Call venueOwn(Salon salon, String id) throws Exception {
        return call(
                put(path(salon, "/" + id + "/venue")),
                Map.of("locationId", salon.location1().toString()),
                salon.owner().token());
    }

    Call translate(Salon salon, String id, String lang, String title, String summary) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("title", title);
        if (summary != null) body.put("summary", summary);
        body.put("description", "First paragraph.\n\nSecond paragraph.");
        return call(
                put(path(salon, "/" + id + "/translations/" + lang)),
                body,
                salon.owner().token());
    }

    /** A draft that has everything an event needs to be sent. */
    String ready(Salon salon, String title) throws Exception {
        String id = draft(salon, title);
        assertThat(translate(salon, id, "en", title, "A night of live jazz.").status())
                .isEqualTo(200);
        Instant start = soon(10);
        assertThat(schedule(salon, id, start, start.plus(3, ChronoUnit.HOURS)).status())
                .isEqualTo(200);
        assertThat(venueOwn(salon, id).status()).isEqualTo(200);
        return id;
    }

    Call submit(Salon salon, String id, Instant publishAt) throws Exception {
        return call(
                post(path(salon, "/" + id + "/submit")),
                publishAt == null ? Map.of() : Map.of("publishAt", publishAt.toString()),
                salon.owner().token());
    }

    JsonNode event(Salon salon, String id) throws Exception {
        Call c = call(get(path(salon, "/" + id)), null, salon.owner().token());
        assertThat(c.status()).isEqualTo(200);
        return c.body();
    }

    String staff(String roleCode) throws Exception {
        Person person = newPerson();
        UUID user = system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, user)
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(String.valueOf(signedIn.body())).isEqualTo(200);
        return signedIn.text("accessToken");
    }

    Call decide(String token, String id, String decision, String reason) throws Exception {
        return call(
                post("/v1/admin/events/" + id + "/decision"), Map.of("decision", decision, "reason", reason), token);
    }

    // --- writing ----------------------------------------------------------------------------------------------

    @Test
    void anOrganizerStartsADraftAndSeesWhatIsStillNeeded() throws Exception {
        Salon salon = newSalon("Fendika " + UUID.randomUUID().toString().substring(0, 6));
        Call created = create(salon, "Addis Jazz Night", "SINGLE");
        assertThat(created.status()).as(String.valueOf(created.body())).isEqualTo(201);
        assertThat(created.text("status")).isEqualTo("DRAFT");
        assertThat(created.text("slug")).isEqualTo("addis-jazz-night");
        assertThat(created.text("categoryCode")).isEqualTo("MUSIC");
        assertThat(created.text("currency")).isEqualTo("ETB");
        assertThat(created.body().get("translations").get("en").get("title").asString())
                .isEqualTo("Addis Jazz Night");

        // What is missing: the summary, the date and the place are required; cover and translations are not.
        Map<String, Boolean> met = new HashMap<>();
        Map<String, Boolean> required = new HashMap<>();
        for (JsonNode c : created.body().get("readiness")) {
            met.put(c.get("code").asString(), c.get("met").asBoolean());
            required.put(c.get("code").asString(), c.get("required").asBoolean());
        }
        assertThat(met)
                .containsEntry("DETAILS", false)
                .containsEntry("SCHEDULE", false)
                .containsEntry("VENUE", false);
        assertThat(required)
                .containsEntry("DETAILS", true)
                .containsEntry("COVER", false)
                .containsEntry("TRANSLATIONS", false);

        // The same title again gets its own address; it lists under drafts, not under upcoming.
        assertThat(create(salon, "Addis Jazz Night", "SINGLE").text("slug")).isEqualTo("addis-jazz-night-2");
        JsonNode drafts = call(
                        get(path(salon, "?tab=DRAFTS")), null, salon.owner().token())
                .body()
                .get("items");
        assertThat(drafts.size()).isEqualTo(2);
        assertThat(drafts.get(0).get("status").asString()).isEqualTo("DRAFT");
        assertThat(call(get(path(salon, "")), null, salon.owner().token())
                        .body()
                        .get("items")
                        .size())
                .isZero();

        // Bad input.
        assertThat(callInvalid(
                                post(path(salon, "")),
                                Map.of("title", "Hi", "category", "MUSIC", "kind", "SINGLE", "sourceLanguage", "en"),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                post(path(salon, "")),
                                Map.of(
                                        "title",
                                        "A good title",
                                        "category",
                                        "NOPE",
                                        "kind",
                                        "SINGLE",
                                        "sourceLanguage",
                                        "en"),
                                salon.owner().token())
                        .status())
                .isEqualTo(422);
        assertThat(callInvalid(
                                post(path(salon, "")),
                                Map.of(
                                        "title",
                                        "A good title",
                                        "category",
                                        "MUSIC",
                                        "kind",
                                        "SINGLE",
                                        "sourceLanguage",
                                        "fr"),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
    }

    @Test
    void textsContentSettingsAndTranslationsAreSavedAndChecked() throws Exception {
        Salon salon = newSalon("Writers " + UUID.randomUUID().toString().substring(0, 6));
        String id = draft(salon, "Poetry Evening");

        Call en = translate(salon, id, "en", "Poetry Evening", "Poems read by their writers.");
        assertThat(en.status()).as(String.valueOf(en.body())).isEqualTo(200);
        Call am = translate(salon, id, "am", "የግጥም ምሽት", "ገጣሚዎች ግጥማቸውን ያነባሉ።");
        assertThat(am.body().get("translations").get("am").get("title").asString())
                .isEqualTo("የግጥም ምሽት");
        assertThat(am.body().get("translations").get("en").get("description").asString())
                .isEqualTo("First paragraph.\n\nSecond paragraph.");
        assertThat(callInvalid(
                                put(path(salon, "/" + id + "/translations/fr")),
                                Map.of("title", "Soirée poésie"),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);

        // Agenda, line-up, FAQs, highlights, links.
        Map<String, Object> content = Map.of(
                "agenda", List.of(Map.of("time", "19:30", "title", Map.of("en", "Doors open", "am", "በር ይከፈታል"))),
                "lineup", List.of(Map.of("name", "Hana Tesfaye", "role", Map.of("en", "Host"))),
                "faqs",
                        List.of(Map.of(
                                "question",
                                Map.of("en", "Is there parking?"),
                                "answer",
                                Map.of("en", "Yes, behind the hall."))),
                "highlights", List.of(Map.of("en", "Live music")),
                "links", List.of(Map.of("label", "Instagram", "url", "https://instagram.com/example")));
        Call saved = call(
                put(path(salon, "/" + id + "/content")), content, salon.owner().token());
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        assertThat(saved.body().get("content").get("agenda").get(0).get("time").asString())
                .isEqualTo("19:30");
        assertThat(saved.body().get("content").get("lineup").get(0).get("name").asString())
                .isEqualTo("Hana Tesfaye");
        assertThat(call(
                                put(path(salon, "/" + id + "/content")),
                                Map.of("links", List.of(Map.of("label", "x", "url", "javascript:alert(1)"))),
                                salon.owner().token())
                        .status())
                .as("only web links")
                .isEqualTo(400);
        assertThat(callInvalid(
                                put(path(salon, "/" + id + "/content")),
                                Map.of("agenda", List.of(Map.of("time", "25:00", "title", Map.of("en", "x")))),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);

        // Settings: a custom refund policy needs its text; the age limit and order size are bounded.
        Map<String, Object> settings = new HashMap<>(Map.of(
                "refundPolicy",
                "UNTIL_7_DAYS",
                "maxTicketsPerOrder",
                8,
                "waitlist",
                true,
                "transfers",
                false,
                "askMarketingConsent",
                true,
                "minAge",
                18));
        Call s = call(
                put(path(salon, "/" + id + "/settings")),
                settings,
                salon.owner().token());
        assertThat(s.status()).as(String.valueOf(s.body())).isEqualTo(200);
        assertThat(s.body().get("settings").get("minAge").asInt()).isEqualTo(18);
        assertThat(s.body().get("settings").get("transfers").asBoolean()).isFalse();
        settings.put("refundPolicy", "CUSTOM");
        assertThat(call(
                                put(path(salon, "/" + id + "/settings")),
                                settings,
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        settings.put("refundPolicyText", "Refunds only if we cancel.");
        assertThat(call(
                                put(path(salon, "/" + id + "/settings")),
                                settings,
                                salon.owner().token())
                        .status())
                .isEqualTo(200);

        // A cover has to be an uploaded picture of this organization.
        assertThat(call(
                                put(path(salon, "/" + id + "/cover")),
                                Map.of("fileId", UUID.randomUUID().toString()),
                                salon.owner().token())
                        .status())
                .isEqualTo(422);
        assertThat(call(
                                put(path(salon, "/" + id + "/cover")),
                                Map.of(),
                                salon.owner().token())
                        .status())
                .isEqualTo(200);
    }

    @Test
    void theDateAndThePlaceAreCheckedAndAnOnlineLinkStaysSealed() throws Exception {
        Salon salon = newSalon("Dates " + UUID.randomUUID().toString().substring(0, 6));
        String id = draft(salon, "Open Air Concert");
        Instant start = soon(20);

        // The place needs the date first.
        assertThat(venueOwn(salon, id).status()).isEqualTo(422);

        // Dates: future, ordered, at most a day for a single event, doors not after the start.
        assertThat(schedule(salon, id, Instant.now().minus(1, ChronoUnit.DAYS), Instant.now())
                        .status())
                .isEqualTo(400);
        assertThat(schedule(salon, id, start, start.minus(1, ChronoUnit.HOURS)).status())
                .isEqualTo(400);
        assertThat(schedule(salon, id, start, start.plus(30, ChronoUnit.HOURS)).status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(salon, "/" + id + "/schedule")),
                                Map.of(
                                        "startsAt",
                                        start.toString(),
                                        "endsAt",
                                        start.plus(2, ChronoUnit.HOURS).toString(),
                                        "timezone",
                                        "Nowhere/Land"),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        Call ok = call(
                put(path(salon, "/" + id + "/schedule")),
                Map.of(
                        "startsAt",
                        start.toString(),
                        "endsAt",
                        start.plus(4, ChronoUnit.HOURS).toString(),
                        "timezone",
                        "Africa/Addis_Ababa",
                        "doorsOpenAt",
                        start.minus(30, ChronoUnit.MINUTES).toString()),
                salon.owner().token());
        assertThat(ok.status()).as(String.valueOf(ok.body())).isEqualTo(200);
        assertThat(ok.body().get("schedule").get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
        assertThat(schedule(
                                salon,
                                id,
                                start.plus(1, ChronoUnit.DAYS),
                                start.plus(1, ChronoUnit.DAYS).plus(2, ChronoUnit.HOURS))
                        .status())
                .as("changing the date again replaces it")
                .isEqualTo(200);
        assertThat(event(salon, id).get("schedule").get("occurrenceId").asString())
                .isEqualTo(ok.body().get("schedule").get("occurrenceId").asString());

        // Multi-day events span 2 to 14 days.
        String festival = call(
                        post(path(salon, "")),
                        Map.of(
                                "title",
                                "Timket Festival",
                                "category",
                                "MUSIC",
                                "kind",
                                "MULTI_DAY",
                                "sourceLanguage",
                                "en"),
                        salon.owner().token())
                .text("id");
        assertThat(schedule(salon, festival, start, start.plus(2, ChronoUnit.HOURS))
                        .status())
                .as("same day")
                .isEqualTo(400);
        assertThat(schedule(salon, festival, start, start.plus(15, ChronoUnit.DAYS))
                        .status())
                .isEqualTo(400);
        assertThat(schedule(salon, festival, start, start.plus(3, ChronoUnit.DAYS))
                        .status())
                .isEqualTo(200);

        // Own place; another business's place is not available; not both a place and a shared venue.
        Call own = venueOwn(salon, id);
        assertThat(own.status()).as(String.valueOf(own.body())).isEqualTo(200);
        assertThat(own.body().get("venue").get("type").asString()).isEqualTo("OWN_LOCATION");
        assertThat(own.text("format")).isEqualTo("IN_PERSON");
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("locationId", other.location1().toString()),
                                salon.owner().token())
                        .status())
                .isEqualTo(422);
        UUID shared = UUID.randomUUID();
        system.execute(
                "INSERT INTO tenant.places (id, name, kind, is_public_venue, country_code, landmark, timezone)"
                        + " VALUES (?, 'Fendika Cultural Center', 'VENUE', true, 'ET', 'Kazanchis, near the Ghion hotel', 'Africa/Addis_Ababa')",
                shared);
        // Shared venues can be searched by name, landmark or city; the desk has no event rights.
        JsonNode found = call(
                        get(salon.path("/event-venues?q=kazanchis")),
                        null,
                        salon.owner().token())
                .body()
                .get("items");
        assertThat(found.size()).isEqualTo(1);
        assertThat(found.get(0).get("name").asString()).isEqualTo("Fendika Cultural Center");
        assertThat(found.get(0).get("id").asString()).isEqualTo(shared.toString());
        assertThat(call(
                                get(salon.path("/event-venues?q=nothing-like-this")),
                                null,
                                salon.owner().token())
                        .body()
                        .get("items")
                        .size())
                .isZero();
        assertThat(call(
                                get(salon.path("/event-venues")),
                                null,
                                newMember(salon, "RECEPTIONIST").token())
                        .status())
                .isEqualTo(403);
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("locationId", salon.location1().toString(), "placeId", shared.toString()),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        Call sharedVenue = call(
                put(path(salon, "/" + id + "/venue")),
                Map.of("placeId", shared.toString()),
                salon.owner().token());
        assertThat(sharedVenue.status()).as(String.valueOf(sharedVenue.body())).isEqualTo(200);
        assertThat(sharedVenue.body().get("venue").get("placeName").asString()).isEqualTo("Fendika Cultural Center");
        assertThat(sharedVenue.body().get("venue").get("type").asString()).isEqualTo("SHARED_VENUE");
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("placeId", UUID.randomUUID().toString()),
                                salon.owner().token())
                        .status())
                .isEqualTo(422);

        // Online, or both (hybrid): the join link is sealed in the database and never in an answer.
        String link = "https://zoom.example/j/123456789?pwd=secret";
        Call hybrid = call(
                put(path(salon, "/" + id + "/venue")),
                Map.of(
                        "placeId",
                        shared.toString(),
                        "online",
                        Map.of("provider", "ZOOM", "url", link, "instructions", "Join five minutes early.")),
                salon.owner().token());
        assertThat(hybrid.status()).as(String.valueOf(hybrid.body())).isEqualTo(200);
        assertThat(hybrid.text("format")).isEqualTo("HYBRID");
        assertThat(hybrid.body().get("venue").get("onlineLinkSet").asBoolean()).isTrue();
        assertThat(hybrid.raw()).doesNotContain("zoom.example");
        assertThat(system.resultQuery(
                                "SELECT join_url_secret_ref FROM events.online_access WHERE org_id = ?", salon.id())
                        .fetchOne(0, String.class))
                .startsWith("box:v1:")
                .doesNotContain("zoom");
        // Changing only the instructions keeps the link; online without a link is refused.
        Call keep = call(
                put(path(salon, "/" + id + "/venue")),
                Map.of("online", Map.of("provider", "ZOOM", "instructions", "Join early.")),
                salon.owner().token());
        assertThat(keep.status()).as(String.valueOf(keep.body())).isEqualTo(200);
        assertThat(keep.text("format")).isEqualTo("ONLINE");
        assertThat(keep.body().get("venue").get("onlineLinkSet").asBoolean()).isTrue();
        assertThat(call(
                                put(path(salon, "/" + festival + "/venue")),
                                Map.of("online", Map.of("provider", "ZOOM")),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of(),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
    }

    // --- publishing -------------------------------------------------------------------------------------------

    @Test
    void aNewOrganizersFirstEventIsReviewedAndLaterOnesGoLiveAtOnceOrAtTheirTime() throws Exception {
        Salon salon = newSalon("Jazz " + UUID.randomUUID().toString().substring(0, 6));
        String id = draft(salon, "Not Ready Yet");

        // Missing parts are named.
        Call early = submit(salon, id, null);
        assertThat(early.status()).as(String.valueOf(early.body())).isEqualTo(422);
        assertThat(String.valueOf(early.body()))
                .contains("DETAILS")
                .contains("SCHEDULE")
                .contains("VENUE");

        String first = ready(salon, "Addis Jazz Night");
        Call sent = submit(salon, first, null);
        assertThat(sent.status()).as(String.valueOf(sent.body())).isEqualTo(200);
        assertThat(sent.text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(submit(salon, first, null).status()).as("already sent").isEqualTo(409);
        // While it waits it cannot be changed; taking it back lets the organizer edit again.
        assertThat(translate(salon, first, "am", "የጃዝ ምሽት", "ጃዝ ምሽት").status()).isEqualTo(409);
        assertThat(call(
                                post(path(salon, "/" + first + "/withdraw")),
                                null,
                                salon.owner().token())
                        .text("status"))
                .isEqualTo("DRAFT");
        assertThat(translate(salon, first, "am", "የጃዝ ምሽት", "የሙዚቃ ምሽት").status())
                .isEqualTo(200);
        assertThat(submit(salon, first, null).text("status")).isEqualTo("PENDING_REVIEW");

        // Staff see it, with who and when; the wrong staff cannot decide; a reason is needed.
        String moderator = staff("MODERATOR");
        JsonNode queue = call(get("/v1/admin/events"), null, moderator).body().get("items");
        JsonNode mine = null;
        for (JsonNode e : queue) {
            if (e.get("id").asString().equals(first)) mine = e;
        }
        assertThat(mine).as("in the queue").isNotNull();
        assertThat(mine.get("title").asString()).isEqualTo("Addis Jazz Night");
        assertThat(mine.get("categoryCode").asString()).isEqualTo("MUSIC");
        assertThat(call(get("/v1/admin/events"), null, staff("FINANCE")).status())
                .isEqualTo(403);
        assertThat(decide(staff("FINANCE"), first, "APPROVE", "Looks fine to me.")
                        .status())
                .isEqualTo(403);
        assertThat(callInvalid(
                                post("/v1/admin/events/" + first + "/decision"),
                                Map.of("decision", "APPROVE", "reason", "no"),
                                moderator)
                        .status())
                .isEqualTo(400);

        // Sent back with a reason: a draft the organizer can read the reason of and fix.
        Call back = decide(moderator, first, "REJECT", "The summary does not say what kind of jazz.");
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(200);
        assertThat(back.text("status")).isEqualTo("DRAFT");
        JsonNode sentBack = event(salon, first);
        assertThat(sentBack.get("status").asString()).isEqualTo("DRAFT");
        assertThat(sentBack.get("reviewNote").asString()).isEqualTo("The summary does not say what kind of jazz.");
        assertThat(decide(moderator, first, "APPROVE", "Already decided once.").status())
                .as("no longer waiting")
                .isEqualTo(409);

        // Fixed and sent again; approved: it is live.
        assertThat(translate(salon, first, "en", "Addis Jazz Night", "Live Ethio-jazz with a six-piece band.")
                        .status())
                .isEqualTo(200);
        assertThat(submit(salon, first, null).text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(event(salon, first).has("reviewNote"))
                .as("the note goes when it is sent again")
                .isFalse();
        Call approved = decide(moderator, first, "APPROVE", "Clear now, thank you.");
        assertThat(approved.status()).as(String.valueOf(approved.body())).isEqualTo(200);
        JsonNode live = event(salon, first);
        assertThat(live.get("status").asString()).isEqualTo("PUBLISHED");
        assertThat(live.has("publishedAt")).isTrue();
        assertThat(call(get(path(salon, "")), null, salon.owner().token())
                        .body()
                        .get("items")
                        .get(0)
                        .get("id")
                        .asString())
                .as("under upcoming")
                .isEqualTo(first);

        // Once published the date and place are not changed here, texts still can be; only a draft is deleted.
        Instant later = soon(30);
        assertThat(schedule(salon, first, later, later.plus(2, ChronoUnit.HOURS))
                        .status())
                .isEqualTo(409);
        assertThat(venueOwn(salon, first).status()).isEqualTo(409);
        assertThat(translate(salon, first, "en", "Addis Jazz Night", "Live Ethio-jazz, six musicians, one night.")
                        .status())
                .isEqualTo(200);
        assertThat(call(delete(path(salon, "/" + first)), null, salon.owner().token())
                        .status())
                .isEqualTo(409);

        // The organizer has a published event now: the next goes live without review, at once or at its time.
        String second = ready(salon, "Second Night");
        assertThat(submit(salon, second, null).text("status")).isEqualTo("PUBLISHED");
        String third = ready(salon, "Third Night");
        Instant at = Instant.now().plus(2, ChronoUnit.DAYS);
        Call scheduled = submit(salon, third, at);
        assertThat(scheduled.status()).as(String.valueOf(scheduled.body())).isEqualTo(200);
        assertThat(scheduled.text("status")).isEqualTo("SCHEDULED");
        assertThat(events.publishDue(Instant.now())).as("not yet").isZero();
        assertThat(events.publishDue(at.plusSeconds(5))).isEqualTo(1);
        assertThat(event(salon, third).get("status").asString()).isEqualTo("PUBLISHED");

        // A publishing time must come before the event.
        String fourth = ready(salon, "Fourth Night");
        assertThat(submit(salon, fourth, soon(60)).status()).isEqualTo(400);
        // Delete a draft.
        String spare = draft(salon, "Spare Draft");
        assertThat(call(delete(path(salon, "/" + spare)), null, salon.owner().token())
                        .status())
                .isEqualTo(204);
        assertThat(call(get(path(salon, "/" + spare)), null, salon.owner().token())
                        .status())
                .isEqualTo(404);
    }

    @Test
    void aPublishedEventHasAPublicPageAndIsFoundInSearch() throws Exception {
        Salon salon = newSalon("Stage " + UUID.randomUUID().toString().substring(0, 6));
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String id = ready(salon, "Courtyard Jazz");
        assertThat(call(
                                put(path(salon, "/" + id + "/content")),
                                Map.of(
                                        "faqs",
                                        List.of(Map.of(
                                                "question", Map.of("en", "Can I bring a child?"),
                                                "answer", Map.of("en", "Yes, until 20:00."))),
                                        "links",
                                        List.of(Map.of("label", "Band", "url", "https://example.com/band"))),
                                salon.owner().token())
                        .status())
                .isEqualTo(200);

        // Not public while a draft or waiting for review.
        String page = "/v1/public/events/" + orgSlug + "/courtyard-jazz";
        assertThat(call(get(page), null, null).status()).isEqualTo(404);
        assertThat(submit(salon, id, null).text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(call(get(page), null, null).status()).isEqualTo(404);

        // Approved: anyone can read it.
        assertThat(decide(staff("MODERATOR"), id, "APPROVE", "Clear and complete.")
                        .status())
                .isEqualTo(200);
        Call open = call(get(page), null, null);
        assertThat(open.status()).as(String.valueOf(open.body())).isEqualTo(200);
        JsonNode event = open.body();
        assertThat(event.get("status").asString()).isEqualTo("PUBLISHED");
        assertThat(event.get("organizer").get("slug").asString()).isEqualTo(orgSlug);
        assertThat(event.get("translations").get("en").get("title").asString()).isEqualTo("Courtyard Jazz");
        assertThat(event.get("content")
                        .get("faqs")
                        .get(0)
                        .get("answer")
                        .get("en")
                        .asString())
                .isEqualTo("Yes, until 20:00.");
        assertThat(event.get("schedule").get("timezone").asString()).isEqualTo("Africa/Addis_Ababa");
        assertThat(event.get("place").get("name").asString()).isNotBlank();
        assertThat(event.get("category").get("en").asString()).isNotBlank();
        assertThat(event.get("settings").get("maxTicketsPerOrder").asInt()).isPositive();
        assertThat(event.has("reviewNote")).isFalse();
        assertThat(event.has("readiness")).isFalse();
        assertThat(call(get("/v1/public/events/" + orgSlug + "/no-such-event"), null, null)
                        .status())
                .isEqualTo(404);
        assertThat(call(get("/v1/public/events/no-such-organizer/courtyard-jazz"), null, null)
                        .status())
                .isEqualTo(404);

        // It is in the search, as an event, with the address of its page.
        Call found = call(get("/v1/public/search?kind=EVENT&business=" + orgSlug), null, null);
        assertThat(found.status()).as(String.valueOf(found.body())).isEqualTo(200);
        JsonNode item = found.body().get("items").get(0);
        assertThat(item.get("kind").asString()).isEqualTo("EVENT");
        assertThat(item.get("eventSlug").asString()).isEqualTo("courtyard-jazz");
        assertThat(item.get("path").asString()).isEqualTo("/" + orgSlug + "/courtyard-jazz");
    }

    Call pattern(Salon salon, String id, Map<String, Object> body) throws Exception {
        return call(put(path(salon, "/" + id + "/pattern")), body, salon.owner().token());
    }

    Map<String, Object> weekly(java.time.LocalDate startsOn, int count, List<String> skip) {
        Map<String, Object> body = new HashMap<>();
        body.put("frequency", "WEEKLY");
        body.put("weekdays", List.of("TU", "TH"));
        body.put("startsOn", startsOn.toString());
        body.put("count", count);
        body.put("skip", skip);
        body.put("timezone", "Africa/Addis_Ababa");
        body.put("startTime", "19:00");
        body.put("durationMinutes", 150);
        return body;
    }

    @Test
    void aRecurringEventMakesEveryDateOfItsPatternAndKeepsItsPlace() throws Exception {
        Salon salon = newSalon("Weekly " + UUID.randomUUID().toString().substring(0, 6));
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String id = create(salon, "Tuesday Jazz", "RECURRING").text("id");
        assertThat(translate(salon, id, "en", "Tuesday Jazz", "Every Tuesday and Thursday.")
                        .status())
                .isEqualTo(200);

        // One date is not how a repeating event is dated; the venue needs dates first.
        Instant start = soon(10);
        assertThat(schedule(salon, id, start, start.plus(2, ChronoUnit.HOURS)).status())
                .isEqualTo(400);
        assertThat(venueOwn(salon, id).status()).isEqualTo(422);

        // Six dates, Tuesdays and Thursdays at 19:00 in Addis Ababa (16:00 UTC).
        java.time.LocalDate first = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Addis_Ababa"))
                .plusDays(10)
                .with(java.time.temporal.TemporalAdjusters.nextOrSame(java.time.DayOfWeek.TUESDAY));
        Call made = pattern(salon, id, weekly(first, 6, List.of()));
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(200);
        assertThat(made.body().get("occurrenceCount").asInt()).isEqualTo(6);
        assertThat(made.body().get("occurrences")).hasSize(6);
        assertThat(made.body().get("occurrences").get(0).get("startsAt").asString())
                .startsWith(first + "T16:00:00");
        assertThat(made.body().get("occurrences").get(1).get("startsAt").asString())
                .startsWith(first.plusDays(2) + "T16:00:00");
        assertThat(made.body().get("pattern").get("frequency").asString()).isEqualTo("WEEKLY");
        assertThat(made.body().get("pattern").get("weekdays").get(1).asString()).isEqualTo("TH");
        assertThat(made.body().get("pattern").get("count").asInt()).isEqualTo(6);
        assertThat(made.body().get("pattern").get("startTime").asString()).startsWith("19:00");

        // The place goes to every date; a skipped date and a new count make the dates again, with the same place.
        assertThat(venueOwn(salon, id).status()).isEqualTo(200);
        Call again =
                pattern(salon, id, weekly(first, 8, List.of(first.plusDays(2).toString())));
        assertThat(again.status()).as(String.valueOf(again.body())).isEqualTo(200);
        assertThat(again.body().get("occurrenceCount").asInt()).isEqualTo(7);
        assertThat(again.body().get("pattern").get("skip").get(0).asString())
                .isEqualTo(first.plusDays(2).toString());
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.occurrences WHERE event_id = ?::uuid AND place_id IS NOT NULL",
                                id)
                        .fetchOne(0, Integer.class))
                .isEqualTo(7);
        assertThat(again.body().get("venue").get("type").asString()).isEqualTo("OWN_LOCATION");
        assertThat(again.body().get("readiness").toString()).contains("\"met\":true");

        // An online link is the same for every date and cannot have its own reveal time.
        Map<String, Object> online = new HashMap<>();
        online.put("provider", "ZOOM");
        online.put("url", "https://zoom.example/j/1");
        online.put("revealAt", start.toString());
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("locationId", salon.location1().toString(), "online", online),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        online.remove("revealAt");
        assertThat(call(
                                put(path(salon, "/" + id + "/venue")),
                                Map.of("locationId", salon.location1().toString(), "online", online),
                                salon.owner().token())
                        .body()
                        .get("venue")
                        .get("type")
                        .asString())
                .isEqualTo("HYBRID");
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.online_access a JOIN events.occurrences o ON o.id = a.occurrence_id"
                                        + " WHERE o.event_id = ?::uuid",
                                id)
                        .fetchOne(0, Integer.class))
                .isEqualTo(7);

        // What a pattern may not be.
        Map<String, Object> noEnd = weekly(first, 6, List.of());
        noEnd.remove("count");
        assertThat(pattern(salon, id, noEnd).status()).isEqualTo(400);
        Map<String, Object> bothEnds = weekly(first, 6, List.of());
        bothEnds.put("until", first.plusDays(30).toString());
        assertThat(pattern(salon, id, bothEnds).status()).isEqualTo(400);
        Map<String, Object> daily = weekly(first, 300, List.of());
        daily.put("frequency", "DAILY");
        daily.remove("weekdays");
        assertThat(pattern(salon, id, daily).status()).isEqualTo(400);
        Map<String, Object> past = weekly(java.time.LocalDate.now().minusDays(3), 3, List.of());
        assertThat(pattern(salon, id, past).status()).isEqualTo(400);
        Map<String, Object> withSlots = weekly(first, 3, List.of());
        withSlots.put("closesAt", "21:00");
        withSlots.put("slotMinutes", 30);
        assertThat(pattern(salon, id, withSlots).status()).isEqualTo(400);
        assertThat(event(salon, id).get("occurrenceCount").asInt())
                .as("nothing changed")
                .isEqualTo(7);

        // A single event has no pattern.
        String single = draft(salon, "One Night");
        assertThat(pattern(salon, single, weekly(first, 3, List.of())).status()).isEqualTo(400);

        // Sent, approved: the page shows the dates, and the pattern can no longer change.
        assertThat(submit(salon, id, null).text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(decide(staff("MODERATOR"), id, "APPROVE", "Clear and complete.")
                        .status())
                .isEqualTo(200);
        assertThat(pattern(salon, id, weekly(first, 3, List.of())).status()).isEqualTo(409);
        JsonNode page = call(get("/v1/public/events/" + orgSlug + "/tuesday-jazz"), null, null)
                .body();
        assertThat(page.get("occurrenceCount").asInt()).isEqualTo(7);
        assertThat(page.get("occurrences")).hasSize(7);
        assertThat(page.get("pattern").get("frequency").asString()).isEqualTo("WEEKLY");
        // Search shows the next date.
        JsonNode item = call(get("/v1/public/search?kind=EVENT&business=" + orgSlug), null, null)
                .body()
                .get("items")
                .get(0);
        assertThat(item.get("nextStartsAt").asString()).startsWith(first + "T16:00:00");
    }

    @Test
    void aTimedEntryEventMakesASlotForEveryHalfHourOfEveryDay() throws Exception {
        Salon salon = newSalon("Museum " + UUID.randomUUID().toString().substring(0, 6));
        String id = create(salon, "Open Museum", "TIMED_ENTRY").text("id");
        assertThat(translate(salon, id, "en", "Open Museum", "Pick a time to visit.")
                        .status())
                .isEqualTo(200);
        java.time.LocalDate first = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Addis_Ababa"))
                .plusDays(7);
        Map<String, Object> body = new HashMap<>();
        body.put("frequency", "DAILY");
        body.put("startsOn", first.toString());
        body.put("count", 3);
        body.put("timezone", "Africa/Addis_Ababa");
        body.put("startTime", "10:00");
        body.put("closesAt", "12:00");
        body.put("slotMinutes", 30);
        Call made = pattern(salon, id, body);
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(200);
        assertThat(made.body().get("occurrenceCount").asInt()).isEqualTo(12);
        assertThat(made.body().get("occurrences").get(0).get("slotLabel").asString())
                .isEqualTo("10:00–10:30");
        assertThat(made.body().get("occurrences").get(3).get("slotLabel").asString())
                .isEqualTo("11:30–12:00");
        assertThat(made.body().get("occurrences").get(4).get("startsAt").asString())
                .startsWith(first.plusDays(1) + "T07:00:00");
        assertThat(made.body().get("pattern").get("slotMinutes").asInt()).isEqualTo(30);
        assertThat(made.body().get("pattern").get("closesAt").asString()).startsWith("12:00");
        assertThat(made.body().get("pattern").has("durationMinutes")).isFalse();

        // No more than 2,000 slots; a day shorter than a slot; a duration is for recurring events.
        Map<String, Object> huge = new HashMap<>(body);
        huge.put("startTime", "08:00");
        huge.put("closesAt", "18:00");
        huge.put("slotMinutes", 5);
        huge.put("count", 30);
        assertThat(pattern(salon, id, huge).status()).isEqualTo(400);
        Map<String, Object> shortDay = new HashMap<>(body);
        shortDay.put("closesAt", "10:10");
        assertThat(pattern(salon, id, shortDay).status()).isEqualTo(400);
        Map<String, Object> withDuration = new HashMap<>(body);
        withDuration.put("durationMinutes", 60);
        assertThat(pattern(salon, id, withDuration).status()).isEqualTo(400);
        assertThat(event(salon, id).get("occurrenceCount").asInt()).isEqualTo(12);
    }

    @Test
    void onlyTheRightRolesAndTheRightOrganizationReachAnEvent() throws Exception {
        Salon salon = newSalon("Rights " + UUID.randomUUID().toString().substring(0, 6));
        String id = ready(salon, "Rights Night");
        Person reception = newMember(salon, "RECEPTIONIST");
        Person manager = newMember(salon, "MANAGER");
        Person eventManager = newMember(salon, "EVENT_MANAGER");

        // The desk has no event rights; a manager can write but not publish; an event manager can do both.
        assertThat(call(get(path(salon, "")), null, reception.token()).status()).isEqualTo(403);
        assertThat(call(
                                post(path(salon, "")),
                                Map.of(
                                        "title",
                                        "Desk Event",
                                        "category",
                                        "MUSIC",
                                        "kind",
                                        "SINGLE",
                                        "sourceLanguage",
                                        "en"),
                                reception.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(path(salon, "/" + id)), null, manager.token()).status())
                .isEqualTo(200);
        assertThat(call(post(path(salon, "/" + id + "/submit")), Map.of(), manager.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(post(path(salon, "/" + id + "/submit")), Map.of(), eventManager.token())
                        .status())
                .isEqualTo(200);

        // Another business cannot see it, change it or send it.
        Salon other = newSalon("Else " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(get(other.path("/events/" + id)), null, other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                put(other.path("/events/" + id + "/translations/en")),
                                Map.of("title", "Stolen title"),
                                other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                post(other.path("/events/" + id + "/submit")),
                                Map.of(),
                                other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get(other.path("/events")), null, other.owner().token())
                        .body()
                        .get("items")
                        .size())
                .isZero();
        assertThat(call(get(path(salon, "")), null, null).status()).isEqualTo(401);

        // Staff who belong to the organization cannot decide about its event.
        Call ownerAsStaff = signInWithOtp(salon.owner().phone(), "ADMIN_CONSOLE");
        system.insertInto(USER_STAFF_ROLES)
                .set(
                        USER_STAFF_ROLES.USER_ID,
                        system.select(USERS.ID)
                                .from(USERS)
                                .where(USERS.PHONE_E164.eq(salon.owner().phone()))
                                .fetchSingle(USERS.ID))
                .set(USER_STAFF_ROLES.ROLE_CODE, "MODERATOR")
                .set(USER_STAFF_ROLES.MARKET_ID, (UUID) null)
                .execute();
        Call ownerStaff = signInWithOtp(salon.owner().phone(), "ADMIN_CONSOLE");
        assertThat(ownerAsStaff.status()).isNotNull();
        assertThat(decide(ownerStaff.text("accessToken"), id, "APPROVE", "My own event, approved.")
                        .status())
                .isEqualTo(403);
    }
}
