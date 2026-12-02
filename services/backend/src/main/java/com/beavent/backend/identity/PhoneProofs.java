package com.beavent.backend.identity;

import java.util.UUID;

/**
 * Proof that a person holds a phone number, for modules that act on a number rather than on an account (buying event
 * tickets as a guest, claiming the guest orders of a number; plan 6.4). The code is sent by
 * {@code POST /v1/auth/otp/request} with the purpose {@code GUEST_CHECKOUT} or {@code CLAIM_GUEST_ORDERS}; a module
 * checks it here. A code is good once, for the purpose it was asked for, and a few wrong tries use it up.
 */
public interface PhoneProofs {

    /** What the code was asked for. */
    enum Purpose {
        /** Anyone, no account: the number the tickets are bought with. */
        GUEST_CHECKOUT,
        /** A signed-in person: the number whose guest orders they take into their account. */
        CLAIM_GUEST_ORDERS
    }

    /**
     * Checks and uses up the code.
     *
     * @param userId who asked for the code: the signed-in person for {@link Purpose#CLAIM_GUEST_ORDERS}, {@code null}
     *     for {@link Purpose#GUEST_CHECKOUT}; a code asked for by someone else does not count
     * @return the phone number (E.164) the code was sent to
     * @throws com.beavent.backend.platform.ApiException {@code UNAUTHENTICATED} when the code is wrong, expired, used,
     *     or was asked for another purpose or person
     */
    String verify(UUID challengeId, String code, Purpose purpose, UUID userId);
}
