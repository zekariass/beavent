package com.beavent.backend.marketing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Saved audiences (plan 8.5): the rules are real SQL over the business's clients, a preview shows a count and masked
 * samples, a segment only ever narrows who a campaign reaches (the recorded agreement still decides), and every call is
 * confined to the business.
 */
class MarketingSegmentsApiTests extends MarketingTestSupport {

    // --- helpers ----------------------------------------------------------------------------------------------

    record Client(UUID id, String phone, String email) {}

    Client client(Shop shop, String first, String last, String lang, boolean withEmail) {
        UUID id = UUID.randomUUID();
        String phone = newPhone();
        String email = withEmail ? "c" + id.toString().substring(0, 8) + "@example.com" : null;
        system.execute(
                "INSERT INTO crm.customers (id, org_id, first_name, last_name, display_name, phone_e164, email,"
                        + " preferred_language, source) VALUES (?, ?, ?, ?, ?, ?, ?::citext, ?, 'PHONE')",
                id,
                shop.salon().id(),
                first,
                last,
                first + " " + last,
                phone,
                email,
                lang);
        return new Client(id, phone, email);
    }

    void agree(Shop shop, Client c, String channel) {
        system.execute(
                "INSERT INTO crm.customer_consents (org_id, customer_id, purpose, granted, source)"
                        + " VALUES (?, ?, ?, true, 'FORM')",
                shop.salon().id(),
                c.id(),
                "MARKETING_" + channel);
    }

    /** A visit: completed {@code daysAgo} days ago, or (negative) a confirmed booking that many days ahead. */
    void visit(Shop shop, Client c, int daysAgo) {
        boolean upcoming = daysAgo < 0;
        system.execute(
                "INSERT INTO scheduling.appointments (id, org_id, location_id, customer_id, reference, source, status,"
                        + " starts_at, ends_at, timezone, policy_snapshot)"
                        + " VALUES (?, ?, ?, ?, ?, 'WALK_IN', ?, now() - make_interval(days => ?) - interval '1 hour',"
                        + " now() - make_interval(days => ?), 'Africa/Addis_Ababa', '{}'::jsonb)",
                UUID.randomUUID(),
                shop.salon().id(),
                shop.salon().location1(),
                c.id(),
                "SEG" + UUID.randomUUID().toString().substring(0, 10),
                upcoming ? "CONFIRMED" : "COMPLETED",
                daysAgo,
                daysAgo);
    }

    UUID tag(Shop shop, Client c, String name) {
        UUID tag = UUID.randomUUID();
        system.execute(
                "INSERT INTO crm.tags (id, org_id, name) VALUES (?, ?, ?)",
                tag,
                shop.salon().id(),
                name);
        if (c != null) {
            system.execute(
                    "INSERT INTO crm.customer_tags (org_id, customer_id, tag_id) VALUES (?, ?, ?)",
                    shop.salon().id(),
                    c.id(),
                    tag);
        }
        return tag;
    }

    Call saveSegment(Shop shop, String name, Map<String, Object> rules) throws Exception {
        return call(
                post(path(shop, "/segments")),
                Map.of("name", name, "rules", rules),
                shop.salon().owner().token());
    }

    String segment(Shop shop, Map<String, Object> rules) throws Exception {
        Call c = saveSegment(shop, "S" + UUID.randomUUID().toString().substring(0, 8), rules);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        return c.text("id");
    }

    JsonNode preview(Shop shop, String segmentId) throws Exception {
        Call c = call(
                get(path(shop, "/segments/" + segmentId + "/preview")),
                null,
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    int matching(Shop shop, Map<String, Object> rules) throws Exception {
        String id = segment(shop, rules);
        try {
            return preview(shop, id).get("matching").asInt();
        } finally {
            call(
                    delete(path(shop, "/segments/" + id)),
                    null,
                    shop.salon().owner().token());
        }
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void everyRuleSelectsClientsFromWhatTheBusinessAlreadyKeeps() throws Exception {
        Shop shop = shop();
        Client meron = client(shop, "Meron", "Tesfaye", "am", true);
        Client dawit = client(shop, "Dawit", "Bekele", "en", false);
        Client hana = client(shop, "Hana", "Alem", "en", false);
        Client eden = client(shop, "Eden", "Girma", "am", true);
        visit(shop, meron, 100);
        visit(shop, dawit, 5);
        visit(shop, dawit, 40);
        visit(shop, eden, -3); // a booking ahead, no completed visit
        agree(shop, meron, "SMS");
        agree(shop, dawit, "SMS");
        agree(shop, eden, "SMS");
        agree(shop, eden, "EMAIL");
        UUID vip = tag(shop, meron, "vip");

        assertThat(matching(shop, Map.of("lastVisitOlderThanDays", 30)))
                .as("last visit 100 days ago")
                .isEqualTo(1);
        assertThat(matching(shop, Map.of("lastVisitWithinDays", 30)))
                .as("last visit 5 days ago")
                .isEqualTo(1);
        assertThat(matching(shop, Map.of("visitsAtLeast", 2))).as("two visits").isEqualTo(1);
        assertThat(matching(shop, Map.of("visitsAtMost", 0))).as("never came").isEqualTo(2);
        assertThat(matching(shop, Map.of("hasUpcomingBooking", true))).isEqualTo(1);
        assertThat(matching(shop, Map.of("hasUpcomingBooking", false))).isEqualTo(3);
        assertThat(matching(shop, Map.of("tagsIn", List.of(vip.toString())))).isEqualTo(1);
        assertThat(matching(shop, Map.of("tagsNotIn", List.of(vip.toString())))).isEqualTo(3);
        assertThat(matching(shop, Map.of("languages", List.of("am")))).isEqualTo(2);
        assertThat(matching(shop, Map.of("agreedChannels", List.of("SMS")))).isEqualTo(3);
        assertThat(matching(shop, Map.of("agreedChannels", List.of("EMAIL")))).isEqualTo(1);
        assertThat(matching(shop, Map.of("agreedChannels", List.of("SMS", "EMAIL"))))
                .as("both, not either")
                .isEqualTo(1);
        Instant soon = Instant.now().plus(1, ChronoUnit.HOURS);
        assertThat(matching(shop, Map.of("createdAfter", soon.toString()))).isZero();
        assertThat(matching(shop, Map.of("createdBefore", soon.toString()))).isEqualTo(4);
        assertThat(matching(shop, Map.of("totalSpendAtLeastMinor", 1)))
                .as("nobody paid anything")
                .isZero();
        // All rules must hold.
        Map<String, Object> all = new HashMap<>();
        all.put("languages", List.of("am"));
        all.put("agreedChannels", List.of("SMS"));
        all.put("lastVisitOlderThanDays", 30);
        assertThat(matching(shop, all)).isEqualTo(1);
        all.put("visitsAtLeast", 2);
        assertThat(matching(shop, all)).isZero();
        assertThat(hana.id()).isNotNull();
    }

    @Test
    void rulesCanBePreviewedBeforeTheyAreSavedAndNothingIsSaved() throws Exception {
        Shop shop = shop();
        Client meron = client(shop, "Meron", "Tesfaye", "am", true);
        Client dawit = client(shop, "Dawit", "Bekele", "en", false);
        agree(shop, meron, "SMS");
        String token = shop.salon().owner().token();
        UUID foreignTag = tag(shop(), null, "theirs");

        Call live =
                call(post(path(shop, "/segments/preview")), Map.of("rules", Map.of("languages", List.of("am"))), token);
        assertThat(live.status()).as(String.valueOf(live.body())).isEqualTo(200);
        JsonNode p = live.body();
        assertThat(p.get("matching").asInt()).isEqualTo(1);
        assertThat(p.get("samples")).hasSize(1);
        assertThat(p.get("samples").get(0).get("name").asString()).isEqualTo("Meron T.");
        assertThat(String.valueOf(p)).doesNotContain(meron.phone()).doesNotContain(dawit.phone());
        for (JsonNode r : p.get("byChannel")) {
            if (r.get("channel").asString().equals("SMS")) {
                assertThat(r.get("reachable").asInt()).isEqualTo(1);
            }
        }
        assertThat(call(get(path(shop, "/segments")), null, token).body().get("items"))
                .as("nothing was saved")
                .isEmpty();

        // The same count as saving the rules and previewing the saved segment.
        Map<String, Object> rules = Map.of("visitsAtMost", 5);
        int saved = matching(shop, rules);
        assertThat(call(post(path(shop, "/segments/preview")), Map.of("rules", rules), token)
                        .body()
                        .get("matching")
                        .asInt())
                .isEqualTo(saved)
                .isEqualTo(2);

        // The same checks as a save, the same right, and the business's own tags only.
        assertThat(call(post(path(shop, "/segments/preview")), Map.of("rules", Map.of()), token)
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                post(path(shop, "/segments/preview")),
                                Map.of("rules", Map.of("visitsAtLeast", 5, "visitsAtMost", 2)),
                                token)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(post(path(shop, "/segments/preview")), Map.of(), token)
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                post(path(shop, "/segments/preview")),
                                Map.of("rules", Map.of("tagsIn", List.of(foreignTag.toString()))),
                                token)
                        .status())
                .isEqualTo(422);
        assertThat(call(post(path(shop, "/segments/preview")), Map.of("rules", rules), null)
                        .status())
                .isEqualTo(401);
    }

    @Test
    void thePreviewShowsACountAndMaskedSamplesNeverFullContactDetails() throws Exception {
        Shop shop = shop();
        Client meron = client(shop, "Meron", "Tesfaye", "am", true);
        Client dawit = client(shop, "Dawit", "Bekele", "en", false);
        agree(shop, meron, "SMS");
        visit(shop, meron, 10);
        String id = segment(shop, Map.of("visitsAtMost", 5));

        JsonNode p = preview(shop, id);
        assertThat(p.get("matching").asInt()).isEqualTo(2);
        JsonNode reach = null;
        for (JsonNode r : p.get("byChannel")) {
            if (r.get("channel").asString().equals("SMS")) reach = r;
        }
        assertThat(reach.get("reachable").asInt()).as("only the one who agreed").isEqualTo(1);
        assertThat(p.get("samples")).hasSize(2);
        JsonNode first = null;
        for (JsonNode s : p.get("samples")) {
            if (s.get("customerId").asString().equals(meron.id().toString())) first = s;
        }
        assertThat(first.get("name").asString()).isEqualTo("Meron T.");
        assertThat(first.get("phone").asString()).contains("•••").isNotEqualTo(meron.phone());
        assertThat(first.get("email").asString())
                .startsWith("c•••@")
                .doesNotContain(meron.email().substring(0, 4));
        assertThat(first.get("visits").asInt()).isEqualTo(1);
        String text = String.valueOf(p);
        assertThat(text)
                .doesNotContain(meron.phone())
                .doesNotContain(dawit.phone())
                .doesNotContain(meron.email());

        // The count is kept on the segment until its rules change.
        Call read = call(
                get(path(shop, "/segments/" + id)), null, shop.salon().owner().token());
        assertThat(read.body().get("lastCount").asInt()).isEqualTo(2);
        Call changed = call(
                put(path(shop, "/segments/" + id)),
                Map.of("name", "Fewer", "rules", Map.of("visitsAtMost", 0)),
                shop.salon().owner().token());
        assertThat(changed.status()).as(String.valueOf(changed.body())).isEqualTo(200);
        assertThat(changed.body().has("lastCount")).isFalse();
    }

    @Test
    void aSegmentOnlyNarrowsTheAudienceAndTheRecordedAgreementStillDecides() throws Exception {
        Shop shop = shop();
        Client agreedAndMatching = client(shop, "Meron", "Tesfaye", "am", false);
        Client agreedNotMatching = client(shop, "Dawit", "Bekele", "en", false);
        Client matchingNotAgreed = client(shop, "Hana", "Alem", "am", false);
        agree(shop, agreedAndMatching, "SMS");
        agree(shop, agreedNotMatching, "SMS");
        String am = segment(shop, Map.of("languages", List.of("am")));
        assertThat(preview(shop, am).get("matching").asInt())
                .as("two match, one agreed")
                .isEqualTo(2);

        Call all = call(
                get(path(shop, "/audience?audience=CLIENTS&channel=SMS")),
                null,
                shop.salon().owner().token());
        assertThat(all.body().get("reachable").asInt()).isEqualTo(2);
        Call narrowed = call(
                get(path(shop, "/audience?audience=CLIENTS&channel=SMS&segmentId=" + am)),
                null,
                shop.salon().owner().token());
        assertThat(narrowed.body().get("reachable").asInt())
                .as("the segment removes people; it cannot add the one who never agreed")
                .isEqualTo(1);

        // A segment of clients cannot go with followers.
        Call followers = call(
                get(path(shop, "/audience?audience=FOLLOWERS&segmentId=" + am)),
                null,
                shop.salon().owner().token());
        assertThat(followers.status()).isEqualTo(400);
        Map<String, Object> bad = campaign("Wrong", "FOLLOWERS", "Hi", null);
        bad.put("segmentId", am);
        assertThat(call(
                                post(path(shop, "/campaigns")),
                                bad,
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(400);

        // Sent: only the client who agreed and matches is queued.
        Map<String, Object> body = campaign("Narrow", "CLIENTS", "Hello {name}", null);
        body.put("segmentId", am);
        Call made =
                call(post(path(shop, "/campaigns")), body, shop.salon().owner().token());
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(201);
        assertThat(made.body().get("segmentId").asString()).isEqualTo(am);
        String id = made.text("id");
        assertThat(schedule(shop, id, null).status()).isEqualTo(200);
        marketing.sendDue(Instant.now());
        List<String> queued = system.resultQuery(
                        "SELECT customer_id::text FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid", id)
                .fetch(0, String.class);
        assertThat(queued).containsExactly(agreedAndMatching.id().toString());
        assertThat(matchingNotAgreed.id()).isNotNull();
    }

    @Test
    void segmentsAreManagedByTheBusinessThatOwnsThemAndNoOtherCanUseThem() throws Exception {
        Shop shop = shop();
        Shop other = shop();
        Person owner = shop.salon().owner();
        Person marketer = newMember(shop.salon(), "MARKETING");
        Person cashier = newMember(shop.salon(), "CASHIER");
        Client meron = client(shop, "Meron", "Tesfaye", "am", false);
        UUID vip = tag(shop, meron, "vip");
        UUID foreignTag = tag(other, null, "vip");

        // Made, listed, read and changed; names are unique; rules are required and checked.
        Call made = saveSegment(shop, "Regulars", Map.of("visitsAtLeast", 3));
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(201);
        String id = made.text("id");
        assertThat(made.body().get("rules").get("visitsAtLeast").asInt()).isEqualTo(3);
        assertThat(saveSegment(shop, "regulars", Map.of("visitsAtLeast", 1)).status())
                .as("same name, other case")
                .isEqualTo(409);
        assertThat(saveSegment(shop, "Nothing", Map.of()).status()).isEqualTo(400);
        assertThat(saveSegment(shop, "Contradiction", Map.of("lastVisitOlderThanDays", 30, "lastVisitWithinDays", 60))
                        .status())
                .isEqualTo(400);
        assertThat(saveSegment(shop, "Backwards", Map.of("visitsAtLeast", 5, "visitsAtMost", 2))
                        .status())
                .isEqualTo(400);
        assertThat(saveSegment(shop, "Bad channel", Map.of("agreedChannels", List.of("FAX")))
                        .status())
                .isEqualTo(400);
        assertThat(saveSegment(shop, "Own tag", Map.of("tagsIn", List.of(vip.toString())))
                        .status())
                .isEqualTo(201);
        assertThat(call(get(path(shop, "/segments")), null, owner.token())
                        .body()
                        .get("items"))
                .hasSize(2);

        // Rights: the marketing role may, the cashier may not, and another business sees nothing of it.
        assertThat(call(get(path(shop, "/segments")), null, marketer.token()).status())
                .isEqualTo(200);
        assertThat(call(get(path(shop, "/segments")), null, cashier.token()).status())
                .isEqualTo(403);
        assertThat(call(
                                post(path(shop, "/segments")),
                                Map.of("name", "x", "rules", Map.of("visitsAtLeast", 1)),
                                cashier.token())
                        .status())
                .isEqualTo(403);
        Person otherOwner = other.salon().owner();
        assertThat(call(get(other.salon().path("/marketing/segments/" + id)), null, otherOwner.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get(other.salon().path("/marketing/segments/" + id + "/preview")), null, otherOwner.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(delete(other.salon().path("/marketing/segments/" + id)), null, otherOwner.token())
                        .status())
                .isEqualTo(404);
        assertThat(call(get(other.salon().path("/marketing/segments")), null, otherOwner.token())
                        .body()
                        .get("items"))
                .isEmpty();
        // Another business's tag cannot be used in this one's rules, nor its segment in another's campaign.
        assertThat(saveSegment(shop, "Foreign tag", Map.of("tagsIn", List.of(foreignTag.toString())))
                        .status())
                .isEqualTo(422);
        Map<String, Object> theft = campaign("Theirs", "CLIENTS", "Hi", null);
        theft.put("segmentId", id);
        assertThat(call(post(other.salon().path("/marketing/campaigns")), theft, otherOwner.token())
                        .status())
                .isEqualTo(422);
        assertThat(call(
                                get(other.salon().path("/marketing/audience?audience=CLIENTS&segmentId=" + id)),
                                null,
                                otherOwner.token())
                        .status())
                .isEqualTo(422);

        // A segment still used by an unsent campaign cannot be deleted (an audience is never widened by a delete).
        Map<String, Object> mine = campaign("Uses it", "CLIENTS", "Hi", null);
        mine.put("segmentId", id);
        Call campaign = call(post(path(shop, "/campaigns")), mine, owner.token());
        assertThat(campaign.status()).isEqualTo(201);
        assertThat(call(delete(path(shop, "/segments/" + id)), null, owner.token())
                        .status())
                .isEqualTo(409);
        assertThat(call(delete(path(shop, "/campaigns/" + campaign.text("id"))), null, owner.token())
                        .status())
                .isEqualTo(204);
        assertThat(call(delete(path(shop, "/segments/" + id)), null, owner.token())
                        .status())
                .isEqualTo(204);
        assertThat(call(get(path(shop, "/segments/" + id)), null, owner.token()).status())
                .isEqualTo(404);
    }
}
