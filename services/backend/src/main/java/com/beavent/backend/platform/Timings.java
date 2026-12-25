package com.beavent.backend.platform;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * How long a held time or an unpaid order waits, and when booking messages go (owner decision, 9 Dec 2026: tunable
 * values are configuration, today's values are the defaults; docs/ops/configuration.md). The reminder notifications
 * keep their names ({@code APPOINTMENT_REMINDER_24H}, {@code _2H}) whatever the values.
 *
 * @param holdTime how long a chosen time is held while the customer books it
 * @param waitlistOfferTime how long a time offered to someone on the waitlist is held for them
 * @param eventWaitlistOfferTime how long tickets offered to someone on an event's waitlist are held for them
 * @param giftCardPaymentWindow how long an unpaid gift card order waits for its payment
 * @param reviewRequestDelay how long after a completed visit the customer is asked for a review
 * @param firstReminder how long before the visit the first reminder goes
 * @param secondReminder how long before the visit the second reminder goes
 */
@ConfigurationProperties("beavent.scheduling")
public record Timings(
        @DefaultValue("10m") Duration holdTime,
        @DefaultValue("15m") Duration waitlistOfferTime,
        @DefaultValue("30m") Duration eventWaitlistOfferTime,
        @DefaultValue("30m") Duration giftCardPaymentWindow,
        @DefaultValue("2h") Duration reviewRequestDelay,
        @DefaultValue("24h") Duration firstReminder,
        @DefaultValue("2h") Duration secondReminder) {}
