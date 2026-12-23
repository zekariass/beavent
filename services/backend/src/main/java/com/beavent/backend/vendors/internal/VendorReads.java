package com.beavent.backend.vendors.internal;

import static com.beavent.db.ref.Tables.CATEGORIES;
import static com.beavent.db.vendors.Tables.PROFILE_CATEGORIES;

import com.beavent.backend.files.FileAccess;
import com.beavent.backend.identity.People;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.internal.VendorBodies.Booking;
import com.beavent.backend.vendors.internal.VendorBodies.Category;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.Quote;
import com.beavent.db.vendors.tables.records.BookingsRecord;
import com.beavent.db.vendors.tables.records.QuotesRecord;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/** Reads and mappings shared by the vendor services (system role, explicit filters). */
@Component
class VendorReads {

    private static final TypeReference<Map<String, String>> TEXT = new TypeReference<>() {};

    private final DSLContext system;
    private final JsonMapper json;
    private final FileAccess files;
    private final People people;

    VendorReads(@SystemDb DSLContext system, JsonMapper json, FileAccess files, People people) {
        this.system = system;
        this.json = json;
        this.files = files;
        this.people = people;
    }

    // --- time ------------------------------------------------------------------------------------------------------

    /** The end of a local day (the next midnight in the zone). */
    static Instant endOf(LocalDate day, String timezone) {
        return day.plusDays(1).atStartOfDay(ZoneId.of(timezone)).toInstant();
    }

    static Instant startOf(LocalDate day, String timezone) {
        return day.atStartOfDay(ZoneId.of(timezone)).toInstant();
    }

    static LocalDate today(String timezone, Instant now) {
        return now.atZone(ZoneId.of(timezone)).toLocalDate();
    }

    static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }

    static Integer integer(Short s) {
        return s == null ? null : (int) s;
    }

    // --- text and images -------------------------------------------------------------------------------------------

    Map<String, String> text(JSONB value) {
        if (value == null) return Map.of();
        return json.readValue(value.data(), TEXT);
    }

    Map<String, String> textOrNull(JSONB value) {
        Map<String, String> t = text(value);
        return t.isEmpty() ? null : t;
    }

    JSONB jsonb(Map<String, String> text) {
        Map<String, String> clean = new LinkedHashMap<>();
        if (text != null) {
            text.forEach((k, v) -> {
                if (k != null && v != null && !v.isBlank()) clean.put(k, v.strip());
            });
        }
        return JSONB.valueOf(json.writeValueAsString(clean));
    }

    String image(UUID fileId) {
        if (fileId == null) return null;
        return files.publicImage(fileId)
                .map(i -> i.variants().getOrDefault("w960", i.url()))
                .orElse(null);
    }

    // --- categories ------------------------------------------------------------------------------------------------

    Category category(UUID id) {
        var r = system.selectFrom(CATEGORIES).where(CATEGORIES.ID.eq(id)).fetchOne();
        return r == null ? null : new Category(r.getId(), r.getCode(), text(r.getNameI18n()));
    }

    /** An active vendor category by its code, or {@code VALIDATION_FAILED}. */
    Category vendorCategory(String code) {
        var r = system.selectFrom(CATEGORIES)
                .where(CATEGORIES.KIND.eq("VENDOR"), CATEGORIES.CODE.eq(code == null ? "" : code.strip()))
                .and(CATEGORIES.IS_ACTIVE)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.VALIDATION_FAILED, "There is no such kind of event service.");
        return new Category(r.getId(), r.getCode(), text(r.getNameI18n()));
    }

    List<Category> vendorCategories() {
        return system.selectFrom(CATEGORIES)
                .where(CATEGORIES.KIND.eq("VENDOR"))
                .and(CATEGORIES.IS_ACTIVE)
                .orderBy(CATEGORIES.SORT_ORDER, CATEGORIES.CODE)
                .fetch(r -> new Category(r.getId(), r.getCode(), text(r.getNameI18n())));
    }

    List<Category> categoriesOf(UUID orgId) {
        return system.select(CATEGORIES.ID, CATEGORIES.CODE, CATEGORIES.NAME_I18N)
                .from(PROFILE_CATEGORIES)
                .join(CATEGORIES)
                .on(CATEGORIES.ID.eq(PROFILE_CATEGORIES.CATEGORY_ID))
                .where(PROFILE_CATEGORIES.ORG_ID.eq(orgId))
                .orderBy(CATEGORIES.SORT_ORDER)
                .fetch(r -> new Category(r.value1(), r.value2(), text(r.value3())));
    }

    String vendorName(UUID orgId) {
        return system.resultQuery("SELECT display_name FROM tenant.organizations WHERE id = ?", orgId)
                .fetchOne(0, String.class);
    }

    /** A person's given name (what a vendor sees of the customer). */
    String givenName(UUID userId) {
        People.Person p = people.find(userId).orElse(null);
        if (p == null) return "";
        if (p.firstName() != null && !p.firstName().isBlank())
            return p.firstName().strip();
        if (p.displayName() == null || p.displayName().isBlank()) return "";
        return p.displayName().strip().split("\\s+")[0];
    }

    // --- quotes and bookings ---------------------------------------------------------------------------------------

    Quote quote(QuotesRecord q, boolean forVendor) {
        String c = q.getCurrencyCode().trim();
        return new Quote(
                q.getId(),
                q.getOrgId(),
                vendorName(q.getOrgId()),
                q.getPackageId(),
                q.getDescription(),
                q.getPricing(),
                new Money(q.getUnitPriceMinor(), c),
                q.getQuantity(),
                new Money(q.getTotalMinor(), c),
                q.getDepositPercent(),
                new Money(q.getDepositMinor(), c),
                new Money(q.getBalanceMinor(), c),
                q.getBalanceDueOn(),
                q.getFreeCancelOn(),
                instant(q.getValidUntil()),
                q.getNote(),
                q.getStatus(),
                instant(q.getCreatedAt()),
                forVendor ? new Money(q.getFeeMinor(), c) : null,
                forVendor ? new Money(q.getTotalMinor() - q.getFeeMinor(), c) : null);
    }

    /**
     * A booking as its customer or its vendor sees it.
     *
     * @param paymentState where the online payment stands (from payments), or null
     * @param refund what was refunded, or null
     */
    Booking booking(
            BookingsRecord b,
            QuotesRecord q,
            boolean forVendor,
            long paidMinor,
            String paymentState,
            VendorBodies.Refund refund,
            Instant now) {
        String c = q.getCurrencyCode().trim();
        var request = system.resultQuery(
                        "SELECT guests, place FROM vendors.quote_requests WHERE id = ?", b.getRequestId())
                .fetchOne();
        boolean ended = !now.isBefore(endOf(b.getEventOn(), b.getTimezone()));
        Boolean reviewable = null;
        if (!forVendor) {
            boolean reviewed = system.fetchExists(
                    system.selectOne().from("discovery.reviews").where("vendor_booking_id = ?", b.getId()));
            reviewable = !reviewed
                    && (b.getStatus().equals("COMPLETED") || (b.getStatus().equals("CONFIRMED") && ended));
        }
        boolean showPhone = forVendor && List.of("CONFIRMED", "COMPLETED").contains(b.getStatus());
        return new Booking(
                b.getId(),
                b.getOrgId(),
                vendorName(b.getOrgId()),
                forVendor ? givenName(b.getCustomerUserId()) : null,
                showPhone
                        ? people.find(b.getCustomerUserId())
                                .map(People.Person::phone)
                                .orElse(null)
                        : null,
                b.getRequestId(),
                b.getQuoteId(),
                b.getEventOn(),
                b.getTimezone(),
                b.getStatus(),
                b.getStatus().equals("HELD") ? instant(b.getHoldExpiresAt()) : null,
                q.getDescription(),
                request == null ? null : request.get(0, Integer.class),
                request == null ? null : request.get(1, String.class),
                new Money(q.getTotalMinor(), c),
                new Money(q.getDepositMinor(), c),
                new Money(q.getBalanceMinor(), c),
                new Money(paidMinor, c),
                q.getBalanceDueOn(),
                q.getFreeCancelOn(),
                b.getBalanceSettled(),
                paymentState,
                b.getCancelledBy(),
                b.getCancelReason(),
                refund,
                reviewable);
    }
}
