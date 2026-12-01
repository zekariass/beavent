package com.beavent.backend.scheduling;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * Plan 5.2: a customer who paid a deposit online asks for money back; the business approves (all or less) or declines
 * with a reason, and the customer is told. Approving gives back what was paid online the way a refund the business starts
 * does (to the finance queue with ArifPay); one request waits at a time; a customer sees only their own.
 */
class RefundRequestApiTests extends PayoutTestSupport {

    private String mine(String appointment) {
        return "/v1/me/appointments/" + appointment + "/refund-request";
    }

    private JsonNode state(String appointment, String token) throws Exception {
        Call c = callInvalid(get(mine(appointment)), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body();
    }

    private Call ask(String appointment, Map<String, Object> body, String token) throws Exception {
        return callInvalid(post(mine(appointment)), body, token);
    }

    private Call decide(Shop shop, String request, Map<String, Object> body, String token) throws Exception {
        return callInvalid(post(shop.salon().path("/refund-requests/" + request + "/decision")), body, token);
    }

    private JsonNode waiting(Shop shop, String token) throws Exception {
        Call c = callInvalid(get(shop.salon().path("/refund-requests")), null, token);
        assertThat(c.status()).as(String.valueOf(c.body())).isEqualTo(200);
        return c.body().get("items");
    }

    @Test
    void aCustomerAsksForADepositBackAndTheBusinessApprovesLessThenDeclinesAnotherRequest() throws Exception {
        Shop shop = shop(true);
        String owner = shop.salon().owner().token();
        Paid paid = payDeposit(shop, 3);
        String appointment = paid.appointmentId();
        long ledgerBefore = ledgerSum();

        // The customer may ask for what was paid online (the deposit, Br 100).
        JsonNode before = state(appointment, paid.token());
        assertThat(before.get("canAsk").asBoolean()).isTrue();
        assertThat(before.get("askableMinor").asLong()).isEqualTo(10_000);
        assertThat(before.hasNonNull("latest")).isFalse();

        assertThat(ask(
                                appointment,
                                Map.of("amountMinor", 20_000, "reason", "OTHER", "message", "Too much"),
                                paid.token())
                        .status())
                .as("more than was paid")
                .isEqualTo(400);
        assertThat(ask(appointment, Map.of("reason", "OTHER", "message", "x"), paid.token())
                        .status())
                .as("a message is needed")
                .isEqualTo(400);
        assertThat(ask(appointment, Map.of("reason", "FRAUD", "message", "Not a reason"), paid.token())
                        .status())
                .isEqualTo(400);
        Call asked = ask(
                appointment,
                Map.of("amountMinor", 8_000, "reason", "SERVICE_PROBLEM", "message", "The stylist was an hour late"),
                paid.token());
        assertThat(asked.status()).as(String.valueOf(asked.body())).isEqualTo(201);
        assertThat(asked.body().get("canAsk").asBoolean())
                .as("one request waits at a time")
                .isFalse();
        assertThat(asked.body().get("latest").get("status").asString()).isEqualTo("PENDING");
        assertThat(asked.body().get("latest").get("requestedMinor").asLong()).isEqualTo(8_000);
        assertThat(ask(appointment, Map.of("reason", "OTHER", "message", "Again please"), paid.token())
                        .status())
                .isEqualTo(409);

        // Another customer does not see it.
        assertThat(callInvalid(get(mine(appointment)), null, newPerson().token())
                        .status())
                .isEqualTo(404);

        // The business sees it, with who asked and how much can still be given back; a cashier does not.
        JsonNode items = waiting(shop, owner);
        assertThat(items.size()).isEqualTo(1);
        JsonNode item = items.get(0);
        assertThat(item.get("customerName").asString()).isNotBlank();
        assertThat(item.get("requestedMinor").asLong()).isEqualTo(8_000);
        assertThat(item.get("askableMinor").asLong()).isEqualTo(10_000);
        assertThat(item.get("message").asString()).isEqualTo("The stylist was an hour late");
        String request = item.get("id").asString();
        assertThat(call(get(shop.salon().path("/refund-requests/waiting")), null, owner)
                        .body()
                        .get("count")
                        .asInt())
                .isEqualTo(1);
        Person cashier = newMember(shop.salon(), "CASHIER");
        assertThat(callInvalid(get(shop.salon().path("/refund-requests")), null, cashier.token())
                        .status())
                .isEqualTo(403);
        assertThat(decide(shop, request, Map.of("decision", "APPROVE"), cashier.token())
                        .status())
                .isEqualTo(403);

        // Approving less than was asked: Br 50 goes back through the finance queue; the customer is told.
        assertThat(decide(shop, request, Map.of("decision", "APPROVE", "amountMinor", 9_000), owner)
                        .status())
                .as("not more than was asked for")
                .isEqualTo(400);
        Call approved = decide(
                shop, request, Map.of("decision", "APPROVE", "amountMinor", 5_000, "note", "For the delay"), owner);
        assertThat(approved.status()).as(String.valueOf(approved.body())).isEqualTo(204);
        assertThat(system.fetchValue(
                        "select count(*) from payments.refunds where org_id = ?::uuid and status = 'APPROVED' "
                                + "and method = 'MANUAL_BANK_TRANSFER' and reason = 'CUSTOMER_REQUEST' and amount_minor = 5000",
                        shop.salon().id()))
                .isEqualTo(1L);
        assertThat(system.fetchValue(
                        "select count(*) from platform.outbox where event_type = 'refund_request.decided' and org_id = ?::uuid",
                        shop.salon().id()))
                .isEqualTo(1L);
        assertThat(ledgerSum()).isEqualTo(ledgerBefore);
        assertThat(ledgerSum()).isZero();
        assertThat(decide(shop, request, Map.of("decision", "APPROVE"), owner).status())
                .as("answered once")
                .isEqualTo(409);
        assertThat(waiting(shop, owner).size()).isZero();

        // The customer sees the answer and may ask for the rest (Br 50 is left).
        JsonNode answered = state(appointment, paid.token());
        assertThat(answered.get("latest").get("status").asString()).isEqualTo("APPROVED");
        assertThat(answered.get("latest").get("approvedMinor").asLong()).isEqualTo(5_000);
        assertThat(answered.get("latest").get("decisionNote").asString()).isEqualTo("For the delay");
        assertThat(answered.get("canAsk").asBoolean()).isTrue();
        assertThat(answered.get("askableMinor").asLong()).isEqualTo(5_000);

        // A second request, declined: a reason is needed and the customer is told it.
        String second = ask(
                        appointment, Map.of("reason", "CHANGED_PLANS", "message", "I changed my mind"), paid.token())
                .body()
                .get("latest")
                .get("id")
                .asString();
        assertThat(decide(shop, second, Map.of("decision", "DECLINE"), owner).status())
                .as("a reason is needed")
                .isEqualTo(400);
        assertThat(decide(shop, second, Map.of("decision", "DECLINE", "note", "The booking was kept"), owner)
                        .status())
                .isEqualTo(204);
        JsonNode declined = state(appointment, paid.token());
        assertThat(declined.get("latest").get("status").asString()).isEqualTo("DECLINED");
        assertThat(declined.get("latest").get("decisionNote").asString()).isEqualTo("The booking was kept");
        assertThat(system.fetchValue(
                        "select count(*) from payments.refunds where org_id = ?::uuid",
                        shop.salon().id()))
                .as("declining gives nothing back")
                .isEqualTo(1L);

        // A third request is taken back while it waits.
        assertThat(ask(appointment, Map.of("reason", "OTHER", "message", "Never mind soon"), paid.token())
                        .status())
                .isEqualTo(201);
        assertThat(callInvalid(delete(mine(appointment)), null, paid.token()).status())
                .isEqualTo(204);
        assertThat(state(appointment, paid.token()).get("latest").get("status").asString())
                .isEqualTo("WITHDRAWN");
        assertThat(callInvalid(delete(mine(appointment)), null, paid.token()).status())
                .as("nothing waits")
                .isEqualTo(404);
    }

    @Test
    void aBookingThatWasNeverPaidOnlineOrWasCancelledCannotAskForARefund() throws Exception {
        Shop shop = shop(true);
        // Nothing was paid online: a booking with no deposit paid (unpaid, held).
        Paid unpaid = bookUnpaid(shop, 3);
        JsonNode none = state(unpaid.appointmentId(), unpaid.token());
        assertThat(none.get("canAsk").asBoolean()).isFalse();
        assertThat(none.get("askableMinor").asLong()).isZero();
        assertThat(ask(unpaid.appointmentId(), Map.of("reason", "OTHER", "message", "Nothing was paid"), unpaid.token())
                        .status())
                .isEqualTo(409);

        // A cancelled booking is settled by its terms, not by a request.
        Paid paid = payDeposit(shop, 4);
        Call cancelled =
                callInvalid(post("/v1/me/appointments/" + paid.appointmentId() + "/cancel"), Map.of(), paid.token());
        assertThat(cancelled.status()).as(String.valueOf(cancelled.body())).isEqualTo(200);
        assertThat(state(paid.appointmentId(), paid.token()).get("canAsk").asBoolean())
                .isFalse();
        assertThat(ask(paid.appointmentId(), Map.of("reason", "OTHER", "message", "After cancelling"), paid.token())
                        .status())
                .isEqualTo(409);
    }
}
