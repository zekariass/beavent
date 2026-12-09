package com.beavent.backend.marketing;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Saved audiences for a business (plan step 8.5): rules over its own clients that narrow who a campaign or an
 * automation reaches. A segment only ever <em>narrows</em>: the people it selects are always intersected with the
 * agreement recorded per channel (and with people who stopped), so it can never widen who may be messaged. Everything
 * here is for one organization; the caller has checked {@code marketing.manage}.
 */
public interface MarketingSegments {

    /** The most segments a business may keep. */
    int MAX_SEGMENTS = 100;

    /**
     * The rules; every one that is present must hold (AND), at least one must be present.
     *
     * @param lastVisitOlderThanDays the client's last completed visit was longer than this many days ago (a client who
     *     never came does not match)
     * @param lastVisitWithinDays the last completed visit was within this many days
     * @param visitsAtLeast completed visits, at least
     * @param visitsAtMost completed visits, at most (0 = never came)
     * @param totalSpendAtLeastMinor paid so far, net of refunds, in the business's currency (minor units), at least
     * @param hasUpcomingBooking {@code true}: has a confirmed or requested booking in the future; {@code false}: has none
     * @param tagsIn has at least one of these tags (ids of the business's tags)
     * @param tagsNotIn has none of these tags
     * @param createdAfter the client record was created after this instant
     * @param createdBefore the client record was created before this instant
     * @param languages the client's language is one of these ({@code am}, {@code en}, ...)
     * @param agreedChannels the client's latest recorded agreement is "yes" on each of these channels
     */
    record Rules(
            Integer lastVisitOlderThanDays,
            Integer lastVisitWithinDays,
            Integer visitsAtLeast,
            Integer visitsAtMost,
            Long totalSpendAtLeastMinor,
            Boolean hasUpcomingBooking,
            List<UUID> tagsIn,
            List<UUID> tagsNotIn,
            Instant createdAfter,
            Instant createdBefore,
            List<String> languages,
            List<String> agreedChannels) {}

    /** @param lastCount clients that matched when the segment was last previewed; {@code null} before the first preview */
    record Segment(
            UUID id,
            String name,
            Rules rules,
            Integer lastCount,
            Instant countedAt,
            Instant createdAt,
            Instant updatedAt) {}

    /** A client a segment selects, masked: given name and last initial, last digits of the phone, first letter of the email. */
    record Sample(UUID customerId, String name, String phone, String email, int visits, Instant lastVisitAt) {}

    /** How many of the matching clients a campaign on one channel would reach, and how many were left out. */
    record Reach(String channel, int reachable, int suppressed) {}

    /**
     * @param matching clients (active, not blocked) that match the rules, whether or not they agreed to anything
     * @param byChannel of those, who a message could reach on each channel: recorded agreement, an address, not stopped
     * @param samples a few of the matching clients, masked
     */
    record Preview(int matching, List<Reach> byChannel, List<Sample> samples) {}

    List<Segment> segments(UUID orgId);

    Optional<Segment> segment(UUID orgId, UUID segmentId);

    /**
     * @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED} for a missing name, no rule or a
     *     rule out of range, {@code REFERENCE_NOT_FOUND} for a tag that is not the business's, {@code CONFLICT} for a
     *     name already used
     */
    Segment create(UUID orgId, UUID userId, String name, Rules rules);

    Segment update(UUID orgId, UUID segmentId, String name, Rules rules);

    /** {@code CONFLICT} while an unsent campaign or an automation uses it (an audience is never widened by a delete). */
    void delete(UUID orgId, UUID segmentId);

    /** Counts the matching clients and shows a few, masked; also keeps the count on the segment. */
    Preview preview(UUID orgId, UUID segmentId);

    /**
     * The same answer for rules that are not saved (the builder while the rules are being typed); saves nothing and
     * leaves every segment's kept count alone.
     *
     * @throws com.beavent.backend.platform.ApiException as {@link #create} for a missing rule, a rule out of range or
     *     a tag that is not the business's
     */
    Preview preview(UUID orgId, Rules rules);
}
