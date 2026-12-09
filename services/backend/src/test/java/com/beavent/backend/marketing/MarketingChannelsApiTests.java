package com.beavent.backend.marketing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.platform.messaging.LoggingEmailGateway;
import com.beavent.backend.platform.messaging.LoggingPushGateway;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** Email and push campaigns next to text messages: the same audiences, consent per channel, caps, reports (plan 8.5). */
class MarketingChannelsApiTests extends MarketingTestSupport {

    @Autowired
    LoggingEmailGateway email;

    @Autowired
    LoggingPushGateway push;

    // --- helpers ----------------------------------------------------------------------------------------------

    String verifiedEmail(Person person) {
        String address = "p" + UUID.randomUUID() + "@example.test";
        system.execute(
                "UPDATE iam.users SET email = ?, email_verified_at = now() WHERE phone_e164 = ?",
                address,
                person.phone());
        return address;
    }

    /** A phone of this person with a push token. */
    String phoneApp(Person person) throws Exception {
        String token = "ExponentPushToken[" + UUID.randomUUID() + "]";
        Call registered = call(
                post("/v1/me/devices"),
                Map.of(
                        "installationId",
                        token,
                        "platform",
                        "IOS",
                        "pushToken",
                        token,
                        "appVersion",
                        "1.0.0",
                        "locale",
                        "en"),
                person.token());
        assertThat(registered.status()).as(String.valueOf(registered.body())).isEqualTo(204);
        return token;
    }

    Map<String, Object> campaign(String name, String audience, List<String> channels, String text, String subject) {
        Map<String, Object> body = campaign(name, audience, text, null);
        body.put("channels", channels);
        if (subject != null) body.put("subjects", Map.of("en", subject));
        return body;
    }

    int reachable(Shop shop, String audience, String channel) throws Exception {
        Call c = call(
                get(path(shop, "/audience?audience=" + audience + "&channel=" + channel)),
                null,
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body().get("reachable").asInt();
    }

    String tokenOn(String campaignId, Person person, String channel) {
        return system.resultQuery(
                        "SELECT token FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid AND user_id = ? AND channel = ?",
                        campaignId,
                        userOf(person),
                        channel)
                .fetchOne(0, String.class);
    }

    boolean emailed(String address, String fragment) {
        String last = email.lastMessageTo(address);
        return last != null && last.contains(fragment);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aCampaignGoesOutByEmailAndPushNextToTextWithCountsAndCostsPerChannel() throws Exception {
        Shop shop = shop();
        Person owner = shop.salon().owner();
        Person ana = newPerson();
        Person ben = newPerson();
        Person cy = newPerson();
        for (Person p : List.of(ana, ben, cy)) follow(shop, p, true);
        String anaMail = verifiedEmail(ana);
        String benMail = verifiedEmail(ben);
        String cyMail = verifiedEmail(cy);
        String anaPhone = phoneApp(ana);
        String cyPhone = phoneApp(cy);
        // Cy keeps the phone app but turned push off: no push for Cy, the other channels still work.
        Call off = call(
                put("/v1/me/notification-settings"),
                Map.of(
                        "remindersPush", false,
                        "remindersSms", true,
                        "remindersEmail", true,
                        "quietHours", false,
                        "quietFrom", "21:00",
                        "quietTo", "07:00"),
                cy.token());
        assertThat(off.status()).isEqualTo(200);

        assertThat(reachable(shop, "FOLLOWERS", "EMAIL")).isEqualTo(3);
        assertThat(reachable(shop, "FOLLOWERS", "PUSH")).isEqualTo(1);
        assertThat(reachable(shop, "FOLLOWERS", "SMS")).isEqualTo(3);
        assertThat(call(get(path(shop, "/audience?audience=FOLLOWERS&channel=FAX")), null, owner.token())
                        .status())
                .isEqualTo(400);

        // A push notification is short.
        Map<String, Object> tooLong = campaign("Long", "FOLLOWERS", List.of("PUSH"), "x".repeat(300), null);
        assertThat(call(post(path(shop, "/campaigns")), tooLong, owner.token()).status())
                .isEqualTo(400);

        String id = create(
                shop,
                campaign(
                        "Big sale",
                        "FOLLOWERS",
                        List.of("EMAIL", "PUSH", "SMS"),
                        "Hi {name}, the sale is on.",
                        "Big news"));
        JsonNode created = campaignOf(shop, id);
        assertThat(created.get("channels")).hasSize(3);
        assertThat(created.get("subjects").get("en").asString()).isEqualTo("Big news");

        // The console shows the message on every channel before anything is sent.
        Call preview = call(get(path(shop, "/campaigns/" + id + "/preview")), null, owner.token());
        assertThat(preview.status()).as(String.valueOf(preview.body())).isEqualTo(200);
        JsonNode items = preview.body().get("items");
        assertThat(items).hasSize(3);
        JsonNode mail = items.get(0);
        assertThat(mail.get("channel").asString()).isEqualTo("EMAIL");
        assertThat(mail.get("subject").asString()).isEqualTo("Big news");
        assertThat(mail.get("text").asString())
                .contains("/l/")
                .contains("To stop news and offers from")
                .contains("/u/");
        JsonNode pushItem = items.get(1);
        assertThat(pushItem.get("channel").asString()).isEqualTo("PUSH");
        assertThat(pushItem.get("text").asString()).doesNotContain("/u/");
        assertThat(items.get(2).get("channel").asString()).isEqualTo("SMS");

        // A test goes to the sender's own address; without one it says so.
        assertThat(call(post(path(shop, "/campaigns/" + id + "/test")), Map.of("channel", "EMAIL"), owner.token())
                        .status())
                .as("the sender has no confirmed email address yet")
                .isEqualTo(422);
        String ownerMail = verifiedEmail(owner);
        assertThat(call(post(path(shop, "/campaigns/" + id + "/test")), Map.of("channel", "EMAIL"), owner.token())
                        .status())
                .isEqualTo(200);
        assertThat(emailed(ownerMail, "the sale is on")).isTrue();
        String ownerPhone = phoneApp(owner);
        assertThat(call(post(path(shop, "/campaigns/" + id + "/test")), Map.of("channel", "PUSH"), owner.token())
                        .status())
                .isEqualTo(200);
        assertThat(push.messagesTo(ownerPhone).getFirst().title()).isEqualTo("[Test] Big news");

        assertThat(schedule(shop, id, null).status()).isEqualTo(200);
        marketing.sendDue(Instant.now().plusSeconds(2));
        waitFor("every message to be sent", () -> stat(shop, id, "sent") == 7);

        assertThat(emailed(anaMail, "the sale is on")).isTrue();
        assertThat(emailed(benMail, "the sale is on")).isTrue();
        assertThat(emailed(cyMail, "the sale is on")).isTrue();
        assertThat(push.messagesTo(anaPhone)).hasSize(1);
        assertThat(push.messagesTo(anaPhone).getFirst().title()).isEqualTo("Big news");
        assertThat(push.messagesTo(anaPhone).getFirst().body())
                .startsWith("Hi,")
                .contains("the sale is on");
        assertThat(push.messagesTo(cyPhone)).as("push turned off by the person").isEmpty();
        assertThat(received(ana, "the sale is on")).isTrue();

        // Counts and an estimated cost per channel.
        JsonNode stats = campaignOf(shop, id).get("stats");
        assertThat(stats.get("recipients").asInt()).isEqualTo(7);
        assertThat(stats.get("failed").asInt()).isZero();
        assertThat(stats.get("costCurrency").asString()).isEqualTo("ETB");
        Map<String, JsonNode> byChannel = new HashMap<>();
        stats.get("byChannel").forEach(c -> byChannel.put(c.get("channel").asString(), c));
        assertThat(byChannel.get("SMS").get("sent").asInt()).isEqualTo(3);
        assertThat(byChannel.get("EMAIL").get("sent").asInt()).isEqualTo(3);
        assertThat(byChannel.get("PUSH").get("sent").asInt()).isEqualTo(1);
        assertThat(byChannel.get("SMS").get("costMinor").asLong()).isEqualTo(150);
        assertThat(byChannel.get("EMAIL").get("costMinor").asLong()).isEqualTo(15);
        assertThat(byChannel.get("PUSH").get("costMinor").asLong()).isZero();
        assertThat(stats.get("costMinor").asLong()).isEqualTo(165);

        // Every email's link is counted, and its stop link works with one click and no sign-in: it stops this person
        // on every channel, and only this person.
        String link = tokenOn(id, ana, "EMAIL");
        Call click = call(get("/v1/public/links/" + link), null, null);
        assertThat(click.status()).isEqualTo(200);
        assertThat(click.body().get("params").get("utm_source").asString()).isEqualTo("email");
        assertThat(call(post("/v1/public/marketing/stop/" + link), null, null).status())
                .isEqualTo(204);
        assertThat(system.resultQuery(
                                "SELECT count(*) FROM comms.suppressions WHERE org_id = ? AND channel IN ('SMS','EMAIL','PUSH')",
                                shop.salon().id())
                        .fetchOne(0, Integer.class))
                .isEqualTo(3);
        assertThat(reachable(shop, "FOLLOWERS", "EMAIL")).isEqualTo(2);
        assertThat(reachable(shop, "FOLLOWERS", "PUSH")).isZero();
        assertThat(reachable(shop, "FOLLOWERS", "SMS")).isEqualTo(2);
    }

    @Test
    void clientsAgreeChannelByChannelAndOneStopWithdrawsEveryChannel() throws Exception {
        Shop shop = shop();
        Person owner = shop.salon().owner();
        String address = "client" + UUID.randomUUID() + "@example.test";
        String phone = newPhone();
        UUID customer = UUID.randomUUID();
        system.execute(
                "INSERT INTO crm.customers (id, org_id, first_name, display_name, phone_e164, email, source)"
                        + " VALUES (?, ?, 'Selam', 'Selam', ?, ?, 'WALK_IN')",
                customer,
                shop.salon().id(),
                phone,
                address);
        String consent = shop.salon().path("/customers/" + customer + "/marketing-consent");

        // Nothing is agreed yet, on any channel.
        Call all = call(get(shop.salon().path("/customers/" + customer + "/marketing-consents")), null, owner.token());
        assertThat(all.status()).as(String.valueOf(all.body())).isEqualTo(200);
        assertThat(all.body().get("items")).hasSize(3);
        all.body()
                .get("items")
                .forEach(c -> assertThat(c.get("granted").asBoolean()).isFalse());
        assertThat(reachable(shop, "CLIENTS", "EMAIL")).isZero();

        // Agreement to email is recorded on its own: text messages stay off.
        Call granted = call(
                put(consent), Map.of("granted", true, "channel", "EMAIL", "note", "on the paper form"), owner.token());
        assertThat(granted.status()).as(String.valueOf(granted.body())).isEqualTo(200);
        assertThat(granted.text("channel")).isEqualTo("EMAIL");
        assertThat(call(get(consent + "?channel=SMS"), null, owner.token())
                        .body()
                        .get("granted")
                        .asBoolean())
                .isFalse();
        assertThat(reachable(shop, "CLIENTS", "EMAIL")).isEqualTo(1);
        assertThat(reachable(shop, "CLIENTS", "SMS")).isZero();
        assertThat(call(put(consent), Map.of("granted", true, "channel", "SMS"), owner.token())
                        .status())
                .isEqualTo(200);

        String id = create(
                shop,
                campaign("Hello clients", "CLIENTS", List.of("EMAIL", "SMS"), "Hello {name}, we miss you.", null));
        assertThat(schedule(shop, id, null).status()).isEqualTo(200);
        marketing.sendDue(Instant.now().plusSeconds(2));
        waitFor("both messages", () -> stat(shop, id, "sent") == 2);
        assertThat(emailed(address, "Hello Selam, we miss you.")).isTrue();
        assertThat(sms.messagesTo(phone).stream().anyMatch(m -> m.contains("Hello Selam")))
                .isTrue();

        String token = system.resultQuery(
                        "SELECT token FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid AND channel = 'EMAIL'",
                        id)
                .fetchOne(0, String.class);
        assertThat(call(post("/v1/public/marketing/stop/" + token), null, null).status())
                .isEqualTo(204);
        Call after =
                call(get(shop.salon().path("/customers/" + customer + "/marketing-consents")), null, owner.token());
        after.body()
                .get("items")
                .forEach(c -> assertThat(c.get("granted").asBoolean()).isFalse());
        assertThat(reachable(shop, "CLIENTS", "EMAIL")).isZero();
        assertThat(reachable(shop, "CLIENTS", "SMS")).isZero();

        // Only a recorded agreement of one's own brings a stopped client back into an audience: the stop stays.
        assertThat(call(put(consent), Map.of("granted", true, "channel", "EMAIL"), owner.token())
                        .status())
                .isEqualTo(200);
        JsonNode sameAudience = call(get(path(shop, "/audience?audience=CLIENTS&channel=EMAIL")), null, owner.token())
                .body();
        assertThat(sameAudience.get("reachable").asInt()).isZero();
        assertThat(sameAudience.get("suppressed").asInt()).isEqualTo(1);
    }

    @Test
    void aBusinessHasADailyMessageLimitThatCutsACampaignShort() throws Exception {
        Shop shop = shop();
        Person owner = shop.salon().owner();
        Person ana = newPerson();
        Person ben = newPerson();
        Person cy = newPerson();
        for (Person p : List.of(ana, ben, cy)) follow(shop, p, true);

        // The business already queued all but one of the day's messages (the limit is 2,000 by default).
        String filler = create(shop, campaign("Earlier", "FOLLOWERS", "Earlier today.", null));
        system.execute(
                "INSERT INTO marketing.campaign_recipients (org_id, campaign_id, destination_hash, status)"
                        + " SELECT ?, ?::uuid, md5(g::text), 'SENT' FROM generate_series(1, 1999) g",
                shop.salon().id(),
                filler);
        try {
            String id = create(shop, campaign("Today", "FOLLOWERS", "Today only.", null));
            assertThat(schedule(shop, id, null).status()).isEqualTo(200);
            marketing.sendDue(Instant.now().plusSeconds(2));
            waitFor("the one message that fits", () -> stat(shop, id, "recipients") == 1);
            assertThat(campaignOf(shop, id).get("stats").get("capped").asInt()).isEqualTo(2);

            // Nothing more can be started today.
            String more = create(shop, campaign("More", "FOLLOWERS", "More.", null));
            Call refused = schedule(shop, more, null);
            assertThat(refused.status()).as(String.valueOf(refused.body())).isEqualTo(422);
            assertThat(String.valueOf(refused.body())).contains("daily limit");
        } finally {
            system.execute(
                    "DELETE FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid AND user_id IS NULL",
                    filler);
        }
    }

    // --- the box at booking ------------------------------------------------------------------------------------

    Call bookWith(Shop shop, Person person, String hhmm, Object agreement) throws Exception {
        Map<String, Object> hold = new HashMap<>();
        hold.put("items", List.of(item(shop.variant(), shop.abebe())));
        hold.put("start", at(day(), hhmm).toInstant().toString());
        Call held = call(post("/v1/public/locations/" + shop.salon().location1() + "/holds"), hold, null);
        assertThat(held.status()).as(String.valueOf(held.body())).isEqualTo(201);
        Map<String, Object> confirm = new HashMap<>(Map.of(
                "locationId", shop.salon().location1().toString(),
                "holdId", held.text("holdId"),
                "holderKey", held.text("holderKey")));
        if (agreement != null) confirm.put("marketingAgreement", agreement);
        Call booked = call(post("/v1/me/appointments"), confirm, person.token());
        assertThat(booked.status()).as(String.valueOf(booked.body())).isEqualTo(201);
        return booked;
    }

    int agreements(Shop shop, Person person) {
        return system.resultQuery(
                        "SELECT count(*) FROM crm.customer_consents k JOIN crm.customers c ON c.id = k.customer_id"
                                + " WHERE c.org_id = ? AND c.user_id = ? AND k.granted AND k.source = 'CHECKOUT'"
                                + " AND k.evidence->>'surface' = 'booking' AND k.purpose = ?",
                        shop.salon().id(),
                        userOf(person),
                        "MARKETING_SMS")
                .fetchOne(0, Integer.class);
    }

    @Test
    void theBoxAtBookingRecordsTheAgreementOnlyWhenTicked() throws Exception {
        Shop shop = shop();
        Person ana = newPerson();
        Person ben = newPerson();
        Person cy = newPerson();
        bookWith(shop, ana, "10:00", Map.of("agreed", true, "wording", "Send me news and offers from the salon"));
        bookWith(shop, ben, "13:00", Map.of("agreed", false));
        bookWith(shop, cy, "15:00", null);

        assertThat(agreements(shop, ana)).isEqualTo(1);
        assertThat(agreements(shop, ben)).isZero();
        assertThat(agreements(shop, cy)).isZero();
        // The agreement is real: the business can now text her, and only her.
        assertThat(reachable(shop, "CLIENTS", "SMS")).isEqualTo(1);
    }
}
