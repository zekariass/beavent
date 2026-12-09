package com.beavent.backend.marketing;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * A small, safe set of automatic messages for a business (plan step 8.5): ask a client to book again some days after a
 * visit, win back a client who has not come for a while, and wish a client a happy birthday. Each is off until the
 * business turns it on and has a template it can edit. They go only to clients with a recorded agreement on the
 * channel, one message per client per period, inside the sending hours and the daily message limit.
 */
public interface MarketingAutomations {

    String REBOOK_DUE = "REBOOK_DUE";
    String LAPSED_CUSTOMER = "LAPSED_CUSTOMER";
    String BIRTHDAY = "BIRTHDAY";

    /** The automations a business can turn on, in the order they are offered. */
    List<String> TRIGGERS = List.of(REBOOK_DUE, LAPSED_CUSTOMER, BIRTHDAY);

    /**
     * What an automation sent, in total: counted from its messages (the cost is an estimate). Conversions count
     * bookings and orders credited by click (a refunded order is still a conversion). {@code revenueMinor} is net of
     * refunds and later cancellations whose money was returned; {@code grossRevenueMinor} is what was credited and
     * {@code refundedMinor} what was returned of it ({@code revenueMinor = grossRevenueMinor - refundedMinor}).
     * {@code receivedRevenueMinor} is net on the "received" basis and {@code receivedGrossRevenueMinor} its gross.
     */
    record Report(
            int queued,
            int sent,
            int failed,
            int suppressed,
            int clicks,
            long costMinor,
            String costCurrency,
            int conversions,
            long revenueMinor,
            String revenueCurrency,
            int receivedConversions,
            long receivedRevenueMinor,
            long grossRevenueMinor,
            long refundedMinor,
            long receivedGrossRevenueMinor) {}

    /**
     * @param days {@code REBOOK_DUE}: days after the visit; {@code LAPSED_CUSTOMER}: days without a visit;
     *     {@code null} for a birthday
     * @param texts the template per language ({@code am}, {@code en}); {@code {name}} is the given name. When
     *     {@code customText} is false these are the platform's default texts
     * @param subjects email subject and push title per language
     * @param segmentId a saved segment that narrows who the automation reaches, or {@code null}
     */
    record Automation(
            String trigger,
            boolean enabled,
            Integer days,
            List<String> channels,
            Map<String, String> texts,
            Map<String, String> subjects,
            boolean customText,
            Report report,
            Instant updatedAt,
            UUID segmentId) {}

    /** What the business changes: the switch, the number of days, the channels and the template. */
    record Settings(
            boolean enabled,
            Integer days,
            List<String> channels,
            Map<String, String> texts,
            Map<String, String> subjects,
            UUID segmentId) {

        public Settings(
                boolean enabled,
                Integer days,
                List<String> channels,
                Map<String, String> texts,
                Map<String, String> subjects) {
            this(enabled, days, channels, texts, subjects, null);
        }
    }

    /** One message an automation queued: who, on which channel, what became of it. */
    record Message(UUID customerId, String client, String channel, String status, boolean clicked, Instant queuedAt) {}

    /** All three automations, switched on or off, with what each has sent. */
    List<Automation> automations(UUID orgId);

    /**
     * Changes one automation. {@code VALIDATION_FAILED} for an unknown trigger, a text that is too long, days out of
     * range, or a channel the platform cannot send on; turning one on needs at least one channel and a text.
     * Empty texts mean the platform's default template.
     */
    Automation save(UUID orgId, UUID userId, String trigger, Settings settings);

    /** The latest messages an automation queued, newest first. */
    List<Message> messages(UUID orgId, String trigger, int limit);

    /** One round over every business that has an automation on; returns how many messages were queued. */
    int sweep(Instant now);
}
