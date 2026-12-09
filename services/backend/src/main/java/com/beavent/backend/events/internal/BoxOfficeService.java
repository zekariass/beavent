package com.beavent.backend.events.internal;

import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.commerce.Tables.ORDER_STATUS_HISTORY;
import static com.beavent.db.crm.Tables.CUSTOMERS;

import com.beavent.backend.commerce.CashDrawers;
import com.beavent.backend.commerce.Orders;
import com.beavent.backend.commerce.Receipts;
import com.beavent.backend.events.BoxOffice;
import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.payments.Payouts;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SmsGateway;
import com.beavent.backend.platform.SystemDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@link BoxOffice}: a sale at the door is placed, paid, stocked and issued in one transaction, the way the pieces it is
 * made of are used elsewhere: {@link Orders} prices and places the order (channel {@code BOX_OFFICE}), {@link Payments}
 * records the cash against the date's drawer ({@link CashDrawers}), {@link OrderInventory} takes the places (the database
 * refuses what would oversell), {@link TicketIssuance} makes the tickets and {@link Receipts} the receipt. The platform's
 * fees on the cash are charged to the organizer afterwards, as for any sale paid at the venue (plan 4.4).
 */
@Component
class BoxOfficeService implements BoxOffice {

    private static final Logger log = LoggerFactory.getLogger(BoxOfficeService.class);
    private static final String CHANNEL = "BOX_OFFICE";
    private static final String CHECK_VIOLATION = "23514";
    private static final String UNIQUE_VIOLATION = "23505";
    private static final Pattern E164 = Pattern.compile("^\\+[1-9][0-9]{6,14}$");
    private static final Pattern ETHIOPIAN_LOCAL = Pattern.compile("^0([79][0-9]{8})$");
    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final Set<String> REASONS = Set.of("CUSTOMER_REQUEST", "GOODWILL", "ORDER_ADJUSTMENT");
    private static final Set<String> MOVEMENTS = Set.of("PAY_IN", "PAY_OUT", "DROP");

    private final DSLContext dsl;
    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final TicketsService tickets;
    private final Orders orders;
    private final Payments payments;
    private final Payouts payouts;
    private final Refunds refunds;
    private final CashDrawers drawers;
    private final Receipts receipts;
    private final TicketIssuance issuance;
    private final TicketCredentials credentials;
    private final Audit audit;
    private final Outbox outbox;
    private final SmsGateway sms;
    private final JsonMapper json;

    BoxOfficeService(
            DSLContext dsl,
            @SystemDb DSLContext system,
            TransactionTemplate transactions,
            TicketsService tickets,
            Orders orders,
            Payments payments,
            Payouts payouts,
            Refunds refunds,
            CashDrawers drawers,
            Receipts receipts,
            TicketIssuance issuance,
            TicketCredentials credentials,
            Audit audit,
            Outbox outbox,
            SmsGateway sms,
            JsonMapper json) {
        this.dsl = dsl;
        this.system = system;
        this.transactions = transactions;
        this.tickets = tickets;
        this.orders = orders;
        this.payments = payments;
        this.payouts = payouts;
        this.refunds = refunds;
        this.drawers = drawers;
        this.receipts = receipts;
        this.issuance = issuance;
        this.credentials = credentials;
        this.audit = audit;
        this.outbox = outbox;
        this.sms = sms;
        this.json = json;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(ProblemCode.CONFLICT, message);
    }

    private static ApiException noEvent() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private static Instant instant(Record r, String field) {
        OffsetDateTime at = r.get(field, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    // --- what the event is ---------------------------------------------------------------------------------------

    private Record event(UUID orgId, UUID eventId) {
        Record e = system.resultQuery("""
                        SELECT e.id, e.org_id, e.legal_entity_id, e.status, e.currency_code, e.max_tickets_per_order,
                               e.source_language,
                               (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id
                                 ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title
                          FROM events.events e WHERE e.org_id = ? AND e.id = ?
                        """, orgId, eventId).fetchOne();
        if (e == null) {
            throw noEvent();
        }
        return e;
    }

    /** The date asked for, or the only date, or the one under way or next. */
    private Record occurrence(UUID orgId, UUID eventId, UUID occurrenceId, Instant now) {
        Record o = occurrenceId != null
                ? system.resultQuery(
                                "SELECT id, starts_at, ends_at, timezone, status FROM events.occurrences"
                                        + " WHERE org_id = ? AND event_id = ? AND id = ?",
                                orgId,
                                eventId,
                                occurrenceId)
                        .fetchOne()
                : system.resultQuery(
                                "SELECT id, starts_at, ends_at, timezone, status FROM events.occurrences"
                                        + " WHERE org_id = ? AND event_id = ? AND ends_at > ?::timestamptz"
                                        + " AND status <> 'CANCELLED' ORDER BY starts_at LIMIT 1",
                                orgId,
                                eventId,
                                now.toString())
                        .fetchOne();
        if (o == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such date.");
        }
        return o;
    }

    @Override
    public Menu menu(UUID orgId, UUID eventId, UUID occurrenceId, Instant now) {
        Record e = event(orgId, eventId);
        Record occ = occurrence(orgId, eventId, occurrenceId, now);
        UUID occId = occ.get("id", UUID.class);
        Tickets.TicketOptions options = tickets.boxOfficeOptions(orgId, eventId, occId, now)
                .orElseThrow(() -> conflict("Tickets are not on sale right now."));
        return new Menu(
                eventId,
                e.get("title", String.class),
                occId,
                instant(occ, "starts_at"),
                occ.get("timezone", String.class),
                e.get("currency_code", String.class).trim(),
                options.items(),
                transactions.execute(s -> drawers.currentForOccurrence(orgId, occId)));
    }

    // --- pricing -------------------------------------------------------------------------------------------------

    private record Chosen(Tickets.TicketOption option, int quantity, long unitPriceMinor) {}

    private record Cart(Record event, Record occurrence, List<Chosen> chosen) {}

    /** What is asked for, checked against what the box office can sell now. */
    private Cart cart(UUID orgId, UUID eventId, Sale sale, Instant now) {
        if (sale == null || sale.items() == null || sale.items().isEmpty()) {
            throw invalid("Choose at least one ticket.");
        }
        Record e = event(orgId, eventId);
        Record occ = occurrence(orgId, eventId, sale.occurrenceId(), now);
        if (!"PUBLISHED".equals(e.get("status", String.class))) {
            throw conflict("Tickets are not on sale right now.");
        }
        if ("CANCELLED".equals(occ.get("status", String.class))) {
            throw conflict("This date was cancelled.");
        }
        Tickets.TicketOptions options = tickets.boxOfficeOptions(orgId, eventId, occ.get("id", UUID.class), now)
                .orElseThrow(() -> conflict("Tickets are not on sale right now."));
        List<Chosen> chosen = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        int total = 0;
        for (Checkout.Item item : sale.items()) {
            if (item.ticketTypeId() == null || item.quantity() < 1) {
                throw invalid("Choose how many of each ticket.");
            }
            if (!seen.add(item.ticketTypeId())) {
                throw invalid("Each ticket type appears once.");
            }
            Tickets.TicketOption o = options.items().stream()
                    .filter(x -> x.id().equals(item.ticketTypeId()))
                    .findFirst()
                    .orElseThrow(() -> invalid("That ticket is not for sale."));
            switch (o.state()) {
                case "ON_SALE" -> {}
                case "SOLD_OUT" -> throw new ApiException(ProblemCode.SOLD_OUT);
                default -> throw conflict("That ticket is not on sale right now.");
            }
            if (o.left() != null && item.quantity() > o.left()) {
                throw new ApiException(ProblemCode.SOLD_OUT);
            }
            if (item.quantity() < o.minPerOrder() || item.quantity() > o.maxPerOrder()) {
                throw invalid("Choose from " + o.minPerOrder() + " to " + o.maxPerOrder() + " of this ticket.");
            }
            long unit = switch (o.pricing()) {
                case "FREE" -> 0;
                case "PAID" -> o.priceMinor();
                default -> item.amountMinor() == null ? o.priceMinor() : item.amountMinor();
            };
            if (o.pricing().equals("DONATION") || o.pricing().equals("PAY_WHAT_YOU_WANT")) {
                if (unit < (o.minPriceMinor() == null ? 0 : o.minPriceMinor()) || unit > 100_000_000_00L) {
                    throw invalid("That amount is not possible for this ticket.");
                }
            }
            total += item.quantity();
            chosen.add(new Chosen(o, item.quantity(), unit));
        }
        if (total > e.get("max_tickets_per_order", Integer.class)) {
            throw invalid("An order has up to " + e.get("max_tickets_per_order", Integer.class) + " tickets.");
        }
        return new Cart(e, occ, chosen);
    }

    private static String name(Map<String, String> texts, String preferred) {
        if (texts.containsKey(preferred)) return texts.get(preferred);
        return texts.values().stream().findFirst().orElse("Ticket");
    }

    private Orders.TicketBasket basket(Cart cart, UUID customerId, Instant now) {
        String source = cart.event().get("source_language", String.class);
        String title = cart.event().get("title", String.class);
        List<Orders.TicketLine> lines = new ArrayList<>();
        for (Chosen c : cart.chosen()) {
            lines.add(new Orders.TicketLine(
                    c.option().id(),
                    cart.occurrence().get("id", UUID.class),
                    name(c.option().name(), source) + " · " + title,
                    c.quantity(),
                    c.unitPriceMinor()));
        }
        return new Orders.TicketBasket(
                cart.event().get("legal_entity_id", UUID.class),
                customerId,
                null,
                CHANNEL,
                cart.event().get("currency_code", String.class).trim(),
                lines,
                null,
                now);
    }

    @Override
    public Checkout.Quote quote(UUID orgId, UUID eventId, Sale sale, Instant now) {
        Cart cart = cart(orgId, eventId, sale, now);
        Orders.Quote q = transactions.execute(s -> orders.quoteTickets(orgId, basket(cart, null, now)));
        List<Checkout.Line> lines = new ArrayList<>();
        for (Orders.PricedLine l : q.lines()) {
            boolean ticket = l.index() < cart.chosen().size();
            lines.add(new Checkout.Line(
                    ticket ? "TICKET" : l.type(),
                    ticket ? cart.chosen().get(l.index()).option().id() : null,
                    null,
                    l.description(),
                    l.quantity(),
                    l.unitPriceMinor(),
                    l.discountMinor(),
                    l.totalMinor()));
        }
        return new Checkout.Quote(
                cart.occurrence().get("id", UUID.class),
                q.currency(),
                lines,
                q.subtotalMinor(),
                q.discountMinor(),
                q.taxMinor(),
                q.buyerFeesMinor(),
                q.totalMinor(),
                null,
                null);
    }

    // --- selling -------------------------------------------------------------------------------------------------

    private static String phoneOf(String typed) {
        if (typed == null || typed.isBlank()) return null;
        String p = typed.replaceAll("[\\s()-]", "");
        var local = ETHIOPIAN_LOCAL.matcher(p);
        if (local.matches()) p = "+251" + local.group(1);
        if (!E164.matcher(p).matches()) {
            throw invalid("That phone number is not valid. Use the form +2519…, or 09….");
        }
        return p;
    }

    private static String hashOf(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The request in a fixed form, so the same sale hashes the same whatever order the items came in. */
    private static String fingerprint(Sale sale, String phone) {
        StringBuilder s = new StringBuilder();
        s.append(sale.occurrenceId()).append('|');
        sale.items().stream()
                .sorted(Comparator.comparing(i -> String.valueOf(i.ticketTypeId())))
                .forEach(i -> s.append(i.ticketTypeId())
                        .append(':')
                        .append(i.quantity())
                        .append(':')
                        .append(i.amountMinor())
                        .append(','));
        s.append('|')
                .append(sale.cashTenderedMinor())
                .append('|')
                .append(sale.buyerName() == null ? "" : sale.buyerName().strip())
                .append('|')
                .append(phone)
                .append('|')
                .append(sale.language());
        return hashOf(s.toString());
    }

    @Override
    public Sold sell(UUID orgId, UUID userId, UUID eventId, String key, Sale sale, Instant now) {
        if (key == null || key.strip().length() < 8 || key.strip().length() > 100) {
            throw invalid("Send an Idempotency-Key of 8 to 100 characters with each sale.");
        }
        String idempotencyKey = key.strip();
        String phone = phoneOf(sale == null ? null : sale.buyerPhone());
        String name = sale == null || sale.buyerName() == null
                ? null
                : sale.buyerName().strip();
        if (name != null && (name.isEmpty() || name.length() > 120)) {
            name = name.isEmpty() ? null : name.substring(0, 120);
        }
        if (sale != null && sale.language() != null && !Set.of("am", "en").contains(sale.language())) {
            throw invalid("The language is am or en.");
        }
        if (sale != null && sale.cashTenderedMinor() != null && sale.cashTenderedMinor() < 0) {
            throw invalid("The cash cannot be negative.");
        }
        Cart cart = cart(orgId, eventId, sale, now);
        UUID occurrenceId = cart.occurrence().get("id", UUID.class);
        Sale resolved = new Sale(
                occurrenceId,
                sale.items(),
                sale.cashTenderedMinor(),
                name,
                phone,
                sale.language() == null ? cart.event().get("source_language", String.class) : sale.language());
        String hash = fingerprint(
                new Sale(
                        occurrenceId,
                        sale.items(),
                        sale.cashTenderedMinor(),
                        name,
                        phone,
                        sale.language() == null ? null : sale.language()),
                phone);

        Optional<Sold> earlier = replay(orgId, idempotencyKey, hash);
        if (earlier.isPresent()) {
            return earlier.get();
        }
        UUID orderId;
        try {
            orderId = transactions.execute(s -> place(orgId, userId, cart, resolved, idempotencyKey, hash, now));
        } catch (RuntimeException e) {
            String state = sqlState(e);
            if (CHECK_VIOLATION.equals(state)) {
                throw new ApiException(ProblemCode.SOLD_OUT); // the database refused to sell what is not there
            }
            if (UNIQUE_VIOLATION.equals(state)) {
                // The same sale from the same key was being made at the same moment: it stands, this is its retry.
                return replay(orgId, idempotencyKey, hash).orElseThrow(() -> e);
            }
            throw e;
        }
        // The platform's fees on what was paid at the venue; a failure here is caught up by the payout worker's sweep.
        try {
            payouts.chargeVenueFees(orgId, orderId, now);
        } catch (RuntimeException e) {
            log.warn("Charging the venue fees of box office order {} failed; the sweep will", orderId, e);
        }
        String smsStatus = phone == null ? "NOT_ASKED" : text(orgId, orderId, cart, resolved);
        if (!smsStatus.equals("NOT_ASKED")) {
            transactions.executeWithoutResult(s -> dsl.execute(
                    "UPDATE events.box_office_sales SET sms_status = ? WHERE org_id = ? AND order_id = ?",
                    smsStatus,
                    orgId,
                    orderId));
        }
        return soldOf(orgId, orderId, false, true);
    }

    /** The SQLSTATE behind an exception, whether jOOQ's or Spring's translation of it reached us. */
    private static String sqlState(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof java.sql.SQLException sql && sql.getSQLState() != null) {
                return sql.getSQLState();
            }
        }
        return null;
    }

    /** The sale made earlier with this key, when the request is the same. */
    private Optional<Sold> replay(UUID orgId, String key, String hash) {
        Record r = system.resultQuery(
                        "SELECT order_id, request_hash FROM events.box_office_sales WHERE org_id = ? AND idempotency_key = ?",
                        orgId,
                        key)
                .fetchOne();
        if (r == null) {
            return Optional.empty();
        }
        if (!r.get("request_hash", String.class).equals(hash)) {
            throw new ApiException(ProblemCode.IDEMPOTENCY_KEY_REUSED);
        }
        return Optional.of(soldOf(orgId, r.get("order_id", UUID.class), true, true));
    }

    /** The whole sale, in the caller's transaction. */
    private UUID place(UUID orgId, UUID userId, Cart cart, Sale sale, String key, String hash, Instant now) {
        UUID occurrenceId = sale.occurrenceId();
        UUID customerId = customer(orgId, sale.buyerName(), sale.buyerPhone());
        Orders.TicketBasket basket = basket(cart, customerId, now);
        Orders.Quote quote = orders.quoteTickets(orgId, basket);
        long total = quote.totalMinor();
        long handed = 0;
        long change = 0;
        CashDrawers.Session session = null;
        if (total > 0) {
            session = drawers.currentForOccurrence(orgId, occurrenceId);
            if (session == null) {
                throw conflict("Open the cash drawer first.");
            }
            handed = sale.cashTenderedMinor() == null ? total : sale.cashTenderedMinor();
            if (handed < total) {
                throw invalid("The cash is less than the total.");
            }
            change = handed - total;
        }
        Orders.Placed placed = orders.placeTickets(orgId, basket, "CONFIRMED", null, userId);
        UUID orderId = placed.orderId();
        dsl.update(ORDERS)
                .set(ORDERS.BUYER_NAME, sale.buyerName())
                .set(ORDERS.BUYER_PHONE_E164, sale.buyerPhone())
                .where(ORDERS.ID.eq(orderId))
                .execute();
        // The places: taken from every bucket the ticket counts against; the database refuses what would oversell.
        OrderInventory.sell(dsl, orgId, orderId, userId);
        if (total > 0) {
            payments.plan(
                    orgId, orderId, basket.currency(), List.of(new Payments.Installment("FULL", total, "AT_VENUE")));
            UUID attempt = payments.recordCash(orgId, orderId, session.id(), total, now);
            drawers.recordSale(orgId, session.id(), attempt, total, userId);
        }
        issuance.issue(dsl, orderId);
        dsl.update(ORDERS)
                .set(ORDERS.STATUS, "COMPLETED")
                .set(ORDERS.COMPLETED_AT, now.atOffset(ZoneOffset.UTC))
                .set(ORDERS.VERSION, ORDERS.VERSION.plus(1))
                .where(ORDERS.ID.eq(orderId))
                .execute();
        dsl.insertInto(ORDER_STATUS_HISTORY)
                .set(ORDER_STATUS_HISTORY.ORG_ID, orgId)
                .set(ORDER_STATUS_HISTORY.ORDER_ID, orderId)
                .set(ORDER_STATUS_HISTORY.FROM_STATUS, "CONFIRMED")
                .set(ORDER_STATUS_HISTORY.TO_STATUS, "COMPLETED")
                .set(ORDER_STATUS_HISTORY.ACTOR_KIND, "STAFF")
                .set(ORDER_STATUS_HISTORY.ACTOR_USER_ID, userId)
                .set(ORDER_STATUS_HISTORY.REASON, "Sold at the box office")
                .execute();
        if (total > 0) {
            receipts.issue(orgId, orderId, now);
        }
        dsl.execute(
                "INSERT INTO events.box_office_sales (id, org_id, event_id, occurrence_id, order_id, idempotency_key,"
                        + " request_hash, sold_by, drawer_session_id, currency_code, cash_tendered_minor, change_minor)"
                        + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                Ids.newId(),
                orgId,
                cart.event().get("id", UUID.class),
                occurrenceId,
                orderId,
                key,
                hash,
                userId,
                session == null ? null : session.id(),
                basket.currency(),
                total > 0 ? handed : null,
                change);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("eventId", cart.event().get("id", UUID.class));
        after.put("occurrenceId", occurrenceId);
        after.put("orderNumber", placed.number());
        after.put("totalMinor", total);
        after.put("tickets", cart.chosen().stream().mapToInt(Chosen::quantity).sum());
        audit.record(new Audit.Entry(
                Audit.Actor.USER, userId, orgId, "box_office.sold", "order", orderId.toString(), null, after, null));
        outbox.publish(new DomainEvent(
                "events.order",
                orderId,
                "event_order.confirmed",
                1,
                orgId,
                Map.of(
                        "orderId", orderId,
                        "eventId", cart.event().get("id", UUID.class),
                        "occurrenceId", occurrenceId,
                        "channel", CHANNEL)));
        return orderId;
    }

    /** The business's client record of a phone number (made when new), or none for a sale with no phone. */
    private UUID customer(UUID orgId, String name, String phone) {
        if (phone == null) {
            return null;
        }
        UUID existing = dsl.select(CUSTOMERS.ID)
                .from(CUSTOMERS)
                .where(CUSTOMERS.ORG_ID.eq(orgId), CUSTOMERS.PHONE_E164.eq(phone), CUSTOMERS.STATUS.eq("ACTIVE"))
                .orderBy(CUSTOMERS.FIRST_SEEN_AT)
                .limit(1)
                .fetchOne(CUSTOMERS.ID);
        if (existing != null) {
            return existing;
        }
        UUID id = Ids.newId();
        dsl.insertInto(CUSTOMERS)
                .set(CUSTOMERS.ID, id)
                .set(CUSTOMERS.ORG_ID, orgId)
                .set(CUSTOMERS.DISPLAY_NAME, name == null ? phone : name)
                .set(CUSTOMERS.PHONE_E164, phone)
                .set(CUSTOMERS.SOURCE, "BOX_OFFICE")
                .execute();
        return id;
    }

    /** Sends the codes of the tickets to the buyer's phone. A failure leaves the sale as it is. */
    private String text(UUID orgId, UUID orderId, Cart cart, Sale sale) {
        try {
            List<TicketCredentials.Ticket> made = credentials.ofBoxOfficeOrder(orgId, orderId, false);
            String serials = String.join(
                    ", ", made.stream().map(TicketCredentials.Ticket::serial).toList());
            String title = cart.event().get("title", String.class);
            String number = made.isEmpty() ? "" : made.getFirst().orderNumber();
            String message = "am".equals(sale.language())
                    ? "Beavent፦ ለ" + title + " የትኬት ኮዶችዎ፦ " + serials + "። ትዕዛዝ " + number + "። በበሩ ላይ ያሳዩ።"
                    : "Beavent: your tickets for " + title + ". Order " + number + ". Ticket codes: " + serials
                            + ". Show a code at the door.";
            sms.send(sale.buyerPhone(), SmsGateway.Channel.SMS, message);
            return "SENT";
        } catch (RuntimeException e) {
            log.warn("The tickets of box office order {} could not be sent by text", orderId, e);
            return "FAILED";
        }
    }

    // --- reading a sale ------------------------------------------------------------------------------------------

    private Sold soldOf(UUID orgId, UUID orderId, boolean replayed, boolean withSecret) {
        Record r = system.resultQuery("""
                        SELECT o.number, o.currency_code, o.total_minor, s.occurrence_id, s.cash_tendered_minor,
                               s.change_minor, s.sms_status, s.created_at,
                               (SELECT occ.timezone FROM events.occurrences occ WHERE occ.id = s.occurrence_id)
                                 AS timezone
                          FROM events.box_office_sales s JOIN commerce.orders o ON o.id = s.order_id
                         WHERE s.org_id = ? AND s.order_id = ?
                        """, orgId, orderId).fetchOne();
        if (r == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such sale.");
        }
        Receipts.Receipt receipt = transactions.execute(s -> receipts.find(orgId, orderId));
        Long handed = r.get("cash_tendered_minor", Long.class);
        return new Sold(
                orderId,
                r.get("number", String.class),
                replayed,
                r.get("occurrence_id", UUID.class),
                r.get("currency_code", String.class).trim(),
                r.get("total_minor", Long.class),
                handed == null ? 0 : handed,
                r.get("change_minor", Long.class),
                receipt == null ? null : receipt.number(),
                credentials.ofBoxOfficeOrder(orgId, orderId, withSecret),
                r.get("sms_status", String.class),
                instant(r, "created_at"),
                r.get("timezone", String.class),
                linesOf(orderId));
    }

    /** The ticket lines of a sale with what can still be given back, in the order they were sold. */
    private List<SaleLine> linesOf(UUID orderId) {
        return system.resultQuery("""
                        SELECT l.id, l.ticket_type_id, l.description, l.quantity, l.unit_price_minor, l.total_minor,
                               l.refunded_quantity, l.refunded_minor, tt.name_i18n::text AS type_name
                          FROM commerce.order_lines l
                          LEFT JOIN events.ticket_types tt ON tt.id = l.ticket_type_id
                         WHERE l.order_id = ? AND l.line_type = 'TICKET' AND l.status = 'ACTIVE'
                         ORDER BY l.seq
                        """, orderId).fetch(l -> {
            String typeName = l.get("type_name", String.class);
            Map<String, String> name = typeName == null
                    ? Map.of("en", l.get("description", String.class))
                    : json.readValue(typeName, TEXTS);
            int quantity = l.get("quantity", Integer.class);
            int refundedQuantity = l.get("refunded_quantity", Integer.class);
            long total = l.get("total_minor", Long.class);
            long refunded = l.get("refunded_minor", Long.class);
            return new SaleLine(
                    l.get("id", UUID.class),
                    l.get("ticket_type_id", UUID.class),
                    name,
                    quantity,
                    l.get("unit_price_minor", Long.class),
                    total,
                    refundedQuantity,
                    refunded,
                    quantity - refundedQuantity,
                    Math.max(0, total - refunded));
        });
    }

    @Override
    public Sold sale(UUID orgId, UUID eventId, UUID orderId) {
        saleOccurrence(orgId, eventId, orderId);
        return soldOf(orgId, orderId, false, false);
    }

    @Override
    public UUID saleOccurrence(UUID orgId, UUID eventId, UUID orderId) {
        UUID occ = system.resultQuery(
                        "SELECT occurrence_id FROM events.box_office_sales WHERE org_id = ? AND event_id = ?"
                                + " AND order_id = ?",
                        orgId,
                        eventId,
                        orderId)
                .fetchOne(0, UUID.class);
        if (occ == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such sale.");
        }
        return occ;
    }

    @Override
    public List<SaleRow> sales(UUID orgId, UUID eventId, UUID occurrenceId) {
        event(orgId, eventId);
        return system.resultQuery("""
                        SELECT o.id, o.number, o.status, o.currency_code, o.total_minor, o.refunded_minor, o.buyer_name,
                               s.sold_by, s.created_at,
                               (SELECT occ.timezone FROM events.occurrences occ WHERE occ.id = s.occurrence_id)
                                 AS timezone,
                               (SELECT count(*) FROM events.tickets t WHERE t.order_id = o.id) AS tickets,
                               (SELECT count(*) FROM events.tickets t WHERE t.order_id = o.id AND t.status = 'VALID')
                                 AS tickets_valid
                          FROM events.box_office_sales s JOIN commerce.orders o ON o.id = s.order_id
                         WHERE s.org_id = ? AND s.event_id = ? AND s.occurrence_id = ?
                         ORDER BY s.created_at DESC, s.id DESC LIMIT 100
                        """, orgId, eventId, occurrenceId)
                .fetch(r -> new SaleRow(
                        r.get("id", UUID.class),
                        r.get("number", String.class),
                        r.get("status", String.class),
                        r.get("currency_code", String.class).trim(),
                        r.get("total_minor", Long.class),
                        r.get("refunded_minor", Long.class),
                        r.get("tickets", Integer.class),
                        r.get("tickets_valid", Integer.class),
                        r.get("buyer_name", String.class),
                        r.get("sold_by", UUID.class),
                        instant(r, "created_at"),
                        r.get("timezone", String.class)));
    }

    @Override
    public Receipts.View receipt(UUID orgId, UUID eventId, UUID orderId) {
        UUID occurrenceId = saleOccurrence(orgId, eventId, orderId);
        Receipts.View view = transactions.execute(s -> receipts.view(orgId, orderId));
        // The times of a sale at the door read in the zone of the event's place, not of the business's location.
        String zone = system.resultQuery("SELECT timezone FROM events.occurrences WHERE id = ?", occurrenceId)
                .fetchOne(0, String.class);
        if (zone == null || zone.equals(view.timezone())) {
            return view;
        }
        return new Receipts.View(
                view.number(),
                view.issuedAt(),
                view.orderNumber(),
                view.currency(),
                zone,
                view.business(),
                view.tin(),
                view.location(),
                view.landmark(),
                view.phone(),
                view.customer(),
                view.pricesIncludeTax(),
                view.lines(),
                view.subtotalMinor(),
                view.discountMinor(),
                view.taxMinor(),
                view.totalMinor(),
                view.taxes(),
                view.tenders());
    }

    @Override
    public Receipts.Sent sendReceipt(UUID orgId, UUID userId, UUID eventId, UUID orderId, Instant now) {
        saleOccurrence(orgId, eventId, orderId);
        return transactions.execute(s -> receipts.send(orgId, orderId, userId, now));
    }

    // --- the drawer ----------------------------------------------------------------------------------------------

    @Override
    public Drawer drawer(UUID orgId, UUID eventId, UUID occurrenceId) {
        event(orgId, eventId);
        Record occ = occurrence(orgId, eventId, occurrenceId, Instant.now());
        return transactions.execute(s -> new Drawer(
                occ.get("timezone", String.class),
                drawers.currentForOccurrence(orgId, occurrenceId),
                drawers.historyForOccurrence(orgId, occurrenceId, 20)));
    }

    @Override
    public CashDrawers.Session openDrawer(
            UUID orgId, UUID userId, UUID eventId, UUID occurrenceId, long openingFloatMinor) {
        Record e = event(orgId, eventId);
        occurrence(orgId, eventId, occurrenceId, Instant.now());
        return transactions.execute(s -> {
            CashDrawers.Session opened = drawers.openForOccurrence(
                    orgId, occurrenceId, e.get("currency_code", String.class).trim(), openingFloatMinor, userId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "box_office.drawer_opened",
                    "cash_drawer_session",
                    opened.id().toString(),
                    null,
                    Map.of("eventId", eventId, "occurrenceId", occurrenceId, "floatMinor", openingFloatMinor),
                    null));
            return opened;
        });
    }

    @Override
    public UUID drawerOccurrence(UUID orgId, UUID eventId, UUID sessionId) {
        UUID occ = system.resultQuery(
                        "SELECT s.occurrence_id FROM commerce.cash_drawer_sessions s JOIN events.occurrences o"
                                + " ON o.id = s.occurrence_id WHERE s.org_id = ? AND s.id = ? AND o.event_id = ?",
                        orgId,
                        sessionId,
                        eventId)
                .fetchOne(0, UUID.class);
        if (occ == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such drawer session.");
        }
        return occ;
    }

    @Override
    public CashDrawers.Session drawerMovement(
            UUID orgId, UUID userId, UUID eventId, UUID sessionId, String kind, long amountMinor, String note) {
        if (!MOVEMENTS.contains(kind)) {
            throw invalid("Say what went in or out, and how much.");
        }
        drawerOccurrence(orgId, eventId, sessionId);
        return transactions.execute(s -> {
            CashDrawers.Session updated = drawers.movement(orgId, sessionId, kind, amountMinor, note, userId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "box_office.drawer_" + kind.toLowerCase(java.util.Locale.ROOT),
                    "cash_drawer_session",
                    sessionId.toString(),
                    null,
                    Map.of("eventId", eventId, "amountMinor", amountMinor),
                    note));
            return updated;
        });
    }

    @Override
    public CashDrawers.Session closeDrawer(UUID orgId, UUID userId, UUID eventId, UUID sessionId, long countedMinor) {
        drawerOccurrence(orgId, eventId, sessionId);
        return transactions.execute(s -> {
            CashDrawers.Session closed = drawers.close(orgId, sessionId, countedMinor, userId);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    orgId,
                    "box_office.drawer_closed",
                    "cash_drawer_session",
                    sessionId.toString(),
                    null,
                    Map.of(
                            "eventId", eventId,
                            "countedMinor", countedMinor,
                            "expectedMinor", closed.expectedMinor()),
                    null));
            return closed;
        });
    }

    // --- refunds -------------------------------------------------------------------------------------------------

    private record Part(UUID lineId, int quantity, long amountMinor) {}

    private record Plan(
            List<Part> parts,
            long total,
            UUID customerId,
            UUID occurrenceId,
            UUID sessionId,
            List<Refunds.Tender> tenders,
            String currency) {}

    @Override
    public Refunded refund(
            UUID orgId, UUID userId, UUID eventId, UUID orderId, String key, RefundRequest request, Instant now) {
        if (key == null || key.strip().length() < 8 || key.strip().length() > 100) {
            throw invalid("Send an Idempotency-Key of 8 to 100 characters with each refund.");
        }
        if (request == null || request.reason() == null || !REASONS.contains(request.reason())) {
            throw invalid("Say why the money is given back.");
        }
        if (request.note() == null || request.note().strip().length() < 3) {
            throw invalid("Write a note about why, for the record.");
        }
        String refundKey = "box-office:" + orderId + ":" + key.strip();
        // The same request again (a double tap, a retry after a lost answer) gives back nothing more, even when this
        // refund took the last of the sale and there is nothing left to plan.
        Refunded earlier = earlierRefund(orgId, orderId, refundKey);
        if (earlier != null) {
            return earlier;
        }
        Plan plan = transactions.execute(s -> plan(orgId, eventId, orderId, request));
        // Cash back over the counter follows the same rule as any refund the business starts: above the threshold it
        // needs a fresh code (SEC-06, plan 9.2); a repeated request (same key) needs none.
        refunds.requireStepUpIfLarge(plan.currency(), plan.total(), refundKey);

        // The money, one payment at a time, newest first; each is idempotent per key (and so is a repeated request).
        List<Refunds.Given> done = new ArrayList<>();
        long toPlace = plan.total();
        int index = 0;
        List<long[]> amounts = new ArrayList<>();
        for (Refunds.Tender t : plan.tenders()) {
            if (toPlace == 0) break;
            long take = Math.min(t.refundableMinor(), toPlace);
            if (take <= 0) continue;
            // The lines follow the money in the same order: the first payment's share first.
            List<Refunds.LineShare> shares = sharesFor(plan.parts(), amounts, take, index == 0);
            done.add(refunds.refundTender(
                    orgId,
                    t.attemptId(),
                    take,
                    request.reason(),
                    userId,
                    request.note().strip(),
                    false,
                    plan.customerId(),
                    plan.sessionId(),
                    shares,
                    null,
                    refundKey,
                    now));
            amounts.add(new long[] {take});
            toPlace -= take;
            index++;
        }
        boolean created = done.stream().anyMatch(Refunds.Given::created);
        long cash = 0;
        int[] takenBack = {0};
        transactions.executeWithoutResult(s -> {
            for (int i = 0; i < done.size(); i++) {
                Refunds.Given g = done.get(i);
                if (g.method().equals("CASH")
                        && !dsl.fetchExists(
                                com.beavent.db.commerce.Tables.CASH_MOVEMENTS,
                                com.beavent.db.commerce.Tables.CASH_MOVEMENTS.REFUND_ID.eq(g.refundId()))) {
                    drawers.recordRefund(orgId, plan.sessionId(), g.refundId(), amounts.get(i)[0], userId);
                }
            }
        });
        for (int i = 0; i < done.size(); i++) {
            if (done.get(i).method().equals("CASH")) cash += amounts.get(i)[0];
        }
        if (created) {
            takenBack[0] = transactions.execute(s -> {
                int voided = issuance.voidDue(orderId, now);
                returnPlaces(orgId, userId, orderId, plan.parts());
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        userId,
                        orgId,
                        "box_office.refunded",
                        "order",
                        orderId.toString(),
                        null,
                        Map.of(
                                "eventId",
                                eventId,
                                "amountMinor",
                                plan.total(),
                                "reason",
                                request.reason(),
                                "ticketsTakenBack",
                                voided),
                        request.note().strip()));
                return voided;
            });
        }
        return new Refunded(orderId, plan.total(), cash, takenBack[0], !created);
    }

    /** What a refund made before under this key gave back, or null when none was made. */
    private Refunded earlierRefund(UUID orgId, UUID orderId, String refundKey) {
        List<Record> made = system.resultQuery(
                        "SELECT amount_minor, method FROM payments.refunds WHERE org_id = ? AND order_id = ?"
                                + " AND starts_with(idempotency_key, ?)",
                        orgId,
                        orderId,
                        "order:" + refundKey + ":")
                .fetch();
        if (made.isEmpty()) {
            return null;
        }
        long all = 0;
        long cash = 0;
        for (Record r : made) {
            long amount = r.get("amount_minor", Long.class);
            all += amount;
            if ("CASH".equals(r.get("method", String.class))) cash += amount;
        }
        return new Refunded(orderId, all, cash, 0, true);
    }

    /** The share of each line's refund that a payment of {@code take} covers, continuing from earlier payments. */
    private static List<Refunds.LineShare> sharesFor(List<Part> parts, List<long[]> before, long take, boolean first) {
        long already = before.stream().mapToLong(a -> a[0]).sum();
        List<Refunds.LineShare> shares = new ArrayList<>();
        long skip = already;
        long fill = take;
        for (Part part : parts) {
            if (fill == 0) break;
            long amount = part.amountMinor();
            if (skip >= amount) {
                skip -= amount;
                continue;
            }
            long available = amount - skip;
            long used = Math.min(available, fill);
            // The units count with the first piece of the line only.
            shares.add(new Refunds.LineShare(part.lineId(), skip == 0 ? part.quantity() : 0, used));
            fill -= used;
            skip = 0;
        }
        return shares;
    }

    private Plan plan(UUID orgId, UUID eventId, UUID orderId, RefundRequest request) {
        UUID occurrenceId = saleOccurrence(orgId, eventId, orderId);
        Record order = system.resultQuery(
                        "SELECT status, customer_id, currency_code FROM commerce.orders WHERE org_id = ? AND id = ?",
                        orgId,
                        orderId)
                .fetchOne();
        if (order == null || !List.of("CONFIRMED", "COMPLETED").contains(order.get("status", String.class))) {
            throw conflict("This sale cannot be given back.");
        }
        Map<UUID, Record> lines = new LinkedHashMap<>();
        for (Record l : system.resultQuery(
                        "SELECT id, quantity, refunded_quantity, total_minor, refunded_minor, description"
                                + " FROM commerce.order_lines WHERE order_id = ? AND line_type = 'TICKET'"
                                + " AND status = 'ACTIVE' ORDER BY seq",
                        orderId)
                .fetch()) {
            lines.put(l.get("id", UUID.class), l);
        }
        List<Part> parts = new ArrayList<>();
        long total = 0;
        if (request.lines() == null) {
            for (Record l : lines.values()) {
                int left = l.get("quantity", Integer.class) - l.get("refunded_quantity", Integer.class);
                long amount = l.get("total_minor", Long.class) - l.get("refunded_minor", Long.class);
                if (left > 0 && amount > 0) {
                    parts.add(new Part(l.get("id", UUID.class), left, amount));
                    total += amount;
                }
            }
        } else {
            Set<UUID> seen = new HashSet<>();
            for (RefundLine rl : request.lines()) {
                Record l = lines.get(rl.orderLineId());
                if (l == null || !seen.add(rl.orderLineId())) {
                    throw invalid("Choose ticket lines of this sale, each once.");
                }
                int left = l.get("quantity", Integer.class) - l.get("refunded_quantity", Integer.class);
                long remaining = l.get("total_minor", Long.class) - l.get("refunded_minor", Long.class);
                if (rl.quantity() < 1 || rl.quantity() > left) {
                    throw invalid(
                            "Only " + left + " of " + l.get("description", String.class) + " can still be given back.");
                }
                long amount =
                        rl.quantity() == left ? remaining : Math.multiplyExact(remaining, (long) rl.quantity()) / left;
                if (amount > 0) {
                    parts.add(new Part(rl.orderLineId(), rl.quantity(), amount));
                    total += amount;
                }
            }
        }
        if (total <= 0) {
            throw conflict("There is nothing left to give back.");
        }
        List<Refunds.Tender> tenders = refunds.tenders(orgId, orderId).stream()
                .filter(t -> t.method().equals("CASH") && t.atVenue())
                .toList();
        long left = tenders.stream().mapToLong(Refunds.Tender::refundableMinor).sum();
        if (total > left) {
            throw conflict("That is more than is left to give back.");
        }
        CashDrawers.Session session = drawers.currentForOccurrence(orgId, occurrenceId);
        if (session == null) {
            throw conflict("Open the cash drawer first, to give the cash back.");
        }
        if (total > session.expectedMinor()) {
            throw new ApiException(ProblemCode.CONSTRAINT_VIOLATION, "There is not that much cash in the drawer.");
        }
        return new Plan(
                parts,
                total,
                order.get("customer_id", UUID.class),
                occurrenceId,
                session.id(),
                tenders,
                order.get("currency_code", String.class).trim());
    }

    /** The places of the tickets given back go on sale again (a return movement against every bucket they used). */
    private void returnPlaces(UUID orgId, UUID userId, UUID orderId, List<Part> parts) {
        for (Part part : parts) {
            List<UUID> buckets = OrderInventory.bucketsOf(
                    dsl,
                    dsl.resultQuery("SELECT occurrence_id FROM commerce.order_lines WHERE id = ?", part.lineId())
                            .fetchOne(0, UUID.class),
                    dsl.resultQuery("SELECT ticket_type_id FROM commerce.order_lines WHERE id = ?", part.lineId())
                            .fetchOne(0, UUID.class));
            buckets.stream()
                    .sorted()
                    .forEach(bucket -> dsl.execute(
                            "INSERT INTO events.inventory_movements (id, org_id, bucket_id, kind, quantity, order_id,"
                                    + " order_line_id, reason, actor_user_id) VALUES (?, ?, ?, 'RETURN', ?, ?, ?, ?, ?)",
                            Ids.newId(),
                            orgId,
                            bucket,
                            part.quantity(),
                            orderId,
                            part.lineId(),
                            "box office refund",
                            userId));
        }
    }
}
