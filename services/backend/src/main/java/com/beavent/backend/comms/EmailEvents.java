package com.beavent.backend.comms;

/**
 * What the email provider reports back (ZeptoMail webhooks): an address that bounced for good, or whose owner marked
 * a message as spam, is not sent to again.
 */
public interface EmailEvents {

    enum Outcome {
        /** A bounce or complaint was recorded (or was already known). */
        RECORDED,
        /** A well-formed notice that needs no action (a delivery, a soft bounce, an open). */
        IGNORED,
        /** The signature is missing, wrong or too old. */
        REJECTED,
        /** The webhook is not set up (no secret). */
        DISABLED,
        /** Not JSON. */
        MALFORMED
    }

    /**
     * @param body the raw request body (the signature is over exactly these bytes)
     * @param signature the {@code producer-signature} header, e.g. {@code ts=...;s=...;s-algorithm=HmacSHA256}
     */
    Outcome receive(byte[] body, String signature);
}
