package com.beavent.backend.events;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static com.beavent.db.platform.Tables.FILES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTimes;
import java.time.Instant;
import java.time.OffsetDateTime;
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

    /**
     * A fixed local time ({@code 10:00} in Addis Ababa) the given number of days ahead. Keeping the time of day of
     * "now" made tests that add a few hours fail when the run happened late in the evening there (UTC 19:00 to 21:00),
     * because the event then ran past local midnight and counted as two days.
     */
    Instant soon(int days) {
        return TestTimes.addisMorning(days);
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
                "links", List.of(Map.of("label", "Instagram", "url", "https://instagram.com/example")),
                "cohosts",
                        List.of(
                                Map.of("name", "Fendika Collective", "url", "https://fendika.example"),
                                Map.of("name", "Radio Fana")));
        Call saved = call(
                put(path(salon, "/" + id + "/content")), content, salon.owner().token());
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        assertThat(saved.body().get("content").get("agenda").get(0).get("time").asString())
                .isEqualTo("19:30");
        assertThat(saved.body().get("content").get("lineup").get(0).get("name").asString())
                .isEqualTo("Hana Tesfaye");
        assertThat(saved.body().get("content").get("cohosts").get(0).get("name").asString())
                .isEqualTo("Fendika Collective");
        assertThat(saved.body().get("content").get("cohosts").get(1).has("url"))
                .as("a co-host's link is optional")
                .isFalse();
        assertThat(call(
                                put(path(salon, "/" + id + "/content")),
                                Map.of("cohosts", List.of(Map.of("name", "x", "url", "javascript:alert(1)"))),
                                salon.owner().token())
                        .status())
                .as("a co-host's link is a web link")
                .isEqualTo(400);
        assertThat(callInvalid(
                                put(path(salon, "/" + id + "/content")),
                                Map.of("cohosts", List.of(Map.of("name", " "))),
                                salon.owner().token())
                        .status())
                .as("a co-host needs a name")
                .isEqualTo(400);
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

    /** A public, clean picture of the organization, as the cover endpoint wants it. */
    UUID coverPicture(Salon salon) {
        UUID id = UUID.randomUUID();
        system.insertInto(FILES)
                .set(FILES.ID, id)
                .set(FILES.ORG_ID, salon.id())
                .set(FILES.PURPOSE, "COVER")
                .set(FILES.VISIBILITY, "PUBLIC")
                .set(FILES.BUCKET, "beavent-public")
                .set(FILES.STORAGE_KEY, "orgs/" + salon.id() + "/" + id + "/original.jpg")
                .set(FILES.CONTENT_TYPE, "image/jpeg")
                .set(FILES.SIZE_BYTES, 1000L)
                .set(FILES.UPLOADED_AT, OffsetDateTime.now())
                .set(FILES.SCAN_STATUS, "CLEAN")
                .execute();
        return id;
    }

    @Test
    void aCoverCarriesItsAltTextPerLanguage_readBackByTheOrganizerAndThePublic_andClearsWithTheCover()
            throws Exception {
        Salon salon = newSalon("Alt " + UUID.randomUUID().toString().substring(0, 6));
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String id = ready(salon, "Alt Text Night");
        String token = salon.owner().token();
        UUID picture = coverPicture(salon);
        String cover = "/" + id + "/cover";

        // No alt text until one is given.
        assertThat(event(salon, id).get("coverAltText")).isEmpty();

        Call set = call(
                put(path(salon, cover)),
                Map.of(
                        "fileId",
                        picture.toString(),
                        "altText",
                        Map.of("en", "  The band on the courtyard stage  ", "am", "ባንዱ በግቢው መድረክ ላይ", "om", "  ")),
                token);
        assertThat(set.status()).as(String.valueOf(set.body())).isEqualTo(200);
        assertThat(set.body().get("coverAltText").get("en").asString()).isEqualTo("The band on the courtyard stage");
        assertThat(set.body().get("coverAltText").get("am").asString()).isEqualTo("ባንዱ በግቢው መድረክ ላይ");
        assertThat(set.body().get("coverAltText").has("om"))
                .as("a blank text is dropped")
                .isFalse();
        assertThat(event(salon, id).get("coverAltText").get("en").asString())
                .isEqualTo("The band on the courtyard stage");

        // Too long, or a bad language code: refused and nothing changes.
        assertThat(call(
                                put(path(salon, cover)),
                                Map.of("fileId", picture.toString(), "altText", Map.of("en", "x".repeat(301))),
                                token)
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(salon, cover)),
                                Map.of("fileId", picture.toString(), "altText", Map.of("English", "A band")),
                                token)
                        .status())
                .isEqualTo(400);
        assertThat(event(salon, id).get("coverAltText").get("en").asString())
                .isEqualTo("The band on the courtyard stage");

        // Public once the event is.
        assertThat(submit(salon, id, null).text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(decide(staff("MODERATOR"), id, "APPROVE", "Clear and complete.")
                        .status())
                .isEqualTo(200);
        String page = "/v1/public/events/" + orgSlug + "/"
                + event(salon, id).get("slug").asString();
        Call open = call(get(page), null, null);
        assertThat(open.status()).as(String.valueOf(open.body())).isEqualTo(200);
        assertThat(open.body().get("coverUrl").asString()).isNotBlank();
        assertThat(open.body().get("coverAltText").get("en").asString()).isEqualTo("The band on the courtyard stage");

        // Replacing the picture without a text takes the text away; so does taking the cover away.
        assertThat(call(put(path(salon, cover)), Map.of("fileId", picture.toString()), token)
                        .body()
                        .get("coverAltText"))
                .isEmpty();
        assertThat(call(
                                put(path(salon, cover)),
                                Map.of("fileId", picture.toString(), "altText", Map.of("en", "Again")),
                                token)
                        .status())
                .isEqualTo(200);
        Call cleared = call(put(path(salon, cover)), Map.of("altText", Map.of("en", "Orphan")), token);
        assertThat(cleared.status()).as(String.valueOf(cleared.body())).isEqualTo(200);
        assertThat(cleared.body().get("coverAltText")).isEmpty();
        assertThat(call(get(page), null, null).body().get("coverAltText")).isEmpty();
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
        JsonNode mine = null;
        for (JsonNode e : allItems("/v1/admin/events", moderator)) {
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

    Map<String, Object> ticketType(String name, String pricing, long price, Integer quantity) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", Map.of("en", name));
        body.put("pricing", pricing);
        body.put("priceMinor", price);
        if (quantity != null) body.put("quantity", quantity);
        return body;
    }

    Call addType(Salon salon, String eventId, Map<String, Object> body) throws Exception {
        return call(
                post(path(salon, "/" + eventId + "/ticket-types")),
                body,
                salon.owner().token());
    }

    String typeId(Salon salon, String eventId, Map<String, Object> body) throws Exception {
        Call c = addType(salon, eventId, body);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        return c.text("id");
    }

    int buckets(String eventId, String scope) {
        return system.resultQuery(
                        "SELECT count(*) FROM events.inventory_buckets WHERE event_id = ?::uuid AND scope = ?",
                        eventId,
                        scope)
                .fetchOne(0, Integer.class);
    }

    @Test
    void ticketTypesAreCheckedPricedInPhasesAndMakeABucketForEveryDate() throws Exception {
        Salon salon = newSalon("Tickets " + UUID.randomUUID().toString().substring(0, 6));
        String id = ready(salon, "Ticket Night");
        assertThat(event(salon, id).get("readiness").toString()).contains("\"code\":\"TICKETS\",\"met\":false");

        // A paid type with an early-bird phase that ends after 10 sold; a free one with no limit.
        Map<String, Object> regular = ticketType("Regular", "PAID", 50_000, 100);
        regular.put(
                "phases",
                List.of(Map.of("name", Map.of("en", "Early bird"), "priceMinor", 40_000, "quantityLimit", 10)));
        regular.put("maxPerOrder", 6);
        String regularId = typeId(salon, id, regular);
        String freeId = typeId(salon, id, ticketType("Student", "FREE", 0, null));
        assertThat(event(salon, id).get("readiness").toString()).contains("\"code\":\"TICKETS\",\"met\":true");
        Call listed = call(
                get(path(salon, "/" + id + "/ticket-types")),
                null,
                salon.owner().token());
        assertThat(listed.body().get("items")).hasSize(2);
        JsonNode first = listed.body().get("items").get(0);
        assertThat(first.get("currency").asString()).isEqualTo("ETB");
        assertThat(first.get("phases").get(0).get("priceMinor").asLong()).isEqualTo(40_000);
        assertThat(first.get("stock").get("sold").asInt()).isZero();
        // One bucket for the one date, for the type that has a quantity only.
        assertThat(buckets(id, "TICKET_TYPE")).isEqualTo(1);

        // Donation and pay-what-you-want name the least a person may pay.
        String donation = typeId(salon, id, withMin(ticketType("Donation", "DONATION", 5_000, null), 0));
        typeId(salon, id, withMin(ticketType("Your price", "PAY_WHAT_YOU_WANT", 20_000, 50), 10_000));

        // What a ticket type may not be.
        assertThat(addType(salon, id, ticketType("Free but priced", "FREE", 100, null))
                        .status())
                .isEqualTo(400);
        assertThat(addType(salon, id, ticketType("Paid for nothing", "PAID", 0, null))
                        .status())
                .isEqualTo(400);
        assertThat(addType(salon, id, ticketType("No minimum", "DONATION", 100, null))
                        .status())
                .isEqualTo(400);
        Map<String, Object> phaseOnFree = ticketType("Free phase", "FREE", 0, null);
        phaseOnFree.put("phases", List.of(Map.of("name", Map.of("en", "x"), "priceMinor", 100)));
        assertThat(addType(salon, id, phaseOnFree).status()).isEqualTo(400);
        Map<String, Object> phaseNoQuantity = ticketType("Phase without quantity", "PAID", 100, null);
        phaseNoQuantity.put("phases", List.of(Map.of("name", Map.of("en", "x"), "priceMinor", 50, "quantityLimit", 5)));
        assertThat(addType(salon, id, phaseNoQuantity).status()).isEqualTo(400);
        Map<String, Object> tooMany = ticketType("Too many per order", "PAID", 100, null);
        tooMany.put("maxPerOrder", 400);
        assertThat(addType(salon, id, tooMany).status()).isEqualTo(400);
        Map<String, Object> unnamed = ticketType("", "PAID", 100, null);
        unnamed.put("name", Map.of("en", " "));
        assertThat(addType(salon, id, unnamed).status()).isEqualTo(400);

        // Sequential release: a type can wait for another, never in a circle.
        Map<String, Object> second = ticketType("Second wave", "PAID", 60_000, 20);
        second.put("releaseAfterTicketTypeId", regularId);
        String secondId = typeId(salon, id, second);
        Map<String, Object> circle = new HashMap<>(regular);
        circle.put("releaseAfterTicketTypeId", secondId);
        assertThat(call(
                                put(path(salon, "/" + id + "/ticket-types/" + regularId)),
                                circle,
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        Map<String, Object> self = new HashMap<>(regular);
        self.put("releaseAfterTicketTypeId", regularId);
        assertThat(call(
                                put(path(salon, "/" + id + "/ticket-types/" + regularId)),
                                self,
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        // A type that others wait for is not deleted.
        assertThat(call(
                                delete(path(salon, "/" + id + "/ticket-types/" + regularId)),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);

        // Changing a type: a new price and quantity; the buckets follow.
        Map<String, Object> changed = new HashMap<>(regular);
        changed.put("priceMinor", 55_000);
        changed.put("quantity", 120);
        Call saved = call(
                put(path(salon, "/" + id + "/ticket-types/" + regularId)),
                changed,
                salon.owner().token());
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        assertThat(saved.body().get("priceMinor").asLong()).isEqualTo(55_000);
        assertThat(system.resultQuery(
                                "SELECT capacity FROM events.inventory_buckets WHERE ticket_type_id = ?::uuid",
                                regularId)
                        .fetchOne(0, Integer.class))
                .isEqualTo(120);
        // Taking the quantity away removes the bucket of a type nothing moved through.
        changed.remove("quantity");
        changed.remove("phases");
        assertThat(call(
                                put(path(salon, "/" + id + "/ticket-types/" + regularId)),
                                changed,
                                salon.owner().token())
                        .status())
                .isEqualTo(200);
        assertThat(buckets(id, "TICKET_TYPE")).isEqualTo(2); // second wave and "Your price"
        // An unused type is deleted.
        assertThat(call(
                                delete(path(salon, "/" + id + "/ticket-types/" + donation)),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(204);
        assertThat(call(
                                get(path(salon, "/" + id + "/ticket-types")),
                                null,
                                salon.owner().token())
                        .body()
                        .get("items"))
                .hasSize(4);
        // Another organization cannot read or change them.
        Salon other = newSalon("Other " + UUID.randomUUID().toString().substring(0, 6));
        assertThat(call(
                                get(other.path("/events/" + id + "/ticket-types")),
                                null,
                                other.owner().token())
                        .status())
                .isEqualTo(404);
        assertThat(freeId).isNotBlank();
    }

    Map<String, Object> withMin(Map<String, Object> body, long min) {
        body.put("minPriceMinor", min);
        return body;
    }

    @Test
    void capacityPoolsAndHoldsCountAgainstEveryLimitAndShowInTheTicketsBuyersSee() throws Exception {
        Salon salon = newSalon("Capacity " + UUID.randomUUID().toString().substring(0, 6));
        String orgSlug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        String id = ready(salon, "Capacity Night");
        Map<String, Object> regular = ticketType("Regular", "PAID", 50_000, 100);
        regular.put(
                "phases",
                List.of(Map.of("name", Map.of("en", "Early bird"), "priceMinor", 40_000, "quantityLimit", 10)));
        String regularId = typeId(salon, id, regular);
        String vipId = typeId(salon, id, ticketType("VIP", "PAID", 150_000, 20));
        Map<String, Object> late = ticketType("Late", "PAID", 70_000, 5);
        late.put("releaseAfterTicketTypeId", vipId);
        String lateId = typeId(salon, id, late);
        Map<String, Object> secret = ticketType("Secret", "PAID", 10_000, 5);
        secret.put("visibility", "HIDDEN");
        typeId(salon, id, secret);
        Map<String, Object> paused = ticketType("Paused", "PAID", 10_000, 5);
        paused.put("status", "PAUSED");
        typeId(salon, id, paused);

        // The place holds 150; Regular and VIP share a pool of 30.
        Call cap = call(
                put(path(salon, "/" + id + "/capacity")),
                Map.of(
                        "total",
                        150,
                        "pools",
                        List.of(Map.of("name", "Front", "quantity", 30, "ticketTypeIds", List.of(regularId, vipId)))),
                salon.owner().token());
        assertThat(cap.status()).as(String.valueOf(cap.body())).isEqualTo(200);
        assertThat(cap.body().get("total").asInt()).isEqualTo(150);
        assertThat(buckets(id, "OCCURRENCE")).isEqualTo(1);
        assertThat(buckets(id, "POOL")).isEqualTo(1);
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM events.pool_ticket_types p JOIN events.inventory_buckets b"
                                        + " ON b.id = p.bucket_id WHERE b.event_id = ?::uuid",
                                id)
                        .fetchOne(0, Integer.class))
                .isEqualTo(2);
        // Bad pools: a type of another event, two with one name, nothing in it.
        assertThat(call(
                                put(path(salon, "/" + id + "/capacity")),
                                Map.of(
                                        "pools",
                                        List.of(Map.of(
                                                "name",
                                                "X",
                                                "quantity",
                                                5,
                                                "ticketTypeIds",
                                                List.of(UUID.randomUUID().toString())))),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                put(path(salon, "/" + id + "/capacity")),
                                Map.of(
                                        "pools",
                                        List.of(
                                                Map.of("name", "A", "quantity", 5, "ticketTypeIds", List.of(regularId)),
                                                Map.of("name", "a", "quantity", 5, "ticketTypeIds", List.of(vipId)))),
                                salon.owner().token())
                        .status())
                .isEqualTo(400);

        // Not public before it is published: a draft has no ticket page.
        String page = "/v1/public/events/" + orgSlug + "/capacity-night/tickets";
        assertThat(call(get(page), null, null).status()).isEqualTo(404);
        // Holds need a published (or about to be) event.
        Map<String, Object> early = Map.of("ticketTypeId", regularId, "name", "Sponsors", "quantity", 5);
        assertThat(call(
                                post(path(salon, "/" + id + "/holds")),
                                early,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
        assertThat(submit(salon, id, null).text("status")).isEqualTo("PENDING_REVIEW");
        assertThat(decide(staff("MODERATOR"), id, "APPROVE", "Clear and complete.")
                        .status())
                .isEqualTo(200);

        // What a buyer sees: the early-bird price, hidden types left out, a paused one paused, the late one waiting.
        JsonNode items = call(get(page), null, null).body().get("items");
        assertThat(items).hasSize(4);
        JsonNode regularOption = option(items, "Regular");
        assertThat(regularOption.get("state").asString()).isEqualTo("ON_SALE");
        assertThat(regularOption.get("priceMinor").asLong()).isEqualTo(40_000);
        assertThat(regularOption.get("phaseName").get("en").asString()).isEqualTo("Early bird");
        assertThat(regularOption.get("left").asInt())
                .as("the pool of 30 is the smallest limit")
                .isEqualTo(30);
        assertThat(option(items, "Paused").get("state").asString()).isEqualTo("PAUSED");
        assertThat(option(items, "Late").get("state").asString()).isEqualTo("NOT_YET");
        assertThat(option(items, "Secret")).isNull();

        // A hold of 20 VIP takes from the type, the pool and the date; 20 more would pass the pool.
        Call held = call(
                post(path(salon, "/" + id + "/holds")),
                Map.of("ticketTypeId", vipId, "name", "Sponsors", "quantity", 20),
                salon.owner().token());
        assertThat(held.status()).as(String.valueOf(held.body())).isEqualTo(201);
        assertThat(system.resultQuery(
                                "SELECT scope || ':' || held FROM events.inventory_buckets WHERE event_id = ?::uuid AND held > 0 ORDER BY scope",
                                id)
                        .fetch(r -> r.get(0, String.class)))
                .containsExactly("OCCURRENCE:20", "POOL:20", "TICKET_TYPE:20");
        assertThat(call(
                                post(path(salon, "/" + id + "/holds")),
                                Map.of("ticketTypeId", regularId, "name", "Press", "quantity", 11),
                                salon.owner().token())
                        .status())
                .as("11 more would pass the pool of 30")
                .isEqualTo(409);
        items = call(get(page), null, null).body().get("items");
        assertThat(option(items, "VIP").get("state").asString()).isEqualTo("SOLD_OUT");
        assertThat(option(items, "VIP").get("left").asInt()).isZero();
        assertThat(option(items, "Regular").get("left").asInt()).isEqualTo(10);
        // VIP is gone: the one waiting for it goes on sale.
        assertThat(option(items, "Late").get("state").asString()).isEqualTo("ON_SALE");

        // Limits cannot go below what is held.
        assertThat(call(
                                put(path(salon, "/" + id + "/capacity")),
                                Map.of("total", 10, "pools", List.of()),
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
        Map<String, Object> smaller = new HashMap<>(ticketType("VIP", "PAID", 150_000, 10));
        assertThat(call(
                                put(path(salon, "/" + id + "/ticket-types/" + vipId)),
                                smaller,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
        Map<String, Object> otherKind = new HashMap<>(ticketType("VIP", "FREE", 0, 20));
        assertThat(call(
                                put(path(salon, "/" + id + "/ticket-types/" + vipId)),
                                otherKind,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
        assertThat(call(
                                delete(path(salon, "/" + id + "/ticket-types/" + vipId)),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);

        // Releasing the hold puts the tickets back on sale; it cannot be released twice.
        String holdId = held.text("id");
        assertThat(call(
                                get(path(salon, "/" + id + "/holds")),
                                null,
                                salon.owner().token())
                        .body()
                        .get("items")
                        .get(0)
                        .get("status")
                        .asString())
                .isEqualTo("ACTIVE");
        assertThat(call(
                                delete(path(salon, "/" + id + "/holds/" + holdId)),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(204);
        assertThat(call(
                                delete(path(salon, "/" + id + "/holds/" + holdId)),
                                null,
                                salon.owner().token())
                        .status())
                .isEqualTo(409);
        items = call(get(page), null, null).body().get("items");
        assertThat(option(items, "VIP").get("state").asString()).isEqualTo("ON_SALE");
        assertThat(option(items, "Regular").get("left").asInt()).isEqualTo(30);
        assertThat(lateId).isNotBlank();
    }

    JsonNode option(JsonNode items, String name) {
        for (JsonNode item : items) {
            if (item.get("name").get("en").asString().equals(name)) return item;
        }
        return null;
    }

    @Test
    void everyDateOfARepeatingEventGetsItsOwnLimits() throws Exception {
        Salon salon = newSalon("Series " + UUID.randomUUID().toString().substring(0, 6));
        String id = create(salon, "Weekly Class", "RECURRING").text("id");
        typeId(salon, id, ticketType("Seat", "PAID", 20_000, 12));
        assertThat(buckets(id, "TICKET_TYPE")).as("no dates yet").isZero();
        java.time.LocalDate first = java.time.LocalDate.now(java.time.ZoneId.of("Africa/Addis_Ababa"))
                .plusDays(10);
        assertThat(pattern(salon, id, weeklyFrom(first, 6)).status()).isEqualTo(200);
        assertThat(buckets(id, "TICKET_TYPE")).isEqualTo(6);
        assertThat(system.resultQuery(
                                "SELECT DISTINCT capacity FROM events.inventory_buckets WHERE event_id = ?::uuid", id)
                        .fetch(r -> r.get(0, Integer.class)))
                .containsExactly(12);
        // Making the dates again makes the buckets again.
        assertThat(pattern(salon, id, weeklyFrom(first, 3)).status()).isEqualTo(200);
        assertThat(buckets(id, "TICKET_TYPE")).isEqualTo(3);
        // A total for the place goes to every date.
        assertThat(call(
                                put(path(salon, "/" + id + "/capacity")),
                                Map.of("total", 40, "pools", List.of()),
                                salon.owner().token())
                        .status())
                .isEqualTo(200);
        assertThat(buckets(id, "OCCURRENCE")).isEqualTo(3);
    }

    Map<String, Object> weeklyFrom(java.time.LocalDate startsOn, int count) {
        return weekly(startsOn, count, List.of());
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
