package com.beavent.backend.vendors.internal;

import static com.beavent.db.vendors.Tables.CLOSED_DAYS;
import static com.beavent.db.vendors.Tables.PACKAGES;
import static com.beavent.db.vendors.Tables.PROFILES;
import static com.beavent.db.vendors.Tables.PROFILE_CATEGORIES;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.internal.VendorBodies.Availability;
import com.beavent.backend.vendors.internal.VendorBodies.Category;
import com.beavent.backend.vendors.internal.VendorBodies.Day;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.Package;
import com.beavent.backend.vendors.internal.VendorBodies.PackageInput;
import com.beavent.backend.vendors.internal.VendorBodies.Profile;
import com.beavent.backend.vendors.internal.VendorBodies.ProfileInput;
import com.beavent.db.vendors.tables.records.PackagesRecord;
import com.beavent.db.vendors.tables.records.ProfilesRecord;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A vendor's own settings (docs/11 §1, §5): the profile, its packages and closed days, and the month view of booked
 * days. Written with the system role and an explicit organization; the callers checked the permission.
 */
@Component
public class VendorSetupService {

    private final DSLContext system;
    private final TransactionTemplate systemTx;
    private final VendorReads reads;
    private final VendorProperties props;
    private final Audit audit;

    VendorSetupService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTx,
            VendorReads reads,
            VendorProperties props,
            Audit audit) {
        this.system = system;
        this.systemTx = systemTx;
        this.reads = reads;
        this.props = props;
        this.audit = audit;
    }

    // --- the profile -----------------------------------------------------------------------------------------------

    boolean capabilityEnabled(UUID orgId) {
        return system.fetchExists(system.selectOne()
                .from("tenant.organization_capabilities")
                .where("org_id = ? AND capability = 'VENDOR' AND status = 'ENABLED'", orgId));
    }

    public Profile profile(UUID orgId) {
        String marketplace = system.resultQuery(
                        "SELECT marketplace_status FROM tenant.organizations WHERE id = ?", orgId)
                .fetchOne(0, String.class);
        ProfilesRecord p =
                system.selectFrom(PROFILES).where(PROFILES.ORG_ID.eq(orgId)).fetchOne();
        boolean enabled = capabilityEnabled(orgId);
        if (p == null) {
            return new Profile(
                    false, enabled, marketplace, null, List.of(), null, null, null, null, null, null, null, null);
        }
        return new Profile(
                true,
                enabled,
                marketplace,
                p.getLocationId(),
                reads.categoriesOf(orgId),
                (int) p.getEventsPerDay(),
                p.getMinGuests(),
                p.getMaxGuests(),
                (int) p.getDepositPercent(),
                (int) p.getFreeCancelDays(),
                (int) p.getBalanceDueDays(),
                p.getStatus(),
                p.getSuspendedAt() == null
                        ? null
                        : new VendorBodies.ListingSuspension(p.getSuspendedAt().toInstant(), p.getSuspensionReason()));
    }

    public Profile saveProfile(UUID orgId, UUID actor, ProfileInput in) {
        if (!capabilityEnabled(orgId)) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "Turn on event services (the VENDOR capability) for the organization first.");
        }
        if (in.depositPercent() < props.minDepositPercent()) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED,
                    "The deposit is at least " + props.minDepositPercent() + " % of the price.");
        }
        if (in.minGuests() != null && in.maxGuests() != null && in.maxGuests() < in.minGuests()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The most guests is not below the fewest.");
        }
        List<Category> categories = new ArrayList<>();
        for (String code : in.categories()) {
            Category c = reads.vendorCategory(code);
            if (categories.stream().noneMatch(x -> x.id().equals(c.id()))) categories.add(c);
        }
        String status = in.status() == null ? "ACTIVE" : in.status();
        systemTx.executeWithoutResult(tx -> {
            boolean location = system.fetchExists(system.selectOne()
                    .from("tenant.locations")
                    .where("id = ? AND org_id = ? AND status = 'ACTIVE'", in.locationId(), orgId));
            if (!location) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such location.");
            ProfilesRecord before = system.selectFrom(PROFILES)
                    .where(PROFILES.ORG_ID.eq(orgId))
                    .forUpdate()
                    .fetchOne();
            system.insertInto(PROFILES)
                    .set(PROFILES.ORG_ID, orgId)
                    .set(PROFILES.LOCATION_ID, in.locationId())
                    .set(PROFILES.EVENTS_PER_DAY, (short) in.eventsPerDay())
                    .set(PROFILES.MIN_GUESTS, in.minGuests())
                    .set(PROFILES.MAX_GUESTS, in.maxGuests())
                    .set(PROFILES.DEPOSIT_PERCENT, (short) in.depositPercent())
                    .set(PROFILES.FREE_CANCEL_DAYS, (short) in.freeCancelDays())
                    .set(PROFILES.BALANCE_DUE_DAYS, (short) in.balanceDueDays())
                    .set(PROFILES.STATUS, status)
                    .onConflict(PROFILES.ORG_ID)
                    .doUpdate()
                    .set(PROFILES.LOCATION_ID, in.locationId())
                    .set(PROFILES.EVENTS_PER_DAY, (short) in.eventsPerDay())
                    .set(PROFILES.MIN_GUESTS, in.minGuests())
                    .set(PROFILES.MAX_GUESTS, in.maxGuests())
                    .set(PROFILES.DEPOSIT_PERCENT, (short) in.depositPercent())
                    .set(PROFILES.FREE_CANCEL_DAYS, (short) in.freeCancelDays())
                    .set(PROFILES.BALANCE_DUE_DAYS, (short) in.balanceDueDays())
                    .set(PROFILES.STATUS, status)
                    .execute();
            system.deleteFrom(PROFILE_CATEGORIES)
                    .where(PROFILE_CATEGORIES.ORG_ID.eq(orgId))
                    .execute();
            for (Category c : categories) {
                system.insertInto(PROFILE_CATEGORIES)
                        .set(PROFILE_CATEGORIES.ORG_ID, orgId)
                        .set(PROFILE_CATEGORIES.CATEGORY_ID, c.id())
                        .execute();
            }
            Map<String, Object> after = new LinkedHashMap<>();
            after.put("locationId", in.locationId().toString());
            after.put("categories", categories.stream().map(Category::code).toList());
            after.put("eventsPerDay", in.eventsPerDay());
            after.put("depositPercent", in.depositPercent());
            after.put("freeCancelDays", in.freeCancelDays());
            after.put("balanceDueDays", in.balanceDueDays());
            after.put("status", status);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    actor,
                    orgId,
                    "vendor_profile.updated",
                    "vendors.profile",
                    orgId.toString(),
                    before == null
                            ? null
                            : Map.of(
                                    "eventsPerDay", (int) before.getEventsPerDay(),
                                    "depositPercent", (int) before.getDepositPercent(),
                                    "freeCancelDays", (int) before.getFreeCancelDays(),
                                    "status", before.getStatus()),
                    after,
                    null));
        });
        return profile(orgId);
    }

    ProfilesRecord requireProfile(UUID orgId) {
        ProfilesRecord p =
                system.selectFrom(PROFILES).where(PROFILES.ORG_ID.eq(orgId)).fetchOne();
        if (p == null) {
            throw new ApiException(ProblemCode.CONFLICT, "Set up the event-services settings first.");
        }
        return p;
    }

    String currencyOf(UUID locationId) {
        return system.resultQuery("SELECT currency_code FROM tenant.locations WHERE id = ?", locationId)
                .fetchOne(0, String.class)
                .trim();
    }

    // --- packages --------------------------------------------------------------------------------------------------

    Package toPackage(PackagesRecord p) {
        Category c = reads.category(p.getCategoryId());
        return new Package(
                p.getId(),
                c == null ? null : c.code(),
                reads.text(p.getNameI18n()),
                reads.textOrNull(p.getDescriptionI18n()),
                p.getPricing(),
                new Money(p.getPriceMinor(), p.getCurrencyCode().trim()),
                p.getMinGuests(),
                p.getMaxGuests(),
                VendorReads.integer(p.getHours()),
                p.getStatus(),
                p.getSortOrder());
    }

    public List<Package> packages(UUID orgId, boolean activeOnly) {
        return system.selectFrom(PACKAGES)
                .where(PACKAGES.ORG_ID.eq(orgId))
                .and(activeOnly ? PACKAGES.STATUS.eq("ACTIVE") : org.jooq.impl.DSL.noCondition())
                .orderBy(PACKAGES.STATUS, PACKAGES.SORT_ORDER, PACKAGES.ID)
                .fetch(this::toPackage);
    }

    private UUID checkPackage(UUID orgId, PackageInput in) {
        Category c = reads.vendorCategory(in.categoryCode());
        if (reads.categoriesOf(orgId).stream().noneMatch(x -> x.id().equals(c.id()))) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED, "Add the category to the event-services settings first.");
        }
        if (in.name() == null || in.name().values().stream().allMatch(v -> v == null || v.isBlank())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give the package a name.");
        }
        if (in.name().values().stream().anyMatch(v -> v != null && v.length() > 120)) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "A package name is at most 120 characters.");
        }
        if (in.minGuests() != null && in.maxGuests() != null && in.maxGuests() < in.minGuests()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The most guests is not below the fewest.");
        }
        if (!List.of("PER_GUEST", "FIXED").contains(in.pricing())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say how the package is priced.");
        }
        return c.id();
    }

    public Package createPackage(UUID orgId, PackageInput in) {
        ProfilesRecord profile = requireProfile(orgId);
        UUID category = checkPackage(orgId, in);
        PackagesRecord r = system.insertInto(PACKAGES)
                .set(PACKAGES.ORG_ID, orgId)
                .set(PACKAGES.CATEGORY_ID, category)
                .set(PACKAGES.NAME_I18N, reads.jsonb(in.name()))
                .set(PACKAGES.DESCRIPTION_I18N, reads.jsonb(in.description()))
                .set(PACKAGES.PRICING, in.pricing())
                .set(PACKAGES.PRICE_MINOR, in.priceMinor())
                .set(PACKAGES.CURRENCY_CODE, currencyOf(profile.getLocationId()))
                .set(PACKAGES.MIN_GUESTS, in.minGuests())
                .set(PACKAGES.MAX_GUESTS, in.maxGuests())
                .set(PACKAGES.HOURS, in.hours() == null ? null : in.hours().shortValue())
                .set(PACKAGES.SORT_ORDER, (short) (in.sortOrder() == null ? 0 : in.sortOrder()))
                .returning()
                .fetchSingle();
        return toPackage(r);
    }

    public Package updatePackage(UUID orgId, UUID packageId, PackageInput in) {
        UUID category = checkPackage(orgId, in);
        PackagesRecord r = system.update(PACKAGES)
                .set(PACKAGES.CATEGORY_ID, category)
                .set(PACKAGES.NAME_I18N, reads.jsonb(in.name()))
                .set(PACKAGES.DESCRIPTION_I18N, reads.jsonb(in.description()))
                .set(PACKAGES.PRICING, in.pricing())
                .set(PACKAGES.PRICE_MINOR, in.priceMinor())
                .set(PACKAGES.MIN_GUESTS, in.minGuests())
                .set(PACKAGES.MAX_GUESTS, in.maxGuests())
                .set(PACKAGES.HOURS, in.hours() == null ? null : in.hours().shortValue())
                .set(PACKAGES.SORT_ORDER, (short) (in.sortOrder() == null ? 0 : in.sortOrder()))
                .set(PACKAGES.STATUS, "ACTIVE")
                .where(PACKAGES.ID.eq(packageId), PACKAGES.ORG_ID.eq(orgId))
                .returning()
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such package.");
        return toPackage(r);
    }

    public void archivePackage(UUID orgId, UUID packageId) {
        int n = system.update(PACKAGES)
                .set(PACKAGES.STATUS, "ARCHIVED")
                .where(PACKAGES.ID.eq(packageId), PACKAGES.ORG_ID.eq(orgId))
                .execute();
        if (n == 0) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such package.");
    }

    // --- days ------------------------------------------------------------------------------------------------------

    public Availability month(UUID orgId, String month) {
        ProfilesRecord profile = requireProfile(orgId);
        YearMonth ym;
        try {
            ym = YearMonth.parse(month);
        } catch (DateTimeParseException e) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Give the month as YYYY-MM.");
        }
        LocalDate from = ym.atDay(1);
        LocalDate to = ym.atEndOfMonth();
        int capacity = profile.getEventsPerDay();
        Map<LocalDate, int[]> booked = new TreeMap<>();
        for (Record r : system.resultQuery("""
                        SELECT event_on, count(*)::int FROM vendors.bookings
                         WHERE org_id = ? AND event_on BETWEEN ? AND ?
                           AND (status IN ('CONFIRMED','COMPLETED') OR (status = 'HELD' AND hold_expires_at > now()))
                         GROUP BY event_on
                        """, orgId, from, to).fetch()) {
            booked.put(r.get(0, LocalDate.class), new int[] {r.get(1, Integer.class)});
        }
        Map<LocalDate, String> closed = new TreeMap<>();
        system.selectFrom(CLOSED_DAYS)
                .where(CLOSED_DAYS.ORG_ID.eq(orgId), CLOSED_DAYS.DAY.between(from, to))
                .fetch()
                .forEach(c -> closed.put(c.getDay(), c.getNote()));
        TreeMap<LocalDate, Day> days = new TreeMap<>();
        for (var e : booked.entrySet()) {
            boolean isClosed = closed.containsKey(e.getKey());
            days.put(
                    e.getKey(),
                    new Day(
                            e.getKey(),
                            e.getValue()[0],
                            isClosed,
                            isClosed || e.getValue()[0] >= capacity,
                            closed.get(e.getKey())));
        }
        for (var e : closed.entrySet()) {
            days.computeIfAbsent(e.getKey(), d -> new Day(d, 0, true, true, e.getValue()));
        }
        return new Availability(ym.toString(), capacity, List.copyOf(days.values()));
    }

    public void closeDay(UUID orgId, UUID actor, LocalDate day, String note) {
        requireProfile(orgId);
        String clean = note == null || note.isBlank() ? null : note.strip();
        system.insertInto(CLOSED_DAYS)
                .set(CLOSED_DAYS.ORG_ID, orgId)
                .set(CLOSED_DAYS.DAY, day)
                .set(CLOSED_DAYS.NOTE, clean)
                .set(CLOSED_DAYS.CREATED_BY, actor)
                .onConflict(CLOSED_DAYS.ORG_ID, CLOSED_DAYS.DAY)
                .doUpdate()
                .set(CLOSED_DAYS.NOTE, clean)
                .execute();
    }

    public void openDay(UUID orgId, LocalDate day) {
        requireProfile(orgId);
        system.deleteFrom(CLOSED_DAYS)
                .where(CLOSED_DAYS.ORG_ID.eq(orgId), CLOSED_DAYS.DAY.eq(day))
                .execute();
    }
}
