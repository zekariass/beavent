package com.beavent.backend.identity;

import java.util.UUID;

/**
 * What platform staff can do to a person's account (admin console, plan 9.2): end every session, suspend, restore.
 * The admin module decides who may (permission, market, step-up); this decides whether the account may be acted on at
 * all: never a staff account, never the actor's own, and only the status changes that make sense. Each action runs in
 * one transaction with its audit entry and its notice to the person, and ends the sessions through
 * {@code Sessions.revokeAll} so the access tokens stop on the next request (SEC-11).
 */
public interface AccountControl {

    /** @param sessionsEnded sessions (families) this call ended */
    record Outcome(UUID userId, String status, int sessionsEnded) {}

    /** Signs the person out of every device; the account stays as it is. */
    Outcome endSessions(UUID userId, UUID actorUserId, String reason);

    /**
     * Ends the person's admin-console sessions only (their other apps stay signed in), after a staff role was taken
     * away. Unlike the actions above this is for staff accounts; the caller (the admin module) decides who may and
     * writes the audit entry of the role change; this records how many sessions ended.
     *
     * @return sessions (families) ended
     */
    int endAdminConsoleSessions(UUID userId, UUID actorUserId, String reason);

    /** ACTIVE or LOCKED to SUSPENDED, and every session ends. Suspending a suspended account changes nothing. */
    Outcome suspend(UUID userId, UUID actorUserId, String reason);

    /** SUSPENDED to ACTIVE. The sessions that ended stay ended: the person signs in again with a code. */
    Outcome restore(UUID userId, UUID actorUserId, String reason);

    /**
     * What a closed account had (for the last notice) and how many sessions ended.
     *
     * @param phoneE164 the number that signed the person in, or {@code null}
     * @param email the address that signed the person in, or {@code null}
     * @param alreadyClosed the account was closed before this call (nothing changed)
     */
    record Closed(
            UUID userId, String phoneE164, String email, String language, int sessionsEnded, boolean alreadyClosed) {}

    /**
     * The last step of the person's own account deletion (privacy module, after the grace period): the account becomes
     * {@code CLOSED}, its phone number and email are taken off it (so either can sign up again as a new account), its
     * Google and Apple links are removed, and every session ends at once. The account row stays as a tombstone: bookings,
     * orders and payments keep pointing at it. A notice goes to the old number and address in the same transaction.
     * Repeating it changes nothing. Staff accounts are refused ({@code FORBIDDEN}): their roles are taken away first.
     */
    Closed closeForErasure(UUID userId);
}
