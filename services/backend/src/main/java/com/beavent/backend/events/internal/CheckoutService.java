package com.beavent.backend.events.internal;

import static com.beavent.db.crm.Tables.CUSTOMERS;

import com.beavent.backend.commerce.Orders;
import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.identity.People;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.payments.SellerPayments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Buying tickets (plan 6.4). What may be bought, and at what price, is what {@link Tickets#options} shows a buyer; an
 * order asks for some of those, is priced and placed by {@link Orders}, and keeps the tickets it asked for (inventory
 * movements, {@link OrderInventory}) for the payment window. Paid, the order is confirmed by {@link EventFulfilment};
 * not paid in time, {@link CheckoutSweeps} lets the tickets go.
 */
@Component
class CheckoutService implements Checkout {

    private static final String CHANNEL = "MARKETPLACE_WEB";

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final DSLContext system;
    private final Tickets tickets;
    private final Orders orders;
    private final Payments payments;
    private final SellerPayments sellers;
    private final People people;
    private final Outbox outbox;
    private final String webUrl;
    private final Duration window;

    CheckoutService(
            DSLContext dsl,
            TransactionTemplate transactions,
            @SystemDb DSLContext system,
            Tickets tickets,
            Orders orders,
            Payments payments,
            SellerPayments sellers,
            People people,
            Outbox outbox,
            @Value("${beavent.web.public-url}") String webUrl,
            @Value("${beavent.events.reservation-window:15m}") Duration window) {
        this.dsl = dsl;
        this.transactions = transactions;
        this.system = system;
        this.tickets = tickets;
        this.orders = orders;
        this.payments = payments;
        this.sellers = sellers;
        this.people = people;
        this.outbox = outbox;
        this.webUrl = webUrl;
        this.window = window;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    // --- what is being bought ---------------------------------------------------------------------------------

    private record Chosen(Tickets.TicketOption option, int quantity, long unitPriceMinor) {}

    private record Cart(
            Record event, UUID occurrenceId, Instant startsAt, String title, String source, List<Chosen> chosen) {}

    private Record eventRow(String organizerSlug, String eventSlug) {
        Record e = system.resultQuery("""
                        SELECT e.id, e.org_id, e.legal_entity_id, e.status, e.currency_code, e.max_tickets_per_order,
                               e.source_language,
                               (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id
                                 ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title
                          FROM events.events e JOIN tenant.organizations o ON o.id = e.org_id
                         WHERE o.slug = ?::citext AND e.slug = ?::citext
                           AND o.status IN ('ACTIVE','ONBOARDING') AND e.visibility IN ('PUBLIC','UNLISTED')
                           AND e.status IN ('PUBLISHED','SALES_PAUSED')
                        """, organizerSlug, eventSlug).fetchOne();
        if (e == null) {
            throw notFound();
        }
        return e;
    }

    @Override
    public Optional<UUID> organizationOfEvent(String organizerSlug, String eventSlug) {
        try {
            return Optional.of(eventRow(organizerSlug, eventSlug).get("org_id", UUID.class));
        } catch (ApiException e) {
            return Optional.empty();
        }
    }

    /** What the buyer asked for, checked against what is on sale now. */
    private Cart cart(String organizerSlug, String eventSlug, Request request, Instant now) {
        Record e = eventRow(organizerSlug, eventSlug);
        if (!e.get("status", String.class).equals("PUBLISHED")) {
            throw new ApiException(ProblemCode.CONFLICT, "Tickets are not on sale right now.");
        }
        if (request == null || request.items() == null || request.items().isEmpty()) {
            throw invalid("Choose at least one ticket.");
        }
        if (request.occurrenceId() == null) {
            int upcoming = system.resultQuery(
                            "SELECT count(*) FROM events.occurrences WHERE event_id = ? AND ends_at > ?::timestamptz"
                                    + " AND status <> 'CANCELLED'",
                            e.get("id", UUID.class),
                            now.toString())
                    .fetchOne(0, Integer.class);
            if (upcoming > 1) {
                throw invalid("Choose a date.");
            }
        }
        Tickets.TicketOptions options = tickets.options(organizerSlug, eventSlug, request.occurrenceId(), now)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such date."));
        List<Chosen> chosen = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        int total = 0;
        for (Item item : request.items()) {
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
                default -> throw new ApiException(ProblemCode.CONFLICT, "That ticket is not on sale right now.");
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
        return new Cart(
                e,
                options.occurrenceId(),
                options.startsAt(),
                e.get("title", String.class),
                e.get("source_language", String.class),
                chosen);
    }

    private static String name(Map<String, String> texts, String preferred) {
        if (texts.containsKey(preferred)) return texts.get(preferred);
        return texts.values().stream().findFirst().orElse("Ticket");
    }

    private Orders.TicketBasket basket(Cart cart, UUID customerId, UUID userId, String promoCode, Instant now) {
        List<Orders.TicketLine> lines = new ArrayList<>();
        for (Chosen c : cart.chosen()) {
            lines.add(new Orders.TicketLine(
                    c.option().id(),
                    cart.occurrenceId(),
                    name(c.option().name(), cart.source()) + " · " + cart.title(),
                    c.quantity(),
                    c.unitPriceMinor()));
        }
        return new Orders.TicketBasket(
                cart.event().get("legal_entity_id", UUID.class),
                customerId,
                userId,
                CHANNEL,
                cart.event().get("currency_code", String.class).trim(),
                lines,
                promoCode == null || promoCode.isBlank() ? null : promoCode.strip(),
                now);
    }

    private Quote quoteOf(Cart cart, Orders.Quote q, String promoCode) {
        List<Line> lines = new ArrayList<>();
        for (Orders.PricedLine l : q.lines()) {
            boolean ticket = l.index() < cart.chosen().size();
            lines.add(new Line(
                    ticket ? "TICKET" : l.type(),
                    ticket ? cart.chosen().get(l.index()).option().id() : null,
                    l.description(),
                    l.quantity(),
                    l.unitPriceMinor(),
                    l.discountMinor(),
                    l.totalMinor()));
        }
        return new Quote(
                cart.occurrenceId(),
                q.currency(),
                lines,
                q.subtotalMinor(),
                q.discountMinor(),
                q.taxMinor(),
                q.buyerFeesMinor(),
                q.totalMinor(),
                q.promo() == null ? null : q.promo().code(),
                q.promo() == null ? null : q.promo().status());
    }

    @Override
    public Quote quote(String organizerSlug, String eventSlug, Request request, Instant now) {
        Cart cart = cart(organizerSlug, eventSlug, request, now);
        UUID orgId = cart.event().get("org_id", UUID.class);
        return quoteOf(
                cart,
                transactions.execute(
                        s -> orders.quoteTickets(orgId, basket(cart, null, null, request.promoCode(), now))),
                request.promoCode());
    }

    // --- placing ----------------------------------------------------------------------------------------------

    @Override
    public Order place(UUID userId, String organizerSlug, String eventSlug, Request request, Instant now) {
        Cart cart = cart(organizerSlug, eventSlug, request, now);
        UUID orgId = cart.event().get("org_id", UUID.class);
        UUID orderId = transactions.execute(s -> {
            People.Person person = people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
            UUID customerId = customer(orgId, person);
            Orders.TicketBasket basket = basket(cart, customerId, userId, request.promoCode(), now);
            Orders.Quote quote = orders.quoteTickets(orgId, basket);
            boolean free = quote.totalMinor() == 0;
            if (!free && !sellers.available(orgId)) {
                throw new ApiException(
                        ProblemCode.PAYMENT_UNAVAILABLE, "This organizer cannot take online payments yet.");
            }
            Orders.Placed placed = orders.placeTickets(
                    orgId, basket, free ? "CONFIRMED" : "PENDING_PAYMENT", free ? null : now.plus(window), userId);
            // The tickets are kept for the buyer: reserved for the payment window, or taken at once when it is free.
            if (free) {
                OrderInventory.sell(dsl, orgId, placed.orderId(), userId);
            } else {
                OrderInventory.reserve(dsl, orgId, placed.orderId(), userId);
                payments.plan(
                        orgId,
                        placed.orderId(),
                        basket.currency(),
                        List.of(new Payments.Installment("FULL", quote.totalMinor(), "ONLINE")));
            }
            outbox.publish(new DomainEvent(
                    "events.order",
                    placed.orderId(),
                    free ? "event_order.confirmed" : "event_order.placed",
                    1,
                    orgId,
                    Map.of(
                            "orderId", placed.orderId(),
                            "eventId", cart.event().get("id", UUID.class),
                            "occurrenceId", cart.occurrenceId())));
            return placed.orderId();
        });
        return order(userId, orderId, now);
    }

    /** The business's client record of a person: theirs if they have one, a walk-in with the same phone, or a new one. */
    private UUID customer(UUID orgId, People.Person person) {
        UUID existing = dsl.select(CUSTOMERS.ID)
                .from(CUSTOMERS)
                .where(CUSTOMERS.USER_ID.eq(person.userId()), CUSTOMERS.STATUS.eq("ACTIVE"))
                .fetchOne(CUSTOMERS.ID);
        if (existing != null) {
            return notBlocked(existing);
        }
        if (person.phone() != null) {
            UUID walkIn = dsl.select(CUSTOMERS.ID)
                    .from(CUSTOMERS)
                    .where(
                            CUSTOMERS.PHONE_E164.eq(person.phone()),
                            CUSTOMERS.USER_ID.isNull(),
                            CUSTOMERS.STATUS.eq("ACTIVE"))
                    .orderBy(CUSTOMERS.FIRST_SEEN_AT)
                    .limit(1)
                    .fetchOne(CUSTOMERS.ID);
            if (walkIn != null) {
                notBlocked(walkIn);
                dsl.update(CUSTOMERS)
                        .set(CUSTOMERS.USER_ID, person.userId())
                        .where(CUSTOMERS.ID.eq(walkIn))
                        .execute();
                return walkIn;
            }
        }
        String name = person.displayName() != null
                ? person.displayName()
                : String.join(
                                " ",
                                java.util.stream.Stream.of(person.firstName(), person.lastName())
                                        .filter(Objects::nonNull)
                                        .toList())
                        .strip();
        if (name.isEmpty()) {
            name = person.phone() != null ? person.phone() : Objects.requireNonNullElse(person.email(), "Customer");
        }
        UUID id = Ids.newId();
        dsl.insertInto(CUSTOMERS)
                .set(CUSTOMERS.ID, id)
                .set(CUSTOMERS.ORG_ID, orgId)
                .set(CUSTOMERS.USER_ID, person.userId())
                .set(CUSTOMERS.FIRST_NAME, person.firstName())
                .set(CUSTOMERS.LAST_NAME, person.lastName())
                .set(CUSTOMERS.DISPLAY_NAME, name)
                .set(CUSTOMERS.PHONE_E164, person.phone())
                .set(CUSTOMERS.EMAIL, person.email())
                .set(CUSTOMERS.PREFERRED_LANGUAGE, person.language())
                .set(CUSTOMERS.SOURCE, "DIRECT_LINK")
                .execute();
        return id;
    }

    private UUID notBlocked(UUID customerId) {
        if (dsl.fetchExists(CUSTOMERS, CUSTOMERS.ID.eq(customerId).and(CUSTOMERS.IS_BLOCKED.isTrue()))) {
            throw new ApiException(ProblemCode.FORBIDDEN, "This organizer takes orders by phone. Please call them.");
        }
        return customerId;
    }

    // --- reading ----------------------------------------------------------------------------------------------

    private Instant at(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private EventRef eventOf(UUID orderId) {
        Record r = system.resultQuery("""
                        SELECT e.id, org.slug::text AS org_slug, e.slug::text AS event_slug, occ.id AS occ_id,
                               occ.starts_at, occ.timezone, occ.slot_label,
                               (SELECT t.title FROM events.event_translations t WHERE t.event_id = e.id
                                 ORDER BY (t.language_code = e.source_language) DESC LIMIT 1) AS title
                          FROM commerce.order_lines l
                          JOIN events.occurrences occ ON occ.id = l.occurrence_id
                          JOIN events.events e ON e.id = occ.event_id
                          JOIN tenant.organizations org ON org.id = e.org_id
                         WHERE l.order_id = ? AND l.line_type = 'TICKET' ORDER BY l.seq LIMIT 1
                        """, orderId).fetchOne();
        if (r == null) {
            return null;
        }
        return new EventRef(
                r.get("id", UUID.class),
                r.get("org_slug", String.class),
                r.get("event_slug", String.class),
                r.get("title", String.class),
                r.get("occ_id", UUID.class),
                at(r, "starts_at"),
                r.get("timezone", String.class),
                r.get("slot_label", String.class));
    }

    private Record own(UUID userId, UUID orderId) {
        Record o = system.resultQuery(
                        "SELECT o.id, o.org_id, o.number, o.status, o.payment_status, o.currency_code, o.total_minor,"
                                + " o.expires_at, o.placed_at FROM commerce.orders o WHERE o.id = ? AND o.buyer_user_id = ?"
                                + " AND EXISTS (SELECT 1 FROM commerce.order_lines l WHERE l.order_id = o.id"
                                + " AND l.line_type = 'TICKET')",
                        orderId,
                        userId)
                .fetchOne();
        if (o == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return o;
    }

    @Override
    public Optional<UUID> organizationOf(UUID userId, UUID orderId) {
        return system.resultQuery(
                        "SELECT org_id FROM commerce.orders WHERE id = ? AND buyer_user_id = ?", orderId, userId)
                .fetchOptional(0, UUID.class);
    }

    private Order view(Record o, Instant now) {
        UUID orderId = o.get("id", UUID.class);
        List<Line> lines = system.resultQuery(
                        "SELECT line_type, ticket_type_id, description, quantity, unit_price_minor, discount_minor,"
                                + " total_minor FROM commerce.order_lines WHERE order_id = ? ORDER BY seq",
                        orderId)
                .fetch(l -> new Line(
                        l.get("line_type", String.class),
                        l.get("ticket_type_id", UUID.class),
                        l.get("description", String.class),
                        l.get("quantity", Integer.class),
                        l.get("unit_price_minor", Long.class),
                        l.get("discount_minor", Long.class),
                        l.get("total_minor", Long.class)));
        String status = o.get("status", String.class);
        Payments.Status payment =
                status.equals("PENDING_PAYMENT") ? payments.status(o.get("org_id", UUID.class), orderId, now) : null;
        return new Order(
                orderId,
                o.get("number", String.class),
                status,
                o.get("payment_status", String.class),
                o.get("currency_code", String.class).trim(),
                o.get("total_minor", Long.class),
                at(o, "expires_at"),
                at(o, "placed_at"),
                eventOf(orderId),
                lines,
                payment);
    }

    @Override
    public Order order(UUID userId, UUID orderId, Instant now) {
        return view(own(userId, orderId), now);
    }

    @Override
    public List<Summary> mine(UUID userId) {
        List<Summary> out = new ArrayList<>();
        for (Record o : system.resultQuery(
                        "SELECT o.id, o.number, o.status, o.payment_status, o.currency_code, o.total_minor, o.placed_at"
                                + " FROM commerce.orders o WHERE o.buyer_user_id = ? AND EXISTS (SELECT 1 FROM"
                                + " commerce.order_lines l WHERE l.order_id = o.id AND l.line_type = 'TICKET')"
                                + " ORDER BY o.placed_at DESC, o.id DESC LIMIT 100",
                        userId)
                .fetch()) {
            out.add(new Summary(
                    o.get("id", UUID.class),
                    o.get("number", String.class),
                    o.get("status", String.class),
                    o.get("payment_status", String.class),
                    o.get("currency_code", String.class).trim(),
                    o.get("total_minor", Long.class),
                    at(o, "placed_at"),
                    eventOf(o.get("id", UUID.class))));
        }
        return out;
    }

    // --- paying and letting go --------------------------------------------------------------------------------

    @Override
    public Payments.Started startPayment(UUID userId, UUID orderId, String language, Instant now) {
        Record o = own(userId, orderId);
        if (!o.get("status", String.class).equals("PENDING_PAYMENT")) {
            throw new ApiException(ProblemCode.CONFLICT, "This order is not waiting for payment.");
        }
        UUID orgId = o.get("org_id", UUID.class);
        People.Person person = people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
        String lang = language == null || language.isBlank() ? "en" : language;
        String back = webUrl + "/" + lang + "/account/tickets/" + orderId + "?result=";
        EventRef event = eventOf(orderId);
        return payments.start(
                orgId,
                orderId,
                new Payments.Payer(userId, person.phone(), person.email(), lang),
                new Payments.Urls(
                        URI.create(back + "success"), URI.create(back + "cancel"), URI.create(back + "error")),
                "Beavent · " + (event == null ? "" : event.title() + " · ") + o.get("number", String.class),
                now);
    }

    @Override
    public Order checkPayment(UUID userId, UUID orderId, Instant now) {
        Record o = own(userId, orderId);
        if (o.get("status", String.class).equals("PENDING_PAYMENT")) {
            payments.check(o.get("org_id", UUID.class), orderId, now);
        }
        return view(own(userId, orderId), now);
    }

    @Override
    public Order cancel(UUID userId, UUID orderId, Instant now) {
        Record o = own(userId, orderId);
        if (!o.get("status", String.class).equals("PENDING_PAYMENT")) {
            throw new ApiException(ProblemCode.CONFLICT, "Only an order waiting for payment can be cancelled here.");
        }
        UUID orgId = o.get("org_id", UUID.class);
        transactions.executeWithoutResult(s -> {
            OrderInventory.release(dsl, orgId, orderId, userId);
            CheckoutSweeps.close(dsl, orgId, orderId, "CANCELLED", userId, now);
        });
        payments.cancel(orgId, orderId, "CANCELLED");
        return view(own(userId, orderId), now);
    }
}
