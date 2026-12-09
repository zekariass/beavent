package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.Marketing;
import com.beavent.backend.marketing.MarketingSegments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Masks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Component
class SegmentService implements MarketingSegments {

    private static final int SAMPLES = 5;
    private static final int MAX_TAGS = 20;
    private static final Pattern LANGUAGE = Pattern.compile("[a-z]{2,3}");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final Outreach outreach;

    SegmentService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            Outreach outreach) {
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.outreach = outreach;
    }

    // --- reading --------------------------------------------------------------------------------------------

    private static final String ROW = """
            SELECT id, name, definition, member_count, computed_at, created_at, updated_at
              FROM marketing.segments WHERE org_id = ? AND kind = 'DYNAMIC'
            """;

    private Segment segment(Record r) {
        return new Segment(
                r.get("id", UUID.class),
                r.get("name", String.class),
                rules(r),
                r.get("member_count", Integer.class),
                Outreach.instant(r, "computed_at"),
                Outreach.instant(r, "created_at"),
                Outreach.instant(r, "updated_at"));
    }

    private Rules rules(Record r) {
        return json.readValue(r.get("definition", JSONB.class).data(), Rules.class);
    }

    @Override
    public List<Segment> segments(UUID orgId) {
        List<Segment> out = new ArrayList<>();
        for (Record r : system.resultQuery(ROW + " ORDER BY lower(name), id LIMIT " + MAX_SEGMENTS, orgId)
                .fetch()) {
            out.add(segment(r));
        }
        return out;
    }

    @Override
    public Optional<Segment> segment(UUID orgId, UUID segmentId) {
        Record r = system.resultQuery(ROW + " AND id = ?", orgId, segmentId).fetchOne();
        return r == null ? Optional.empty() : Optional.of(segment(r));
    }

    private Segment require(UUID orgId, UUID segmentId) {
        return segment(orgId, segmentId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such segment."));
    }

    /**
     * The rules of a business's segment as a condition on its clients, for a campaign or an automation that uses it.
     * {@code REFERENCE_NOT_FOUND} for a segment that is not the business's.
     */
    SegmentSql.Fragment fragment(UUID orgId, UUID segmentId, Instant now) {
        Record r = system.resultQuery(ROW + " AND id = ?", orgId, segmentId).fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That segment is not one of the business's.");
        }
        return SegmentSql.of(rules(r), now);
    }

    // --- checking and saving ----------------------------------------------------------------------------------

    private static void range(Integer value, int min, int max, String what) {
        if (value != null && (value < min || value > max)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, what + " must be from " + min + " to " + max + ".");
        }
    }

    /** The rules cleaned up (channels upper-case, duplicates dropped) and checked; tags must be the business's. */
    private Rules checked(UUID orgId, String name, Rules in) {
        if (name == null || name.isBlank() || name.strip().length() > 80) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give the segment a name of up to 80 characters.");
        }
        return checkedRules(orgId, in);
    }

    /** The rules alone, checked as for a save (the live preview checks them the same way, without a name). */
    private Rules checkedRules(UUID orgId, Rules in) {
        if (in == null || !SegmentSql.any(in)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Add at least one rule.");
        }
        range(in.lastVisitOlderThanDays(), 1, 3650, "Days since the last visit");
        range(in.lastVisitWithinDays(), 1, 3650, "Days since the last visit");
        range(in.visitsAtLeast(), 0, 100_000, "The number of visits");
        range(in.visitsAtMost(), 0, 100_000, "The number of visits");
        if (in.visitsAtLeast() != null && in.visitsAtMost() != null && in.visitsAtLeast() > in.visitsAtMost()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "At least cannot be more than at most.");
        }
        if (in.lastVisitOlderThanDays() != null
                && in.lastVisitWithinDays() != null
                && in.lastVisitWithinDays() >= in.lastVisitOlderThanDays()) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED, "Those two last-visit rules leave nobody; change one.");
        }
        if (in.totalSpendAtLeastMinor() != null && in.totalSpendAtLeastMinor() < 0) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The amount cannot be negative.");
        }
        if (in.createdAfter() != null
                && in.createdBefore() != null
                && !in.createdAfter().isBefore(in.createdBefore())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Created after must be before created before.");
        }
        List<UUID> tagsIn = distinct(in.tagsIn());
        List<UUID> tagsNotIn = distinct(in.tagsNotIn());
        if (tagsIn.size() > MAX_TAGS || tagsNotIn.size() > MAX_TAGS) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose up to " + MAX_TAGS + " tags.");
        }
        Set<UUID> all = new LinkedHashSet<>(tagsIn);
        all.addAll(tagsNotIn);
        if (!all.isEmpty()) {
            int found = system.resultQuery(
                            "SELECT count(*) FROM crm.tags WHERE org_id = ? AND id IN ("
                                    + String.join(",", java.util.Collections.nCopies(all.size(), "?")) + ")",
                            concat(orgId, all))
                    .fetchOne(0, Integer.class);
            if (found != all.size()) {
                throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "A tag is not one of the business's.");
            }
        }
        List<String> languages = new ArrayList<>();
        if (in.languages() != null) {
            for (String l : in.languages()) {
                String code = l == null ? "" : l.strip().toLowerCase(java.util.Locale.ROOT);
                if (!LANGUAGE.matcher(code).matches()) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "That is not a language code.");
                }
                if (!languages.contains(code)) languages.add(code);
            }
        }
        if (languages.size() > 5) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose up to 5 languages.");
        }
        List<String> channels = new ArrayList<>();
        if (in.agreedChannels() != null) {
            for (String channel : in.agreedChannels()) {
                String c = channel == null ? "" : channel.strip().toUpperCase(java.util.Locale.ROOT);
                if (!Marketing.CHANNELS.contains(c)) {
                    throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose text message, email or push.");
                }
                if (!channels.contains(c)) channels.add(c);
            }
        }
        return new Rules(
                in.lastVisitOlderThanDays(),
                in.lastVisitWithinDays(),
                in.visitsAtLeast(),
                in.visitsAtMost(),
                in.totalSpendAtLeastMinor(),
                in.hasUpcomingBooking(),
                tagsIn.isEmpty() ? null : tagsIn,
                tagsNotIn.isEmpty() ? null : tagsNotIn,
                in.createdAfter(),
                in.createdBefore(),
                languages.isEmpty() ? null : languages,
                channels.isEmpty() ? null : channels);
    }

    private static List<UUID> distinct(List<UUID> in) {
        return in == null ? List.of() : new ArrayList<>(new LinkedHashSet<>(in));
    }

    private static Object[] concat(UUID first, Set<UUID> rest) {
        List<Object> out = new ArrayList<>();
        out.add(first);
        out.addAll(rest);
        return out.toArray();
    }

    @Override
    public Segment create(UUID orgId, UUID userId, String name, Rules rules) {
        Rules ok = checked(orgId, name, rules);
        int count = system.resultQuery("SELECT count(*) FROM marketing.segments WHERE org_id = ?", orgId)
                .fetchOne(0, Integer.class);
        if (count >= MAX_SEGMENTS) {
            throw new ApiException(
                    ProblemCode.CONSTRAINT_VIOLATION, "A business can keep up to " + MAX_SEGMENTS + " segments.");
        }
        UUID id = Ids.newId();
        try {
            transactions.executeWithoutResult(t -> {
                system.execute(
                        "INSERT INTO marketing.segments (id, org_id, name, kind, definition, created_by)"
                                + " VALUES (?, ?, ?, 'DYNAMIC', ?::jsonb, ?)",
                        id,
                        orgId,
                        name.strip(),
                        json.writeValueAsString(ok),
                        userId);
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "segment.created",
                        "marketing.segment",
                        id.toString(),
                        null,
                        null,
                        null));
            });
        } catch (DuplicateKeyException e) {
            throw new ApiException(ProblemCode.CONFLICT, "There is already a segment with that name.");
        }
        return require(orgId, id);
    }

    @Override
    public Segment update(UUID orgId, UUID segmentId, String name, Rules rules) {
        require(orgId, segmentId);
        Rules ok = checked(orgId, name, rules);
        try {
            system.execute(
                    "UPDATE marketing.segments SET name = ?, definition = ?::jsonb, member_count = NULL,"
                            + " computed_at = NULL, updated_at = now() WHERE org_id = ? AND id = ?",
                    name.strip(),
                    json.writeValueAsString(ok),
                    orgId,
                    segmentId);
        } catch (DuplicateKeyException e) {
            throw new ApiException(ProblemCode.CONFLICT, "There is already a segment with that name.");
        }
        return require(orgId, segmentId);
    }

    @Override
    public void delete(UUID orgId, UUID segmentId) {
        require(orgId, segmentId);
        boolean used = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM marketing.campaigns WHERE org_id = ? AND segment_id = ?"
                                + " AND status IN ('DRAFT','SCHEDULED','SENDING'))"
                                + " OR EXISTS (SELECT 1 FROM marketing.automations WHERE org_id = ? AND segment_id = ?)",
                        orgId,
                        segmentId,
                        orgId,
                        segmentId)
                .fetchOne(0, Boolean.class);
        if (used) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "A campaign that is not sent yet or an automation still uses this segment.");
        }
        try {
            system.execute("DELETE FROM marketing.segments WHERE org_id = ? AND id = ?", orgId, segmentId);
        } catch (DataIntegrityViolationException e) {
            throw new ApiException(ProblemCode.CONFLICT, "This segment is still in use.");
        }
    }

    // --- preview ----------------------------------------------------------------------------------------------

    @Override
    public Preview preview(UUID orgId, UUID segmentId) {
        Segment segment = require(orgId, segmentId);
        Preview preview = previewOf(orgId, segment.rules());
        system.execute(
                "UPDATE marketing.segments SET member_count = ?, computed_at = now() WHERE org_id = ? AND id = ?",
                preview.matching(),
                orgId,
                segmentId);
        return preview;
    }

    @Override
    public Preview preview(UUID orgId, Rules rules) {
        return previewOf(orgId, checkedRules(orgId, rules));
    }

    /** Counts, reach and masked samples for rules that are already checked; saves nothing and logs no contact details. */
    private Preview previewOf(UUID orgId, Rules rules) {
        Instant now = Instant.now();
        SegmentSql.Fragment f = SegmentSql.of(rules, now);
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        binds.addAll(f.params());
        int matching = system.resultQuery(
                        "SELECT count(*) FROM crm.customers c WHERE c.org_id = ? AND c.status = 'ACTIVE'"
                                + " AND NOT c.is_blocked AND (" + f.sql() + ")",
                        binds.toArray())
                .fetchOne(0, Integer.class);
        List<Sample> samples = new ArrayList<>();
        for (Record r : system.resultQuery("""
                        SELECT c.id, c.first_name, c.last_name, c.display_name, c.phone_e164, c.email::text AS email,
                               (SELECT count(*) FROM scheduling.appointments a WHERE a.org_id = c.org_id
                                   AND a.customer_id = c.id AND a.status = 'COMPLETED') AS visits,
                               (SELECT max(a.ends_at) FROM scheduling.appointments a WHERE a.org_id = c.org_id
                                   AND a.customer_id = c.id AND a.status = 'COMPLETED') AS last_visit
                          FROM crm.customers c WHERE c.org_id = ? AND c.status = 'ACTIVE' AND NOT c.is_blocked AND (""" + f.sql() + ") ORDER BY c.id LIMIT " + SAMPLES, binds.toArray())
                .fetch()) {
            samples.add(new Sample(
                    r.get("id", UUID.class),
                    maskedName(r),
                    Masks.phone(r.get("phone_e164", String.class)),
                    Masks.email(r.get("email", String.class)),
                    r.get("visits", Integer.class),
                    Outreach.instant(r, "last_visit")));
        }
        List<Reach> reach = new ArrayList<>();
        for (String channel : Marketing.CHANNELS) {
            List<Outreach.Person> people =
                    outreach.people(orgId, Marketing.Audience.CLIENTS, null, now, channel, null, f);
            int suppressed =
                    (int) people.stream().filter(Outreach.Person::suppressed).count();
            reach.add(new Reach(channel, people.size() - suppressed, suppressed));
        }
        return new Preview(matching, reach, samples);
    }

    /** "Meron T.": the given name and the first letter of the last one; a number typed as a name is masked like a phone. */
    static String maskedName(Record r) {
        String first = r.get("first_name", String.class);
        String last = r.get("last_name", String.class);
        String display = r.get("display_name", String.class);
        if (first == null || first.isBlank()) {
            if (display == null || display.isBlank()) return null;
            if (!display.matches("^[^0-9+].*")) return Masks.phone(display.strip());
            String[] words = display.strip().split("\\s+");
            first = words[0];
            last = words.length > 1 ? words[words.length - 1] : null;
        }
        return last == null || last.isBlank()
                ? first.strip()
                : first.strip() + " " + last.strip().substring(0, last.strip().offsetByCodePoints(0, 1)) + ".";
    }
}
