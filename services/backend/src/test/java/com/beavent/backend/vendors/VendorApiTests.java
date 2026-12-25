package com.beavent.backend.vendors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.IntegrationTest;
import com.beavent.backend.TestTimes;
import com.beavent.backend.ledger.Ledger;
import com.beavent.backend.ledger.Ledger.Account;
import com.beavent.backend.ledger.Ledger.Code;
import com.beavent.backend.payments.FakeArifPay;
import com.beavent.backend.payments.Payouts;
import com.beavent.backend.payments.Refunds;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Event vendors (docs/11): a vendor is found, asked for quotes and answers them; the customer accepts one and pays its
 * deposit; the other vendors lose the request. Two acceptances of one request, or of a vendor's last free day, never
 * both book. Cancelling gives back what the terms say; the rest is presumed settled when the day ends and Beavent's fee
 * on it is charged to the vendor.
 */
@IntegrationTest
class VendorApiTests extends ApiTestSupport {

    @Autowired
    FakeArifPay arifpay;

    @Autowired
    Ledger ledger;

    @Autowired
    VendorSweeps sweeps;

    @Autowired
    Payouts payouts;

    @Autowired
    Refunds refunds;

    record Vendor(Salon salon, String token) {
        UUID id() {
            return salon.id();
        }

        String path(String rest) {
            return salon.path(rest);
        }
    }

    // --- set-up ----------------------------------------------------------------------------------------------------

    Vendor vendor(String name, int eventsPerDay) throws Exception {
        Salon salon = newSalon(name);
        makePaymentsReady(salon);
        String token = salon.owner().token();
        Call caps = call(put(salon.path("/capabilities")), Map.of("capabilities", List.of("VENDOR")), token);
        assertThat(caps.status()).as(caps.raw()).isEqualTo(200);
        Map<String, Object> profile = new HashMap<>();
        profile.put("locationId", salon.location1().toString());
        profile.put("categories", List.of("CATERING"));
        profile.put("eventsPerDay", eventsPerDay);
        profile.put("minGuests", 20);
        profile.put("maxGuests", 600);
        profile.put("depositPercent", 30);
        profile.put("freeCancelDays", 14);
        profile.put("balanceDueDays", 1);
        Call saved = call(put(salon.path("/vendor-profile")), profile, token);
        assertThat(saved.status()).as(saved.raw()).isEqualTo(200);
        assertThat(saved.body().get("configured").asBoolean()).isTrue();
        system.execute("update tenant.organizations set marketplace_status = 'LISTED' where id = ?::uuid", salon.id());
        Call pkg = call(
                post(salon.path("/vendor-packages")),
                Map.of(
                        "categoryCode",
                        "CATERING",
                        "name",
                        Map.of("en", "Classic buffet", "am", "ክላሲክ ቡፌ"),
                        "pricing",
                        "PER_GUEST",
                        "priceMinor",
                        65_000),
                token);
        assertThat(pkg.status()).as(pkg.raw()).isEqualTo(201);
        return new Vendor(salon, token);
    }

    static LocalDate day(int daysAhead) {
        return LocalDate.now(TestTimes.ADDIS).plusDays(daysAhead);
    }

    record Asked(String requestId, Person customer) {}

    Asked ask(Person customer, LocalDate on, Vendor... vendors) throws Exception {
        List<String> ids = new ArrayList<>();
        for (Vendor v : vendors) ids.add(v.id().toString());
        Map<String, Object> body = new HashMap<>();
        body.put("categoryCode", "CATERING");
        body.put("eventType", "WEDDING");
        body.put("eventOn", on.toString());
        body.put("guests", 150);
        body.put("place", "Near Bole Medhanialem, Skylight Hotel");
        body.put("vendorIds", ids);
        Call made = call(post("/v1/me/quote-requests"), body, customer.token());
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        return new Asked(made.text("id"), customer);
    }

    String leadOf(Vendor v, String requestId) throws Exception {
        for (String state : List.of("NEW", "QUOTED", "WON", "LOST")) {
            for (JsonNode lead : allItems(v.path("/quote-requests?state=" + state), v.token())) {
                if (lead.get("requestId").asString().equals(requestId))
                    return lead.get("id").asString();
            }
        }
        throw new AssertionError("no lead for " + requestId);
    }

    static Map<String, Object> buffet() {
        return Map.of(
                "description",
                "Classic buffet for 150 guests",
                "pricing",
                "PER_GUEST",
                "unitPriceMinor",
                65_000,
                "quantity",
                150);
    }

    /** The vendor answers with Br 650 a guest for 150 guests (Br 97,500), 30 % deposit. */
    String quote(Vendor v, String requestId) throws Exception {
        Call sent = call(post(v.path("/quote-requests/" + leadOf(v, requestId) + "/quote")), buffet(), v.token());
        assertThat(sent.status()).as(sent.raw()).isEqualTo(201);
        return sent.text("id");
    }

    Call accept(Person customer, String quoteId) throws Exception {
        return call(post("/v1/me/quotes/" + quoteId + "/accept"), Map.of("language", "en"), customer.token());
    }

    /** Accepts and pays the deposit through the in-process ArifPay. */
    String acceptAndPay(Person customer, String quoteId) throws Exception {
        Call accepted = accept(customer, quoteId);
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        String bookingId = accepted.text("bookingId");
        arifpay.pay(accepted.body().get("payment").get("attemptId").asString());
        Call checked = call(post("/v1/me/vendor-bookings/" + bookingId + "/payment/check"), null, customer.token());
        assertThat(checked.status()).as(checked.raw()).isEqualTo(200);
        assertThat(checked.text("status")).isEqualTo("CONFIRMED");
        return bookingId;
    }

    long amount(JsonNode money) {
        return money.get("amountMinor").asLong();
    }

    static void waitFor(String what, BooleanSupplier condition) throws InterruptedException {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(60));
        while (!condition.getAsBoolean()) {
            if (Instant.now().isAfter(deadline)) throw new AssertionError("timed out waiting for " + what);
            Thread.sleep(100);
        }
    }

    boolean notified(UUID orgId, String code) {
        return (Long) system.fetchValue(
                        "select count(*) from comms.notifications where org_id = ?::uuid and template_code = ?",
                        orgId,
                        code)
                > 0;
    }

    // --- finding vendors -------------------------------------------------------------------------------------------

    @Test
    void aVendorIsFoundByCategoryDayAndGuestsAndShowsItsPackages() throws Exception {
        Vendor v = vendor("Habesha Catering", 1);
        LocalDate on = day(40);

        Call categories = call(get("/v1/public/vendor-categories"), null, null);
        assertThat(categories.status()).isEqualTo(200);
        assertThat(categories.body().get("items").toString())
                .contains("CATERING")
                .contains("PHOTO_VIDEO");

        assertThat(ids(allItems("/v1/public/vendors?category=CATERING&guests=150&date=" + on, null)))
                .contains(v.id().toString());
        // Too many guests, another category: not found.
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING&guests=900", null)))
                .doesNotContain(v.id().toString());
        assertThat(ids(allItems("/v1/public/vendors?category=FLOWERS", null))).doesNotContain(v.id().toString());

        // A closed day hides the vendor from that day's search and the page says it is not free.
        Call closed = call(
                put(v.path("/vendor-availability/closed-days/" + on)), Map.of("note", "Family wedding"), v.token());
        assertThat(closed.status()).isEqualTo(204);
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING&date=" + on, null)))
                .doesNotContain(v.id().toString());
        Call page = call(get("/v1/public/vendors/" + v.id() + "?date=" + on), null, null);
        assertThat(page.status()).as(page.raw()).isEqualTo(200);
        assertThat(page.body().get("available").asBoolean()).isFalse();
        assertThat(page.body().get("packages").get(0).get("name").get("en").asString())
                .isEqualTo("Classic buffet");
        assertThat(amount(page.body().get("fromPrice"))).isEqualTo(65_000);
        assertThat(page.text("depositPercent")).isEqualTo("30");

        Call month =
                call(get(v.path("/vendor-availability?month=" + on.toString().substring(0, 7))), null, v.token());
        assertThat(month.status()).as(month.raw()).isEqualTo(200);
        assertThat(month.body().get("days").toString()).contains(on.toString()).contains("Family wedding");
        assertThat(call(delete(v.path("/vendor-availability/closed-days/" + on)), null, v.token())
                        .status())
                .isEqualTo(204);
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING&date=" + on, null)))
                .contains(v.id().toString());

        // A business that is not a vendor cannot save vendor settings; unknown categories are refused.
        Salon salon = newSalon("Not a vendor");
        Call refused = call(
                put(salon.path("/vendor-profile")),
                Map.of(
                        "locationId", salon.location1().toString(),
                        "categories", List.of("CATERING"),
                        "eventsPerDay", 1,
                        "depositPercent", 30,
                        "freeCancelDays", 14,
                        "balanceDueDays", 1),
                salon.owner().token());
        assertThat(refused.status()).isEqualTo(409);
        assertThat(call(get("/v1/public/vendors?category=NOPE"), null, null).status())
                .isEqualTo(400);
    }

    static List<String> ids(List<JsonNode> items) {
        return items.stream().map(i -> i.get("id").asString()).toList();
    }

    // --- asking and quoting ----------------------------------------------------------------------------------------

    @Test
    void aRequestReachesEachVendorWhoQuotesOrDeclines() throws Exception {
        Vendor a = vendor("Selam Catering", 2);
        Vendor b = vendor("Tsion Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(30), a, b);

        String lead = leadOf(a, asked.requestId());
        Call inbox = call(get(a.path("/quote-requests?state=NEW")), null, a.token());
        assertThat(inbox.body().get("counts").get("new").asInt()).isPositive();
        Call detail = call(get(a.path("/quote-requests/" + lead)), null, a.token());
        assertThat(detail.status()).as(detail.raw()).isEqualTo(200);
        assertThat(detail.text("guests")).isEqualTo("150");
        assertThat(detail.text("otherVendors")).isEqualTo("1");
        assertThat(detail.body().get("seen").asBoolean()).isTrue();

        // The figures before sending: Br 97,500, a 30 % deposit (Br 29,250), Beavent's 5 % + VAT.
        Call preview = call(post(a.path("/quote-requests/" + lead + "/quote-preview")), buffet(), a.token());
        assertThat(preview.status()).as(preview.raw()).isEqualTo(200);
        long total = amount(preview.body().get("total"));
        assertThat(total).isEqualTo(9_750_000);
        assertThat(amount(preview.body().get("deposit"))).isEqualTo(2_925_000);
        assertThat(amount(preview.body().get("balance"))).isEqualTo(6_825_000);
        long fee = amount(preview.body().get("fee"));
        assertThat(fee).isEqualTo(560_625);
        assertThat(amount(preview.body().get("youGet"))).isEqualTo(total - fee);
        assertThat(preview.text("freeCancelOn")).isEqualTo(day(30).minusDays(14).toString());

        // Below the market's smallest deposit: refused.
        Map<String, Object> low = new HashMap<>(buffet());
        low.put("depositPercent", 5);
        assertThat(call(post(a.path("/quote-requests/" + lead + "/quote")), low, a.token())
                        .status())
                .isEqualTo(400);

        String quoteId = quote(a, asked.requestId());
        // A second quote replaces the first.
        Map<String, Object> better = new HashMap<>(buffet());
        better.put("unitPriceMinor", 60_000);
        Call second = call(post(a.path("/quote-requests/" + lead + "/quote")), better, a.token());
        assertThat(second.status()).isEqualTo(201);
        assertThat(system.fetchValue("select status from vendors.quotes where id = ?::uuid", quoteId))
                .isEqualTo("SUPERSEDED");

        Call declined = call(
                post(b.path("/quote-requests/" + leadOf(b, asked.requestId()) + "/decline")),
                Map.of("reason", "Fully booked that week"),
                b.token());
        assertThat(declined.status()).isEqualTo(204);

        Call mine = call(get("/v1/me/quote-requests/" + asked.requestId()), null, customer.token());
        assertThat(mine.status()).as(mine.raw()).isEqualTo(200);
        Map<String, JsonNode> byVendor = new HashMap<>();
        mine.body().get("vendors").forEach(x -> byVendor.put(x.get("vendorId").asString(), x));
        assertThat(byVendor.get(a.id().toString()).get("status").asString()).isEqualTo("QUOTED");
        assertThat(amount(byVendor.get(a.id().toString()).get("quote").get("total")))
                .isEqualTo(9_000_000);
        // What the vendor gets is not shown to the customer.
        assertThat(byVendor.get(a.id().toString()).get("quote").has("fee")).isFalse();
        assertThat(byVendor.get(b.id().toString()).get("status").asString()).isEqualTo("DECLINED");

        Call list = call(get("/v1/me/quote-requests"), null, customer.token());
        assertThat(list.body().get("items").get(0).get("quoteCount").asInt()).isEqualTo(1);

        waitFor("the new request reached the vendor", () -> notified(a.id(), "VENDOR_LEAD_NEW"));
        waitFor("the customer was told about the quote", () -> notified(a.id(), "VENDOR_QUOTE_RECEIVED"));
        waitFor("the customer was told about the decline", () -> notified(b.id(), "VENDOR_QUOTE_DECLINED"));

        // Withdrawing closes the request for every vendor.
        Call withdrawn = call(post("/v1/me/quote-requests/" + asked.requestId() + "/withdraw"), null, customer.token());
        assertThat(withdrawn.text("status")).isEqualTo("WITHDRAWN");
        assertThat(system.fetchValue("select lost_reason from vendors.leads where id = ?::uuid", lead))
                .isEqualTo("WITHDRAWN");
        // Another customer cannot see it.
        assertThat(call(
                                get("/v1/me/quote-requests/" + asked.requestId()),
                                null,
                                newPerson().token())
                        .status())
                .isEqualTo(404);
    }

    // --- accepting and paying --------------------------------------------------------------------------------------

    @Test
    void acceptingAQuoteTakesTheDepositAndTheOtherVendorsLose() throws Exception {
        Vendor a = vendor("Meron Catering", 2);
        Vendor b = vendor("Lulit Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(30), a, b);
        String quoteA = quote(a, asked.requestId());
        String quoteB = quote(b, asked.requestId());

        long ledgerBefore = ledgerSum();
        String bookingId = acceptAndPay(customer, quoteA);

        Call booking = call(get("/v1/me/vendor-bookings/" + bookingId), null, customer.token());
        assertThat(amount(booking.body().get("paid"))).isEqualTo(2_925_000);
        assertThat(amount(booking.body().get("balance"))).isEqualTo(6_825_000);
        assertThat(booking.text("paymentState")).isEqualTo("PAID");
        Call request = call(get("/v1/me/quote-requests/" + asked.requestId()), null, customer.token());
        assertThat(request.text("status")).isEqualTo("BOOKED");
        assertThat(system.fetchValue("select status from vendors.quotes where id = ?::uuid", quoteB))
                .isEqualTo("CLOSED");
        assertThat(system.fetchValue(
                        "select lost_reason from vendors.leads where org_id = ?::uuid and request_id = ?::uuid",
                        b.id(),
                        UUID.fromString(asked.requestId())))
                .isEqualTo("CHOSE_OTHER");
        // The other quote cannot be accepted any more.
        assertThat(accept(customer, quoteB).status()).isEqualTo(409);

        // The deposit is the vendor's pending money less Beavent's share of the fee (30 % of Br 5,606.25).
        long feeShare = Math.round(560_625 * 0.3);
        assertThat(-ledger.balance(Account.seller(Code.SELLER_PENDING, a.id()), "ETB"))
                .isBetween(2_925_000 - feeShare - 1, 2_925_000 - feeShare + 1);
        assertThat(ledgerSum()).isEqualTo(ledgerBefore);

        Call won = call(get(a.path("/quote-requests?state=WON")), null, a.token());
        assertThat(won.body().get("items").toString()).contains(bookingId);
        Call upcoming = call(get(a.path("/vendor-bookings")), null, a.token());
        assertThat(ids(List.copyOf(toList(upcoming.body().get("items"))))).contains(bookingId);
        assertThat(upcoming.body().get("items").get(0).has("customerPhone")).isTrue();

        waitFor("the customer was told", () -> notified(a.id(), "VENDOR_BOOKING_CONFIRMED"));
        waitFor("the winner was told", () -> notified(a.id(), "VENDOR_LEAD_WON"));
        waitFor("the other vendor was told it lost", () -> notified(b.id(), "VENDOR_LEAD_LOST"));
    }

    static List<JsonNode> toList(JsonNode array) {
        List<JsonNode> out = new ArrayList<>();
        array.forEach(out::add);
        return out;
    }

    long ledgerSum() {
        return ((java.math.BigDecimal) system.fetchValue("select coalesce(sum(amount_minor), 0) from ledger.entries"))
                .longValue();
    }

    @Test
    void aPersonWithARecordAtAnotherBusinessCanAcceptAQuote() throws Exception {
        Vendor v = vendor("Elsewhere Catering", 2);
        Person customer = newPerson();
        // They booked a salon before: that record is theirs to see, but it is not a record at the vendor.
        Salon salon = newSalon("Somewhere Else");
        system.execute(
                "insert into crm.customers (org_id, user_id, display_name, phone_e164, source)"
                        + " select ?::uuid, id, 'Elsewhere', phone_e164, 'DIRECT_LINK' from iam.users where phone_e164 = ?",
                salon.id(),
                customer.phone());
        Asked asked = ask(customer, day(30), v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));
        assertThat(system.fetchValue(
                        "select c.org_id::text from vendors.bookings b join commerce.orders o on o.id = b.order_id join crm.customers c on c.id = o.customer_id"
                                + " where b.id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isEqualTo(v.id().toString());
    }

    @Test
    void twoQuotesOfOneRequestAcceptedAtOnceBookOnlyOne() throws Exception {
        Vendor a = vendor("Bethel Catering", 3);
        Vendor b = vendor("Nahom Catering", 3);
        Person customer = newPerson();
        Asked asked = ask(customer, day(35), a, b);
        String quoteA = quote(a, asked.requestId());
        String quoteB = quote(b, asked.requestId());

        List<Call> results = race(() -> accept(customer, quoteA), () -> accept(customer, quoteB));
        assertThat(results).extracting(Call::status).containsExactlyInAnyOrder(200, 409);
        assertThat((Long) system.fetchValue(
                        "select count(*) from vendors.bookings where request_id = ?::uuid and status = 'HELD'",
                        UUID.fromString(asked.requestId())))
                .isEqualTo(1L);
        // The one that won is paid and booked; the other stays closed.
        Call won = results.stream().filter(c -> c.status() == 200).findFirst().orElseThrow();
        arifpay.pay(won.body().get("payment").get("attemptId").asString());
        Call checked = call(
                post("/v1/me/vendor-bookings/" + won.text("bookingId") + "/payment/check"), null, customer.token());
        assertThat(checked.text("status")).isEqualTo("CONFIRMED");
        assertThat(system.fetchValue(
                        "select status from vendors.quote_requests where id = ?::uuid",
                        UUID.fromString(asked.requestId())))
                .isEqualTo("BOOKED");
    }

    @Test
    void aFullDayTakesNoMoreBookingsUntilAHoldRunsOut() throws Exception {
        Vendor v = vendor("Last Day Catering", 1);
        LocalDate on = day(45);
        Person first = newPerson();
        Person second = newPerson();
        String quote1 = quote(v, ask(first, on, v).requestId());
        String quote2 = quote(v, ask(second, on, v).requestId());

        List<Call> results = race(() -> accept(first, quote1), () -> accept(second, quote2));
        assertThat(results).extracting(Call::status).containsExactlyInAnyOrder(200, 409);
        Call refused =
                results.stream().filter(c -> c.status() == 409).findFirst().orElseThrow();
        assertThat(refused.raw()).contains("fully booked");
        // The day is full in the vendor's month and in search.
        Call month =
                call(get(v.path("/vendor-availability?month=" + on.toString().substring(0, 7))), null, v.token());
        assertThat(month.body().get("days").toString()).contains("\"full\":true");
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING&date=" + on, null)))
                .doesNotContain(v.id().toString());

        // The winner does not pay in time: the day is free again and the other customer gets it.
        sweeps.expireHolds(Instant.now().plus(Duration.ofMinutes(31)));
        boolean firstWon = results.get(0).status() == 200;
        Person loser = firstWon ? second : first;
        String loserQuote = firstWon ? quote2 : quote1;
        String winnerRequest = (String) system.fetchValue(
                "select request_id::text from vendors.bookings where id = ?::uuid",
                UUID.fromString(results.get(firstWon ? 0 : 1).text("bookingId")));
        assertThat(system.fetchValue(
                        "select status from vendors.quote_requests where id = ?::uuid", UUID.fromString(winnerRequest)))
                .isEqualTo("OPEN");
        String bookingId = acceptAndPay(loser, loserQuote);
        assertThat(bookingId).isNotNull();
        // Now really full: the vendor cannot quote that day any more.
        Person third = newPerson();
        Asked late = ask(third, on, v);
        Call noQuote =
                call(post(v.path("/quote-requests/" + leadOf(v, late.requestId()) + "/quote")), buffet(), v.token());
        assertThat(noQuote.status()).isEqualTo(409);
    }

    @Test
    void aHoldNotPaidInTimeReopensTheRequestAndAcceptingAgainResumes() throws Exception {
        Vendor v = vendor("Patient Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(30), v);
        String quoteId = quote(v, asked.requestId());

        Call first = accept(customer, quoteId);
        assertThat(first.status()).as(first.raw()).isEqualTo(200);
        // Accepting the same quote again resumes the same booking and payment.
        Call again = accept(customer, quoteId);
        assertThat(again.text("bookingId")).isEqualTo(first.text("bookingId"));
        assertThat(again.body().get("payment").get("attemptId").asString())
                .isEqualTo(first.body().get("payment").get("attemptId").asString());
        Call held = call(get("/v1/me/quote-requests/" + asked.requestId()), null, customer.token());
        assertThat(held.text("status")).isEqualTo("ACCEPTING");
        assertThat(held.body().get("booking").get("status").asString()).isEqualTo("HELD");

        sweeps.expireHolds(Instant.now().plus(Duration.ofMinutes(31)));
        Call reopened = call(get("/v1/me/quote-requests/" + asked.requestId()), null, customer.token());
        assertThat(reopened.text("status")).isEqualTo("OPEN");
        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid",
                        UUID.fromString(first.text("bookingId"))))
                .isEqualTo("EXPIRED");
        assertThat(system.fetchValue(
                        "select o.status from commerce.orders o join vendors.bookings b on b.order_id = o.id"
                                + " where b.id = ?::uuid",
                        UUID.fromString(first.text("bookingId"))))
                .isEqualTo("EXPIRED");
        String booked = acceptAndPay(customer, quoteId);
        assertThat(booked).isNotEqualTo(first.text("bookingId"));
    }

    // --- cancelling ------------------------------------------------------------------------------------------------

    @Test
    void cancellingBeforeTheFreeCancellationDayGivesTheDepositBack() throws Exception {
        Vendor v = vendor("Early Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(30), v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));

        Call cancelled = call(
                post("/v1/me/vendor-bookings/" + bookingId + "/cancel"),
                Map.of("reason", "We moved the date"),
                customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(cancelled.text("status")).isEqualTo("CANCELLED");
        assertThat(cancelled.text("cancelledBy")).isEqualTo("CUSTOMER");
        assertThat(amount(cancelled.body().get("refund").get("amount"))).isEqualTo(2_925_000);
        // Cancelling twice changes nothing.
        assertThat(call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token())
                        .status())
                .isEqualTo(200);
        assertThat((Long) system.fetchValue(
                        "select count(*) from payments.refunds r join vendors.bookings b on b.order_id = r.order_id"
                                + " where b.id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isEqualTo(1L);
        waitFor("the vendor was told", () -> notified(v.id(), "VENDOR_BOOKING_CANCELLED_BY_CUSTOMER"));
    }

    @Test
    void cancellingLateLeavesTheDepositWithTheVendor() throws Exception {
        Vendor v = vendor("Late Catering", 2);
        Person customer = newPerson();
        // The event is in 5 days; free cancellation ended 14 days before it.
        Asked asked = ask(customer, day(5), v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));

        Call cancelled = call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat((Long) system.fetchValue(
                        "select coalesce(sum(r.amount_minor), 0)::bigint from payments.refunds r"
                                + " join vendors.bookings b on b.order_id = r.order_id where b.id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isZero();
        // The day is free again.
        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId)))
                .isEqualTo("CANCELLED");
    }

    @Test
    void theVendorCancelsWithAFreshCodeAndEverythingGoesBack() throws Exception {
        Vendor v = vendor("Sorry Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(20), v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));

        // Br 29,250 is above the refund threshold: a fresh one-time code is needed.
        Call without = call(post(v.path("/vendor-bookings/" + bookingId + "/cancel")), Map.of(), v.token());
        assertThat(without.status()).isEqualTo(403);
        assertThat(without.raw()).contains("STEP_UP_REQUIRED");
        // A receptionist answers quotes but cannot cancel.
        Person receptionist = newMember(v.salon(), "RECEPTIONIST");
        assertThat(call(get(v.path("/quote-requests")), null, receptionist.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(post(v.path("/vendor-bookings/" + bookingId + "/cancel")), Map.of(), receptionist.token())
                        .status())
                .isEqualTo(403);

        Call cancelled = call(
                post(v.path("/vendor-bookings/" + bookingId + "/cancel")),
                Map.of("reason", "Our kitchen flooded"),
                stepUp(v.salon().owner()));
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(cancelled.text("cancelledBy")).isEqualTo("VENDOR");
        Call mine = call(get("/v1/me/vendor-bookings/" + bookingId), null, customer.token());
        assertThat(amount(mine.body().get("refund").get("amount"))).isEqualTo(2_925_000);
        assertThat((Long) system.fetchValue(
                        "select count(*) from platform.audit_log where action = 'vendor_booking.cancelled'"
                                + " and target_id = ?",
                        bookingId))
                .isEqualTo(1L);
        waitFor("the customer was told", () -> notified(v.id(), "VENDOR_BOOKING_CANCELLED_BY_VENDOR"));
    }

    // --- the rest and the end of the day ---------------------------------------------------------------------------

    @Test
    void theRestIsPresumedSettledWhenTheDayEndsAndBeaventsFeeOnItIsCharged() throws Exception {
        Vendor v = vendor("Complete Catering", 2);
        Person customer = newPerson();
        LocalDate on = day(3);
        Asked asked = ask(customer, on, v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));
        // Not yet: the customer can only review after the event.
        assertThat(call(post("/v1/me/vendor-bookings/" + bookingId + "/review"), Map.of("rating", 5), customer.token())
                        .status())
                .isEqualTo(409);

        long owedBefore = -ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, v.id()), "ETB");
        sweeps.completeEnded(on.plusDays(2).atStartOfDay(TestTimes.ADDIS).toInstant());

        Call done = call(get("/v1/me/vendor-bookings/" + bookingId), null, customer.token());
        assertThat(done.text("status")).isEqualTo("COMPLETED");
        assertThat(done.text("balanceSettled")).isEqualTo("PRESUMED");
        assertThat(system.fetchValue(
                        "select o.status from commerce.orders o join vendors.bookings b on b.order_id = o.id"
                                + " where b.id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isEqualTo("COMPLETED");
        // Beavent's fee on the Br 68,250 rest (70 % of the fee) is owed by the vendor.
        long restFee = 560_625 - Math.round(560_625 * 0.3);
        long owed = -ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, v.id()), "ETB") - owedBefore;
        assertThat(Math.abs(owed)).isBetween(restFee - 1, restFee + 1);

        Call reviewed = call(
                post("/v1/me/vendor-bookings/" + bookingId + "/review"),
                Map.of("rating", 5, "body", "Wonderful food"),
                customer.token());
        assertThat(reviewed.status()).as(reviewed.raw()).isEqualTo(201);
        assertThat(call(post("/v1/me/vendor-bookings/" + bookingId + "/review"), Map.of("rating", 4), customer.token())
                        .status())
                .isEqualTo(409);
        Call page = call(get("/v1/public/vendors/" + v.id()), null, null);
        assertThat(page.text("reviewCount")).isEqualTo("1");
        assertThat(page.body().get("reviews").get(0).get("body").asString()).isEqualTo("Wonderful food");
    }

    @Test
    void theVendorRecordsTheRestPaidDirectly() throws Exception {
        Vendor v = vendor("Cash Catering", 2);
        Person customer = newPerson();
        Asked asked = ask(customer, day(25), v);
        String bookingId = acceptAndPay(customer, quote(v, asked.requestId()));

        Call link = call(post("/v1/me/vendor-bookings/" + bookingId + "/balance-link"), null, customer.token());
        assertThat(link.status()).as(link.raw()).isEqualTo(200);
        assertThat(amount(link.body().get("amount"))).isEqualTo(6_825_000);

        Call recorded = call(post(v.path("/vendor-bookings/" + bookingId + "/balance-received")), null, v.token());
        assertThat(recorded.status()).as(recorded.raw()).isEqualTo(200);
        assertThat(recorded.text("balanceSettled")).isEqualTo("DIRECT");
        assertThat(call(post(v.path("/vendor-bookings/" + bookingId + "/balance-received")), null, v.token())
                        .status())
                .isEqualTo(409);
        assertThat(call(post("/v1/me/vendor-bookings/" + bookingId + "/balance-link"), null, customer.token())
                        .status())
                .isEqualTo(409);
    }

    // --- Beavent's fee when a booking is cancelled (docs/11 §4, owner decision 25 Dec 2026) -----------------------

    UUID orderOf(String bookingId) {
        return (UUID) system.fetchValue(
                "select order_id from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId));
    }

    /** Beavent's fee on the booking as staff see it: what is still charged, less what refunds gave back. */
    long feeCharged(String bookingId) {
        UUID order = orderOf(bookingId);
        return ((java.math.BigDecimal) system.fetchValue(
                        "select coalesce((select sum(amount_minor + vat_minor) from billing.fee_assessments"
                                + " where order_id = ?::uuid and status not in ('REVERSED','WAIVED')), 0)"
                                + " - coalesce((select sum(fee_minor + vat_minor) from billing.fee_returns"
                                + " where order_id = ?::uuid), 0)",
                        order,
                        order))
                .longValue();
    }

    /** The fee and VAT the ledger holds for the order: what its payments took less what its refunds gave back. */
    long ledgerFee(String bookingId) {
        return -((java.math.BigDecimal) system.fetchValue(
                        "select coalesce(sum(e.amount_minor), 0) from ledger.entries e"
                                + " join ledger.transactions t on t.id = e.transaction_id"
                                + " join ledger.accounts a on a.id = e.account_id"
                                + " where t.order_id = ?::uuid and a.code in ('PLATFORM_FEE_REVENUE', 'TAX_PAYABLE')",
                        orderOf(bookingId)))
                .longValue();
    }

    long waived(String bookingId) {
        return ((java.math.BigDecimal) system.fetchValue(
                        "select coalesce(sum(amount_minor + vat_minor), 0) from billing.fee_assessments"
                                + " where order_id = ?::uuid and status = 'WAIVED'",
                        orderOf(bookingId)))
                .longValue();
    }

    /** The start of the second day after the booking's event day (Addis Ababa): the day is over. */
    Instant dayAfter(String bookingId) {
        String on = (String) system.fetchValue(
                "select (event_on + 2)::text from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId));
        return LocalDate.parse(on).atStartOfDay(TestTimes.ADDIS).toInstant();
    }

    long feesReceivable(Vendor v) {
        return ledger.balance(Account.seller(Code.SELLER_FEES_RECEIVABLE, v.id()), "ETB");
    }

    String scheduleState(String bookingId, String kind) {
        return (String) system.fetchValue(
                "select status from commerce.payment_schedule where order_id = ?::uuid and kind = ?",
                orderOf(bookingId),
                kind);
    }

    /**
     * Everything that must hold once a booking is cancelled: the fee is what the ledger holds for it, to the santim; the
     * waiver and what stayed charged add up to the fee on the whole quote; the rest is not due (no link, nothing to
     * record, the schedule cancelled); and neither the completion sweep nor the venue-fee sweep ever charges the vendor
     * a fee on it.
     */
    void assertRestClosed(Vendor v, Person customer, String bookingId, long expectedFee) throws Exception {
        assertThat(feeCharged(bookingId)).isEqualTo(expectedFee);
        assertThat(ledgerFee(bookingId)).isEqualTo(expectedFee);
        assertThat(((java.math.BigDecimal) system.fetchValue(
                                "select sum(amount_minor + vat_minor) from billing.fee_assessments"
                                        + " where order_id = ?::uuid and status in ('ASSESSED','WAIVED')",
                                orderOf(bookingId)))
                        .longValue())
                .isEqualTo(560_625);
        assertThat(scheduleState(bookingId, "BALANCE")).isEqualTo("CANCELLED");

        Call link = call(post("/v1/me/vendor-bookings/" + bookingId + "/balance-link"), null, customer.token());
        assertThat(link.status()).isEqualTo(409);
        assertThat(link.text("reason")).isEqualTo("BOOKING_CANCELLED");
        Call record = call(post(v.path("/vendor-bookings/" + bookingId + "/balance-received")), null, v.token());
        assertThat(record.status()).isEqualTo(409);
        assertThat(record.text("reason")).isEqualTo("BOOKING_CANCELLED");

        long owed = feesReceivable(v);
        long sum = ledgerSum();
        Instant afterTheDay = dayAfter(bookingId);
        sweeps.completeEnded(afterTheDay);
        payouts.sweepVenueFees(afterTheDay);
        payouts.chargeVenueFees(v.id(), orderOf(bookingId), afterTheDay);
        assertThat(feesReceivable(v)).isEqualTo(owed).isZero();
        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId)))
                .isEqualTo("CANCELLED");
        // The same again changes nothing.
        sweeps.closeCancelledRests(Instant.now());
        assertThat(feeCharged(bookingId)).isEqualTo(expectedFee);
        assertThat(ledgerSum()).isEqualTo(sum).isZero();
    }

    @Test
    void aCustomerWhoCancelsInTimeOwesNoFeeAndTheRestIsNotDue() throws Exception {
        Vendor v = vendor("Fee Early Catering", 2);
        Person customer = newPerson();
        String bookingId =
                acceptAndPay(customer, quote(v, ask(customer, day(30), v).requestId()));
        long depositShare = ledgerFee(bookingId);
        assertThat(depositShare).isBetween(168_187L, 168_189L);

        Call cancelled = call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(amount(cancelled.body().get("refund").get("amount"))).isEqualTo(2_925_000);
        // The fee on the rest is waived; the deposit's share went back with the deposit (CUSTOMER_CANCELLED, all of
        // it).
        assertThat(waived(bookingId)).isEqualTo(560_625 - depositShare);
        assertRestClosed(v, customer, bookingId, 0);
        assertThat((Long) system.fetchValue(
                        "select count(*) from platform.audit_log where action = 'vendor_booking.fee_waived'"
                                + " and target_id = ?",
                        bookingId))
                .isEqualTo(1L);
    }

    @Test
    void aCustomerWhoCancelsLateLeavesTheDepositAndBeaventKeepsOnlyItsShareOfIt() throws Exception {
        Vendor v = vendor("Fee Late Catering", 2);
        Person customer = newPerson();
        String bookingId =
                acceptAndPay(customer, quote(v, ask(customer, day(5), v).requestId()));
        long depositShare = ledgerFee(bookingId);

        Call cancelled = call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(waived(bookingId)).isEqualTo(560_625 - depositShare);
        assertRestClosed(v, customer, bookingId, depositShare);
        // The vendor still gets the deposit less exactly that share.
        assertThat(-ledger.balance(Account.seller(Code.SELLER_PENDING, v.id()), "ETB")
                        - ledger.balance(Account.seller(Code.SELLER_AVAILABLE, v.id()), "ETB"))
                .isEqualTo(2_925_000 - depositShare);

        // A cancelled sale stands no more: the business cannot give the kept deposit back as a refund later.
        Call given = call(
                post(v.path("/orders/" + orderOf(bookingId) + "/refunds")),
                Map.of("amountMinor", 2_925_000, "reason", "GOODWILL", "note", "We could not do it after all"),
                stepUp(v.salon().owner()));
        assertThat(given.status()).isEqualTo(409);
        assertThat(feeCharged(bookingId)).isEqualTo(depositShare);
    }

    @Test
    void aVendorWhoCancelsOwesNoFeeAndTheRestIsNotDue() throws Exception {
        Vendor v = vendor("Fee Sorry Catering", 2);
        Person customer = newPerson();
        String bookingId =
                acceptAndPay(customer, quote(v, ask(customer, day(20), v).requestId()));
        long depositShare = ledgerFee(bookingId);

        Call cancelled = call(
                post(v.path("/vendor-bookings/" + bookingId + "/cancel")),
                Map.of("reason", "Our kitchen flooded"),
                stepUp(v.salon().owner()));
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(waived(bookingId)).isEqualTo(560_625 - depositShare);
        assertRestClosed(v, customer, bookingId, 0);
    }

    @Test
    void aRestPaidOnlineGoesBackOnALateCancelAndBeaventKeepsTheDepositShare() throws Exception {
        Vendor v = vendor("Fee Online Rest Catering", 2);
        Person customer = newPerson();
        String bookingId =
                acceptAndPay(customer, quote(v, ask(customer, day(5), v).requestId()));
        long depositShare = ledgerFee(bookingId);
        Call link = call(post("/v1/me/vendor-bookings/" + bookingId + "/balance-link"), null, customer.token());
        assertThat(link.status()).as(link.raw()).isEqualTo(200);
        String token = link.text("url").substring(link.text("url").lastIndexOf('/') + 1);
        String attempt = call(post("/v1/public/payment-links/" + token + "/start"), Map.of("language", "en"), null)
                .text("attemptId");
        arifpay.pay(attempt);
        call(post("/v1/public/payment-links/" + token + "/check"), null, null);
        assertThat(call(get("/v1/me/vendor-bookings/" + bookingId), null, customer.token())
                        .text("balanceSettled"))
                .isEqualTo("ONLINE");
        assertThat(ledgerFee(bookingId)).isBetween(560_624L, 560_626L);

        Call cancelled = call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(amount(cancelled.body().get("refund").get("amount"))).isEqualTo(6_825_000);
        // Everything was paid through Beavent: nothing to waive; the rest's share went back with the rest.
        assertThat(waived(bookingId)).isZero();
        assertThat(feeCharged(bookingId)).isBetween(depositShare - 1, depositShare + 1);
        assertThat(ledgerFee(bookingId)).isBetween(depositShare - 1, depositShare + 1);
        assertThat(feesReceivable(v)).isZero();
        assertThat(ledgerSum()).isZero();
    }

    @Test
    void aRestPaidDirectlyCarriesNoFeeOnceTheBookingIsCancelled() throws Exception {
        Vendor v = vendor("Fee Direct Rest Catering", 2);
        Person customer = newPerson();
        String bookingId =
                acceptAndPay(customer, quote(v, ask(customer, day(5), v).requestId()));
        long depositShare = ledgerFee(bookingId);
        assertThat(call(post(v.path("/vendor-bookings/" + bookingId + "/balance-received")), null, v.token())
                        .status())
                .isEqualTo(200);

        Call cancelled = call(post("/v1/me/vendor-bookings/" + bookingId + "/cancel"), Map.of(), customer.token());
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(waived(bookingId)).isEqualTo(560_625 - depositShare);
        assertThat(feeCharged(bookingId)).isEqualTo(depositShare);
        assertThat(ledgerFee(bookingId)).isEqualTo(depositShare);
        assertThat(scheduleState(bookingId, "BALANCE")).isEqualTo("PAID");
        sweeps.completeEnded(dayAfter(bookingId));
        payouts.sweepVenueFees(dayAfter(bookingId));
        assertThat(feesReceivable(v)).isZero();
    }

    /** Cancels the way the code did before 25 Dec 2026: the booking and order cancelled, the refund settled, no more. */
    void cancelTheOldWay(Vendor v, String bookingId) {
        system.execute(
                "update vendors.bookings set status = 'CANCELLED', cancelled_at = now(), cancelled_by = 'CUSTOMER'"
                        + " where id = ?::uuid",
                UUID.fromString(bookingId));
        system.execute(
                "update commerce.orders set status = 'CANCELLED', cancelled_at = now(),"
                        + " cancel_reason = 'Cancelled by the customer' where id = ?::uuid",
                orderOf(bookingId));
        refunds.settleOrder(v.id(), orderOf(bookingId), Instant.now());
    }

    @Test
    void bookingsCancelledBeforeTheChangeAreCorrectedOnceBySweep() throws Exception {
        Vendor v = vendor("Fee Old Catering", 4);
        Person early = newPerson();
        String inTime = acceptAndPay(early, quote(v, ask(early, day(30), v).requestId()));
        Person late = newPerson();
        String tooLate = acceptAndPay(late, quote(v, ask(late, day(5), v).requestId()));
        long lateShare = ledgerFee(tooLate);

        cancelTheOldWay(v, inTime);
        cancelTheOldWay(v, tooLate);
        // The old state: the fee on the whole quote still assessed, the rest still due.
        assertThat(waived(inTime)).isZero();
        assertThat(scheduleState(tooLate, "BALANCE")).isEqualTo("DUE");
        assertThat(feeCharged(tooLate)).isEqualTo(560_625);

        long sum = ledgerSum();
        assertThat(sweeps.closeCancelledRests(Instant.now())).isGreaterThanOrEqualTo(2);
        assertThat(ledgerSum()).isEqualTo(sum);
        assertRestClosed(v, early, inTime, 0);
        assertRestClosed(v, late, tooLate, lateShare);
        assertThat((Long) system.fetchValue(
                        "select count(*) from platform.audit_log where action = 'vendor_booking.fee_waived'"
                                + " and target_id in (?, ?) and reason like 'Correction:%'",
                        inTime, tooLate))
                .isEqualTo(2L);
    }

    // --- helpers ---------------------------------------------------------------------------------------------------

    /** Runs the calls at the same moment and returns their answers in the same order. */
    @SafeVarargs
    final List<Call> race(Callable<Call>... calls) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(calls.length);
        try {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Call>> futures = new ArrayList<>();
            for (Callable<Call> c : calls) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return c.call();
                }));
            }
            start.countDown();
            List<Call> out = new ArrayList<>();
            for (Future<Call> f : futures) out.add(f.get(60, TimeUnit.SECONDS));
            return out;
        } finally {
            pool.shutdownNow();
        }
    }
}
