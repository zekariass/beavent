package com.beavent.backend.admin.internal;

import static com.beavent.db.tenant.Tables.MEMBERS;

import com.beavent.backend.admin.internal.VendorOversightBodies.BookingDetail;
import com.beavent.backend.admin.internal.VendorOversightBodies.BookingSummary;
import com.beavent.backend.admin.internal.VendorOversightBodies.Cancellation;
import com.beavent.backend.admin.internal.VendorOversightBodies.Category;
import com.beavent.backend.admin.internal.VendorOversightBodies.Counts;
import com.beavent.backend.admin.internal.VendorOversightBodies.HistoryEntry;
import com.beavent.backend.admin.internal.VendorOversightBodies.Installment;
import com.beavent.backend.admin.internal.VendorOversightBodies.ListingSuspension;
import com.beavent.backend.admin.internal.VendorOversightBodies.Money;
import com.beavent.backend.admin.internal.VendorOversightBodies.Package;
import com.beavent.backend.admin.internal.VendorOversightBodies.Refund;
import com.beavent.backend.admin.internal.VendorOversightBodies.Release;
import com.beavent.backend.admin.internal.VendorOversightBodies.Suspension;
import com.beavent.backend.admin.internal.VendorOversightBodies.Totals;
import com.beavent.backend.admin.internal.VendorOversightBodies.Vendor360;
import com.beavent.backend.admin.internal.VendorOversightBodies.VendorSummary;
import com.beavent.backend.discovery.Reviews;
import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.VendorOversight;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.JSONB;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Event vendors for platform staff (docs/11 §9): the list and a vendor's 360 ({@code admin.orgs.view}; the money
 * totals also need {@code admin.payments.view}), suspending and restoring a listing ({@code admin.marketplace.review}, a
 * fresh code and a reason), the vendor bookings and their money ({@code admin.payments.view}), and cancelling a
 * confirmed booking on behalf of one side ({@code admin.payments.refund}, a fresh code and a reason). Everything is in
 * the vendor's market; staff cannot act on an organization they belong to. Changes are made and audited by the vendors
 * module ({@link VendorOversight}).
 */
@Component
public class VendorDesk {

    static final String VIEW = "admin.orgs.view";
    static final String LISTING = "admin.marketplace.review";
    static final String MONEY = "admin.payments.view";
    static final String REFUND = "admin.payments.refund";
    static final List<String> STATES = List.of("LISTED", "NOT_LISTED", "PAUSED", "SUSPENDED");
    static final List<String> BOOKING_STATES = List.of("HELD", "CONFIRMED", "COMPLETED", "CANCELLED", "EXPIRED");

    private static final Field<UUID> MARKET = DSL.field("o.home_market_id", UUID.class);
    private static final TypeReference<Map<String, String>> TEXT = new TypeReference<>() {};

    /** The vendor's state for staff, as SQL over p, o and l. */
    private static final String STATE = "CASE WHEN p.suspended_at IS NOT NULL THEN 'SUSPENDED'"
            + " WHEN p.status = 'PAUSED' THEN 'PAUSED'"
            + " WHEN " + VendorOversight.VISIBLE_SQL + " THEN 'LISTED' ELSE 'NOT_LISTED' END";

    private static final String VENDORS = """
            vendors.profiles p
            JOIN tenant.organizations o ON o.id = p.org_id
            JOIN ref.markets m ON m.id = o.home_market_id
            JOIN tenant.locations l ON l.id = p.location_id
            JOIN tenant.places pl ON pl.id = l.place_id
            LEFT JOIN ref.administrative_areas aa ON aa.id = pl.admin_area_id
            """;

    private static final String RATING = "(SELECT avg(r.rating)::float8 FROM discovery.reviews r"
            + " WHERE r.org_id = o.id AND r.vendor_booking_id IS NOT NULL AND r.status = 'PUBLISHED')";

    /** Given name and the father's name's initial ("Hana T."), never more. */
    private static final String CUSTOMER = """
            (SELECT nullif(btrim(coalesce(nullif(btrim(up.first_name), ''), nullif(btrim(up.display_name), ''), '')
                    || CASE WHEN nullif(btrim(up.first_name), '') IS NOT NULL AND nullif(btrim(up.last_name), '') IS NOT NULL
                            THEN ' ' || left(btrim(up.last_name), 1) || '.' ELSE '' END), '')
               FROM iam.user_profiles up WHERE up.user_id = b.customer_user_id)
            """;

    private final DSLContext system;
    private final VendorOversight oversight;
    private final Reviews reviews;
    private final JsonMapper json;

    VendorDesk(@SystemDb DSLContext system, VendorOversight oversight, Reviews reviews, JsonMapper json) {
        this.system = system;
        this.oversight = oversight;
        this.reviews = reviews;
        this.json = json;
    }

    // --- vendors ---------------------------------------------------------------------------------------------------

    public AdminBodies.Page<VendorSummary> list(
            StaffAccess staff,
            String q,
            String category,
            String area,
            String state,
            Double minRating,
            String cursor,
            int limit) {
        staff.require(VIEW);
        Condition where = staff.marketFilter(VIEW, MARKET);
        if (q != null && !q.isBlank()) {
            String like = "%" + escape(q.strip()) + "%";
            where = where.and(DSL.condition("(o.display_name ILIKE ? OR o.slug::text ILIKE ?)", like, like));
        }
        if (category != null && !category.isBlank()) {
            where = where.and(DSL.condition(
                    "EXISTS (SELECT 1 FROM vendors.profile_categories pc JOIN ref.categories c ON c.id = pc.category_id"
                            + " WHERE pc.org_id = p.org_id AND c.code = ?)",
                    category.strip()));
        }
        if (area != null && !area.isBlank()) {
            String like = "%" + escape(area.strip()) + "%";
            where = where.and(DSL.condition(
                    "(aa.name ILIKE ? OR aa.name_i18n::text ILIKE ? OR pl.landmark ILIKE ?)", like, like, like));
        }
        if (state != null) {
            if (!STATES.contains(state)) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown state: " + state);
            }
            where = where.and(DSL.condition("(" + STATE + ") = ?", state));
        }
        if (minRating != null) {
            if (minRating < 1 || minRating > 5) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "minRating is between 1 and 5.");
            }
            where = where.and(DSL.condition(RATING + " >= ?", minRating));
        }
        if (cursor != null) {
            where = where.and(DSL.field("o.id", UUID.class).gt(Directory.cursorId(cursor)));
        }
        List<VendorSummary> rows = system.select(summaryFields())
                .from(VENDORS)
                .where(where)
                .orderBy(DSL.field("o.id"))
                .limit(limit + 1)
                .fetch(this::summary);
        return Directory.page(rows, limit, VendorSummary::orgId);
    }

    public Vendor360 vendor(StaffAccess staff, UUID orgId) {
        staff.require(VIEW);
        List<Field<?>> fields = new ArrayList<>(summaryFields());
        fields.addAll(List.of(
                DSL.field("o.status", String.class).as("org_status"),
                DSL.field("p.status", String.class).as("profile_status"),
                DSL.field("l.timezone", String.class).as("timezone"),
                DSL.field("l.currency_code", String.class).as("currency"),
                DSL.field("p.events_per_day", Integer.class).as("events_per_day"),
                DSL.field("p.min_guests", Integer.class).as("min_guests"),
                DSL.field("p.max_guests", Integer.class).as("max_guests"),
                DSL.field("p.deposit_percent", Integer.class).as("deposit_percent"),
                DSL.field("p.free_cancel_days", Integer.class).as("free_cancel_days"),
                DSL.field("p.balance_due_days", Integer.class).as("balance_due_days"),
                DSL.field("p.suspension_reason", String.class).as("suspension_reason"),
                DSL.field(
                                "(SELECT coalesce(nullif(btrim(up.display_name), ''), up.first_name) FROM iam.user_profiles up"
                                        + " WHERE up.user_id = p.suspended_by)")
                        .as("suspended_by_name"),
                DSL.field("p.created_at", OffsetDateTime.class).as("created_at"),
                DSL.field("EXISTS (SELECT 1 FROM tenant.organization_capabilities c WHERE c.org_id = o.id"
                                + " AND c.capability = 'VENDOR' AND c.status = 'ENABLED')")
                        .as("capability")));
        Record r = system.select(fields)
                .from(VENDORS)
                .where(DSL.field("o.id", UUID.class).eq(orgId), staff.marketFilter(VIEW, MARKET))
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such vendor.");
        String currency = r.get("currency", String.class).trim();
        List<Package> packages = system.resultQuery("""
                        SELECT k.id, c.code, k.name_i18n, k.pricing, k.price_minor, k.currency_code, k.status
                          FROM vendors.packages k JOIN ref.categories c ON c.id = k.category_id
                         WHERE k.org_id = ? ORDER BY (k.status = 'ACTIVE') DESC, k.sort_order, k.created_at
                        """, orgId)
                .fetch(k -> new Package(
                        k.get("id", UUID.class),
                        k.get("code", String.class),
                        text(k.get("name_i18n", JSONB.class)),
                        k.get("pricing", String.class),
                        new Money(
                                k.get("price_minor", Long.class),
                                k.get("currency_code", String.class).trim()),
                        k.get("status", String.class)));
        Record c = system.resultQuery("""
                        SELECT (SELECT count(*)::int FROM vendors.leads d WHERE d.org_id = ?) AS requests,
                               (SELECT count(*)::int FROM vendors.leads d WHERE d.org_id = ? AND d.status IN ('NEW','QUOTED')) AS open,
                               count(*) FILTER (WHERE b.status = 'HELD')::int AS held,
                               count(*) FILTER (WHERE b.status = 'CONFIRMED')::int AS confirmed,
                               count(*) FILTER (WHERE b.status = 'COMPLETED')::int AS completed,
                               count(*) FILTER (WHERE b.status = 'CANCELLED')::int AS cancelled,
                               count(*) FILTER (WHERE b.status = 'EXPIRED')::int AS expired
                          FROM vendors.bookings b WHERE b.org_id = ?
                        """, orgId, orgId, orgId).fetchSingle();
        Counts counts = new Counts(
                c.get("requests", Integer.class),
                c.get("open", Integer.class),
                c.get("held", Integer.class),
                c.get("confirmed", Integer.class),
                c.get("completed", Integer.class),
                c.get("cancelled", Integer.class),
                c.get("expired", Integer.class));
        Totals totals = null;
        UUID market = system.select(MARKET)
                .from("tenant.organizations o")
                .where(DSL.field("o.id", UUID.class).eq(orgId))
                .fetchOne(MARKET);
        if (staff.can(MONEY, market)) {
            Record t = system.resultQuery("""
                            SELECT coalesce(sum(q.total_minor) FILTER (WHERE b.status IN ('CONFIRMED','COMPLETED')), 0) AS booked,
                                   coalesce(sum(ord.paid_minor), 0) AS paid,
                                   coalesce(sum(ord.refunded_minor), 0) AS refunded,
                                   coalesce((SELECT sum(f.amount_minor + f.vat_minor) FROM billing.fee_assessments f
                                              JOIN vendors.bookings fb ON fb.order_id = f.order_id
                                             WHERE fb.org_id = ? AND f.fee_code = 'VENDOR_COMMISSION'
                                               AND f.status NOT IN ('REVERSED','WAIVED')), 0) AS fees,
                                   coalesce((SELECT sum(fr.fee_minor + fr.vat_minor) FROM billing.fee_returns fr
                                              JOIN vendors.bookings rb ON rb.order_id = fr.order_id
                                             WHERE rb.org_id = ?), 0) AS fees_back
                              FROM vendors.bookings b
                              JOIN vendors.quotes q ON q.id = b.quote_id
                              JOIN commerce.orders ord ON ord.id = b.order_id
                             WHERE b.org_id = ?
                            """, orgId, orgId, orgId).fetchSingle();
            totals = new Totals(
                    new Money(t.get("booked", Long.class), currency),
                    new Money(t.get("paid", Long.class), currency),
                    new Money(t.get("refunded", Long.class), currency),
                    new Money(t.get("fees", Long.class) - t.get("fees_back", Long.class), currency));
        }
        List<Reviews.ForStaff> recent = List.of();
        if (staff.can(ReviewModeration.PERMISSION, market)) {
            List<UUID> ids = system.select(DSL.field("r.id", UUID.class))
                    .from("discovery.reviews r")
                    .where(DSL.condition("r.org_id = ? AND r.vendor_booking_id IS NOT NULL", orgId))
                    .and(DSL.field("r.status").in("PUBLISHED", "HIDDEN"))
                    .orderBy(DSL.field("r.id").desc())
                    .limit(5)
                    .fetch(0, UUID.class);
            recent = reviews.forStaff(ids);
        }
        OffsetDateTime suspendedAt = r.get("suspended_at", OffsetDateTime.class);
        return new Vendor360(
                summary(r),
                r.get("org_status", String.class),
                Boolean.TRUE.equals(r.get("capability", Boolean.class)),
                r.get("profile_status", String.class),
                r.get("timezone", String.class),
                currency,
                r.get("events_per_day", Integer.class),
                r.get("min_guests", Integer.class),
                r.get("max_guests", Integer.class),
                r.get("deposit_percent", Integer.class),
                r.get("free_cancel_days", Integer.class),
                r.get("balance_due_days", Integer.class),
                suspendedAt == null
                        ? null
                        : new Suspension(
                                suspendedAt.toInstant(),
                                r.get("suspension_reason", String.class),
                                r.get("suspended_by_name", String.class)),
                packages,
                counts,
                totals,
                recent,
                r.get("created_at", OffsetDateTime.class).toInstant());
    }

    public ListingSuspension suspend(StaffAccess staff, UUID orgId, String reason) {
        actOnListing(staff, orgId);
        VendorOversight.Suspension s = oversight.suspend(orgId, staff.userId(), reason, Instant.now());
        return listing(s);
    }

    public ListingSuspension restore(StaffAccess staff, UUID orgId, String reason) {
        actOnListing(staff, orgId);
        VendorOversight.Suspension s = oversight.restore(orgId, staff.userId(), reason, Instant.now());
        return listing(s);
    }

    private void actOnListing(StaffAccess staff, UUID orgId) {
        staff.require(LISTING);
        Assurance.requireStepUp();
        UUID market = system.resultQuery(
                        "SELECT o.home_market_id FROM vendors.profiles p JOIN tenant.organizations o ON o.id = p.org_id"
                                + " WHERE p.org_id = ?",
                        orgId)
                .fetchOne(0, UUID.class);
        if (market == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such vendor.");
        staff.requireInMarket(LISTING, market);
        notMember(staff, orgId);
    }

    private ListingSuspension listing(VendorOversight.Suspension s) {
        String state = system.resultQuery("SELECT " + STATE + " FROM " + VENDORS + " WHERE p.org_id = ?", s.orgId())
                .fetchOne(0, String.class);
        return new ListingSuspension(s.orgId(), state, s.suspendedAt(), s.reason(), s.holdsReleased());
    }

    private void notMember(StaffAccess staff, UUID orgId) {
        if (system.fetchExists(
                MEMBERS,
                MEMBERS.ORG_ID.eq(orgId).and(MEMBERS.USER_ID.eq(staff.userId())).and(MEMBERS.STATUS.ne("REMOVED")))) {
            throw new ApiException(
                    ProblemCode.FORBIDDEN, "You belong to this organization; another staff member must act.");
        }
    }

    private List<Field<?>> summaryFields() {
        return List.of(
                DSL.field("o.id", UUID.class).as("id"),
                DSL.field("o.display_name", String.class).as("name"),
                DSL.field("o.slug::text", String.class).as("slug"),
                DSL.field("m.code", String.class).as("market_code"),
                DSL.field(STATE, String.class).as("state"),
                DSL.field("o.marketplace_status", String.class).as("marketplace_status"),
                DSL.field("aa.name", String.class).as("area"),
                DSL.field("pl.landmark", String.class).as("landmark"),
                DSL.field(RATING, Double.class).as("rating"),
                DSL.field(
                                "(SELECT count(*)::int FROM discovery.reviews r WHERE r.org_id = o.id"
                                        + " AND r.vendor_booking_id IS NOT NULL AND r.status = 'PUBLISHED')",
                                Integer.class)
                        .as("review_count"),
                DSL.field(
                                "(SELECT count(*)::int FROM vendors.bookings b WHERE b.org_id = o.id"
                                        + " AND b.status = 'CONFIRMED')",
                                Integer.class)
                        .as("upcoming"),
                DSL.field("p.suspended_at", OffsetDateTime.class).as("suspended_at"));
    }

    private VendorSummary summary(Record r) {
        UUID orgId = r.get("id", UUID.class);
        Double rating = r.get("rating", Double.class);
        OffsetDateTime suspended = r.get("suspended_at", OffsetDateTime.class);
        return new VendorSummary(
                orgId,
                r.get("name", String.class),
                r.get("slug", String.class),
                r.get("market_code", String.class),
                r.get("state", String.class),
                r.get("marketplace_status", String.class),
                categories(orgId),
                r.get("area", String.class),
                r.get("landmark", String.class),
                rating == null ? null : Math.round(rating * 10) / 10.0,
                r.get("review_count", Integer.class),
                r.get("upcoming", Integer.class),
                suspended == null ? null : suspended.toInstant());
    }

    private List<Category> categories(UUID orgId) {
        return system.resultQuery("""
                        SELECT c.code, c.name_i18n FROM vendors.profile_categories pc
                          JOIN ref.categories c ON c.id = pc.category_id
                         WHERE pc.org_id = ? ORDER BY c.sort_order, c.code
                        """, orgId)
                .fetch(c -> new Category(c.get("code", String.class), text(c.get("name_i18n", JSONB.class))));
    }

    // --- bookings --------------------------------------------------------------------------------------------------

    private static final String BOOKINGS = """
            vendors.bookings b
            JOIN vendors.quotes q ON q.id = b.quote_id
            JOIN tenant.organizations o ON o.id = b.org_id
            JOIN ref.markets m ON m.id = o.home_market_id
            JOIN commerce.orders ord ON ord.id = b.order_id
            """;

    /** Newest first; {@code orgId} keeps one vendor, {@code status} one state. */
    public AdminBodies.Page<BookingSummary> bookings(
            StaffAccess staff, UUID orgId, String status, String cursor, int limit) {
        staff.require(MONEY);
        Condition where = staff.marketFilter(MONEY, MARKET);
        if (orgId != null) where = where.and(DSL.field("b.org_id", UUID.class).eq(orgId));
        if (status != null) {
            if (!BOOKING_STATES.contains(status)) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown status: " + status);
            }
            where = where.and(DSL.field("b.status", String.class).eq(status));
        }
        Field<UUID> id = DSL.field("b.id", UUID.class);
        if (cursor != null) where = where.and(id.lt(Directory.cursorId(cursor)));
        List<BookingSummary> rows = system.select(bookingFields())
                .from(BOOKINGS)
                .where(where)
                .orderBy(id.desc())
                .limit(limit + 1)
                .fetch(VendorDesk::bookingSummary);
        return Directory.page(rows, limit, BookingSummary::id);
    }

    public BookingDetail booking(StaffAccess staff, UUID bookingId) {
        staff.require(MONEY);
        UUID market = system.resultQuery(
                        "SELECT o.home_market_id FROM vendors.bookings b JOIN tenant.organizations o ON o.id = b.org_id"
                                + " WHERE b.id = ?",
                        bookingId)
                .fetchOne(0, UUID.class);
        if (market == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        staff.requireInMarket(MONEY, market);
        return detail(bookingId);
    }

    private BookingDetail detail(UUID bookingId) {
        List<Field<?>> fields = new ArrayList<>(bookingFields());
        fields.addAll(List.of(
                DSL.field("q.description", String.class).as("description"),
                DSL.field("q.pricing", String.class).as("pricing"),
                DSL.field("q.unit_price_minor", Long.class).as("unit_price"),
                DSL.field("q.quantity", Integer.class).as("quantity"),
                DSL.field("q.deposit_percent", Integer.class).as("deposit_percent"),
                DSL.field("q.balance_due_on", LocalDate.class).as("balance_due_on"),
                DSL.field("q.free_cancel_on", LocalDate.class).as("free_cancel_on"),
                DSL.field("(SELECT r.event_type FROM vendors.quote_requests r WHERE r.id = b.request_id)", String.class)
                        .as("event_type"),
                DSL.field("(SELECT r.guests FROM vendors.quote_requests r WHERE r.id = b.request_id)", Integer.class)
                        .as("guests"),
                DSL.field("ord.status", String.class).as("order_status"),
                DSL.field("ord.paid_minor", Long.class).as("paid"),
                DSL.field("ord.refunded_minor", Long.class).as("refunded"),
                DSL.field("b.balance_settled", String.class).as("balance_settled"),
                DSL.field("b.cancelled_at", OffsetDateTime.class).as("cancelled_at"),
                DSL.field("b.cancelled_by", String.class).as("cancelled_by"),
                DSL.field("b.cancel_reason", String.class).as("cancel_reason"),
                DSL.field(
                                "(SELECT coalesce(nullif(btrim(up.display_name), ''), up.first_name) FROM iam.user_profiles up"
                                        + " WHERE up.user_id = b.cancelled_by_staff)")
                        .as("staff_name"),
                DSL.field("b.confirmed_at", OffsetDateTime.class).as("confirmed_at"),
                DSL.field("b.completed_at", OffsetDateTime.class).as("completed_at")));
        Record r = system.select(fields)
                .from(BOOKINGS)
                .where(DSL.field("b.id", UUID.class).eq(bookingId))
                .fetchSingle();
        BookingSummary summary = bookingSummary(r);
        String currency = summary.total().currency();
        UUID orderId = r.get("order_id", UUID.class);
        Long fee = system.resultQuery("""
                        SELECT (SELECT sum(f.amount_minor + f.vat_minor) FROM billing.fee_assessments f
                                 WHERE f.order_id = ? AND f.fee_code = 'VENDOR_COMMISSION'
                                   AND f.status NOT IN ('REVERSED','WAIVED'))
                               - coalesce((SELECT sum(fr.fee_minor + fr.vat_minor) FROM billing.fee_returns fr
                                            WHERE fr.order_id = ?), 0)
                        """, orderId, orderId).fetchOne(0, Long.class);
        List<Installment> installments = system.resultQuery(
                        "SELECT kind, amount_minor, status, due_at FROM commerce.payment_schedule WHERE order_id = ?"
                                + " ORDER BY seq",
                        orderId)
                .fetch(i -> new Installment(
                        i.get("kind", String.class),
                        new Money(i.get("amount_minor", Long.class), currency),
                        i.get("status", String.class),
                        instant(i.get("due_at", OffsetDateTime.class))));
        List<Refund> refunds = system.resultQuery(
                        "SELECT id, amount_minor, currency_code, status, method, reason, created_at FROM payments.refunds"
                                + " WHERE order_id = ? ORDER BY created_at",
                        orderId)
                .fetch(f -> new Refund(
                        f.get("id", UUID.class),
                        new Money(
                                f.get("amount_minor", Long.class),
                                f.get("currency_code", String.class).trim()),
                        f.get("status", String.class),
                        f.get("method", String.class),
                        f.get("reason", String.class),
                        instant(f.get("created_at", OffsetDateTime.class))));
        List<Release> releases = system.resultQuery(
                        "SELECT amount_minor, currency_code, status, release_at FROM ledger.scheduled_releases"
                                + " WHERE order_id = ? ORDER BY release_at",
                        orderId)
                .fetch(s -> new Release(
                        new Money(
                                s.get("amount_minor", Long.class),
                                s.get("currency_code", String.class).trim()),
                        s.get("status", String.class),
                        instant(s.get("release_at", OffsetDateTime.class))));
        List<HistoryEntry> history = system.resultQuery(
                        "SELECT from_status, to_status, actor_kind, reason, occurred_at FROM commerce.order_status_history"
                                + " WHERE order_id = ? ORDER BY occurred_at, id",
                        orderId)
                .fetch(h -> new HistoryEntry(
                        h.get("from_status", String.class),
                        h.get("to_status", String.class),
                        h.get("actor_kind", String.class),
                        h.get("reason", String.class),
                        instant(h.get("occurred_at", OffsetDateTime.class))));
        OffsetDateTime cancelledAt = r.get("cancelled_at", OffsetDateTime.class);
        VendorOversight.CancelTerms t = oversight.cancelTerms(bookingId, Instant.now());
        return new BookingDetail(
                summary,
                r.get("description", String.class),
                r.get("pricing", String.class),
                new Money(r.get("unit_price", Long.class), currency),
                r.get("quantity", Integer.class),
                r.get("deposit_percent", Integer.class),
                r.get("balance_due_on", LocalDate.class),
                r.get("free_cancel_on", LocalDate.class),
                r.get("event_type", String.class),
                r.get("guests", Integer.class),
                r.get("order_status", String.class),
                new Money(r.get("paid", Long.class), currency),
                new Money(r.get("refunded", Long.class), currency),
                fee == null ? null : new Money(fee, currency),
                r.get("balance_settled", String.class),
                installments,
                refunds,
                releases,
                cancelledAt == null
                        ? null
                        : new Cancellation(
                                cancelledAt.toInstant(),
                                r.get("cancelled_by", String.class),
                                r.get("staff_name", String.class),
                                r.get("cancel_reason", String.class)),
                history,
                new VendorOversightBodies.CancelTerms(
                        t.cancellable(),
                        new Money(t.paidMinor(), t.currency()),
                        new Money(t.backForCustomerMinor(), t.currency()),
                        new Money(t.backForVendorMinor(), t.currency()),
                        t.freeCancelOn()),
                instant(r.get("confirmed_at", OffsetDateTime.class)),
                instant(r.get("completed_at", OffsetDateTime.class)));
    }

    /**
     * Cancels a confirmed booking on behalf of one side; the refund follows that side's terms. Needs {@code
     * admin.payments.refund} in the vendor's market and a fresh code, always: money moves.
     */
    public BookingDetail cancel(StaffAccess staff, UUID bookingId, VendorOversightBodies.StaffCancel body) {
        staff.require(REFUND);
        Assurance.requireStepUp();
        Record b = system.resultQuery(
                        "SELECT b.org_id, o.home_market_id FROM vendors.bookings b"
                                + " JOIN tenant.organizations o ON o.id = b.org_id WHERE b.id = ?",
                        bookingId)
                .fetchOne();
        if (b == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such booking.");
        staff.requireInMarket(REFUND, b.get("home_market_id", UUID.class));
        notMember(staff, b.get("org_id", UUID.class));
        oversight.cancel(
                bookingId, body.onBehalfOf(), staff.userId(), body.reason().strip(), Instant.now());
        return detail(bookingId);
    }

    private List<Field<?>> bookingFields() {
        return List.of(
                DSL.field("b.id", UUID.class).as("id"),
                DSL.field("b.org_id", UUID.class).as("org_id"),
                DSL.field("o.display_name", String.class).as("vendor_name"),
                DSL.field("m.code", String.class).as("market_code"),
                DSL.field(CUSTOMER, String.class).as("customer_name"),
                DSL.field("b.event_on", LocalDate.class).as("event_on"),
                DSL.field("b.timezone", String.class).as("timezone"),
                DSL.field("b.status", String.class).as("status"),
                DSL.field("q.total_minor", Long.class).as("total"),
                DSL.field("q.deposit_minor", Long.class).as("deposit"),
                DSL.field("q.balance_minor", Long.class).as("balance"),
                DSL.field("q.currency_code", String.class).as("currency"),
                DSL.field("ord.number", String.class).as("order_number"),
                DSL.field("b.order_id", UUID.class).as("order_id"),
                DSL.field("b.created_at", OffsetDateTime.class).as("created_at"));
    }

    private static BookingSummary bookingSummary(Record r) {
        String currency = r.get("currency", String.class).trim();
        return new BookingSummary(
                r.get("id", UUID.class),
                r.get("org_id", UUID.class),
                r.get("vendor_name", String.class),
                r.get("market_code", String.class),
                r.get("customer_name", String.class),
                r.get("event_on", LocalDate.class),
                r.get("timezone", String.class),
                r.get("status", String.class),
                new Money(r.get("total", Long.class), currency),
                new Money(r.get("deposit", Long.class), currency),
                new Money(r.get("balance", Long.class), currency),
                r.get("order_number", String.class),
                r.get("created_at", OffsetDateTime.class).toInstant());
    }

    private Map<String, String> text(JSONB value) {
        return value == null ? Map.of() : json.readValue(value.data(), TEXT);
    }

    private static Instant instant(OffsetDateTime at) {
        return at == null ? null : at.toInstant();
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
}
