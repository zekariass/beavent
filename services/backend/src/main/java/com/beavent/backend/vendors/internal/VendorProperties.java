package com.beavent.backend.vendors.internal;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code beavent.vendors.*} (docs/11, owner to confirm the defaults).
 *
 * @param maxVendorsPerRequest how many vendors one quote request may go to
 * @param paymentWindow how long an accepted quote holds the vendor's day while the deposit is paid
 * @param minDepositPercent the smallest deposit a quote may ask for (it always covers Beavent's fee)
 * @param replyWithin when a vendor is expected to answer a new request ("reply today")
 * @param quoteValidity how long a quote can be accepted when the vendor does not say
 */
@ConfigurationProperties("beavent.vendors")
public record VendorProperties(
        @DefaultValue("5") int maxVendorsPerRequest,
        @DefaultValue("30m") Duration paymentWindow,
        @DefaultValue("10") int minDepositPercent,
        @DefaultValue("24h") Duration replyWithin,
        @DefaultValue("7d") Duration quoteValidity) {}
