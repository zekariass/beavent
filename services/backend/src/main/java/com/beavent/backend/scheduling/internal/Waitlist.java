package com.beavent.backend.scheduling.internal;

import static com.beavent.db.catalog.Tables.SERVICES;
import static com.beavent.db.catalog.Tables.SERVICE_VARIANTS;
import static com.beavent.db.commerce.Tables.WAITLIST_ENTRIES;
import static com.beavent.db.commerce.Tables.WAITLIST_OFFERS;
import static com.beavent.db.crm.Tables.CUSTOMERS;
import static com.beavent.db.scheduling.Tables.APPOINTMENTS;
import static com.beavent.db.scheduling.Tables.HOLDS;
import static com.beavent.db.team.Tables.STAFF;
import static com.beavent.db.tenant.Tables.LOCATIONS;

import com.beavent.backend.identity.People;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RequestContext;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.platform.Timings;
import com.beavent.backend.scheduling.Availability;
import com.beavent.backend.tenancy.OrgAccess;
import com.beavent.backend.tenancy.PublicLocations;
import com.beavent.db.commerce.tables.records.WaitlistEntriesRecord;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.Result;
import org.jooq.impl.DSL;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The waitlist for fully booked times (plan step 2.6, S-15). A person joins for a service (and maybe a person) on up
 * to seven days and parts of the day. When a matching time is free — a cancellation, a move, a removed block, new
 * working hours — the oldest waiting entry gets an offer: the time is held for the offer time
 * ({@code beavent.scheduling.waitlist-offer-time}) and the person is told by text message. Booking it turns the hold
 * into an appointment (source {@code WAITLIST}); declining or letting it run out hands the time to the next person (a
 * time is never offered twice to the same entry).
 */
@Component
public class Waitlist {

    static final int MAX_ACTIVE = 5;
    static final int MAX_DAYS = 7;
    static final int DAYS_AHEAD = 60;
    private static final int SWEEP_BATCH = 50;
    /**
     * One run takes no new batch after this long; what is left is first in line for the next run. Kept short: the
     * scheduled jobs share Spring's one scheduler thread, so a long sweep would hold up the others.
     */
    private static final Duration SWEEP_TIME = Duration.ofSeconds(2);

    private static final List<String> ACTIVE = List.of("WAITING", "OFFERED");
    private static final Logger log = LoggerFactory.getLogger(Waitlist.class);

    /** Parts of the day as the booking screens group times (morning before 12, afternoon before 17, evening). */
    enum Part {
        MORNING(0, 12),
        AFTERNOON(12, 17),
        EVENING(17, 24);

        final int from;
        final int to;

        Part(int from, int to) {
            this.from = from;
            this.to = to;
        }

        static Part of(int hour) {
            return hour < 12 ? MORNING : hour < 17 ? AFTERNOON : EVENING;
        }
    }

    public record OfferBody(UUID id, Instant start, Instant end, Instant expiresAt, String staffName) {}

    public record EntryBody(
            UUID id,
            String status,
            UUID locationId,
            String timezone,
            BookingApi.PlaceBody place,
            UUID variantId,
            Map<String, String> serviceName,
            Map<String, String> variantName,
            UUID staffId,
            String staffName,
            String customerName,
            List<LocalDate> days,
            List<String> parts,
            OfferBody offer,
            Instant createdAt) {}

    public record Entries(List<EntryBody> items) {}

    public record Accepted(UUID appointmentId, String reference, String status) {}

    /** A time the front desk can offer an entry: who would do it, from when to when. */
    public record DeskTime(Instant start, Instant end, UUID staffId, String staffName) {}

    /** The free times for an entry's service, in the location's zone, from {@code from} to {@code to}. */
    public record DeskTimes(String timezone, LocalDate from, LocalDate to, List<DeskTime> items) {}

    /** The problem {@code reason} when the entry has a live offer already (with {@code CONFLICT}). */
    static final String OFFER_OPEN = "WAITLIST_OFFER_OPEN";

    /** The problem {@code reason} when the entry is not waiting any more: booked, left or ran out ({@code CONFLICT}). */
    static final String NOT_WAITING = "WAITLIST_NOT_WAITING";

    /** How many days of free times the front desk sees at once. */
    static final int DESK_DAYS = 7;

    private final DSLContext dsl;
    private final TransactionTemplate transactions;
    private final DSLContext system;
    private final TransactionTemplate systemTransactions;
    private final Availabilities availability;
    private final Bookings bookings;
    private final People people;
    private final PublicLocations locations;
    private final Outbox outbox;
    private final tools.jackson.databind.json.JsonMapper json;
    private final Audit audit;

    private final Timings timings;

    Waitlist(
            DSLContext dsl,
            TransactionTemplate transactions,
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTransactions,
            Availabilities availability,
            Bookings bookings,
            People people,
            PublicLocations locations,
            Outbox outbox,
            tools.jackson.databind.json.JsonMapper json,
            Audit audit,
            Timings timings) {
        this.timings = timings;
        this.audit = audit;
        this.dsl = dsl;
        this.transactions = transactions;
        this.system = system;
        this.systemTransactions = systemTransactions;
        this.availability = availability;
        this.bookings = bookings;
        this.people = people;
        this.locations = locations;
        this.outbox = outbox;
        this.json = json;
    }

    // --- joining and leaving -----------------------------------------------------------------------------------------

    /**
     * Puts the signed-in person on the waitlist of a location for one service (and maybe one person). Days are the
     * location's local dates (today up to {@value #DAYS_AHEAD} days ahead, at most {@value #MAX_DAYS}).
     */
    public UUID join(
            UUID userId,
            PublicLocations.Bookable place,
            UUID variantId,
            UUID staffId,
            List<LocalDate> days,
            List<String> parts,
            Instant now) {
        ZoneId zone = ZoneId.of(place.timezone());
        LocalDate today = now.atZone(zone).toLocalDate();
        TreeSet<LocalDate> chosenDays = new TreeSet<>(days == null ? List.of() : days);
        if (chosenDays.isEmpty() || chosenDays.size() > MAX_DAYS) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose 1 to " + MAX_DAYS + " days.");
        }
        if (chosenDays.first().isBefore(today) || chosenDays.last().isAfter(today.plusDays(DAYS_AHEAD))) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED, "Choose days from today up to " + DAYS_AHEAD + " days ahead.");
        }
        Set<Part> chosenParts = new LinkedHashSet<>();
        for (String p : parts == null ? List.<String>of() : parts) {
            try {
                chosenParts.add(Part.valueOf(p));
            } catch (IllegalArgumentException e) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED, "Parts of the day are MORNING, AFTERNOON, EVENING.");
            }
        }
        if (chosenParts.isEmpty()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a part of the day.");
        }
        List<String> windows = new ArrayList<>();
        for (LocalDate day : chosenDays) {
            for (Part part : Part.values()) {
                if (!chosenParts.contains(part)) continue;
                Instant from =
                        day.atTime(LocalTime.of(part.from, 0)).atZone(zone).toInstant();
                Instant to = part.to == 24
                        ? day.plusDays(1).atStartOfDay(zone).toInstant()
                        : day.atTime(LocalTime.of(part.to, 0)).atZone(zone).toInstant();
                if (to.isAfter(now)) {
                    windows.add("[" + from + "," + to + ")");
                }
            }
        }
        if (windows.isEmpty()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Those times have already passed.");
        }
        // The service must be one this place books online (and the person one who does it): the engine says so.
        availability.find(
                new Availability.Query(
                        place.locationId(),
                        List.of(new Availability.Item(variantId, List.of(), staffId)),
                        chosenDays.first(),
                        chosenDays.first(),
                        null),
                now);
        return transactions.execute(status -> {
            People.Person person = people.find(userId).orElseThrow(() -> new ApiException(ProblemCode.UNAUTHENTICATED));
            UUID customerId = bookings.customer(place.orgId(), person);
            int active = dsl.fetchCount(
                    WAITLIST_ENTRIES, WAITLIST_ENTRIES.USER_ID.eq(userId).and(WAITLIST_ENTRIES.STATUS.in(ACTIVE)));
            if (active >= MAX_ACTIVE) {
                throw new ApiException(
                        ProblemCode.CONFLICT, "You are on " + MAX_ACTIVE + " waitlists here already. Leave one first.");
            }
            UUID id = Ids.newId();
            dsl.execute(
                    "insert into commerce.waitlist_entries (id, org_id, customer_id, user_id, contact_phone_e164, "
                            + "location_id, service_variant_id, staff_id, preferred_windows, status) "
                            + "values (?, ?, ?, ?, ?, ?, ?, ?, tstzmultirange(variadic ?::text[]::tstzrange[]), 'WAITING')",
                    id,
                    place.orgId(),
                    customerId,
                    userId,
                    person.phone(),
                    place.locationId(),
                    variantId,
                    staffId,
                    windows.toArray(String[]::new));
            return id;
        });
    }

    /** The person's active waitlist entries across businesses, with any open offer. */
    public Entries mine(UUID userId) {
        Map<UUID, List<UUID>> byOrg = new LinkedHashMap<>();
        RequestContext.forUser(userId)
                .run(() -> transactions.executeWithoutResult(status -> dsl.select(
                                WAITLIST_ENTRIES.ORG_ID, WAITLIST_ENTRIES.ID)
                        .from(WAITLIST_ENTRIES)
                        .where(
                                WAITLIST_ENTRIES.USER_ID.eq(userId),
                                WAITLIST_ENTRIES.STATUS.in(ACTIVE),
                                WAITLIST_ENTRIES.SERVICE_VARIANT_ID.isNotNull())
                        .orderBy(WAITLIST_ENTRIES.CREATED_AT.desc())
                        .forEach(r -> byOrg.computeIfAbsent(r.value1(), k -> new ArrayList<>())
                                .add(r.value2()))));
        List<EntryBody> items = new ArrayList<>();
        byOrg.forEach((orgId, ids) -> items.addAll(
                RequestContext.forOrganization(userId, orgId).call(() -> transactions.execute(status -> read(ids)))));
        return new Entries(items);
    }

    /** The person's entry, wherever it is. */
    public EntryBody one(UUID userId, UUID entryId) {
        UUID orgId = orgOfEntry(userId, entryId);
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> transactions.execute(status -> {
                    requireOwn(userId, entryId);
                    return read(List.of(entryId)).getFirst();
                }));
    }

    /** The business's waiting list at a location (front desk). */
    public Entries forDesk(OrgAccess access, UUID locationId) {
        access.require(Calendar.VIEW_ALL);
        return new Entries(transactions.execute(status -> read(dsl.select(WAITLIST_ENTRIES.ID)
                .from(WAITLIST_ENTRIES)
                .where(WAITLIST_ENTRIES.LOCATION_ID.eq(locationId), WAITLIST_ENTRIES.STATUS.in(ACTIVE))
                .orderBy(WAITLIST_ENTRIES.CREATED_AT)
                .fetch(WAITLIST_ENTRIES.ID))));
    }

    public void leave(UUID userId, UUID entryId) {
        UUID orgId = orgOfEntry(userId, entryId);
        RequestContext.forOrganization(userId, orgId)
                .run(() -> transactions.executeWithoutResult(status -> {
                    requireOwn(userId, entryId);
                    closeOpenOffer(entryId, "DECLINED");
                    dsl.update(WAITLIST_ENTRIES)
                            .set(WAITLIST_ENTRIES.STATUS, "CANCELLED")
                            .set(WAITLIST_ENTRIES.UPDATED_AT, OffsetDateTime.now())
                            .where(WAITLIST_ENTRIES.ID.eq(entryId), WAITLIST_ENTRIES.STATUS.in(ACTIVE))
                            .execute();
                }));
    }

    // --- offers ------------------------------------------------------------------------------------------------------

    /** Books the offered time; the hold becomes an appointment from the waitlist. */
    public Accepted accept(UUID userId, UUID entryId, Instant now) {
        UUID orgId = orgOfEntry(userId, entryId);
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> transactions.execute(status -> {
                    requireOwn(userId, entryId);
                    var offer = openOffer(entryId);
                    if (offer == null
                            || !offer.get(WAITLIST_OFFERS.EXPIRES_AT)
                                    .toInstant()
                                    .isAfter(now)) {
                        throw new ApiException(ProblemCode.HOLD_EXPIRED, "This time was offered to the next person.");
                    }
                    UUID holdId = offer.get(DSL.field(DSL.name("hold_id"), UUID.class));
                    String key = dsl.select(HOLDS.HOLDER_KEY)
                            .from(HOLDS)
                            .where(HOLDS.ID.eq(holdId))
                            .fetchSingle(HOLDS.HOLDER_KEY);
                    Bookings.Booked booked = bookings.confirm(orgId, userId, holdId, key, null, now);
                    dsl.update(APPOINTMENTS)
                            .set(APPOINTMENTS.SOURCE, "WAITLIST")
                            .where(APPOINTMENTS.ID.eq(booked.appointmentId()))
                            .execute();
                    dsl.execute(
                            "update commerce.waitlist_offers set status = 'ACCEPTED', appointment_id = ? where id = ?",
                            booked.appointmentId(),
                            offer.get(WAITLIST_OFFERS.ID));
                    dsl.update(WAITLIST_ENTRIES)
                            .set(WAITLIST_ENTRIES.STATUS, "CONVERTED")
                            .set(WAITLIST_ENTRIES.UPDATED_AT, OffsetDateTime.now())
                            .where(WAITLIST_ENTRIES.ID.eq(entryId))
                            .execute();
                    return new Accepted(booked.appointmentId(), booked.reference(), booked.status());
                }));
    }

    /** "Not this time": the time goes to the next person; the entry keeps waiting for another. */
    public void decline(UUID userId, UUID entryId) {
        UUID orgId = orgOfEntry(userId, entryId);
        RequestContext.forOrganization(userId, orgId)
                .run(() -> transactions.executeWithoutResult(status -> {
                    requireOwn(userId, entryId);
                    if (closeOpenOffer(entryId, "DECLINED")) {
                        dsl.update(WAITLIST_ENTRIES)
                                .set(WAITLIST_ENTRIES.STATUS, "WAITING")
                                .set(WAITLIST_ENTRIES.UPDATED_AT, OffsetDateTime.now())
                                .where(WAITLIST_ENTRIES.ID.eq(entryId), WAITLIST_ENTRIES.STATUS.eq("OFFERED"))
                                .execute();
                    }
                }));
    }

    private org.jooq.Record openOffer(UUID entryId) {
        return dsl.select(WAITLIST_OFFERS.asterisk())
                .from(WAITLIST_OFFERS)
                .where(WAITLIST_OFFERS.ENTRY_ID.eq(entryId), WAITLIST_OFFERS.STATUS.eq("OPEN"))
                .forUpdate()
                .fetchOne();
    }

    /** Closes the entry's open offer and lets go of its hold; false when there was none. */
    private boolean closeOpenOffer(UUID entryId, String to) {
        var offer = openOffer(entryId);
        if (offer == null) {
            return false;
        }
        UUID holdId = offer.get(DSL.field(DSL.name("hold_id"), UUID.class));
        if (holdId != null) {
            String key = dsl.select(HOLDS.HOLDER_KEY)
                    .from(HOLDS)
                    .where(HOLDS.ID.eq(holdId))
                    .fetchOne(HOLDS.HOLDER_KEY);
            if (key != null) {
                bookings.release(holdId, key);
            }
        }
        dsl.update(WAITLIST_OFFERS)
                .set(WAITLIST_OFFERS.STATUS, to)
                .where(WAITLIST_OFFERS.ID.eq(offer.get(WAITLIST_OFFERS.ID)))
                .execute();
        return true;
    }

    private UUID orgOfEntry(UUID userId, UUID entryId) {
        return RequestContext.forUser(userId)
                .call(() -> transactions.execute(status -> dsl.select(WAITLIST_ENTRIES.ORG_ID)
                        .from(WAITLIST_ENTRIES)
                        .where(WAITLIST_ENTRIES.ID.eq(entryId), WAITLIST_ENTRIES.USER_ID.eq(userId))
                        .fetchOptional(WAITLIST_ENTRIES.ORG_ID)))
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist entry."));
    }

    private void requireOwn(UUID userId, UUID entryId) {
        if (!dsl.fetchExists(
                WAITLIST_ENTRIES, WAITLIST_ENTRIES.ID.eq(entryId).and(WAITLIST_ENTRIES.USER_ID.eq(userId)))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist entry.");
        }
    }

    // --- reading -----------------------------------------------------------------------------------------------------

    private record Span(Instant start, Instant end) {}

    private Map<UUID, List<Span>> windows(DSLContext db, Collection<UUID> entryIds) {
        Map<UUID, List<Span>> out = new HashMap<>();
        if (entryIds.isEmpty()) return out;
        db.fetch(
                        "select e.id, lower(r), upper(r) from commerce.waitlist_entries e, "
                                + "unnest(e.preferred_windows) r where e.id = any(?) order by lower(r)",
                        (Object) entryIds.toArray(UUID[]::new))
                .forEach(r -> out.computeIfAbsent(r.get(0, UUID.class), k -> new ArrayList<>())
                        .add(new Span(
                                r.get(1, OffsetDateTime.class).toInstant(),
                                r.get(2, OffsetDateTime.class).toInstant())));
        return out;
    }

    private static final tools.jackson.core.type.TypeReference<Map<String, String>> TEXT =
            new tools.jackson.core.type.TypeReference<>() {};

    private Map<String, String> text(org.jooq.JSONB value) {
        return value == null ? Map.of() : json.readValue(value.data(), TEXT);
    }

    private List<EntryBody> read(List<UUID> ids) {
        if (ids.isEmpty()) return List.of();
        Map<UUID, List<Span>> spans = windows(dsl, ids);
        var rows = dsl.select(
                        WAITLIST_ENTRIES.ID,
                        WAITLIST_ENTRIES.STATUS,
                        WAITLIST_ENTRIES.LOCATION_ID,
                        LOCATIONS.TIMEZONE,
                        WAITLIST_ENTRIES.SERVICE_VARIANT_ID,
                        SERVICES.NAME_I18N,
                        SERVICE_VARIANTS.NAME_I18N,
                        WAITLIST_ENTRIES.STAFF_ID,
                        STAFF.DISPLAY_NAME,
                        CUSTOMERS.DISPLAY_NAME,
                        WAITLIST_ENTRIES.CREATED_AT)
                .from(WAITLIST_ENTRIES)
                .join(LOCATIONS)
                .on(LOCATIONS.ID.eq(WAITLIST_ENTRIES.LOCATION_ID))
                .join(SERVICE_VARIANTS)
                .on(SERVICE_VARIANTS.ID.eq(WAITLIST_ENTRIES.SERVICE_VARIANT_ID))
                .join(SERVICES)
                .on(SERVICES.ID.eq(SERVICE_VARIANTS.SERVICE_ID))
                .leftJoin(STAFF)
                .on(STAFF.ID.eq(WAITLIST_ENTRIES.STAFF_ID))
                .leftJoin(CUSTOMERS)
                .on(CUSTOMERS.ID.eq(WAITLIST_ENTRIES.CUSTOMER_ID))
                .where(WAITLIST_ENTRIES.ID.in(ids))
                .orderBy(WAITLIST_ENTRIES.CREATED_AT)
                .fetch();
        Map<UUID, OfferBody> offers = new HashMap<>();
        dsl.fetch(
                        "select o.entry_id, o.id, lower(o.offered_slot), upper(o.offered_slot), o.expires_at, "
                                + "(h.plan->'items'->0->>'staffName') from commerce.waitlist_offers o "
                                + "left join scheduling.holds h on h.id = o.hold_id "
                                + "where o.entry_id = any(?) and o.status = 'OPEN'",
                        (Object) ids.toArray(UUID[]::new))
                .forEach(r -> offers.put(
                        r.get(0, UUID.class),
                        new OfferBody(
                                r.get(1, UUID.class),
                                r.get(2, OffsetDateTime.class).toInstant(),
                                r.get(3, OffsetDateTime.class).toInstant(),
                                r.get(4, OffsetDateTime.class).toInstant(),
                                r.get(5, String.class))));
        Map<UUID, PublicLocations.Named> names = locations.names(rows.map(r -> r.value3()));
        List<EntryBody> out = new ArrayList<>();
        for (var r : rows) {
            ZoneId zone = ZoneId.of(r.value4());
            TreeSet<LocalDate> days = new TreeSet<>();
            Set<String> parts = new LinkedHashSet<>();
            for (Span s : spans.getOrDefault(r.value1(), List.of())) {
                var local = s.start().atZone(zone);
                days.add(local.toLocalDate());
                parts.add(Part.of(local.getHour()).name());
            }
            List<String> orderedParts = new ArrayList<>();
            for (Part p : Part.values()) if (parts.contains(p.name())) orderedParts.add(p.name());
            PublicLocations.Named n = names.get(r.value3());
            out.add(new EntryBody(
                    r.value1(),
                    r.value2(),
                    r.value3(),
                    r.value4(),
                    n == null
                            ? null
                            : new BookingApi.PlaceBody(
                                    n.locationId(),
                                    n.businessName(),
                                    n.businessSlug(),
                                    n.locationName(),
                                    n.locationSlug(),
                                    n.landmark(),
                                    n.phone()),
                    r.value5(),
                    text(r.value6()),
                    text(r.value7()),
                    r.value8(),
                    r.value9(),
                    r.value10(),
                    List.copyOf(days),
                    orderedParts,
                    offers.get(r.value1()),
                    r.value11().toInstant()));
        }
        return out;
    }

    // --- the sweep: expiring and offering ------------------------------------------------------------------------

    /**
     * Runs with the system role across businesses (BookingSweeps); each entry is offered in its own transaction.
     *
     * <p>Waiting entries are taken in turns: a batch is the entries looked at longest ago (a new entry counts from when
     * it joined), and taking it stamps {@code last_checked_at}, whether or not there turns out to be a time. So entries
     * that cannot be satisfied, however many, only queue with the rest and never stand in front of them. A run goes on
     * batch by batch until every waiting entry had its turn or {@link #SWEEP_TIME} is used up; then the rest come first
     * next time. {@code SKIP LOCKED} gives instances running at once different batches. The order of turns does not
     * decide who gets a time: {@link #wantedByAnEarlierEntry} does.
     */
    public int sweep(Instant now) {
        OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
        systemTransactions.executeWithoutResult(status -> {
            // Offers that ran out: the entry waits again (its hold runs out by itself).
            system.execute(
                    "with gone as (update commerce.waitlist_offers set status = 'EXPIRED' "
                            + "where status = 'OPEN' and expires_at <= ?::timestamptz returning entry_id) "
                            + "update commerce.waitlist_entries set status = 'WAITING', updated_at = now() "
                            + "where status = 'OFFERED' and id in (select entry_id from gone)",
                    at);
            // Entries whose every window has passed are over.
            system.execute(
                    "update commerce.waitlist_entries set status = 'EXPIRED', updated_at = now() "
                            + "where status = 'WAITING' and service_variant_id is not null "
                            + "and upper(preferred_windows) <= ?::timestamptz",
                    at);
        });
        OffsetDateTime runStarted = systemTransactions.execute(
                status -> system.fetchSingle("select clock_timestamp()").get(0, OffsetDateTime.class));
        long deadline = System.nanoTime() + SWEEP_TIME.toNanos();
        int offered = 0;
        Result<Record> batch;
        do {
            batch = nextBatch(at, runStarted);
            for (var w : batch) {
                UUID entryId = w.get("id", UUID.class);
                UUID orgId = w.get("org_id", UUID.class);
                try {
                    if (Boolean.TRUE.equals(
                            RequestContext.forOrganization(null, orgId).call(() -> offer(orgId, entryId, now)))) {
                        offered++;
                    }
                } catch (RuntimeException e) {
                    log.debug("No waitlist offer for {} this time: {}", entryId, e.getMessage());
                }
            }
        } while (batch.size() == SWEEP_BATCH && System.nanoTime() < deadline);
        return offered;
    }

    /** Takes the next waiting entries that have not had their turn in this run, stamping them, in turn order. */
    private Result<Record> nextBatch(OffsetDateTime at, OffsetDateTime runStarted) {
        return systemTransactions.execute(status -> system.fetch(
                "with due as (select id, coalesce(last_checked_at, created_at) as turn "
                        + "from commerce.waitlist_entries "
                        + "where status = 'WAITING' and service_variant_id is not null "
                        + "and upper(preferred_windows) > ?::timestamptz "
                        + "and (last_checked_at is null or last_checked_at < ?::timestamptz) "
                        + "order by coalesce(last_checked_at, created_at), created_at "
                        + "limit ? for no key update skip locked), "
                        + "taken as (update commerce.waitlist_entries e set last_checked_at = clock_timestamp() "
                        + "from due where e.id = due.id returning e.id, e.org_id, e.created_at, due.turn) "
                        + "select id, org_id from taken order by turn, created_at",
                at,
                runStarted,
                SWEEP_BATCH));
    }

    /** Offers the entry the earliest free time in its windows that it was not offered before. */
    Boolean offer(UUID orgId, UUID entryId, Instant now) {
        return transactions.execute(status -> {
            var entry = dsl.selectFrom(WAITLIST_ENTRIES)
                    .where(WAITLIST_ENTRIES.ID.eq(entryId), WAITLIST_ENTRIES.STATUS.eq("WAITING"))
                    .forUpdate()
                    .skipLocked()
                    .fetchOne();
            if (entry == null) {
                return false;
            }
            Availability.Offer slot = earliestFor(entry, now);
            if (slot == null || wantedByAnEarlierEntry(entry, slot, now)) {
                return false;
            }
            Bookings.Held held = bookings.hold(
                    orgId,
                    entry.getLocationId(),
                    List.of(new Availability.Item(
                            entry.getServiceVariantId(),
                            List.of(),
                            slot.items().getFirst().staffId())),
                    null,
                    slot.start(),
                    now,
                    timings.waitlistOfferTime());
            recordOffer(orgId, entryId, held, slot.start(), slot.end(), now);
            return true;
        });
    }

    /** The earliest free time in the entry's windows that it was not offered before, or null. */
    private Availability.Offer earliestFor(WaitlistEntriesRecord entry, Instant now) {
        UUID entryId = entry.getId();
        List<Span> spans = windows(dsl, List.of(entryId)).getOrDefault(entryId, List.of()).stream()
                .filter(s -> s.end().isAfter(now))
                .toList();
        if (spans.isEmpty()) {
            return null;
        }
        String timezone = dsl.select(LOCATIONS.TIMEZONE)
                .from(LOCATIONS)
                .where(LOCATIONS.ID.eq(entry.getLocationId()))
                .fetchSingle(LOCATIONS.TIMEZONE);
        ZoneId zone = ZoneId.of(timezone);
        Set<Instant> offeredBefore = new java.util.HashSet<>(dsl.fetch(
                        "select lower(offered_slot) from commerce.waitlist_offers where entry_id = ? "
                                + "and offered_slot is not null",
                        entryId)
                .map(r -> r.get(0, OffsetDateTime.class).toInstant()));
        LocalDate from = spans.getFirst().start().atZone(zone).toLocalDate();
        LocalDate to = spans.getLast().start().atZone(zone).toLocalDate();
        LocalDate today = now.atZone(zone).toLocalDate();
        if (from.isBefore(today)) from = today;
        Availability.Result result = availability.find(
                new Availability.Query(
                        entry.getLocationId(),
                        List.of(new Availability.Item(entry.getServiceVariantId(), List.of(), entry.getStaffId())),
                        from,
                        to,
                        null),
                now);
        return result.slots().stream()
                .filter(s -> !offeredBefore.contains(s.start()))
                .filter(s -> spans.stream()
                        .anyMatch(
                                w -> !s.start().isBefore(w.start()) && s.start().isBefore(w.end())))
                .findFirst()
                .orElse(null);
    }

    /**
     * Whether someone who joined the list earlier is waiting for this time too. The sweep takes entries in turns, not
     * strictly oldest first, and a time can be freed (or another instance's sweep can hold an earlier entry) after the
     * earlier entry's turn; without this check the time would go to the person behind. The earlier entry is offered it
     * at its own turn. Every earlier entry at the location that could want the time is asked, however many there are
     * ahead. Asked after {@code slot} was found, so it sees at least what made that time free.
     */
    private boolean wantedByAnEarlierEntry(WaitlistEntriesRecord entry, Availability.Offer slot, Instant now) {
        UUID staff = slot.items().getFirst().staffId();
        return dsl
                .selectFrom(WAITLIST_ENTRIES)
                .where(
                        WAITLIST_ENTRIES.LOCATION_ID.eq(entry.getLocationId()),
                        WAITLIST_ENTRIES.STATUS.eq("WAITING"),
                        WAITLIST_ENTRIES.SERVICE_VARIANT_ID.isNotNull(),
                        WAITLIST_ENTRIES.CREATED_AT.lt(entry.getCreatedAt()),
                        // Only those who could: the same person or anyone, with a window near the time (a visit that
                        // overlaps it starts less than a day before it).
                        WAITLIST_ENTRIES.STAFF_ID.isNull().or(WAITLIST_ENTRIES.STAFF_ID.eq(staff)),
                        DSL.condition(
                                "{0} && tstzrange({1}::timestamptz, {2}::timestamptz)",
                                WAITLIST_ENTRIES.PREFERRED_WINDOWS,
                                DSL.val(slot.start().minus(Duration.ofDays(1)).atOffset(ZoneOffset.UTC)),
                                DSL.val(slot.end().atOffset(ZoneOffset.UTC))))
                .orderBy(WAITLIST_ENTRIES.CREATED_AT)
                .fetch()
                .stream()
                .map(earlier -> earliestFor(earlier, now))
                .anyMatch(theirs -> theirs != null
                        && theirs.items().getFirst().staffId().equals(staff)
                        && theirs.start().isBefore(slot.end())
                        && slot.start().isBefore(theirs.end()));
    }

    /**
     * The offer for a time held for the entry: the entry is offered, and the person is told (the same message, link and
     * answer whether the sweep found the time or the business chose it). Runs in the caller's transaction, with the
     * entry locked.
     */
    private UUID recordOffer(UUID orgId, UUID entryId, Bookings.Held held, Instant start, Instant end, Instant now) {
        UUID offerId = Ids.newId();
        dsl.execute(
                "insert into commerce.waitlist_offers (id, org_id, entry_id, offered_at, expires_at, offered_slot, "
                        + "hold_id, status) values (?, ?, ?, ?::timestamptz, ?::timestamptz, "
                        + "tstzrange(?::timestamptz, ?::timestamptz, '[)'), ?, 'OPEN')",
                offerId,
                orgId,
                entryId,
                now.atOffset(ZoneOffset.UTC),
                held.expiresAt().atOffset(ZoneOffset.UTC),
                start.atOffset(ZoneOffset.UTC),
                end.atOffset(ZoneOffset.UTC),
                held.holdId());
        dsl.update(WAITLIST_ENTRIES)
                .set(WAITLIST_ENTRIES.STATUS, "OFFERED")
                .set(WAITLIST_ENTRIES.UPDATED_AT, OffsetDateTime.now())
                .where(WAITLIST_ENTRIES.ID.eq(entryId))
                .execute();
        outbox.publish(new DomainEvent(
                "commerce.waitlist_offer",
                offerId,
                "waitlist.offered",
                1,
                orgId,
                Map.of("offerId", offerId, "entryId", entryId)));
        return offerId;
    }

    // --- the front desk offers a time by hand ----------------------------------------------------------------------

    /**
     * The times the front desk can offer an entry, for its service (and the person it asked for, or {@code staffId}):
     * the front desk's rules, so times outside the entry's wishes are listed too (the business decides), but only
     * inside opening hours and the person's working time and never over another booking. Needs {@code
     * calendar.view_all}.
     */
    public DeskTimes deskTimes(
            OrgAccess access, UUID entryId, LocalDate from, LocalDate to, UUID staffId, Instant now) {
        access.require(Calendar.VIEW_ALL);
        return transactions.execute(status -> {
            var entry = deskEntry(access, entryId);
            ZoneId zone = ZoneId.of(dsl.select(LOCATIONS.TIMEZONE)
                    .from(LOCATIONS)
                    .where(LOCATIONS.ID.eq(entry.getLocationId()))
                    .fetchSingle(LOCATIONS.TIMEZONE));
            LocalDate today = now.atZone(zone).toLocalDate();
            LocalDate first = from == null || from.isBefore(today) ? today : from;
            LocalDate last = to == null ? first.plusDays(DESK_DAYS - 1) : to;
            if (last.isBefore(first) || last.isAfter(first.plusDays(DESK_DAYS - 1))) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED, "Ask for 1 to " + DESK_DAYS + " days from today on.");
            }
            UUID who = staffId != null ? staffId : entry.getStaffId();
            List<Availability.Offer> offers = availability.atDesk(
                    new Availability.Query(
                            entry.getLocationId(),
                            List.of(new Availability.Item(entry.getServiceVariantId(), List.of(), who)),
                            first,
                            last,
                            null),
                    now);
            Set<UUID> people = new LinkedHashSet<>();
            offers.forEach(o -> people.add(o.items().getFirst().staffId()));
            Map<UUID, String> names = people.isEmpty()
                    ? Map.of()
                    : dsl.select(STAFF.ID, STAFF.DISPLAY_NAME)
                            .from(STAFF)
                            .where(STAFF.ID.in(people))
                            .fetchMap(STAFF.ID, STAFF.DISPLAY_NAME);
            List<DeskTime> items = offers.stream()
                    .map(o -> {
                        UUID s = o.items().getFirst().staffId();
                        return new DeskTime(o.start(), o.end(), s, names.get(s));
                    })
                    .toList();
            return new DeskTimes(zone.getId(), first, last, items);
        });
    }

    /**
     * The business offers a waiting entry a time by hand (front desk; the caller checked {@code appointments.manage},
     * or {@code appointments.manage_own} for the person's own time). It works exactly like the sweep's offer: the entry
     * row is locked (the sweep skips a locked entry, and an entry the sweep has just offered is refused here), the time
     * is held through the same hold for the waitlist offer time, so a normal booking or another offer of the same time
     * loses at the reservation ledger's exclusion constraints ({@code SLOT_TAKEN}), and the person gets the same
     * message and answers the same way ({@code /v1/me/waitlist/{entryId}/accept}). The time may lie outside the
     * entry's wishes, but it must be free under the front desk's rules (opening hours, the person's working time, the
     * calendar). Audited.
     *
     * @throws ApiException {@code NOT_FOUND} for an entry of another location or business; {@code CONFLICT} with
     *     reason {@value #OFFER_OPEN} while an offer is still open, or {@value #NOT_WAITING} when the entry was booked,
     *     left or ran out; {@code VALIDATION_FAILED} for a time that has started; {@code SLOT_TAKEN} when the time is
     *     not free for that person
     */
    public EntryBody offerByHand(OrgAccess access, UUID entryId, UUID staffId, Instant start, Instant now) {
        UUID orgId = access.orgId();
        return transactions.execute(status -> {
            var entry = dsl.selectFrom(WAITLIST_ENTRIES)
                    .where(WAITLIST_ENTRIES.ID.eq(entryId), WAITLIST_ENTRIES.SERVICE_VARIANT_ID.isNotNull())
                    .forUpdate()
                    .fetchOne();
            if (entry == null || !access.canAccessLocation(entry.getLocationId())) {
                throw new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist entry.");
            }
            String state = entry.getStatus();
            if ("OFFERED".equals(state)) {
                var open = openOffer(entryId);
                if (open != null
                        && open.get(WAITLIST_OFFERS.EXPIRES_AT).toInstant().isAfter(now)) {
                    throw new ApiException(
                            ProblemCode.CONFLICT,
                            "This person has an open offer. Wait for their answer or for it to run out.",
                            Map.of("reason", OFFER_OPEN));
                }
                // The offer ran out and the sweep has not seen it yet: what the sweep would do, now.
                closeOpenOffer(entryId, "EXPIRED");
                state = "WAITING";
            }
            if (!"WAITING".equals(state)) {
                throw new ApiException(
                        ProblemCode.CONFLICT, "This person is not waiting any more.", Map.of("reason", NOT_WAITING));
            }
            if (!start.isAfter(now)) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a time that has not started yet.");
            }
            Bookings.Held held;
            try {
                held = bookings.hold(
                        orgId,
                        entry.getLocationId(),
                        List.of(new Availability.Item(entry.getServiceVariantId(), List.of(), staffId)),
                        null,
                        start,
                        now,
                        timings.waitlistOfferTime(),
                        true);
            } catch (ApiException e) {
                if (e.code() == ProblemCode.SLOT_TAKEN && !e.extensions().containsKey("reason")) {
                    throw new ApiException(
                            ProblemCode.SLOT_TAKEN,
                            "That time is not free for this person: booked, blocked, or outside opening hours or "
                                    + "their working time.");
                }
                throw e;
            }
            UUID offerId = recordOffer(orgId, entryId, held, start, held.plan().end(), now);
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    access.userId(),
                    orgId,
                    "waitlist.offered_by_hand",
                    "waitlist_entry",
                    entryId.toString(),
                    Map.of("status", entry.getStatus()),
                    Map.of(
                            "status", "OFFERED",
                            "offerId", offerId.toString(),
                            "start", start.toString(),
                            "staffId", staffId.toString(),
                            "expiresAt", held.expiresAt().toString()),
                    null));
            return read(List.of(entryId)).getFirst();
        });
    }

    /** A waiting or offered entry at a location the caller can see. */
    private com.beavent.db.commerce.tables.records.WaitlistEntriesRecord deskEntry(OrgAccess access, UUID entryId) {
        var entry = dsl.selectFrom(WAITLIST_ENTRIES)
                .where(
                        WAITLIST_ENTRIES.ID.eq(entryId),
                        WAITLIST_ENTRIES.SERVICE_VARIANT_ID.isNotNull(),
                        WAITLIST_ENTRIES.STATUS.in(ACTIVE))
                .fetchOne();
        if (entry == null || !access.canAccessLocation(entry.getLocationId())) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such waitlist entry.");
        }
        return entry;
    }
}
