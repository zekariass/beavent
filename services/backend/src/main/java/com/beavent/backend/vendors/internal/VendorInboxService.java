package com.beavent.backend.vendors.internal;

import static com.beavent.db.vendors.Tables.BOOKINGS;
import static com.beavent.db.vendors.Tables.LEADS;
import static com.beavent.db.vendors.Tables.PACKAGES;
import static com.beavent.db.vendors.Tables.QUOTES;
import static com.beavent.db.vendors.Tables.QUOTE_REQUESTS;

import com.beavent.backend.commerce.Orders;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Cursors;
import com.beavent.backend.platform.DomainEvent;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.Outbox;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RequestContext;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.vendors.internal.VendorBodies.Lead;
import com.beavent.backend.vendors.internal.VendorBodies.LeadCounts;
import com.beavent.backend.vendors.internal.VendorBodies.LeadPage;
import com.beavent.backend.vendors.internal.VendorBodies.Money;
import com.beavent.backend.vendors.internal.VendorBodies.PageInfo;
import com.beavent.backend.vendors.internal.VendorBodies.Preview;
import com.beavent.backend.vendors.internal.VendorBodies.Quote;
import com.beavent.backend.vendors.internal.VendorBodies.QuoteInput;
import com.beavent.db.vendors.tables.records.LeadsRecord;
import com.beavent.db.vendors.tables.records.ProfilesRecord;
import com.beavent.db.vendors.tables.records.QuoteRequestsRecord;
import com.beavent.db.vendors.tables.records.QuotesRecord;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The vendor's inbox (docs/11 §2): requests by state, a request in detail, the figures of a quote before it is sent,
 * sending it and declining. Written with the system role for the organization the caller works for.
 */
@Component
public class VendorInboxService {

    private final DSLContext system;
    private final TransactionTemplate systemTx;
    private final TransactionTemplate transactions;
    private final Orders orders;
    private final VendorReads reads;
    private final VendorSetupService setup;
    private final VendorDirectoryService directory;
    private final VendorBookingService bookings;
    private final VendorProperties props;
    private final Outbox outbox;
    private final Audit audit;

    VendorInboxService(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate systemTx,
            TransactionTemplate transactions,
            Orders orders,
            VendorReads reads,
            VendorSetupService setup,
            VendorDirectoryService directory,
            VendorBookingService bookings,
            VendorProperties props,
            Outbox outbox,
            Audit audit) {
        this.system = system;
        this.systemTx = systemTx;
        this.transactions = transactions;
        this.orders = orders;
        this.reads = reads;
        this.setup = setup;
        this.directory = directory;
        this.bookings = bookings;
        this.props = props;
        this.outbox = outbox;
        this.audit = audit;
    }

    // --- reading ---------------------------------------------------------------------------------------------------

    public LeadPage list(UUID orgId, String state, String cursor, int limit, Instant now) {
        String s = state == null ? "NEW" : state;
        List<String> statuses = switch (s) {
            case "NEW" -> List.of("NEW");
            case "QUOTED" -> List.of("QUOTED");
            case "WON" -> List.of("WON");
            case "LOST" -> List.of("LOST", "DECLINED");
            default -> throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown state.");
        };
        int offset = QuoteRequestService.offset(cursor);
        List<LeadsRecord> rows = system.selectFrom(LEADS)
                .where(LEADS.ORG_ID.eq(orgId), LEADS.STATUS.in(statuses))
                .orderBy(LEADS.CREATED_AT.desc(), LEADS.ID.desc())
                .offset(offset)
                .limit(limit + 1)
                .fetch();
        boolean more = rows.size() > limit;
        List<Lead> items = new ArrayList<>();
        for (LeadsRecord l : more ? rows.subList(0, limit) : rows) items.add(lead(l, now));
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (Record r : system.resultQuery(
                        "SELECT status, count(*)::int FROM vendors.leads WHERE org_id = ? GROUP BY status", orgId)
                .fetch()) {
            counts.put(r.get(0, String.class), r.get(1, Integer.class));
        }
        return new LeadPage(
                items,
                new LeadCounts(
                        counts.getOrDefault("NEW", 0),
                        counts.getOrDefault("QUOTED", 0),
                        counts.getOrDefault("WON", 0),
                        counts.getOrDefault("LOST", 0) + counts.getOrDefault("DECLINED", 0)),
                new PageInfo(more ? Cursors.encode(String.valueOf(offset + limit)) : null));
    }

    private LeadsRecord own(UUID orgId, UUID leadId) {
        LeadsRecord l = system.selectFrom(LEADS)
                .where(LEADS.ID.eq(leadId), LEADS.ORG_ID.eq(orgId))
                .fetchOne();
        if (l == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such request.");
        return l;
    }

    public Lead detail(UUID orgId, UUID leadId, Instant now) {
        own(orgId, leadId);
        system.update(LEADS)
                .set(LEADS.SEEN_AT, now.atOffset(ZoneOffset.UTC))
                .where(LEADS.ID.eq(leadId), LEADS.SEEN_AT.isNull())
                .execute();
        return lead(own(orgId, leadId), now);
    }

    private Lead lead(LeadsRecord l, Instant now) {
        QuoteRequestsRecord r = system.selectFrom(QUOTE_REQUESTS)
                .where(QUOTE_REQUESTS.ID.eq(l.getRequestId()))
                .fetchSingle();
        String area = r.getAdminAreaId() == null
                ? null
                : system.resultQuery("SELECT name FROM ref.administrative_areas WHERE id = ?", r.getAdminAreaId())
                        .fetchOne(0, String.class);
        QuotesRecord quote = system.selectFrom(QUOTES)
                .where(QUOTES.LEAD_ID.eq(l.getId()))
                .orderBy(QUOTES.CREATED_AT.desc(), QUOTES.ID.desc())
                .limit(1)
                .fetchOne();
        var booking = system.selectFrom(BOOKINGS)
                .where(BOOKINGS.LEAD_ID.eq(l.getId()))
                .orderBy(BOOKINGS.CREATED_AT.desc(), BOOKINGS.ID.desc())
                .limit(1)
                .fetchOne();
        int others = system.fetchCount(LEADS, LEADS.REQUEST_ID.eq(l.getRequestId()), LEADS.ID.ne(l.getId()));
        Instant created = VendorReads.instant(l.getCreatedAt());
        String c = r.getCurrencyCode().trim();
        return new Lead(
                l.getId(),
                l.getRequestId(),
                l.getStatus(),
                l.getLostReason(),
                l.getDeclineReason(),
                reads.category(r.getCategoryId()),
                r.getEventType(),
                r.getEventOn(),
                r.getTimezone(),
                r.getGuests(),
                r.getPlace(),
                area,
                Money.of(r.getBudgetMinor(), c),
                r.getNotes(),
                reads.givenName(l.getCustomerUserId()),
                created,
                created.plus(props.replyWithin()),
                l.getSeenAt() != null,
                others,
                quote == null ? null : reads.quote(quote, true),
                booking == null ? null : bookings.view(booking, true, now));
    }

    // --- quoting ---------------------------------------------------------------------------------------------------

    /** The figures of a quote, priced by the same code that will place the order. */
    private record Terms(
            UUID packageId,
            String description,
            String pricing,
            long unitMinor,
            int quantity,
            long totalMinor,
            int depositPercent,
            long depositMinor,
            long balanceMinor,
            long feeMinor,
            String currency,
            LocalDate balanceDueOn,
            LocalDate freeCancelOn,
            Instant validUntil) {}

    private Terms terms(UUID orgId, UUID actor, LeadsRecord lead, QuoteInput in, Instant now) {
        ProfilesRecord profile = setup.requireProfile(orgId);
        QuoteRequestsRecord r = system.selectFrom(QUOTE_REQUESTS)
                .where(QUOTE_REQUESTS.ID.eq(lead.getRequestId()))
                .fetchSingle();
        if (!List.of("PER_GUEST", "FIXED").contains(in.pricing())) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say how the quote is priced.");
        }
        if (in.pricing().equals("FIXED") && in.quantity() != 1) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "A fixed price is for one event (quantity 1).");
        }
        if (in.packageId() != null
                && !system.fetchExists(PACKAGES, PACKAGES.ID.eq(in.packageId()), PACKAGES.ORG_ID.eq(orgId))) {
            throw new ApiException(ProblemCode.NOT_FOUND, "There is no such package.");
        }
        String description = in.description() == null ? "" : in.description().strip();
        if (description.isEmpty()) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Say what the quote is for.");
        }
        int percent = in.depositPercent() == null ? profile.getDepositPercent() : in.depositPercent();
        if (percent < props.minDepositPercent() || percent > 100) {
            throw new ApiException(
                    ProblemCode.VALIDATION_FAILED,
                    "The deposit is between " + props.minDepositPercent() + " % and 100 % of the price.");
        }
        String currency = setup.currencyOf(profile.getLocationId());
        if (!currency.equals(r.getCurrencyCode().trim())) {
            throw new ApiException(ProblemCode.CONFLICT, "This request is in another currency.");
        }
        Orders.Quote priced = RequestContext.forOrganization(actor, orgId)
                .call(() -> transactions.execute(tx -> orders.quote(
                        orgId,
                        new Orders.Basket(
                                profile.getLocationId(),
                                null,
                                lead.getCustomerUserId(),
                                "MARKETPLACE_APP",
                                currency,
                                List.of(new Orders.LineInput(
                                        "VENDOR_SERVICE",
                                        null,
                                        null,
                                        null,
                                        null,
                                        description,
                                        in.quantity(),
                                        in.unitPriceMinor())),
                                null,
                                VendorReads.startOf(r.getEventOn(), r.getTimezone()),
                                now))));
        long total = priced.totalMinor();
        // Half up, never zero; the rest is what is left (deposit + rest = total, always).
        long deposit = Math.max(1, Math.min(total, (total * percent + 50) / 100));
        Duration validity = in.validDays() == null ? props.quoteValidity() : Duration.ofDays(in.validDays());
        Instant eventStarts = VendorReads.startOf(r.getEventOn(), r.getTimezone());
        Instant validUntil = now.plus(validity).isBefore(eventStarts) ? now.plus(validity) : eventStarts;
        if (!validUntil.isAfter(now)) {
            throw new ApiException(ProblemCode.CONFLICT, "The event day has come; it is too late to send a quote.");
        }
        return new Terms(
                in.packageId(),
                description,
                in.pricing(),
                in.unitPriceMinor(),
                in.quantity(),
                total,
                percent,
                deposit,
                total - deposit,
                priced.sellerFeesMinor(),
                currency,
                r.getEventOn().minusDays(profile.getBalanceDueDays()),
                r.getEventOn().minusDays(profile.getFreeCancelDays()),
                validUntil);
    }

    public Preview preview(UUID orgId, UUID actor, UUID leadId, QuoteInput in, Instant now) {
        Terms t = terms(orgId, actor, own(orgId, leadId), in, now);
        String c = t.currency();
        return new Preview(
                new Money(t.totalMinor(), c),
                new Money(t.depositMinor(), c),
                new Money(t.balanceMinor(), c),
                new Money(t.feeMinor(), c),
                new Money(t.totalMinor() - t.feeMinor(), c),
                t.depositPercent(),
                t.balanceDueOn(),
                t.freeCancelOn(),
                t.validUntil());
    }

    public Quote send(UUID orgId, UUID actor, UUID leadId, QuoteInput in, Instant now) {
        LeadsRecord found = own(orgId, leadId);
        Terms t = terms(orgId, actor, found, in, now);
        UUID quoteId = Ids.newId();
        systemTx.executeWithoutResult(tx -> {
            LeadsRecord lead = system.selectFrom(LEADS)
                    .where(LEADS.ID.eq(leadId))
                    .forUpdate()
                    .fetchSingle();
            QuoteRequestsRecord r = system.selectFrom(QUOTE_REQUESTS)
                    .where(QUOTE_REQUESTS.ID.eq(lead.getRequestId()))
                    .fetchSingle();
            if (!List.of("NEW", "QUOTED").contains(lead.getStatus())
                    || !List.of("OPEN", "ACCEPTING").contains(r.getStatus())) {
                throw new ApiException(ProblemCode.CONFLICT, "This request is no longer open.");
            }
            // Shared hold on the profile: a quote and a suspension by staff happen one after the other.
            boolean suspended = system.resultQuery(
                            "SELECT suspended_at IS NOT NULL FROM vendors.profiles WHERE org_id = ? FOR SHARE", orgId)
                    .fetchOne(0, Boolean.class);
            if (suspended) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "Beavent has suspended your listing; you can send quotes again once it is lifted.");
            }
            if (system.fetchExists(BOOKINGS, BOOKINGS.LEAD_ID.eq(leadId), BOOKINGS.STATUS.eq("HELD"))) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "The customer is paying the deposit of your quote; it cannot change now.");
            }
            if (!directory.dayOpen(orgId, r.getEventOn())) {
                throw new ApiException(ProblemCode.CONFLICT, "You are closed or fully booked on that day.");
            }
            OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
            system.update(QUOTES)
                    .set(QUOTES.STATUS, "SUPERSEDED")
                    .where(QUOTES.LEAD_ID.eq(leadId), QUOTES.STATUS.eq("SENT"))
                    .execute();
            system.insertInto(QUOTES)
                    .set(QUOTES.ID, quoteId)
                    .set(QUOTES.ORG_ID, orgId)
                    .set(QUOTES.LEAD_ID, leadId)
                    .set(QUOTES.REQUEST_ID, lead.getRequestId())
                    .set(QUOTES.CUSTOMER_USER_ID, lead.getCustomerUserId())
                    .set(QUOTES.PACKAGE_ID, t.packageId())
                    .set(QUOTES.DESCRIPTION, t.description())
                    .set(QUOTES.PRICING, t.pricing())
                    .set(QUOTES.UNIT_PRICE_MINOR, t.unitMinor())
                    .set(QUOTES.QUANTITY, t.quantity())
                    .set(QUOTES.TOTAL_MINOR, t.totalMinor())
                    .set(QUOTES.DEPOSIT_PERCENT, (short) t.depositPercent())
                    .set(QUOTES.DEPOSIT_MINOR, t.depositMinor())
                    .set(QUOTES.BALANCE_MINOR, t.balanceMinor())
                    .set(QUOTES.FEE_MINOR, t.feeMinor())
                    .set(QUOTES.CURRENCY_CODE, t.currency())
                    .set(QUOTES.BALANCE_DUE_ON, t.balanceDueOn())
                    .set(QUOTES.FREE_CANCEL_ON, t.freeCancelOn())
                    .set(QUOTES.VALID_UNTIL, t.validUntil().atOffset(ZoneOffset.UTC))
                    .set(
                            QUOTES.NOTE,
                            in.note() == null || in.note().isBlank()
                                    ? null
                                    : in.note().strip())
                    .set(QUOTES.SENT_BY, actor)
                    .execute();
            system.update(LEADS)
                    .set(LEADS.STATUS, "QUOTED")
                    .set(LEADS.QUOTED_AT, org.jooq.impl.DSL.coalesce(LEADS.QUOTED_AT, org.jooq.impl.DSL.val(at)))
                    .set(LEADS.SEEN_AT, org.jooq.impl.DSL.coalesce(LEADS.SEEN_AT, org.jooq.impl.DSL.val(at)))
                    .where(LEADS.ID.eq(leadId))
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    actor,
                    orgId,
                    "vendor_quote.sent",
                    "vendors.quote",
                    quoteId.toString(),
                    null,
                    Map.of(
                            "totalMinor", t.totalMinor(),
                            "depositMinor", t.depositMinor(),
                            "currency", t.currency(),
                            "leadId", leadId.toString()),
                    null));
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("quoteId", quoteId.toString());
            payload.put("leadId", leadId.toString());
            payload.put("requestId", lead.getRequestId().toString());
            payload.put("customerUserId", lead.getCustomerUserId().toString());
            payload.put("vendorName", reads.vendorName(orgId));
            payload.put("totalMinor", t.totalMinor());
            payload.put("currency", t.currency());
            payload.put("eventOn", r.getEventOn().toString());
            payload.put("timezone", r.getTimezone());
            outbox.publish(new DomainEvent("vendors.quote", quoteId, "vendor_quote.sent", 1, orgId, payload));
        });
        return reads.quote(
                system.selectFrom(QUOTES).where(QUOTES.ID.eq(quoteId)).fetchSingle(), true);
    }

    public void decline(UUID orgId, UUID actor, UUID leadId, String reason, Instant now) {
        own(orgId, leadId);
        systemTx.executeWithoutResult(tx -> {
            LeadsRecord lead = system.selectFrom(LEADS)
                    .where(LEADS.ID.eq(leadId))
                    .forUpdate()
                    .fetchSingle();
            if (lead.getStatus().equals("DECLINED")) return;
            if (!List.of("NEW", "QUOTED").contains(lead.getStatus())) {
                throw new ApiException(ProblemCode.CONFLICT, "This request is no longer open.");
            }
            if (system.fetchExists(BOOKINGS, BOOKINGS.LEAD_ID.eq(leadId), BOOKINGS.STATUS.eq("HELD"))) {
                throw new ApiException(
                        ProblemCode.CONFLICT,
                        "The customer is paying the deposit of your quote; it cannot change now.");
            }
            system.update(QUOTES)
                    .set(QUOTES.STATUS, "WITHDRAWN")
                    .where(QUOTES.LEAD_ID.eq(leadId), QUOTES.STATUS.eq("SENT"))
                    .execute();
            system.update(LEADS)
                    .set(LEADS.STATUS, "DECLINED")
                    .set(LEADS.DECLINE_REASON, reason == null || reason.isBlank() ? null : reason.strip())
                    .set(LEADS.DECIDED_AT, now.atOffset(ZoneOffset.UTC))
                    .where(LEADS.ID.eq(leadId))
                    .execute();
            outbox.publish(new DomainEvent(
                    "vendors.lead",
                    leadId,
                    "vendor_lead.declined",
                    1,
                    orgId,
                    Map.of(
                            "leadId", leadId.toString(),
                            "requestId", lead.getRequestId().toString(),
                            "customerUserId", lead.getCustomerUserId().toString(),
                            "vendorName", reads.vendorName(orgId))));
        });
    }
}
