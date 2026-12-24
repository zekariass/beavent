package com.beavent.backend.tenancy.internal;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** {@code beavent.tenancy.*} settings. */
@ConfigurationProperties("beavent.tenancy")
public record TenancyProperties(
        @DefaultValue("7d") Duration invitationTtl,
        @DefaultValue("50") int invitationsPerOrgPerDay,
        /** Opening invitation links from one address (the token is long and random; this stops scanning). */
        @DefaultValue("60") int invitationLookupsPerIpPerHour,
        /** Accepting or declining invitations by one person. */
        @DefaultValue("30") int invitationAnswersPerUserPerHour) {}
