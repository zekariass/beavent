package com.beavent.backend.events.internal;

import com.beavent.backend.events.Attendees;
import com.beavent.backend.events.Questions;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The attendee list, its spreadsheet and the sales numbers of an event (plan 6.6). Every query names the organization,
 * so what one organizer asks never reaches another's tickets; the right to ask is checked by the caller.
 */
@Component
class AttendeeService implements Attendees {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final TypeReference<List<Questions.Choice>> CHOICES = new TypeReference<>() {};
    private static final Set<String> STATUSES = Set.of("VALID", "REFUNDED", "CANCELLED", "VOID");
    private static final int EXPORT_PAGE = 1000;
    private static final int EXPORT_MAX = 50_000;

    private final DSLContext system;
    private final JsonMapper json;
    private final Audit audit;
    private final TransactionTemplate transactions;
    private final PreEventCap salesCap;

    AttendeeService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            JsonMapper json,
            Audit audit,
            PreEventCap salesCap) {
        this.salesCap = salesCap;
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
    }

    private static ApiException noEvent() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private void requireEvent(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw noEvent();
        }
    }

    // --- the list ---------------------------------------------------------------------------------------------

    private static String like(String text) {
        return "%"
                + text.toLowerCase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    /** The conditions of a filter, as SQL over the aliases t (ticket), o (order) and a (admission), with their binds. */
    private String where(UUID orgId, UUID eventId, Set<UUID> only, Filter f, List<Object> binds) {
        StringBuilder sql = new StringBuilder(" WHERE t.org_id = ? AND t.event_id = ?");
        binds.add(orgId);
        binds.add(eventId);
        if (only != null) {
            if (only.isEmpty()) {
                sql.append(" AND false");
            } else {
                sql.append(" AND (t.occurrence_id IS NULL OR t.occurrence_id IN (")
                        .append(String.join(",", only.stream().map(x -> "?").toList()))
                        .append("))");
                binds.addAll(only);
            }
        }
        if (f.occurrenceId() != null) {
            sql.append(" AND t.occurrence_id = ?");
            binds.add(f.occurrenceId());
        }
        if (f.ticketTypeId() != null) {
            sql.append(" AND t.ticket_type_id = ?");
            binds.add(f.ticketTypeId());
        }
        if (f.status() != null && !f.status().isBlank()) {
            if (!STATUSES.contains(f.status())) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown ticket status.");
            }
            sql.append(" AND t.status = ?");
            binds.add(f.status());
        }
        if (f.checkedIn() != null) {
            sql.append(f.checkedIn() ? " AND a.state IS NOT NULL" : " AND a.state IS NULL");
        }
        String q = f.q() == null ? "" : f.q().strip();
        if (!q.isEmpty()) {
            List<String> any = new ArrayList<>();
            List<Object> anyBinds = new ArrayList<>();
            any.add("lower(t.holder_name) LIKE ? ESCAPE '\\'");
            anyBinds.add(like(q));
            any.add("lower(o.number) LIKE ? ESCAPE '\\'");
            anyBinds.add(like(q));
            String serial = TicketIssuance.normalizeSerial(q);
            if (serial != null) {
                any.add("t.serial = ?");
                anyBinds.add(serial);
            }
            String digits = q.replaceAll("\\D", "");
            if (q.matches("[+()\\d\\s-]+") && digits.length() >= 4) {
                String tail = digits.replaceFirst("^0+", "");
                any.add("t.holder_phone_e164 LIKE ?");
                anyBinds.add("%" + (tail.isEmpty() ? digits : tail));
            }
            // An order number typed in full finds that order and nothing else: its digits would otherwise also be read
            // as
            // the end of a phone number (the zeros are taken off) and every buyer whose phone ends in them would match
            // too.
            String exact = q.toLowerCase();
            sql.append(" AND (lower(o.number) = ? OR (NOT EXISTS (SELECT 1 FROM events.tickets x"
                            + " JOIN commerce.orders xo ON xo.id = x.order_id"
                            + " WHERE x.org_id = ? AND x.event_id = ? AND lower(xo.number) = ?) AND (")
                    .append(String.join(" OR ", any))
                    .append(")))");
            binds.add(exact);
            binds.add(orgId);
            binds.add(eventId);
            binds.add(exact);
            binds.addAll(anyBinds);
        }
        return sql.toString();
    }

    private static final String FROM = """
              FROM events.tickets t
              JOIN commerce.orders o ON o.id = t.order_id
              JOIN events.ticket_types tt ON tt.id = t.ticket_type_id
              LEFT JOIN events.occurrences occ ON occ.id = t.occurrence_id
              LEFT JOIN LATERAL (SELECT x.state, x.entry_count, x.first_admitted_at, fs.gate AS first_gate,
                                        fs.staff_name AS first_staff
                                   FROM events.admissions x
                                   LEFT JOIN events.scans fs ON fs.id = coalesce(x.first_scan_id, x.last_scan_id)
                                  WHERE x.ticket_id = t.id ORDER BY x.updated_at DESC LIMIT 1) a ON true
            """;

    @Override
    public Page list(
            UUID orgId,
            UUID eventId,
            Set<UUID> onlyOccurrences,
            Filter filter,
            boolean contact,
            String cursor,
            int limit) {
        requireEvent(orgId, eventId);
        int size = Math.max(1, Math.min(limit, 200));
        List<Object> binds = new ArrayList<>();
        String where = where(orgId, eventId, onlyOccurrences, filter, binds);
        int matching = system.resultQuery("SELECT count(*)" + FROM + where, binds.toArray())
                .fetchOne(0, Integer.class);
        List<Object> pageBinds = new ArrayList<>(binds);
        String paged = where;
        if (cursor != null && !cursor.isBlank()) {
            paged += " AND t.id > ?";
            try {
                pageBinds.add(UUID.fromString(Cursors.decode(cursor, 1).get(0)));
            } catch (IllegalArgumentException e) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Invalid cursor.");
            }
        }
        pageBinds.add(size + 1);
        List<Record> rows = system.resultQuery("""
                        SELECT t.id, t.serial, t.status, t.void_reason, t.holder_name, t.holder_phone_e164, t.holder_email,
                               t.order_id, o.number AS order_number, t.ticket_type_id, tt.name_i18n::text AS type_name,
                               t.occurrence_id, occ.starts_at, occ.timezone, occ.slot_label, t.issued_at,
                               t.order_line_id, t.unit_index,
                               a.state, a.entry_count, a.first_admitted_at, a.first_gate, a.first_staff
                        """ + FROM + paged + " ORDER BY t.id LIMIT ?", pageBinds.toArray())
                .fetch();
        List<Record> shown = rows.subList(0, Math.min(size, rows.size()));
        Map<UUID, List<Given>> given = answersOf(shown);
        Map<UUID, UUID> firstTicket = firstTicketsOf(shown);
        Map<UUID, List<Extra>> addOns = addOnsOf(shown);
        List<Attendee> items = new ArrayList<>();
        for (Record r : shown) {
            // The add-ons of an order are handed over once: they are listed with its first ticket.
            boolean first = r.get("id", UUID.class).equals(firstTicket.get(r.get("order_id", UUID.class)));
            items.add(attendee(
                    r,
                    contact,
                    answersFor(r, given),
                    first ? addOns.getOrDefault(r.get("order_id", UUID.class), List.of()) : List.of()));
        }
        String next = rows.size() > size
                ? Cursors.encode(items.get(items.size() - 1).ticketId().toString())
                : null;
        return new Page(items, next, matching);
    }

    /** An answer as it was stored, with the question it answers; {@code line} and {@code unit} are null for the order's. */
    private record Given(UUID line, Integer unit, Answer answer) {}

    /** The answers of the orders the page's tickets belong to, by order. */
    private Map<UUID, List<Given>> answersOf(List<Record> tickets) {
        Set<UUID> orders = new LinkedHashSet<>();
        for (Record t : tickets) orders.add(t.get("order_id", UUID.class));
        Map<UUID, List<Given>> out = new HashMap<>();
        if (orders.isEmpty()) return out;
        List<Object> binds = new ArrayList<>(orders);
        String marks = String.join(",", orders.stream().map(x -> "?").toList());
        for (Record a : system.resultQuery(
                        "SELECT a.order_id, a.order_line_id, a.unit_index, a.question_id, a.answer_text, a.choice_key,"
                                + " q.label_i18n::text AS label, q.choices::text AS choices, q.scope, q.sort_order"
                                + " FROM events.order_answers a JOIN events.event_questions q ON q.id = a.question_id"
                                + " WHERE a.order_id IN (" + marks + ") ORDER BY q.sort_order, q.created_at, q.id",
                        binds.toArray())
                .fetch()) {
            Map<String, String> choice = null;
            String key = a.get("choice_key", String.class);
            if (key != null) {
                for (Questions.Choice c : json.readValue(a.get("choices", String.class), CHOICES)) {
                    if (c.key().equals(key)) choice = c.label();
                }
                if (choice == null) choice = Map.of("en", key);
            }
            out.computeIfAbsent(a.get("order_id", UUID.class), k -> new ArrayList<>())
                    .add(new Given(
                            a.get("order_line_id", UUID.class),
                            a.get("unit_index", Integer.class),
                            new Answer(
                                    a.get("question_id", UUID.class),
                                    json.readValue(a.get("label", String.class), TEXTS),
                                    a.get("scope", String.class),
                                    a.get("answer_text", String.class),
                                    choice)));
        }
        return out;
    }

    /** What a ticket is told: the answers for its whole order, then the ones for this ticket's unit. */
    private static List<Answer> answersFor(Record ticket, Map<UUID, List<Given>> given) {
        List<Answer> out = new ArrayList<>();
        for (Given g : given.getOrDefault(ticket.get("order_id", UUID.class), List.of())) {
            if (g.line() == null
                    || (g.line().equals(ticket.get("order_line_id", UUID.class))
                            && g.unit().equals(ticket.get("unit_index", Integer.class)))) {
                out.add(g.answer());
            }
        }
        return out;
    }

    private static Set<UUID> ordersOf(List<Record> tickets) {
        Set<UUID> orders = new LinkedHashSet<>();
        for (Record t : tickets) orders.add(t.get("order_id", UUID.class));
        return orders;
    }

    /** The first ticket of each order (the earliest made), which carries the order's add-ons in the list. */
    private Map<UUID, UUID> firstTicketsOf(List<Record> tickets) {
        Set<UUID> orders = ordersOf(tickets);
        Map<UUID, UUID> out = new HashMap<>();
        if (orders.isEmpty()) return out;
        for (Record r : system.resultQuery(
                        "SELECT DISTINCT ON (order_id) order_id, id FROM events.tickets WHERE order_id IN ("
                                + String.join(",", orders.stream().map(x -> "?").toList())
                                + ") ORDER BY order_id, id",
                        orders.toArray())
                .fetch()) {
            out.put(r.get("order_id", UUID.class), r.get("id", UUID.class));
        }
        return out;
    }

    /** The add-ons each of these orders bought. */
    private Map<UUID, List<Extra>> addOnsOf(List<Record> tickets) {
        Set<UUID> orders = ordersOf(tickets);
        Map<UUID, List<Extra>> out = new HashMap<>();
        if (orders.isEmpty()) return out;
        for (Record r : system.resultQuery(
                        "SELECT l.order_id, l.extra_id, l.quantity, x.name_i18n::text AS name FROM commerce.order_lines l"
                                + " JOIN events.extras x ON x.id = l.extra_id WHERE l.line_type = 'EXTRA'"
                                + " AND l.status = 'ACTIVE' AND l.order_id IN ("
                                + String.join(",", orders.stream().map(x -> "?").toList())
                                + ") ORDER BY l.order_id, l.seq",
                        orders.toArray())
                .fetch()) {
            out.computeIfAbsent(r.get("order_id", UUID.class), k -> new ArrayList<>())
                    .add(new Extra(
                            r.get("extra_id", UUID.class),
                            json.readValue(r.get("name", String.class), TEXTS),
                            r.get("quantity", Integer.class)));
        }
        return out;
    }

    private Attendee attendee(Record r, boolean contact, List<Answer> answers, List<Extra> extras) {
        String state = r.get("state", String.class);
        OffsetDateTime starts = r.get("starts_at", OffsetDateTime.class);
        OffsetDateTime first = r.get("first_admitted_at", OffsetDateTime.class);
        Integer entries = r.get("entry_count", Integer.class);
        return new Attendee(
                r.get("id", UUID.class),
                r.get("serial", String.class),
                r.get("holder_name", String.class),
                contact ? r.get("holder_phone_e164", String.class) : null,
                contact ? r.get("holder_email", String.class) : null,
                r.get("order_id", UUID.class),
                r.get("order_number", String.class),
                r.get("ticket_type_id", UUID.class),
                json.readValue(r.get("type_name", String.class), TEXTS),
                r.get("occurrence_id", UUID.class),
                starts == null ? null : starts.toInstant(),
                r.get("timezone", String.class),
                r.get("slot_label", String.class),
                r.get("status", String.class),
                r.get("void_reason", String.class),
                state == null ? "NOT_ARRIVED" : state.equals("INSIDE") ? "INSIDE" : "LEFT",
                entries == null ? 0 : entries,
                first == null ? null : first.toInstant(),
                r.get("issued_at", OffsetDateTime.class).toInstant(),
                answers,
                extras,
                r.get("first_gate", String.class),
                r.get("first_staff", String.class));
    }

    // --- the spreadsheet --------------------------------------------------------------------------------------

    @Override
    public String export(
            UUID orgId, UUID userId, UUID eventId, Set<UUID> onlyOccurrences, Filter filter, boolean contact) {
        // One column for each question that has an answer or is asked now, after the fixed ones.
        List<Record> questions = system.resultQuery(
                        "SELECT q.id, q.label_i18n::text AS label FROM events.event_questions q WHERE q.org_id = ?"
                                + " AND q.event_id = ? AND (q.status = 'ACTIVE' OR EXISTS (SELECT 1 FROM"
                                + " events.order_answers a WHERE a.question_id = q.id))"
                                + " ORDER BY q.sort_order, q.created_at, q.id",
                        orgId,
                        eventId)
                .fetch();
        // Add-ons for pickup have a column when the event has any.
        boolean hasExtras = system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.extras WHERE org_id = ? AND event_id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class);
        StringBuilder csv = new StringBuilder(
                "serial,name,phone,email,order,ticket,date,time,status,checked_in,entries,first_entry_date,first_entry_time");
        if (hasExtras) csv.append(",extras");
        for (Record q : questions) {
            csv.append(',').append(cell(name(json.readValue(q.get("label", String.class), TEXTS))));
        }
        csv.append("\r\n");
        String cursor = null;
        int written = 0;
        do {
            Page page = list(orgId, eventId, onlyOccurrences, filter, contact, cursor, EXPORT_PAGE);
            for (Attendee a : page.items()) {
                ZoneId zone = a.timezone() == null ? ZoneId.of("Africa/Addis_Ababa") : ZoneId.of(a.timezone());
                var start = a.startsAt() == null ? null : a.startsAt().atZone(zone);
                var first =
                        a.firstAdmittedAt() == null ? null : a.firstAdmittedAt().atZone(zone);
                csv.append(cell(a.serial()))
                        .append(',')
                        .append(cell(a.holderName()))
                        .append(',')
                        .append(cell(a.phone()))
                        .append(',')
                        .append(cell(a.email()))
                        .append(',')
                        .append(cell(a.orderNumber()))
                        .append(',')
                        .append(cell(name(a.ticketType())))
                        .append(',')
                        .append(start == null ? "" : start.toLocalDate().toString())
                        .append(',')
                        .append(
                                start == null
                                        ? ""
                                        : start.toLocalTime().withNano(0).toString())
                        .append(',')
                        .append(a.status())
                        .append(',')
                        .append(a.checkIn().equals("NOT_ARRIVED") ? "no" : "yes")
                        .append(',')
                        .append(a.entryCount())
                        .append(',')
                        .append(first == null ? "" : first.toLocalDate().toString())
                        .append(',')
                        .append(
                                first == null
                                        ? ""
                                        : first.toLocalTime().withNano(0).toString())
                        .append(hasExtras ? "," + cell(extrasText(a.extras())) : "")
                        .append(answerCells(questions, a.answers()))
                        .append("\r\n");
                written++;
            }
            cursor = page.nextCursor();
        } while (cursor != null && written < EXPORT_MAX);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("tickets", written);
        after.put("contactDetails", contact);
        if (filter.occurrenceId() != null)
            after.put("occurrenceId", filter.occurrenceId().toString());
        transactions.executeWithoutResult(tx -> audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "event.attendees_exported",
                "events.event",
                eventId.toString(),
                null,
                after,
                null)));
        return csv.toString();
    }

    /** "2 × T-shirt; 1 × Cap": what to hand over with this ticket. */
    private static String extrasText(List<Extra> extras) {
        return String.join(
                "; ",
                extras.stream().map(x -> x.quantity() + " × " + name(x.name())).toList());
    }

    /** The answers of one ticket as spreadsheet cells, one for each question column (each starts with a comma). */
    private static String answerCells(List<Record> questions, List<Answer> answers) {
        StringBuilder out = new StringBuilder();
        for (Record q : questions) {
            UUID id = q.get("id", UUID.class);
            String value = answers.stream()
                    .filter(x -> x.questionId().equals(id))
                    .map(x -> x.choice() != null ? name(x.choice()) : x.text() == null ? "" : x.text())
                    .findFirst()
                    .orElse("");
            out.append(',').append(cell(value));
        }
        return out.toString();
    }

    private static String name(Map<String, String> texts) {
        if (texts == null || texts.isEmpty()) return "";
        return texts.getOrDefault("en", texts.values().iterator().next());
    }

    /** A cell a spreadsheet cannot read as a formula, quoted when it needs to be. */
    static String cell(String value) {
        if (value == null || value.isEmpty()) return "";
        String safe = "=+-@\t\r".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
        return safe.contains(",") || safe.contains("\"") || safe.contains("\n") || safe.contains("\r")
                ? "\"" + safe.replace("\"", "\"\"") + "\""
                : safe;
    }

    // --- the numbers ------------------------------------------------------------------------------------------

    private record Slot(UUID id, Instant startsAt, String timezone, String slotLabel, String status) {}

    private record Bucket(UUID id, String scope, UUID typeId, int capacity, int used) {}

    @Override
    public SalesReport sales(UUID orgId, UUID eventId) {
        Record event = system.resultQuery(
                        "SELECT currency_code FROM events.events WHERE org_id = ? AND id = ?", orgId, eventId)
                .fetchOne();
        if (event == null) throw noEvent();
        String currency = event.get("currency_code", String.class).trim();

        List<Slot> slots = system.resultQuery("""
                        SELECT id, starts_at, timezone, slot_label, status FROM events.occurrences
                         WHERE org_id = ? AND event_id = ? ORDER BY starts_at, id
                        """, orgId, eventId)
                .fetch(r -> new Slot(
                        r.get("id", UUID.class),
                        r.get("starts_at", OffsetDateTime.class).toInstant(),
                        r.get("timezone", String.class),
                        r.get("slot_label", String.class),
                        r.get("status", String.class)));

        record Type(UUID id, Map<String, String> name) {}
        List<Type> types = system.resultQuery("""
                        SELECT id, name_i18n::text AS name FROM events.ticket_types
                         WHERE org_id = ? AND event_id = ? ORDER BY sort_order, created_at, id
                        """, orgId, eventId)
                .fetch(r -> new Type(r.get("id", UUID.class), json.readValue(r.get("name", String.class), TEXTS)));

        // Buckets and the pools a type belongs to, per date.
        Map<UUID, List<Bucket>> buckets = new HashMap<>();
        for (Record b : system.resultQuery("""
                        SELECT id, occurrence_id, scope, ticket_type_id, capacity, sold + reserved + held AS used
                          FROM events.inventory_buckets WHERE org_id = ? AND event_id = ?
                        """, orgId, eventId).fetch()) {
            buckets.computeIfAbsent(b.get("occurrence_id", UUID.class), k -> new ArrayList<>())
                    .add(new Bucket(
                            b.get("id", UUID.class),
                            b.get("scope", String.class),
                            b.get("ticket_type_id", UUID.class),
                            b.get("capacity", Integer.class),
                            b.get("used", Integer.class)));
        }
        Map<UUID, Set<UUID>> poolsOfType = new HashMap<>();
        for (Record m : system.resultQuery("""
                        SELECT p.bucket_id, p.ticket_type_id FROM events.pool_ticket_types p
                          JOIN events.inventory_buckets b ON b.id = p.bucket_id WHERE b.org_id = ? AND b.event_id = ?
                        """, orgId, eventId).fetch()) {
            poolsOfType
                    .computeIfAbsent(m.get("ticket_type_id", UUID.class), k -> new HashSet<>())
                    .add(m.get("bucket_id", UUID.class));
        }

        // Tickets by date, type and status.
        Map<String, Integer> tickets = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT occurrence_id, ticket_type_id, status, count(*) AS n FROM events.tickets
                         WHERE org_id = ? AND event_id = ? GROUP BY 1, 2, 3
                        """, orgId, eventId).fetch()) {
            tickets.put(
                    r.get("occurrence_id", UUID.class) + "|" + r.get("ticket_type_id", UUID.class) + "|"
                            + r.get("status", String.class),
                    r.get("n", Integer.class));
        }
        // Tickets in orders waiting for payment.
        Map<String, Integer> reserved = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT l.occurrence_id, l.ticket_type_id, sum(l.quantity * tt.admissions_per_unit)::int AS n
                          FROM commerce.order_lines l
                          JOIN commerce.orders o ON o.id = l.order_id
                          JOIN events.ticket_types tt ON tt.id = l.ticket_type_id
                         WHERE l.org_id = ? AND l.line_type = 'TICKET' AND o.status = 'PENDING_PAYMENT'
                           AND tt.event_id = ? GROUP BY 1, 2
                        """, orgId, eventId).fetch()) {
            reserved.put(
                    r.get("occurrence_id", UUID.class) + "|" + r.get("ticket_type_id", UUID.class),
                    r.get("n", Integer.class));
        }
        // Kept back by the organizer.
        Map<String, Integer> held = new HashMap<>();
        Map<UUID, Integer> heldOnDate = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT h.occurrence_id, h.ticket_type_id, sum(h.quantity)::int AS n FROM events.inventory_holds h
                          JOIN events.occurrences occ ON occ.id = h.occurrence_id
                         WHERE h.org_id = ? AND occ.event_id = ? AND h.status = 'ACTIVE' GROUP BY 1, 2
                        """, orgId, eventId).fetch()) {
            UUID type = r.get("ticket_type_id", UUID.class);
            int n = r.get("n", Integer.class);
            heldOnDate.merge(r.get("occurrence_id", UUID.class), n, Integer::sum);
            if (type != null) held.put(r.get("occurrence_id", UUID.class) + "|" + type, n);
        }
        // Who came in.
        Map<UUID, Integer> checkedIn = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT a.occurrence_id, count(DISTINCT a.ticket_id)::int AS n FROM events.admissions a
                          JOIN events.tickets t ON t.id = a.ticket_id
                         WHERE t.org_id = ? AND t.event_id = ? GROUP BY 1
                        """, orgId, eventId).fetch()) {
            checkedIn.put(r.get("occurrence_id", UUID.class), r.get("n", Integer.class));
        }

        // Money: ticket lines by date and type, and the orders by date.
        Map<String, Long> typeGross = new HashMap<>();
        for (Record r : system.resultQuery("""
                        SELECT l.occurrence_id, l.ticket_type_id, sum(l.total_minor) AS n
                          FROM commerce.order_lines l JOIN commerce.orders o ON o.id = l.order_id
                          JOIN events.ticket_types tt ON tt.id = l.ticket_type_id
                         WHERE l.org_id = ? AND l.line_type = 'TICKET' AND o.status IN ('CONFIRMED','COMPLETED')
                           AND tt.event_id = ? GROUP BY 1, 2
                        """, orgId, eventId).fetch()) {
            typeGross.put(
                    r.get("occurrence_id", UUID.class) + "|" + r.get("ticket_type_id", UUID.class),
                    r.get("n", Long.class));
        }
        Map<UUID, Money> moneyOnDate = new HashMap<>();
        Map<UUID, Integer> ordersOnDate = new HashMap<>();
        for (Record r : system.resultQuery("""
                        WITH ord AS (
                          SELECT o.id, (array_agg(l.occurrence_id ORDER BY l.seq))[1] AS occ,
                                 o.total_minor, o.tax_minor
                            FROM commerce.orders o
                            JOIN commerce.order_lines l ON l.order_id = o.id AND l.line_type = 'TICKET'
                            JOIN events.occurrences occ ON occ.id = l.occurrence_id AND occ.event_id = ?
                           WHERE o.org_id = ? AND o.status IN ('CONFIRMED','COMPLETED')
                           GROUP BY o.id, o.total_minor, o.tax_minor
                        ), per AS (
                          SELECT ord.occ, ord.id, ord.total_minor AS total, ord.tax_minor AS tax,
                                 coalesce((SELECT sum(b.total_minor) FROM commerce.order_lines b
                                            WHERE b.order_id = ord.id AND b.line_type = 'BUYER_FEE'), 0) AS buyer_fee,
                                 coalesce((SELECT sum(f.amount_minor + f.vat_minor) FROM billing.fee_assessments f
                                            WHERE f.order_id = ord.id AND f.payer = 'SELLER'
                                              AND f.status NOT IN ('REVERSED','WAIVED')), 0) AS seller_fee,
                                 coalesce((SELECT sum(r.amount_minor) FROM payments.refunds r
                                            WHERE r.order_id = ord.id AND r.status IN ('APPROVED','PROCESSING','SUCCEEDED')), 0)
                                   AS refunded
                            FROM ord
                        ), kept AS (
                          SELECT per.*, greatest(0, per.total - per.refunded) AS kept FROM per
                        )
                        SELECT occ, count(*)::int AS orders, sum(total) AS gross, sum(refunded) AS refunded,
                               sum(CASE WHEN total > 0 THEN round(tax::numeric * kept / total) ELSE 0 END)::bigint AS tax,
                               sum(CASE WHEN total > 0 THEN round(buyer_fee::numeric * kept / total) ELSE 0 END)::bigint
                                 AS buyer_fees,
                               sum(CASE WHEN total > 0 THEN round(seller_fee::numeric * kept / total) ELSE 0 END)::bigint
                                 AS seller_fees
                          FROM kept GROUP BY occ
                        """, eventId, orgId).fetch()) {
            long gross = r.get("gross", Long.class);
            long refunded = Math.min(gross, r.get("refunded", Long.class));
            long tax = r.get("tax", Long.class);
            long buyerFees = r.get("buyer_fees", Long.class);
            long sellerFees = r.get("seller_fees", Long.class);
            UUID occ = r.get("occ", UUID.class);
            moneyOnDate.put(
                    occ,
                    new Money(
                            gross,
                            refunded,
                            tax,
                            buyerFees,
                            sellerFees,
                            gross - refunded - tax - buyerFees - sellerFees));
            ordersOnDate.put(occ, r.get("orders", Integer.class));
        }

        List<DateSales> dates = new ArrayList<>();
        int allSold = 0;
        int allIn = 0;
        int allOrders = 0;
        long[] total = new long[6];
        for (Slot slot : slots) {
            List<Bucket> here = buckets.getOrDefault(slot.id(), List.of());
            Integer totalLeft = null;
            Integer capacity = null;
            Map<UUID, Integer> typeLeft = new HashMap<>();
            Map<UUID, Integer> typeCapacity = new HashMap<>();
            Map<UUID, Integer> poolLeft = new HashMap<>();
            for (Bucket b : here) {
                Integer left = TicketRules.left(b.capacity(), b.used());
                boolean limited = b.capacity() < TicketRules.UNLIMITED;
                switch (b.scope()) {
                    case "OCCURRENCE" -> {
                        totalLeft = left;
                        capacity = limited ? b.capacity() : null;
                    }
                    case "TICKET_TYPE" -> {
                        typeLeft.put(b.typeId(), left);
                        if (limited) typeCapacity.put(b.typeId(), b.capacity());
                    }
                    case "POOL" -> poolLeft.put(b.id(), left);
                    default -> {}
                }
            }
            List<TypeSales> typeLines = new ArrayList<>();
            int sold = 0;
            int reservedOnDate = 0;
            boolean allLimited = !types.isEmpty();
            int remainingSum = 0;
            for (Type type : types) {
                String key = slot.id() + "|" + type.id();
                int valid = tickets.getOrDefault(key + "|VALID", 0);
                int back = tickets.getOrDefault(key + "|REFUNDED", 0)
                        + tickets.getOrDefault(key + "|CANCELLED", 0)
                        + tickets.getOrDefault(key + "|VOID", 0);
                int pending = reserved.getOrDefault(key, 0);
                int kept = held.getOrDefault(key, 0);
                long gross = typeGross.getOrDefault(key, 0L);
                if (valid + back + pending + kept == 0 && gross == 0 && !typeLeft.containsKey(type.id())) continue;
                List<Integer> lefts = new ArrayList<>();
                lefts.add(totalLeft);
                lefts.add(typeLeft.get(type.id()));
                for (UUID pool : poolsOfType.getOrDefault(type.id(), Set.of())) lefts.add(poolLeft.get(pool));
                Integer remaining = TicketRules.least(lefts);
                if (remaining == null) allLimited = false;
                else remainingSum += remaining;
                typeLines.add(new TypeSales(
                        type.id(),
                        type.name(),
                        typeCapacity.get(type.id()),
                        valid,
                        back,
                        pending,
                        kept,
                        remaining,
                        gross));
                sold += valid;
                reservedOnDate += pending;
            }
            Integer remaining = totalLeft != null ? totalLeft : allLimited ? remainingSum : null;
            Money money = moneyOnDate.getOrDefault(slot.id(), new Money(0, 0, 0, 0, 0, 0));
            int in = checkedIn.getOrDefault(slot.id(), 0);
            dates.add(new DateSales(
                    slot.id(),
                    slot.startsAt(),
                    slot.timezone(),
                    slot.slotLabel(),
                    slot.status(),
                    capacity,
                    sold,
                    reservedOnDate,
                    heldOnDate.getOrDefault(slot.id(), 0),
                    remaining,
                    in,
                    money,
                    typeLines));
            allSold += sold;
            allIn += in;
            allOrders += ordersOnDate.getOrDefault(slot.id(), 0);
            total[0] += money.grossMinor();
            total[1] += money.refundedMinor();
            total[2] += money.taxMinor();
            total[3] += money.buyerFeesMinor();
            total[4] += money.sellerFeesMinor();
            total[5] += money.netMinor();
        }
        PreEventCap.Status cap = salesCap.status(system, orgId, Instant.now());
        return new SalesReport(
                currency,
                allOrders,
                allSold,
                allIn,
                new Money(total[0], total[1], total[2], total[3], total[4], total[5]),
                dates,
                cap.applies() ? new SalesCap(cap.capMinor(), cap.soldMinor(), cap.reached()) : null);
    }
}
