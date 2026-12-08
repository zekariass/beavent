package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.MarketingSegments.Rules;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * A segment's rules as a SQL condition over {@code crm.customers} (alias {@code c}): real SQL over what the platform
 * already keeps (completed visits, orders, tags, consents), every value a bind, every sub-select scoped by the client's
 * own organization and by an index ({@code appointments_customer_idx}, the tags' and consents' primary keys). It is
 * only ever added to a query that already requires the recorded agreement, so it can narrow an audience, not widen it.
 */
final class SegmentSql {

    /** A condition with its binds, in order. */
    record Fragment(String sql, List<Object> params) {}

    private static final String VISITS =
            "(SELECT %s FROM scheduling.appointments a WHERE a.org_id = c.org_id AND a.customer_id = c.id AND a.status = 'COMPLETED')";
    private static final String ORG_CURRENCY =
            "(SELECT m.default_currency FROM tenant.organizations org JOIN ref.markets m ON m.id = org.home_market_id WHERE org.id = c.org_id)";

    private SegmentSql() {}

    private static String in(int n) {
        return "(" + String.join(",", java.util.Collections.nCopies(n, "?")) + ")";
    }

    /** True when at least one rule is present. */
    static boolean any(Rules r) {
        return r.lastVisitOlderThanDays() != null
                || r.lastVisitWithinDays() != null
                || r.visitsAtLeast() != null
                || r.visitsAtMost() != null
                || r.totalSpendAtLeastMinor() != null
                || r.hasUpcomingBooking() != null
                || r.tagsIn() != null && !r.tagsIn().isEmpty()
                || r.tagsNotIn() != null && !r.tagsNotIn().isEmpty()
                || r.createdAfter() != null
                || r.createdBefore() != null
                || r.languages() != null && !r.languages().isEmpty()
                || r.agreedChannels() != null && !r.agreedChannels().isEmpty();
    }

    static Fragment of(Rules r, Instant now) {
        List<String> parts = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (r.lastVisitOlderThanDays() != null) {
            parts.add(VISITS.formatted("max(a.ends_at)") + " < ?::timestamptz");
            params.add(now.minusSeconds(r.lastVisitOlderThanDays() * 86_400L).toString());
        }
        if (r.lastVisitWithinDays() != null) {
            parts.add(VISITS.formatted("max(a.ends_at)") + " >= ?::timestamptz");
            params.add(now.minusSeconds(r.lastVisitWithinDays() * 86_400L).toString());
        }
        if (r.visitsAtLeast() != null) {
            parts.add(VISITS.formatted("count(*)") + " >= ?");
            params.add(r.visitsAtLeast());
        }
        if (r.visitsAtMost() != null) {
            parts.add(VISITS.formatted("count(*)") + " <= ?");
            params.add(r.visitsAtMost());
        }
        if (r.totalSpendAtLeastMinor() != null) {
            parts.add("coalesce((SELECT sum(o.paid_minor - o.refunded_minor) FROM commerce.orders o"
                    + " WHERE o.org_id = c.org_id AND o.customer_id = c.id AND o.status IN ('CONFIRMED','COMPLETED')"
                    + " AND o.currency_code = " + ORG_CURRENCY + "), 0) >= ?");
            params.add(r.totalSpendAtLeastMinor());
        }
        if (r.hasUpcomingBooking() != null) {
            parts.add((r.hasUpcomingBooking() ? "" : "NOT ") + "EXISTS (SELECT 1 FROM scheduling.appointments u"
                    + " WHERE u.org_id = c.org_id AND u.customer_id = c.id AND u.status IN ('REQUESTED','CONFIRMED')"
                    + " AND u.starts_at > ?::timestamptz)");
            params.add(now.toString());
        }
        if (r.tagsIn() != null && !r.tagsIn().isEmpty()) {
            parts.add("EXISTS (SELECT 1 FROM crm.customer_tags t WHERE t.org_id = c.org_id AND t.customer_id = c.id"
                    + " AND t.tag_id IN " + in(r.tagsIn().size()) + ")");
            params.addAll(r.tagsIn());
        }
        if (r.tagsNotIn() != null && !r.tagsNotIn().isEmpty()) {
            parts.add("NOT EXISTS (SELECT 1 FROM crm.customer_tags t WHERE t.org_id = c.org_id AND t.customer_id = c.id"
                    + " AND t.tag_id IN " + in(r.tagsNotIn().size()) + ")");
            params.addAll(r.tagsNotIn());
        }
        if (r.createdAfter() != null) {
            parts.add("c.created_at > ?::timestamptz");
            params.add(r.createdAfter().toString());
        }
        if (r.createdBefore() != null) {
            parts.add("c.created_at < ?::timestamptz");
            params.add(r.createdBefore().toString());
        }
        if (r.languages() != null && !r.languages().isEmpty()) {
            parts.add("c.preferred_language IN " + in(r.languages().size()));
            params.addAll(r.languages());
        }
        if (r.agreedChannels() != null) {
            for (String channel : r.agreedChannels()) {
                parts.add(
                        "coalesce((SELECT k.granted FROM crm.customer_consents k WHERE k.org_id = c.org_id"
                                + " AND k.customer_id = c.id AND k.purpose = ? ORDER BY k.captured_at DESC, k.id DESC LIMIT 1), false)");
                params.add("MARKETING_" + channel);
            }
        }
        if (parts.isEmpty()) {
            // Nothing selected is the safe reading of "no rules": a segment without rules is refused before this.
            return new Fragment("false", List.of());
        }
        return new Fragment(String.join(" AND ", parts), params);
    }
}
