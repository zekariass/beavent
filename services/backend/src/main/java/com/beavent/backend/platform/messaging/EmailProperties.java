package com.beavent.backend.platform.messaging;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Email settings ({@code beavent.email.*}; docs/ops/configuration.md).
 *
 * @param provider transactional email: {@code zeptomail} (staging, production) or {@code log} (local development)
 * @param marketingProvider campaign email: {@code disabled} (default) or {@code log}. Never {@code zeptomail}:
 *     ZeptoMail may only carry transactional mail
 * @param fromAddress the sender address on the verified ZeptoMail domain
 * @param fromName the sender name
 * @param replyTo where replies go (the support address), or empty
 */
@ConfigurationProperties(prefix = "beavent.email")
public record EmailProperties(
        String provider,
        @DefaultValue("disabled") String marketingProvider,
        @DefaultValue("") String fromAddress,
        @DefaultValue("Beavent") String fromName,
        @DefaultValue("") String replyTo,
        @DefaultValue ZeptoMail zeptomail) {

    /**
     * @param apiUrl the send endpoint of the account's region (api.zeptomail.com, .eu, .in, .com.au, .jp, .sa, .ca,
     *     .com.cn)
     * @param token the "Send Mail token" of the ZeptoMail mail agent, without the {@code Zoho-enczapikey} prefix
     * @param webhookSecret the agent's webhook "Authentication Key"; the bounce webhook is off while it is empty
     * @param webhookTolerance how far a webhook's timestamp may be from now
     */
    public record ZeptoMail(
            @DefaultValue("https://api.zeptomail.com/v1.1/email")
            String apiUrl,

            @DefaultValue("") String token,
            @DefaultValue("") String webhookSecret,
            @DefaultValue("15s") Duration timeout,
            @DefaultValue("24h") Duration webhookTolerance) {}
}
