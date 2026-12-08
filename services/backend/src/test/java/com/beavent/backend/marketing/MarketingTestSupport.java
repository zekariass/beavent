package com.beavent.backend.marketing;

import static com.beavent.db.iam.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.scheduling.SchedulingTestSupport;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** What the marketing tests share: shops, people, campaigns and waiting for the messages. */
abstract class MarketingTestSupport extends SchedulingTestSupport {

    @Autowired
    Marketing marketing;

    // --- helpers ----------------------------------------------------------------------------------------------

    static void waitFor(String what, BooleanSupplier condition) throws InterruptedException {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(60));
        while (!condition.getAsBoolean()) {
            if (Instant.now().isAfter(deadline)) {
                throw new AssertionError("timed out waiting for " + what);
            }
            Thread.sleep(100);
        }
    }

    String slug(Shop shop) {
        return system.resultQuery(
                        "SELECT slug::text FROM tenant.organizations WHERE id = ?",
                        shop.salon().id())
                .fetchOne(0, String.class);
    }

    UUID userOf(Person person) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(person.phone()))
                .fetchSingle(USERS.ID);
    }

    String path(Shop shop, String rest) {
        return shop.salon().path("/marketing" + rest);
    }

    Map<String, Object> campaign(String name, String audience, String en, String am) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("audience", audience);
        Map<String, String> texts = new HashMap<>();
        if (en != null) texts.put("en", en);
        if (am != null) texts.put("am", am);
        body.put("texts", texts);
        return body;
    }

    Call follow(Shop shop, Person person, boolean notifications) throws Exception {
        Call c = call(put("/v1/me/follows/" + slug(shop)), Map.of("notifications", notifications), person.token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c;
    }

    String create(Shop shop, Map<String, Object> body) throws Exception {
        Call c = call(post(path(shop, "/campaigns")), body, shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        return c.text("id");
    }

    Call schedule(Shop shop, String id, Instant at) throws Exception {
        return call(
                post(path(shop, "/campaigns/" + id + "/schedule")),
                at == null ? Map.of() : Map.of("at", at.toString()),
                shop.salon().owner().token());
    }

    JsonNode campaignOf(Shop shop, String id) throws Exception {
        Call c = call(
                get(path(shop, "/campaigns/" + id)), null, shop.salon().owner().token());
        assertThat(c.status()).isEqualTo(200);
        return c.body();
    }

    /** One number from a campaign's stats, for waiting on (no checked exceptions). */
    int stat(Shop shop, String id, String field) {
        try {
            return campaignOf(shop, id).get("stats").get(field).asInt();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    boolean received(Person person, String fragment) {
        return sms.messagesTo(person.phone()).stream().anyMatch(m -> m.contains(fragment));
    }

    String tokenOf(String campaignId, Person person) {
        return system.resultQuery(
                        "SELECT token FROM marketing.campaign_recipients WHERE campaign_id = ?::uuid AND user_id = ?",
                        campaignId,
                        userOf(person))
                .fetchOne(0, String.class);
    }
}
