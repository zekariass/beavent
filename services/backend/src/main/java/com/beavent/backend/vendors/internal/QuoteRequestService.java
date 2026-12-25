package com.beavent.backend.vendors.internal;

import static com.beavent.db.vendors.Tables.BOOKINGS;
import static com.beavent.db.vendors.Tables.LEADS;
import static com.beavent.db.vendors.Tables.QUOTES;
import static com.beavent.db.vendors.Tables.QUOTE_REQUESTS;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.internal.VendorBodies.Category;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.PageInfo;
import com.beavent.backend.vendors.internal.VendorBodies.Request;
import com.beavent.backend.vendors.internal.VendorBodies.RequestInput;
import com.beavent.backend.vendors.internal.VendorBodies.RequestPage;
import com.beavent.backend.vendors.internal.VendorBodies.RequestRow;
import com.beavent.backend.vendors.internal.VendorBodies.RequestVendor;
import com.beavent.db.vendors.tables.records.QuoteRequestsRecord;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The customer's quote requests (docs/11 §2): asking up to N vendors of one category, adding more, reading the answers
 * and withdrawing. A request spans several vendors, so it is written with the system role and found by its owner.
 */
@Component
public class QuoteRequestService {

    static final List<String> EVENT_TYPES = List.of("WEDDING", "GRADUATION", "BIRTHDAY", "COMPANY", "OTHER");

    private final DSLContext system;
    private final TransactionTemplate systemTx;
    private final VendorReads reads;
    private final VendorProperties props;
    private final VendorBookingService bookings;
    private final Outbox outbox;

    QuoteRequestService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTx,
            VendorReads reads,
            VendorProperties props,
            VendorBookingService bookings,
            Outbox outbox) {
        this.system = system;
        this.systemTx = systemTx;
        this.reads = reads;
        this.props = props;
        this.bookings = bookings;
        this.outbox = outbox;
    }

    /** A vendor a request can go to: where it works from and what it sells in. */
    private record Target(UUID orgId, String name, String timezone, String currency, UUID marketId) {}

    private Target target(UUID vendorId, Category category, int guests) {
        Record r = system.resultQuery(
                        """
                        SELECT o.id, o.display_name, l.timezone, l.currency_code, o.home_market_id, p.min_guests,
                               p.max_guests
                          FROM vendors.profiles p
                          JOIN tenant.organizations o ON o.id = p.org_id
                          JOIN tenant.locations l ON l.id = p.location_id
                         WHERE o.id = ?::uuid AND\s"""
                                + VendorDirectoryService.VISIBLE
                                + " AND EXISTS (SELECT 1 FROM vendors.profile_categories pc"
                                + " WHERE pc.org_id = p.org_id AND pc.category_id = ?::uuid)",
                        vendorId,
                        category.id())
                .fetchOne();
        if (r == null) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "One of the vendors cannot be asked for this kind of service right now.");
        }
        Integer min = r.get("min_guests", Integer.class);
        Integer max = r.get("max_guests", Integer.class);
        String name = r.get("display_name", String.class);
        if ((min != null && guests < min) || (max != null && guests > max)) {
            throw new ApiException(ProblemCode.CONFLICT, name + " does not take events of " + guests + " guests.");
        }
        return new Target(
                vendorId,
                name,
                r.get("timezone", String.class),
                r.get("currency_code", String.class).trim(),
                r.get("home_market_id", UUID.class));
    }

    public Request create(UUID userId, RequestInput in, Instant now) {
        Category category = reads.vendorCategory(in.categoryCode());
        if (!EVENT_TYPES.contains(in.eventType())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say what kind of event it is.");
        }
        List<UUID> ids = List.copyOf(new LinkedHashSet<>(in.vendorIds()));
        if (ids.size() > props.maxVendorsPerRequest()) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED, "Ask at most " + props.maxVendorsPerRequest() + " vendors at once.");
        }
        if (in.place() == null || in.place().isBlank()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say where the event is.");
        }
        List<Target> targets = new ArrayList<>();
        for (UUID id : ids) targets.add(target(id, category, in.guests()));
        Target first = targets.getFirst();
        if (targets.stream()
                .anyMatch(t ->
                        !t.currency().equals(first.currency()) || !t.timezone().equals(first.timezone()))) {
            throw new ApiException(ProblemCode.CONFLICT, "Ask vendors of one country at a time.");
        }
        if (in.eventOn().isBefore(VendorReads.today(first.timezone(), now))) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "The day of the event has passed.");
        }
        UUID requestId = Ids.newId();
        systemTx.executeWithoutResult(tx -> {
            stillAskable(targets.stream().map(Target::orgId).toList());
            system.insertInto(QUOTE_REQUESTS)
                    .set(QUOTE_REQUESTS.ID, requestId)
                    .set(QUOTE_REQUESTS.USER_ID, userId)
                    .set(QUOTE_REQUESTS.MARKET_ID, first.marketId())
                    .set(QUOTE_REQUESTS.CATEGORY_ID, category.id())
                    .set(QUOTE_REQUESTS.EVENT_TYPE, in.eventType())
                    .set(QUOTE_REQUESTS.EVENT_ON, in.eventOn())
                    .set(QUOTE_REQUESTS.TIMEZONE, first.timezone())
                    .set(QUOTE_REQUESTS.GUESTS, in.guests())
                    .set(QUOTE_REQUESTS.PLACE, in.place().strip())
                    .set(QUOTE_REQUESTS.ADMIN_AREA_ID, in.areaId())
                    .set(QUOTE_REQUESTS.BUDGET_MINOR, in.budgetMinor())
                    .set(QUOTE_REQUESTS.CURRENCY_CODE, first.currency())
                    .set(
                            QUOTE_REQUESTS.NOTES,
                            in.notes() == null || in.notes().isBlank()
                                    ? null
                                    : in.notes().strip())
                    .execute();
            for (Target t : targets)
                addLead(requestId, userId, t, category, in.eventOn().toString(), in.guests());
        });
        return detail(userId, requestId, now);
    }

    /**
     * Holds the vendors' profiles (shared) while their leads are written and refuses one that staff suspended since it
     * was checked: a request to a vendor and the vendor's suspension happen one after the other, never across.
     */
    private void stillAskable(List<UUID> orgIds) {
        if (orgIds.isEmpty()) return;
        int askable = system.resultQuery(
                        "SELECT org_id FROM vendors.profiles WHERE org_id = ANY(?::uuid[]) AND suspended_at IS NULL"
                                + " ORDER BY org_id FOR SHARE",
                        (Object) orgIds.toArray(UUID[]::new))
                .fetch()
                .size();
        if (askable < orgIds.size()) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "One of the vendors cannot be asked for this kind of service right now.");
        }
    }

    private void addLead(UUID requestId, UUID userId, Target t, Category category, String eventOn, int guests) {
        UUID leadId = Ids.newId();
        system.insertInto(LEADS)
                .set(LEADS.ID, leadId)
                .set(LEADS.ORG_ID, t.orgId())
                .set(LEADS.REQUEST_ID, requestId)
                .set(LEADS.CUSTOMER_USER_ID, userId)
                .execute();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("leadId", leadId.toString());
        payload.put("requestId", requestId.toString());
        payload.put("vendorName", t.name());
        payload.put("category", category.name());
        payload.put("eventOn", eventOn);
        payload.put("timezone", t.timezone());
        payload.put("guests", guests);
        outbox.publish(new DomainEvent("vendors.lead", leadId, "vendor_lead.created", 1, t.orgId(), payload));
    }

    public Request addVendors(UUID userId, UUID requestId, List<UUID> vendorIds, Instant now) {
        QuoteRequestsRecord r = own(userId, requestId);
        Category category = reads.category(r.getCategoryId());
        List<Target> targets = new ArrayList<>();
        for (UUID id : new LinkedHashSet<>(vendorIds)) targets.add(target(id, category, r.getGuests()));
        systemTx.executeWithoutResult(tx -> {
            QuoteRequestsRecord locked = system.selectFrom(QUOTE_REQUESTS)
                    .where(QUOTE_REQUESTS.ID.eq(requestId))
                    .forUpdate()
                    .fetchSingle();
            if (!locked.getStatus().equals("OPEN") && !locked.getStatus().equals("ACCEPTING")) {
                throw new ApiException(ProblemCode.CONFLICT, "This request is closed.");
            }
            List<UUID> asked = system.select(LEADS.ORG_ID)
                    .from(LEADS)
                    .where(LEADS.REQUEST_ID.eq(requestId))
                    .fetch(LEADS.ORG_ID);
            List<Target> fresh =
                    targets.stream().filter(t -> !asked.contains(t.orgId())).toList();
            stillAskable(fresh.stream().map(Target::orgId).toList());
            if (asked.size() + fresh.size() > props.maxVendorsPerRequest()) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "A request goes to at most " + props.maxVendorsPerRequest() + " vendors.");
            }
            for (Target t : fresh) {
                if (!t.currency().equals(locked.getCurrencyCode().trim())
                        || !t.timezone().equals(locked.getTimezone())) {
                    throw new ApiException(ProblemCode.CONFLICT, "Ask vendors of one country at a time.");
                }
                addLead(requestId, userId, t, category, locked.getEventOn().toString(), locked.getGuests());
            }
        });
        return detail(userId, requestId, now);
    }

    public Request withdraw(UUID userId, UUID requestId, Instant now) {
        own(userId, requestId);
        systemTx.executeWithoutResult(tx -> {
            QuoteRequestsRecord r = system.selectFrom(QUOTE_REQUESTS)
                    .where(QUOTE_REQUESTS.ID.eq(requestId))
                    .forUpdate()
                    .fetchSingle();
            if (r.getStatus().equals("WITHDRAWN")) return;
            if (!r.getStatus().equals("OPEN")) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        r.getStatus().equals("EXPIRED")
                                ? "This request has already closed."
                                : "A quote was accepted; cancel the booking instead.");
            }
            OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
            system.update(QUOTE_REQUESTS)
                    .set(QUOTE_REQUESTS.STATUS, "WITHDRAWN")
                    .set(QUOTE_REQUESTS.WITHDRAWN_AT, at)
                    .where(QUOTE_REQUESTS.ID.eq(requestId))
                    .execute();
            var told = system.update(LEADS)
                    .set(LEADS.STATUS, "LOST")
                    .set(LEADS.LOST_REASON, "WITHDRAWN")
                    .set(LEADS.DECIDED_AT, at)
                    .where(LEADS.REQUEST_ID.eq(requestId), LEADS.STATUS.in("NEW", "QUOTED"))
                    .returning(LEADS.ID, LEADS.ORG_ID)
                    .fetch();
            system.update(QUOTES)
                    .set(QUOTES.STATUS, "CLOSED")
                    .where(QUOTES.REQUEST_ID.eq(requestId), QUOTES.STATUS.eq("SENT"))
                    .execute();
            for (var lead : told) {
                UUID org = lead.getOrgId();
                outbox.publish(new DomainEvent(
                        "vendors.lead",
                        lead.getId(),
                        "vendor_request.withdrawn",
                        1,
                        org,
                        Map.of(
                                "leadId", lead.getId().toString(),
                                "requestId", requestId.toString(),
                                "eventOn", r.getEventOn().toString(),
                                "timezone", r.getTimezone(),
                                "vendorName", reads.vendorName(org))));
            }
        });
        return detail(userId, requestId, now);
    }

    private QuoteRequestsRecord own(UUID userId, UUID requestId) {
        QuoteRequestsRecord r = system.selectFrom(QUOTE_REQUESTS)
                .where(QUOTE_REQUESTS.ID.eq(requestId), QUOTE_REQUESTS.USER_ID.eq(userId))
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such request.");
        return r;
    }

    public Request detail(UUID userId, UUID requestId, Instant now) {
        QuoteRequestsRecord r = own(userId, requestId);
        List<RequestVendor> vendors = new ArrayList<>();
        for (var lead : system.selectFrom(LEADS)
                .where(LEADS.REQUEST_ID.eq(requestId))
                .orderBy(LEADS.CREATED_AT, LEADS.ID)
                .fetch()) {
            var org = system.resultQuery(
                            "SELECT display_name, slug::text, logo_file_id FROM tenant.organizations WHERE id = ?",
                            lead.getOrgId())
                    .fetchOne();
            var quote = system.selectFrom(QUOTES)
                    .where(QUOTES.LEAD_ID.eq(lead.getId()))
                    .and(QUOTES.STATUS.ne("WITHDRAWN"))
                    .orderBy(QUOTES.CREATED_AT.desc(), QUOTES.ID.desc())
                    .limit(1)
                    .fetchOne();
            vendors.add(new RequestVendor(
                    lead.getId(),
                    lead.getOrgId(),
                    org.get(0, String.class),
                    org.get(1, String.class),
                    reads.image(org.get(2, UUID.class)),
                    lead.getStatus(),
                    lead.getLostReason(),
                    quote == null ? null : reads.quote(quote, false)));
        }
        var booking = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.REQUEST_ID.eq(requestId))
                .orderBy(BOOKINGS.CREATED_AT.desc(), BOOKINGS.ID.desc())
                .limit(1)
                .fetchOne();
        String c = r.getCurrencyCode().trim();
        return new Request(
                r.getId(),
                reads.category(r.getCategoryId()),
                r.getEventType(),
                r.getEventOn(),
                r.getTimezone(),
                r.getGuests(),
                r.getPlace(),
                r.getAdminAreaId(),
                Money.of(r.getBudgetMinor(), c),
                r.getNotes(),
                c,
                r.getStatus(),
                VendorReads.instant(r.getCreatedAt()),
                vendors,
                booking == null ? null : bookings.view(booking, false, now));
    }

    public RequestPage list(UUID userId, String cursor, int limit) {
        int offset = offset(cursor);
        List<Record> rows = system.resultQuery("""
                        SELECT r.id, r.category_id, r.event_type, r.event_on, r.guests, r.status, r.created_at,
                               (SELECT count(*)::int FROM vendors.leads l WHERE l.request_id = r.id) AS vendors,
                               (SELECT count(*)::int FROM vendors.quotes q WHERE q.request_id = r.id
                                  AND q.status = 'SENT' AND q.valid_until > now()) AS quotes
                          FROM vendors.quote_requests r
                         WHERE r.user_id = ?
                         ORDER BY r.created_at DESC, r.id DESC OFFSET ? LIMIT ?
                        """, userId, offset, limit + 1).fetch();
        boolean more = rows.size() > limit;
        List<RequestRow> items = new ArrayList<>();
        for (Record row : more ? rows.subList(0, limit) : rows) {
            items.add(new RequestRow(
                    row.get("id", UUID.class),
                    reads.category(row.get("category_id", UUID.class)),
                    row.get("event_type", String.class),
                    row.get("event_on", java.time.LocalDate.class),
                    row.get("guests", Integer.class),
                    row.get("status", String.class),
                    row.get("vendors", Integer.class),
                    row.get("quotes", Integer.class),
                    row.get("created_at", OffsetDateTime.class).toInstant()));
        }
        return new RequestPage(items, new PageInfo(more ? Cursors.encode(String.valueOf(offset + limit)) : null));
    }

    static int offset(String cursor) {
        if (cursor == null) return 0;
        try {
            int o = Integer.parseInt(Cursors.decode(cursor, 1).getFirst());
            if (o < 0) throw new NumberFormatException();
            return o;
        } catch (NumberFormatException e) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Invalid cursor.");
        }
    }
}
