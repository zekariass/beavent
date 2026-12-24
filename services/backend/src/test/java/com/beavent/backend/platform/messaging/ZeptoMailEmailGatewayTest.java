package com.beavent.backend.platform.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.beavent.backend.platform.EmailGateway;
import com.beavent.backend.platform.EmailLayout;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The ZeptoMail adapter against a fake of its API: request shape, errors, and what must never be in a log. */
class ZeptoMailEmailGatewayTest {

    static final String TOKEN = "wSsVR60-secret-send-mail-token-123";

    final JsonMapper json = JsonMapper.builder().build();
    FakeHttpService zepto;
    ListAppender<ILoggingEvent> logs;

    @BeforeEach
    void start() {
        zepto = new FakeHttpService();
        logs = new ListAppender<>();
        logs.start();
        ((Logger) LoggerFactory.getLogger(ZeptoMailEmailGateway.class)).addAppender(logs);
    }

    @AfterEach
    void stop() {
        ((Logger) LoggerFactory.getLogger(ZeptoMailEmailGateway.class)).detachAppender(logs);
        zepto.close();
    }

    EmailProperties props(String replyTo) {
        return new EmailProperties(
                "zeptomail",
                "disabled",
                "no-reply@beavent.example",
                "Beavent",
                replyTo,
                new EmailProperties.ZeptoMail(
                        zepto.url("/v1.1/email"), TOKEN, "", Duration.ofSeconds(5), Duration.ofHours(24)));
    }

    ZeptoMailEmailGateway gateway(String replyTo) {
        return new ZeptoMailEmailGateway(json, props(replyTo));
    }

    EmailGateway.Email email() {
        return EmailGateway.Email.transactional(
                "abebe@example.com",
                "Your Beavent code",
                "Your Beavent code is 123456.",
                EmailLayout.html("en", "Your Beavent code", "Your Beavent code is 123456.", "123456", null),
                "delivery-1");
    }

    @Test
    void sendsOneAuthenticatedJsonRequestWithBothBodiesAndTheReference() throws Exception {
        zepto.handler = r -> FakeHttpService.Answer.of(
                201, "{\"data\":[{\"code\":\"EM_104\"}],\"message\":\"OK\",\"request_id\":\"req-77\"}");

        String id = gateway("support@beavent.example").send(email());

        assertThat(id).isEqualTo("req-77");
        assertThat(zepto.requests).hasSize(1);
        var request = zepto.requests.get(0);
        assertThat(request.method()).isEqualTo("POST");
        assertThat(request.path()).isEqualTo("/v1.1/email");
        assertThat(request.headers().get("Authorization")).isEqualTo("Zoho-enczapikey " + TOKEN);
        assertThat(request.headers().get("Content-Type")).startsWith("application/json");
        JsonNode body = json.readTree(request.body());
        assertThat(body.path("from").path("address").asString()).isEqualTo("no-reply@beavent.example");
        assertThat(body.path("from").path("name").asString()).isEqualTo("Beavent");
        assertThat(body.path("to").get(0).path("email_address").path("address").asString())
                .isEqualTo("abebe@example.com");
        assertThat(body.path("reply_to").get(0).path("address").asString()).isEqualTo("support@beavent.example");
        assertThat(body.path("subject").asString()).isEqualTo("Your Beavent code");
        assertThat(body.path("textbody").asString()).isEqualTo("Your Beavent code is 123456.");
        assertThat(body.path("htmlbody").asString()).contains("<!DOCTYPE html>").contains("123456");
        assertThat(body.path("client_reference").asString()).isEqualTo("delivery-1");
        assertThat(body.path("track_opens").asBoolean(true)).isFalse();
        assertThat(body.path("track_clicks").asBoolean(true)).isFalse();
    }

    @Test
    void aTextOnlyEmailHasNoHtmlPartAndNoReplyToWhenNoneIsSet() throws Exception {
        zepto.handler = r -> FakeHttpService.Answer.of(201, "{\"request_id\":\"r\"}");
        gateway("").send(EmailGateway.Email.transactional("a@example.com", "Hi", "Hello", null, null));
        JsonNode body = json.readTree(zepto.requests.get(0).body());
        assertThat(body.has("htmlbody")).isFalse();
        assertThat(body.has("reply_to")).isFalse();
        assertThat(body.has("client_reference")).isFalse();
        assertThat(body.path("textbody").asString()).isEqualTo("Hello");
    }

    @Test
    void tooManyRequestsAndServerErrorsAreRetryable() {
        for (int status : new int[] {429, 500, 502, 503}) {
            zepto.handler = r -> FakeHttpService.Answer.of(status, "{\"error\":{\"code\":\"TM_9999\"}}");
            assertThatThrownBy(() -> gateway("").send(email()))
                    .isInstanceOf(IllegalStateException.class)
                    .isNotInstanceOf(EmailGateway.UndeliverableException.class)
                    .hasMessageContaining(String.valueOf(status));
        }
    }

    @Test
    void anUnreachableProviderIsRetryable() {
        zepto.close();
        assertThatThrownBy(() -> gateway("").send(email()))
                .isInstanceOf(IllegalStateException.class)
                .isNotInstanceOf(EmailGateway.UndeliverableException.class);
    }

    @Test
    void aRecipientAddressTheProviderRefusesIsPermanentAndMarkedAsAnAddressProblem() {
        zepto.handler = r -> FakeHttpService.Answer.of(
                400,
                "{\"error\":{\"code\":\"TM_4001\",\"message\":\"Invalid\",\"details\":[{\"code\":\"SM_113\","
                        + "\"target\":\"to\",\"message\":\"x\"}]},\"request_id\":\"r\"}");
        assertThatThrownBy(() -> gateway("").send(email()))
                .isInstanceOfSatisfying(EmailGateway.UndeliverableException.class, e -> {
                    assertThat(e.addressProblem()).isTrue();
                    assertThat(e.getMessage()).doesNotContain("abebe@example.com");
                });
    }

    @Test
    void theDocumentedErrorShapeIsUnderstoodToo() {
        zepto.handler = r -> FakeHttpService.Answer.of(
                400, "{\"data\":{\"error_code\":\"TM_3201\",\"message\":\"Invalid request\"},\"message\":\"error\"}");
        assertThatThrownBy(() -> gateway("").send(email()))
                .isInstanceOfSatisfying(EmailGateway.UndeliverableException.class, e -> {
                    assertThat(e.addressProblem()).isFalse();
                    assertThat(e.getMessage()).contains("TM_3201");
                });
    }

    @Test
    void anAccountProblemIsRetryableAndLoggedWithoutTheToken() {
        for (String body : new String[] {
            "{\"error\":{\"code\":\"TM_4001\",\"details\":[{\"code\":\"SM_111\",\"target\":\"from\"}]}}",
            "{\"error\":{\"code\":\"TM_4001\",\"details\":[{\"code\":\"SERR_157\"}]}}",
            "{\"error\":{\"code\":\"TM_3601\",\"details\":[{\"code\":\"SMI_115\"}]}}"
        }) {
            zepto.handler = r -> FakeHttpService.Answer.of(400, body);
            assertThatThrownBy(() -> gateway("").send(email()))
                    .isInstanceOf(IllegalStateException.class)
                    .isNotInstanceOf(EmailGateway.UndeliverableException.class)
                    .hasMessageNotContaining(TOKEN);
        }
        zepto.handler = r -> FakeHttpService.Answer.of(401, "{\"error\":{\"code\":\"TM_4001\"}}");
        AtomicReference<Throwable> thrown = new AtomicReference<>();
        try {
            gateway("").send(email());
        } catch (RuntimeException e) {
            thrown.set(e);
        }
        assertThat(thrown.get()).isInstanceOf(IllegalStateException.class);
        assertThat(logs.list).isNotEmpty();
        assertThat(logs.list).noneMatch(e -> e.getFormattedMessage().contains(TOKEN));
        assertThat(String.valueOf(thrown.get().getMessage())).doesNotContain(TOKEN);
    }

    @Test
    void theTokenIsNeverInAnExceptionOrLogEvenWhenTheProviderIsUnreachable() {
        zepto.close();
        AtomicReference<Throwable> thrown = new AtomicReference<>();
        try {
            gateway("").send(email());
        } catch (RuntimeException e) {
            thrown.set(e);
        }
        Throwable t = thrown.get();
        while (t != null) {
            assertThat(String.valueOf(t.getMessage())).doesNotContain(TOKEN);
            t = t.getCause();
        }
        assertThat(logs.list).noneMatch(e -> e.getFormattedMessage().contains(TOKEN));
    }

    @Test
    void marketingEmailIsRefusedAndNeverSent() {
        assertThatThrownBy(() ->
                        gateway("").send(EmailGateway.Email.marketing("a@example.com", "Sale", "Buy", null, null)))
                .isInstanceOf(EmailGateway.UndeliverableException.class)
                .hasMessageContaining("transactional");
        assertThat(zepto.requests).isEmpty();
    }
}
