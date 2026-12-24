package com.beavent.backend.privacy.internal;

/**
 * What an account deletion does to each kind of data the platform holds about a person: the one place legal changes
 * when its review is done (docs/security/data-protection.md §4 is the same table in prose). The steps that carry it
 * out are in {@link Erasure}; each step names its class, so a change here shows which steps it touches.
 *
 * <p>Defaults of 24 Dec 2026 (owner: "build with safe defaults", legal review pending): personal data is erased;
 * money, tax and booking records stay, pointing at the closed account (a tombstone with no name, phone or email), not at
 * the person; a business's own client list stays the business's.
 */
enum RetentionPolicy {
    /** Name, date of birth, gender, avatar, saved addresses, the phone and email that sign in, Google and Apple links. */
    IDENTITY(Treatment.ERASE),
    /** Sessions, their addresses and devices, device push tokens, sign-in codes, earlier phone numbers and emails. */
    SIGN_IN_AND_DEVICES(Treatment.ERASE),
    /** Reminder and quiet-hour choices, message preferences, feature trials. */
    PREFERENCES(Treatment.ERASE),
    /**
     * Marketing agreements the person's client cards carry at businesses: withdrawn (a "no" is recorded, so no business
     * markets to a person who left Beavent through Beavent's channels).
     */
    MARKETING_CONSENTS(Treatment.WITHDRAW),
    /** Which version of the terms and privacy notice was accepted, and when: kept as evidence, without the IP address. */
    LEGAL_ACCEPTANCES(Treatment.KEEP_ANONYMISED),
    /** Follows, saved places and events, own collections, searches. */
    FOLLOWS_AND_SAVED(Treatment.ERASE),
    /** The in-app inbox: hidden and emptied; messages not yet sent are not sent. */
    INBOX(Treatment.ERASE),
    /**
     * Text the person wrote: notes on bookings and orders, refund request messages, quote request notes, their support
     * messages, details of their reports. (Reviews are {@link #REVIEWS}.)
     */
    FREE_TEXT(Treatment.ERASE),
    /**
     * Reviews: by default the rating and the text stay, shown without a name ("a former customer"); setting
     * {@code beavent.privacy.reviews-on-erasure=REMOVE} removes them instead.
     */
    REVIEWS(Treatment.SETTING),
    /**
     * Bookings, orders, tickets, payments, refunds, gift card and credit entries, vendor bookings and quotes, invoices,
     * ledger entries: kept (tax and accounting law, chargebacks, the business's books). The name, phone and email
     * copied onto orders, tickets and transfers are removed; the records point at the closed account.
     */
    FINANCIAL_RECORDS(Treatment.KEEP_ANONYMISED),
    /** Fiscal receipts and tax documents: kept unchanged, as tax law requires. */
    TAX_RECORDS(Treatment.KEEP),
    /**
     * A business's client card of the person ({@code crm.customers}, owned by the business, {@code org_id}): the
     * business is the controller of its client list. The card stays with the business; only its link to the Beavent
     * account is removed (and the marketing agreements withdrawn, {@link #MARKETING_CONSENTS}). The person asks the
     * business to erase the card; the business does that from its console.
     */
    BUSINESS_CLIENT_RECORDS(Treatment.DETACH),
    /** Team memberships at businesses: ended. The business's staff profile (its own record) stays. */
    MEMBERSHIPS(Treatment.ERASE),
    /** Saved payment methods: revoked, their label removed. The provider's token is never exported. */
    PAYMENT_METHODS(Treatment.ERASE),
    /** Files the person owns (avatar, earlier downloads of their data). */
    FILES(Treatment.ERASE),
    /** Waiting-list places not yet offered: cancelled, their contact details removed. */
    WAITLIST(Treatment.ERASE),
    /** Audit trail, fraud and moderation records, this privacy request: kept (security and legal obligations). */
    SECURITY_AND_LEGAL_RECORDS(Treatment.KEEP);

    enum Treatment {
        /** Removed, or the fields cleared. */
        ERASE,
        /** Kept, with what identifies the person removed; linked to the closed account only. */
        KEEP_ANONYMISED,
        /** Kept unchanged (a legal duty). */
        KEEP,
        /** Kept by its owner (a business); the link to the account is removed. */
        DETACH,
        /** A "no" is recorded in place of an earlier "yes". */
        WITHDRAW,
        /** Decided by a setting. */
        SETTING
    }

    private final Treatment treatment;

    RetentionPolicy(Treatment treatment) {
        this.treatment = treatment;
    }

    Treatment treatment() {
        return treatment;
    }
}
