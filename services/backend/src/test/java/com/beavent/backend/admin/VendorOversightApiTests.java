package com.beavent.backend.admin;

import static com.beavent.db.iam.Tables.USERS;
import static com.beavent.db.iam.Tables.USER_STAFF_ROLES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.TestTimes;
import com.beavent.backend.payments.FakeArifPay;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/**
 * Platform staff and event vendors (docs/11 §9): the list and the 360, suspending and restoring a listing (a fresh code,
 * a reason, an audit entry, the vendor told; a suspended vendor is not found, asked, quoted or paid), vendor reviews in
 * moderation, and a staff cancellation that follows one side's terms. A request racing a suspension never gets
 * through after it.
 */
class VendorOversightApiTests extends ApiTestSupport {

    @Autowired
    FakeArifPay arifpay;

    @Autowired
    com.beavent.backend.ledger.Ledger ledger;

    record Vendor(Salon salon, String token) {
        UUID id() {
            return salon.id();
        }

        String path(String rest) {
            return salon.path(rest);
        }
    }

    // --- set-up ----------------------------------------------------------------------------------------------------

    Vendor vendor(String name) throws Exception {
        Salon salon = newSalon(name);
        makePaymentsReady(salon);
        String token = salon.owner().token();
        Call caps = call(put(salon.path("/capabilities")), Map.of("capabilities", List.of("VENDOR")), token);
        assertThat(caps.status()).as(caps.raw()).isEqualTo(200);
        Map<String, Object> profile = new HashMap<>();
        profile.put("locationId", salon.location1().toString());
        profile.put("categories", List.of("CATERING"));
        profile.put("eventsPerDay", 3);
        profile.put("depositPercent", 30);
        profile.put("freeCancelDays", 14);
        profile.put("balanceDueDays", 1);
        Call saved = call(put(salon.path("/vendor-profile")), profile, token);
        assertThat(saved.status()).as(saved.raw()).isEqualTo(200);
        system.execute("update tenant.organizations set marketplace_status = 'LISTED' where id = ?::uuid", salon.id());
        return new Vendor(salon, token);
    }

    static LocalDate day(int daysAhead) {
        return LocalDate.now(TestTimes.ADDIS).plusDays(daysAhead);
    }

    Call ask(Person customer, LocalDate on, Vendor v) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("categoryCode", "CATERING");
        body.put("eventType", "WEDDING");
        body.put("eventOn", on.toString());
        body.put("guests", 150);
        body.put("place", "Near Bole Medhanialem, Skylight Hotel");
        body.put("vendorIds", List.of(v.id().toString()));
        return call(post("/v1/me/quote-requests"), body, customer.token());
    }

    String requestTo(Person customer, LocalDate on, Vendor v) throws Exception {
        Call made = ask(customer, on, v);
        assertThat(made.status()).as(made.raw()).isEqualTo(201);
        return made.text("id");
    }

    String leadOf(Vendor v, String requestId) {
        return String.valueOf(system.fetchValue(
                "select id::text from vendors.leads where request_id = ?::uuid and org_id = ?::uuid",
                UUID.fromString(requestId),
                v.id()));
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

    Call sendQuote(Vendor v, String requestId) throws Exception {
        return call(post(v.path("/quote-requests/" + leadOf(v, requestId) + "/quote")), buffet(), v.token());
    }

    String quote(Vendor v, String requestId) throws Exception {
        Call sent = sendQuote(v, requestId);
        assertThat(sent.status()).as(sent.raw()).isEqualTo(201);
        return sent.text("id");
    }

    Call accept(Person customer, String quoteId) throws Exception {
        return call(post("/v1/me/quotes/" + quoteId + "/accept"), Map.of("language", "en"), customer.token());
    }

    /** A confirmed booking: Br 97,500 with a Br 29,250 deposit paid online. */
    String booked(Vendor v, LocalDate on) throws Exception {
        Person customer = newPerson();
        Call accepted = accept(customer, quote(v, requestTo(customer, on, v)));
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        String bookingId = accepted.text("bookingId");
        arifpay.pay(accepted.body().get("payment").get("attemptId").asString());
        Call checked = call(post("/v1/me/vendor-bookings/" + bookingId + "/payment/check"), null, customer.token());
        assertThat(checked.text("status")).isEqualTo("CONFIRMED");
        return bookingId;
    }

    UUID userId(String phone) {
        return system.select(USERS.ID)
                .from(USERS)
                .where(USERS.PHONE_E164.eq(phone))
                .fetchSingle(USERS.ID);
    }

    /** The person, given a staff role for all markets and signed in to the admin console. */
    Person asStaff(Person person, String roleCode) throws Exception {
        system.insertInto(USER_STAFF_ROLES)
                .set(USER_STAFF_ROLES.USER_ID, userId(person.phone()))
                .set(USER_STAFF_ROLES.ROLE_CODE, roleCode)
                .execute();
        Call signedIn = signInWithOtp(person.phone(), "ADMIN_CONSOLE");
        assertThat(signedIn.status()).as(signedIn.raw()).isEqualTo(200);
        return new Person(person.phone(), signedIn.text("accessToken"));
    }

    Person staff(String roleCode) throws Exception {
        return asStaff(newPerson(), roleCode);
    }

    static Map<String, Object> because(String reason) {
        return Map.of("reason", reason);
    }

    long audits(String action, String target) {
        return (Long) system.fetchValue(
                "select count(*) from platform.audit_log where action = ? and target_id = ?", action, target);
    }

    boolean notified(UUID orgId, String code) {
        return (Long) system.fetchValue(
                        "select count(*) from comms.notifications where org_id = ?::uuid and template_code = ?",
                        orgId,
                        code)
                > 0;
    }

    static void waitFor(String what, BooleanSupplier condition) throws InterruptedException {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(60));
        while (!condition.getAsBoolean()) {
            if (Instant.now().isAfter(deadline)) throw new AssertionError("timed out waiting for " + what);
            Thread.sleep(100);
        }
    }

    static List<String> orgIds(List<JsonNode> items) {
        return items.stream().map(i -> i.get("orgId").asString()).toList();
    }

    long refunded(String bookingId) {
        return (Long) system.fetchValue(
                "select coalesce(sum(r.amount_minor), 0)::bigint from payments.refunds r"
                        + " join vendors.bookings b on b.order_id = r.order_id where b.id = ?::uuid",
                UUID.fromString(bookingId));
    }

    UUID orderOf(String bookingId) {
        return (UUID) system.fetchValue(
                "select order_id from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId));
    }

    /** The fee and VAT the ledger holds for the booking's order: what its payments took less what refunds gave back. */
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

    /**
     * After a staff cancel: the booking page's fee is what the ledger holds for it (the share of what the vendor
     * keeps), the fee on the rest is waived, the rest is not due and the vendor owes no fee on it.
     */
    void assertFeeIsTheKeptShare(Vendor v, String bookingId, long depositShare, long expected, Person finance)
            throws Exception {
        assertThat(waived(bookingId)).isEqualTo(560_625 - depositShare);
        assertThat(ledgerFee(bookingId)).isEqualTo(expected);
        Call detail = call(get("/v1/admin/vendor-bookings/" + bookingId), null, finance.token());
        assertThat(detail.body().get("fee").get("amountMinor").asLong()).isEqualTo(expected);
        assertThat(system.fetchValue(
                        "select status from commerce.payment_schedule where order_id = ?::uuid and kind = 'BALANCE'",
                        orderOf(bookingId)))
                .isEqualTo("CANCELLED");
        assertThat(ledger.balance(
                        com.beavent.backend.ledger.Ledger.Account.seller(
                                com.beavent.backend.ledger.Ledger.Code.SELLER_FEES_RECEIVABLE, v.id()),
                        "ETB"))
                .isZero();
    }

    // --- the list and the 360 --------------------------------------------------------------------------------------

    @Test
    void staffListAndReadVendorsAndOnlyFinanceSeesTheMoney() throws Exception {
        Vendor v = vendor("Oversight Catering");
        String bookingId = booked(v, day(40));

        Call consumer = call(get("/v1/admin/vendors"), null, v.token());
        assertThat(consumer.status())
                .as("a business token is not a staff token")
                .isEqualTo(403);

        Person reader = staff("READ_ONLY");
        List<JsonNode> found = allItems("/v1/admin/vendors?q=Oversight&category=CATERING&state=LISTED", reader.token());
        assertThat(orgIds(found)).contains(v.id().toString());
        JsonNode row = found.stream()
                .filter(i -> i.get("orgId").asString().equals(v.id().toString()))
                .findFirst()
                .orElseThrow();
        assertThat(row.get("upcomingBookings").asInt()).isEqualTo(1);
        assertThat(row.get("categories").get(0).get("code").asString()).isEqualTo("CATERING");
        assertThat(orgIds(allItems("/v1/admin/vendors?q=Oversight&state=SUSPENDED", reader.token())))
                .doesNotContain(v.id().toString());
        assertThat(callInvalid(get("/v1/admin/vendors?state=GONE"), null, reader.token())
                        .status())
                .isEqualTo(400);

        Call moderatorView = call(
                get("/v1/admin/vendors/" + v.id()), null, staff("MODERATOR").token());
        assertThat(moderatorView.status()).as(moderatorView.raw()).isEqualTo(200);
        assertThat(moderatorView.body().has("totals")).as("no payments.view").isFalse();
        assertThat(moderatorView.body().get("counts").get("confirmed").asInt()).isEqualTo(1);

        Person finance = staff("FINANCE");
        Call financeView = call(get("/v1/admin/vendors/" + v.id()), null, finance.token());
        assertThat(financeView
                        .body()
                        .get("totals")
                        .get("booked")
                        .get("amountMinor")
                        .asLong())
                .isEqualTo(9_750_000);
        assertThat(financeView
                        .body()
                        .get("totals")
                        .get("paidOnline")
                        .get("amountMinor")
                        .asLong())
                .isEqualTo(2_925_000);
        assertThat(financeView
                        .body()
                        .get("totals")
                        .get("fees")
                        .get("amountMinor")
                        .asLong())
                .isPositive();

        // Bookings are money: payments.view, not moderation.
        assertThat(call(
                                get("/v1/admin/vendor-bookings"),
                                null,
                                staff("MODERATOR").token())
                        .status())
                .isEqualTo(403);
        Call list = call(get("/v1/admin/vendor-bookings?orgId=" + v.id()), null, finance.token());
        assertThat(list.status()).as(list.raw()).isEqualTo(200);
        assertThat(list.body().get("items").get(0).get("id").asString()).isEqualTo(bookingId);
        assertThat(list.raw()).as("no contact details").doesNotContain("+251");
        Call detail = call(get("/v1/admin/vendor-bookings/" + bookingId), null, finance.token());
        assertThat(detail.status()).as(detail.raw()).isEqualTo(200);
        assertThat(detail.body().get("paid").get("amountMinor").asLong()).isEqualTo(2_925_000);
        assertThat(detail.body().get("installments")).hasSize(2);
        assertThat(detail.body().get("cancelTerms").get("cancellable").asBoolean())
                .isTrue();
        assertThat(detail.body()
                        .get("cancelTerms")
                        .get("backForVendor")
                        .get("amountMinor")
                        .asLong())
                .isEqualTo(2_925_000);
        assertThat(detail.body()
                        .get("cancelTerms")
                        .get("backForCustomer")
                        .get("amountMinor")
                        .asLong())
                .as("before the free-cancellation day")
                .isEqualTo(2_925_000);
        assertThat(call(get("/v1/admin/vendor-bookings/" + UUID.randomUUID()), null, finance.token())
                        .status())
                .isEqualTo(404);
    }

    // --- suspending a listing --------------------------------------------------------------------------------------

    @Test
    void suspendingNeedsTheRightAFreshCodeAndAReasonAndNeverYourOwnBusiness() throws Exception {
        Vendor v = vendor("Guarded Catering");
        String path = "/v1/admin/vendors/" + v.id() + "/suspension";

        Person reader = staff("READ_ONLY");
        assertThat(call(post(path), because("Fraud reports"), stepUp(reader)).status())
                .as("read-only staff look, they do not suspend")
                .isEqualTo(403);
        Person ops = staff("OPS_ADMIN");
        Call noCode = call(post(path), because("Fraud reports"), ops.token());
        assertThat(noCode.status()).isEqualTo(403);
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(ops);
        assertThat(callInvalid(post(path), because("no"), fresh).status()).isEqualTo(400);
        assertThat(call(post("/v1/admin/vendors/" + UUID.randomUUID() + "/suspension"), because("Nobody there"), fresh)
                        .status())
                .isEqualTo(404);

        // The vendor's owner who is also on the staff cannot take their own listing off.
        Person ownerAsStaff = asStaff(v.salon().owner(), "OPS_ADMIN");
        assertThat(call(post(path), because("Testing myself"), stepUp(ownerAsStaff))
                        .status())
                .isEqualTo(403);
        assertThat(audits("vendor_listing.suspended", v.id().toString())).isZero();
        assertThat(system.fetchValue("select suspended_at from vendors.profiles where org_id = ?::uuid", v.id()))
                .isNull();
    }

    @Test
    void aSuspendedVendorIsNotFoundAskedQuotedOrPaidUntilStaffLiftIt() throws Exception {
        Vendor v = vendor("Suspended Catering");
        LocalDate on = day(50);
        Person customer = newPerson();
        String openRequest = requestTo(customer, on, v);
        String quoteId = quote(v, openRequest);
        String confirmed = booked(v, day(51));
        Person ops = staff("OPS_ADMIN");
        UUID opsId = userId(ops.phone());
        String fresh = stepUp(ops);
        String path = "/v1/admin/vendors/" + v.id() + "/suspension";

        Call suspended = call(post(path), because("Several deposits taken for days the vendor never came"), fresh);
        assertThat(suspended.status()).as(suspended.raw()).isEqualTo(200);
        assertThat(suspended.text("state")).isEqualTo("SUSPENDED");
        assertThat(suspended.body().has("suspendedAt")).isTrue();
        assertThat(audits("vendor_listing.suspended", v.id().toString())).isEqualTo(1);
        assertThat((Long) system.fetchValue(
                        "select count(*) from platform.audit_log where action = 'vendor_listing.suspended'"
                                + " and target_id = ? and actor_user_id = ?::uuid and actor_kind = 'PLATFORM_STAFF'"
                                + " and reason like 'Several deposits%'",
                        v.id().toString(), opsId))
                .isEqualTo(1L);
        // Repeating it changes nothing.
        assertThat(call(post(path), because("Again, by mistake"), fresh).status())
                .isEqualTo(200);
        assertThat(audits("vendor_listing.suspended", v.id().toString())).isEqualTo(1);
        waitFor("the vendor was told", () -> notified(v.id(), "VENDOR_LISTING_SUSPENDED"));

        // Not found, not asked.
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING", null))).doesNotContain(v.id().toString());
        assertThat(call(get("/v1/public/vendors/" + v.id()), null, null).status())
                .isEqualTo(404);
        assertThat(ask(newPerson(), on, v).status()).isEqualTo(409);
        // The open request stays, but the vendor cannot quote and its quote cannot be accepted.
        assertThat(sendQuote(v, openRequest).status()).isEqualTo(409);
        Call refused = accept(customer, quoteId);
        assertThat(refused.status()).isEqualTo(409);
        assertThat(refused.raw()).contains("not taking bookings");
        // A confirmed booking stands.
        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid", UUID.fromString(confirmed)))
                .isEqualTo("CONFIRMED");
        // The vendor sees why.
        Call profile = call(get(v.path("/vendor-profile")), null, v.token());
        assertThat(profile.body().get("suspension").get("reason").asString()).startsWith("Several deposits");
        Call shown = call(get("/v1/admin/vendors/" + v.id()), null, ops.token());
        assertThat(shown.body().get("vendor").get("state").asString()).isEqualTo("SUSPENDED");
        assertThat(shown.body().get("suspension").get("reason").asString()).startsWith("Several deposits");

        // Lifted: found and asked again, the old quote can be accepted.
        Call restored = call(delete(path), because("The vendor refunded every customer"), stepUp(ops));
        assertThat(restored.status()).as(restored.raw()).isEqualTo(200);
        assertThat(restored.text("state")).isEqualTo("LISTED");
        assertThat(audits("vendor_listing.restored", v.id().toString())).isEqualTo(1);
        waitFor("the vendor was told", () -> notified(v.id(), "VENDOR_LISTING_RESTORED"));
        assertThat(ids(allItems("/v1/public/vendors?category=CATERING", null))).contains(v.id().toString());
        assertThat(accept(customer, quoteId).status()).isEqualTo(200);
    }

    @Test
    void suspendingLetsADepositBeingPaidGoAndALatePaymentIsGivenBack() throws Exception {
        Vendor v = vendor("Holding Catering");
        Person customer = newPerson();
        String requestId = requestTo(customer, day(45), v);
        Call accepted = accept(customer, quote(v, requestId));
        assertThat(accepted.status()).as(accepted.raw()).isEqualTo(200);
        String bookingId = accepted.text("bookingId");

        Call suspended = call(
                post("/v1/admin/vendors/" + v.id() + "/suspension"),
                because("Identity documents were forged"),
                stepUp(staff("OPS_ADMIN")));
        assertThat(suspended.status()).as(suspended.raw()).isEqualTo(200);
        assertThat(suspended.body().get("holdsReleased").asInt()).isEqualTo(1);
        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId)))
                .isEqualTo("EXPIRED");
        assertThat(system.fetchValue(
                        "select status from vendors.quote_requests where id = ?::uuid", UUID.fromString(requestId)))
                .as("the customer may ask someone else")
                .isEqualTo("OPEN");
    }

    @Test
    void aDepositThatArrivesForASuspendedVendorIsRefundedNotBooked() throws Exception {
        Vendor v = vendor("Late Money Catering");
        Person customer = newPerson();
        Call accepted = accept(customer, quote(v, requestTo(customer, day(46), v)));
        String bookingId = accepted.text("bookingId");
        // The suspension is in, but the hold was not let go yet (the moment between the two).
        UUID staffId = userId(staff("OPS_ADMIN").phone());
        system.execute(
                "update vendors.profiles set suspended_at = now(), suspended_by = ?::uuid,"
                        + " suspension_reason = 'Testing the window' where org_id = ?::uuid",
                staffId,
                v.id());

        arifpay.pay(accepted.body().get("payment").get("attemptId").asString());
        call(post("/v1/me/vendor-bookings/" + bookingId + "/payment/check"), null, customer.token());

        assertThat(system.fetchValue(
                        "select status from vendors.bookings where id = ?::uuid", UUID.fromString(bookingId)))
                .isEqualTo("EXPIRED");
        waitFor("the deposit to go back", () -> refunded(bookingId) == 2_925_000);
    }

    @Test
    void aRequestRacingASuspensionWaitsForItAndIsRefused() throws Exception {
        Vendor v = vendor("Racing Catering");
        Person customer = newPerson();
        UUID staffId = userId(staff("OPS_ADMIN").phone());
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);

        // A suspension in progress: the profile is locked and changed, not yet committed.
        CompletableFuture<Void> suspension = CompletableFuture.runAsync(() -> system.transaction(cfg -> {
            cfg.dsl()
                    .execute(
                            "update vendors.profiles set suspended_at = now(), suspended_by = ?::uuid,"
                                    + " suspension_reason = 'Racing the request' where org_id = ?::uuid",
                            staffId,
                            v.id());
            locked.countDown();
            if (!release.await(30, TimeUnit.SECONDS)) throw new IllegalStateException("not released");
        }));
        assertThat(locked.await(30, TimeUnit.SECONDS)).isTrue();

        // The request passed the first check (the suspension is not visible yet) and now waits for the profile.
        CompletableFuture<Call> request = CompletableFuture.supplyAsync(() -> {
            try {
                return ask(customer, day(55), v);
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        Thread.sleep(1_000);
        assertThat(request.isDone()).as("the request waits for the suspension").isFalse();
        release.countDown();
        suspension.get(30, TimeUnit.SECONDS);

        Call answer = request.get(30, TimeUnit.SECONDS);
        assertThat(answer.status()).as(answer.raw()).isEqualTo(409);
        assertThat((Long) system.fetchValue("select count(*) from vendors.leads where org_id = ?::uuid", v.id()))
                .isZero();
    }

    // --- cancelling for one side -----------------------------------------------------------------------------------

    @Test
    void staffCancelForTheVendorWithAFreshCodeAndEverythingGoesBackOnce() throws Exception {
        Vendor v = vendor("Staff Cancel Catering");
        String bookingId = booked(v, day(30));
        String path = "/v1/admin/vendor-bookings/" + bookingId + "/cancellation";
        Map<String, Object> body = Map.of("onBehalfOf", "VENDOR", "reason", "The vendor closed its kitchen");

        assertThat(call(post(path), body, stepUp(staff("MODERATOR"))).status())
                .as("moderators do not move money")
                .isEqualTo(403);
        Person finance = staff("FINANCE");
        Call noCode = call(post(path), body, finance.token());
        assertThat(noCode.text("code")).isEqualTo("STEP_UP_REQUIRED");
        String fresh = stepUp(finance);
        assertThat(callInvalid(post(path), Map.of("onBehalfOf", "NOBODY", "reason", "Testing it"), fresh)
                        .status())
                .isEqualTo(400);

        long depositShare = ledgerFee(bookingId);
        Call cancelled = call(post(path), body, fresh);
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(cancelled.body().get("booking").get("status").asString()).isEqualTo("CANCELLED");
        // Everything went back: no fee at all, nothing on the rest.
        assertFeeIsTheKeptShare(v, bookingId, depositShare, 0, finance);
        assertThat(cancelled.body().get("cancellation").get("by").asString()).isEqualTo("VENDOR");
        assertThat(refunded(bookingId)).isEqualTo(2_925_000);
        assertThat(audits("vendor_booking.cancelled_by_staff", bookingId)).isEqualTo(1);
        assertThat(system.fetchValue(
                        "select cancelled_by_staff from vendors.bookings where id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isEqualTo(userId(finance.phone()));
        // The same refund path as the vendor's own cancellation: the business-cancelled fee rule.
        assertThat(system.fetchValue(
                        "select reason || '/' || requested_by from payments.refunds r"
                                + " join vendors.bookings b on b.order_id = r.order_id where b.id = ?::uuid",
                        UUID.fromString(bookingId)))
                .isEqualTo("VENDOR_BOOKING_CANCELLED/ORGANIZATION");

        // Again: nothing more is refunded or audited.
        assertThat(call(post(path), body, fresh).status()).isEqualTo(200);
        assertThat(refunded(bookingId)).isEqualTo(2_925_000);
        assertThat(audits("vendor_booking.cancelled_by_staff", bookingId)).isEqualTo(1);
        waitFor("the customer was told", () -> notified(v.id(), "VENDOR_BOOKING_CANCELLED_BY_BEAVENT"));
        waitFor("the vendor was told", () -> notified(v.id(), "VENDOR_LEAD_CANCELLED_BY_BEAVENT"));
    }

    @Test
    void staffCancelForTheCustomerAfterTheFreeDayLeavesTheDepositWithTheVendor() throws Exception {
        Vendor v = vendor("Customer Side Catering");
        // The event is in 5 days; free cancellation ended 14 days before it.
        String bookingId = booked(v, day(5));
        Person finance = staff("FINANCE");
        Call detail = call(get("/v1/admin/vendor-bookings/" + bookingId), null, finance.token());
        assertThat(detail.body()
                        .get("cancelTerms")
                        .get("backForCustomer")
                        .get("amountMinor")
                        .asLong())
                .isZero();

        long depositShare = ledgerFee(bookingId);
        Call cancelled = call(
                post("/v1/admin/vendor-bookings/" + bookingId + "/cancellation"),
                Map.of("onBehalfOf", "CUSTOMER", "reason", "The customer called support to cancel"),
                stepUp(finance));
        assertThat(cancelled.status()).as(cancelled.raw()).isEqualTo(200);
        assertThat(cancelled.body().get("cancellation").get("by").asString()).isEqualTo("CUSTOMER");
        assertThat(refunded(bookingId)).isZero();
        // The vendor keeps the deposit: Beavent keeps its share of the deposit and nothing on the rest.
        assertFeeIsTheKeptShare(v, bookingId, depositShare, depositShare, finance);
        // A cancelled booking cannot be cancelled into a refund later.
        Call again = call(
                post("/v1/admin/vendor-bookings/" + bookingId + "/cancellation"),
                Map.of("onBehalfOf", "VENDOR", "reason", "Trying the other side"),
                stepUp(finance));
        assertThat(again.status()).isEqualTo(200);
        assertThat(refunded(bookingId)).isZero();
    }

    // --- reviews ---------------------------------------------------------------------------------------------------

    @Test
    void vendorReviewsAreListedAndHiddenLikeOtherReviews() throws Exception {
        Vendor v = vendor("Reviewed Catering");
        Person customer = newPerson();
        LocalDate on = day(3);
        Call accepted = accept(customer, quote(v, requestTo(customer, on, v)));
        arifpay.pay(accepted.body().get("payment").get("attemptId").asString());
        String bookingId = accepted.text("bookingId");
        call(post("/v1/me/vendor-bookings/" + bookingId + "/payment/check"), null, customer.token());
        // The event day is over.
        system.execute(
                "update vendors.bookings set status = 'COMPLETED', completed_at = now() where id = ?::uuid",
                UUID.fromString(bookingId));
        Call reviewed = call(
                post("/v1/me/vendor-bookings/" + bookingId + "/review"),
                Map.of("rating", 1, "body", "Rude and late"),
                customer.token());
        assertThat(reviewed.status()).as(reviewed.raw()).isEqualTo(201);

        Person moderator = staff("MODERATOR");
        List<JsonNode> all = allItems("/v1/admin/reviews?status=ALL&subject=VENDOR&orgId=" + v.id(), moderator.token());
        assertThat(all).hasSize(1);
        JsonNode review = all.getFirst();
        assertThat(review.get("subject").asString()).isEqualTo("VENDOR");
        assertThat(review.get("placeName").asString()).isEqualTo("Classic buffet for 150 guests");
        assertThat(allItems("/v1/admin/reviews?status=ALL&subject=PLACE&orgId=" + v.id(), moderator.token()))
                .isEmpty();

        String reviewId = review.get("id").asString();
        Call hidden = call(
                post("/v1/admin/reviews/" + reviewId + "/decision"),
                Map.of("decision", "HIDE", "reason", "Personal attack on staff"),
                moderator.token());
        assertThat(hidden.status()).as(hidden.raw()).isEqualTo(200);
        assertThat(hidden.text("status")).isEqualTo("HIDDEN");
        assertThat(audits("review.hide", reviewId)).isEqualTo(1);
        waitFor(
                "the author was told",
                () -> (Long) system.fetchValue(
                                "select count(*) from comms.notifications where template_code = 'REVIEW_REMOVED'"
                                        + " and dedupe_key like 'REVIEW_REMOVED:' || ? || ':%'",
                                reviewId)
                        > 0);
        Call v360 = call(get("/v1/admin/vendors/" + v.id()), null, moderator.token());
        assertThat(v360.body().get("reviews").get(0).get("status").asString()).isEqualTo("HIDDEN");
        assertThat(v360.body().get("vendor").get("reviewCount").asInt()).isZero();
    }

    static List<String> ids(List<JsonNode> items) {
        return items.stream().map(i -> i.get("id").asString()).toList();
    }
}
