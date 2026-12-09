package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Promo codes on tickets (plan 6.4): the commerce engine prices them; the checkout shows the answer in words and places
 * the order at the price the buyer saw, and never at a code that has stopped working.
 */
class TicketPromoCodeTests extends EventSalesTestSupport {

    UUID promotion(Live live, String code, String percent, Integer maxUses) {
        UUID org = live.salon().id();
        UUID promotion = (UUID) system.fetchValue(
                "INSERT INTO commerce.promotions (org_id, market_id, name, kind, percent_off, currency_code, eligibility,"
                        + " valid_during) VALUES (?::uuid, (SELECT id FROM ref.markets WHERE code = 'ET'), 'Early supporters',"
                        + " 'PERCENT_OFF', ?::numeric, 'ETB', 'EVERYONE', tstzrange('2026-01-01', '2030-12-31'))"
                        + " RETURNING id",
                org,
                percent);
        system.execute(
                "INSERT INTO commerce.promo_codes (org_id, promotion_id, code, kind, max_uses, valid_during)"
                        + " VALUES (?::uuid, ?::uuid, ?, 'DISCOUNT', ?::int, tstzrange('2026-01-01', '2030-12-31'))",
                org,
                promotion,
                code,
                maxUses);
        return promotion;
    }

    JsonNode quote(Live live, String typeId, int quantity, String code) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("items", List.of(Map.of("ticketTypeId", typeId, "quantity", quantity)));
        if (code != null) body.put("promoCode", code);
        Call c = call(post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/quote"), body, null);
        assertThat(c.status()).as(c.raw()).isEqualTo(200);
        return c.body();
    }

    @Test
    void aPromoCodeDiscountsTicketsAndTheOrderIsPlacedAtThePriceTheBuyerSaw() throws Exception {
        Live live = live("Promo Night", true, List.of(type("Regular", "PAID", 100_000, 20)));
        String regular = typeId(live, "Regular");
        promotion(live, "EARLY10", "10", 1);

        JsonNode plain = quote(live, regular, 2, null);
        JsonNode coded = quote(live, regular, 2, "early10");
        assertThat(plain.has("promoCode")).isFalse();
        assertThat(coded.get("promoStatus").asString()).isEqualTo("APPLIED");
        assertThat(coded.get("promoCode").asString()).isEqualToIgnoringCase("EARLY10");
        assertThat(coded.get("discountMinor").asLong()).isEqualTo(20_000);
        assertThat(coded.get("totalMinor").asLong())
                .isLessThan(plain.get("totalMinor").asLong());
        assertThat(quote(live, regular, 1, "NOSUCH").get("promoStatus").asString())
                .isEqualTo("UNKNOWN");

        Person buyer = newPerson();
        Map<String, Object> body = new HashMap<>(order(live, regular, 2));
        body.put("promoCode", "EARLY10");
        Call placed = call(post("/v1/me/event-orders"), body, buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        assertThat(placed.body().get("totalMinor").asLong())
                .isEqualTo(coded.get("totalMinor").asLong());
        assertThat(count(
                        "SELECT count(*) FROM commerce.redemptions WHERE order_id = ?::uuid"
                                + " AND promo_code_id IS NOT NULL",
                        placed.text("id")))
                .isEqualTo(1);

        // The code had one use: the next buyer is told so in the price check, and an order with it is refused.
        assertThat(quote(live, regular, 1, "EARLY10").get("promoStatus").asString())
                .isEqualTo("USED_UP");
        Call late = call(post("/v1/me/event-orders"), body, newPerson().token());
        assertThat(late.status()).isEqualTo(409);
    }
}
