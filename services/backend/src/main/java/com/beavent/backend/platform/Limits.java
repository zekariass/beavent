package com.beavent.backend.platform;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * How often one person, one client address or one business may do something, counted by {@link RateLimiter} in a
 * fixed window that is part of each name ({@code PerHour}, {@code Per10Minutes} …). Owner decision, 9 Dec 2026:
 * tunable numbers are configuration, and today's numbers are the defaults (docs/ops/configuration.md). Going over a
 * limit answers 429 with {@code Retry-After}.
 */
@ConfigurationProperties("beavent.limits")
public record Limits(
        @DefaultValue Accounts accounts,
        @DefaultValue Admin admin,
        @DefaultValue Pages pages,
        @DefaultValue Reviews reviews,
        @DefaultValue Events events,
        @DefaultValue Transfers transfers,
        @DefaultValue Marketing marketing,
        @DefaultValue Uploads uploads) {

    /** Signing in and opening a business. */
    public record Accounts(
            @DefaultValue("5") int organizationsPerUserPerDay,
            @DefaultValue("10") int claimCodesPerUserPerHour,
            @DefaultValue("60") int oauthNoncesPerIpPerHour) {}

    /** Platform staff at the admin console. */
    public record Admin(
            @DefaultValue("60") int userLookupsPerStaffPer10Minutes,
            @DefaultValue("20") int accountActionsPerStaffPerHour,
            @DefaultValue("30") int staffChangesPerStaffPerHour) {}

    /** Public pages read without signing in, per client address. */
    public record Pages(
            @DefaultValue("240") int eventPerIpPerMinute,
            @DefaultValue("240") int venuePerIpPerMinute,
            @DefaultValue("240") int brandPerIpPerMinute,
            @DefaultValue("600") int embedPerIpPerMinute,
            @DefaultValue("120") int availabilityPerIpPerMinute,
            @DefaultValue("120") int searchesPerIpPerMinute,
            @DefaultValue("300") int suggestionsPerIpPerMinute,
            @DefaultValue("60") int calendarPerIpPerMinute) {}

    /** Reviews of businesses and events. */
    public record Reviews(
            @DefaultValue("240") int readsPerIpPerMinute,
            @DefaultValue("30") int reportsPerUserPerHour) {}

    /** Buying and holding tickets. */
    public record Events(
            @DefaultValue("30") int accessCodesPerIpPer10Minutes,
            @DefaultValue("600") int accessCodesPerEventPerHour,
            @DefaultValue("120") int quotesPerIpPerMinute,
            @DefaultValue("30") int ordersPerUserPerHour,
            @DefaultValue("10") int guestOrdersPerPhonePerHour,
            @DefaultValue("120") int guestOrderKeysPerIpPerMinute,
            @DefaultValue("10") int claimsPerUserPerHour,
            @DefaultValue("30") int ticketsOnlinePerUserPerMinute,
            @DefaultValue("30") int serialLookupsPerIpPerMinute,
            @DefaultValue("20") int postponementRefundsPerUserPerHour,
            @DefaultValue("60") int doorSearchesPerUserPerMinute,
            @DefaultValue("30") int waitlistJoinsPerUserPerHour,
            @DefaultValue("30") int saleRemindersPerUserPerHour) {}

    /** Sending a ticket to someone else. */
    public record Transfers(
            @DefaultValue("10") int offersPerSenderPerHour,
            @DefaultValue("5") int offersToOneAddressPerDay,
            @DefaultValue("30") int cancelsPerSenderPerHour,
            @DefaultValue("120") int viewsPerUserPer10Minutes,
            @DefaultValue("30") int answersPerUserPer10Minutes) {}

    /** A business's marketing, and the public links in its messages. */
    public record Marketing(
            @DefaultValue("60") int segmentPreviewsPerUserPerMinute,
            @DefaultValue("10") int testSendsPerUserPerDay,
            @DefaultValue("120") int linkOpensPerIpPerMinute,
            @DefaultValue("60") int stopsPerIpPerMinute) {}

    /** Files uploaded by a business. */
    public record Uploads(
            @DefaultValue("300") int perOrgPerHour,
            @DefaultValue("30") int perUserPerHour) {}
}
