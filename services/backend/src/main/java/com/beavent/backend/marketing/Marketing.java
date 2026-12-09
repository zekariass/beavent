package com.beavent.backend.marketing;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Campaigns (text message, email, push) and counted links for a business (plan step 8.5). Everything here is for one
 * organization; the caller has checked {@code marketing.manage}.
 */
public interface Marketing {

    /** Campaigns a business may start (send or schedule) per day. */
    int MAX_CAMPAIGNS_PER_DAY = 3;

    int MAX_TEXT = 480;

    /** Longest text of a campaign that also goes out as a push notification. */
    int MAX_PUSH_TEXT = 240;

    /** The channels a campaign can go out on today. Others (WhatsApp, Telegram) wait for their providers (plan 8.4). */
    List<String> CHANNELS = List.of("SMS", "EMAIL", "PUSH");

    /** Marketing agreement is recorded per channel: the purposes in {@code crm.customer_consents}. */
    static String purpose(String channel) {
        return "MARKETING_" + channel;
    }

    enum Audience {
        /** People who follow the business and keep "news and offers" on. */
        FOLLOWERS,
        /** Clients with a recorded agreement to hear from the business on the channel. */
        CLIENTS,
        /** Those clients who completed a visit within {@code days}. */
        PAST_CLIENTS,
        /** Those clients whose last completed visit was longer than {@code days} ago. */
        LAPSED_CLIENTS
    }

    /** How many people a campaign to this audience would reach on one channel, and how many were left out. */
    record AudienceCount(Audience audience, String channel, int reachable, int suppressed) {}

    /**
     * @param texts per language ({@code am}, {@code en}); a person gets their language's text, or the other one
     * @param days see {@link Audience}; default 365 for past clients, 90 for lapsed ones
     * @param locationId the place the link opens; {@code null} = the first active location
     * @param channels where it goes out; {@code null} or empty = text message only
     * @param subjects email subject and push title per language; the business name when empty
     * @param segmentId a saved segment that narrows a clients' audience ({@code CLIENTS}, {@code PAST_CLIENTS},
     *     {@code LAPSED_CLIENTS}) to the clients matching its rules; never widens it, who may be messaged is still
     *     decided by the recorded agreement per channel. {@code null} = no segment
     */
    record Draft(
            String name,
            Audience audience,
            Integer days,
            UUID locationId,
            Map<String, String> texts,
            List<String> channels,
            Map<String, String> subjects,
            UUID segmentId) {

        public Draft(
                String name,
                Audience audience,
                Integer days,
                UUID locationId,
                Map<String, String> texts,
                List<String> channels,
                Map<String, String> subjects) {
            this(name, audience, days, locationId, texts, channels, subjects, null);
        }
    }

    /**
     * What became of a campaign's messages on one channel. {@code conversions} and {@code revenueMinor}: bookings and
     * ticket orders credited to this channel's messages by click (see {@link Stats}); {@code revenueMinor} is net of
     * refunds, {@code grossRevenueMinor} is what was credited and {@code refundedMinor} what was returned of it.
     */
    record ChannelStats(
            String channel,
            int recipients,
            int sent,
            int failed,
            int suppressed,
            int clicks,
            long costMinor,
            int conversions,
            long revenueMinor,
            long grossRevenueMinor,
            long refundedMinor) {}

    /**
     * What became of a campaign's messages. {@code suppressed}: not sent because the person stopped or has no
     * address. {@code capped}: left out by the per-campaign or the daily limit. The cost is an estimate from the
     * configured unit prices.
     *
     * <p>Conversions: a booking made or a ticket order placed by a person within the attribution window
     * ({@code beavent.marketing.attribution-window-days}, 7) after they last clicked the link of one of this
     * campaign's messages (the last click wins). {@code conversions} counts them all: a refunded order is still
     * a conversion. {@code revenueMinor} is what was booked or ordered NET of refunds and of later cancellations whose
     * money was returned (decided by the refunded amount, never by status), in {@code revenueCurrency} (the business's
     * currency); {@code grossRevenueMinor} is the credited amount and {@code refundedMinor} what was returned of it
     * ({@code revenueMinor = grossRevenueMinor - refundedMinor}). {@code receivedConversions},
     * {@code receivedRevenueMinor} (net) and {@code receivedGrossRevenueMinor} are the same for people who were sent
     * the message within the window whether or not they clicked (a wider, less certain figure).
     */
    record Stats(
            int recipients,
            int sent,
            int failed,
            int suppressed,
            int clicks,
            int capped,
            long costMinor,
            String costCurrency,
            List<ChannelStats> byChannel,
            int conversions,
            long revenueMinor,
            String revenueCurrency,
            int receivedConversions,
            long receivedRevenueMinor,
            long grossRevenueMinor,
            long refundedMinor,
            long receivedGrossRevenueMinor) {}

    record Campaign(
            UUID id,
            String name,
            Audience audience,
            Integer days,
            UUID locationId,
            Map<String, String> texts,
            List<String> channels,
            Map<String, String> subjects,
            String status,
            Instant scheduledAt,
            Instant sentAt,
            Stats stats,
            Instant createdAt,
            UUID segmentId) {}

    /**
     * The message as a person will read it on one channel: the text, the link and the stop line; for a text message
     * how many SMS it takes.
     */
    record Preview(String channel, String language, String subject, String text, int characters, int segments) {}

    record TrackingLink(
            UUID id,
            String code,
            String url,
            String name,
            UUID locationId,
            int clicks,
            int clicksLast7Days,
            Instant createdAt) {}

    /** Where a link leads: a path on the web platform and the campaign parameters to add. */
    record Target(String path, Map<String, String> params) {}

    record Consent(String channel, boolean granted, Instant at, String source) {}

    /**
     * What the customer ticked when booking or buying tickets: "Send me news and offers from the business". Only
     * {@code agreed = true} records anything; an unticked box records nothing (it never withdraws an earlier
     * agreement). {@code wording} is the sentence the customer was shown, kept as evidence.
     */
    record Agreement(
            boolean agreed,
            @jakarta.validation.constraints.Size(max = 300) String wording) {}

    // --- audiences --------------------------------------------------------------------------------------------

    AudienceCount audience(UUID orgId, Audience audience, Integer days, String channel);

    /**
     * {@link #audience(UUID, Audience, Integer, String)} narrowed by a saved segment ({@code null} = none).
     *
     * @throws com.beavent.backend.platform.ApiException {@code REFERENCE_NOT_FOUND} for a segment of another business,
     *     {@code VALIDATION_FAILED} for a segment with followers (a segment is about clients)
     */
    AudienceCount audience(UUID orgId, Audience audience, Integer days, String channel, UUID segmentId);

    // --- campaigns --------------------------------------------------------------------------------------------

    List<Campaign> campaigns(UUID orgId);

    Optional<Campaign> campaign(UUID orgId, UUID campaignId);

    /** @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED} for a text that is too long or missing */
    Campaign create(UUID orgId, UUID userId, Draft draft);

    /** Changes a campaign that has not been sent; {@code CONFLICT} otherwise. */
    Campaign update(UUID orgId, UUID campaignId, Draft draft);

    /** Deletes a draft, or a cancelled campaign nobody was sent. */
    void delete(UUID orgId, UUID campaignId);

    /** How the message reads on each channel and in each language the campaign has text for. */
    List<Preview> preview(UUID orgId, UUID campaignId);

    /**
     * Sends the message to the caller's own verified phone, email address or phone app ({@code channel}; the
     * campaign's first one when {@code null}), with the link and stop line, to see how it reads.
     */
    Preview testSend(UUID orgId, UUID campaignId, UUID userId, String channel);

    /**
     * Queues the campaign to be sent at {@code at} ({@code null} = now). Messages go between 08:00 and 20:00 in the
     * place's time. {@code CONFLICT} when it was already started, {@code CONSTRAINT_VIOLATION} past the daily limits
     * or with nobody to send to.
     */
    Campaign schedule(UUID orgId, UUID campaignId, UUID userId, Instant at, Instant now);

    /** Cancels a scheduled campaign; messages not yet sent are not sent. */
    Campaign cancel(UUID orgId, UUID campaignId, UUID userId);

    /** Queues the messages of campaigns that are due; returns how many campaigns were started. */
    int sendDue(Instant now);

    // --- tracking links ---------------------------------------------------------------------------------------

    List<TrackingLink> links(UUID orgId);

    TrackingLink createLink(UUID orgId, UUID userId, String name, UUID locationId);

    void deleteLink(UUID orgId, UUID linkId);

    /** Counts a click on a link or on a message's link and says where it leads; empty for an unknown code. */
    Optional<Target> click(String code, Instant now);

    // --- agreement and stopping -------------------------------------------------------------------------------

    /** The client's current agreement to hear from the business on {@code channel}. */
    Consent consent(UUID orgId, UUID customerId, String channel);

    /** The client's current agreement on every channel a campaign can use. */
    List<Consent> consents(UUID orgId, UUID customerId);

    /** Records that the business was told the client agrees (or no longer agrees) to marketing on {@code channel}. */
    Consent recordConsent(UUID orgId, UUID customerId, UUID userId, String channel, boolean granted, String note);

    /**
     * Records the agreement a customer gave themselves (the checkbox when booking or buying tickets): one entry per
     * channel the customer gave an address for, with the time and where it was given. Nothing is recorded for
     * channels that were not given. A person who used a stop link stays stopped (the suppression is kept) whatever
     * is recorded here.
     *
     * @param channels {@code SMS} for a phone number, {@code EMAIL} for an email address; {@code null} = the channels
     *     the customer has an address for (a phone number, an email address)
     * @param source one of the consent sources of {@code crm.customer_consents}, e.g. {@code CHECKOUT}
     * @param evidence what to keep with it: the page ({@code surface}), the wording shown, the language
     */
    void recordAgreement(
            UUID orgId, UUID customerId, List<String> channels, String source, Map<String, Object> evidence);

    /**
     * {@link #recordAgreement} for the signed-in person's client record at the business (made when they booked or
     * bought); does nothing when there is none.
     */
    void recordAgreementOfUser(UUID orgId, UUID userId, String source, Map<String, Object> evidence);

    /** The business a stop link belongs to; empty for an unknown token. */
    Optional<String> stopLink(String token);

    /** The person stops hearing from the business: this and every queued message, on every channel, followed or not. */
    boolean stop(String token, Instant now);
}
