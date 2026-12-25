package com.beavent.backend.admin.internal;

import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Shared public venues (plan 6.1): the places many organizers can pick for their events, kept by staff with
 * {@code admin.content.manage} in the venue's market (the market whose country the venue is in).
 *
 * <p>An event keeps a <b>reference</b> to the venue ({@code events.occurrences.place_id}), not a copy, so a correction
 * shows on every event held there. To keep a change from quietly moving a published event, an edit of the name, address,
 * landmark, area or coordinates is refused while a live event (published, scheduled, paused or postponed, with a date
 * still to come) is held at the venue, unless the staff member confirms it ({@code confirmLiveEvents}). Archiving a
 * venue takes it off the picker; events already held there keep it. A duplicate is merged into the venue that is kept
 * by {@link VenueMerge}; a merged venue is read here ({@code MERGED}, with the venue it went into) and never changed.
 *
 * <p>The place keeps one name and one landmark in its columns (English, else Amharic: what search and the public
 * readers show) and every language in {@code external_refs.i18n}.
 */
@Component
public class VenueDesk {

    static final String PERMISSION = "admin.content.manage";
    private static final List<String> LANGUAGES = List.of("am", "en", "om");
    private static final TypeReference<Map<String, Map<String, String>>> I18N = new TypeReference<>() {};

    private static final String SELECT = """
            SELECT p.id, m.code AS market_code, p.name, p.landmark, p.address_line, p.city, p.admin_area_id,
                   aa.name AS area_name, ST_Y(p.geo::geometry) AS lat, ST_X(p.geo::geometry) AS lng, p.capacity,
                   p.timezone, p.status, p.merged_into_id, p.updated_at, p.external_refs -> 'i18n' AS i18n,
                   (SELECT count(DISTINCT e.id) FROM events.occurrences o JOIN events.events e ON e.id = o.event_id
                     WHERE o.place_id = p.id AND e.status IN ('SCHEDULED','PUBLISHED','SALES_PAUSED','POSTPONED')
                       AND o.ends_at > now()) AS live_events
              FROM tenant.places p
              JOIN ref.markets m ON m.country_code = p.country_code
              LEFT JOIN ref.administrative_areas aa ON aa.id = p.admin_area_id
             WHERE p.is_public_venue AND p.owner_org_id IS NULL
            """;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final JsonMapper json;

    VenueDesk(@SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Audit audit, JsonMapper json) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.json = json;
    }

    public AdminBodies.Page<AdminBodies.Venue> list(
            StaffAccess staff, String q, String status, String cursor, int limit) {
        staff.require(PERMISSION);
        String wanted = status == null ? "ACTIVE" : status;
        if (!wanted.equals("ACTIVE") && !wanted.equals("ARCHIVED")) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown status: " + status);
        }
        var condition = DSL.condition("p.status = ?", wanted)
                .and(staff.marketFilter(PERMISSION, DSL.field("m.id", UUID.class)));
        if (q != null && !q.isBlank()) {
            String like = "%" + q.strip().replace("%", "").replace("_", "") + "%";
            condition = condition.and(DSL.condition(
                    "(p.name ILIKE ? OR p.landmark ILIKE ? OR p.city ILIKE ? OR p.address_line ILIKE ?"
                            + " OR p.external_refs::text ILIKE ?)",
                    like,
                    like,
                    like,
                    like,
                    like));
        }
        if (cursor != null) {
            condition = condition.and(DSL.condition("p.id < ?", Directory.cursorId(cursor)));
        }
        List<AdminBodies.Venue> rows = system.resultQuery(
                        SELECT + " AND {0} ORDER BY p.id DESC LIMIT {1}", condition, DSL.inline(limit + 1))
                .fetch(this::venue);
        return Directory.page(rows, limit, AdminBodies.Venue::id);
    }

    public AdminBodies.Venue get(StaffAccess staff, UUID id) {
        staff.require(PERMISSION);
        return venue(row(staff, id));
    }

    public AdminBodies.Venue create(StaffAccess staff, AdminBodies.VenueInput in) {
        staff.require(PERMISSION);
        if (in.marketCode() == null || in.marketCode().isBlank()) {
            throw invalid("Choose the market the venue is in.");
        }
        Record market = system.select(MARKETS.ID, MARKETS.COUNTRY_CODE, MARKETS.DEFAULT_TIMEZONE)
                .from(MARKETS)
                .where(MARKETS.CODE.eq(in.marketCode()), staff.marketFilter(PERMISSION, MARKETS.ID))
                .fetchOne();
        if (market == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such market.");
        }
        Fields f = fields(in, market.get(MARKETS.COUNTRY_CODE));
        return transactions.execute(tx -> {
            UUID id = system.resultQuery(
                            """
                            INSERT INTO tenant.places (name, kind, is_public_venue, country_code, admin_area_id, address_line,
                                                       landmark, city, geo, timezone, capacity, external_refs)
                            VALUES (?, 'VENUE', true, ?, ?, ?, ?, ?, CASE WHEN ?::float8 IS NULL THEN NULL
                                    ELSE ST_SetSRID(ST_MakePoint(?::float8, ?::float8), 4326)::geography END,
                                    ?, ?, jsonb_build_object('i18n', ?::jsonb))
                            RETURNING id
                            """,
                            f.name,
                            market.get(MARKETS.COUNTRY_CODE),
                            f.areaId,
                            f.addressLine,
                            f.landmark,
                            f.city,
                            f.lat,
                            f.lng,
                            f.lat,
                            market.get(MARKETS.DEFAULT_TIMEZONE),
                            f.capacity,
                            f.i18nJson(json))
                    .fetchOne(0, UUID.class);
            AdminBodies.Venue created = venue(row(staff, id));
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "venue.created",
                    "tenant.places",
                    id.toString(),
                    Map.of(),
                    snapshot(created),
                    null));
            return created;
        });
    }

    public AdminBodies.Venue update(StaffAccess staff, UUID id, AdminBodies.VenueInput in) {
        staff.require(PERMISSION);
        row(staff, id);
        Fields f = fields(in, countryOf(id));
        return transactions.execute(tx -> {
            // Under the row lock a merge also takes, so a venue cannot be changed while it is being merged.
            String status = lockStatus(id);
            refuseMerged(status);
            if ("ARCHIVED".equals(status)) {
                throw new ApiException(ProblemCode.CONFLICT, "Restore the venue before changing it.");
            }
            AdminBodies.Venue before = venue(row(staff, id));
            system.execute(
                    """
                    UPDATE tenant.places SET name = ?, admin_area_id = ?, address_line = ?, landmark = ?, city = ?,
                           geo = CASE WHEN ?::float8 IS NULL THEN NULL
                                 ELSE ST_SetSRID(ST_MakePoint(?::float8, ?::float8), 4326)::geography END,
                           capacity = ?, external_refs = external_refs || jsonb_build_object('i18n', ?::jsonb),
                           updated_at = now()
                     WHERE id = ?
                    """,
                    f.name,
                    f.areaId,
                    f.addressLine,
                    f.landmark,
                    f.city,
                    f.lat,
                    f.lng,
                    f.lat,
                    f.capacity,
                    f.i18nJson(json),
                    id);
            AdminBodies.Venue after = venue(row(staff, id));
            boolean moved = !Objects.equals(before.name(), after.name())
                    || !Objects.equals(before.landmark(), after.landmark())
                    || !Objects.equals(before.addressLine(), after.addressLine())
                    || !Objects.equals(before.city(), after.city())
                    || !Objects.equals(before.areaId(), after.areaId())
                    || !Objects.equals(before.latitude(), after.latitude())
                    || !Objects.equals(before.longitude(), after.longitude());
            if (moved && before.liveEvents() > 0 && !Boolean.TRUE.equals(in.confirmLiveEvents())) {
                tx.setRollbackOnly();
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        before.liveEvents()
                                + " live event(s) are held at this venue and would show the change. Confirm to go on.");
            }
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "venue.updated",
                    "tenant.places",
                    id.toString(),
                    snapshot(before),
                    snapshot(after),
                    null));
            return after;
        });
    }

    public AdminBodies.Venue archive(StaffAccess staff, UUID id, String reason) {
        return setStatus(staff, id, reason, "ARCHIVED", "venue.archived");
    }

    public AdminBodies.Venue restore(StaffAccess staff, UUID id, String reason) {
        return setStatus(staff, id, reason, "ACTIVE", "venue.restored");
    }

    private AdminBodies.Venue setStatus(StaffAccess staff, UUID id, String reason, String status, String action) {
        staff.require(PERMISSION);
        row(staff, id);
        return transactions.execute(tx -> {
            String was = lockStatus(id);
            refuseMerged(was);
            if (status.equals(was)) {
                return venue(row(staff, id));
            }
            system.execute("UPDATE tenant.places SET status = ?, updated_at = now() WHERE id = ?", status, id);
            AdminBodies.Venue after = venue(row(staff, id));
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    action,
                    "tenant.places",
                    id.toString(),
                    Map.of("status", was),
                    Map.of("status", status),
                    reason.strip()));
            return after;
        });
    }

    // --- helpers ---------------------------------------------------------------------------------------------

    /** The venue's status under a row lock (the one a merge takes), inside the caller's transaction. */
    private String lockStatus(UUID id) {
        return system.resultQuery("SELECT status FROM tenant.places WHERE id = ? FOR UPDATE", id)
                .fetchOne(0, String.class);
    }

    private static void refuseMerged(String status) {
        if ("MERGED".equals(status)) {
            throw new ApiException(ProblemCode.IMMUTABLE, "This venue was merged into another one; change that one.");
        }
    }

    private String countryOf(UUID id) {
        return system.resultQuery("SELECT country_code FROM tenant.places WHERE id = ?", id)
                .fetchOne(0, String.class);
    }

    /** The venue, or 404 when it does not exist or is in a market the staff member does not manage. */
    Record row(StaffAccess staff, UUID id) {
        Record r = system.resultQuery(SELECT + " AND p.id = ?", id).fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such venue.");
        }
        UUID market = system.select(MARKETS.ID)
                .from(MARKETS)
                .where(MARKETS.CODE.eq(r.get("market_code", String.class)))
                .fetchOne(MARKETS.ID);
        staff.requireInMarket(PERMISSION, market);
        return r;
    }

    AdminBodies.Venue venue(Record r) {
        Map<String, Map<String, String>> i18n = Map.of();
        JSONB raw = r.get("i18n", JSONB.class);
        if (raw != null) {
            i18n = json.readValue(raw.data(), I18N);
        }
        return new AdminBodies.Venue(
                r.get("id", UUID.class),
                r.get("market_code", String.class),
                orDefault(i18n.get("name"), r.get("name", String.class)),
                orDefault(i18n.get("landmark"), r.get("landmark", String.class)),
                r.get("address_line", String.class),
                r.get("city", String.class),
                r.get("admin_area_id", UUID.class),
                r.get("area_name", String.class),
                r.get("lat", Double.class),
                r.get("lng", Double.class),
                r.get("capacity", Integer.class),
                i18n.getOrDefault("accessibility", Map.of()),
                r.get("timezone", String.class),
                r.get("status", String.class),
                ((Number) r.get("live_events")).intValue(),
                r.get("updated_at", java.time.OffsetDateTime.class).toInstant(),
                r.get("merged_into_id", UUID.class));
    }

    private static Map<String, String> orDefault(Map<String, String> texts, String column) {
        if (texts != null && !texts.isEmpty()) return texts;
        return column == null ? Map.of() : Map.of("en", column);
    }

    private static Map<String, Object> snapshot(AdminBodies.Venue v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", v.name());
        m.put("landmark", v.landmark());
        m.put("addressLine", v.addressLine());
        m.put("city", v.city());
        m.put("areaId", v.areaId() == null ? null : v.areaId().toString());
        m.put("latitude", v.latitude());
        m.put("longitude", v.longitude());
        m.put("capacity", v.capacity());
        m.put("accessibility", v.accessibility());
        return m;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    /** A text per language within {@code max} characters; empty texts are dropped. */
    private static Map<String, String> text(Map<String, String> value, int max, String what) {
        Map<String, String> out = new LinkedHashMap<>();
        if (value != null) {
            for (String lang : LANGUAGES) {
                String s = value.get(lang);
                if (s != null && !s.isBlank()) {
                    String t = s.strip();
                    if (t.codePointCount(0, t.length()) > max) {
                        throw invalid("Keep " + what + " under " + max + " characters.");
                    }
                    out.put(lang, t);
                }
            }
        }
        return out;
    }

    private static String firstOf(Map<String, String> texts) {
        return texts.isEmpty()
                ? null
                : texts.getOrDefault(
                        "en", texts.getOrDefault("am", texts.values().iterator().next()));
    }

    private record Fields(
            String name,
            String landmark,
            String addressLine,
            String city,
            UUID areaId,
            Double lat,
            Double lng,
            Integer capacity,
            Map<String, Map<String, String>> i18n) {

        String i18nJson(JsonMapper json) {
            return json.writeValueAsString(i18n);
        }
    }

    private Fields fields(AdminBodies.VenueInput in, String countryCode) {
        Map<String, String> name = text(in.name(), 120, "the name");
        if (name.isEmpty()) {
            throw invalid("Give the venue a name (in English or Amharic).");
        }
        Map<String, String> landmark = text(in.landmark(), 200, "the landmark");
        Map<String, String> accessibility = text(in.accessibility(), 500, "the accessibility notes");
        String address = blank(in.addressLine());
        String city = blank(in.city());
        if ((in.latitude() == null) != (in.longitude() == null)) {
            throw invalid("Give both latitude and longitude, or neither.");
        }
        if (landmark.isEmpty() && address == null && in.latitude() == null) {
            throw invalid("Say where it is: a landmark, an address or a point on the map.");
        }
        if (in.areaId() != null) {
            Boolean ok = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM ref.administrative_areas WHERE id = ? AND country_code = ?)",
                            in.areaId(),
                            countryCode)
                    .fetchOne(0, Boolean.class);
            if (!Boolean.TRUE.equals(ok)) {
                throw new ApiException(ProblemCode.REFERENCE_NOT_FOUND, "That area is not in the venue's country.");
            }
        }
        Map<String, Map<String, String>> i18n = new LinkedHashMap<>();
        i18n.put("name", name);
        i18n.put("landmark", landmark);
        i18n.put("accessibility", accessibility);
        return new Fields(
                firstOf(name),
                firstOf(landmark),
                address,
                city,
                in.areaId(),
                in.latitude(),
                in.longitude(),
                in.capacity(),
                i18n);
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
