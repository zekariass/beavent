package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * Buying tickets without an account, and claiming those orders after signing in (plan 6.4): a person proves a phone
 * number with a one-time code, the order is kept against that number, and a second code to the same number moves the
 * orders into an account.
 */
class GuestCheckoutTests extends EventSalesTestSupport {

    /** Each test comes from its own address, so the per-address limits of one do not reach another. */
    final String ip = "198.51.100." + ThreadLocalRandom.current().nextInt(1, 250);

    static MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request, String address) {
        return request.with(r -> {
            r.setRemoteAddr(address);
            return r;
        });
    }

    @Autowired
    StringRedisTemplate redis;

    /**
     * Sets the counter of a per-minute limit ({@code RedisRateLimiter}: {@code ratelimit:<key>:<minute index>}) for
     * this minute and the next, so a minute boundary between here and the requests does not matter.
     */
    void setMinuteCounter(String key, long count) {
        long minute = System.currentTimeMillis() / 1000 / 60;
        for (long index = minute; index <= minute + 1; index++) {
            redis.opsForValue().set("ratelimit:" + key + ":" + index, String.valueOf(count), Duration.ofMinutes(3));
        }
    }

    String guestCode(String phone) throws Exception {
        return requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
    }

    Map<String, Object> guestBody(String name, String challengeId, String code, String typeId, int quantity) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("challengeId", challengeId);
        body.put("code", code);
        body.put("items", List.of(Map.of("ticketTypeId", typeId, "quantity", quantity)));
        return body;
    }

    String guestPath(Live live) {
        return "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders";
    }

    /** Asks for a code to the phone and places the order with it. */
    Call guest(Live live, String phone, String name, String typeId, int quantity) throws Exception {
        String challenge = guestCode(phone);
        return call(
                from(post(guestPath(live)), ip), guestBody(name, challenge, lastCode(phone), typeId, quantity), null);
    }

    MockHttpServletRequestBuilder withKey(MockHttpServletRequestBuilder request, String key) {
        return from(request.header("X-Order-Key", key), ip);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void aPersonWithoutAnAccountBuysWithAPhoneCodeAndTheOrderIsKeptAgainstTheNumber() throws Exception {
        Live live = live("Guest Night", false, List.of(type("Open door", "FREE", 0, 5)));
        String open = typeId(live, "Open door");
        String phone = newPhone();

        // A wrong code is refused and does not lose the right one.
        String challenge = guestCode(phone);
        Call wrong =
                call(from(post(guestPath(live)), ip), guestBody("Abebe Kebede", challenge, "000000", open, 2), null);
        assertThat(wrong.status()).isEqualTo(401);
        assertThat(bucket(live, "sold", open)).isZero();

        // An order that cannot be placed does not use the code up (only 5 tickets; 6 asked).
        Call tooMany = call(
                from(post(guestPath(live)), ip), guestBody("Abebe Kebede", challenge, lastCode(phone), open, 6), null);
        assertThat(tooMany.status()).isEqualTo(409);

        // The right code places the order: confirmed at once (it is free), kept against the number.
        Call placed = call(
                from(post(guestPath(live)), ip), guestBody("Abebe Kebede", challenge, lastCode(phone), open, 2), null);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        String key = placed.text("accessKey");
        assertThat(key).hasSizeGreaterThanOrEqualTo(40);
        JsonNode order = placed.body().get("order");
        assertThat(order.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(order.get("paymentStatus").asString()).isEqualTo("NOT_REQUIRED");
        assertThat(order.get("event").get("title").asString()).isEqualTo("Guest Night");
        String id = order.get("id").asString();
        assertThat(bucket(live, "sold", open)).isEqualTo(2);
        assertThat(count(
                        "SELECT count(*) FROM commerce.orders WHERE id = ?::uuid AND buyer_user_id IS NULL"
                                + " AND buyer_phone_e164 = ? AND buyer_name = 'Abebe Kebede' AND customer_id IS NOT NULL",
                        id,
                        phone))
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM events.guest_orders WHERE order_id = ?::uuid AND phone_e164 = ?"
                                + " AND claimed_at IS NULL AND access_hash IS NOT NULL AND access_hash <> ?",
                        id,
                        phone,
                        key))
                .as("only a hash of the key is kept")
                .isEqualTo(1);
        // The business has a client record of the number, not tied to any account.
        assertThat(count(
                        "SELECT count(*) FROM crm.customers WHERE org_id = ?::uuid AND phone_e164 = ?"
                                + " AND user_id IS NULL AND source = 'EVENT_ORDER'",
                        live.salon().id().toString(),
                        phone))
                .isEqualTo(1);

        // The code was used once: it cannot buy again. An expired code, and codes asked for another purpose, do not
        // buy.
        assertThat(call(
                                from(post(guestPath(live)), ip),
                                guestBody("Abebe Kebede", challenge, lastCode(phone), open, 1),
                                null)
                        .status())
                .isEqualTo(401);
        String late = guestCode(phone);
        String lateCode = lastCode(phone);
        system.execute(
                "UPDATE iam.auth_challenges SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", late);
        assertThat(call(from(post(guestPath(live)), ip), guestBody("Abebe Kebede", late, lateCode, open, 1), null)
                        .status())
                .isEqualTo(401);
        String signIn = requestCode(phone, "SIGN_IN", null, "WEB_MARKETPLACE");
        assertThat(call(
                                from(post(guestPath(live)), ip),
                                guestBody("Abebe Kebede", signIn, lastCode(phone), open, 1),
                                null)
                        .status())
                .as("a sign-in code does not buy tickets")
                .isEqualTo(401);
        assertThat(bucket(live, "sold", open)).isEqualTo(2);

        // The key opens the order; a wrong key, another order's key and no order do not.
        Call seen = call(withKey(get("/v1/public/event-orders/" + id), key), null, null);
        assertThat(seen.status()).isEqualTo(200);
        assertThat(seen.text("number")).isNotBlank();
        assertThat(call(withKey(get("/v1/public/event-orders/" + id), "not-the-key"), null, null)
                        .status())
                .isEqualTo(404);
        assertThat(call(withKey(get("/v1/public/event-orders/" + UUID.randomUUID()), key), null, null)
                        .status())
                .isEqualTo(404);
        // Nothing of it shows in anyone's account yet, and the signed-in routes do not take the key.
        Person other = newPerson();
        assertThat(call(get("/v1/me/event-orders/" + id), null, other.token()).status())
                .isEqualTo(404);
        assertThat(call(get("/v1/me/event-orders"), null, other.token()).body().get("items"))
                .isEmpty();

        // What is not allowed: no name, a name only of spaces, a code that is not digits.
        Map<String, Object> noName = guestBody("", guestCode(newPhone()), "123456", open, 1);
        assertThat(callInvalid(from(post(guestPath(live)), ip), noName, null).status())
                .isEqualTo(400);
        Map<String, Object> blank = guestBody("   ", guestCode(newPhone()), "123456", open, 1);
        assertThat(call(from(post(guestPath(live)), ip), blank, null).status()).isEqualTo(400);
        Map<String, Object> badCode = guestBody("Abebe", UUID.randomUUID().toString(), "abc", open, 1);
        assertThat(callInvalid(from(post(guestPath(live)), ip), badCode, null).status())
                .isEqualTo(400);
        // A person already signed in may still ask for the same codes, but a guest code needs no account.
        assertThat(callInvalid(
                                post("/v1/auth/otp/request"),
                                Map.of(
                                        "email",
                                        "a@example.com",
                                        "purpose",
                                        "GUEST_CHECKOUT",
                                        "clientApp",
                                        "WEB_MARKETPLACE"),
                                null)
                        .status())
                .as("guest tickets are bought with a phone number")
                .isEqualTo(400);
    }

    @Test
    void aGuestPaysThroughTheProviderOrLetsTheOrderGo() throws Exception {
        Live live = live("Guest Paid Night", true, List.of(type("Regular", "PAID", 50_000, 6)));
        String regular = typeId(live, "Regular");
        String phone = newPhone();

        Call placed = guest(live, phone, "Tigist Alemu", regular, 2);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        String key = placed.text("accessKey");
        JsonNode order = placed.body().get("order");
        String id = order.get("id").asString();
        long total = order.get("totalMinor").asLong();
        assertThat(order.get("status").asString()).isEqualTo("PENDING_PAYMENT");
        assertThat(order.get("payment").get("dueNowMinor").asLong()).isEqualTo(total);
        assertThat(bucket(live, "reserved", regular)).isEqualTo(2);

        // Only the key pays it: the provider's page is for exactly what is due, and asking again reopens it.
        assertThat(call(withKey(post("/v1/public/event-orders/" + id + "/payment"), "wrong"), Map.of(), null)
                        .status())
                .isEqualTo(404);
        Call started =
                call(withKey(post("/v1/public/event-orders/" + id + "/payment"), key), Map.of("language", "en"), null);
        assertThat(started.status()).as(String.valueOf(started.body())).isEqualTo(200);
        assertThat(started.text("redirectUrl")).startsWith(arifpay.url() + "/pay/");
        assertThat(started.body().get("amountMinor").asLong()).isEqualTo(total);
        String nonce = started.text("attemptId");
        assertThat(call(withKey(post("/v1/public/event-orders/" + id + "/payment"), key), Map.of(), null)
                        .text("attemptId"))
                .isEqualTo(nonce);

        assertThat(call(withKey(post("/v1/public/event-orders/" + id + "/payment/check"), key), null, null)
                        .text("status"))
                .isEqualTo("PENDING_PAYMENT");
        arifpay.pay(nonce);
        JsonNode paid = call(withKey(post("/v1/public/event-orders/" + id + "/payment/check"), key), null, null)
                .body();
        assertThat(paid.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(paid.get("paymentStatus").asString()).isEqualTo("PAID");
        assertThat(bucket(live, "sold", regular)).isEqualTo(2);
        assertThat(bucket(live, "reserved", regular)).isZero();
        // Paid: it cannot be paid again or let go here.
        assertThat(call(withKey(post("/v1/public/event-orders/" + id + "/payment"), key), Map.of(), null)
                        .status())
                .isEqualTo(409);
        assertThat(call(withKey(post("/v1/public/event-orders/" + id + "/cancel"), key), null, null)
                        .status())
                .isEqualTo(409);

        // A guest who does not pay lets the order go: the tickets are back on sale at once.
        Call second = guest(live, newPhone(), "Dawit Haile", regular, 3);
        String secondId = second.body().get("order").get("id").asString();
        assertThat(bucket(live, "reserved", regular)).isEqualTo(3);
        Call closed = call(
                withKey(post("/v1/public/event-orders/" + secondId + "/cancel"), second.text("accessKey")), null, null);
        assertThat(closed.text("status")).isEqualTo("CANCELLED");
        assertThat(bucket(live, "reserved", regular)).isZero();

        // And one that is forgotten is let go by the sweep.
        Call third = guest(live, newPhone(), "Sara Bekele", regular, 1);
        String thirdId = third.body().get("order").get("id").asString();
        system.execute(
                "UPDATE commerce.orders SET expires_at = now() - interval '1 minute' WHERE id = ?::uuid", thirdId);
        sweeps.expireUnpaid(Instant.now());
        assertThat(call(withKey(get("/v1/public/event-orders/" + thirdId), third.text("accessKey")), null, null)
                        .text("status"))
                .isEqualTo("EXPIRED");
        assertThat(bucket(live, "reserved", regular)).isZero();
    }

    @org.springframework.beans.factory.annotation.Autowired
    CheckoutSweeps sweeps;

    @Test
    void aPersonClaimsTheGuestOrdersOfTheirNumberAfterSigningInAndNoOtherOrders() throws Exception {
        Live live =
                live("Claim Night", true, List.of(type("Regular", "PAID", 50_000, 10), type("Free", "FREE", 0, 10)));
        String regular = typeId(live, "Regular");
        String free = typeId(live, "Free");
        String phone = newPhone();
        String elsewhere = newPhone();

        // Two guest orders with one number (one free, one waiting for payment), and one with another number.
        Call freeOrder = guest(live, phone, "Hana Tadesse", free, 1);
        Call paidOrder = guest(live, phone, "Hana Tadesse", regular, 2);
        Call strangers = guest(live, elsewhere, "Someone Else", free, 1);
        assertThat(freeOrder.status()).isEqualTo(201);
        assertThat(paidOrder.status()).isEqualTo(201);
        assertThat(strangers.status()).isEqualTo(201);
        String freeId = freeOrder.body().get("order").get("id").asString();
        String paidId = paidOrder.body().get("order").get("id").asString();
        String strangerId = strangers.body().get("order").get("id").asString();

        // Claiming needs sign-in, both to ask for the code and to use it.
        assertThat(call(
                                post("/v1/auth/otp/request"),
                                Map.of("phone", phone, "purpose", "CLAIM_GUEST_ORDERS", "clientApp", "WEB_MARKETPLACE"),
                                null)
                        .status())
                .isEqualTo(401);
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", UUID.randomUUID().toString(), "code", "123456"),
                                null)
                        .status())
                .isEqualTo(401);

        // The person signs in (here with the same number, though any number works) and proves the number again.
        Person hana = new Person(phone, signInWithOtp(phone).text("accessToken"));
        assertThat(call(get("/v1/me/event-orders"), null, hana.token()).body().get("items"))
                .isEmpty();
        String challenge = requestCode(phone, "CLAIM_GUEST_ORDERS", hana.token(), "WEB_MARKETPLACE");
        // A wrong code claims nothing.
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", challenge, "code", "000000"),
                                hana.token())
                        .status())
                .isEqualTo(401);
        assertThat(count("SELECT count(*) FROM events.guest_orders WHERE phone_e164 = ? AND claimed_at IS NULL", phone))
                .isEqualTo(2);
        Call claimed = call(
                post("/v1/me/event-orders/claim"),
                Map.of("challengeId", challenge, "code", lastCode(phone)),
                hana.token());
        assertThat(claimed.status()).as(String.valueOf(claimed.body())).isEqualTo(200);
        assertThat(claimed.body().get("claimed").asInt()).isEqualTo(2);
        assertThat(claimed.body().get("orders")).hasSize(2);

        // They are the person's now, and only those two. The guest keys stop working.
        JsonNode mine =
                call(get("/v1/me/event-orders"), null, hana.token()).body().get("items");
        assertThat(mine).hasSize(2);
        assertThat(count(
                        "SELECT count(*) FROM commerce.orders WHERE id IN (?::uuid, ?::uuid) AND buyer_user_id ="
                                + " (SELECT id FROM iam.users WHERE phone_e164 = ?)",
                        freeId,
                        paidId,
                        phone))
                .isEqualTo(2);
        assertThat(count(
                        "SELECT count(*) FROM crm.customers WHERE org_id = ?::uuid AND phone_e164 = ? AND user_id ="
                                + " (SELECT id FROM iam.users WHERE phone_e164 = ?)",
                        live.salon().id().toString(),
                        phone,
                        phone))
                .as("the business's client record of the number is the person's now")
                .isEqualTo(1);
        assertThat(call(withKey(get("/v1/public/event-orders/" + freeId), freeOrder.text("accessKey")), null, null)
                        .status())
                .isEqualTo(404);
        assertThat(call(withKey(get("/v1/public/event-orders/" + strangerId), strangers.text("accessKey")), null, null)
                        .status())
                .as("the other number's order is still a guest order")
                .isEqualTo(200);
        assertThat(count(
                        "SELECT count(*) FROM events.guest_orders WHERE order_id = ?::uuid AND claimed_at IS NULL",
                        strangerId))
                .isEqualTo(1);

        // The claimed order that waited for payment is paid from the account.
        Call started = call(post("/v1/me/event-orders/" + paidId + "/payment"), Map.of(), hana.token());
        assertThat(started.status()).as(String.valueOf(started.body())).isEqualTo(200);
        arifpay.pay(started.text("attemptId"));
        assertThat(call(post("/v1/me/event-orders/" + paidId + "/payment/check"), null, hana.token())
                        .text("status"))
                .isEqualTo("CONFIRMED");

        // Asking again claims nothing more.
        String again = requestCode(phone, "CLAIM_GUEST_ORDERS", hana.token(), "WEB_MARKETPLACE");
        Call none = call(
                post("/v1/me/event-orders/claim"), Map.of("challengeId", again, "code", lastCode(phone)), hana.token());
        assertThat(none.body().get("claimed").asInt()).isZero();
    }

    @Test
    void anotherPersonCannotClaimAnOrderOfANumberTheyDoNotHold() throws Exception {
        Live live = live("Not Yours Night", false, List.of(type("Open door", "FREE", 0, 10)));
        String open = typeId(live, "Open door");
        String phone = newPhone();
        String orderId = guest(live, phone, "Rightful Owner", open, 1)
                .body()
                .get("order")
                .get("id")
                .asString();

        Person owner = new Person(phone, signInWithOtp(phone).text("accessToken"));
        Person thief = newPerson();

        // Their own number has no guest orders: nothing is claimed, and the order of the other number stays put.
        String own = requestCode(thief.phone(), "CLAIM_GUEST_ORDERS", thief.token(), "WEB_MARKETPLACE");
        Call nothing = call(
                post("/v1/me/event-orders/claim"),
                Map.of("challengeId", own, "code", lastCode(thief.phone())),
                thief.token());
        assertThat(nothing.status()).isEqualTo(200);
        assertThat(nothing.body().get("claimed").asInt()).isZero();

        // The owner's code, sent to the owner's phone, is no use to someone else; and it is spent by the attempt.
        String challenge = requestCode(phone, "CLAIM_GUEST_ORDERS", owner.token(), "WEB_MARKETPLACE");
        String code = lastCode(phone);
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", challenge, "code", code),
                                thief.token())
                        .status())
                .isEqualTo(401);
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", challenge, "code", code),
                                owner.token())
                        .status())
                .isEqualTo(401);
        // Codes asked for other purposes do not claim either (a sign-in code, a guest-checkout code).
        String signIn = requestCode(phone, "SIGN_IN", null, "WEB_MARKETPLACE");
        assertThat(call(
                                post("/v1/me/event-orders/claim"),
                                Map.of("challengeId", signIn, "code", lastCode(phone)),
                                owner.token())
                        .status())
                .isEqualTo(401);
        assertThat(count(
                        "SELECT count(*) FROM events.guest_orders WHERE order_id = ?::uuid AND claimed_at IS NULL",
                        orderId))
                .isEqualTo(1);
        assertThat(call(get("/v1/me/event-orders"), null, thief.token()).body().get("items"))
                .isEmpty();

        // The owner, with a code of their own, gets it.
        String fresh = requestCode(phone, "CLAIM_GUEST_ORDERS", owner.token(), "WEB_MARKETPLACE");
        Call mine = call(
                post("/v1/me/event-orders/claim"),
                Map.of("challengeId", fresh, "code", lastCode(phone)),
                owner.token());
        assertThat(mine.body().get("claimed").asInt()).isEqualTo(1);
    }

    @Test
    void codesAndOrdersAreLimitedPerNumberAndPerAddress() throws Exception {
        Live live = live("Limits Night", true, List.of(type("Regular", "PAID", 50_000, 50)));
        String regular = typeId(live, "Regular");

        // A number gets a few codes an hour, whatever they are for.
        String busy = newPhone();
        for (int i = 0; i < 5; i++) {
            guestCode(busy);
        }
        ageChallenges(busy);
        assertThat(call(
                                post("/v1/auth/otp/request"),
                                Map.of("phone", busy, "purpose", "GUEST_CHECKOUT", "clientApp", "WEB_MARKETPLACE"),
                                null)
                        .status())
                .isEqualTo(429);

        // A number holds only a few unpaid orders at once; paying or letting one go makes room.
        String phone = newPhone();
        List<Call> held = new java.util.ArrayList<>();
        for (int i = 0; i < 3; i++) {
            Call c = guest(live, phone, "Many Orders", regular, 1);
            assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(201);
            held.add(c);
        }
        Call fourth = guest(live, phone, "Many Orders", regular, 1);
        assertThat(fourth.status()).isEqualTo(429);
        assertThat(bucket(live, "reserved", regular)).isEqualTo(3);
        call(
                withKey(
                        post("/v1/public/event-orders/"
                                + held.get(0).body().get("order").get("id").asString() + "/cancel"),
                        held.get(0).text("accessKey")),
                null,
                null);
        // The failed try used its code up; a new number of tries is a new code.
        ageChallenges(phone);
        assertThat(guest(live, phone, "Many Orders", regular, 1).status()).isEqualTo(201);

        // An address may place only so many guest orders an hour (and wrong guesses count).
        String address = "203.0.113." + ThreadLocalRandom.current().nextInt(1, 250);
        Map<String, Object> guess = guestBody("Guesser", UUID.randomUUID().toString(), "123456", regular, 1);
        int refused = 0;
        // (45 tries: whichever way an hour boundary falls, one window holds more than 20 of them.)
        for (int i = 0; i < 45; i++) {
            int status = call(from(post(guestPath(live)), address), guess, null).status();
            if (status == 429) refused++;
            else assertThat(status).isEqualTo(401);
        }
        assertThat(refused).as("tries beyond 20 an hour are refused").isGreaterThanOrEqualTo(1);

        // Reading an order with guessed keys is limited per address too: 120 a minute. The window is a fixed
        // clock minute, so the counter is set to just under the limit instead of racing it with 120 real requests
        // (on a slow machine those would be spread over several windows and never trip it).
        String reader = "203.0.113." + ThreadLocalRandom.current().nextInt(1, 250);
        setMinuteCounter("guest-order-key:ip:" + reader, 118);
        UUID nothing = UUID.randomUUID();
        List<Integer> statuses = new java.util.ArrayList<>();
        for (int i = 0; i < 4; i++) {
            statuses.add(call(
                            from(get("/v1/public/event-orders/" + nothing).header("X-Order-Key", "guess" + i), reader),
                            null,
                            null)
                    .status());
        }
        assertThat(statuses)
                .as("the 119th and 120th are answered, the 121st on is refused")
                .containsExactly(404, 404, 429, 429);
    }
}
