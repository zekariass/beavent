package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.EmailGateway;
import java.util.function.Predicate;

/**
 * What the rest of the application sends email through: campaign mail goes to the marketing provider and everything
 * else to the transactional one, so a campaign can never reach ZeptoMail. Transactional mail to an address that
 * bounced for good is not sent (it only harms the sender's reputation).
 */
final class RoutingEmailGateway implements EmailGateway {

    private final EmailGateway transactional;
    private final EmailGateway marketing;
    private final Predicate<String> hardBounced;

    RoutingEmailGateway(EmailGateway transactional, EmailGateway marketing, HardBounces bounces) {
        this(transactional, marketing, bounces::contains);
    }

    RoutingEmailGateway(EmailGateway transactional, EmailGateway marketing, Predicate<String> hardBounced) {
        this.transactional = transactional;
        this.marketing = marketing;
        this.hardBounced = hardBounced;
    }

    @Override
    public String send(Email email) {
        if (email.kind() == Kind.MARKETING) {
            return marketing.send(email);
        }
        if (hardBounced.test(email.to())) {
            throw new UndeliverableException("This address bounced earlier and is not used again", true);
        }
        return transactional.send(email);
    }
}
