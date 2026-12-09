package com.beavent.backend.marketing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.platform.messaging.LoggingEmailGateway;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** Simple automations: rebook after a visit, win back, birthday (plan 8.5). Off by default, once per client per period. */
class MarketingAutomationsApiTests extends MarketingTestSupport {

    @Autowired
    MarketingAutomations automations;

    @Autowired
    LoggingEmailGateway email;

    // --- helpers ----------------------------------------------------------------------------------------------

    record Client(String id, String phone) {}

    /** A client who came (a completed visit that ended {@code daysAgo} days ago) and agreed to text messages. */
    Client visited(Shop shop, String name, String staff, String hhmm, int daysAgo, boolean agreed) throws Exception {
        Person owner = shop.salon().owner();
        String phone = newPhone();
        Call walkIn = call(
                post(shop.salon().path("/appointments")),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "start", at(day(), hhmm).toInstant().toString(),
                        "items", List.of(Map.of("variantId", shop.variant(), "staffId", staff)),
                        "customer", Map.of("name", name, "phone", phone),
                        "source", "WALK_IN",
                        "notifyCustomer", false),
                owner.token());
        assertThat(walkIn.status()).as(String.valueOf(walkIn.body())).isEqualTo(201);
        for (String status : List.of("ARRIVED", "IN_PROGRESS", "COMPLETED")) {
            assertThat(call(
                                    post(shop.salon().path("/appointments/" + walkIn.text("id") + "/status")),
                                    Map.of("status", status),
                                    owner.token())
                            .status())
                    .isEqualTo(200);
        }
        String id = system.resultQuery(
                        "SELECT id::text FROM crm.customers WHERE org_id = ? AND phone_e164 = ?",
                        shop.salon().id(),
                        phone)
                .fetchOne(0, String.class);
        system.execute(
                "UPDATE scheduling.appointments SET ends_at = now() - make_interval(days => ?),"
                        + " starts_at = now() - make_interval(days => ?) - interval '1 hour' WHERE customer_id = ?::uuid",
                daysAgo,
                daysAgo,
                id);
        system.execute("UPDATE crm.customers SET preferred_language = 'en' WHERE id = ?::uuid", id);
        if (agreed) agree(shop, id, "SMS");
        return new Client(id, phone);
    }

    void agree(Shop shop, String customerId, String channel) throws Exception {
        Call c = call(
                put(shop.salon().path("/customers/" + customerId + "/marketing-consent")),
                Map.of("granted", true, "channel", channel),
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
    }

    Call turnOn(Shop shop, String trigger, boolean enabled, Map<String, Object> more) throws Exception {
        Map<String, Object> body = new HashMap<>(more);
        body.put("enabled", enabled);
        return call(
                put(shop.salon().path("/marketing/automations/" + trigger)),
                body,
                shop.salon().owner().token());
    }

    JsonNode automation(Shop shop, String trigger) throws Exception {
        Call c = call(
                get(shop.salon().path("/marketing/automations")),
                null,
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        for (JsonNode a : c.body().get("items")) {
            if (a.get("trigger").asString().equals(trigger)) return a;
        }
        throw new AssertionError("no automation " + trigger);
    }

    boolean texted(Client client, String fragment) {
        return sms.messagesTo(client.phone()).stream().anyMatch(m -> m.contains(fragment));
    }

    int textsTo(Client client) {
        return sms.messagesTo(client.phone()).size();
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void theAutomationsAreOffByDefaultWithATemplateToEditAndOnlyValidSettingsAreAccepted() throws Exception {
        Shop shop = shop();
        Person owner = shop.salon().owner();
        Call all = call(get(shop.salon().path("/marketing/automations")), null, owner.token());
        assertThat(all.status()).as(String.valueOf(all.body())).isEqualTo(200);
        assertThat(all.body().get("items")).hasSize(3);
        for (JsonNode a : all.body().get("items")) {
            assertThat(a.get("enabled").asBoolean()).isFalse();
            assertThat(a.get("customText").asBoolean()).isFalse();
            assertThat(a.get("texts").get("en").asString()).contains("{name}");
            assertThat(a.get("texts").get("am").asString()).contains("{name}");
            assertThat(a.get("report").get("queued").asInt()).isZero();
        }
        assertThat(automation(shop, "REBOOK_DUE").get("days").asInt()).isEqualTo(30);
        assertThat(automation(shop, "BIRTHDAY").has("days")).isFalse();

        assertThat(turnOn(shop, "NONSENSE", true, Map.of()).status()).isEqualTo(400);
        assertThat(turnOn(shop, "REBOOK_DUE", true, Map.of("channels", List.of("FAX")))
                        .status())
                .isEqualTo(400);
        assertThat(turnOn(
                                shop,
                                "REBOOK_DUE",
                                true,
                                Map.of("channels", List.of("PUSH"), "texts", Map.of("en", "x".repeat(300))))
                        .status())
                .as("too long for a push notification")
                .isEqualTo(400);

        // A business changes the template and the number of days; the switch is its own.
        Call saved = turnOn(
                shop,
                "REBOOK_DUE",
                true,
                Map.of("days", 21, "channels", List.of("EMAIL", "SMS"), "texts", Map.of("en", "Come back, {name}!")));
        assertThat(saved.status()).as(String.valueOf(saved.body())).isEqualTo(200);
        assertThat(saved.body().get("enabled").asBoolean()).isTrue();
        assertThat(saved.body().get("days").asInt()).isEqualTo(21);
        assertThat(saved.body().get("customText").asBoolean()).isTrue();
        assertThat(saved.body().get("texts").get("en").asString()).isEqualTo("Come back, {name}!");
        assertThat(saved.body().get("channels").get(0).asString()).isEqualTo("EMAIL");
        assertThat(turnOn(shop, "REBOOK_DUE", false, Map.of())
                        .body()
                        .get("enabled")
                        .asBoolean())
                .isFalse();

        // Only people who may manage marketing see them.
        Person cashier = newMember(shop.salon(), "CASHIER");
        assertThat(call(get(shop.salon().path("/marketing/automations")), null, cashier.token())
                        .status())
                .isEqualTo(403);
    }

    @Test
    void aSegmentNarrowsWhoAnAutomationReaches() throws Exception {
        Shop shop = shop();
        Client regular = visited(shop, "Selam", shop.abebe(), "09:00", 31, true);
        Client other = visited(shop, "Dawit", shop.sara(), "09:00", 31, true);
        java.util.UUID tag = java.util.UUID.randomUUID();
        system.execute(
                "INSERT INTO crm.tags (id, org_id, name) VALUES (?, ?, 'regular')",
                tag,
                shop.salon().id());
        system.execute(
                "INSERT INTO crm.customer_tags (org_id, customer_id, tag_id) VALUES (?, ?::uuid, ?)",
                shop.salon().id(),
                regular.id(),
                tag);
        Call segment = call(
                post(shop.salon().path("/marketing/segments")),
                Map.of("name", "Regulars", "rules", Map.of("tagsIn", List.of(tag.toString()))),
                shop.salon().owner().token());
        assertThat(segment.status()).as(String.valueOf(segment.body())).isEqualTo(201);

        Call on = turnOn(shop, "REBOOK_DUE", true, Map.of("segmentId", segment.text("id")));
        assertThat(on.status()).as(String.valueOf(on.body())).isEqualTo(200);
        assertThat(on.body().get("segmentId").asString()).isEqualTo(segment.text("id"));
        automations.sweep(Instant.now());
        waitFor("the message to the tagged client", () -> texted(regular, "Ready to book again?"));
        Thread.sleep(800);
        assertThat(textsTo(other)).as("due and agreed, but not in the segment").isZero();
        assertThat(automation(shop, "REBOOK_DUE").get("report").get("queued").asInt())
                .isEqualTo(1);

        // An automation that uses a segment keeps it from being deleted.
        assertThat(call(
                                delete(shop.salon().path("/marketing/segments/" + segment.text("id"))),
                                null,
                                shop.salon().owner().token())
                        .status())
                .isEqualTo(409);
    }

    @Test
    void aMessageAfterAVisitAsksToBookAgainOncePerVisitOnlyToClientsWhoAgreedAndOnlyWhenDue() throws Exception {
        Shop shop = shop();
        Client due = visited(shop, "Selam", shop.abebe(), "09:00", 31, true);
        Client noAgreement = visited(shop, "Dawit", shop.sara(), "09:00", 31, false);
        Client tooSoon = visited(shop, "Hana", shop.abebe(), "11:00", 5, true);
        Client tooLongAgo = visited(shop, "Eden", shop.sara(), "11:00", 60, true);

        // Off by default: nothing is sent, however long ago they came.
        assertThat(automations.sweep(Instant.now())).isGreaterThanOrEqualTo(0);
        assertThat(textsTo(due)).isZero();

        assertThat(turnOn(shop, "REBOOK_DUE", true, Map.of()).status()).isEqualTo(200);
        automations.sweep(Instant.now());
        waitFor("the rebook message", () -> texted(due, "Ready to book again?"));
        assertThat(texted(due, "Hi Selam,")).isTrue();
        assertThat(texted(due, "/l/")).isTrue();
        assertThat(texted(due, "Stop: ")).isTrue();
        assertThat(textsTo(noAgreement)).as("no recorded agreement").isZero();
        assertThat(textsTo(tooSoon)).as("came only 5 days ago").isZero();
        assertThat(textsTo(tooLongAgo)).as("outside the window").isZero();

        // Once per visit: more sweeps send nothing more.
        automations.sweep(Instant.now());
        automations.sweep(Instant.now());
        Thread.sleep(800);
        assertThat(textsTo(due)).isEqualTo(1);
        assertThat(automation(shop, "REBOOK_DUE").get("report").get("queued").asInt())
                .isEqualTo(1);
        waitFor("the report to show it sent", () -> {
            try {
                return automation(shop, "REBOOK_DUE").get("report").get("sent").asInt() == 1;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        Call messages = call(
                get(shop.salon().path("/marketing/automations/REBOOK_DUE/messages")),
                null,
                shop.salon().owner().token());
        assertThat(messages.status()).as(String.valueOf(messages.body())).isEqualTo(200);
        assertThat(messages.body().get("items")).hasSize(1);
        assertThat(messages.body().get("items").get(0).get("client").asString()).isEqualTo("Selam");

        // Its link is counted and leads to the business; stopping holds everything.
        String token = system.resultQuery(
                        "SELECT token FROM marketing.campaign_recipients WHERE customer_id = ?::uuid AND automation_id IS NOT NULL",
                        due.id())
                .fetchOne(0, String.class);
        Call click = call(get("/v1/public/links/" + token), null, null);
        assertThat(click.body().get("params").get("utm_medium").asString()).isEqualTo("automation");
        assertThat(click.body().get("params").get("utm_campaign").asString()).isEqualTo("rebook_due");
        assertThat(automation(shop, "REBOOK_DUE").get("report").get("clicks").asInt())
                .isEqualTo(1);

        // Turned off: the next due client is not messaged. A client who came back is not asked to book again.
        assertThat(turnOn(shop, "REBOOK_DUE", false, Map.of()).status()).isEqualTo(200);
        Client later = visited(shop, "Mimi", shop.abebe(), "13:00", 31, true);
        automations.sweep(Instant.now());
        Thread.sleep(800);
        assertThat(textsTo(later)).isZero();
    }

    @Test
    void aWinBackMessageReachesClientsWhoHaveNotComeForTheChosenDaysAndAnEmailGoesToThoseWhoAgreedToEmail()
            throws Exception {
        Shop shop = shop();
        Client lapsed = visited(shop, "Selam", shop.abebe(), "09:00", 95, true);
        Client recent = visited(shop, "Dawit", shop.sara(), "09:00", 40, true);
        Client mailOnly = visited(shop, "Hana", shop.abebe(), "11:00", 100, false);
        String address = "hana" + UUID.randomUUID() + "@example.test";
        system.execute("UPDATE crm.customers SET email = ? WHERE id = ?::uuid", address, mailOnly.id());
        agree(shop, mailOnly.id(), "EMAIL");

        // Email first, then text message: a client gets one message, on the first channel they agreed to.
        assertThat(turnOn(
                                shop,
                                "LAPSED_CUSTOMER",
                                true,
                                Map.of("channels", List.of("EMAIL", "SMS"), "subjects", Map.of("en", "We miss you")))
                        .status())
                .isEqualTo(200);
        automations.sweep(Instant.now());
        waitFor("the win-back text", () -> texted(lapsed, "we miss you"));
        waitFor("the win-back email", () -> {
            String last = email.lastMessageTo(address);
            return last != null && last.contains("we miss you");
        });
        assertThat(textsTo(mailOnly))
                .as("email was the first channel they agreed to")
                .isZero();
        assertThat(textsTo(recent)).as("40 days is not lapsed after 90").isZero();
    }

    @Test
    void aBirthdayMessageGoesOnlyToAClientWithARecordedBirthdayAndAgreementOnceAYear() throws Exception {
        Shop shop = shop();
        String zone = system.resultQuery(
                        "SELECT timezone FROM tenant.locations WHERE id = ?",
                        shop.salon().location1())
                .fetchOne(0, String.class);
        Client birthday = visited(shop, "Selam", shop.abebe(), "09:00", 3, true);
        Client noAgreement = visited(shop, "Dawit", shop.sara(), "09:00", 3, false);
        Client noBirthday = visited(shop, "Hana", shop.abebe(), "11:00", 3, true);
        Client otherDay = visited(shop, "Eden", shop.sara(), "11:00", 3, true);
        for (Client c : List.of(birthday, noAgreement)) {
            system.execute(
                    "UPDATE crm.customers SET date_of_birth = ((now() AT TIME ZONE ?)::date - interval '30 years')::date"
                            + " WHERE id = ?::uuid",
                    zone,
                    c.id());
        }
        system.execute(
                "UPDATE crm.customers SET date_of_birth = ((now() AT TIME ZONE ?)::date - interval '10 years 40 days')::date"
                        + " WHERE id = ?::uuid",
                zone,
                otherDay.id());

        assertThat(turnOn(shop, "BIRTHDAY", true, Map.of()).status()).isEqualTo(200);
        automations.sweep(Instant.now());
        waitFor("the birthday text", () -> texted(birthday, "Happy birthday, Selam!"));
        automations.sweep(Instant.now());
        Thread.sleep(800);
        assertThat(textsTo(birthday)).as("once this year").isEqualTo(1);
        assertThat(textsTo(noAgreement)).isZero();
        assertThat(textsTo(noBirthday)).isZero();
        assertThat(textsTo(otherDay)).isZero();
    }

    @Test
    void automationsKeepToTheBusinessesDailyMessageLimit() throws Exception {
        Shop shop = shop();
        Client birthday = visited(shop, "Selam", shop.abebe(), "09:00", 3, true);
        String zone = system.resultQuery(
                        "SELECT timezone FROM tenant.locations WHERE id = ?",
                        shop.salon().location1())
                .fetchOne(0, String.class);
        system.execute(
                "UPDATE crm.customers SET date_of_birth = ((now() AT TIME ZONE ?)::date - interval '30 years')::date"
                        + " WHERE id = ?::uuid",
                zone,
                birthday.id());
        String filler = create(shop, campaign("Earlier", "FOLLOWERS", "Earlier today.", null));
        system.execute(
                "INSERT INTO marketing.campaign_recipients (org_id, campaign_id, destination_hash, status)"
                        + " SELECT ?, ?::uuid, md5(g::text), 'SENT' FROM generate_series(1, 2000) g",
                shop.salon().id(),
                filler);
        try {
            assertThat(turnOn(shop, "BIRTHDAY", true, Map.of()).status()).isEqualTo(200);
            automations.sweep(Instant.now());
            Thread.sleep(800);
            assertThat(textsTo(birthday)).as("the day's messages are used up").isZero();
        } finally {
            system.execute("DELETE FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid", filler);
        }
        // The next sweep, with room again, sends it.
        automations.sweep(Instant.now());
        waitFor("the birthday text once there is room", () -> texted(birthday, "Happy birthday"));
    }
}
