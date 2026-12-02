package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Plan 5.5: the business's money report for a period: what it took, what went back, Beavent's fees charged and given
 * back, what reached its bank and what it owes Beavent, and the same movements as a spreadsheet.
 */
class SellerFinanceApiTests extends PayoutTestSupport {

    private static final ZoneId ZONE = ZoneId.of("Africa/Addis_Ababa");

    @Test
    void theReportAddsUpTheWeeksMoneyAndTheSpreadsheetListsEachMovement() throws Exception {
        Shop shop = shop(true);
        String token = shop.salon().owner().token();
        LocalDate today = LocalDate.now(ZONE);
        String period = "from=" + today.minusDays(1) + "&to=" + today.plusDays(1);
        String path = shop.salon().path("/finance?" + period);

        JsonNode empty = call(get(path), null, token).body();
        assertThat(empty.get("currency").asString()).isEqualTo("ETB");
        assertThat(empty.get("collection").asString()).isEqualTo("PLATFORM_COLLECTS");
        assertThat(empty.get("takenOnlineMinor").asLong()).isZero();
        assertThat(empty.get("methods").size()).isZero();

        // A customer pays the Br 100 deposit online; the business gives Br 30 of it back as a gesture.
        Paid paid = payDeposit(shop, 3);
        String order = system.fetchValue(
                        "select order_id from scheduling.appointments where id = ?::uuid", paid.appointmentId())
                .toString();
        Call back = callInvalid(
                post(shop.salon().path("/orders/" + order + "/refunds")),
                Map.of("amountMinor", 3_000, "reason", "GOODWILL", "note", "A late start"),
                token);
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);

        JsonNode report = call(get(path), null, token).body();
        assertThat(report.get("takenOnlineMinor").asLong()).isEqualTo(10_000);
        assertThat(report.get("takenAtVenueMinor").asLong()).isZero();
        assertThat(report.get("methods").size()).isEqualTo(1);
        assertThat(report.get("methods").get(0).get("atVenue").asBoolean()).isFalse();
        assertThat(report.get("refundedMinor").asLong()).isEqualTo(3_000);
        assertThat(report.get("refundsCount").asLong()).isEqualTo(1);
        assertThat(report.get("feesChargedMinor").asLong())
                .as("10 % of Br 500 and its VAT")
                .isEqualTo(5_750);
        assertThat(report.get("feesReturnedMinor").asLong())
                .as("their share of the Br 30")
                .isEqualTo(345);
        assertThat(report.get("paidToYouMinor").asLong()).isZero();
        assertThat(report.get("paidToYouCalculated").asBoolean()).isFalse();
        assertThat(report.get("owedRefundsMinor").asLong()).isZero();

        // A period without it shows nothing; a period that makes no sense is refused.
        String old = shop.salon().path("/finance?from=" + today.minusDays(30) + "&to=" + today.minusDays(10));
        assertThat(call(get(old), null, token).body().get("takenOnlineMinor").asLong())
                .isZero();
        assertThat(callInvalid(
                                get(shop.salon().path("/finance?from=" + today + "&to=" + today.minusDays(1))),
                                null,
                                token)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                get(shop.salon().path("/finance?from=" + today.minusDays(400) + "&to=" + today)),
                                null,
                                token)
                        .status())
                .as("at most a year")
                .isEqualTo(400);
        assertThat(callInvalid(get(path), null, newPerson().token()).status())
                .as("someone who is not in the business")
                .isIn(403, 404);

        // The spreadsheet holds the business's whole money trail: it needs a fresh code first (docs/07 9.2).
        Call noCode = call(get(shop.salon().path("/finance/export?" + period)), null, token);
        assertThat(noCode.status()).isEqualTo(403);
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");

        // It lists each movement, money in positive and out negative, in whole birr.
        Call csv = call(
                get(shop.salon().path("/finance/export?" + period)),
                null,
                stepUp(shop.salon().owner()));
        assertThat(csv.status()).isEqualTo(200);
        String[] lines = csv.raw().strip().split("\r\n");
        assertThat(lines[0]).isEqualTo("date,time,type,sale,method,amount,note");
        assertThat(csv.raw()).contains(",PAYMENT,").contains(",100.00,");
        assertThat(csv.raw()).contains(",REFUND,").contains(",-30.00,GOODWILL");
        assertThat(csv.raw()).contains(",FEE,").contains(",-57.50,").contains(",FEE_RETURNED,");
        assertThat(callInvalid(
                                get(shop.salon().path("/finance/export?" + period)),
                                null,
                                newPerson().token())
                        .status())
                .isIn(403, 404);
    }
}
