package com.beavent.backend.privacy.internal;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code beavent.privacy.*}: the settings of the account area's "Your data" (docs/security/data-protection.md). Safe
 * defaults chosen on 24 Dec 2026 while legal review is pending; every one of them can be changed without code.
 *
 * @param deletionGracePeriod how long after asking a deletion waits, during which the person can cancel it
 * @param postponeRecheck when a deletion that was due but blocked by something open is looked at again
 * @param exportRetention how long a ready download is kept and offered
 * @param exportLinkTtl how long one download link works (a new link needs a fresh code)
 * @param exportsPerWindow how many downloads a person may ask for within {@code exportWindow}
 * @param exportWindow the window of {@code exportsPerWindow}
 * @param responseDeadline the legal answer time recorded as {@code due_at} of a download request (Ethiopia PDPP
 *     1321/2024: to be confirmed by counsel, docs/06)
 * @param maxAttempts background tries before a request is marked failed for staff to retry
 * @param retryBackoff wait before the next try (doubled each time)
 * @param reviewsOnErasure what happens to the person's reviews when the account is erased ({@link ReviewTreatment})
 * @param workerIntervalMs how often the worker looks for work (milliseconds)
 */
@ConfigurationProperties("beavent.privacy")
public record PrivacyProperties(
        @DefaultValue("14d") Duration deletionGracePeriod,
        @DefaultValue("1d") Duration postponeRecheck,
        @DefaultValue("7d") Duration exportRetention,
        @DefaultValue("5m") Duration exportLinkTtl,
        @DefaultValue("2") int exportsPerWindow,
        @DefaultValue("1d") Duration exportWindow,
        @DefaultValue("30d") Duration responseDeadline,
        @DefaultValue("5") int maxAttempts,
        @DefaultValue("5m") Duration retryBackoff,
        @DefaultValue("ANONYMISE") ReviewTreatment reviewsOnErasure,
        @DefaultValue("60000") long workerIntervalMs) {

    /** What happens to a person's reviews when their account is erased. */
    public enum ReviewTreatment {
        /**
         * The default: the rating and the text stay (other customers relied on them and the business answered them),
         * shown without a name ("a former customer"). The link to the person is the closed account only.
         */
        ANONYMISE,
        /** The reviews are removed from every listing (status {@code REMOVED}) and their text is cleared. */
        REMOVE
    }
}
