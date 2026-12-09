package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.marketing.MarketingConversions;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * Tickets bought after a click on a campaign's link are credited to that campaign (plan 8.5): by the announcement
 * that the tickets were issued, once per order, and never from another business's messages.
 */
class OrderConversionTests extends EventSalesTestSupport {

    @Autowired
    MarketingConversions conversions;

    String draft(Live live, String name) throws Exception {
        Call made = call(
                post(live.salon().path("/marketing/campaigns")),
                Map.of("name", name, "audience", "FOLLOWERS", "texts", Map.of("en", "Tickets are on sale")),
                live.salon().owner().token());
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(201);
        return made.text("id");
    }

    void clicked(Live live, String campaignId, Person person, Instant clickedAt) {
        UUID user = system.resultQuery("SELECT id FROM iam.users WHERE phone_e164 = ?", person.phone())
                .fetchOne(0, UUID.class);
        system.execute(
                "INSERT INTO marketing.campaign_recipients (id, org_id, campaign_id, user_id, destination_hash, token,"
                        + " channel, status, queued_at, clicked_at, last_clicked_at)"
                        + " VALUES (?, ?, ?::uuid, ?, ?, ?, 'SMS', 'SENT', ?::timestamptz, ?::timestamptz, ?::timestamptz)",
                UUID.randomUUID(),
                live.salon().id(),
                campaignId,
                user,
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString().replace("-", ""),
                clickedAt.minus(1, ChronoUnit.DAYS).toString(),
                clickedAt.toString(),
                clickedAt.toString());
    }

    int credits(String orderId) {
        return count("SELECT count(*) FROM marketing.conversions WHERE order_id = ?::uuid", orderId);
    }

    @Test
    void ticketsBoughtAfterAClickAreCreditedOnceAndOnlyFromTheSameBusiness() throws Exception {
        Live live = live("Conversion Night", false, List.of(type("Open door", "FREE", 0, 20)));
        Live elsewhere = live("Other Night", false, List.of(type("Open door", "FREE", 0, 20)));
        String open = typeId(live, "Open door");
        String campaign = draft(live, "Tickets");
        String foreign = draft(elsewhere, "Not ours");

        Person ana = newPerson(); // clicked this business's campaign yesterday
        clicked(live, campaign, ana, Instant.now().minus(1, ChronoUnit.DAYS));
        Person ben = newPerson(); // clicked only another business's campaign
        clicked(elsewhere, foreign, ben, Instant.now().minus(1, ChronoUnit.DAYS));
        Person cy = newPerson(); // clicked this business's campaign, but long ago
        clicked(live, campaign, cy, Instant.now().minus(conversions.windowDays() + 5L, ChronoUnit.DAYS));

        Call anaOrder = place(live, open, 2, ana.token());
        Call benOrder = place(live, open, 1, ben.token());
        Call cyOrder = place(live, open, 1, cy.token());
        for (Call c : List.of(anaOrder, benOrder, cyOrder)) {
            assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
        }
        String anaId = anaOrder.text("id");
        waitFor("the credit for the order", () -> credits(anaId) >= 1);

        // Two tickets were issued but the order is credited once; the click is the credit, the message is the second.
        assertThat(count(
                        "SELECT count(*) FROM marketing.conversions WHERE order_id = ?::uuid AND basis = 'CLICK'"
                                + " AND campaign_id = ?::uuid AND channel = 'SMS'",
                        anaId,
                        campaign))
                .isEqualTo(1);
        assertThat(conversions.attributeOrder(UUID.fromString(anaId)))
                .as("a repeat adds nothing")
                .isZero();

        // Handled in order: once the later orders were seen, they are known to have earned nothing.
        waitFor(
                "tickets of the other orders",
                () -> count(
                                "SELECT count(*) FROM events.tickets WHERE order_id IN (?::uuid, ?::uuid)",
                                benOrder.text("id"),
                                cyOrder.text("id"))
                        >= 2);
        assertThat(conversions.attributeOrder(UUID.fromString(benOrder.text("id"))))
                .isZero();
        assertThat(conversions.attributeOrder(UUID.fromString(cyOrder.text("id"))))
                .isZero();
        assertThat(credits(benOrder.text("id"))).as("another business's click").isZero();
        assertThat(credits(cyOrder.text("id"))).as("outside the window").isZero();

        // The campaign's report counts it (a free order is a conversion worth nothing).
        Call report = call(
                get(live.salon().path("/marketing/campaigns/" + campaign)),
                null,
                live.salon().owner().token());
        assertThat(report.body().get("stats").get("conversions").asInt()).isEqualTo(1);
        assertThat(report.body().get("stats").get("revenueMinor").asLong()).isZero();
        assertThat(report.body().get("stats").get("grossRevenueMinor").asLong()).isZero();
        assertThat(report.body().get("stats").get("refundedMinor").asLong()).isZero();
    }
}
