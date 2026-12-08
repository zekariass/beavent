package com.beavent.backend.platform;

import java.util.Map;
import java.util.UUID;

/**
 * Notices about the security of an account: sessions ended by support, a suspension, a phone number or email change. Written in
 * the transaction of the change they report (so a notice never exists for a change that rolled back, and a change never
 * goes unannounced), delivered by the communications module on the person's verified phone and email, push and inbox.
 * The text is in the person's language (Amharic or English); it never carries a code or a link that signs anyone in,
 * and never says why support acted.
 */
public interface SecurityNotices {

    enum Kind {
        /** Support signed the person out of every device. */
        SESSIONS_ENDED,
        /** Support suspended the account. */
        ACCOUNT_SUSPENDED,
        /** Support restored a suspended account. */
        ACCOUNT_RESTORED,
        /** The number that signs the person in was changed; goes to the OLD number and the account's email. */
        PHONE_CHANGED,
        /** The email address that signs the person in was added or changed; goes to the OLD verified email and the phone. */
        EMAIL_CHANGED;

        /** The notification template code ({@code SECURITY_} and the name); the texts are in the communications module. */
        public String templateCode() {
            return "SECURITY_" + name();
        }
    }

    /** To the person's account: their verified phone and email, push and the in-app inbox. */
    void toPerson(UUID userId, Kind kind, Map<String, Object> data);

    /**
     * To addresses that may no longer be on any account (the old number after a change): no inbox item.
     *
     * @param phoneE164 a phone number, or {@code null}
     * @param email an email address, or {@code null}
     * @param language {@code am} or {@code en}
     */
    void toAddress(String phoneE164, String email, String language, Kind kind, Map<String, Object> data);
}
