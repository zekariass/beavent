package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Plan 5.1: the business gives money back for a sale: chosen lines (goods back on the shelf), or an amount. Each payment
 * gives back its part, newest first: cash from the open drawer, value back on a gift card or the balance, online payments
 * through the provider (by hand with ArifPay); or all of it stays with the business as credit. The platform's fees on the
 * refunded part are given back, and the ledger stays balanced.
 */
class OrderRefundApiTests extends PayoutTestSupport {

    private String drawerPath(Shop shop) {
        return shop.salon().path("/cash-drawer");
    }

    private void open(Shop shop) throws Exception {
        Call c = callInvalid(
                post(drawerPath(shop) + "/open"),
                Map.of("locationId", shop.salon().location1().toString(), "openingFloatMinor", 0),
                shop.salon().owner().token());
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
    }

    private JsonNode drawer(Shop shop) throws Exception {
        return call(
                        get(drawerPath(shop) + "?locationId=" + shop.salon().location1()),
                        null,
                        shop.salon().owner().token())
                .body();
    }

    private long expected(Shop shop) throws Exception {
        return drawer(shop).get("session").get("expectedMinor").asLong();
    }

    private String deskVisit(Shop shop, int daysAhead) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("locationId", shop.salon().location1().toString());
        body.put("start", at(day().plusDays(daysAhead), "10:00").toInstant().toString());
        body.put("items", List.of(Map.of("variantId", shop.variant(), "staffId", shop.abebe())));
        body.put("customer", Map.of("name", "Selam", "phone", newPhone()));
        body.put("source", "PHONE");
        body.put("notifyCustomer", false);
        Call booked = call(
                post(shop.salon().path("/appointments")),
                body,
                shop.salon().owner().token());
        assertThat(booked.status()).as(String.valueOf(booked.body())).isEqualTo(201);
        return booked.text("id");
    }

    private Call checkout(Shop shop, String appointment, Map<String, Object> body) throws Exception {
        return callInvalid(
                post(shop.salon().path("/appointments/" + appointment + "/checkout")),
                body,
                shop.salon().owner().token());
    }

    private JsonNode oil(Shop shop, long priceMinor) throws Exception {
        Call made = call(
                post(shop.salon().path("/products")),
                Map.of(
                        "name",
                        Map.of("en", "Argan oil"),
                        "trackInventory",
                        true,
                        "variants",
                        List.of(Map.of(
                                "sku",
                                "OIL-" + UUID.randomUUID().toString().substring(0, 6),
                                "priceMinor",
                                priceMinor))),
                shop.salon().owner().token());
        assertThat(made.status()).as(String.valueOf(made.body())).isEqualTo(201);
        Call stock = callInvalid(
                post(shop.salon().path("/stock/receipts")),
                Map.of(
                        "locationId",
                        shop.salon().location1().toString(),
                        "variantId",
                        made.body().get("variants").get(0).get("id").asString(),
                        "quantity",
                        10,
                        "reason",
                        "Delivery from the supplier"),
                shop.salon().owner().token());
        assertThat(stock.status()).isEqualTo(204);
        return made.body();
    }

    private long onHand(Shop shop, String variant) throws Exception {
        JsonNode items = call(
                        get(shop.salon()
                                .path("/products?locationId=" + shop.salon().location1())),
                        null,
                        shop.salon().owner().token())
                .body()
                .get("items");
        for (JsonNode p : items)
            for (JsonNode v : p.get("variants"))
                if (v.get("id").asString().equals(variant))
                    return v.get("onHand").asLong();
        throw new AssertionError("no such variant");
    }

    private JsonNode refundable(Shop shop, String order, String token) throws Exception {
        Call c = callInvalid(get(shop.salon().path("/orders/" + order + "/refundable")), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    private Call refund(Shop shop, String order, Map<String, Object> body, String token) throws Exception {
        return callInvalid(post(shop.salon().path("/orders/" + order + "/refunds")), body, token);
    }

    private long receivable(Shop shop) {
        return ledger.balance(
                Account.seller(Code.SELLER_FEES_RECEIVABLE, shop.salon().id()), "ETB");
    }

    private String lineOf(JsonNode refundable, boolean product) {
        for (JsonNode l : refundable.get("lines"))
            if (l.get("product").asBoolean() == product) return l.get("id").asString();
        throw new AssertionError("no such line");
    }

    @Test
    void aCashSaleGivesBackOneProductFromTheDrawerPutsItBackOnTheShelfAndReturnsItsFees() throws Exception {
        Shop shop = shop(true);
        String token = shop.salon().owner().token();
        open(shop);
        JsonNode oil = oil(shop, 25_000);
        String variant = oil.get("variants").get(0).get("id").asString();
        String visit = deskVisit(shop, 3);
        // Br 500 for the visit and two jars of oil at Br 250; the fees (5,750) are on the service only.
        Call done = checkout(
                shop,
                visit,
                Map.of("products", List.of(Map.of("variantId", variant, "quantity", 2)), "cashTenderedMinor", 120_000));
        assertThat(done.status()).as(String.valueOf(done.body())).isEqualTo(200);
        String order = done.text("orderId");
        assertThat(receivable(shop)).isEqualTo(5_750);
        assertThat(expected(shop)).isEqualTo(100_000);
        assertThat(onHand(shop, variant)).isEqualTo(8);
        long ledgerBefore = ledgerSum();

        JsonNode before = refundable(shop, order, token);
        assertThat(before.get("paidMinor").asLong()).isEqualTo(100_000);
        assertThat(before.get("refundableMinor").asLong()).isEqualTo(100_000);
        assertThat(before.get("drawerOpen").asBoolean()).isTrue();
        assertThat(before.get("canCredit").asBoolean()).isTrue();
        assertThat(before.get("lines").size()).isEqualTo(2);
        String oilLine = lineOf(before, true);

        // One jar goes back: the cash leaves the drawer and the jar goes back on the shelf.
        Map<String, Object> body = Map.of(
                "lines", List.of(Map.of("lineId", oilLine, "quantity", 1, "restock", true)),
                "reason", "CUSTOMER_REQUEST",
                "note", "The customer returned one jar, sealed",
                "key", "return-oil-0001");
        Call back = refund(shop, order, body, token);
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);
        assertThat(back.body().get("refundedMinor").asLong()).isEqualTo(25_000);
        assertThat(back.body().get("cashBackMinor").asLong()).isEqualTo(25_000);
        assertThat(back.body().get("given").get(0).get("method").asString()).isEqualTo("CASH");
        assertThat(back.body().get("given").get(0).get("paid").asBoolean()).isTrue();
        assertThat(expected(shop)).as("the cash left the drawer").isEqualTo(75_000);
        assertThat(onHand(shop, variant)).as("one jar is back on the shelf").isEqualTo(9);
        assertThat(drawer(shop).get("session").get("salesMinor").asLong()).isEqualTo(75_000);

        JsonNode after = refundable(shop, order, token);
        assertThat(after.get("refundedMinor").asLong()).isEqualTo(25_000);
        assertThat(after.get("refundableMinor").asLong()).isEqualTo(75_000);
        JsonNode line = null;
        for (JsonNode l : after.get("lines")) if (l.get("id").asString().equals(oilLine)) line = l;
        assertThat(line.get("refundedQuantity").asInt()).isEqualTo(1);
        assertThat(line.get("refundedMinor").asLong()).isEqualTo(25_000);
        assertThat(after.get("refunds").size()).isEqualTo(1);
        assertThat(after.get("refunds").get(0).get("method").asString()).isEqualTo("CASH");

        // The fee was charged on the service, not on the oil: a jar that goes back takes none of it with it.
        assertThat(receivable(shop)).isEqualTo(5_750);
        assertThat(ledgerSum()).isEqualTo(ledgerBefore);
        assertThat(ledgerSum()).isZero();

        // The same request again gives back nothing more.
        Call again = refund(shop, order, body, token);
        assertThat(again.status()).isEqualTo(201);
        assertThat(expected(shop)).isEqualTo(75_000);
        assertThat(onHand(shop, variant)).isEqualTo(9);
        assertThat(refundable(shop, order, token).get("refundedMinor").asLong()).isEqualTo(25_000);
        assertThat(receivable(shop)).isEqualTo(5_750);

        // An amount for goodwill, kept as credit with the business: no cash leaves the drawer.
        Call credit = refund(
                shop,
                order,
                Map.of(
                        "amountMinor", 10_000,
                        "reason", "GOODWILL",
                        "note", "Late start",
                        "destination", "CREDIT"),
                token);
        assertThat(credit.status()).as(String.valueOf(credit.body())).isEqualTo(201);
        assertThat(credit.body().get("cashBackMinor").asLong()).isZero();
        assertThat(credit.body().get("given").get(0).get("method").asString()).isEqualTo("STORE_CREDIT");
        assertThat(expected(shop)).isEqualTo(75_000);
        assertThat(receivable(shop))
                .as("an amount is spread over what is left: 10,000 of 75,000 gives back its share of the service's fee")
                .isEqualTo(5_750 - 767);
        assertThat(((Number) system.fetchValue(
                                "select coalesce(sum(balance_minor), 0) from retention.customer_balances where org_id = ?::uuid",
                                shop.salon().id()))
                        .longValue())
                .isEqualTo(10_000L);
        assertThat(ledgerSum()).isZero();

        // Everything that is left, and then nothing more.
        long left = refundable(shop, order, token).get("refundableMinor").asLong();
        assertThat(left).isEqualTo(65_000);
        assertThat(refund(shop, order, Map.of("amountMinor", left + 1, "reason", "GOODWILL", "note", "Too much"), token)
                        .status())
                .isEqualTo(409);
        Call rest = refund(
                shop,
                order,
                Map.of("amountMinor", left, "reason", "ORDER_ADJUSTMENT", "note", "Cancelled the rest"),
                token);
        assertThat(rest.status()).as(String.valueOf(rest.body())).isEqualTo(201);
        assertThat(expected(shop)).isEqualTo(10_000);
        assertThat(refundable(shop, order, token).get("refundableMinor").asLong())
                .isZero();
        assertThat(receivable(shop)).as("all the venue fees are back").isZero();
        assertThat(ledgerSum()).isZero();
        assertThat(system.fetchValue("select payment_status from commerce.orders where id = ?::uuid", order))
                .isEqualTo("REFUNDED");
    }

    @Test
    void anOnlineDepositAndTheCashBalanceAreGivenBackNewestFirstAndTheDepositGoesToFinance() throws Exception {
        Shop shop = shop(true);
        String token = shop.salon().owner().token();
        Paid paid = payDeposit(shop, 3);
        assertThat(owed(shop, Code.SELLER_PENDING)).isEqualTo(8_850);
        open(shop);
        Call done = checkout(shop, paid.appointmentId(), Map.of("cashTenderedMinor", 40_000));
        assertThat(done.status()).as(String.valueOf(done.body())).isEqualTo(200);
        String order = done.text("orderId");
        assertThat(receivable(shop)).as("the fees on the venue part").isEqualTo(4_600);
        long ledgerBefore = ledgerSum();

        Call back = refund(
                shop,
                order,
                Map.of("amountMinor", 50_000, "reason", "GOODWILL", "note", "The visit was called off"),
                token);
        assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);
        assertThat(back.body().get("cashBackMinor").asLong()).isEqualTo(40_000);
        JsonNode given = back.body().get("given");
        assertThat(given.size()).isEqualTo(2);
        assertThat(given.get(0).get("method").asString()).as("newest first").isEqualTo("CASH");
        assertThat(given.get(0).get("amountMinor").asLong()).isEqualTo(40_000);
        assertThat(given.get(1).get("method").asString()).isEqualTo("MANUAL_BANK_TRANSFER");
        assertThat(given.get(1).get("amountMinor").asLong()).isEqualTo(10_000);
        assertThat(given.get(1).get("paid").asBoolean())
                .as("finance still has to pay it")
                .isFalse();

        assertThat(expected(shop)).isZero();
        assertThat(system.fetchValue(
                        "select count(*) from payments.refunds where order_id = ?::uuid and status = 'APPROVED' and method = 'MANUAL_BANK_TRANSFER'",
                        order))
                .isEqualTo(1L);
        assertThat(owed(shop, Code.SELLER_PENDING))
                .as("the money that waited for release is gone")
                .isZero();
        assertThat(receivable(shop)).as("the venue fees are back").isZero();
        assertThat(ledgerSum()).isEqualTo(ledgerBefore);
        assertThat(ledgerSum()).isZero();
        assertThat(refundable(shop, order, token).get("refundableMinor").asLong())
                .isZero();
    }

    private String lineOfType(JsonNode refundable, String type) {
        for (JsonNode l : refundable.get("lines"))
            if (l.get("type").asString().equals(type)) return l.get("id").asString();
        throw new AssertionError("no such line");
    }

    private Shop cashVisitWithOil() throws Exception {
        Shop shop = shop(true);
        open(shop);
        return shop;
    }

    @Test
    void theFeeFollowsTheLineThatIsGivenBackAndTheMarketKeepsItWhenTheCustomerJustAsked() throws Exception {
        Shop shop = cashVisitWithOil();
        String token = shop.salon().owner().token();
        JsonNode oil = oil(shop, 25_000);
        String variant = oil.get("variants").get(0).get("id").asString();
        Call done = checkout(
                shop,
                deskVisit(shop, 3),
                Map.of("products", List.of(Map.of("variantId", variant, "quantity", 1)), "cashTenderedMinor", 75_000));
        String order = done.text("orderId");
        assertThat(receivable(shop))
                .as("5,000 and its VAT, on the service only")
                .isEqualTo(5_750);
        JsonNode r = refundable(shop, order, token);
        assertThat(r.get("feesMinor").asLong()).isEqualTo(5_750);
        assertThat(r.get("feeBackBps").get("CUSTOMER_REQUEST").asInt())
                .as("Ethiopia keeps it")
                .isZero();
        assertThat(r.get("feeBackBps").get("GOODWILL").asInt()).isEqualTo(10_000);
        assertThat(r.get("feeBackBps").get("ORDER_ADJUSTMENT").asInt()).isEqualTo(10_000);

        // The oil carried no fee: nothing comes back with it, whatever the reason.
        Call oilBack = refund(
                shop,
                order,
                Map.of(
                        "lines", List.of(Map.of("lineId", lineOf(r, true), "quantity", 1)),
                        "reason", "GOODWILL",
                        "note", "Wrong oil"),
                token);
        assertThat(oilBack.status()).as(String.valueOf(oilBack.body())).isEqualTo(201);
        assertThat(oilBack.body().get("feeBackMinor").asLong()).isZero();
        assertThat(receivable(shop)).isEqualTo(5_750);

        // The customer asked for the service's money back: Beavent keeps its fee, so the business still owes it.
        Call serviceBack = refund(
                shop,
                order,
                Map.of(
                        "lines", List.of(Map.of("lineId", lineOfType(r, "SERVICE"), "quantity", 1)),
                        "reason", "CUSTOMER_REQUEST",
                        "note", "Changed their mind"),
                token);
        assertThat(serviceBack.status()).as(String.valueOf(serviceBack.body())).isEqualTo(201);
        assertThat(serviceBack.body().get("feeBackMinor").asLong()).isZero();
        assertThat(receivable(shop)).as("the fee stays owed").isEqualTo(5_750);
        assertThat(system.fetchValue(
                        "select count(*) from billing.fee_returns where order_id = ?::uuid and cause = 'CUSTOMER_REQUEST' "
                                + "and rate_bps = 0 and fee_minor = 0",
                        order))
                .isEqualTo(1L);
        assertThat(refundable(shop, order, token).get("refundableMinor").asLong())
                .isZero();
        assertThat(ledgerSum()).isZero();
    }

    @Test
    void aServiceGivenBackAsAGestureReturnsItsWholeFeeAndFinanceCanChangeWhatAMarketReturns() throws Exception {
        Shop shop = cashVisitWithOil();
        String token = shop.salon().owner().token();
        JsonNode oil = oil(shop, 25_000);
        String variant = oil.get("variants").get(0).get("id").asString();
        Person finance = financeStaff();
        String step = step(finance);
        String policy = "/v1/admin/fee-refund-policies/ET/GOODWILL";

        assertThat(call(get("/v1/admin/fee-refund-policies"), null, finance.token())
                        .body()
                        .get("items")
                        .toString())
                .contains("\"cause\":\"CUSTOMER_REQUEST\"");
        Map<String, Object> half = Map.of("returnedBps", 5_000, "reason", "Half, for the test");
        assertThat(callInvalid(put(policy), half, finance.token()).status())
                .as("a fresh code is needed")
                .isEqualTo(403);
        assertThat(callInvalid(put(policy), half, shop.salon().owner().token()).status())
                .isEqualTo(403);
        assertThat(callInvalid(put(policy), Map.of("returnedBps", 20_000, "reason", "Too much"), step)
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(put("/v1/admin/fee-refund-policies/ET/NOPE"), half, step)
                        .status())
                .isEqualTo(404);
        try {
            assertThat(call(put(policy), half, step).body().get("returnedBps").asInt())
                    .isEqualTo(5_000);
            Call done = checkout(
                    shop,
                    deskVisit(shop, 3),
                    Map.of(
                            "products",
                            List.of(Map.of("variantId", variant, "quantity", 1)),
                            "cashTenderedMinor",
                            75_000));
            String order = done.text("orderId");
            JsonNode r = refundable(shop, order, token);
            assertThat(r.get("feeBackBps").get("GOODWILL").asInt()).isEqualTo(5_000);
            Call back = refund(
                    shop,
                    order,
                    Map.of(
                            "lines", List.of(Map.of("lineId", lineOfType(r, "SERVICE"), "quantity", 1)),
                            "reason", "GOODWILL",
                            "note", "The service was poor"),
                    token);
            assertThat(back.status()).as(String.valueOf(back.body())).isEqualTo(201);
            assertThat(back.body().get("feeBackMinor").asLong())
                    .as("half of 5,750")
                    .isEqualTo(2_875);
            assertThat(receivable(shop)).isEqualTo(2_875);
        } finally {
            call(put(policy), Map.of("returnedBps", 10_000, "reason", "Back to all of it"), step);
        }

        // At the whole of it, the fee on the service goes back to the coin, whatever order the pieces come in.
        Call done = checkout(
                shop,
                deskVisit(shop, 4),
                Map.of("products", List.of(Map.of("variantId", variant, "quantity", 1)), "cashTenderedMinor", 75_000));
        String order = done.text("orderId");
        long before = receivable(shop);
        JsonNode r = refundable(shop, order, token);
        assertThat(refund(
                                shop,
                                order,
                                Map.of("amountMinor", 20_000, "reason", "GOODWILL", "note", "Part, as an amount"),
                                token)
                        .status())
                .isEqualTo(201);
        assertThat(refund(
                                shop,
                                order,
                                Map.of(
                                        "lines", List.of(Map.of("lineId", lineOf(r, true), "quantity", 1)),
                                        "reason", "ORDER_ADJUSTMENT",
                                        "note", "The oil"),
                                token)
                        .status())
                .isEqualTo(201);
        long left = refundable(shop, order, token).get("refundableMinor").asLong();
        assertThat(refund(shop, order, Map.of("amountMinor", left, "reason", "GOODWILL", "note", "The rest"), token)
                        .status())
                .isEqualTo(201);
        assertThat(receivable(shop)).as("this sale's fees are all back").isEqualTo(before - 5_750);
        assertThat(ledgerSum()).isZero();
        assertThat(system.fetchCount(
                        com.beavent.db.platform.Tables.AUDIT_LOG,
                        com.beavent.db.platform.Tables.AUDIT_LOG.ACTION.eq("fee_policy.changed")))
                .isGreaterThanOrEqualTo(2);
    }

    @Test
    void aRefundIsCheckedAndOnlyThoseWhoMayGiveMoneyBackCan() throws Exception {
        Shop shop = shop(true);
        String token = shop.salon().owner().token();
        open(shop);
        JsonNode oil = oil(shop, 25_000);
        String variant = oil.get("variants").get(0).get("id").asString();
        Call done = checkout(
                shop,
                deskVisit(shop, 3),
                Map.of("products", List.of(Map.of("variantId", variant, "quantity", 1)), "cashTenderedMinor", 75_000));
        String order = done.text("orderId");
        JsonNode r = refundable(shop, order, token);
        String oilLine = lineOf(r, true);
        Map<String, Object> amount = Map.of("amountMinor", 5_000, "reason", "GOODWILL", "note", "Late start");

        // The request itself.
        assertThat(refund(shop, order, Map.of("reason", "GOODWILL", "note", "Nothing chosen"), token)
                        .status())
                .isEqualTo(400);
        Map<String, Object> both = new HashMap<>(amount);
        both.put("lines", List.of(Map.of("lineId", oilLine, "quantity", 1)));
        assertThat(refund(shop, order, both, token).status())
                .as("lines or an amount, not both")
                .isEqualTo(400);
        assertThat(refund(shop, order, Map.of("amountMinor", 5_000, "reason", "GOODWILL", "note", "x"), token)
                        .status())
                .as("a note is needed")
                .isEqualTo(400);
        assertThat(refund(shop, order, Map.of("amountMinor", 5_000, "reason", "FRAUD", "note", "Not for this"), token)
                        .status())
                .isEqualTo(400);
        assertThat(refund(
                                shop,
                                order,
                                Map.of(
                                        "lines",
                                                List.of(Map.of(
                                                        "lineId",
                                                        UUID.randomUUID().toString(),
                                                        "quantity",
                                                        1)),
                                        "reason", "GOODWILL",
                                        "note", "Not a line of this sale"),
                                token)
                        .status())
                .isEqualTo(400);
        assertThat(refund(
                                shop,
                                order,
                                Map.of(
                                        "lines", List.of(Map.of("lineId", oilLine, "quantity", 2)),
                                        "reason", "GOODWILL",
                                        "note", "More than was sold"),
                                token)
                        .status())
                .isEqualTo(400);

        // Who may: a cashier sells but does not give money back; another business's sale is not found.
        Person cashier = newMember(shop.salon(), "CASHIER");
        assertThat(refund(shop, order, amount, cashier.token()).status()).isEqualTo(403);
        assertThat(callInvalid(get(shop.salon().path("/orders/" + order + "/refundable")), null, cashier.token())
                        .status())
                .isEqualTo(403);
        assertThat(callInvalid(get(shop.salon().path("/orders/" + UUID.randomUUID() + "/refundable")), null, token)
                        .status())
                .isEqualTo(404);

        // Cash comes out of the drawer: closed, or holding too little, it cannot be handed back.
        long cash = expected(shop);
        JsonNode session = drawer(shop).get("session");
        call(
                post(drawerPath(shop) + "/" + session.get("id").asString() + "/movements"),
                Map.of("kind", "DROP", "amountMinor", cash - 1_000, "note", "To the safe"),
                token);
        assertThat(refund(
                                shop,
                                order,
                                Map.of("amountMinor", 20_000, "reason", "GOODWILL", "note", "Too much cash"),
                                token)
                        .status())
                .as("the drawer holds too little")
                .isEqualTo(422);
        call(post(drawerPath(shop) + "/" + session.get("id").asString() + "/close"), Map.of("countedMinor", 0), token);
        assertThat(refund(
                                shop,
                                order,
                                Map.of("amountMinor", 1_000, "reason", "GOODWILL", "note", "Drawer closed"),
                                token)
                        .status())
                .isEqualTo(409);

        // A sale with no client cannot keep credit.
        open(shop);
        Call started = callInvalid(
                post(shop.salon().path("/sales")),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "items", List.of(Map.of("variantId", variant, "quantity", 1))),
                token);
        String walkIn = started.text("orderId");
        assertThat(callInvalid(
                                post(shop.salon().path("/sales/" + walkIn + "/payment")),
                                Map.of("cashTenderedMinor", 25_000),
                                token)
                        .status())
                .isEqualTo(200);
        assertThat(refundable(shop, walkIn, token).get("canCredit").asBoolean()).isFalse();
        assertThat(refund(
                                shop,
                                walkIn,
                                Map.of(
                                        "amountMinor",
                                        5_000,
                                        "reason",
                                        "GOODWILL",
                                        "note",
                                        "No client",
                                        "destination",
                                        "CREDIT"),
                                token)
                        .status())
                .isEqualTo(400);
    }

    /** A walk-in cash sale of one jar at {@code priceMinor} from the open drawer; answers the order. */
    private String bigSale(Shop shop, long priceMinor) throws Exception {
        String token = shop.salon().owner().token();
        String variant = oil(shop, priceMinor).get("variants").get(0).get("id").asString();
        Call started = call(
                post(shop.salon().path("/sales")),
                Map.of(
                        "locationId", shop.salon().location1().toString(),
                        "items", List.of(Map.of("variantId", variant, "quantity", 1))),
                token);
        assertThat(started.status()).as(String.valueOf(started.body())).isEqualTo(201);
        String order = started.text("orderId");
        assertThat(call(
                                post(shop.salon().path("/sales/" + order + "/payment")),
                                Map.of("cashTenderedMinor", priceMinor),
                                token)
                        .status())
                .isEqualTo(200);
        return order;
    }

    private Map<String, Object> amount(long amountMinor, String key) {
        return Map.of("amountMinor", amountMinor, "reason", "GOODWILL", "note", "For the record", "key", key);
    }

    @Test
    void aRefundAboveBr5000NeedsAFreshCodeAndOneAtOrBelowDoesNot() throws Exception {
        Shop shop = shop(true);
        String plain = shop.salon().owner().token();
        open(shop);
        String order = bigSale(shop, 2_000_000);
        long threshold = 500_000;

        // At the threshold: no code. The amount of the one refund counts, not the order's total (Br 20,000).
        Call at = refund(shop, order, amount(threshold, "step-up-at-0001"), plain);
        assertThat(at.status()).as(String.valueOf(at.body())).isEqualTo(201);

        // One unit above: a code, whoever asks. Nothing moves without it.
        long before = refundable(shop, order, plain).get("refundedMinor").asLong();
        long drawerBefore = expected(shop);
        Call over = call(
                post(shop.salon().path("/orders/" + order + "/refunds")),
                amount(threshold + 1, "step-up-over-01"),
                plain);
        assertThat(over.status()).isEqualTo(403);
        assertThat(over.text("code")).isEqualTo("STEP_UP_REQUIRED");
        assertThat(refundable(shop, order, plain).get("refundedMinor").asLong()).isEqualTo(before);
        assertThat(expected(shop)).isEqualTo(drawerBefore);

        // A code that is too old, and a code of someone who is not in this business, are refused.
        assertThat(call(
                                post(shop.salon().path("/orders/" + order + "/refunds")),
                                amount(threshold + 1, "step-up-over-01"),
                                staleStepUp(shop.salon().owner()))
                        .status())
                .as("a code older than five minutes")
                .isEqualTo(401);
        Shop other = shop();
        assertThat(call(
                                post(shop.salon().path("/orders/" + order + "/refunds")),
                                amount(threshold + 1, "step-up-over-01"),
                                stepUp(other.salon().owner()))
                        .status())
                .as("someone else's code")
                .isEqualTo(404);
        // A colleague who may not refund stays refused even with a code of their own.
        Person cashier = newMember(shop.salon(), "CASHIER");
        assertThat(call(
                                post(shop.salon().path("/orders/" + order + "/refunds")),
                                amount(threshold + 1, "step-up-over-01"),
                                stepUp(cashier))
                        .status())
                .isEqualTo(403);
        assertThat(refundable(shop, order, plain).get("refundedMinor").asLong()).isEqualTo(before);

        // With a fresh code it goes through; repeating the same request needs no new code and gives back nothing more.
        String fresh = stepUp(shop.salon().owner());
        Call done = call(
                post(shop.salon().path("/orders/" + order + "/refunds")),
                amount(threshold + 1, "step-up-over-01"),
                fresh);
        assertThat(done.status()).as(String.valueOf(done.body())).isEqualTo(201);
        long after = refundable(shop, order, plain).get("refundedMinor").asLong();
        assertThat(after).isEqualTo(before + threshold + 1);
        Call repeated = call(
                post(shop.salon().path("/orders/" + order + "/refunds")),
                amount(threshold + 1, "step-up-over-01"),
                plain);
        assertThat(repeated.status()).as(String.valueOf(repeated.body())).isEqualTo(201);
        assertThat(refundable(shop, order, plain).get("refundedMinor").asLong()).isEqualTo(after);

        // A small refund afterwards needs none, and neither does what is asked in lines once it is below the threshold.
        assertThat(refund(shop, order, amount(10_000, "step-up-small-1"), plain).status())
                .isEqualTo(201);
        assertThat(ledgerSum()).isZero();
    }
}
