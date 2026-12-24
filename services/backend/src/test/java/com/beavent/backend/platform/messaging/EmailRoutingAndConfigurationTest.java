package com.beavent.backend.platform.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.beavent.backend.platform.EmailGateway;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** Which provider carries what, and the start-up checks. */
class EmailRoutingAndConfigurationTest {

    static class Recorder implements EmailGateway {
        final List<Email> sent = new ArrayList<>();

        @Override
        public String send(Email email) {
            sent.add(email);
            return "id";
        }
    }

    static EmailProperties props(String provider, String marketing, String token, String from, String url) {
        return new EmailProperties(
                provider,
                marketing,
                from,
                "Beavent",
                "",
                new EmailProperties.ZeptoMail(url, token, "", Duration.ofSeconds(5), Duration.ofHours(24)));
    }

    @Test
    void campaignEmailGoesToTheMarketingProviderAndNeverToTheTransactionalOne() {
        var transactional = new Recorder();
        var marketing = new Recorder();
        var router = new RoutingEmailGateway(transactional, marketing, address -> false);

        router.send(EmailGateway.Email.marketing("a@example.com", "Sale", "Buy", null, null));
        router.send(EmailGateway.Email.transactional("a@example.com", "Code", "123", null, null));

        assertThat(marketing.sent).extracting(EmailGateway.Email::subject).containsExactly("Sale");
        assertThat(transactional.sent).extracting(EmailGateway.Email::subject).containsExactly("Code");
    }

    @Test
    void withNoMarketingProviderACampaignFailsAtOnceAndNothingIsSent() {
        var transactional = new Recorder();
        var router = new RoutingEmailGateway(transactional, new DisabledEmailGateway(), address -> false);
        assertThatThrownBy(() -> router.send(EmailGateway.Email.marketing("a@example.com", "Sale", "Buy", null, null)))
                .isInstanceOf(EmailGateway.UndeliverableException.class);
        assertThat(transactional.sent).isEmpty();
    }

    @Test
    void transactionalEmailToAnAddressThatBouncedIsNotSent() {
        var transactional = new Recorder();
        var router = new RoutingEmailGateway(transactional, new Recorder(), "gone@example.com"::equals);
        assertThatThrownBy(
                        () -> router.send(EmailGateway.Email.transactional("gone@example.com", "Hi", "x", null, null)))
                .isInstanceOfSatisfying(
                        EmailGateway.UndeliverableException.class,
                        e -> assertThat(e.addressProblem()).isTrue());
        router.send(EmailGateway.Email.transactional("fine@example.com", "Hi", "x", null, null));
        assertThat(transactional.sent).hasSize(1);
    }

    @Test
    void zeptomailNeedsItsTokenAndASender() {
        var log = new LoggingEmailGateway();
        var json = JsonMapper.builder().build();
        String url = "https://api.zeptomail.com/v1.1/email";
        assertThatThrownBy(() -> EmailConfiguration.transactional(
                        props("zeptomail", "disabled", "", "a@b.example", url), log, json))
                .hasMessageContaining("ZEPTOMAIL_TOKEN");
        assertThatThrownBy(() ->
                        EmailConfiguration.transactional(props("zeptomail", "disabled", "tok", "", url), log, json))
                .hasMessageContaining("EMAIL_FROM_ADDRESS");
        assertThatThrownBy(() -> EmailConfiguration.transactional(
                        props("zeptomail", "disabled", "tok", "not-an-address", url), log, json))
                .hasMessageContaining("EMAIL_FROM_ADDRESS");
        assertThatThrownBy(() -> EmailConfiguration.transactional(
                        props("zeptomail", "disabled", "tok", "a@b.example", "http://x.example"), log, json))
                .hasMessageContaining("https");
        assertThat(EmailConfiguration.transactional(
                        props("zeptomail", "disabled", "tok", "a@b.example", url), log, json))
                .isInstanceOf(ZeptoMailEmailGateway.class);
        assertThat(EmailConfiguration.transactional(props("log", "disabled", "", "", url), log, json))
                .isSameAs(log);
        assertThatThrownBy(
                        () -> EmailConfiguration.transactional(props("sendgrid", "disabled", "", "", url), log, json))
                .hasMessageContaining("zeptomail or log");
    }

    @Test
    void zeptomailCanNeverBeTheMarketingProvider() {
        var log = new LoggingEmailGateway();
        assertThatThrownBy(() -> EmailConfiguration.marketing(
                        props("zeptomail", "zeptomail", "tok", "a@b.example", "https://x"), log))
                .hasMessageContaining("transactional");
        assertThatThrownBy(() -> EmailConfiguration.marketing(props("log", "smtp", "", "", "https://x"), log))
                .hasMessageContaining("disabled or log");
        assertThat(EmailConfiguration.marketing(props("log", "disabled", "", "", "https://x"), log))
                .isInstanceOf(DisabledEmailGateway.class);
        assertThat(EmailConfiguration.marketing(props("log", "log", "", "", "https://x"), log))
                .isSameAs(log);
    }
}
