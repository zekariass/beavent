package com.beavent.backend.events.internal;

import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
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
                   t.credential_secret_ref,
                   e.id AS event_id, org.slug::text AS org_slug, e.slug::text AS event_slug,
                   occ.id AS occ_id, occ.starts_at, occ.timezone, occ.slot_label,
                   (SELECT x.title FROM events.event_translations x WHERE x.event_id = e.id
                     ORDER BY (x.language_code = e.source_language) DESC LIMIT 1) AS title
              FROM events.tickets t
              JOIN commerce.orders o ON o.id = t.order_id
              JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
              JOIN events.occurrences occ ON occ.id = t.occurrence_id
              JOIN events.events e ON e.id = t.event_id
              JOIN tenant.organizations org ON org.id = t.org_id
            """;

    private final DSLContext system;
    private final SecretBox secrets;
    private final JsonMapper json;
    private final Checkout checkout;

    TicketCredentialService(@SystemDb DSLContext system, SecretBox secrets, JsonMapper json, Checkout checkout) {
        this.system = system;
        this.secrets = secrets;
        this.json = json;
        this.checkout = checkout;
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such ticket.");
    }

    private Ticket view(Record r, boolean withSecret) {
        String status = r.get("status", String.class);
        String sealed = r.get("credential_secret_ref", String.class);
        OffsetDateTime issued = r.get("issued_at", OffsetDateTime.class);
        OffsetDateTime voided = r.get("voided_at", OffsetDateTime.class);
        OffsetDateTime starts = r.get("starts_at", OffsetDateTime.class);
        return new Ticket(
                r.get("id", UUID.class),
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
                r.get("holder_name", String.class),
                issued.toInstant(),
                voided == null ? null : voided.toInstant(),
                // A taken-back ticket shows no QR: there is nothing left for it to open.
                withSecret && status.equals("VALID") && sealed != null ? secrets.open(sealed) : null);
    }

    private static final String ORDER_BY = " ORDER BY (occ.ends_at < now()),"
            + " CASE WHEN occ.ends_at >= now() THEN occ.starts_at END ASC NULLS LAST, occ.starts_at DESC,"
            + " t.order_id, t.unit_index, t.admission_index";

    @Override
    public List<Ticket> mine(UUID userId, UUID orderId, boolean validOnly) {
        StringBuilder sql = new StringBuilder(COLUMNS).append(" WHERE t.holder_user_id = ?");
        List<Object> binds = new java.util.ArrayList<>(List.of(userId));
        if (orderId != null) {
            sql.append(" AND t.order_id = ?");
            binds.add(orderId);
        }
        if (validOnly) sql.append(" AND t.status = 'VALID'");
        sql.append(ORDER_BY).append(" LIMIT ").append(LIST_LIMIT);
        return system.resultQuery(sql.toString(), binds.toArray()).fetch(r -> view(r, false));
    }

    @Override
    public Ticket mineOne(UUID userId, UUID ticketId) {
        Record r = system.resultQuery(COLUMNS + " WHERE t.id = ? AND t.holder_user_id = ?", ticketId, userId)
                .fetchOne();
        if (r == null) {
            throw notFound();
        }
        return view(r, true);
    }

    @Override
    public List<Ticket> ofGuestOrder(UUID orderId, String accessKey) {
        // The order the key opens; a wrong key, an unknown order and a claimed order are all "no such order".
        if (checkout.organizationOfGuestOrder(orderId, accessKey).isEmpty()) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return system.resultQuery(
                        COLUMNS + " WHERE t.order_id = ?"
                                + " ORDER BY t.unit_index, t.admission_index, t.order_line_id",
                        orderId)
                .fetch(r -> view(r, true));
    }

    @Override
    public List<Ticket> ofBoxOfficeOrder(UUID orgId, UUID orderId, boolean withSecret) {
        return system.resultQuery(
                        COLUMNS + " WHERE t.org_id = ? AND t.order_id = ? AND o.channel = 'BOX_OFFICE'"
                                + " ORDER BY t.unit_index, t.admission_index, t.order_line_id",
                        orgId,
                        orderId)
                .fetch(r -> view(r, withSecret));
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
