package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.EmailGateway;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Development provider ({@code log}): writes emails to the log and keeps the last one per address for tests. An
 * address at {@code bounce.test} is refused as undeliverable and one at {@code down.test} fails as if the provider
 * were down. Never use in staging or production (the log would hold sign-in codes).
 */
public class LoggingEmailGateway implements EmailGateway {

    private static final Logger log = LoggerFactory.getLogger(LoggingEmailGateway.class);
    private final Map<String, Email> last = new ConcurrentHashMap<>();

    @Override
    public String send(Email email) {
        // Development and tests: these addresses behave like a mailbox that does not exist and a provider that is down.
        String domain = email.to().substring(email.to().indexOf('@') + 1).toLowerCase(java.util.Locale.ROOT);
        if (domain.equals("bounce.test")) {
            throw new UndeliverableException("The address does not exist (development provider)", true);
        }
        if (domain.equals("down.test")) {
            throw new IllegalStateException("The email provider is down (development provider)");
        }
        last.put(email.to().toLowerCase(java.util.Locale.ROOT), email);
        log.info(
                "[EMAIL {} to {}] {} — {}{}",
                email.kind(),
                email.to(),
                email.subject(),
                email.text(),
                email.html() == null ? "" : " (with HTML)");
        return null;
    }

    /** The body of the most recent email sent to {@code address}, or {@code null}. */
    public String lastMessageTo(String address) {
        Email email = lastEmailTo(address);
        return email == null ? null : email.text();
    }

    /** The most recent email sent to {@code address}, or {@code null}. */
    public Email lastEmailTo(String address) {
        return last.get(address.toLowerCase(java.util.Locale.ROOT));
    }
}
