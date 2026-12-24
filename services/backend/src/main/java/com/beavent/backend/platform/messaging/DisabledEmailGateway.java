package com.beavent.backend.platform.messaging;

import com.beavent.backend.platform.EmailGateway;

/** The marketing provider while none is set up: nothing is sent and the message fails at once, without retries. */
class DisabledEmailGateway implements EmailGateway {

    @Override
    public String send(Email email) {
        throw new UndeliverableException("Marketing email is not set up (beavent.email.marketing-provider)", false);
    }
}
