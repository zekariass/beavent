package com.beavent.backend.comms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.beavent.backend.ApiTestSupport;
import com.beavent.backend.platform.SecurityNotices;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.platform.messaging.LoggingEmailGateway;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Email delivery through the Dispatcher: HTML and text parts with the delivery as reference, no retries for an address
 * that does not exist, retries for a provider that is down, and the provider's signed bounce webhook stopping mail to
 * an address.
 */
class EmailDeliveryApiTests extends ApiTestSupport {

    static final String SECRET = com.beavent.backend.IntegrationTest.ZEPTOMAIL_WEBHOOK_SECRET;

    @Autowired
    LoggingEmailGateway email;

    @Autowired
    com.beavent.backend.platform.EmailGateway emailGateway;

    @Autowired
    SecurityNotices notices;

    @Autowired
    @SystemDb
    TransactionTemplate transactions;

    static String address(String domain) {
        return "ed." + UUID.randomUUID().toString().substring(0, 12) + "@" + domain;
    }

    void notice(String address, String language) {
        transactions.executeWithoutResult(s -> notices.toAddress(
                null, address, language, SecurityNotices.Kind.ACCOUNT_RESTORED, Map.of("language", language)));
    }

    /** {@code [status, attempts, error, reference-matches]} of the single delivery to the address, once it settled. */
    Map<String, Object> delivery(String address, String... settled) throws InterruptedException {
        String sql = "SELECT d.id::text AS id, d.status, d.attempts, coalesce(d.error,'') AS error"
                + " FROM comms.deliveries d JOIN comms.notifications n ON n.id = d.notification_id"
                + " WHERE n.recipient_email = ?::citext";
        waitFor(address, () -> {
            var r = system.resultQuery(sql, address).fetchOne();
            return r != null && java.util.List.of(settled).contains(r.get("status", String.class));
        });
        var r = system.resultQuery(sql, address).fetchOne();
        return Map.of(
                "id", r.get("id", String.class),
                "status", r.get("status", String.class),
                "attempts", r.get("attempts", Number.class).intValue(),
                "error", r.get("error", String.class));
    }

    static void waitFor(String what, BooleanSupplier condition) throws InterruptedException {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(60));
        while (!condition.getAsBoolean()) {
            if (Instant.now().isAfter(deadline)) throw new AssertionError("timed out waiting for " + what);
            Thread.sleep(100);
        }
    }

    @Test
    void anEmailIsSentAsHtmlWithATextAlternativeAndTheDeliveryAsReference() throws Exception {
        String to = address("example.com");
        notice(to, "am");
        var d = delivery(to, "SENT");

        var sent = email.lastEmailTo(to);
        assertThat(sent.kind()).isEqualTo(com.beavent.backend.platform.EmailGateway.Kind.TRANSACTIONAL);
        assertThat(sent.html()).contains("<html lang=\"am\">").contains("Noto Sans Ethiopic");
        assertThat(sent.text()).isNotBlank();
        assertThat(sent.reference()).isEqualTo(d.get("id"));
    }

    @Test
    void anAddressThatDoesNotExistIsBouncedAtOnceWithoutRetries() throws Exception {
        String to = address("bounce.test");
        notice(to, "en");
        var d = delivery(to, "BOUNCED", "FAILED");
        assertThat(d.get("status")).isEqualTo("BOUNCED");
        assertThat(d.get("attempts")).isEqualTo(1);
    }

    @Test
    void aProviderThatIsDownIsRetriedLater() throws Exception {
        String to = address("down.test");
        notice(to, "en");
        // The attempt is counted when the delivery is claimed, its error written after the send: wait for both.
        waitFor(
                "a first attempt",
                () -> system.fetchOne(
                                        "SELECT count(*) FROM comms.deliveries d JOIN comms.notifications n ON n.id = d.notification_id"
                                                + " WHERE n.recipient_email = ?::citext AND d.attempts >= 1 AND d.error IS NOT NULL",
                                        to)
                                .get(0, Number.class)
                                .intValue()
                        == 1);
        var d = delivery(to, "QUEUED");
        assertThat(d.get("status")).isEqualTo("QUEUED");
        assertThat((String) d.get("error")).contains("down");
    }

    // --- the bounce webhook ----------------------------------------------------------------------------------------

    static String signature(String body, String key, long ts) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String s = Base64.getEncoder().encodeToString(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        return "ts=" + ts + ";s=" + java.net.URLEncoder.encode(s, StandardCharsets.UTF_8) + ";s-algorithm=HmacSHA256";
    }

    static String bounce(String address, String reference, String event) {
        return "{\"event_name\":[\"" + event + "\"],\"mailagent_key\":\"k\",\"webhook_request_id\":\"w\","
                + "\"event_message\":[{\"email_info\":{\"client_reference\":\"" + reference
                + "\",\"to\":[{\"email_address\":{\"address\":\"" + address + "\",\"name\":\"X\"}}]},"
                + "\"event_data\":[{\"details\":[{\"reason\":\"bad mailbox\"}]}],\"request_id\":\"r\"}]}";
    }

    void hook(String body, String signature, int expected) throws Exception {
        var request = post("/v1/hooks/zeptomail")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body);
        if (signature != null) request.header("producer-signature", signature);
        mvc.perform(request).andExpect(status().is(expected));
    }

    boolean suppressed(String address, String reason) {
        return system.fetchOne(
                                "SELECT count(*) FROM comms.suppressions WHERE channel = 'EMAIL' AND org_id IS NULL"
                                        + " AND reason = ? AND destination_hash = encode(sha256(convert_to(?, 'UTF8')), 'hex')",
                                reason,
                                address.toLowerCase())
                        .get(0, Number.class)
                        .intValue()
                == 1;
    }

    @Test
    void aSignedHardBounceStopsEmailToTheAddressAndMarksTheDelivery() throws Exception {
        String to = address("example.com");
        notice(to, "en");
        var d = delivery(to, "SENT");
        String body = bounce(to.toUpperCase(), (String) d.get("id"), "hardbounce");

        hook(body, signature(body, SECRET, Instant.now().toEpochMilli()), 200);

        assertThat(suppressed(to, "HARD_BOUNCE")).isTrue();
        assertThat(delivery(to, "BOUNCED").get("status")).isEqualTo("BOUNCED");
        var audited = system.fetchOne(
                        "SELECT count(*) FROM platform.audit_log WHERE action = 'email.suppressed'"
                                + " AND actor_kind = 'PROVIDER' AND target_id = ?",
                        com.beavent.backend.platform.Masks.email(to.toLowerCase()))
                .get(0, Number.class)
                .intValue();
        assertThat(audited).isGreaterThanOrEqualTo(1);

        // A later message to that address is refused before it reaches the provider.
        assertThatThrownBy(() -> emailGateway.send(
                        com.beavent.backend.platform.EmailGateway.Email.transactional(to, "Hi", "x", null, null)))
                .isInstanceOf(com.beavent.backend.platform.EmailGateway.UndeliverableException.class);
        assertThat(email.lastEmailTo(to).subject()).isNotEqualTo("Hi");
    }

    @Test
    void aBadOrOldSignatureIsRefusedAndNothingChanges() throws Exception {
        String to = address("example.com");
        String body = bounce(to, UUID.randomUUID().toString(), "hardbounce");
        hook(body, null, 401);
        hook(body, signature(body, "another-key", Instant.now().toEpochMilli()), 401);
        hook(body, signature(body + " ", SECRET, Instant.now().toEpochMilli()), 401);
        hook(
                body,
                signature(body, SECRET, Instant.now().minus(Duration.ofDays(3)).toEpochMilli()),
                401);
        assertThat(suppressed(to, "HARD_BOUNCE")).isFalse();
    }

    @Test
    void aSoftBounceAndAnOpenAreAcknowledgedAndIgnoredAndAComplaintStopsCampaigns() throws Exception {
        String to = address("example.com");
        for (String event : new String[] {"softbounce", "email_open", "delivered"}) {
            String body = bounce(to, UUID.randomUUID().toString(), event);
            hook(body, signature(body, SECRET, Instant.now().toEpochMilli()), 200);
        }
        assertThat(suppressed(to, "HARD_BOUNCE")).isFalse();
        assertThat(suppressed(to, "COMPLAINT")).isFalse();

        String complaint = bounce(to, UUID.randomUUID().toString(), "feedback_loop");
        hook(complaint, signature(complaint, SECRET, Instant.now().toEpochMilli()), 200);
        assertThat(suppressed(to, "COMPLAINT")).isTrue();
        assertThat(suppressed(to, "HARD_BOUNCE")).isFalse();
    }
}
