package com.beavent.backend;

import com.beavent.backend.identity.internal.IdTokenVerifier;

/**
 * The application's ID-token verifier, unless a test installs a stand-in with {@link #use}. A test that needs a stub
 * would otherwise need its own Spring context, and with it its own PostGIS, RabbitMQ, Redis and SeaweedFS containers.
 */
public class SwitchableIdTokenVerifier implements IdTokenVerifier {

    private static volatile IdTokenVerifier stub;

    private final IdTokenVerifier real;

    SwitchableIdTokenVerifier(IdTokenVerifier real) {
        this.real = real;
    }

    /** Installs the stand-in for the tests that follow; {@code null} goes back to the real verifier. */
    public static void use(IdTokenVerifier standIn) {
        stub = standIn;
    }

    @Override
    public VerifiedIdentity verify(String provider, String idToken, String nonce) {
        IdTokenVerifier standIn = stub;
        return (standIn != null ? standIn : real).verify(provider, idToken, nonce);
    }
}
