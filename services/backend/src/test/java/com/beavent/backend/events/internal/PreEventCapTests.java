package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.databind.JsonNode;

/**
 * The cap on online ticket sales before an organizer's first event has taken place (docs/04 §3, plan 6.4): the buyer is
 * told sales are paused, the organizer sees the cap in the sales report, and free tickets are not counted.
 */
class PreEventCapTests extends EventSalesTestSupport {

    @Value("${beavent.events.pre-event-sales-cap-minor}")
    long configuredCap;

    @Value("${beavent.recovery.default-exposure-cap-minor}")
    long recoveryCap;

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    void setCap(Live live, long capMinor) {
        system.execute(
                "INSERT INTO trust.risk_profiles (org_id, max_outstanding_receivable_minor, currency_code)"
                        + " VALUES (?::uuid, ?, 'ETB') ON CONFLICT (org_id) DO UPDATE SET"
                        + " max_outstanding_receivable_minor = EXCLUDED.max_outstanding_receivable_minor",
                live.salon().id().toString(),
                capMinor);
    }

    JsonNode report(Live live) throws Exception {
        Call c = call(get(url(live, "/sales")), null, live.salon().owner().token());
        assertThat(c.status()).isEqualTo(200);
        return c.body();
    }

    @Test
    void theCapIsTheOneStageFiveAlreadyConfiguresAndItFollowsTheOrganizersOwnLimit() throws Exception {
        assertThat(configuredCap)
                .as("it follows the refund exposure cap unless set apart")
                .isEqualTo(recoveryCap);
        Live live = live("Cap Default", false, List.of(type("Free", "FREE", 0, 5)));
        JsonNode cap = report(live).get("salesCap");
        assertThat(cap.get("capMinor").asLong()).isEqualTo(configuredCap);
        assertThat(cap.get("soldMinor").asLong()).isZero();
        assertThat(cap.get("reached").asBoolean()).isFalse();
        setCap(live, 123_000);
        assertThat(report(live).get("salesCap").get("capMinor").asLong()).isEqualTo(123_000);
    }

    @Test
    void salesPauseAtTheCapForPaidTicketsWithAClearAnswerAndFreeOnesGoOn() throws Exception {
        Live live = live("Cap Night", true, List.of(type("Regular", "PAID", 50_000, 20), type("Free", "FREE", 0, 20)));
        String regular = typeId(live, "Regular");
        String free = typeId(live, "Free");
        setCap(live, 100_000);
        Person a = newPerson();
        Person b = newPerson();
        String quoteUrl = "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote";
        Map<String, Object> one = Map.of("items", List.of(Map.of("ticketTypeId", regular, "quantity", 1)));

        assertThat(call(post("/v1/me/event-orders"), order(live, regular, 1), a.token())
                        .status())
                .isEqualTo(201);
        assertThat(option(options(live), "Regular")).isNotNull();
        assertThat(call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                        .body()
                        .get("salesPaused")
                        .asBoolean())
                .isFalse();
        // Br 1,000 is the cap: a second ticket still fits, exactly.
        Call second = call(post("/v1/me/event-orders"), order(live, regular, 1), b.token());
        assertThat(second.status()).isEqualTo(201);
        JsonNode atCap = report(live).get("salesCap");
        assertThat(atCap.get("soldMinor").asLong()).isEqualTo(100_000);
        assertThat(atCap.get("reached").asBoolean()).isTrue();

        // One more is refused with a reason a screen can show; the price check says so too; the ticket list says it.
        Call refused = call(post("/v1/me/event-orders"), order(live, regular, 1), a.token());
        assertThat(refused.status()).isEqualTo(409);
        assertThat(refused.body().get("code").asString()).isEqualTo("CONFLICT");
        assertThat(refused.body().get("reason").asString()).isEqualTo("PRE_EVENT_SALES_CAP");
        Call quote = call(post(quoteUrl), one, null);
        assertThat(quote.status()).isEqualTo(409);
        assertThat(quote.body().get("reason").asString()).isEqualTo("PRE_EVENT_SALES_CAP");
        JsonNode tickets = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/tickets"), null, null)
                .body();
        assertThat(tickets.get("salesPaused").asBoolean()).isTrue();

        // Free tickets take no online money: they are still sold, and what they cost is not counted.
        Call gift = call(post("/v1/me/event-orders"), order(live, free, 2), a.token());
        assertThat(gift.status()).isEqualTo(201);
        assertThat(report(live).get("salesCap").get("soldMinor").asLong()).isEqualTo(100_000);

        // An order let go gives its room back.
        assertThat(call(post("/v1/me/event-orders/" + second.text("id") + "/cancel"), null, b.token())
                        .text("status"))
                .isEqualTo("CANCELLED");
        assertThat(report(live).get("salesCap").get("reached").asBoolean()).isFalse();
        assertThat(call(post("/v1/me/event-orders"), order(live, regular, 1), a.token())
                        .status())
                .isEqualTo(201);
    }

    @Test
    void afterAnEventHasTakenPlaceTheCapNoLongerHolds() throws Exception {
        Live first = live("First Night", true, List.of(type("Free", "FREE", 0, 10)));
        setCap(first, 10_000);
        assertThat(report(first).has("salesCap")).isTrue();
        // Someone holds a ticket and the date goes by.
        assertThat(call(
                                post("/v1/me/event-orders"),
                                order(first, typeId(first, "Free"), 1),
                                newPerson().token())
                        .status())
                .isEqualTo(201);
        system.execute(
                "UPDATE events.occurrences SET starts_at = now() - interval '3 days',"
                        + " ends_at = now() - interval '3 days' + interval '3 hours' WHERE event_id = ?::uuid",
                first.eventId());

        assertThat(report(first).has("salesCap"))
                .as("an event took place: no cap")
                .isFalse();
        Live second = liveIn(first.salon(), "Second Night", List.of(type("Big", "PAID", 500_000, 10)));
        Call big = call(
                post("/v1/me/event-orders"),
                order(second, typeId(second, "Big"), 2),
                newPerson().token());
        assertThat(big.status()).as(big.raw()).isEqualTo(201);
        assertThat(report(second).has("salesCap")).isFalse();
        assertThat(call(get("/v1/public/events/" + second.orgSlug() + "/" + second.slug() + "/tickets"), null, null)
                        .body()
                        .get("salesPaused")
                        .asBoolean())
                .isFalse();
    }
}
