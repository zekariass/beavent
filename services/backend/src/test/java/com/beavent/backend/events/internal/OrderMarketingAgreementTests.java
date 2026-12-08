package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.TestAddresses;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * The optional "send me news and offers" box at checkout (plan 8.5): ticking it records the buyer's agreement with the
 * time, the source and the wording shown; leaving it unticked, or out, records nothing.
 */
class OrderMarketingAgreementTests extends EventSalesTestSupport {

    final String ip = TestAddresses.next();

    Map<String, Object> withAgreement(Map<String, Object> order, boolean agreed) {
        Map<String, Object> body = new HashMap<>(order);
        body.put(
                "marketingAgreement",
                Map.of("agreed", agreed, "wording", "Send me news and offers from the organizer"));
        return body;
    }

    int consents(String orgId, String phone) {
        return count(
                "SELECT count(*) FROM crm.customer_consents k JOIN crm.customers c ON c.id = k.customer_id"
                        + " WHERE c.org_id = ?::uuid AND c.phone_e164 = ?",
                orgId,
                phone);
    }

    @Test
    void aTickedBoxRecordsTheBuyersAgreementAndAnUntickedOrMissingBoxRecordsNothing() throws Exception {
        Live live = live("Agreement Night", false, List.of(type("Open door", "FREE", 0, 20)));
        String open = typeId(live, "Open door");
        String org = live.salon().id().toString();

        // Signed in, ticked: text-message agreement on the phone number, with where and what was shown.
        var ana = newPerson();
        Call ticked = call(post("/v1/me/event-orders"), withAgreement(order(live, open, 1), true), ana.token());
        assertThat(ticked.status()).as(String.valueOf(ticked.body())).isEqualTo(201);
        assertThat(count(
                        "SELECT count(*) FROM crm.customer_consents k JOIN crm.customers c ON c.id = k.customer_id"
                                + " WHERE c.org_id = ?::uuid AND c.phone_e164 = ? AND k.purpose = 'MARKETING_SMS'"
                                + " AND k.granted AND k.source = 'CHECKOUT'"
                                + " AND k.evidence->>'surface' = 'event_checkout'"
                                + " AND k.evidence->>'wording' = 'Send me news and offers from the organizer'"
                                + " AND k.evidence->>'orderId' = ?",
                        org,
                        ana.phone(),
                        ticked.text("id")))
                .isEqualTo(1);
        assertThat(count(
                        "SELECT count(*) FROM crm.customer_consents k JOIN crm.customers c ON c.id = k.customer_id"
                                + " WHERE c.org_id = ?::uuid AND c.phone_e164 = ? AND k.purpose = 'MARKETING_EMAIL'",
                        org,
                        ana.phone()))
                .as("no email address was given")
                .isZero();

        // Signed in, unticked or left out: nothing is recorded.
        var ben = newPerson();
        assertThat(call(post("/v1/me/event-orders"), withAgreement(order(live, open, 1), false), ben.token())
                        .status())
                .isEqualTo(201);
        var cy = newPerson();
        assertThat(place(live, open, 1, cy.token()).status()).isEqualTo(201);
        assertThat(consents(org, ben.phone())).isZero();
        assertThat(consents(org, cy.phone())).isZero();
    }

    @Test
    void aGuestCanTickTheBoxToo() throws Exception {
        Live live = live("Guest Agreement Night", false, List.of(type("Open door", "FREE", 0, 20)));
        String open = typeId(live, "Open door");
        String org = live.salon().id().toString();
        String phone = newPhone();
        String challenge = requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Abebe Kebede");
        body.put("challengeId", challenge);
        body.put("code", lastCode(phone));
        body.put("items", List.of(Map.of("ticketTypeId", open, "quantity", 1)));
        body.put("marketingAgreement", Map.of("agreed", true));
        Call placed = call(
                post("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders")
                        .with(r -> {
                            r.setRemoteAddr(ip);
                            return r;
                        }),
                body,
                null);
        assertThat(placed.status()).as(String.valueOf(placed.body())).isEqualTo(201);
        assertThat(consents(org, phone)).isEqualTo(1);
    }
}
