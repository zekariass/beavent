package com.beavent.backend.vendors.internal;

import static com.beavent.db.commerce.Tables.ORDERS;
import static com.beavent.db.commerce.Tables.ORDER_STATUS_HISTORY;
import static com.beavent.db.commerce.Tables.PAYMENT_SCHEDULE;
import static com.beavent.db.crm.Tables.CUSTOMERS;
import static com.beavent.db.vendors.Tables.BOOKINGS;
import static com.beavent.db.vendors.Tables.LEADS;
import static com.beavent.db.vendors.Tables.PROFILES;
import static com.beavent.db.vendors.Tables.QUOTES;
import static com.beavent.db.vendors.Tables.QUOTE_REQUESTS;

import com.beavent.backend.commerce.Orders;
import com.beavent.backend.identity.People;
import com.beavent.backend.payments.PaymentFulfilment;
import com.beavent.backend.payments.PaymentLinks;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.payments.Payouts;
import com.beavent.backend.payments.Refunds;
import com.beavent.backend.payments.SellerPayments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RequestContext;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.VendorSweeps;
import com.beavent.backend.vendors.internal.VendorBodies.Acceptance;
import com.beavent.backend.vendors.internal.VendorBodies.BalanceLink;
import com.beavent.backend.vendors.internal.VendorBodies.Booking;
import com.beavent.backend.vendors.internal.VendorBodies.BookingPage;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.PageInfo;
import com.beavent.backend.vendors.internal.VendorBodies.PaymentStart;
import com.beavent.db.vendors.tables.records.BookingsRecord;
import com.beavent.db.vendors.tables.records.QuoteRequestsRecord;
import com.beavent.db.vendors.tables.records.QuotesRecord;
import java.net.URI;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Lazy;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Accepting a quote and what follows (docs/11 §3–§5): the vendor's day is held while the deposit is paid through the
 * existing order and payment flow, confirmed when it is captured, given back when it is not paid in time, completed
 * when the event day ends, and cancelled by either side with the refund the terms say. This module owns the orders it
 * places ({@link PaymentFulfilment}).
 *
 * <p>Concurrency: accepting locks the request row, so two quotes of one request are accepted one after the other; the
 * database keeps at most one live booking per request and a vendor's day within its capacity (a trigger that locks the
 * vendor's profile row), so two requests for one vendor's last free day cannot both get it.
 */
@Component
public class VendorBookingService implements PaymentFulfilment, VendorSweeps {

    private static final Logger log = LoggerFactory.getLogger(VendorBookingService.class);
    private static final List<String> LIVE = List.of("HELD", "CONFIRMED", "COMPLETED");

    private final DSLContext system;
    private final TransactionTemplate systemTx;
    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final Orders orders;
    private final Payments payments;
    private final PaymentLinks links;
    private final Refunds refunds;
    private final Payouts payouts;
    private final SellerPayments sellers;
    private final People people;
    private final VendorReads reads;
    private final VendorProperties props;
    private final Outbox outbox;
    private final Audit audit;
    private final String webUrl;

    VendorBookingService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTx,
            DSLContext dsl,
            TransactionTemplate transactions,
            Orders orders,
            @Lazy Payments payments,
            @Lazy PaymentLinks links,
            @Lazy Refunds refunds,
            @Lazy Payouts payouts,
            @Lazy SellerPayments sellers,
            People people,
            VendorReads reads,
            VendorProperties props,
            Outbox outbox,
            Audit audit,
            @Value("${beavent.web.public-url}") String webUrl) {
        this.system = system;
        this.systemTx = systemTx;
        this.dsl = dsl;
        this.transactions = transactions;
        this.orders = orders;
        this.payments = payments;
        this.links = links;
        this.refunds = refunds;
        this.payouts = payouts;
        this.sellers = sellers;
        this.people = people;
        this.reads = reads;
        this.props = props;
        this.outbox = outbox;
        this.audit = audit;
        this.webUrl = webUrl.replaceAll("/+$", "");
    }

    private static OffsetDateTime at(Instant now) {
        return now.atOffset(ZoneOffset.UTC);
    }

    // --- accepting -------------------------------------------------------------------------------------------------

    private record Prepared(UUID bookingId, UUID orderId, String description) {}

    /**
     * The customer accepts a quote: the vendor's day is held, the order placed and the deposit payment started (or the
     * open one resumed when the same quote is accepted again).
     */
    public Acceptance accept(UUID userId, UUID quoteId, String language, Instant now) {
        QuotesRecord q = system.selectFrom(QUOTES)
                .where(QUOTES.ID.eq(quoteId), QUOTES.CUSTOMER_USER_ID.eq(userId))
                .fetchOne();
        if (q == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such quote.");
        UUID orgId = q.getOrgId();
        if (!sellers.available(orgId)) {
            throw new ApiException(ProblemCode.PAYMENT_UNAVAILABLE, "This vendor cannot take online payments yet.");
        }
        // A hold of an earlier acceptance that ran out is given back first, so the request is open again.
        for (UUID stale : system.select(BOOKINGS.ID)
                .from(BOOKINGS)
                .where(BOOKINGS.REQUEST_ID.eq(q.getRequestId()), BOOKINGS.STATUS.eq("HELD"))
                .and(BOOKINGS.HOLD_EXPIRES_AT.le(at(now)))
                .fetch(BOOKINGS.ID)) {
            expireHold(stale, now);
        }
        People.Person person = people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
        Prepared prepared = RequestContext.forOrganization(userId, orgId)
                .call(() -> transactions.execute(tx -> prepare(userId, person, quoteId, now)));
        String lang = language == null || language.isBlank() ? "en" : language;
        String back = webUrl + "/" + lang + "/account/vendor-bookings/" + prepared.bookingId() + "/payment?result=";
        Payments.Started started = RequestContext.forOrganization(userId, orgId)
                .call(() -> payments.start(
                        orgId,
                        prepared.orderId(),
                        new Payments.Payer(userId, person.phone(), person.email(), lang),
                        new Payments.Urls(
                                URI.create(back + "success"), URI.create(back + "cancel"), URI.create(back + "error")),
                        "Beavent · " + reads.vendorName(orgId) + " · " + prepared.description(),
                        now));
        return new Acceptance(
                prepared.bookingId(),
                prepared.orderId(),
                new PaymentStart(
                        started.attemptId(),
                        started.redirectUrl() == null
                                ? null
                                : started.redirectUrl().toString(),
                        started.expiresAt(),
                        started.amountMinor(),
                        started.currency()));
    }

    /** In the customer's session with the vendor's context (the order is placed with the application role). */
    private Prepared prepare(UUID userId, People.Person person, UUID quoteId, Instant now) {
        QuotesRecord q = dsl.selectFrom(QUOTES).where(QUOTES.ID.eq(quoteId)).fetchSingle();
        QuoteRequestsRecord request = dsl.selectFrom(QUOTE_REQUESTS)
                .where(QUOTE_REQUESTS.ID.eq(q.getRequestId()))
                .forUpdate()
                .fetchOne();
        if (request == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such quote.");
        BookingsRecord live = dsl.selectFrom(BOOKINGS)
                .where(BOOKINGS.REQUEST_ID.eq(request.getId()), BOOKINGS.STATUS.in(LIVE))
                .fetchOne();
        if (live != null) {
            boolean resumable = live.getQuoteId().equals(quoteId)
                    && live.getStatus().equals("HELD")
                    && live.getHoldExpiresAt().toInstant().isAfter(now);
            if (resumable) return new Prepared(live.getId(), live.getOrderId(), q.getDescription());
            throw new ApiException(
                    ProblemCode.CONFLICT,
                    live.getQuoteId().equals(quoteId)
                            ? "This quote is already accepted."
                            : "Another quote of this request is being paid or was accepted.");
        }
        if (!request.getStatus().equals("OPEN") && !request.getStatus().equals("ACCEPTING")) {
            throw new ApiException(ProblemCode.CONFLICT, "This request is closed.");
        }
        if (!q.getStatus().equals("SENT") || !q.getValidUntil().toInstant().isAfter(now)) {
            throw new ApiException(ProblemCode.CONFLICT, "This quote can no longer be accepted.");
        }
        // The booking's trigger locks the vendor's profile anyway; taking it first also orders this acceptance after
        // (or before) a suspension by staff.
        var profile = dsl.select(PROFILES.LOCATION_ID, PROFILES.SUSPENDED_AT)
                .from(PROFILES)
                .where(PROFILES.ORG_ID.eq(q.getOrgId()))
                .forUpdate()
                .fetchSingle();
        if (profile.value2() != null) {
            throw new ApiException(ProblemCode.CONFLICT, "This vendor is not taking bookings right now.");
        }
        UUID locationId = profile.value1();
        String currency = q.getCurrencyCode().trim();
        Instant holdUntil = now.plus(props.paymentWindow());
        UUID customer = customerOf(q.getOrgId(), person);
        Orders.Placed placed = orders.place(
                q.getOrgId(),
                new Orders.Basket(
                        locationId,
                        customer,
                        userId,
                        "MARKETPLACE_APP",
                        currency,
                        List.of(new Orders.LineInput(
                                "VENDOR_SERVICE",
                                null,
                                null,
                                null,
                                null,
                                q.getDescription(),
                                q.getQuantity(),
                                q.getUnitPriceMinor())),
                        null,
                        VendorReads.startOf(request.getEventOn(), request.getTimezone()),
                        now),
                "PENDING_PAYMENT",
                holdUntil,
                userId);
        if (placed.quote().totalMinor() != q.getTotalMinor()) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "The price of this quote changed (tax); ask the vendor for a new quote.");
        }
        List<Payments.Installment> plan = q.getBalanceMinor() == 0
                ? List.of(new Payments.Installment("FULL", q.getTotalMinor(), "ONLINE"))
                : List.of(
                        new Payments.Installment("DEPOSIT", q.getDepositMinor(), "ONLINE"),
                        new Payments.Installment(
                                "BALANCE",
                                q.getBalanceMinor(),
                                "AT_VENUE",
                                VendorReads.endOf(q.getBalanceDueOn(), request.getTimezone())));
        payments.plan(q.getOrgId(), placed.orderId(), currency, plan);
        UUID bookingId = Ids.newId();
        try {
            dsl.insertInto(BOOKINGS)
                    .set(BOOKINGS.ID, bookingId)
                    .set(BOOKINGS.ORG_ID, q.getOrgId())
                    .set(BOOKINGS.QUOTE_ID, q.getId())
                    .set(BOOKINGS.LEAD_ID, q.getLeadId())
                    .set(BOOKINGS.REQUEST_ID, request.getId())
                    .set(BOOKINGS.CUSTOMER_USER_ID, userId)
                    .set(BOOKINGS.ORDER_ID, placed.orderId())
                    .set(BOOKINGS.EVENT_ON, request.getEventOn())
                    .set(BOOKINGS.TIMEZONE, request.getTimezone())
                    .set(BOOKINGS.STATUS, "HELD")
                    .set(BOOKINGS.HOLD_EXPIRES_AT, at(holdUntil))
                    .execute();
        } catch (DataAccessException e) {
            throw dayRefused(e);
        }
        dsl.update(QUOTE_REQUESTS)
                .set(QUOTE_REQUESTS.STATUS, "ACCEPTING")
                .where(QUOTE_REQUESTS.ID.eq(request.getId()))
                .execute();
        return new Prepared(bookingId, placed.orderId(), q.getDescription());
    }

    /** What the database said when it refused a booking: the day is full or closed, or the request is taken. */
    static RuntimeException dayRefused(DataAccessException e) {
        String state = null;
        String message = "";
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof SQLException sql && sql.getSQLState() != null) {
                state = sql.getSQLState();
                message = String.valueOf(sql.getMessage());
                break;
            }
        }
        if ("23514".equals(state) && message.contains("does not work")) {
            return new ApiException(ProblemCode.CONFLICT, "The vendor does not work on that day.");
        }
        if ("23514".equals(state) && message.contains("fully booked")) {
            return new ApiException(ProblemCode.CONFLICT, "The vendor is fully booked on that day.");
        }
        if ("23505".equals(state)) {
            return new ApiException(
                    ProblemCode.CONFLICT, "Another quote of this request is being paid or was accepted.");
        }
        return e;
    }

    /** The vendor's customer record for a signed-in person: theirs, a walk-in with their number, or a new one. */
    private UUID customerOf(UUID orgId, People.Person person) {
        UUID existing = dsl.select(CUSTOMERS.ID)
                .from(CUSTOMERS)
                .where(CUSTOMERS.ORG_ID.eq(orgId), CUSTOMERS.USER_ID.eq(person.userId()), CUSTOMERS.STATUS.eq("ACTIVE"))
                .fetchOne(CUSTOMERS.ID);
        if (existing != null) return existing;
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
                .set(CUSTOMERS.SOURCE, "MARKETPLACE")
                .execute();
        return id;
    }

    // --- reading ---------------------------------------------------------------------------------------------------

    Booking view(BookingsRecord b, boolean forVendor, Instant now) {
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        var order = system.select(ORDERS.PAID_MINOR, ORDERS.CURRENCY_CODE)
                .from(ORDERS)
                .where(ORDERS.ID.eq(b.getOrderId()))
                .fetchSingle();
        String state = switch (b.getStatus()) {
            case "HELD" -> payments.status(b.getOrgId(), b.getOrderId(), now).state();
            case "CONFIRMED", "COMPLETED" -> "PAID";
            case "EXPIRED" -> "EXPIRED";
            default -> null;
        };
        VendorBodies.Refund refund = null;
        if (b.getStatus().equals("CANCELLED")) {
            Refunds.Summary s = refunds.summary(b.getOrgId(), b.getOrderId());
            if (s != null) refund = new VendorBodies.Refund(new Money(s.amountMinor(), s.currency()), s.state());
        }
        return reads.booking(b, q, forVendor, order.value1(), state, refund, now);
    }

    private BookingsRecord mine(UUID userId, UUID bookingId) {
        BookingsRecord b = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.ID.eq(bookingId), BOOKINGS.CUSTOMER_USER_ID.eq(userId))
                .fetchOne();
        if (b == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        return b;
    }

    private BookingsRecord ofVendor(UUID orgId, UUID bookingId) {
        BookingsRecord b = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.ID.eq(bookingId), BOOKINGS.ORG_ID.eq(orgId))
                .fetchOne();
        if (b == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        return b;
    }

    public Booking myBooking(UUID userId, UUID bookingId, Instant now) {
        return view(mine(userId, bookingId), false, now);
    }

    public BookingPage myBookings(UUID userId, String cursor, int limit, Instant now) {
        int offset = QuoteRequestService.offset(cursor);
        List<BookingsRecord> rows = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.CUSTOMER_USER_ID.eq(userId))
                .orderBy(BOOKINGS.EVENT_ON.desc(), BOOKINGS.ID.desc())
                .offset(offset)
                .limit(limit + 1)
                .fetch();
        return page(rows, false, offset, limit, now);
    }

    public BookingPage vendorBookings(UUID orgId, boolean past, String cursor, int limit, Instant now) {
        int offset = QuoteRequestService.offset(cursor);
        List<BookingsRecord> rows = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.ORG_ID.eq(orgId))
                .and(
                        past
                                ? BOOKINGS.STATUS.in("COMPLETED", "CANCELLED")
                                : BOOKINGS.STATUS
                                        .eq("CONFIRMED")
                                        .or(BOOKINGS.STATUS.eq("HELD").and(BOOKINGS.HOLD_EXPIRES_AT.gt(at(now)))))
                .orderBy(past ? BOOKINGS.EVENT_ON.desc() : BOOKINGS.EVENT_ON.asc(), BOOKINGS.ID)
                .offset(offset)
                .limit(limit + 1)
                .fetch();
        return page(rows, true, offset, limit, now);
    }

    private BookingPage page(List<BookingsRecord> rows, boolean forVendor, int offset, int limit, Instant now) {
        boolean more = rows.size() > limit;
        List<Booking> items = new ArrayList<>();
        for (BookingsRecord b : more ? rows.subList(0, limit) : rows) items.add(view(b, forVendor, now));
        return new BookingPage(items, new PageInfo(more ? Cursors.encode(String.valueOf(offset + limit)) : null));
    }

    /** The person came back from the provider's page: asks the provider now. */
    public Booking checkPayment(UUID userId, UUID bookingId, Instant now) {
        BookingsRecord b = mine(userId, bookingId);
        RequestContext.forOrganization(userId, b.getOrgId())
                .run(() -> payments.check(b.getOrgId(), b.getOrderId(), now));
        return myBooking(userId, bookingId, now);
    }

    // --- the rest --------------------------------------------------------------------------------------------------

    /** A payment link for the rest, paid online like the deposit. */
    public BalanceLink balanceLink(UUID userId, UUID bookingId, Instant now) {
        BookingsRecord b = mine(userId, bookingId);
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        if (b.getStatus().equals("CANCELLED")) throw restNotDue();
        if (!b.getStatus().equals("CONFIRMED") || b.getBalanceSettled() != null || q.getBalanceMinor() == 0) {
            throw new ApiException(ProblemCode.CONFLICT, "Nothing is left to pay on this booking.");
        }
        PaymentLinks.Created link = links.create(b.getOrgId(), b.getOrderId(), userId, now);
        return new BalanceLink(link.url(), link.expiresAt(), new Money(link.amountMinor(), link.currency()));
    }

    /** The vendor records that the rest was paid to it directly. */
    public Booking balanceReceived(UUID orgId, UUID actor, UUID bookingId, Instant now) {
        ofVendor(orgId, bookingId);
        systemTx.executeWithoutResult(tx -> {
            BookingsRecord b = system.selectFrom(BOOKINGS)
                    .where(BOOKINGS.ID.eq(bookingId))
                    .forUpdate()
                    .fetchSingle();
            QuotesRecord q = system.selectFrom(QUOTES)
                    .where(QUOTES.ID.eq(b.getQuoteId()))
                    .fetchSingle();
            if (b.getStatus().equals("CANCELLED")) throw restNotDue();
            if (!b.getStatus().equals("CONFIRMED") || b.getBalanceSettled() != null || q.getBalanceMinor() == 0) {
                throw new ApiException(ProblemCode.CONFLICT, "There is no open rest to record on this booking.");
            }
            int rows = system.update(PAYMENT_SCHEDULE)
                    .set(PAYMENT_SCHEDULE.STATUS, "PAID")
                    .set(PAYMENT_SCHEDULE.COLLECTED_MINOR, PAYMENT_SCHEDULE.AMOUNT_MINOR)
                    .where(PAYMENT_SCHEDULE.ORDER_ID.eq(b.getOrderId()))
                    .and(PAYMENT_SCHEDULE.KIND.eq("BALANCE"))
                    .and(PAYMENT_SCHEDULE.STATUS.eq("DUE"))
                    .execute();
            if (rows == 0) {
                throw new ApiException(ProblemCode.CONFLICT, "The rest is already paid.");
            }
            system.update(BOOKINGS)
                    .set(BOOKINGS.BALANCE_SETTLED, "DIRECT")
                    .set(BOOKINGS.BALANCE_RECORDED_BY, actor)
                    .where(BOOKINGS.ID.eq(bookingId))
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    actor,
                    orgId,
                    "vendor_booking.balance_recorded",
                    "vendors.booking",
                    bookingId.toString(),
                    null,
                    Map.of(
                            "balanceMinor",
                            q.getBalanceMinor(),
                            "currency",
                            q.getCurrencyCode().trim()),
                    null));
        });
        stopCollecting(orgId, ofVendor(orgId, bookingId).getOrderId());
        return view(ofVendor(orgId, bookingId), true, now);
    }

    /** The reason a cancelled booking's rest is refused: it is not due (docs/11 §4). */
    static final String BOOKING_CANCELLED = "BOOKING_CANCELLED";

    private static ApiException restNotDue() {
        return new ApiException(
                ProblemCode.CONFLICT,
                "The booking was cancelled: the rest is not due.",
                Map.of("reason", BOOKING_CANCELLED));
    }

    private void stopCollecting(UUID orgId, UUID orderId) {
        try {
            payments.cancel(orgId, orderId, "CANCELLED");
        } catch (RuntimeException e) {
            log.warn("Stopping the open payments of order {} failed", orderId, e);
        }
    }

    // --- cancelling ------------------------------------------------------------------------------------------------

    /** The customer cancels. A booking still being paid is simply let go. */
    public Booking cancelByCustomer(UUID userId, UUID bookingId, String reason, Instant now) {
        BookingsRecord b = mine(userId, bookingId);
        if (b.getStatus().equals("HELD")) {
            expireHold(bookingId, now, true);
            return myBooking(userId, bookingId, now);
        }
        cancel(b, "CUSTOMER", userId, null, reason, now);
        return myBooking(userId, bookingId, now);
    }

    /** The vendor cancels: everything paid goes back. Step-up above the refund threshold; audited. */
    public Booking cancelByVendor(UUID orgId, UUID actor, UUID bookingId, String reason, Instant now) {
        BookingsRecord b = ofVendor(orgId, bookingId);
        if (b.getStatus().equals("CONFIRMED")) {
            var order = system.select(ORDERS.PAID_MINOR, ORDERS.REFUNDED_MINOR, ORDERS.CURRENCY_CODE)
                    .from(ORDERS)
                    .where(ORDERS.ID.eq(b.getOrderId()))
                    .fetchSingle();
            refunds.requireStepUpIfLarge(
                    order.value3().trim(), order.value1() - order.value2(), "vendor-cancel:" + bookingId);
        }
        cancel(b, "VENDOR", actor, null, reason, now);
        return view(ofVendor(orgId, bookingId), true, now);
    }

    /**
     * Platform staff cancel on behalf of one side ({@code CUSTOMER} or {@code VENDOR}): that side's path and terms,
     * recorded as done by staff. The admin module checked who may and asked for a fresh code.
     */
    void cancelByStaff(UUID bookingId, String onBehalfOf, UUID staffUserId, String reason, Instant now) {
        if (!onBehalfOf.equals("CUSTOMER") && !onBehalfOf.equals("VENDOR")) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Cancel on behalf of the customer or the vendor.");
        }
        BookingsRecord b =
                system.selectFrom(BOOKINGS).where(BOOKINGS.ID.eq(bookingId)).fetchOne();
        if (b == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        cancel(b, onBehalfOf, staffUserId, staffUserId, reason, now);
    }

    /** @param staff the platform staff member who cancels on behalf of {@code by}, or {@code null} */
    private void cancel(BookingsRecord found, String by, UUID actor, UUID staff, String reason, Instant now) {
        String why = reason == null || reason.isBlank() ? null : reason.strip();
        String said = staff != null
                ? (by.equals("VENDOR")
                        ? "Cancelled by Beavent for the vendor"
                        : "Cancelled by Beavent for the customer")
                : by.equals("VENDOR") ? "Cancelled by the vendor" : "Cancelled by the customer";
        boolean changed = Boolean.TRUE.equals(systemTx.execute(tx -> {
            BookingsRecord b = system.selectFrom(BOOKINGS)
                    .where(BOOKINGS.ID.eq(found.getId()))
                    .forUpdate()
                    .fetchSingle();
            if (b.getStatus().equals("CANCELLED")) return false;
            if (!b.getStatus().equals("CONFIRMED")) {
                throw new ApiException(ProblemCode.CONFLICT, "Only a confirmed booking can be cancelled.");
            }
            if (!now.isBefore(VendorReads.endOf(b.getEventOn(), b.getTimezone()))) {
                throw new ApiException(
                        ProblemCode.CONFLICT, "The event day is over; this booking cannot be cancelled.");
            }
            system.update(BOOKINGS)
                    .set(BOOKINGS.STATUS, "CANCELLED")
                    .set(BOOKINGS.CANCELLED_AT, at(now))
                    .set(BOOKINGS.CANCELLED_BY, by)
                    .set(BOOKINGS.CANCELLED_BY_STAFF, staff)
                    .set(BOOKINGS.CANCEL_REASON, why)
                    .where(BOOKINGS.ID.eq(b.getId()))
                    .execute();
            String from = system.select(ORDERS.STATUS)
                    .from(ORDERS)
                    .where(ORDERS.ID.eq(b.getOrderId()))
                    .forUpdate()
                    .fetchSingle(ORDERS.STATUS);
            system.update(ORDERS)
                    .set(ORDERS.STATUS, "CANCELLED")
                    .set(ORDERS.CANCELLED_AT, at(now))
                    .set(ORDERS.CANCEL_REASON, said)
                    .set(ORDERS.VERSION, ORDERS.VERSION.plus(1))
                    .where(ORDERS.ID.eq(b.getOrderId()))
                    .execute();
            system.insertInto(ORDER_STATUS_HISTORY)
                    .set(ORDER_STATUS_HISTORY.ORG_ID, b.getOrgId())
                    .set(ORDER_STATUS_HISTORY.ORDER_ID, b.getOrderId())
                    .set(ORDER_STATUS_HISTORY.FROM_STATUS, from)
                    .set(ORDER_STATUS_HISTORY.TO_STATUS, "CANCELLED")
                    .set(
                            ORDER_STATUS_HISTORY.ACTOR_KIND,
                            staff != null ? "PLATFORM_ADMIN" : by.equals("VENDOR") ? "STAFF" : "CUSTOMER")
                    .set(ORDER_STATUS_HISTORY.ACTOR_USER_ID, actor)
                    .set(ORDER_STATUS_HISTORY.REASON, said)
                    .execute();
            // Before the refund, which then gives back the fee of what it refunds by the market's policy.
            closeRest(b, "The rest of a cancelled booking is not due and carries no fee");
            // The request is over; the customer asks again for another vendor.
            system.update(QUOTE_REQUESTS)
                    .set(QUOTE_REQUESTS.STATUS, "WITHDRAWN")
                    .set(QUOTE_REQUESTS.WITHDRAWN_AT, at(now))
                    .where(QUOTE_REQUESTS.ID.eq(b.getRequestId()))
                    .execute();
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("bookingId", b.getId().toString());
            payload.put("leadId", b.getLeadId().toString());
            payload.put("customerUserId", b.getCustomerUserId().toString());
            payload.put("cancelledBy", by);
            payload.put("byStaff", staff != null);
            payload.put("vendorName", reads.vendorName(b.getOrgId()));
            payload.put("eventOn", b.getEventOn().toString());
            payload.put("timezone", b.getTimezone());
            outbox.publish(new DomainEvent(
                    "vendors.booking", b.getId(), "vendor_booking.cancelled", 1, b.getOrgId(), payload));
            if (staff != null) {
                var order = system.select(ORDERS.PAID_MINOR, ORDERS.REFUNDED_MINOR, ORDERS.CURRENCY_CODE)
                        .from(ORDERS)
                        .where(ORDERS.ID.eq(b.getOrderId()))
                        .fetchSingle();
                long paid = order.value1() - order.value2();
                Map<String, Object> after = new LinkedHashMap<>();
                after.put("status", "CANCELLED");
                after.put("onBehalfOf", by);
                after.put("refundMinor", paid - keepMinor(b, by, now, paid));
                after.put("currency", order.value3().trim());
                audit.record(new Audit.Entry(
                        Audit.Actor.PLATFORM_STAFF,
                        staff,
                        b.getOrgId(),
                        "vendor_booking.cancelled_by_staff",
                        "vendors.booking",
                        b.getId().toString(),
                        Map.of("status", "CONFIRMED"),
                        after,
                        why));
            } else if (by.equals("VENDOR")) {
                audit.record(new Audit.Entry(
                        Audit.Actor.USER,
                        actor,
                        b.getOrgId(),
                        "vendor_booking.cancelled",
                        "vendors.booking",
                        b.getId().toString(),
                        Map.of("status", "CONFIRMED"),
                        Map.of("status", "CANCELLED"),
                        why));
            }
            return true;
        }));
        if (changed) {
            stopCollecting(found.getOrgId(), found.getOrderId());
            refunds.settleOrder(found.getOrgId(), found.getOrderId(), now);
        }
    }

    /**
     * A cancelled booking's rest is not due any more, and Beavent's fee is only the share of what the vendor keeps
     * (docs/11 §4): what is still due on the order is cancelled, and the fee assessed on the part never paid through
     * Beavent is waived (audited). Nothing of that fee was taken, so nothing moves in the ledger. In the caller's
     * transaction, with the booking locked.
     */
    private void closeRest(BookingsRecord b, String why) {
        system.update(PAYMENT_SCHEDULE)
                .set(PAYMENT_SCHEDULE.STATUS, "CANCELLED")
                .where(PAYMENT_SCHEDULE.ORDER_ID.eq(b.getOrderId()), PAYMENT_SCHEDULE.STATUS.eq("DUE"))
                .execute();
        Refunds.Waived waived = refunds.waiveUnpaidFees(b.getOrgId(), b.getOrderId());
        if (waived.totalMinor() <= 0) return;
        Map<String, Object> fee = new LinkedHashMap<>();
        fee.put("waivedFeeMinor", waived.feeMinor());
        fee.put("waivedVatMinor", waived.vatMinor());
        fee.put("currency", waived.currency());
        audit.record(new Audit.Entry(
                Audit.Actor.SYSTEM,
                null,
                b.getOrgId(),
                "vendor_booking.fee_waived",
                "vendors.booking",
                b.getId().toString(),
                null,
                fee,
                why));
    }

    // --- reviews ---------------------------------------------------------------------------------------------------

    public UUID review(UUID userId, UUID bookingId, int rating, String body, Instant now) {
        BookingsRecord b = mine(userId, bookingId);
        boolean ended = !now.isBefore(VendorReads.endOf(b.getEventOn(), b.getTimezone()));
        if (!(b.getStatus().equals("COMPLETED") || (b.getStatus().equals("CONFIRMED") && ended))) {
            throw new ApiException(ProblemCode.CONFLICT, "You can review the vendor after the event.");
        }
        String language = people.find(userId).map(People.Person::language).orElse(null);
        return systemTx.execute(tx -> {
            UUID id = system.resultQuery(
                            """
                            INSERT INTO discovery.reviews (org_id, author_user_id, order_id, vendor_booking_id, rating,
                                                           body, language_code)
                            VALUES (?, ?, ?, ?, ?, ?, (SELECT code FROM ref.languages WHERE code = ?))
                            ON CONFLICT DO NOTHING RETURNING id
                            """,
                            b.getOrgId(),
                            userId,
                            b.getOrderId(),
                            b.getId(),
                            (short) rating,
                            body == null || body.isBlank() ? null : body.strip(),
                            language)
                    .fetchOne(0, UUID.class);
            if (id == null) throw new ApiException(ProblemCode.CONFLICT, "You already reviewed this vendor.");
            UUID locationId = system.select(PROFILES.LOCATION_ID)
                    .from(PROFILES)
                    .where(PROFILES.ORG_ID.eq(b.getOrgId()))
                    .fetchSingle(PROFILES.LOCATION_ID);
            outbox.publish(new DomainEvent(
                    "review",
                    id,
                    "review.published",
                    1,
                    b.getOrgId(),
                    Map.of("reviewId", id, "locationId", locationId, "rating", rating)));
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    userId,
                    b.getOrgId(),
                    "review.created",
                    "discovery.review",
                    id.toString(),
                    null,
                    Map.of("rating", rating),
                    null));
            return id;
        });
    }

    // --- what a paid vendor order means (payments) -----------------------------------------------------------------

    private BookingsRecord byOrder(UUID orderId) {
        return system.selectFrom(BOOKINGS).where(BOOKINGS.ORDER_ID.eq(orderId)).fetchOne();
    }

    @Override
    public Outcome onPaid(UUID orgId, UUID orderId, long paidMinor, boolean late, Instant now) {
        BookingsRecord found = byOrder(orderId);
        if (found == null) return Outcome.NOT_MINE;
        BookingsRecord b = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.ID.eq(found.getId()))
                .forUpdate()
                .fetchSingle();
        switch (b.getStatus()) {
            case "CONFIRMED" -> {
                // The rest paid through a link. Paid twice (also recorded as paid directly): it goes back.
                if (b.getBalanceSettled() != null) return Outcome.REFUND;
                system.update(BOOKINGS)
                        .set(BOOKINGS.BALANCE_SETTLED, "ONLINE")
                        .where(BOOKINGS.ID.eq(b.getId()))
                        .execute();
                return Outcome.CONFIRMED;
            }
            case "HELD", "EXPIRED" -> {
                // A vendor suspended by staff takes no deposit, even one being paid when it was suspended.
                boolean recheck = b.getStatus().equals("EXPIRED")
                        || !b.getHoldExpiresAt().toInstant().isAfter(now)
                        || suspended(b.getOrgId());
                if (recheck && !stillPossible(b, now)) {
                    system.update(BOOKINGS)
                            .set(BOOKINGS.STATUS, "EXPIRED")
                            .where(BOOKINGS.ID.eq(b.getId()))
                            .execute();
                    return Outcome.REFUND;
                }
                confirm(b, now);
                return Outcome.CONFIRMED;
            }
            default -> {
                // Cancelled, or completed: nothing to honour with this payment.
                return Outcome.REFUND;
            }
        }
    }

    private boolean suspended(UUID orgId) {
        return system.fetchExists(PROFILES, PROFILES.ORG_ID.eq(orgId), PROFILES.SUSPENDED_AT.isNotNull());
    }

    /**
     * A late deposit still books the vendor when nobody else was chosen, the day has room and the vendor is not
     * suspended.
     */
    private boolean stillPossible(BookingsRecord b, Instant now) {
        String request = system.select(QUOTE_REQUESTS.STATUS)
                .from(QUOTE_REQUESTS)
                .where(QUOTE_REQUESTS.ID.eq(b.getRequestId()))
                .forUpdate()
                .fetchSingle(QUOTE_REQUESTS.STATUS);
        if (!request.equals("OPEN") && !request.equals("ACCEPTING")) return false;
        String quote = system.select(QUOTES.STATUS)
                .from(QUOTES)
                .where(QUOTES.ID.eq(b.getQuoteId()))
                .fetchSingle(QUOTES.STATUS);
        if (!quote.equals("SENT")) return false;
        if (!now.isBefore(VendorReads.endOf(b.getEventOn(), b.getTimezone()))) return false;
        boolean other = system.fetchExists(
                BOOKINGS,
                BOOKINGS.REQUEST_ID.eq(b.getRequestId()),
                BOOKINGS.ID.ne(b.getId()),
                BOOKINGS.STATUS
                        .in("CONFIRMED", "COMPLETED")
                        .or(BOOKINGS.STATUS.eq("HELD").and(BOOKINGS.HOLD_EXPIRES_AT.gt(DSL.currentOffsetDateTime()))));
        if (other) return false;
        // The same check as the database's, under the same lock (the trigger then finds the same).
        var profile = system.select(PROFILES.EVENTS_PER_DAY, PROFILES.SUSPENDED_AT)
                .from(PROFILES)
                .where(PROFILES.ORG_ID.eq(b.getOrgId()))
                .forUpdate()
                .fetchSingle();
        if (profile.value2() != null) return false;
        short capacity = profile.value1();
        boolean closed = system.fetchExists(system.selectOne()
                .from("vendors.closed_days")
                .where("org_id = ? AND day = ?", b.getOrgId(), b.getEventOn()));
        int taken = system.fetchCount(
                BOOKINGS,
                BOOKINGS.ORG_ID.eq(b.getOrgId()),
                BOOKINGS.EVENT_ON.eq(b.getEventOn()),
                BOOKINGS.ID.ne(b.getId()),
                BOOKINGS.STATUS
                        .in("CONFIRMED", "COMPLETED")
                        .or(BOOKINGS.STATUS.eq("HELD").and(BOOKINGS.HOLD_EXPIRES_AT.gt(DSL.currentOffsetDateTime()))));
        return !closed && taken < capacity;
    }

    /** The deposit is in: the vendor is booked, the request too, and every other vendor asked has lost it. */
    private void confirm(BookingsRecord b, Instant now) {
        OffsetDateTime t = at(now);
        system.update(BOOKINGS)
                .set(BOOKINGS.STATUS, "CONFIRMED")
                .set(BOOKINGS.CONFIRMED_AT, t)
                .where(BOOKINGS.ID.eq(b.getId()))
                .execute();
        system.update(QUOTES)
                .set(QUOTES.STATUS, "ACCEPTED")
                .where(QUOTES.ID.eq(b.getQuoteId()))
                .execute();
        system.update(LEADS)
                .set(LEADS.STATUS, "WON")
                .set(LEADS.LOST_REASON, (String) null)
                .set(LEADS.DECIDED_AT, t)
                .where(LEADS.ID.eq(b.getLeadId()))
                .execute();
        system.update(QUOTE_REQUESTS)
                .set(QUOTE_REQUESTS.STATUS, "BOOKED")
                .set(QUOTE_REQUESTS.BOOKED_AT, t)
                .where(QUOTE_REQUESTS.ID.eq(b.getRequestId()))
                .execute();
        var lost = system.update(LEADS)
                .set(LEADS.STATUS, "LOST")
                .set(LEADS.LOST_REASON, "CHOSE_OTHER")
                .set(LEADS.DECIDED_AT, t)
                .where(LEADS.REQUEST_ID.eq(b.getRequestId()), LEADS.ID.ne(b.getLeadId()))
                .and(LEADS.STATUS.in("NEW", "QUOTED"))
                .returning(LEADS.ID, LEADS.ORG_ID)
                .fetch();
        system.update(QUOTES)
                .set(QUOTES.STATUS, "CLOSED")
                .where(QUOTES.REQUEST_ID.eq(b.getRequestId()), QUOTES.ID.ne(b.getQuoteId()))
                .and(QUOTES.STATUS.eq("SENT"))
                .execute();
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        String vendor = reads.vendorName(b.getOrgId());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("bookingId", b.getId().toString());
        payload.put("leadId", b.getLeadId().toString());
        payload.put("requestId", b.getRequestId().toString());
        payload.put("customerUserId", b.getCustomerUserId().toString());
        payload.put("vendorName", vendor);
        payload.put("customerName", reads.givenName(b.getCustomerUserId()));
        payload.put("eventOn", b.getEventOn().toString());
        payload.put("timezone", b.getTimezone());
        payload.put("depositMinor", q.getDepositMinor());
        payload.put("balanceMinor", q.getBalanceMinor());
        payload.put("balanceDueOn", q.getBalanceDueOn().toString());
        payload.put("currency", q.getCurrencyCode().trim());
        outbox.publish(
                new DomainEvent("vendors.booking", b.getId(), "vendor_booking.confirmed", 1, b.getOrgId(), payload));
        for (var l : lost) {
            outbox.publish(new DomainEvent(
                    "vendors.lead",
                    l.getId(),
                    "vendor_lead.lost",
                    1,
                    l.getOrgId(),
                    Map.of(
                            "leadId", l.getId().toString(),
                            "requestId", b.getRequestId().toString(),
                            "vendorName", reads.vendorName(l.getOrgId()),
                            "eventOn", b.getEventOn().toString(),
                            "timezone", b.getTimezone())));
        }
    }

    @Override
    public Delivery delivery(UUID orgId, UUID orderId, Instant now) {
        BookingsRecord b = byOrder(orderId);
        if (b == null) return null;
        Instant ends = VendorReads.endOf(b.getEventOn(), b.getTimezone());
        return switch (b.getStatus()) {
            case "COMPLETED" -> new Delivery(DeliveryState.DELIVERED, ends);
            case "CONFIRMED" ->
                new Delivery(now.isBefore(ends) ? DeliveryState.PENDING : DeliveryState.DELIVERED, ends);
            case "HELD" -> new Delivery(DeliveryState.PENDING, ends);
            default -> new Delivery(DeliveryState.VOID, ends);
        };
    }

    @Override
    public Settlement settlement(UUID orgId, UUID orderId, long paidMinor, Instant now) {
        BookingsRecord b = byOrder(orderId);
        if (b == null || !b.getStatus().equals("CANCELLED")) return null;
        long keep = keepMinor(b, b.getCancelledBy(), b.getCancelledAt().toInstant(), paidMinor);
        return b.getCancelledBy().equals("CUSTOMER")
                ? new Settlement(keep, "VENDOR_BOOKING_CANCELLED", "CUSTOMER", "ORIGINAL")
                : new Settlement(keep, "VENDOR_BOOKING_CANCELLED", "ORGANIZATION", "ORIGINAL");
    }

    /**
     * What the vendor keeps of {@code paidMinor} when the booking is cancelled by {@code by} at {@code at} (docs/11 §4):
     * the customer gets everything back until the end of the free-cancellation day (vendor's time), after it the vendor
     * keeps the deposit; when the vendor cancels, everything goes back.
     */
    long keepMinor(BookingsRecord b, String by, Instant at, long paidMinor) {
        if (!by.equals("CUSTOMER")) return 0;
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        boolean free = at.isBefore(VendorReads.endOf(q.getFreeCancelOn(), b.getTimezone()));
        return free ? 0 : Math.min(paidMinor, q.getDepositMinor());
    }

    /** What cancelling the booking now would give back under each side's terms. */
    com.beavent.backend.vendors.VendorOversight.CancelTerms cancelTerms(UUID bookingId, Instant now) {
        BookingsRecord b =
                system.selectFrom(BOOKINGS).where(BOOKINGS.ID.eq(bookingId)).fetchOne();
        if (b == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        var order = system.select(ORDERS.PAID_MINOR, ORDERS.REFUNDED_MINOR, ORDERS.CURRENCY_CODE)
                .from(ORDERS)
                .where(ORDERS.ID.eq(b.getOrderId()))
                .fetchSingle();
        long paid = Math.max(0, order.value1() - order.value2());
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        boolean cancellable =
                b.getStatus().equals("CONFIRMED") && now.isBefore(VendorReads.endOf(b.getEventOn(), b.getTimezone()));
        return new com.beavent.backend.vendors.VendorOversight.CancelTerms(
                cancellable,
                paid,
                paid - keepMinor(b, "CUSTOMER", now, paid),
                paid - keepMinor(b, "VENDOR", now, paid),
                order.value3().trim(),
                q.getFreeCancelOn());
    }

    /** Lets every deposit of the vendor that is still being paid go, as if its time ran out; returns how many. */
    int releaseHolds(UUID orgId, Instant now) {
        int n = 0;
        for (UUID id : system.select(BOOKINGS.ID)
                .from(BOOKINGS)
                .where(BOOKINGS.ORG_ID.eq(orgId), BOOKINGS.STATUS.eq("HELD"))
                .fetch(BOOKINGS.ID)) {
            if (expireHold(id, now, true)) n++;
        }
        return n;
    }

    @Override
    public Description describe(UUID orgId, UUID orderId) {
        BookingsRecord b = byOrder(orderId);
        if (b == null) return null;
        QuotesRecord q =
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(b.getQuoteId())).fetchSingle();
        String number = system.select(ORDERS.NUMBER)
                .from(ORDERS)
                .where(ORDERS.ID.eq(orderId))
                .fetchOne(ORDERS.NUMBER);
        return new Description(
                "BOOKING",
                number,
                VendorReads.startOf(b.getEventOn(), b.getTimezone()),
                b.getTimezone(),
                List.of(q.getDescription()),
                reads.vendorName(b.getOrgId()));
    }

    // --- sweeps ----------------------------------------------------------------------------------------------------

    @Override
    public int expireHolds(Instant now) {
        int n = 0;
        for (UUID id : system.select(BOOKINGS.ID)
                .from(BOOKINGS)
                .where(BOOKINGS.STATUS.eq("HELD"), BOOKINGS.HOLD_EXPIRES_AT.le(at(now)))
                .orderBy(BOOKINGS.HOLD_EXPIRES_AT)
                .limit(100)
                .fetch(BOOKINGS.ID)) {
            try {
                if (expireHold(id, now)) n++;
            } catch (RuntimeException e) {
                log.warn("Releasing the vendor hold {} failed", id, e);
            }
        }
        return n;
    }

    private boolean expireHold(UUID bookingId, Instant now) {
        return expireHold(bookingId, now, false);
    }

    /**
     * Lets a held day go: the booking and its order expire, the request opens again and the payment is stopped.
     *
     * @param abandoned the customer let it go before the time ran out
     */
    private boolean expireHold(UUID bookingId, Instant now, boolean abandoned) {
        BookingsRecord done = systemTx.execute(tx -> {
            BookingsRecord b = system.selectFrom(BOOKINGS)
                    .where(BOOKINGS.ID.eq(bookingId))
                    .forUpdate()
                    .fetchSingle();
            if (!b.getStatus().equals("HELD")) return null;
            if (!abandoned && b.getHoldExpiresAt().toInstant().isAfter(now)) return null;
            system.update(BOOKINGS)
                    .set(BOOKINGS.STATUS, "EXPIRED")
                    .where(BOOKINGS.ID.eq(bookingId))
                    .execute();
            system.update(ORDERS)
                    .set(ORDERS.STATUS, "EXPIRED")
                    .where(ORDERS.ID.eq(b.getOrderId()), ORDERS.STATUS.eq("PENDING_PAYMENT"))
                    .execute();
            system.update(QUOTE_REQUESTS)
                    .set(QUOTE_REQUESTS.STATUS, "OPEN")
                    .where(QUOTE_REQUESTS.ID.eq(b.getRequestId()), QUOTE_REQUESTS.STATUS.eq("ACCEPTING"))
                    .andNotExists(DSL.selectOne()
                            .from(BOOKINGS)
                            .where(BOOKINGS.REQUEST_ID.eq(b.getRequestId()), BOOKINGS.ID.ne(bookingId))
                            .and(BOOKINGS.STATUS.in(LIVE)))
                    .execute();
            return b;
        });
        if (done == null) return false;
        try {
            payments.cancel(done.getOrgId(), done.getOrderId(), "EXPIRED");
        } catch (RuntimeException e) {
            log.warn("Stopping the payment of order {} failed", done.getOrderId(), e);
        }
        return true;
    }

    @Override
    public int completeEnded(Instant now) {
        int n = 0;
        for (var r : system.resultQuery("""
                        SELECT id FROM vendors.bookings
                         WHERE status = 'CONFIRMED' AND ((event_on + 1)::timestamp AT TIME ZONE timezone) <= ?::timestamptz
                         ORDER BY event_on LIMIT 100
                        """, at(now)).fetch()) {
            UUID id = r.get(0, UUID.class);
            try {
                if (complete(id, now)) n++;
            } catch (RuntimeException e) {
                log.warn("Completing the vendor booking {} failed", id, e);
            }
        }
        return n;
    }

    private boolean complete(UUID bookingId, Instant now) {
        BookingsRecord done = systemTx.execute(tx -> {
            BookingsRecord b = system.selectFrom(BOOKINGS)
                    .where(BOOKINGS.ID.eq(bookingId))
                    .forUpdate()
                    .fetchSingle();
            if (!b.getStatus().equals("CONFIRMED")
                    || now.isBefore(VendorReads.endOf(b.getEventOn(), b.getTimezone()))) {
                return null;
            }
            OffsetDateTime t = at(now);
            int presumed = system.update(PAYMENT_SCHEDULE)
                    .set(PAYMENT_SCHEDULE.STATUS, "PAID")
                    .set(PAYMENT_SCHEDULE.COLLECTED_MINOR, PAYMENT_SCHEDULE.AMOUNT_MINOR)
                    .where(PAYMENT_SCHEDULE.ORDER_ID.eq(b.getOrderId()))
                    .and(PAYMENT_SCHEDULE.KIND.eq("BALANCE"))
                    .and(PAYMENT_SCHEDULE.STATUS.eq("DUE"))
                    .execute();
            system.update(BOOKINGS)
                    .set(BOOKINGS.STATUS, "COMPLETED")
                    .set(BOOKINGS.COMPLETED_AT, t)
                    .set(
                            BOOKINGS.BALANCE_SETTLED,
                            presumed > 0 && b.getBalanceSettled() == null ? "PRESUMED" : b.getBalanceSettled())
                    .where(BOOKINGS.ID.eq(bookingId))
                    .execute();
            int moved = system.update(ORDERS)
                    .set(ORDERS.STATUS, "COMPLETED")
                    .set(ORDERS.COMPLETED_AT, t)
                    .set(ORDERS.VERSION, ORDERS.VERSION.plus(1))
                    .where(ORDERS.ID.eq(b.getOrderId()), ORDERS.STATUS.eq("CONFIRMED"))
                    .execute();
            if (moved > 0) {
                system.insertInto(ORDER_STATUS_HISTORY)
                        .set(ORDER_STATUS_HISTORY.ORG_ID, b.getOrgId())
                        .set(ORDER_STATUS_HISTORY.ORDER_ID, b.getOrderId())
                        .set(ORDER_STATUS_HISTORY.FROM_STATUS, "CONFIRMED")
                        .set(ORDER_STATUS_HISTORY.TO_STATUS, "COMPLETED")
                        .set(ORDER_STATUS_HISTORY.ACTOR_KIND, "SYSTEM")
                        .set(ORDER_STATUS_HISTORY.REASON, "The event day ended")
                        .execute();
            }
            return b;
        });
        if (done == null) return false;
        stopCollecting(done.getOrgId(), done.getOrderId());
        // Beavent's fee on a rest settled directly is charged to the vendor now (docs/04 §10).
        payouts.chargeVenueFees(done.getOrgId(), done.getOrderId(), now);
        return true;
    }

    @Override
    public int closeCancelledRests(Instant now) {
        int n = 0;
        for (var r : system.resultQuery("""
                        SELECT b.id FROM vendors.bookings b JOIN commerce.orders o ON o.id = b.order_id
                         WHERE b.status = 'CANCELLED'
                           AND (EXISTS (SELECT 1 FROM commerce.payment_schedule s
                                         WHERE s.order_id = b.order_id AND s.status = 'DUE')
                                OR (EXISTS (SELECT 1 FROM billing.fee_assessments f
                                             WHERE f.order_id = b.order_id AND f.status = 'ASSESSED')
                                    AND NOT EXISTS (SELECT 1 FROM billing.fee_assessments f
                                                     WHERE f.order_id = b.order_id AND f.status IN ('WAIVED', 'REVERSED'))
                                    AND o.total_minor > (SELECT coalesce(sum(i.captured_minor), 0)
                                                           FROM payments.payment_intents i
                                                          WHERE i.order_id = b.order_id AND i.status = 'SUCCEEDED'
                                                            AND NOT EXISTS (SELECT 1 FROM payments.refunds x
                                                                             WHERE x.idempotency_key = 'unfulfilled:' || i.id))))
                         ORDER BY b.cancelled_at LIMIT 100
                        """).fetch()) {
            UUID id = r.get(0, UUID.class);
            try {
                Boolean done = systemTx.execute(tx -> {
                    BookingsRecord b = system.selectFrom(BOOKINGS)
                            .where(BOOKINGS.ID.eq(id))
                            .forUpdate()
                            .fetchSingle();
                    if (!b.getStatus().equals("CANCELLED")) return false;
                    closeRest(
                            b,
                            "Correction: a booking cancelled before the rest stopped being due carries no fee on it");
                    return true;
                });
                if (Boolean.TRUE.equals(done)) n++;
            } catch (RuntimeException e) {
                log.warn("Closing the rest of the cancelled vendor booking {} failed", id, e);
            }
        }
        return n;
    }

    @Override
    public int expireStale(Instant now) {
        int n = systemTx.execute(tx -> system.update(QUOTES)
                .set(QUOTES.STATUS, "EXPIRED")
                .where(QUOTES.STATUS.eq("SENT"), QUOTES.VALID_UNTIL.le(at(now)))
                .andNotExists(DSL.selectOne()
                        .from(BOOKINGS)
                        .where(BOOKINGS.QUOTE_ID.eq(QUOTES.ID), BOOKINGS.STATUS.eq("HELD")))
                .execute());
        for (var r : system.resultQuery("""
                        SELECT id FROM vendors.quote_requests
                         WHERE status = 'OPEN' AND ((event_on + 1)::timestamp AT TIME ZONE timezone) <= ?::timestamptz
                         LIMIT 100
                        """, at(now)).fetch()) {
            UUID id = r.get(0, UUID.class);
            Boolean closed = systemTx.execute(tx -> {
                int moved = system.update(QUOTE_REQUESTS)
                        .set(QUOTE_REQUESTS.STATUS, "EXPIRED")
                        .where(QUOTE_REQUESTS.ID.eq(id), QUOTE_REQUESTS.STATUS.eq("OPEN"))
                        .execute();
                if (moved == 0) return false;
                system.update(LEADS)
                        .set(LEADS.STATUS, "LOST")
                        .set(LEADS.LOST_REASON, "EXPIRED")
                        .set(LEADS.DECIDED_AT, at(now))
                        .where(LEADS.REQUEST_ID.eq(id), LEADS.STATUS.in("NEW", "QUOTED"))
                        .execute();
                system.update(QUOTES)
                        .set(QUOTES.STATUS, "EXPIRED")
                        .where(QUOTES.REQUEST_ID.eq(id), QUOTES.STATUS.eq("SENT"))
                        .execute();
                return true;
            });
            if (Boolean.TRUE.equals(closed)) n++;
        }
        return n;
    }
}
