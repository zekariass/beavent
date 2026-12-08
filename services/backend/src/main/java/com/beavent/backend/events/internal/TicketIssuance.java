package com.beavent.backend.events.internal;

import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.SecretBox;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Making and taking back the tickets of an order (plan 6.5; contract: docs/09-ticket-credential-contract.md).
 *
 * <p><b>Issuing</b> makes one ticket for each admission of each ticket line of a confirmed order: a ticket type that
 * admits N people yields N tickets for every unit bought, and a series pass one for every date it covers. It is
 * idempotent (the unique key {@code (order_line_id, unit_index, admission_index, date_index)} decides), so it runs in the transaction that confirms the order
 * and again, harmlessly, when {@code event_order.confirmed} is delivered. <b>Voiding</b> takes back the tickets of units
 * that were refunded, and of an order that was cancelled; it is idempotent too, and meant to be repeated until nothing
 * is left to take back.
 *
 * <p>The QR text is {@code BV1.} and 32 random bytes (base64url). Only its SHA-256 and a sealed copy are stored; neither
 * the text nor its hash is in an announcement or a log.
 */
@Component
class TicketIssuance {

    static final String QR_PREFIX = "BV1.";
    /** Crockford base32: no I, L, O or U, so a serial read aloud or typed from an SMS is not mistaken. */
    static final String SERIAL_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int SERIAL_TRIES = 8;

    private final DSLContext system;
    private final TransactionTemplate systemTransactions;
    private final SecretBox secrets;
    private final Outbox outbox;

    TicketIssuance(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTransactions,
            SecretBox secrets,
            Outbox outbox) {
        this.system = system;
        this.systemTransactions = systemTransactions;
        this.secrets = secrets;
        this.outbox = outbox;
    }

    // --- the shapes -------------------------------------------------------------------------------------------

    /** A new QR text. */
    static String newQrText() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return QR_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** What is stored to recognise a QR text: lowercase hex of its SHA-256. */
    static String hashOf(String qrText) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(qrText.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String newSerial() {
        StringBuilder s = new StringBuilder(9);
        for (int i = 0; i < 8; i++) {
            if (i == 4) s.append('-');
            s.append(SERIAL_ALPHABET.charAt(RANDOM.nextInt(SERIAL_ALPHABET.length())));
        }
        return s.toString();
    }

    /**
     * The canonical form of a serial as someone typed it ("k7q3 9mxa", "K7Q3-9MXA", with O for 0 and I or L for 1), or
     * {@code null} when it cannot be one.
     */
    static String normalizeSerial(String typed) {
        if (typed == null) return null;
        StringBuilder s = new StringBuilder(8);
        for (char c : typed.toUpperCase(java.util.Locale.ROOT).toCharArray()) {
            if (c == '-' || c == ' ') continue;
            if (c == 'O') c = '0';
            if (c == 'I' || c == 'L') c = '1';
            if (SERIAL_ALPHABET.indexOf(c) < 0) return null;
            s.append(c);
        }
        return s.length() == 8 ? s.substring(0, 4) + "-" + s.substring(4) : null;
    }

    private String freshSerial() {
        for (int i = 0; i < SERIAL_TRIES; i++) {
            String serial = newSerial();
            // Across every organization, so the check is made as the system.
            if (!system.resultQuery("SELECT 1 FROM events.tickets WHERE serial = ?", serial)
                    .fetch()
                    .isNotEmpty()) {
                return serial;
            }
        }
        throw new IllegalStateException("Could not find a free ticket serial");
    }

    // --- issuing ----------------------------------------------------------------------------------------------

    /**
     * Issues the tickets of an order that is confirmed, or being confirmed in this transaction. Safe to repeat.
     *
     * @param db the connection of the transaction that confirms the order (the application role with the
     *     organization bound, or the system)
     * @return how many tickets were made now (none when they all exist already)
     */
    int issue(DSLContext db, UUID orderId) {
        List<Record> lines = db.resultQuery("""
                        SELECT l.id AS line_id, l.org_id, l.quantity, l.ticket_type_id, l.occurrence_id,
                               tt.admissions_per_unit, occ.event_id,
                               o.buyer_user_id, o.buyer_phone_e164, o.buyer_email::text AS buyer_email,
                               coalesce(o.buyer_name, c.display_name) AS holder_name
                          FROM commerce.order_lines l
                          JOIN commerce.orders o ON o.id = l.order_id
                          JOIN events.ticket_types tt ON tt.id = l.ticket_type_id
                          JOIN events.occurrences occ ON occ.id = l.occurrence_id
                          LEFT JOIN crm.customers c ON c.id = o.customer_id
                         WHERE l.order_id = ? AND l.line_type = 'TICKET' AND l.status = 'ACTIVE'
                         ORDER BY l.seq
                        """, orderId).fetch();
        int made = 0;
        for (Record line : lines) {
            UUID lineId = line.get("line_id", UUID.class);
            int quantity = line.get("quantity", Integer.class);
            int admissions = line.get("admissions_per_unit", Integer.class);
            // The person each unit is for, when the ticket type asked for it: they, not the buyer, hold the ticket.
            Map<Integer, String> names = new java.util.HashMap<>();
            for (Record r : db.resultQuery(
                            "SELECT unit_index, holder_name FROM events.order_attendees WHERE order_line_id = ?",
                            lineId)
                    .fetch()) {
                names.put(r.get("unit_index", Integer.class), r.get("holder_name", String.class));
            }
            Set<String> have = new HashSet<>();
            for (Record r : db.resultQuery(
                            "SELECT unit_index, admission_index, date_index FROM events.tickets WHERE order_line_id = ?",
                            lineId)
                    .fetch()) {
                have.add(r.get("unit_index", Integer.class) + ":" + r.get("admission_index", Integer.class) + ":"
                        + r.get("date_index", Integer.class));
            }
            // A series pass (plan 6.7) has one ticket for each date it covers, each for its own date; a date already
            // settled (cancelled, or given up after a postponement) gets none. Any other line has its one date.
            List<SeriesPass.PassDate> covered = SeriesPass.datesOf(db, lineId);
            List<SeriesPass.PassDate> dates = covered.isEmpty()
                    ? List.of(new SeriesPass.PassDate(line.get("occurrence_id", UUID.class), 1, "NONE"))
                    : covered.stream()
                            .filter(d -> d.settlement().equals("NONE"))
                            .toList();
            for (SeriesPass.PassDate date : dates) {
                for (int unit = 1; unit <= quantity; unit++) {
                    for (int admission = 1; admission <= admissions; admission++) {
                        if (have.contains(unit + ":" + admission + ":" + date.index())) continue;
                        if (insert(db, orderId, line, unit, admission, date, names.get(unit))) made++;
                    }
                }
            }
        }
        return made;
    }

    private boolean insert(
            DSLContext db,
            UUID orderId,
            Record line,
            int unit,
            int admission,
            SeriesPass.PassDate date,
            String attendeeName) {
        UUID ticketId = com.beavent.backend.platform.Ids.newId();
        UUID orgId = line.get("org_id", UUID.class);
        String qr = newQrText();
        String serial = freshSerial();
        UUID occurrenceId = date.occurrenceId();
        UUID eventId = line.get("event_id", UUID.class);
        UUID typeId = line.get("ticket_type_id", UUID.class);
        UUID holder = line.get("buyer_user_id", UUID.class);
        int inserted = db.execute(
                "INSERT INTO events.tickets (id, org_id, order_id, order_line_id, unit_index, admission_index,"
                        + " date_index, event_id, occurrence_id, ticket_type_id, serial, credential_hash,"
                        + " credential_secret_ref, holder_user_id, holder_name, holder_email, holder_phone_e164)"
                        + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::citext, ?)"
                        + " ON CONFLICT (order_line_id, unit_index, admission_index, date_index) DO NOTHING",
                ticketId,
                orgId,
                orderId,
                line.get("line_id", UUID.class),
                unit,
                admission,
                date.index(),
                eventId,
                occurrenceId,
                typeId,
                serial,
                hashOf(qr),
                secrets.seal(qr),
                holder,
                attendeeName != null ? attendeeName : line.get("holder_name", String.class),
                line.get("buyer_email", String.class),
                line.get("buyer_phone_e164", String.class));
        if (inserted == 0) {
            return false; // someone else made it a moment ago
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("ticketId", ticketId);
        payload.put("orderId", orderId);
        payload.put("eventId", eventId);
        payload.put("occurrenceId", occurrenceId);
        payload.put("ticketTypeId", typeId);
        payload.put("serial", serial);
        if (holder != null) payload.put("holderUserId", holder);
        outbox.publish(new DomainEvent("events.ticket", ticketId, "ticket.issued", 1, orgId, payload));
        return true;
    }

    // --- taking back ------------------------------------------------------------------------------------------

    /**
     * Takes back the tickets of an order that no longer stand: those of units refunded (the highest units first; a
     * ticket line with {@code refunded_quantity} units refunded keeps {@code quantity - refunded_quantity} units), all of
     * them when the order was cancelled or expired, or was refunded for its whole price. Runs as the system, in the
     * transaction it is called in or one of its own. Safe to repeat.
     *
     * @return how many tickets were taken back now
     */
    int voidDue(UUID orderId, Instant now) {
        Integer n = systemTransactions.execute(status -> {
            List<Record> done = system.resultQuery(
                            """
                            WITH due AS (
                              SELECT t.id,
                                     CASE WHEN o.status IN ('CANCELLED','EXPIRED') THEN 'CANCELLED' ELSE 'REFUNDED' END
                                       AS new_status
                                FROM events.tickets t
                                JOIN commerce.order_lines l ON l.id = t.order_line_id
                                JOIN commerce.orders o ON o.id = t.order_id
                               WHERE t.order_id = ? AND t.status = 'VALID'
                                 AND (o.status IN ('CANCELLED','EXPIRED')
                                      OR t.unit_index > l.quantity - l.refunded_quantity
                                      OR (o.total_minor > 0 AND o.total_minor <=
                                          (SELECT coalesce(sum(r.amount_minor), 0) FROM payments.refunds r
                                            WHERE r.order_id = o.id
                                              AND r.status IN ('APPROVED','PROCESSING','SUCCEEDED'))))
                               ORDER BY t.id
                                 FOR UPDATE OF t
                            )
                            UPDATE events.tickets t
                               SET status = due.new_status, voided_at = ?::timestamptz,
                                   void_reason = CASE due.new_status WHEN 'CANCELLED' THEN 'The order was cancelled'
                                                 ELSE 'The ticket was refunded' END,
                                   updated_at = now()
                              FROM due
                             WHERE t.id = due.id
                            RETURNING t.id, t.org_id, t.order_id, t.event_id, t.occurrence_id, t.ticket_type_id,
                                      t.serial, t.status, t.holder_user_id
                            """, orderId, now.atOffset(java.time.ZoneOffset.UTC).toString())
                    .fetch();
            for (Record t : done) {
                UUID ticketId = t.get("id", UUID.class);
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("ticketId", ticketId);
                payload.put("orderId", t.get("order_id", UUID.class));
                payload.put("eventId", t.get("event_id", UUID.class));
                payload.put("occurrenceId", t.get("occurrence_id", UUID.class));
                payload.put("ticketTypeId", t.get("ticket_type_id", UUID.class));
                payload.put("serial", t.get("serial", String.class));
                payload.put("status", t.get("status", String.class));
                UUID holder = t.get("holder_user_id", UUID.class);
                if (holder != null) payload.put("holderUserId", holder);
                outbox.publish(new DomainEvent(
                        "events.ticket", ticketId, "ticket.voided", 1, t.get("org_id", UUID.class), payload));
            }
            return done.size();
        });
        return n == null ? 0 : n;
    }

    /**
     * Takes back the valid tickets chosen by {@code condition} (SQL over the table alias {@code t}) with {@code newStatus}
     * ({@code CANCELLED} for a date that was cancelled, {@code VOID} for an organizer's decision) and announces each as
     * {@code ticket.voided}. Joins the caller's transaction; a ticket already taken back is left alone, so repeating
     * changes nothing.
     *
     * @return the tickets taken back now
     */
    int takeBack(String condition, List<Object> binds, String newStatus, String reason, Instant now) {
        // The placeholders run in the order of the text: the condition's, then the three values of the update.
        List<Object> all = new java.util.ArrayList<>(binds);
        all.add(newStatus);
        all.add(now.atOffset(java.time.ZoneOffset.UTC).toString());
        all.add(reason);
        List<Record> done =
                system.resultQuery("""
                        WITH due AS (
                          SELECT t.id FROM events.tickets t WHERE t.status = 'VALID' AND (%s) ORDER BY t.id FOR UPDATE OF t
                        )
                        UPDATE events.tickets t
                           SET status = ?, voided_at = ?::timestamptz, void_reason = ?, updated_at = now()
                          FROM due WHERE t.id = due.id
                        RETURNING t.id, t.org_id, t.order_id, t.event_id, t.occurrence_id, t.ticket_type_id, t.serial,
                                  t.status, t.holder_user_id
                        """.formatted(condition), all.toArray()).fetch();
        for (Record t : done) {
            UUID ticketId = t.get("id", UUID.class);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("ticketId", ticketId);
            payload.put("orderId", t.get("order_id", UUID.class));
            payload.put("eventId", t.get("event_id", UUID.class));
            payload.put("occurrenceId", t.get("occurrence_id", UUID.class));
            payload.put("ticketTypeId", t.get("ticket_type_id", UUID.class));
            payload.put("serial", t.get("serial", String.class));
            payload.put("status", t.get("status", String.class));
            UUID holder = t.get("holder_user_id", UUID.class);
            if (holder != null) payload.put("holderUserId", holder);
            outbox.publish(new DomainEvent(
                    "events.ticket", ticketId, "ticket.voided", 1, t.get("org_id", UUID.class), payload));
        }
        return done.size();
    }

    /**
     * The orders whose tickets may need taking back: a refund touched them lately, or they were cancelled lately.
     * Announcements are the quick way; this is what makes sure none is missed.
     */
    List<UUID> candidates() {
        return system.resultQuery("""
                        SELECT x.order_id FROM (
                          SELECT r.order_id FROM payments.refunds r
                           WHERE r.order_id IS NOT NULL AND r.updated_at > now() - interval '2 hours'
                          UNION
                          SELECT o.id FROM commerce.orders o
                           WHERE o.status IN ('CANCELLED','EXPIRED') AND o.updated_at > now() - interval '2 hours'
                        ) x
                         WHERE EXISTS (SELECT 1 FROM events.tickets t WHERE t.order_id = x.order_id AND t.status = 'VALID')
                         LIMIT 200
                        """).fetch(0, UUID.class);
    }
}
