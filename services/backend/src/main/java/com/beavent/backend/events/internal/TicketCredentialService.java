package com.beavent.backend.events.internal;

import com.beavent.backend.discovery.EventReviews;
import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.EventPages;
import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.CalendarLinks;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reading tickets (plan 6.5): a signed-in person's own, a guest's through the key of the order, and the one thing anyone
 * may ask, whether a serial names a good ticket. The rights are in the queries: a person sees the tickets they hold, a
 * guest those of the order their key opens, and nothing else is reachable.
 */
@Component
class TicketCredentialService implements TicketCredentials {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final int LIST_LIMIT = 200;

    private static final String COLUMNS = """
            SELECT t.id, t.serial, t.status, t.order_id, o.number AS order_number, t.unit_index, t.admission_index,
                   t.ticket_type_id, tt.name_i18n::text AS type_name, t.holder_name, t.issued_at, t.voided_at,
                   t.credential_secret_ref, t.holder_user_id, e.transfers_enabled, tt.is_transferable,
                   EXISTS (SELECT 1 FROM events.admissions a WHERE a.ticket_id = t.id) AS used,
                   (SELECT count(*) FROM events.ticket_transfers x WHERE x.ticket_id = t.id AND x.status = 'ACCEPTED')
                     AS accepted_moves,
                   e.id AS event_id, org.slug::text AS org_slug, e.slug::text AS event_slug,
                   occ.id AS occ_id, occ.starts_at, occ.ends_at, occ.doors_open_at, occ.timezone, occ.slot_label,
                   e.format, pl.name AS place_name, pl.landmark AS place_landmark,
                   pl.address_line AS place_address, pl.city AS place_city,
                   ST_Y(pl.geo::geometry) AS place_lat, ST_X(pl.geo::geometry) AS place_lng,
                   aa.name_i18n::text AS area_i18n, aa.name AS area_en,
                   (SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id
                     ORDER BY (x.language_code = e.source_language) DESC LIMIT 1) AS title
              FROM events.tickets t
              JOIN commerce.orders o ON o.id = t.order_id
              JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
              JOIN events.occurrences occ ON occ.id = t.occurrence_id
              JOIN events.events e ON e.id = t.event_id
              JOIN tenant.organizations org ON org.id = t.org_id
              -- a ticket sold before a venue merge keeps the place it was sold with
              LEFT JOIN tenant.places pl ON pl.id = COALESCE(t.sold_at_place_id, occ.place_id)
              LEFT JOIN ref.administrative_areas aa ON aa.id = pl.admin_area_id
            """;

    private final DSLContext system;
    private final SecretBox secrets;
    private final JsonMapper json;
    private final Checkout checkout;
    private final TransferPolicy policy;
    private final EventReviews eventReviews;
    private final CalendarLinks calendarLinks;

    TicketCredentialService(
            @SystemDb DSLContext system,
            SecretBox secrets,
            JsonMapper json,
            Checkout checkout,
            TransferPolicy policy,
            EventReviews eventReviews,
            CalendarLinks calendarLinks) {
        this.eventReviews = eventReviews;
        this.calendarLinks = calendarLinks;
        this.system = system;
        this.secrets = secrets;
        this.json = json;
        this.checkout = checkout;
        this.policy = policy;
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket.");
    }

    /** What happened to tickets by way of offers: the one waiting, and the one accepted (when it left this person). */
    private record Offers(Map<UUID, PendingTransfer> pending, Map<UUID, Moved> moved) {}

    /**
     * The offers of the tickets seen, from the viewer's side: {@code viewer} is the signed-in person, or {@code null} for
     * a guest (whose offers were made without an account).
     */
    private Offers offers(List<Record> rows, UUID viewer) {
        Map<UUID, PendingTransfer> pending = new HashMap<>();
        Map<UUID, Moved> moved = new HashMap<>();
        if (rows.isEmpty()) return new Offers(pending, moved);
        List<Object> ids =
                rows.stream().map(r -> (Object) r.get("id", UUID.class)).toList();
        String marks = String.join(",", ids.stream().map(i -> "?").toList());
        for (Record x : system.resultQuery(
                        "SELECT id, ticket_id, status, to_phone_e164, to_email::text AS to_email, to_name, expires_at,"
                                + " completed_at, from_user_id FROM events.ticket_transfers WHERE ticket_id IN ("
                                + marks
                                + ") AND status IN ('PENDING','ACCEPTED') ORDER BY created_at",
                        ids.toArray())
                .fetch()) {
            if (!Objects.equals(x.get("from_user_id", UUID.class), viewer)) continue;
            UUID ticket = x.get("ticket_id", UUID.class);
            OffsetDateTime expires = x.get("expires_at", OffsetDateTime.class);
            if (x.get("status", String.class).equals("PENDING")) {
                if (expires.toInstant().isAfter(Instant.now())) {
                    pending.put(
                            ticket,
                            new PendingTransfer(
                                    x.get("id", UUID.class),
                                    Destinations.mask(
                                            x.get("to_phone_e164", String.class), x.get("to_email", String.class)),
                                    expires.toInstant()));
                }
            } else {
                moved.put(
                        ticket,
                        new Moved(
                                x.get("completed_at", OffsetDateTime.class).toInstant(),
                                x.get("to_name", String.class)));
            }
        }
        return new Offers(pending, moved);
    }

    /** Whether the viewer no longer holds the ticket: someone else does. */
    private static boolean gone(Record r, UUID viewer) {
        UUID holder = r.get("holder_user_id", UUID.class);
        return viewer == null ? holder != null : !viewer.equals(holder);
    }

    private Ticket view(
            Record r, boolean withSecret, UUID viewer, Offers offers, Map<UUID, EventReviews.State> reviews) {
        UUID id = r.get("id", UUID.class);
        String status = r.get("status", String.class);
        String sealed = r.get("credential_secret_ref", String.class);
        OffsetDateTime issued = r.get("issued_at", OffsetDateTime.class);
        OffsetDateTime voided = r.get("voided_at", OffsetDateTime.class);
        OffsetDateTime starts = r.get("starts_at", OffsetDateTime.class);
        Instant ends = r.get("ends_at", OffsetDateTime.class).toInstant();
        boolean away = gone(r, viewer);
        boolean used = r.get("used", Boolean.class);
        Moved moved = away ? offers.moved().getOrDefault(id, new Moved(issued.toInstant(), null)) : null;
        PendingTransfer pending = away ? null : offers.pending().get(id);
        String blocked = away
                ? TransferPolicy.NOT_VALID
                : policy.blocked(
                        status,
                        used,
                        starts.toInstant(),
                        r.get("transfers_enabled", Boolean.class),
                        r.get("is_transferable", Boolean.class),
                        r.get("accepted_moves", Integer.class),
                        Instant.now());
        return new Ticket(
                id,
                r.get("serial", String.class),
                status,
                r.get("order_id", UUID.class),
                r.get("order_number", String.class),
                r.get("unit_index", Integer.class),
                r.get("admission_index", Integer.class),
                new Type(r.get("ticket_type_id", UUID.class), json.readValue(r.get("type_name", String.class), TEXTS)),
                new Checkout.EventRef(
                        r.get("event_id", UUID.class),
                        r.get("org_slug", String.class),
                        r.get("event_slug", String.class),
                        r.get("title", String.class),
                        r.get("occ_id", UUID.class),
                        starts.toInstant(),
                        r.get("timezone", String.class),
                        r.get("slot_label", String.class)),
                // The name on a ticket that left is the new holder's: not for the one who gave it away to read.
                away ? null : r.get("holder_name", String.class),
                issued.toInstant(),
                voided == null ? null : voided.toInstant(),
                // A taken-back ticket shows no QR: there is nothing left for it to open. Nor does one given away.
                withSecret && !away && status.equals("VALID") && sealed != null ? secrets.open(sealed) : null,
                used,
                blocked,
                pending,
                moved,
                ends,
                instant(r.get("doors_open_at", OffsetDateTime.class)),
                r.get("format", String.class),
                place(r),
                // Only for the person who holds the ticket: a guest, a box-office ticket or one given away has no
                // prompt.
                away || viewer == null || reviews.get(r.get("event_id", UUID.class)) == null
                        ? null
                        : new ReviewPrompt(
                                reviews.get(r.get("event_id", UUID.class)).name()),
                // "Add to calendar", for a good ticket the person still holds, until the date ends.
                !away && status.equals("VALID") && ends.isAfter(Instant.now())
                        ? calendarLinks.path(CalendarLinks.Kind.EVENT_DATE, r.get("occ_id", UUID.class), Instant.now())
                        : null);
    }

    private static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }

    /** The place of the date, landmark first; none for an online-only event (it has no place row). */
    private EventPages.Place place(Record r) {
        String name = r.get("place_name", String.class);
        if (name == null) return null;
        Map<String, String> area = new LinkedHashMap<>();
        String areaJson = r.get("area_i18n", String.class);
        if (areaJson != null) area.putAll(json.readValue(areaJson, TEXTS));
        if (area.isEmpty() && r.get("area_en", String.class) != null) area.put("en", r.get("area_en", String.class));
        return new EventPages.Place(
                name,
                r.get("place_landmark", String.class),
                r.get("place_address", String.class),
                r.get("place_city", String.class),
                area,
                r.get("place_lat", Double.class),
                r.get("place_lng", Double.class));
    }

    private List<Ticket> views(List<Record> rows, boolean withSecret, UUID viewer) {
        Offers offers = offers(rows, viewer);
        Map<UUID, EventReviews.State> reviews = viewer == null
                ? Map.of()
                : eventReviews.states(
                        viewer,
                        rows.stream().map(r -> r.get("event_id", UUID.class)).toList(),
                        Instant.now());
        return rows.stream()
                .map(r -> view(r, withSecret, viewer, offers, reviews))
                .toList();
    }

    private static final String ORDER_BY = " ORDER BY (occ.ends_at < now()),"
            + " CASE WHEN occ.ends_at >= now() THEN occ.starts_at END ASC NULLS LAST, occ.starts_at DESC,"
            + " t.order_id, t.unit_index, t.admission_index";

    @Override
    public List<Ticket> mine(UUID userId, UUID orderId, boolean validOnly) {
        // The tickets the person holds, and those they gave away (shown as such, without a QR).
        StringBuilder sql = new StringBuilder(COLUMNS)
                .append(" WHERE (t.holder_user_id = ? OR EXISTS (SELECT 1 FROM events.ticket_transfers g")
                .append(" WHERE g.ticket_id = t.id AND g.status = 'ACCEPTED' AND g.from_user_id = ?))");
        List<Object> binds = new java.util.ArrayList<>(List.of(userId, userId));
        if (orderId != null) {
            sql.append(" AND t.order_id = ?");
            binds.add(orderId);
        }
        if (validOnly) sql.append(" AND t.status = 'VALID' AND t.holder_user_id = ?");
        if (validOnly) binds.add(userId);
        sql.append(ORDER_BY).append(" LIMIT ").append(LIST_LIMIT);
        return views(system.resultQuery(sql.toString(), binds.toArray()).fetch(), false, userId);
    }

    @Override
    public OnlineAccess online(UUID userId, UUID ticketId) {
        Record r = system.resultQuery("""
                        SELECT a.provider, a.join_url_secret_ref, a.instructions, a.reveal_at
                          FROM events.tickets t
                          JOIN events.occurrences occ ON occ.id = t.occurrence_id
                          JOIN events.online_access a ON a.occurrence_id = occ.id
                         WHERE t.id = ? AND t.holder_user_id = ? AND t.status = 'VALID'
                           AND occ.status <> 'CANCELLED' AND occ.ends_at > now()
                        """, ticketId, userId).fetchOne();
        if (r == null) {
            throw notFound();
        }
        OffsetDateTime reveal = r.get("reveal_at", OffsetDateTime.class);
        boolean open = reveal == null || !reveal.toInstant().isAfter(Instant.now());
        String sealed = r.get("join_url_secret_ref", String.class);
        return new OnlineAccess(
                r.get("provider", String.class),
                open && sealed != null,
                open && sealed != null ? secrets.open(sealed) : null,
                open ? r.get("instructions", String.class) : null,
                open ? null : reveal.toInstant());
    }

    @Override
    public Ticket mineOne(UUID userId, UUID ticketId) {
        Record r = system.resultQuery(
                        COLUMNS + " WHERE t.id = ? AND (t.holder_user_id = ? OR EXISTS (SELECT 1 FROM"
                                + " events.ticket_transfers g WHERE g.ticket_id = t.id AND g.status = 'ACCEPTED'"
                                + " AND g.from_user_id = ?))",
                        ticketId,
                        userId,
                        userId)
                .fetchOne();
        if (r == null) {
            throw notFound();
        }
        return views(List.of(r), true, userId).get(0);
    }

    @Override
    public List<Ticket> ofGuestOrder(UUID orderId, String accessKey) {
        // The order the key opens; a wrong key, an unknown order and a claimed order are all "no such order".
        if (checkout.organizationOfGuestOrder(orderId, accessKey).isEmpty()) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return views(
                system.resultQuery(
                                COLUMNS + " WHERE t.order_id = ?"
                                        + " ORDER BY t.unit_index, t.admission_index, t.order_line_id",
                                orderId)
                        .fetch(),
                true,
                null);
    }

    @Override
    public List<Ticket> ofBoxOfficeOrder(UUID orgId, UUID orderId, boolean withSecret) {
        // No signed-in viewer: a box-office ticket has no holder account, so nothing is offered or moved to anyone.
        return views(
                system.resultQuery(
                                COLUMNS + " WHERE t.org_id = ? AND t.order_id = ? AND o.channel = 'BOX_OFFICE'"
                                        + " ORDER BY t.unit_index, t.admission_index, t.order_line_id",
                                orgId,
                                orderId)
                        .fetch(),
                withSecret,
                null);
    }

    @Override
    public Check check(String serial) {
        String canonical = TicketIssuance.normalizeSerial(serial);
        if (canonical == null) {
            return new Check(false);
        }
        boolean valid = system.resultQuery("""
                        SELECT 1 FROM events.tickets t JOIN events.occurrences occ ON occ.id = t.occurrence_id
                         WHERE t.serial = ? AND t.status = 'VALID' AND occ.status <> 'CANCELLED'
                        """, canonical).fetch().isNotEmpty();
        return new Check(valid);
    }
}
