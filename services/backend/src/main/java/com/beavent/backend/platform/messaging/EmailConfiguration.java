package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.EmailGateway;
import com.beavent.backend.platform.SystemDb;
import org.jooq.DSLContext;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.json.JsonMapper;

/**
 * Email wiring. Two providers, never mixed: transactional mail ({@code beavent.email.provider}) and campaign mail
 * ({@code beavent.email.marketing-provider}). The application stops at start-up on a provider it does not know, on
 * {@code zeptomail} without its token or sender, and on ZeptoMail named as the marketing provider.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(EmailProperties.class)
class EmailConfiguration {

    /** The development provider; only used when a provider setting names {@code log}. */
    @Bean
    LoggingEmailGateway loggingEmailGateway() {
        return new LoggingEmailGateway();
    }

    @Bean
    @Primary
    EmailGateway emailGateway(
            EmailProperties props, LoggingEmailGateway logging, JsonMapper json, @SystemDb DSLContext system) {
        EmailGateway transactional = transactional(props, logging, json);
        EmailGateway marketing = marketing(props, logging);
        return new RoutingEmailGateway(transactional, marketing, new HardBounces(system));
    }

    static EmailGateway transactional(EmailProperties props, EmailGateway logging, JsonMapper json) {
        String provider = props.provider() == null ? "" : props.provider().strip();
        return switch (provider) {
            case "log" -> logging;
            case "zeptomail" -> {
                requireSetting(props.zeptomail().token(), "ZEPTOMAIL_TOKEN");
                requireSetting(props.fromAddress(), "EMAIL_FROM_ADDRESS");
                if (!props.fromAddress().strip().matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) {
                    throw new IllegalStateException("EMAIL_FROM_ADDRESS is not an email address.");
                }
                if (!props.zeptomail().apiUrl().strip().startsWith("https://")) {
                    throw new IllegalStateException("ZEPTOMAIL_API_URL must be an https:// address.");
                }
                yield new ZeptoMailEmailGateway(json, props);
            }
            default ->
                throw new IllegalStateException(
                        "beavent.email.provider (EMAIL_PROVIDER) must be zeptomail or log, not '" + provider + "'.");
        };
    }

    static EmailGateway marketing(EmailProperties props, EmailGateway logging) {
        String provider = props.marketingProvider() == null
                ? ""
                : props.marketingProvider().strip();
        return switch (provider) {
            case "log" -> logging;
            case "disabled", "" -> new DisabledEmailGateway();
            case "zeptomail" ->
                throw new IllegalStateException(
                        "beavent.email.marketing-provider cannot be zeptomail: ZeptoMail is for transactional email"
                                + " only. Use a marketing email service, or leave it disabled.");
            default ->
                throw new IllegalStateException(
                        "beavent.email.marketing-provider (EMAIL_MARKETING_PROVIDER) must be disabled or log, not '"
                                + provider
                                + "'.");
        };
    }

    private static void requireSetting(String value, String variable) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("EMAIL_PROVIDER=zeptomail needs " + variable + " to be set.");
        }
    }
}
