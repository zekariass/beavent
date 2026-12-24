package com.beavent.backend.platform;

/**
 * Sends an email through the configured provider. Transactional email (sign-in codes, invitations, booking and ticket
 * notices) goes through {@code beavent.email.provider} (ZeptoMail in staging and production, {@code log} locally).
 * Marketing email never uses that provider: ZeptoMail is for transactional mail only, so campaigns go through
 * {@code beavent.email.marketing-provider} (off until a marketing sender is set up).
 */
public interface EmailGateway {

    /** What the message is for; it decides which provider carries it. */
    enum Kind {
        TRANSACTIONAL,
        MARKETING
    }

    /**
     * @param to the recipient's address
     * @param text the plain-text version (always sent, as the alternative part of an HTML email)
     * @param html the HTML version, or {@code null} for a plain-text email
     * @param reference the delivery this message belongs to (lets the provider's notices be matched back), or {@code null}
     */
    record Email(String to, String subject, String text, String html, String reference, Kind kind) {

        public static Email transactional(String to, String subject, String text, String html, String reference) {
            return new Email(to, subject, text, html, reference, Kind.TRANSACTIONAL);
        }

        public static Email marketing(String to, String subject, String text, String html, String reference) {
            return new Email(to, subject, text, html, reference, Kind.MARKETING);
        }
    }

    /**
     * The provider will never accept this message, so trying again is pointless: an address that does not exist or
     * has bounced, or a request it refused as malformed.
     */
    class UndeliverableException extends IllegalStateException {

        private final boolean addressProblem;

        /**
         * @param addressProblem the fault is the recipient's address (as opposed to the message or our own setup)
         */
        public UndeliverableException(String message, boolean addressProblem) {
            super(message);
            this.addressProblem = addressProblem;
        }

        public boolean addressProblem() {
            return addressProblem;
        }
    }

    /**
     * @return the provider's id for the accepted message, or {@code null} when it has none
     * @throws UndeliverableException when the message can never be delivered
     * @throws IllegalStateException when it could not be handed over for now (the caller tries again later)
     */
    String send(Email email);

    /** A plain-text transactional email. */
    default void send(String to, String subject, String text) {
        send(Email.transactional(to, subject, text, null, null));
    }
}
