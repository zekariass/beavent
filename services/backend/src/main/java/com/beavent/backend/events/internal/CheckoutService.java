package com.beavent.backend.events.internal;

import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.crm.Tables.CUSTOMERS;

import com.beavent.backend.commerce.Orders;
import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.Extras;
import com.beavent.backend.events.Tickets;
import com.beavent.backend.identity.People;
import com.beavent.backend.identity.PhoneProofs;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.payments.SellerPayments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.SystemDb;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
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
    private static final SecureRandom RANDOM = new SecureRandom();

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final DSLContext system;
    private final Tickets tickets;
    private final Orders orders;
    private final Payments payments;
    private final SellerPayments sellers;
    private final People people;
    private final PhoneProofs phones;
    private final RateLimiter rateLimiter;
    private final int guestPendingPerPhone;
    private final TransactionTemplate systemTransactions;
    private final Outbox outbox;
    private final TicketIssuance issuance;
    private final CheckoutForms forms;
    private final AccessCodeService accessCodes;
    private final ExtraService extras;
    private final PreEventCap salesCap;
    private final String webUrl;
    private final Duration window;
    private final com.beavent.backend.marketing.Marketing marketing;

    private final Limits limits;

    CheckoutService(
            DSLContext dsl,
            TransactionTemplate transactions,
            @SystemDb DSLContext system,
            Tickets tickets,
            Orders orders,
            Payments payments,
            SellerPayments sellers,
            People people,
            PhoneProofs phones,
            RateLimiter rateLimiter,
            @SystemDb TransactionTemplate systemTransactions,
            Outbox outbox,
            TicketIssuance issuance,
            CheckoutForms forms,
            AccessCodeService accessCodes,
            ExtraService extras,
            PreEventCap salesCap,
            com.beavent.backend.marketing.Marketing marketing,
            @Value("${beavent.web.public-url}") String webUrl,
            @Value("${beavent.events.reservation-window:15m}") Duration window,
            @Value("${beavent.events.guest-pending-per-phone:3}") int guestPendingPerPhone,
            Limits limits) {
        this.limits = limits;
        this.dsl = dsl;
        this.transactions = transactions;
        this.system = system;
        this.tickets = tickets;
        this.orders = orders;
        this.payments = payments;
        this.sellers = sellers;
        this.people = people;
        this.phones = phones;
        this.rateLimiter = rateLimiter;
        this.guestPendingPerPhone = guestPendingPerPhone;
        this.systemTransactions = systemTransactions;
        this.outbox = outbox;
        this.issuance = issuance;
        this.forms = forms;
        this.accessCodes = accessCodes;
        this.extras = extras;
        this.salesCap = salesCap;
        this.marketing = marketing;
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

    /** An add-on in the order: what the buyer saw of it, and how many they take. */
    private record ChosenExtra(Extras.Offer offer, int quantity) {}

    private record Cart(
            Record event,
            UUID occurrenceId,
            Instant startsAt,
            String title,
            String source,
            List<Chosen> chosen,
            UUID accessCodeId,
            List<ChosenExtra> extras,
            List<UUID> passDates,
            EventWaitlistService.Held offer) {}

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
        // A waitlist offer (B7): the order buys the tickets it holds, on its date, and nothing else but add-ons. They
        // are
        // held, so the type shows as sold out to everyone: the offer is what makes them buyable. Checked again, locked,
        // when the order is placed.
        EventWaitlistService.Held waitlistOffer = request.waitlistOfferId() == null
                ? null
                : EventWaitlistService.peekOffer(system, request.waitlistOfferId());
        if (waitlistOffer != null) {
            if (request.occurrenceId() != null && !request.occurrenceId().equals(waitlistOffer.occurrenceId())) {
                throw invalid("This offer is for another date.");
            }
            if (request.items().size() != 1
                    || !request.items().getFirst().ticketTypeId().equals(waitlistOffer.ticketTypeId())) {
                throw invalid("An order from a waitlist offer buys the tickets it holds, and no others.");
            }
        }
        Tickets.TicketOptions options = tickets.options(
                        organizerSlug,
                        eventSlug,
                        waitlistOffer != null ? waitlistOffer.occurrenceId() : request.occurrenceId(),
                        now,
                        request.accessCode())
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
            boolean pass = SeriesPass.VALIDITY.equals(o.validity());
            if (waitlistOffer != null) {
                if (!o.state().equals("ON_SALE") && !o.state().equals("SOLD_OUT")) {
                    throw new ApiException(ProblemCode.CONFLICT, "That ticket is not on sale right now.");
                }
                if (item.quantity() > waitlistOffer.quantity()) {
                    throw invalid("This offer holds " + waitlistOffer.quantity() + " tickets.");
                }
            } else {
                switch (o.state()) {
                    case "ON_SALE" -> {}
                    case "SOLD_OUT" ->
                        throw pass
                                ? new ApiException(ProblemCode.SOLD_OUT, "One of the dates this pass covers is full.")
                                : new ApiException(ProblemCode.SOLD_OUT);
                    default -> throw new ApiException(ProblemCode.CONFLICT, "That ticket is not on sale right now.");
                }
            }
            if (waitlistOffer == null && o.left() != null && item.quantity() > o.left()) {
                throw pass
                        ? new ApiException(
                                ProblemCode.SOLD_OUT, "One of the dates this pass covers has too few places.")
                        : new ApiException(ProblemCode.SOLD_OUT);
            }
            int most = waitlistOffer != null ? waitlistOffer.quantity() : o.maxPerOrder();
            if (item.quantity() < Math.min(o.minPerOrder(), most) || item.quantity() > most) {
                throw invalid("Choose from " + Math.min(o.minPerOrder(), most) + " to " + most + " of this ticket.");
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
        // Add-ons for pickup: each must be on sale on this date, within what is left and what one order may take.
        List<ChosenExtra> chosenExtras = new ArrayList<>();
        if (request.extras() != null && !request.extras().isEmpty()) {
            Map<UUID, Extras.Offer> offers = new java.util.HashMap<>();
            for (Extras.Offer offer : extras.offersOf(e.get("id", UUID.class), options.occurrenceId())) {
                offers.put(offer.id(), offer);
            }
            Set<UUID> seenExtras = new HashSet<>();
            for (Checkout.ExtraItem item : request.extras()) {
                if (item == null || item.extraId() == null || item.quantity() < 1) {
                    throw invalid("Choose how many of each add-on.");
                }
                if (!seenExtras.add(item.extraId())) throw invalid("Each add-on appears once.");
                Extras.Offer offer = offers.get(item.extraId());
                if (offer == null) throw invalid("That add-on is not for sale.");
                if (offer.state().equals("SOLD_OUT") || (offer.left() != null && item.quantity() > offer.left())) {
                    throw new ApiException(ProblemCode.SOLD_OUT);
                }
                if (item.quantity() > offer.maxPerOrder()) {
                    throw invalid("An order can take up to " + offer.maxPerOrder() + " of this add-on.");
                }
                chosenExtras.add(new ChosenExtra(offer, item.quantity()));
            }
        }
        // A series pass (plan 6.7) is an order of its own, for the dates still to come: its first date is the order's.
        UUID occurrenceId = options.occurrenceId();
        Instant startsAt = options.startsAt();
        List<UUID> passDates = null;
        if (chosen.stream().anyMatch(c -> SeriesPass.VALIDITY.equals(c.option().validity()))) {
            if (chosen.size() > 1 || !chosenExtras.isEmpty()) {
                throw invalid("A pass is bought on its own, without other tickets or add-ons.");
            }
            SeriesPass.Coverage coverage = SeriesPass.coverage(system, e.get("id", UUID.class), now);
            if (coverage.empty()) {
                throw new ApiException(ProblemCode.CONFLICT, "Every date of this pass has started or was cancelled.");
            }
            passDates = coverage.dates();
            occurrenceId = passDates.getFirst();
            startsAt = coverage.starts().getFirst();
        }
        // A ticket the code unlocked is bought with that code: the order keeps it (and counts one use of it).
        UUID accessCodeId = chosen.stream().anyMatch(c -> c.option().unlocked())
                ? accessCodes
                        .resolve(e.get("id", UUID.class), request.accessCode(), now)
                        .codeId()
                : null;
        return new Cart(
                e,
                occurrenceId,
                startsAt,
                e.get("title", String.class),
                e.get("source_language", String.class),
                chosen,
                accessCodeId,
                chosenExtras,
                passDates,
                waitlistOffer);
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
        List<Orders.ExtraLine> extraLines = new ArrayList<>();
        for (ChosenExtra x : cart.extras()) {
            extraLines.add(new Orders.ExtraLine(
                    x.offer().id(),
                    cart.occurrenceId(),
                    name(x.offer().name(), cart.source()) + " · " + cart.title(),
                    x.quantity(),
                    x.offer().priceMinor()));
        }
        return new Orders.TicketBasket(
                cart.event().get("legal_entity_id", UUID.class),
                customerId,
                userId,
                CHANNEL,
                cart.event().get("currency_code", String.class).trim(),
                lines,
                promoCode == null || promoCode.isBlank() ? null : promoCode.strip(),
                now,
                extraLines);
    }

    private Quote quoteOf(Cart cart, Orders.Quote q, String promoCode) {
        List<Line> lines = new ArrayList<>();
        int tickets = cart.chosen().size();
        for (Orders.PricedLine l : q.lines()) {
            boolean ticket = l.index() < tickets;
            boolean extra = !ticket && l.index() < tickets + cart.extras().size();
            lines.add(new Line(
                    ticket ? "TICKET" : l.type(),
                    ticket ? cart.chosen().get(l.index()).option().id() : null,
                    extra ? cart.extras().get(l.index() - tickets).offer().id() : null,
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
                transactions.execute(s -> {
                    Orders.Quote q = orders.quoteTickets(orgId, basket(cart, null, null, request.promoCode(), now));
                    // The buyer hears at once, not after filling in their details, that online sales are paused.
                    salesCap.check(dsl, orgId, q.totalMinor(), now);
                    return q;
                }),
                request.promoCode());
    }

    // --- placing ----------------------------------------------------------------------------------------------

    /** Who an order is placed for: its buyer's client record in the organization, and what to keep once it is placed. */
    private interface Buyer {

        /** The signed-in buyer; {@code null} for a guest. */
        UUID userId();

        UUID customer(UUID orgId);

        default void placed(UUID orgId, UUID orderId) {}
    }

    @Override
    public Order place(UUID userId, String organizerSlug, String eventSlug, Request request, Instant now) {
        Cart cart = cart(organizerSlug, eventSlug, request, now);
        UUID orderId = placeOrder(
                cart,
                request,
                forms(cart, request),
                new Buyer() {
                    @Override
                    public UUID userId() {
                        return userId;
                    }

                    @Override
                    public UUID customer(UUID orgId) {
                        People.Person person =
                                people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
                        return CheckoutService.this.customer(orgId, person);
                    }
                },
                now);
        return order(userId, orderId, now);
    }

    /** What the order says besides the tickets (who each is for, the answers), checked against what the event asks. */
    private CheckoutForms.Plan forms(Cart cart, Request request) {
        return forms.check(
                cart.event().get("id", UUID.class),
                cart.chosen().stream()
                        .map(c -> new CheckoutForms.Ask(
                                c.option().id(), c.quantity(), c.option().requiresAttendeeDetails()))
                        .toList(),
                request);
    }

    /** Prices and places the order, and keeps its tickets (reserved for the window, or taken at once when free). */
    private UUID placeOrder(Cart cart, Request request, CheckoutForms.Plan plan, Buyer buyer, Instant now) {
        UUID orgId = cart.event().get("org_id", UUID.class);
        UUID userId = buyer.userId();
        return transactions.execute(s -> {
            // Lock order on this path: the waitlist entry and its offer first (as leaving the waitlist does), then the
            // order counter, then the stock rows.
            EventWaitlistService.Held offer = cart.offer() == null
                    ? null
                    : EventWaitlistService.lockOffer(dsl, userId, cart.offer().offerId(), now);
            if (offer != null && cart.chosen().getFirst().quantity() > offer.quantity()) {
                throw invalid("This offer holds " + offer.quantity() + " tickets.");
            }
            UUID customerId = buyer.customer(orgId);
            Orders.TicketBasket basket = basket(cart, customerId, userId, request.promoCode(), now);
            Orders.Quote quote = orders.quoteTickets(orgId, basket);
            boolean free = quote.totalMinor() == 0;
            if (!free && !sellers.available(orgId)) {
                throw new ApiException(
                        ProblemCode.PAYMENT_UNAVAILABLE, "This organizer cannot take online payments yet.");
            }
            // Before an organizer's first event is over, online sales have a cap (docs/04 §3). A first look here turns
            // a
            // buyer away at once when the cap is already reached; the guarantee is `settle` below, at the end.
            salesCap.check(dsl, orgId, quote.totalMinor(), now);
            // The order is written under a provisional number: the legal entity's counter row is locked to the commit
            // (numbers are gapless), so it is taken just before the stock, not before the pricing and the rest.
            Orders.Placed placed = orders.placeTicketsUnnumbered(
                    orgId, basket, free ? "CONFIRMED" : "PENDING_PAYMENT", free ? null : now.plus(window), userId);
            buyer.placed(orgId, placed.orderId());
            if (cart.accessCodeId() != null) accessCodes.use(dsl, orgId, placed.orderId(), cart.accessCodeId());
            forms.store(
                    dsl,
                    orgId,
                    placed.orderId(),
                    plan,
                    java.util.stream.IntStream.range(0, cart.chosen().size())
                            .mapToObj(placed.lineIds()::get)
                            .toList());
            // A series pass lists the dates it covers before its places are taken on every one of them (plan 6.7).
            if (cart.passDates() != null) {
                SeriesPass.record(
                        dsl, orgId, placed.orderId(), placed.lineIds().get(0), cart.passDates(), basket.currency());
            }
            DomainEvent announced = new DomainEvent(
                    "events.order",
                    placed.orderId(),
                    free ? "event_order.confirmed" : "event_order.placed",
                    1,
                    orgId,
                    Map.of(
                            "orderId", placed.orderId(),
                            "eventId", cart.event().get("id", UUID.class),
                            "occurrenceId", cart.occurrenceId(),
                            "guest", userId == null));
            // The tickets are kept for the buyer: reserved for the payment window, or taken at once when it is free.
            // Lock order on every path: the legal entity's order counter, then the stock rows (in bucket order), then
            // (paid orders of a new organizer) the sales cap, which waits for nothing.
            if (free) {
                orders.assignNumber(orgId, placed.orderId());
                if (offer != null) EventWaitlistService.convert(dsl, orgId, offer, placed.orderId(), userId);
                OrderInventory.sell(dsl, orgId, placed.orderId(), userId);
                issuance.issue(dsl, placed.orderId()); // its tickets, in the same transaction
                outbox.publish(announced);
            } else {
                payments.plan(
                        orgId,
                        placed.orderId(),
                        basket.currency(),
                        List.of(new Payments.Installment("FULL", quote.totalMinor(), "ONLINE")));
                outbox.publish(announced);
                orders.assignNumber(orgId, placed.orderId());
                // The offer's hold becomes this order's reservation in the same transaction: never counted twice.
                if (offer != null) EventWaitlistService.convert(dsl, orgId, offer, placed.orderId(), userId);
                OrderInventory.reserve(dsl, orgId, placed.orderId(), userId);
                salesCap.settle(dsl, orgId, quote.totalMinor(), now);
            }
            return placed.orderId();
        });
    }

    /** The business's client record of a person: theirs if they have one, a walk-in with the same phone, or a new one. */
    private UUID customer(UUID orgId, People.Person person) {
        // Two orders of a new buyer at the same moment (a double tap, two tabs) must not both create the record: the
        // second waits for the first to commit and then finds it (load test finding F2).
        dsl.execute(
                "select pg_advisory_xact_lock(hashtextextended(?, 0))",
                "crm.customer:" + orgId + ":" + person.userId());
        UUID existing = dsl.select(CUSTOMERS.ID)
                .from(CUSTOMERS)
                .where(CUSTOMERS.ORG_ID.eq(orgId), CUSTOMERS.USER_ID.eq(person.userId()), CUSTOMERS.STATUS.eq("ACTIVE"))
                .fetchOne(CUSTOMERS.ID);
        if (existing != null) {
            return notBlocked(existing);
        }
        if (person.phone() != null) {
            UUID walkIn = dsl.select(CUSTOMERS.ID)
                    .from(CUSTOMERS)
                    .where(
                            CUSTOMERS.ORG_ID.eq(orgId),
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

    private static final String ORDER_COLUMNS =
            "SELECT o.id, o.org_id, o.number, o.status, o.payment_status, o.currency_code, o.total_minor,"
                    + " o.expires_at, o.placed_at, o.buyer_phone_e164";

    private Record own(UUID userId, UUID orderId) {
        Record o = system.resultQuery(
                        ORDER_COLUMNS + " FROM commerce.orders o WHERE o.id = ? AND o.buyer_user_id = ?"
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
                        "SELECT line_type, ticket_type_id, extra_id, description, quantity, unit_price_minor,"
                                + " discount_minor, total_minor FROM commerce.order_lines WHERE order_id = ? ORDER BY seq",
                        orderId)
                .fetch(l -> new Line(
                        l.get("line_type", String.class),
                        l.get("ticket_type_id", UUID.class),
                        l.get("extra_id", UUID.class),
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
                payment,
                extras.pickups(orderId).stream()
                        .map(p -> new Pickup(p.extraId(), p.name(), p.pickupNote(), p.quantity()))
                        .toList());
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
        People.Person person = people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
        return start(
                o, new Payments.Payer(userId, person.phone(), person.email(), lang(language)), "account/tickets", now);
    }

    private static String lang(String language) {
        return language == null || language.isBlank() ? "en" : language;
    }

    /** Starts the payment of an order: the provider sends the person back to {@code <web>/<language>/<backPath>/<id>}. */
    private Payments.Started start(Record o, Payments.Payer payer, String backPath, Instant now) {
        if (!o.get("status", String.class).equals("PENDING_PAYMENT")) {
            throw new ApiException(ProblemCode.CONFLICT, "This order is not waiting for payment.");
        }
        UUID orgId = o.get("org_id", UUID.class);
        UUID orderId = o.get("id", UUID.class);
        String back = webUrl + "/" + payer.language() + "/" + backPath + "/" + orderId + "?result=";
        EventRef event = eventOf(orderId);
        return payments.start(
                orgId,
                orderId,
                payer,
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
        letGo(o, userId, now);
        return view(own(userId, orderId), now);
    }

    private void letGo(Record o, UUID actor, Instant now) {
        if (!o.get("status", String.class).equals("PENDING_PAYMENT")) {
            throw new ApiException(ProblemCode.CONFLICT, "Only an order waiting for payment can be cancelled here.");
        }
        UUID orgId = o.get("org_id", UUID.class);
        UUID orderId = o.get("id", UUID.class);
        transactions.executeWithoutResult(s -> {
            OrderInventory.release(dsl, orgId, orderId, actor);
            CheckoutSweeps.close(dsl, orgId, orderId, "CANCELLED", actor, now);
        });
        payments.cancel(orgId, orderId, "CANCELLED");
    }

    // --- guests: buying without an account ----------------------------------------------------------------------

    @Override
    public void recordNewsAgreement(UUID orderId, com.beavent.backend.marketing.Marketing.Agreement agreement) {
        if (agreement == null || !agreement.agreed()) {
            return;
        }
        Record order = system.resultQuery("SELECT org_id, customer_id FROM commerce.orders WHERE id = ?", orderId)
                .fetchOne();
        if (order == null || order.get("customer_id") == null) {
            return;
        }
        Map<String, Object> evidence = new java.util.LinkedHashMap<>();
        evidence.put("surface", "event_checkout");
        evidence.put("orderId", orderId.toString());
        if (agreement.wording() != null) evidence.put("wording", agreement.wording());
        marketing.recordAgreement(
                order.get("org_id", UUID.class), order.get("customer_id", UUID.class), null, "CHECKOUT", evidence);
    }

    @Override
    public GuestOrder placeAsGuest(String organizerSlug, String eventSlug, Request request, Guest guest, Instant now) {
        String name = guest == null || guest.name() == null ? "" : guest.name().strip();
        if (name.isEmpty() || name.length() > 120) {
            throw invalid("Give the name the tickets are for.");
        }
        // The order is checked before the code is used, so a code is not lost to an order that cannot be placed.
        Cart cart = cart(organizerSlug, eventSlug, request, now);
        CheckoutForms.Plan plan = forms(cart, request);
        String phone = phones.verify(guest.challengeId(), guest.code(), PhoneProofs.Purpose.GUEST_CHECKOUT, null);
        // Abuse limits per verified phone: orders an hour, and orders holding tickets without being paid.
        rateLimiter.hit(
                "guest-order:phone:" + phone, limits.events().guestOrdersPerPhonePerHour(), Duration.ofHours(1));
        String key = newKey();
        UUID orderId = placeOrder(
                cart,
                request,
                plan,
                new Buyer() {
                    @Override
                    public UUID userId() {
                        return null;
                    }

                    @Override
                    public UUID customer(UUID orgId) {
                        int waiting = system.resultQuery(
                                        "SELECT count(*) FROM events.guest_orders g JOIN commerce.orders o ON o.id = g.order_id"
                                                + " WHERE g.phone_e164 = ? AND g.claimed_at IS NULL"
                                                + " AND o.status = 'PENDING_PAYMENT'",
                                        phone)
                                .fetchOne(0, Integer.class);
                        if (waiting >= guestPendingPerPhone) {
                            throw new ApiException(
                                    ProblemCode.RATE_LIMITED,
                                    "This number has orders waiting for payment. Pay or cancel them first.");
                        }
                        return guestCustomer(orgId, phone, name);
                    }

                    @Override
                    public void placed(UUID orgId, UUID orderId) {
                        dsl.update(ORDERS)
                                .set(ORDERS.BUYER_NAME, name)
                                .set(ORDERS.BUYER_PHONE_E164, phone)
                                .where(ORDERS.ID.eq(orderId))
                                .execute();
                        dsl.execute(
                                "INSERT INTO events.guest_orders (order_id, org_id, phone_e164, buyer_name, access_hash)"
                                        + " VALUES (?, ?, ?, ?, ?)",
                                orderId,
                                orgId,
                                phone,
                                name,
                                hash(key));
                    }
                },
                now);
        return new GuestOrder(key, view(guestOwn(orderId, key), now));
    }

    /** The business's client record of a phone number: one they already have, or a new one. */
    private UUID guestCustomer(UUID orgId, String phone, String name) {
        UUID existing = dsl.select(CUSTOMERS.ID)
                .from(CUSTOMERS)
                .where(CUSTOMERS.ORG_ID.eq(orgId), CUSTOMERS.PHONE_E164.eq(phone), CUSTOMERS.STATUS.eq("ACTIVE"))
                .orderBy(org.jooq.impl.DSL.field(CUSTOMERS.USER_ID.isNull()), CUSTOMERS.FIRST_SEEN_AT)
                .limit(1)
                .fetchOne(CUSTOMERS.ID);
        if (existing != null) {
            return notBlocked(existing);
        }
        UUID id = Ids.newId();
        dsl.insertInto(CUSTOMERS)
                .set(CUSTOMERS.ID, id)
                .set(CUSTOMERS.ORG_ID, orgId)
                .set(CUSTOMERS.DISPLAY_NAME, name)
                .set(CUSTOMERS.PHONE_E164, phone)
                .set(CUSTOMERS.SOURCE, "EVENT_ORDER")
                .execute();
        return id;
    }

    /** A random key with 256 bits; only its hash is stored. */
    private static String newKey() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String hash(String key) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The guest order the key opens (until it is claimed): the key given at checkout, or the one sent with the tickets. */
    private Record guestOwn(UUID orderId, String key) {
        Record o = key == null || key.isBlank()
                ? null
                : system.resultQuery(
                                ORDER_COLUMNS
                                        + " FROM commerce.orders o JOIN events.guest_orders g ON g.order_id = o.id"
                                        + " WHERE o.id = ? AND (g.access_hash = ? OR g.link_hash = ?) AND g.claimed_at IS NULL",
                                orderId,
                                hash(key),
                                hash(key))
                        .fetchOne();
        if (o == null) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such order.");
        }
        return o;
    }

    @Override
    public Optional<UUID> organizationOfGuestOrder(UUID orderId, String accessKey) {
        try {
            return Optional.of(guestOwn(orderId, accessKey).get("org_id", UUID.class));
        } catch (ApiException e) {
            return Optional.empty();
        }
    }

    @Override
    public Order guestOrder(UUID orderId, String accessKey, Instant now) {
        return view(guestOwn(orderId, accessKey), now);
    }

    @Override
    public Payments.Started startGuestPayment(UUID orderId, String accessKey, String language, Instant now) {
        Record o = guestOwn(orderId, accessKey);
        String phone = o.get("buyer_phone_e164", String.class);
        return start(o, new Payments.Payer(null, phone, null, lang(language)), "tickets/order", now);
    }

    @Override
    public Order checkGuestPayment(UUID orderId, String accessKey, Instant now) {
        Record o = guestOwn(orderId, accessKey);
        if (o.get("status", String.class).equals("PENDING_PAYMENT")) {
            payments.check(o.get("org_id", UUID.class), orderId, now);
        }
        return view(guestOwn(orderId, accessKey), now);
    }

    @Override
    public Order cancelGuestOrder(UUID orderId, String accessKey, Instant now) {
        letGo(guestOwn(orderId, accessKey), null, now);
        return view(guestOwn(orderId, accessKey), now);
    }

    // --- claiming guest orders ------------------------------------------------------------------------------------

    @Override
    public Claimed claimGuestOrders(UUID userId, UUID challengeId, String code, Instant now) {
        String phone = phones.verify(challengeId, code, PhoneProofs.Purpose.CLAIM_GUEST_ORDERS, userId);
        List<UUID> claimed = systemTransactions.execute(s -> {
            List<Record> rows = system.resultQuery(
                            "SELECT order_id, org_id FROM events.guest_orders WHERE phone_e164 = ? AND claimed_at IS NULL"
                                    + " ORDER BY created_at FOR UPDATE",
                            phone)
                    .fetch();
            Set<UUID> orgs = new java.util.LinkedHashSet<>();
            List<UUID> ids = new ArrayList<>();
            for (Record r : rows) {
                UUID orderId = r.get("order_id", UUID.class);
                UUID orgId = r.get("org_id", UUID.class);
                system.execute(
                        "UPDATE events.guest_orders SET claimed_by_user_id = ?, claimed_at = ?::timestamptz,"
                                + " access_hash = NULL, link_hash = NULL WHERE order_id = ?",
                        userId,
                        now.atOffset(java.time.ZoneOffset.UTC).toString(),
                        orderId);
                system.execute(
                        "UPDATE commerce.orders SET buyer_user_id = ?, version = version + 1, updated_at = now()"
                                + " WHERE id = ? AND buyer_user_id IS NULL",
                        userId,
                        orderId);
                // The tickets go with the order: the person holds them now, and the order's key no longer opens them.
                system.execute(
                        "UPDATE events.tickets SET holder_user_id = ?, updated_at = now()"
                                + " WHERE order_id = ? AND holder_user_id IS NULL",
                        userId,
                        orderId);
                orgs.add(orgId);
                ids.add(orderId);
            }
            // Each business's client record of the number becomes the person's, unless they already have one there.
            for (UUID orgId : orgs) {
                system.execute(
                        "UPDATE crm.customers SET user_id = ?, updated_at = now() WHERE id = ("
                                + "SELECT c.id FROM crm.customers c WHERE c.org_id = ? AND c.phone_e164 = ?"
                                + " AND c.user_id IS NULL AND c.status = 'ACTIVE' ORDER BY c.first_seen_at LIMIT 1)"
                                + " AND NOT EXISTS (SELECT 1 FROM crm.customers x WHERE x.org_id = ? AND x.user_id = ?"
                                + " AND x.status = 'ACTIVE')",
                        userId,
                        orgId,
                        phone,
                        orgId,
                        userId);
            }
            return ids;
        });
        Set<UUID> taken = new HashSet<>(claimed);
        return new Claimed(
                claimed.size(),
                mine(userId).stream().filter(x -> taken.contains(x.id())).toList());
    }
}
