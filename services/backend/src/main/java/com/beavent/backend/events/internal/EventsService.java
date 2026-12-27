package com.beavent.backend.events.internal;

import com.beavent.backend.discovery.EventReviews;
import com.beavent.backend.discovery.Listings;
import com.beavent.backend.events.EventPages;
import com.beavent.backend.events.Events;
import com.beavent.backend.files.FileAccess;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Events in {@code events.events} and their dates in {@code events.occurrences} (plan 6.1). An event is a draft until
 * it is sent: its dates, place and kind can only change then. A new organizer's first event waits for staff; every
 * other one is published at once or at the time the organizer chose. Every change is audited and the lifecycle
 * changes are published.
 */
@Component
class EventsService implements Events, EventPages {

    private static final Set<String> PROVIDERS =
            Set.of("ZOOM", "GOOGLE_MEET", "YOUTUBE_LIVE", "FACEBOOK_LIVE", "TELEGRAM", "CUSTOM");
    private static final Set<String> REFUND_POLICIES =
            Set.of("NO_REFUNDS", "UNTIL_1_DAY", "UNTIL_7_DAYS", "UNTIL_30_DAYS", "CUSTOM");
    private static final Set<String> LANGUAGES = Set.of("am", "en", "om");
    private static final Set<String> SOURCE_LANGUAGES = Set.of("am", "en");
    private static final int MAX_MULTI_DAY = 14;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;
    private final Outbox outbox;
    private final FileAccess files;
    private final SecretBox secrets;
    private final Listings listings;
    private final TicketsService tickets;
    private final ClassService classes;
    private final EventReviews eventReviews;

    private final int organizerRatingMinReviews;

    EventsService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            Outbox outbox,
            FileAccess files,
            SecretBox secrets,
            Listings listings,
            TicketsService tickets,
            ClassService classes,
            EventReviews eventReviews,
            @org.springframework.beans.factory.annotation.Value("${beavent.events.organizer-rating-min-reviews:3}")
                    int organizerRatingMinReviews) {
        this.eventReviews = eventReviews;
        this.organizerRatingMinReviews = organizerRatingMinReviews;
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
        this.outbox = outbox;
        this.files = files;
        this.secrets = secrets;
        this.listings = listings;
        this.tickets = tickets;
        this.classes = classes;
    }

    // --- shared -----------------------------------------------------------------------------------------------

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static final String EVENT = """
            SELECT e.id, e.org_id, e.slug::text AS slug, e.status, e.kind, e.format, e.source_language, e.currency_code,
                   e.category_id, c.code AS category_code, e.content, e.refund_policy, e.refund_policy_text, e.min_age,
                   e.max_tickets_per_order, e.waitlist_enabled, e.transfers_enabled, e.ask_marketing_consent,
                   e.cover_file_id, e.cover_alt_text_i18n, e.location_id, e.publish_at, e.published_at, e.submitted_at, e.review_note,
                   e.created_at
              FROM events.events e JOIN ref.categories c ON c.id = e.category_id
            """;

    private Record row(UUID orgId, UUID eventId) {
        Record r = system.resultQuery(EVENT + " WHERE e.org_id = ? AND e.id = ?", orgId, eventId)
                .fetchOne();
        if (r == null) {
            throw notFound();
        }
        return r;
    }

    /** The event, locked for the change that follows. */
    private Record lock(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw notFound();
        }
        system.execute("SELECT id FROM events.events WHERE id = ? FOR UPDATE", eventId);
        return row(orgId, eventId);
    }

    private static void editable(Record e, boolean structural) {
        String status = e.get("status", String.class);
        if (status.equals("PENDING_REVIEW")) {
            throw conflict("This event is waiting for review. Take it back to change it.");
        }
        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(status)) {
            throw conflict("This event is over and cannot be changed.");
        }
        if (structural && !status.equals("DRAFT")) {
            throw conflict("The date and place of a published event change through postponing it, not here.");
        }
    }

    private void changed(UUID orgId, UUID userId, UUID eventId, String action, Map<String, Object> after) {
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "event." + action,
                "events.event",
                eventId.toString(),
                null,
                after,
                null));
    }

    private void touch(UUID eventId) {
        system.execute("UPDATE events.events SET updated_at = now() WHERE id = ?", eventId);
    }

    // --- reading ----------------------------------------------------------------------------------------------

    @Override
    public List<SharedVenue> sharedVenues(String query, int limit) {
        String like =
                query == null || query.isBlank() ? "%" : "%" + query.strip().replace("%", "") + "%";
        List<SharedVenue> out = new ArrayList<>();
        for (Record r : system.resultQuery("""
                        SELECT id, name, landmark, city FROM tenant.places
                         WHERE is_public_venue AND status = 'ACTIVE'
                           AND (name ILIKE ? OR landmark ILIKE ? OR city ILIKE ?)
                         ORDER BY name LIMIT ?
                        """, like, like, like, limit).fetch()) {
            out.add(new SharedVenue(
                    r.get("id", UUID.class),
                    r.get("name", String.class),
                    r.get("landmark", String.class),
                    r.get("city", String.class)));
        }
        return out;
    }

    @Override
    public Page list(UUID orgId, Tab tab, String cursor, int limit) {
        Instant now = Instant.now();
        boolean soonest = tab == Tab.UPCOMING;
        String where = switch (tab) {
            case UPCOMING ->
                " AND e.status IN ('SCHEDULED','PUBLISHED','SALES_PAUSED','POSTPONED')"
                        + " AND coalesce(o.ends_at, 'infinity'::timestamptz) > ?::timestamptz";
            case DRAFTS -> " AND e.status IN ('DRAFT','PENDING_REVIEW')";
            case PAST ->
                " AND (e.status IN ('COMPLETED','CANCELLED','ARCHIVED')"
                        + " OR (e.status IN ('PUBLISHED','SALES_PAUSED','POSTPONED')"
                        + " AND o.ends_at <= ?::timestamptz))";
        };
        List<Object> binds = new ArrayList<>();
        binds.add(orgId);
        if (tab != Tab.DRAFTS) binds.add(now.toString());
        String order;
        if (cursor != null && !cursor.isBlank()) {
            List<String> parts = Cursors.decode(cursor, 2);
            if (soonest) {
                where += " AND (coalesce(o.starts_at, 'infinity'::timestamptz), e.id) > (?::timestamptz, ?::uuid)";
            } else {
                where += " AND (e.created_at, e.id) < (?::timestamptz, ?::uuid)";
            }
            binds.add(parts.get(0));
            binds.add(parts.get(1));
        }
        order = soonest
                ? " ORDER BY coalesce(o.starts_at, 'infinity'::timestamptz), e.id"
                : " ORDER BY e.created_at DESC, e.id DESC";
        binds.add(limit + 1);
        List<Record> rows = system.resultQuery("""
                        SELECT e.id, e.slug::text AS slug, e.status, e.kind, e.format, e.cover_file_id, e.created_at,
                               (SELECT t.title FROM events.event_translations t
                                 WHERE t.event_id = e.id ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title,
                               o.starts_at, o.timezone
                          FROM events.events e
                          LEFT JOIN LATERAL (SELECT oc.starts_at, oc.ends_at, oc.timezone FROM events.occurrences oc
                                              WHERE oc.event_id = e.id AND oc.status <> 'CANCELLED'
                                              ORDER BY oc.starts_at LIMIT 1) o ON true
                         WHERE e.org_id = ?""" + where + order + " LIMIT ?", binds.toArray())
                .fetch();
        List<Row> items = new ArrayList<>();
        for (Record r : rows.subList(0, Math.min(limit, rows.size()))) {
            items.add(new Row(
                    r.get("id", UUID.class),
                    r.get("slug", String.class),
                    r.get("title", String.class),
                    r.get("status", String.class),
                    Kind.valueOf(r.get("kind", String.class)),
                    r.get("format", String.class),
                    instant(r, "starts_at"),
                    r.get("timezone", String.class),
                    coverUrl(r.get("cover_file_id", UUID.class)),
                    instant(r, "created_at")));
        }
        String next = null;
        if (rows.size() > limit && !items.isEmpty()) {
            Row last = items.getLast();
            next = Cursors.encode(
                    (soonest
                            ? (last.nextStartsAt() == null
                                    ? "infinity"
                                    : last.nextStartsAt().toString())
                            : last.createdAt().toString()),
                    last.id().toString());
        }
        return new Page(items, next);
    }

    private String coverUrl(UUID fileId) {
        if (fileId == null) return null;
        return files.publicImage(fileId)
                .map(i -> i.variants().getOrDefault("w960", i.url()))
                .orElse(null);
    }

    @Override
    public Optional<Detail> get(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(EVENT + " WHERE e.org_id = ? AND e.id = ?", orgId, eventId)
                .fetchOne();
        return e == null ? Optional.empty() : Optional.of(detail(e));
    }

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};

    private Map<String, String> texts(JSONB value) {
        return value == null ? Map.of() : json.readValue(value.data(), TEXTS);
    }

    @Override
    public Optional<PublicEvent> page(String organizerSlug, String eventSlug) {
        Record e = system.resultQuery(
                        EVENT
                                + " JOIN tenant.organizations o ON o.id = e.org_id"
                                + " WHERE o.slug = ?::citext AND e.slug = ?::citext"
                                + " AND o.status IN ('ACTIVE','ONBOARDING') AND e.visibility IN ('PUBLIC','UNLISTED')"
                                + " AND e.status IN ('PUBLISHED','SALES_PAUSED','POSTPONED','CANCELLED','COMPLETED')",
                        organizerSlug,
                        eventSlug)
                .fetchOne();
        if (e == null) {
            return Optional.empty();
        }
        Detail d = detail(e);
        Record org = system.resultQuery(
                        "SELECT slug::text AS slug, display_name FROM tenant.organizations WHERE id = ?",
                        e.get("org_id", UUID.class))
                .fetchOne();
        Map<String, String> category =
                texts(system.resultQuery("SELECT name_i18n FROM ref.categories WHERE id = ?", d.categoryId())
                        .fetchOne(0, JSONB.class));
        Place place = null;
        if (d.venue() != null && d.venue().placeId() != null) {
            Record p = system.resultQuery("""
                            SELECT p.name, p.landmark, p.address_line, p.city,
                                   ST_Y(p.geo::geometry) AS lat, ST_X(p.geo::geometry) AS lng,
                                   aa.name_i18n AS area_name, aa.name AS area_en
                              FROM tenant.places p
                              LEFT JOIN ref.administrative_areas aa ON aa.id = p.admin_area_id
                             WHERE p.id = ?
                            """, d.venue().placeId()).fetchOne();
            if (p != null) {
                Map<String, String> area = new LinkedHashMap<>(texts(p.get("area_name", JSONB.class)));
                if (area.isEmpty() && p.get("area_en", String.class) != null) {
                    area.put("en", p.get("area_en", String.class));
                }
                place = new Place(
                        p.get("name", String.class),
                        p.get("landmark", String.class),
                        p.get("address_line", String.class),
                        p.get("city", String.class),
                        area,
                        p.get("lat", Double.class),
                        p.get("lng", Double.class));
            }
        }
        Map<String, String> variants = Map.of();
        String cover = null;
        if (d.coverFileId() != null) {
            Optional<FileAccess.PublicImage> image = files.publicImage(d.coverFileId());
            if (image.isPresent()) {
                cover = image.get().variants().getOrDefault("w960", image.get().url());
                variants = image.get().variants();
            }
        }
        Settings s = d.settings();
        var reviews = eventReviews.summaryOf(d.id());
        return Optional.of(new PublicEvent(
                d.id(),
                d.slug(),
                d.status(),
                d.kind(),
                d.format(),
                d.sourceLanguage(),
                d.currency(),
                d.categoryCode(),
                category,
                d.translations(),
                d.content(),
                new PublicSettings(s.refundPolicy(), s.refundPolicyText(), s.minAge(), s.maxTicketsPerOrder()),
                cover,
                variants,
                d.coverFileId() == null ? Map.of() : d.coverAltText(),
                d.schedule(),
                d.pattern(),
                d.occurrenceCount(),
                d.occurrences().stream()
                        .filter(o -> o.endsAt().isAfter(Instant.now()))
                        .toList(),
                place,
                d.venue() == null ? null : d.venue().onlineProvider(),
                organizer(e.get("org_id", UUID.class), org),
                d.publishedAt(),
                classes.publicView(d.id(), Instant.now()),
                reviews.count() == 0 ? null : reviews.average(),
                reviews.count() == 0 ? null : reviews.count(),
                postponement(d.schedule())));
    }

    /** Whether the date on the page was moved, from the record the postponement left (null for a date as first planned). */
    private Postponement postponement(ScheduleView schedule) {
        if (schedule == null) {
            return null;
        }
        Record moved = system.resultQuery(
                        "SELECT lower(o.postponed_from) AS was,"
                                + " (SELECT a.refund_window_ends_at FROM events.lifecycle_actions a"
                                + "   WHERE a.occurrence_id = o.id AND a.kind = 'POSTPONE'"
                                + "   ORDER BY a.created_at DESC LIMIT 1) AS window_ends"
                                + " FROM events.occurrences o WHERE o.id = ? AND o.postponed_from IS NOT NULL",
                        schedule.occurrenceId())
                .fetchOne();
        return moved == null ? null : new Postponement(instant(moved, "was"), instant(moved, "window_ends"));
    }

    /**
     * The organizer as the event page introduces them: how many public events of theirs have taken place, and the
     * average of their events' reviews once there are enough reviews ({@code organizerRatingMinReviews}).
     */
    private Organizer organizer(UUID orgId, Record org) {
        Integer past = system.resultQuery("""
                        SELECT count(*)::int FROM events.events e
                         WHERE e.org_id = ? AND e.visibility = 'PUBLIC' AND e.published_at IS NOT NULL
                           AND e.status IN ('PUBLISHED','SALES_PAUSED','COMPLETED','ARCHIVED')
                           AND EXISTS (SELECT 1 FROM events.occurrences o
                                        WHERE o.event_id = e.id AND o.status <> 'CANCELLED' AND o.ends_at <= now())
                           AND NOT EXISTS (SELECT 1 FROM events.occurrences o
                                            WHERE o.event_id = e.id AND o.status <> 'CANCELLED' AND o.ends_at > now())
                        """, orgId).fetchOne(0, Integer.class);
        var reviews = eventReviews.summaryOfOrganizer(orgId);
        boolean enough = reviews.count() > 0 && reviews.count() >= organizerRatingMinReviews;
        return new Organizer(
                org.get("slug", String.class),
                org.get("display_name", String.class),
                past == null ? 0 : past,
                enough ? reviews.average() : null,
                enough ? reviews.count() : null);
    }

    private Detail detail(Record e) {
        UUID id = e.get("id", UUID.class);
        Map<String, Translation> translations = new LinkedHashMap<>();
        for (Record t : system.resultQuery(
                        "SELECT language_code, title, summary, description, is_machine_translated"
                                + " FROM events.event_translations WHERE event_id = ? ORDER BY language_code",
                        id)
                .fetch()) {
            String description = "";
            JSONB d = t.get("description", JSONB.class);
            if (d != null) {
                var node = json.readTree(d.data());
                description = node.has("text") ? node.get("text").asString() : "";
            }
            translations.put(
                    t.get("language_code", String.class),
                    new Translation(
                            t.get("title", String.class),
                            t.get("summary", String.class),
                            description,
                            t.get("is_machine_translated", Boolean.class)));
        }
        Content content = EventContent.empty();
        JSONB raw = e.get("content", JSONB.class);
        if (raw != null) {
            Content parsed = json.readValue(raw.data(), Content.class);
            content = new Content(
                    parsed.agenda() == null ? List.of() : parsed.agenda(),
                    parsed.lineup() == null ? List.of() : parsed.lineup(),
                    parsed.faqs() == null ? List.of() : parsed.faqs(),
                    parsed.highlights() == null ? List.of() : parsed.highlights(),
                    parsed.links() == null ? List.of() : parsed.links(),
                    parsed.cohosts() == null ? List.of() : parsed.cohosts());
        }
        Settings settings = new Settings(
                e.get("refund_policy", String.class),
                e.get("refund_policy_text", String.class),
                e.get("min_age", Integer.class),
                e.get("max_tickets_per_order", Integer.class),
                e.get("waitlist_enabled", Boolean.class),
                e.get("transfers_enabled", Boolean.class),
                e.get("ask_marketing_consent", Boolean.class));
        Record oc = system.resultQuery(
                        "SELECT o.id, o.starts_at, o.ends_at, o.timezone, o.doors_open_at, o.place_id, p.name AS place_name,"
                                + " p.landmark, a.provider, (a.join_url_secret_ref IS NOT NULL) AS link_set, a.reveal_at,"
                                + " a.instructions"
                                + " FROM events.occurrences o LEFT JOIN tenant.places p ON p.id = o.place_id"
                                + " LEFT JOIN events.online_access a ON a.occurrence_id = o.id"
                                + " WHERE o.event_id = ? ORDER BY (o.ends_at < now()), o.starts_at LIMIT 1",
                        id)
                .fetchOne();
        ScheduleView schedule = oc == null
                ? null
                : new ScheduleView(
                        oc.get("id", UUID.class),
                        instant(oc, "starts_at"),
                        instant(oc, "ends_at"),
                        oc.get("timezone", String.class),
                        instant(oc, "doors_open_at"));
        int occurrenceCount = system.resultQuery("SELECT count(*) FROM events.occurrences WHERE event_id = ?", id)
                .fetchOne(0, Integer.class);
        List<OccurrenceView> occurrences = system.resultQuery(
                        "SELECT id, starts_at, ends_at, slot_label FROM events.occurrences WHERE event_id = ?"
                                + " ORDER BY (ends_at < now()), starts_at LIMIT 30",
                        id)
                .fetch(r -> new OccurrenceView(
                        r.get("id", UUID.class),
                        instant(r, "starts_at"),
                        instant(r, "ends_at"),
                        r.get("slot_label", String.class)));
        Pattern pattern = pattern(id);
        VenueView venue = null;
        if (oc != null && (oc.get("place_id") != null || oc.get("provider") != null)) {
            boolean place = oc.get("place_id") != null;
            boolean online = oc.get("provider") != null;
            UUID location = e.get("location_id", UUID.class);
            venue = new VenueView(
                    place && online ? "HYBRID" : online ? "ONLINE" : location != null ? "OWN_LOCATION" : "SHARED_VENUE",
                    location,
                    oc.get("place_id", UUID.class),
                    oc.get("place_name", String.class),
                    oc.get("landmark", String.class),
                    oc.get("provider", String.class),
                    online && Boolean.TRUE.equals(oc.get("link_set", Boolean.class)),
                    instant(oc, "reveal_at"),
                    oc.get("instructions", String.class));
        }
        UUID cover = e.get("cover_file_id", UUID.class);
        boolean hasTickets = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.ticket_types WHERE event_id = ? AND status <> 'ARCHIVED')",
                        id)
                .fetchOne(0, Boolean.class);
        List<Check> readiness = readiness(e, translations, schedule, venue, hasTickets);
        if (Kind.valueOf(e.get("kind", String.class)) == Kind.CLASS_SERIES) {
            // A class needs its instructor and room (they also give it its place).
            List<Check> withClass = new ArrayList<>(readiness);
            withClass.add(
                    3,
                    new Check(
                            "CLASS",
                            system.resultQuery(
                                            "SELECT EXISTS (SELECT 1 FROM events.class_series WHERE event_id = ?)", id)
                                    .fetchOne(0, Boolean.class),
                            true));
            readiness = withClass;
        }
        return new Detail(
                id,
                e.get("slug", String.class),
                e.get("status", String.class),
                Kind.valueOf(e.get("kind", String.class)),
                e.get("format", String.class),
                e.get("source_language", String.class),
                e.get("currency_code", String.class),
                e.get("category_id", UUID.class),
                e.get("category_code", String.class),
                translations,
                content,
                settings,
                cover,
                coverUrl(cover),
                cover == null ? Map.of() : texts(e.get("cover_alt_text_i18n", JSONB.class)),
                schedule,
                pattern,
                occurrenceCount,
                occurrences,
                venue,
                instant(e, "publish_at"),
                instant(e, "published_at"),
                instant(e, "submitted_at"),
                e.get("review_note", String.class),
                readiness,
                instant(e, "created_at"));
    }

    /** The pattern of a recurring or timed-entry event, read back from its stored rule. */
    private Pattern pattern(UUID eventId) {
        Record r = system.resultQuery(
                        "SELECT rrule, timezone, starts_on::text AS starts_on, until_date::text AS until_date,"
                                + " start_time::text AS start_time, duration_minutes, closes_at::text AS closes_at,"
                                + " slot_minutes, doors_before_minutes,"
                                + " coalesce(array_to_string(exceptions, ','), '') AS skipped"
                                + " FROM events.recurrence_rules WHERE event_id = ?",
                        eventId)
                .fetchOne();
        if (r == null) {
            return null;
        }
        Map<String, String> parts = new LinkedHashMap<>();
        for (String part : r.get("rrule", String.class).split(";")) {
            String[] kv = part.split("=", 2);
            parts.put(kv[0], kv.length > 1 ? kv[1] : "");
        }
        String closes = r.get("closes_at", String.class);
        boolean timed = closes != null;
        String skipped = r.get("skipped", String.class);
        return new Pattern(
                parts.get("FREQ"),
                Integer.parseInt(parts.getOrDefault("INTERVAL", "1")),
                parts.containsKey("BYDAY") ? List.of(parts.get("BYDAY").split(",")) : List.of(),
                LocalDate.parse(r.get("starts_on", String.class)),
                r.get("until_date", String.class) == null ? null : LocalDate.parse(r.get("until_date", String.class)),
                parts.containsKey("COUNT") ? Integer.valueOf(parts.get("COUNT")) : null,
                skipped.isEmpty()
                        ? List.of()
                        : java.util.Arrays.stream(skipped.split(","))
                                .map(LocalDate::parse)
                                .toList(),
                r.get("timezone", String.class),
                LocalTime.parse(r.get("start_time", String.class)),
                timed ? null : r.get("duration_minutes", Integer.class),
                timed ? LocalTime.parse(closes) : null,
                r.get("slot_minutes", Integer.class),
                r.get("doors_before_minutes", Integer.class));
    }

    private List<Check> readiness(
            Record e, Map<String, Translation> translations, ScheduleView schedule, VenueView venue, boolean tickets) {
        String source = e.get("source_language", String.class);
        Translation own = translations.get(source);
        boolean details = own != null
                && own.title() != null
                && own.title().strip().length() >= 3
                && own.summary() != null
                && !own.summary().isBlank();
        boolean both = translations.containsKey("am") && translations.containsKey("en");
        return List.of(
                new Check("DETAILS", details, true),
                new Check("SCHEDULE", schedule != null && schedule.startsAt().isAfter(Instant.now()), true),
                new Check("VENUE", venue != null, true),
                new Check("TICKETS", tickets, false),
                new Check("COVER", e.get("cover_file_id") != null, false),
                new Check("TRANSLATIONS", both, false));
    }

    // --- writing ----------------------------------------------------------------------------------------------

    @Override
    public Detail create(UUID orgId, UUID userId, NewEvent in) {
        String title = in.title() == null ? "" : in.title().strip();
        if (title.length() < 3 || title.length() > 120) {
            throw invalid("Give the event a title of 3 to 120 characters.");
        }
        if (in.kind() == null) {
            throw invalid("Choose how the event runs.");
        }
        if (in.sourceLanguage() == null || !SOURCE_LANGUAGES.contains(in.sourceLanguage())) {
            throw invalid("Write the event in Amharic or English.");
        }
        UUID id = transactions.execute(s -> {
            UUID category = category(in.category());
            Record entity = system.resultQuery(
                            "SELECT id, functional_currency FROM tenant.legal_entities WHERE org_id = ?"
                                    + " ORDER BY is_default DESC, created_at LIMIT 1",
                            orgId)
                    .fetchOne();
            if (entity == null) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION,
                        "Add the business registration details before creating an event.");
            }
            String slug = EventSlugs.unique(
                    title,
                    candidate -> system.resultQuery(
                                    "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND slug = ?::citext)",
                                    orgId,
                                    candidate)
                            .fetchOne(0, Boolean.class));
            UUID eventId = Ids.newId();
            system.execute(
                    """
                    INSERT INTO events.events (id, org_id, legal_entity_id, slug, category_id, kind, source_language,
                                               currency_code, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    eventId,
                    orgId,
                    entity.get("id", UUID.class),
                    slug,
                    category,
                    in.kind().name(),
                    in.sourceLanguage(),
                    entity.get("functional_currency", String.class),
                    userId);
            system.execute(
                    "INSERT INTO events.event_translations (org_id, event_id, language_code, title) VALUES (?, ?, ?, ?)",
                    orgId,
                    eventId,
                    in.sourceLanguage(),
                    title);
            changed(
                    orgId,
                    userId,
                    eventId,
                    "created",
                    Map.of("title", title, "kind", in.kind().name()));
            outbox.publish(new DomainEvent("event", eventId, "event.created", 1, orgId, Map.of("eventId", eventId)));
            return eventId;
        });
        return get(orgId, id).orElseThrow();
    }

    private UUID category(String code) {
        if (code == null || code.isBlank()) {
            throw invalid("Choose a category.");
        }
        UUID id = null;
        UUID asId = null;
        try {
            asId = UUID.fromString(code.strip());
        } catch (IllegalArgumentException notAnId) {
            // a code, not an id
        }
        if (asId != null) {
            id = system.resultQuery("SELECT id FROM ref.categories WHERE kind = 'EVENT' AND is_active AND id = ?", asId)
                    .fetchOne(0, UUID.class);
        } else {
            id = system.resultQuery(
                            "SELECT id FROM ref.categories WHERE kind = 'EVENT' AND is_active AND code = ?",
                            code.strip().toUpperCase(java.util.Locale.ROOT))
                    .fetchOne(0, UUID.class);
        }
        if (id == null) {
            throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That is not an event category.");
        }
        return id;
    }

    @Override
    public Detail saveTranslation(UUID orgId, UUID userId, UUID eventId, String language, Translation t) {
        if (language == null || !LANGUAGES.contains(language)) {
            throw invalid("Choose Amharic, English or Afaan Oromoo.");
        }
        String title = t.title() == null ? "" : t.title().strip();
        if (title.length() < 3 || title.length() > 120) {
            throw invalid("Give the event a title of 3 to 120 characters.");
        }
        String summary = t.summary() == null || t.summary().isBlank()
                ? null
                : t.summary().strip();
        if (summary != null && summary.codePointCount(0, summary.length()) > 280) {
            throw invalid("Keep the summary under 280 characters.");
        }
        String description = t.description() == null ? "" : t.description().strip();
        if (description.codePointCount(0, description.length()) > 8000) {
            throw invalid("Keep the description under 8,000 characters.");
        }
        transactions.executeWithoutResult(s -> {
            editable(lock(orgId, eventId), false);
            system.execute(
                    """
                    INSERT INTO events.event_translations
                      (org_id, event_id, language_code, title, summary, description, is_machine_translated)
                    VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)
                    ON CONFLICT (event_id, language_code) DO UPDATE SET
                      title = excluded.title, summary = excluded.summary, description = excluded.description,
                      is_machine_translated = excluded.is_machine_translated, updated_at = now()
                    """,
                    orgId,
                    eventId,
                    language,
                    title,
                    summary,
                    json.writeValueAsString(Map.of("text", description)),
                    t.machineTranslated());
            touch(eventId);
            changed(orgId, userId, eventId, "translation_saved", Map.of("language", language));
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public Detail saveContent(UUID orgId, UUID userId, UUID eventId, Content content) {
        Content checked = EventContent.check(content);
        transactions.executeWithoutResult(s -> {
            editable(lock(orgId, eventId), false);
            system.execute(
                    "UPDATE events.events SET content = ?::jsonb, updated_at = now() WHERE id = ?",
                    json.writeValueAsString(checked),
                    eventId);
            changed(
                    orgId,
                    userId,
                    eventId,
                    "content_saved",
                    Map.of("agenda", checked.agenda().size()));
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public Detail saveSettings(UUID orgId, UUID userId, UUID eventId, Settings s) {
        if (s.refundPolicy() == null || !REFUND_POLICIES.contains(s.refundPolicy())) {
            throw invalid("Choose a refund policy from the list.");
        }
        String text = s.refundPolicyText() == null || s.refundPolicyText().isBlank()
                ? null
                : s.refundPolicyText().strip();
        if (s.refundPolicy().equals("CUSTOM") && text == null) {
            throw invalid("Write your refund policy.");
        }
        if (text != null && text.length() > 500) {
            throw invalid("Keep the refund policy under 500 characters.");
        }
        if (s.minAge() != null && (s.minAge() < 0 || s.minAge() > 25)) {
            throw invalid("The age limit is from 0 to 25.");
        }
        if (s.maxTicketsPerOrder() < 1 || s.maxTicketsPerOrder() > 500) {
            throw invalid("An order can hold 1 to 500 tickets.");
        }
        transactions.executeWithoutResult(tx -> {
            editable(lock(orgId, eventId), false);
            boolean hadWaitlist = system.resultQuery("SELECT waitlist_enabled FROM events.events WHERE id = ?", eventId)
                    .fetchOne(0, Boolean.class);
            system.execute(
                    """
                    UPDATE events.events SET refund_policy = ?, refund_policy_text = ?, min_age = ?,
                           max_tickets_per_order = ?, waitlist_enabled = ?, transfers_enabled = ?,
                           ask_marketing_consent = ?, updated_at = now()
                     WHERE id = ?
                    """,
                    s.refundPolicy(),
                    s.refundPolicy().equals("CUSTOM") ? text : null,
                    s.minAge(),
                    s.maxTicketsPerOrder(),
                    s.waitlist(),
                    s.transfers(),
                    s.askMarketingConsent(),
                    eventId);
            changed(orgId, userId, eventId, "settings_saved", Map.of("refundPolicy", s.refundPolicy()));
            // The waitlist turned off (B7): the people still waiting are told and their entries close; open offers stay
            // until they are used or run out.
            if (hadWaitlist && !s.waitlist()) {
                int closed = EventWaitlistService.closeWaiting(system, outbox, orgId, eventId);
                changed(orgId, userId, eventId, "waitlist_closed", Map.of("entriesClosed", closed));
            }
        });
        return get(orgId, eventId).orElseThrow();
    }

    private static final int MAX_ALT_TEXT = 300;
    private static final java.util.regex.Pattern ALT_LANGUAGE = java.util.regex.Pattern.compile("^[a-z]{2,3}$");

    /** The alternative text per language as the gallery items carry it: at most 300 characters each, blanks dropped. */
    private static Map<String, String> coverAlt(Map<String, String> text) {
        Map<String, String> clean = new LinkedHashMap<>();
        if (text == null) return clean;
        if (text.size() > 20) throw invalid("altText has too many languages.");
        text.forEach((language, value) -> {
            if (language == null
                    || !ALT_LANGUAGE.matcher(language).matches()
                    || value == null
                    || value.length() > MAX_ALT_TEXT) {
                throw invalid("Invalid altText (" + language + ").");
            }
            if (!value.isBlank()) clean.put(language, value.strip());
        });
        return clean;
    }

    @Override
    public Detail saveCover(UUID orgId, UUID userId, UUID eventId, UUID fileId, Map<String, String> altText) {
        String alt = json.writeValueAsString(fileId == null ? Map.of() : coverAlt(altText));
        if (fileId != null) {
            boolean ours =
                    files.publicImage(fileId).map(i -> orgId.equals(i.orgId())).orElse(false);
            if (!ours) {
                throw new ApiException(
                        ProblemCode.REFERENCE_NOT_FOUND,
                        "Upload the picture to this organization first, and wait for it to be ready.");
            }
        }
        transactions.executeWithoutResult(s -> {
            editable(lock(orgId, eventId), false);
            system.execute(
                    "UPDATE events.events SET cover_file_id = ?, cover_alt_text_i18n = ?::jsonb, updated_at = now()"
                            + " WHERE id = ?",
                    fileId,
                    alt,
                    eventId);
            changed(orgId, userId, eventId, "cover_saved", Map.of("set", fileId != null));
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public Detail saveSchedule(UUID orgId, UUID userId, UUID eventId, Schedule in, Instant now) {
        if (in.startsAt() == null || in.endsAt() == null || in.timezone() == null) {
            throw invalid("Give the start, the end and the time zone.");
        }
        ZoneId zone;
        try {
            zone = ZoneId.of(in.timezone());
        } catch (java.time.DateTimeException e) {
            throw invalid("That is not a time zone.");
        }
        if (!in.endsAt().isAfter(in.startsAt())) {
            throw invalid("The event must end after it starts.");
        }
        if (in.startsAt().isBefore(now)) {
            throw invalid("Choose a start in the future.");
        }
        if (in.doorsOpenAt() != null && in.doorsOpenAt().isAfter(in.startsAt())) {
            throw invalid("Doors cannot open after the start.");
        }
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            editable(e, true);
            Kind kind = Kind.valueOf(e.get("kind", String.class));
            if (kind == Kind.RECURRING || kind == Kind.TIMED_ENTRY || kind == Kind.CLASS_SERIES) {
                throw invalid("This event repeats: set its pattern instead of one date.");
            }
            var startDay = in.startsAt().atZone(zone).toLocalDate();
            var endDay = in.endsAt().atZone(zone).toLocalDate();
            if (kind == Kind.SINGLE
                    && Duration.between(in.startsAt(), in.endsAt()).compareTo(Duration.ofHours(24)) > 0) {
                throw invalid("A single event lasts up to 24 hours. Choose a multi-day event for longer.");
            }
            if (kind == Kind.MULTI_DAY) {
                if (!endDay.isAfter(startDay)) {
                    throw invalid("A multi-day event runs over more than one day.");
                }
                if (java.time.temporal.ChronoUnit.DAYS.between(startDay, endDay) + 1 > MAX_MULTI_DAY) {
                    throw invalid("A multi-day event lasts up to " + MAX_MULTI_DAY + " days.");
                }
            }
            UUID occurrence = system.resultQuery(
                            "SELECT id FROM events.occurrences WHERE event_id = ? ORDER BY starts_at LIMIT 1", eventId)
                    .fetchOne(0, UUID.class);
            if (occurrence == null) {
                system.execute(
                        "INSERT INTO events.occurrences (id, org_id, event_id, starts_at, ends_at, timezone, doors_open_at)"
                                + " VALUES (?, ?, ?, ?::timestamptz, ?::timestamptz, ?, ?::timestamptz)",
                        Ids.newId(),
                        orgId,
                        eventId,
                        in.startsAt().toString(),
                        in.endsAt().toString(),
                        in.timezone(),
                        in.doorsOpenAt() == null ? null : in.doorsOpenAt().toString());
            } else {
                system.execute(
                        "UPDATE events.occurrences SET starts_at = ?::timestamptz, ends_at = ?::timestamptz, timezone = ?,"
                                + " doors_open_at = ?::timestamptz, updated_at = now() WHERE id = ?",
                        in.startsAt().toString(),
                        in.endsAt().toString(),
                        in.timezone(),
                        in.doorsOpenAt() == null ? null : in.doorsOpenAt().toString(),
                        occurrence);
            }
            tickets.sync(orgId, eventId);
            touch(eventId);
            changed(
                    orgId,
                    userId,
                    eventId,
                    "schedule_saved",
                    Map.of("startsAt", in.startsAt().toString()));
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public Detail savePattern(UUID orgId, UUID userId, UUID eventId, Pattern in, Instant now) {
        if (in == null || in.timezone() == null) {
            throw invalid("Give the pattern and the time zone.");
        }
        ZoneId zone;
        try {
            zone = ZoneId.of(in.timezone());
        } catch (java.time.DateTimeException e) {
            throw invalid("That is not a time zone.");
        }
        LocalDate today = now.atZone(zone).toLocalDate();
        transactions.executeWithoutResult(s -> {
            // The new dates carry over the place the event is held at. Hold that place (FOR SHARE) before the event,
            // in the order a venue merge takes its locks (the venue, then the event): a merge then either finishes
            // first, and the place read below is the venue kept, or waits and moves the new dates too.
            UUID heldAt = system.resultQuery(
                            "SELECT place_id FROM events.occurrences WHERE event_id = ? ORDER BY starts_at LIMIT 1",
                            eventId)
                    .fetchOptional(0, UUID.class)
                    .orElse(null);
            if (heldAt != null) {
                system.execute("SELECT id FROM tenant.places WHERE id = ? FOR SHARE", heldAt);
            }
            Record e = lock(orgId, eventId);
            editable(e, true);
            Kind kind = Kind.valueOf(e.get("kind", String.class));
            EventPattern.Checked checked = EventPattern.check(kind, in, today);
            List<EventPattern.Slot> slots = EventPattern.expand(checked);
            if (!slots.getFirst().startsAt().isAfter(now)) {
                throw invalid("Choose a first date in the future.");
            }
            // The place and the online link already chosen carry over to the new dates.
            Record old = system.resultQuery(
                            "SELECT o.place_id, a.provider, a.join_url_secret_ref, a.instructions"
                                    + " FROM events.occurrences o LEFT JOIN events.online_access a ON a.occurrence_id = o.id"
                                    + " WHERE o.event_id = ? ORDER BY o.starts_at LIMIT 1",
                            eventId)
                    .fetchOne();
            UUID placeNow = old == null ? null : old.get("place_id", UUID.class);
            if (!java.util.Objects.equals(placeNow, heldAt)) {
                // The place changed between the first read and the locks (a merge, or another edit): start again.
                throw conflict("Where this event is held changed while saving. Try again.");
            }
            // A draft has sold nothing, so its buckets go with its dates and are made again below.
            system.execute("DELETE FROM events.inventory_buckets WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.occurrences WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.recurrence_rules WHERE event_id = ?", eventId);
            UUID rule = Ids.newId();
            List<LocalDate> dates = EventPattern.dates(checked);
            system.execute(
                    "INSERT INTO events.recurrence_rules (id, org_id, event_id, rrule, timezone, starts_on, until_date,"
                            + " start_time, duration_minutes, exceptions, generated_through, closes_at, slot_minutes,"
                            + " doors_before_minutes) VALUES (?, ?, ?, ?, ?, ?::date, ?::date, ?::time, ?,"
                            + " string_to_array(?, ',')::date[], ?::date, ?::time, ?, ?)",
                    rule,
                    orgId,
                    eventId,
                    EventPattern.rrule(checked),
                    zone.getId(),
                    checked.startsOn().toString(),
                    checked.until() == null ? null : checked.until().toString(),
                    checked.startTime().toString(),
                    checked.durationMinutes(),
                    checked.skip().stream().map(LocalDate::toString).collect(java.util.stream.Collectors.joining(",")),
                    dates.getLast().toString(),
                    checked.closesAt() == null ? null : checked.closesAt().toString(),
                    checked.slotMinutes(),
                    checked.doorsBeforeMinutes());
            String placeId = old == null || old.get("place_id") == null
                    ? null
                    : old.get("place_id", UUID.class).toString();
            for (int from = 0; from < slots.size(); from += 400) {
                List<EventPattern.Slot> chunk = slots.subList(from, Math.min(slots.size(), from + 400));
                StringBuilder sql = new StringBuilder(
                        "INSERT INTO events.occurrences (id, org_id, event_id, recurrence_rule_id, starts_at, ends_at,"
                                + " timezone, doors_open_at, place_id, slot_label) VALUES ");
                List<Object> binds = new ArrayList<>();
                for (int i = 0; i < chunk.size(); i++) {
                    EventPattern.Slot slot = chunk.get(i);
                    sql.append(i == 0 ? "" : ", ")
                            .append("(?, ?, ?, ?, ?::timestamptz, ?::timestamptz, ?, ?::timestamptz, ?::uuid, ?)");
                    binds.add(Ids.newId());
                    binds.add(orgId);
                    binds.add(eventId);
                    binds.add(rule);
                    binds.add(slot.startsAt().toString());
                    binds.add(slot.endsAt().toString());
                    binds.add(zone.getId());
                    binds.add(
                            slot.doorsOpenAt() == null
                                    ? null
                                    : slot.doorsOpenAt().toString());
                    binds.add(placeId);
                    binds.add(slot.label());
                }
                system.execute(sql.toString(), binds.toArray());
            }
            if (old != null && old.get("provider") != null) {
                system.execute(
                        "INSERT INTO events.online_access (org_id, occurrence_id, provider, join_url_secret_ref, instructions)"
                                + " SELECT ?, o.id, ?, ?, ? FROM events.occurrences o WHERE o.event_id = ?",
                        orgId,
                        old.get("provider", String.class),
                        old.get("join_url_secret_ref", String.class),
                        old.get("instructions", String.class),
                        eventId);
            }
            tickets.sync(orgId, eventId);
            // The instructor and room of a class are held again for the new dates (or the pattern is refused).
            if (kind == Kind.CLASS_SERIES) {
                classes.reapply(orgId, eventId, now);
            }
            touch(eventId);
            changed(
                    orgId,
                    userId,
                    eventId,
                    "pattern_saved",
                    Map.of("dates", dates.size(), "occurrences", slots.size()));
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public Detail saveVenue(UUID orgId, UUID userId, UUID eventId, Venue venue) {
        boolean place = venue.locationId() != null || venue.placeId() != null;
        if (venue.locationId() != null && venue.placeId() != null) {
            throw invalid("Choose your own place or a shared venue, not both.");
        }
        if (!place && venue.online() == null) {
            throw invalid("Say where the event is: a place, online, or both.");
        }
        Online online = venue.online();
        if (online != null) {
            if (online.provider() == null || !PROVIDERS.contains(online.provider())) {
                throw invalid("Choose where the online event is held.");
            }
            if (online.instructions() != null && online.instructions().length() > 500) {
                throw invalid("Keep the instructions under 500 characters.");
            }
            if (online.url() != null && !online.url().matches("^https?://[^\\s]{3,500}$")) {
                throw invalid("The link starts with http:// or https://.");
            }
        }
        transactions.executeWithoutResult(s -> {
            if (venue.placeId() != null) {
                // The shared venue before the event, in the order a venue merge locks them, so the two cannot deadlock.
                system.execute("SELECT id FROM tenant.places WHERE id = ? FOR SHARE", venue.placeId());
            }
            Record e = lock(orgId, eventId);
            editable(e, true);
            Kind kind = Kind.valueOf(e.get("kind", String.class));
            if (kind == Kind.CLASS_SERIES) {
                throw invalid(
                        "A class is held at your place with its instructor and room: set them in the class step.");
            }
            if (online != null && online.revealAt() != null && (kind == Kind.RECURRING || kind == Kind.TIMED_ENTRY)) {
                throw invalid("The link of a repeating event shows as soon as a person has a ticket.");
            }
            boolean dated = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.occurrences WHERE event_id = ?)", eventId)
                    .fetchOne(0, Boolean.class);
            if (!dated) {
                throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "Set the date and time first.");
            }
            UUID placeId = null;
            UUID locationId = null;
            if (venue.locationId() != null) {
                Record l = system.resultQuery(
                                "SELECT place_id FROM tenant.locations WHERE org_id = ? AND id = ? AND status = 'ACTIVE'",
                                orgId,
                                venue.locationId())
                        .fetchOne();
                if (l == null) {
                    throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That place is not one of yours.");
                }
                locationId = venue.locationId();
                placeId = l.get("place_id", UUID.class);
            } else if (venue.placeId() != null) {
                // A share lock: a venue merge (which locks the venue for update) either sees this event's dates or
                // makes this check fail once the venue is merged.
                boolean shared = system.resultQuery(
                                "SELECT 1 FROM tenant.places WHERE id = ? AND is_public_venue AND status = 'ACTIVE'"
                                        + " FOR SHARE",
                                venue.placeId())
                        .fetchOptional()
                        .isPresent();
                if (!shared) {
                    throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That is not a shared venue.");
                }
                placeId = venue.placeId();
            }
            // Every date of the event is held at the same place and online in the same way.
            system.execute(
                    "UPDATE events.occurrences SET place_id = ?, updated_at = now() WHERE event_id = ?",
                    placeId,
                    eventId);
            system.execute("UPDATE events.events SET location_id = ? WHERE id = ?", locationId, eventId);
            if (online == null) {
                system.execute(
                        "DELETE FROM events.online_access WHERE occurrence_id IN"
                                + " (SELECT id FROM events.occurrences WHERE event_id = ?)",
                        eventId);
            } else {
                String sealed =
                        online.url() == null ? null : secrets.seal(online.url().strip());
                String existing = system.resultQuery(
                                "SELECT a.join_url_secret_ref FROM events.online_access a"
                                        + " JOIN events.occurrences o ON o.id = a.occurrence_id WHERE o.event_id = ?"
                                        + " ORDER BY o.starts_at LIMIT 1",
                                eventId)
                        .fetchOne(0, String.class);
                if (sealed == null && existing == null) {
                    throw invalid("Give the link people will use to join.");
                }
                system.execute(
                        """
                        INSERT INTO events.online_access (org_id, occurrence_id, provider, join_url_secret_ref, instructions, reveal_at)
                        SELECT ?, o.id, ?, ?, ?, ?::timestamptz FROM events.occurrences o WHERE o.event_id = ?
                        ON CONFLICT (occurrence_id) DO UPDATE SET provider = excluded.provider,
                          join_url_secret_ref = excluded.join_url_secret_ref,
                          instructions = excluded.instructions, reveal_at = excluded.reveal_at
                        """,
                        orgId,
                        online.provider(),
                        sealed == null ? existing : sealed,
                        online.instructions() == null || online.instructions().isBlank()
                                ? null
                                : online.instructions().strip(),
                        online.revealAt() == null ? null : online.revealAt().toString(),
                        eventId);
            }
            String format = place && online != null ? "HYBRID" : online != null ? "ONLINE" : "IN_PERSON";
            system.execute("UPDATE events.events SET format = ?, updated_at = now() WHERE id = ?", format, eventId);
            changed(orgId, userId, eventId, "venue_saved", Map.of("format", format));
        });
        return get(orgId, eventId).orElseThrow();
    }

    // --- lifecycle --------------------------------------------------------------------------------------------

    @Override
    public Detail submit(UUID orgId, UUID userId, UUID eventId, Instant publishAt, Instant now) {
        if (publishAt != null
                && (publishAt.isBefore(now.minusSeconds(60)) || publishAt.isAfter(now.plus(Duration.ofDays(365))))) {
            throw invalid("Choose a publishing time from now to a year ahead.");
        }
        String after = transactions.execute(s -> {
            Record e = lock(orgId, eventId);
            String status = e.get("status", String.class);
            if (!status.equals("DRAFT")) {
                throw conflict("This event was already sent.");
            }
            Detail d = detail(e);
            List<String> missing = d.readiness().stream()
                    .filter(c -> c.required() && !c.met())
                    .map(Check::code)
                    .toList();
            if (!missing.isEmpty()) {
                throw new ApiException(
                        ProblemCode.CONSTRAINT_VIOLATION, "Not ready yet: " + String.join(", ", missing) + ".");
            }
            if (publishAt != null
                    && d.schedule() != null
                    && !publishAt.isBefore(d.schedule().startsAt())) {
                throw invalid("Publish before the event starts.");
            }
            boolean reviewed = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND published_at IS NOT NULL)",
                            orgId)
                    .fetchOne(0, Boolean.class);
            if (!reviewed) {
                system.execute(
                        "UPDATE events.events SET status = 'PENDING_REVIEW', submitted_at = ?::timestamptz, publish_at = ?::timestamptz,"
                                + " review_note = NULL, updated_at = now() WHERE id = ?",
                        now.toString(),
                        publishAt == null ? null : publishAt.toString(),
                        eventId);
                outbox.publish(
                        new DomainEvent("event", eventId, "event.submitted", 1, orgId, Map.of("eventId", eventId)));
                changed(orgId, userId, eventId, "submitted", Map.of("review", true));
                return "PENDING_REVIEW";
            }
            String result = publish(orgId, eventId, publishAt, now);
            changed(orgId, userId, eventId, "published", Map.of("status", result));
            return result;
        });
        if ("PUBLISHED".equals(after)) {
            listings.refreshEvent(eventId, now);
        }
        return get(orgId, eventId).orElseThrow();
    }

    /** Puts the event live (or on the calendar for its publishing time). Runs inside a transaction. */
    private String publish(UUID orgId, UUID eventId, Instant publishAt, Instant now) {
        if (publishAt != null && publishAt.isAfter(now)) {
            system.execute(
                    "UPDATE events.events SET status = 'SCHEDULED', publish_at = ?::timestamptz, updated_at = now() WHERE id = ?",
                    publishAt.toString(),
                    eventId);
            return "SCHEDULED";
        }
        system.execute(
                "UPDATE events.events SET status = 'PUBLISHED', published_at = ?::timestamptz, publish_at = NULL,"
                        + " updated_at = now() WHERE id = ?",
                now.toString(),
                eventId);
        outbox.publish(new DomainEvent("event", eventId, "event.published", 1, orgId, Map.of("eventId", eventId)));
        return "PUBLISHED";
    }

    @Override
    public Detail withdraw(UUID orgId, UUID userId, UUID eventId) {
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            if (!e.get("status", String.class).equals("PENDING_REVIEW")) {
                throw conflict("This event is not waiting for review.");
            }
            system.execute(
                    "UPDATE events.events SET status = 'DRAFT', submitted_at = NULL, updated_at = now() WHERE id = ?",
                    eventId);
            changed(orgId, userId, eventId, "withdrawn", Map.of());
        });
        return get(orgId, eventId).orElseThrow();
    }

    @Override
    public void delete(UUID orgId, UUID userId, UUID eventId) {
        transactions.executeWithoutResult(s -> {
            Record e = lock(orgId, eventId);
            if (!e.get("status", String.class).equals("DRAFT")) {
                throw conflict("Only a draft can be deleted.");
            }
            // A draft has sold nothing: its capacity buckets, ticket types and dates go, and with them the instructor
            // and room a class held (their reservations are the dates' own).
            system.execute("DELETE FROM events.inventory_buckets WHERE event_id = ?", eventId);
            // What buyers are asked, the codes and the add-ons of a draft (plan 6.4) go with it.
            system.execute("DELETE FROM events.event_questions WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.access_codes WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.extras WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.ticket_types WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.occurrences WHERE event_id = ?", eventId);
            system.execute("DELETE FROM events.events WHERE id = ?", eventId);
            changed(orgId, userId, eventId, "deleted", Map.of());
        });
    }

    // --- staff ------------------------------------------------------------------------------------------------

    @Override
    public UUID marketOf(UUID eventId) {
        return system.resultQuery(
                        "SELECT o.home_market_id FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id WHERE e.id = ?",
                        eventId)
                .fetchOne(0, UUID.class);
    }

    @Override
    public UUID organizationOf(UUID eventId) {
        return system.resultQuery("SELECT org_id FROM events.events WHERE id = ?", eventId)
                .fetchOne(0, UUID.class);
    }

    @Override
    public List<Review> forReview(List<UUID> ids) {
        if (ids.isEmpty()) return List.of();
        Map<UUID, Review> byId = new LinkedHashMap<>();
        for (Record r :
                system.resultQuery("""
                        SELECT e.id, e.org_id, o.display_name AS organizer, e.status, e.kind, c.code AS category_code,
                               e.submitted_at, e.review_note,
                               (SELECT t.title FROM events.event_translations t
                                 WHERE t.event_id = e.id ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title,
                               oc.starts_at, oc.timezone
                          FROM events.events e
                          JOIN tenant.organizations o ON o.id = e.org_id
                          JOIN ref.categories c ON c.id = e.category_id
                          LEFT JOIN LATERAL (SELECT x.starts_at, x.timezone FROM events.occurrences x
                                              WHERE x.event_id = e.id ORDER BY x.starts_at LIMIT 1) oc ON true
                         WHERE e.id = ANY(?::uuid[])
                        """, (Object) ids.toArray(UUID[]::new)).fetch()) {
            byId.put(
                    r.get("id", UUID.class),
                    new Review(
                            r.get("id", UUID.class),
                            r.get("org_id", UUID.class),
                            r.get("organizer", String.class),
                            r.get("title", String.class),
                            r.get("status", String.class),
                            Kind.valueOf(r.get("kind", String.class)),
                            instant(r, "starts_at"),
                            r.get("timezone", String.class),
                            r.get("category_code", String.class),
                            instant(r, "submitted_at"),
                            r.get("review_note", String.class)));
        }
        List<Review> out = new ArrayList<>();
        for (UUID id : ids) {
            if (byId.containsKey(id)) out.add(byId.get(id));
        }
        return out;
    }

    @Override
    public Review decide(UUID eventId, UUID staffUserId, Decision decision, String reason, Instant now) {
        String[] result = new String[1];
        UUID orgId = transactions.execute(s -> {
            Record e = system.resultQuery(
                            "SELECT org_id, status, publish_at FROM events.events WHERE id = ? FOR UPDATE", eventId)
                    .fetchOne();
            if (e == null) {
                throw notFound();
            }
            if (!"PENDING_REVIEW".equals(e.get("status", String.class))) {
                throw conflict("This event is not waiting for review.");
            }
            UUID org = e.get("org_id", UUID.class);
            if (decision == Decision.APPROVE) {
                Instant publishAt = instant(e, "publish_at");
                result[0] = publish(org, eventId, publishAt, now);
                system.execute(
                        "UPDATE events.events SET reviewed_at = ?::timestamptz, reviewed_by = ?, review_note = NULL WHERE id = ?",
                        now.toString(),
                        staffUserId,
                        eventId);
            } else {
                system.execute(
                        "UPDATE events.events SET status = 'DRAFT', reviewed_at = ?::timestamptz, reviewed_by = ?, review_note = ?,"
                                + " submitted_at = NULL, updated_at = now() WHERE id = ?",
                        now.toString(),
                        staffUserId,
                        reason,
                        eventId);
                outbox.publish(new DomainEvent(
                        "event", eventId, "event.rejected", 1, org, Map.of("eventId", eventId, "reason", reason)));
                result[0] = "DRAFT";
            }
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staffUserId,
                    org,
                    "event." + decision.name().toLowerCase(java.util.Locale.ROOT),
                    "events.event",
                    eventId.toString(),
                    Map.of("status", "PENDING_REVIEW"),
                    Map.of("status", result[0]),
                    reason));
            return org;
        });
        if ("PUBLISHED".equals(result[0])) {
            listings.refreshEvent(eventId, now);
        }
        return forReview(List.of(eventId)).getFirst();
    }

    @Override
    public int publishDue(Instant now) {
        List<UUID> due = system.resultQuery(
                        "SELECT id FROM events.events WHERE status = 'SCHEDULED' AND publish_at <= ?::timestamptz ORDER BY publish_at LIMIT 50",
                        now.toString())
                .fetch(0, UUID.class);
        int published = 0;
        for (UUID id : due) {
            Boolean ok = transactions.execute(s -> {
                UUID org = system.resultQuery(
                                "SELECT org_id FROM events.events WHERE id = ? AND status = 'SCHEDULED' FOR UPDATE SKIP LOCKED",
                                id)
                        .fetchOne(0, UUID.class);
                if (org == null) return false;
                publish(org, id, null, now);
                return true;
            });
            if (Boolean.TRUE.equals(ok)) {
                published++;
                listings.refreshEvent(id, now);
            }
        }
        return published;
    }
}
