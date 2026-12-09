package com.beavent.backend.marketing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Bookings credited to the campaign message a person clicked (plan 8.5): inside and outside the window, the last
 * click wins, a repeated announcement adds nothing, another business's messages are never credited, and the
 * campaign's report carries the numbers.
 */
class MarketingConversionsApiTests extends MarketingTestSupport {

    @Autowired
    MarketingConversions conversions;

    // --- helpers ----------------------------------------------------------------------------------------------

    /** A booking made by the signed-in person at the shop (pay later, confirmed at once). */
    String book(Shop shop, Person person, String hhmm) throws Exception {
        Map<String, Object> hold = new HashMap<>();
        hold.put("items", List.of(item(shop.variant(), shop.abebe())));
        hold.put("start", at(day(), hhmm).toInstant().toString());
        Call held = call(post("/v1/public/locations/" + shop.salon().location1() + "/holds"), hold, null);
        assertThat(held.status()).as(String.valueOf(held.body())).isEqualTo(201);
        Call booked = call(
                post("/v1/me/appointments"),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "holdId", held.text("holdId"),
                        "holderKey", held.text("holderKey")),
                person.token());
        assertThat(booked.status()).as(String.valueOf(booked.body())).isEqualTo(201);
        return system.resultQuery(
                        "SELECT a.id::text FROM scheduling.appointments a JOIN crm.customers c"
                                + " ON c.org_id = a.org_id AND c.id = a.customer_id"
                                + " WHERE a.org_id = ? AND c.user_id = ? ORDER BY a.created_at DESC LIMIT 1",
                        shop.salon().id(),
                        userOf(person))
                .fetchOne(0, String.class);
    }

    /** One message of a campaign to the person: when it was queued and (maybe) when it was last clicked. */
    void message(Shop shop, String campaignId, Person person, String channel, Instant queued, Instant clicked) {
        system.execute(
                "INSERT INTO marketing.campaign_recipients (id, org_id, campaign_id, user_id, destination_hash, token,"
                        + " channel, status, queued_at, clicked_at, last_clicked_at)"
                        + " VALUES (?, ?, ?::uuid, ?, ?, ?, ?, 'SENT', ?::timestamptz, ?::timestamptz, ?::timestamptz)",
                UUID.randomUUID(),
                shop.salon().id(),
                campaignId,
                userOf(person),
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString().replace("-", ""),
                channel,
                queued.toString(),
                clicked == null ? null : clicked.toString(),
                clicked == null ? null : clicked.toString());
    }

    static Instant ago(long days) {
        return Instant.now().minus(days, ChronoUnit.DAYS);
    }

    String draft(Shop shop, String name) throws Exception {
        return create(shop, campaign(name, "FOLLOWERS", "Hello {name}", null));
    }

    int credits(String appointmentId) {
        return system.resultQuery(
                        "SELECT count(*) FROM marketing.conversions WHERE appointment_id = ?::uuid", appointmentId)
                .fetchOne(0, Integer.class);
    }

    Map<String, String> credit(String appointmentId, String basis) {
        var r = system.resultQuery(
                        "SELECT campaign_id::text AS campaign, channel, amount_minor::text AS amount"
                                + " FROM marketing.conversions WHERE appointment_id = ?::uuid AND basis = ?",
                        appointmentId,
                        basis)
                .fetchOne();
        return r == null
                ? null
                : Map.of(
                        "campaign", r.get("campaign", String.class),
                        "channel", r.get("channel", String.class),
                        "amount", r.get("amount", String.class));
    }

    long price(String appointmentId) {
        return system.resultQuery(
                        "SELECT coalesce(sum(quoted_price_minor), 0) FROM scheduling.appointment_items WHERE appointment_id = ?::uuid",
                        appointmentId)
                .fetchOne(0, Long.class);
    }

    /**
     * What a succeeded refund does to the order a booking was paid with (the payments triggers keep these columns
     * in step): the order has been paid and {@code refunded} of it has been returned. A pay-later booking has no
     * order, so one is attached (a draft, which the totals check leaves alone; only the money columns matter here).
     */
    void refund(String appointmentId, long paid, long refunded) {
        String payment = refunded >= paid ? "REFUNDED" : "PARTIALLY_REFUNDED";
        Object order = system.resultQuery(
                        "SELECT order_id FROM scheduling.appointments WHERE id = ?::uuid", appointmentId)
                .fetchOne(0);
        if (order == null) {
            UUID id = UUID.randomUUID();
            system.execute(
                    "INSERT INTO commerce.orders (id, org_id, legal_entity_id, number, customer_id, channel, status,"
                            + " currency_code, prices_include_tax, paid_minor, refunded_minor, payment_status)"
                            + " SELECT ?, a.org_id, (SELECT le.id FROM tenant.legal_entities le WHERE le.org_id = a.org_id LIMIT 1),"
                            + " ?, a.customer_id, 'MARKETPLACE_APP', 'DRAFT',"
                            + " (SELECT i.currency_code FROM scheduling.appointment_items i WHERE i.appointment_id = a.id"
                            + " ORDER BY i.seq LIMIT 1), false, ?, ?, ?"
                            + " FROM scheduling.appointments a WHERE a.id = ?::uuid",
                    id,
                    "T-" + id.toString().substring(0, 12),
                    paid,
                    refunded,
                    payment,
                    appointmentId);
            assertThat(system.execute(
                            "UPDATE scheduling.appointments SET order_id = ? WHERE id = ?::uuid", id, appointmentId))
                    .isEqualTo(1);
        } else {
            system.execute(
                    "UPDATE commerce.orders SET paid_minor = ?, refunded_minor = ?, payment_status = ? WHERE id = ?",
                    paid,
                    refunded,
                    payment,
                    order);
        }
    }

    /** A booking credited to a clicked campaign on both bases; returns the appointment and the campaign. */
    String[] credited(Shop shop, String name, String hhmm) throws Exception {
        Person ana = newPerson();
        String campaign = draft(shop, name);
        message(shop, campaign, ana, "SMS", ago(2), ago(1));
        String appointment = book(shop, ana, hhmm);
        waitFor("both credits", () -> credits(appointment) == 2);
        return new String[] {appointment, campaign};
    }

    void assertRevenue(
            JsonNode stats,
            int conversions,
            long net,
            long gross,
            long refunded,
            long receivedNet,
            long receivedGross) {
        assertThat(stats.get("conversions").asInt())
                .as("a refunded booking is still a conversion")
                .isEqualTo(conversions);
        assertThat(stats.get("revenueMinor").asLong()).as("net").isEqualTo(net);
        assertThat(stats.get("grossRevenueMinor").asLong()).as("gross").isEqualTo(gross);
        assertThat(stats.get("refundedMinor").asLong()).as("refunded").isEqualTo(refunded);
        assertThat(stats.get("receivedRevenueMinor").asLong())
                .as("received net")
                .isEqualTo(receivedNet);
        assertThat(stats.get("receivedGrossRevenueMinor").asLong())
                .as("received gross")
                .isEqualTo(receivedGross);
        JsonNode channel = stats.get("byChannel").get(0);
        assertThat(channel.get("conversions").asInt()).isEqualTo(conversions);
        assertThat(channel.get("revenueMinor").asLong()).isEqualTo(net);
        assertThat(channel.get("grossRevenueMinor").asLong()).isEqualTo(gross);
        assertThat(channel.get("refundedMinor").asLong()).isEqualTo(refunded);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aBookingIsCreditedToTheCampaignClickedLastAndTheReportShowsIt() throws Exception {
        Shop shop = shop();
        Person ana = newPerson();
        String older = draft(shop, "Older");
        String newer = draft(shop, "Newer");
        // Older: sent 4 days ago, clicked 3 days ago. Newer: sent 6 days ago, clicked yesterday.
        message(shop, older, ana, "SMS", ago(4), ago(3));
        message(shop, newer, ana, "EMAIL", ago(6), ago(1));

        String appointment = book(shop, ana, "10:00");
        waitFor("both credits", () -> credits(appointment) == 2);
        long amount = price(appointment);
        assertThat(amount).isPositive();

        // By click (the primary figure): the latest click, the newer campaign's email.
        Map<String, String> byClick = credit(appointment, "CLICK");
        assertThat(byClick.get("campaign")).isEqualTo(newer);
        assertThat(byClick.get("channel")).isEqualTo("EMAIL");
        assertThat(byClick.get("amount")).isEqualTo(String.valueOf(amount));
        // By receipt: the latest message sent in the window, the older campaign's text message.
        Map<String, String> byReceipt = credit(appointment, "RECEIVED");
        assertThat(byReceipt.get("campaign")).isEqualTo(older);

        JsonNode stats = campaignOf(shop, newer).get("stats");
        assertThat(stats.get("conversions").asInt()).isEqualTo(1);
        assertThat(stats.get("revenueMinor").asLong()).isEqualTo(amount);
        assertThat(stats.get("revenueCurrency").asString()).isNotBlank();
        assertThat(stats.get("receivedConversions").asInt()).isZero();
        assertThat(stats.get("byChannel").get(0).get("channel").asString()).isEqualTo("EMAIL");
        assertThat(stats.get("byChannel").get(0).get("conversions").asInt()).isEqualTo(1);
        assertThat(stats.get("byChannel").get(0).get("revenueMinor").asLong()).isEqualTo(amount);

        JsonNode olderStats = campaignOf(shop, older).get("stats");
        assertThat(olderStats.get("conversions").asInt()).isZero();
        assertThat(olderStats.get("revenueMinor").asLong()).isZero();
        assertThat(olderStats.get("receivedConversions").asInt()).isEqualTo(1);
        assertThat(olderStats.get("receivedRevenueMinor").asLong()).isEqualTo(amount);

        // The same announcement again (or by hand) adds nothing.
        assertThat(conversions.attributeAppointment(UUID.fromString(appointment)))
                .isZero();
        assertThat(credits(appointment)).isEqualTo(2);
    }

    @Test
    void nothingIsCreditedOutsideTheWindowBeforeTheClickFromAnotherBusinessOrWithoutAClick() throws Exception {
        Shop shop = shop();
        Shop other = shop();
        int window = conversions.windowDays();
        String campaign = draft(shop, "Spring");
        String foreign = draft(other, "Elsewhere");

        Person tooLate = newPerson(); // clicked longer ago than the window
        message(shop, campaign, tooLate, "SMS", ago(window + 8), ago(window + 3));
        Person early = newPerson(); // "clicked" after the booking was made
        message(shop, campaign, early, "SMS", ago(2), Instant.now().plus(1, ChronoUnit.HOURS));
        Person elsewhere = newPerson(); // clicked another business's campaign, not this one's
        message(other, foreign, elsewhere, "SMS", ago(2), ago(1));
        Person unclicked = newPerson(); // was sent the message in the window but never opened it
        message(shop, campaign, unclicked, "SMS", ago(1), null);
        Person control = newPerson(); // clicked yesterday
        message(shop, campaign, control, "SMS", ago(2), ago(1));

        String lateBooking = book(shop, tooLate, "09:00");
        String earlyBooking = book(shop, early, "11:00");
        String foreignBooking = book(shop, elsewhere, "13:00");
        String unclickedBooking = book(shop, unclicked, "15:00");
        String controlBooking = book(shop, control, "16:30");
        // Announcements are handled in order: once the last one has its credit, the earlier ones were handled too.
        waitFor("the control credit", () -> credits(controlBooking) == 2);

        assertThat(credits(lateBooking)).as("outside the window").isZero();
        assertThat(credit(earlyBooking, "CLICK")).as("click after the booking").isNull();
        assertThat(credits(foreignBooking)).as("another business's message").isZero();
        assertThat(system.resultQuery("SELECT count(*) FROM marketing.conversions WHERE campaign_id = ?::uuid", foreign)
                        .fetchOne(0, Integer.class))
                .isZero();
        assertThat(credit(unclickedBooking, "CLICK")).as("never clicked").isNull();
        assertThat(credit(unclickedBooking, "RECEIVED"))
                .as("but it reached them")
                .isNotNull();

        // Handled by hand later, still nothing: the window is counted from the booking's own time.
        assertThat(conversions.attributeAppointment(UUID.fromString(lateBooking)))
                .isZero();
        JsonNode stats = campaignOf(shop, campaign).get("stats");
        assertThat(stats.get("conversions").asInt())
                .as("only the control, by click")
                .isEqualTo(1);
        // By receipt: those whose message was sent in the window (unclicked, early and the control).
        assertThat(stats.get("receivedConversions").asInt()).isEqualTo(3);
    }

    @Test
    void aPartRefundLowersTheRevenueButNotTheCount() throws Exception {
        Shop shop = shop();
        String[] made = credited(shop, "Part refund", "10:00");
        long amount = price(made[0]);
        assertThat(amount).isGreaterThan(3);
        JsonNode before = campaignOf(shop, made[1]).get("stats");
        assertRevenue(before, 1, amount, amount, 0, amount, amount);

        long returned = amount / 3;
        refund(made[0], amount, returned);
        JsonNode after = campaignOf(shop, made[1]).get("stats");
        assertRevenue(after, 1, amount - returned, amount, returned, amount - returned, amount);
        assertThat(credit(made[0], "CLICK").get("amount"))
                .as("the credited amount is kept as it was")
                .isEqualTo(String.valueOf(amount));
    }

    @Test
    void aFullRefundLeavesNothingNetAndTheGrossAsItWas() throws Exception {
        Shop shop = shop();
        String[] made = credited(shop, "Full refund", "11:00");
        long amount = price(made[0]);
        assertThat(amount).isPositive();

        // Cancelled and the money returned: net 0, still counted, gross kept.
        refund(made[0], amount, amount);
        system.execute(
                "UPDATE scheduling.appointments SET status = 'CANCELLED', cancelled_at = now() WHERE id = ?::uuid",
                made[0]);
        assertRevenue(campaignOf(shop, made[1]).get("stats"), 1, 0, amount, amount, 0, amount);
    }

    @Test
    void aCancelledBookingWithNoRefundKeepsItsAmount() throws Exception {
        Shop shop = shop();
        String[] made = credited(shop, "No refund", "12:00");
        long amount = price(made[0]);
        system.execute(
                "UPDATE scheduling.appointments SET status = 'CANCELLED', cancelled_at = now() WHERE id = ?::uuid",
                made[0]);
        // Decided by what was returned, never by status: the business kept the money (a late cancellation).
        assertRevenue(campaignOf(shop, made[1]).get("stats"), 1, amount, amount, 0, amount, amount);
    }
}
