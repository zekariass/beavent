package com.beavent.backend.privacy.internal;

import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;

/**
 * What stops an account from being deleted: something still open between the person and a business, an organizer,
 * a vendor or Beavent, that deleting the account would break (docs/security/data-protection.md §3). A deletion is
 * refused while any of these is there, and postponed when one appears during the grace period. Each kind is one rule
 * the apps explain in the person's language; the list is open (new kinds may be added, x-extensible-enum).
 *
 * <p>The person's side of a booking is either the account that made it or a business's client card linked to the
 * account ({@code crm.customers.user_id}).
 */
@Component
class OpenObligations {

    /** One reason, how many items it covers, until when (the last one's end, when known), and names to show. */
    record Blocker(Kind kind, int count, Instant until, List<String> names) {}

    enum Kind {
        /** A booking (appointment) that has not happened yet and is not cancelled: attend it or cancel it first. */
        UPCOMING_BOOKING,
        /** A valid ticket (held, or bought for others) for an event date that has not ended or was postponed. */
        UPCOMING_TICKET,
        /** A refund asked for or under way, or a refund request a business has not answered. */
        UNSETTLED_REFUND,
        /** An event-vendor booking that is held or confirmed and not yet completed. */
        OPEN_VENDOR_BOOKING,
        /** A gift card the person holds that still has money on it. */
        GIFT_CARD_BALANCE,
        /** Credit the person has with a business (account balance). */
        ACCOUNT_CREDIT,
        /** The person is the only owner of a business or organizer account that is not closed. */
        SOLE_OWNER,
        /** The person has a Beavent staff role (staff accounts are closed by the staff administrators). */
        STAFF_ROLE
    }

    /** The person's client cards at every business. */
    private static final String MY_CARDS = "(SELECT c.id FROM crm.customers c WHERE c.user_id = ?)";

    private final DSLContext system;

    OpenObligations(@SystemDb DSLContext system) {
        this.system = system;
    }

    /** Everything open now, in a stable order; empty when the account can be deleted. */
    List<Blocker> of(UUID userId) {
        List<Blocker> out = new ArrayList<>();
        count(out, Kind.UPCOMING_BOOKING, """
                SELECT count(*)::int AS n, max(a.ends_at) AS until FROM scheduling.appointments a
                 WHERE (a.booked_by_user_id = ? OR a.customer_id IN %s)
                   AND a.status IN ('PENDING_PAYMENT','REQUESTED','CONFIRMED','ARRIVED','IN_PROGRESS')
                   AND a.ends_at > now()
                """.formatted(MY_CARDS), userId, userId);
        count(out, Kind.UPCOMING_TICKET, """
                SELECT count(*)::int AS n, max(oc.ends_at) AS until FROM events.tickets t
                  JOIN events.occurrences oc ON oc.id = t.occurrence_id AND oc.org_id = t.org_id
                  LEFT JOIN commerce.orders o ON o.id = t.order_id AND o.org_id = t.org_id
                 WHERE (t.holder_user_id = ? OR o.buyer_user_id = ?)
                   AND t.status = 'VALID'
                   AND oc.status NOT IN ('COMPLETED','CANCELLED')
                   AND (oc.ends_at > now() OR oc.status = 'POSTPONED')
                """, userId, userId);
        count(out, Kind.UNSETTLED_REFUND, """
                SELECT (SELECT count(*) FROM payments.refunds r
                          LEFT JOIN commerce.orders o ON o.id = r.order_id AND o.org_id = r.org_id
                         WHERE (r.requester_user_id = ? OR o.buyer_user_id = ?)
                           AND r.status IN ('REQUESTED','APPROVED','PROCESSING'))
                     + (SELECT count(*) FROM commerce.refund_requests q
                         WHERE q.requested_by_user_id = ? AND q.status = 'PENDING') AS n,
                       NULL::timestamptz AS until
                """, userId, userId, userId);
        count(out, Kind.OPEN_VENDOR_BOOKING, """
                SELECT count(*)::int AS n, max(b.event_on)::timestamptz AS until FROM vendors.bookings b
                 WHERE b.customer_user_id = ? AND b.status IN ('HELD','CONFIRMED')
                """, userId);
        count(out, Kind.GIFT_CARD_BALANCE, """
                SELECT count(*)::int AS n, max(g.expires_at) AS until FROM retention.gift_cards g
                 WHERE g.status IN ('ACTIVE','PENDING_DELIVERY') AND g.balance_minor > 0
                   AND (g.expires_at IS NULL OR g.expires_at > now())
                   AND (g.recipient_customer_id IN %s
                        OR (g.purchaser_customer_id IN %s AND g.recipient_customer_id IS NULL
                            AND g.recipient_phone_e164 IS NULL AND g.recipient_email IS NULL))
                """.formatted(MY_CARDS, MY_CARDS), userId, userId);
        count(out, Kind.ACCOUNT_CREDIT, """
                SELECT count(*)::int AS n, NULL::timestamptz AS until FROM retention.customer_balances b
                 WHERE b.customer_id IN %s AND b.balance_minor > 0
                """.formatted(MY_CARDS), userId);
        List<String> owned = system.resultQuery("""
                        SELECT o.display_name FROM tenant.members m
                          JOIN tenant.organizations o ON o.id = m.org_id
                         WHERE m.user_id = ? AND m.is_owner AND m.status = 'ACTIVE' AND o.status <> 'CLOSED'
                           AND NOT EXISTS (SELECT 1 FROM tenant.members other
                                            WHERE other.org_id = m.org_id AND other.user_id <> m.user_id
                                              AND other.is_owner AND other.status = 'ACTIVE')
                         ORDER BY o.display_name
                        """, userId).fetch(0, String.class);
        if (!owned.isEmpty()) {
            out.add(new Blocker(Kind.SOLE_OWNER, owned.size(), null, owned));
        }
        int staffRoles = system.resultQuery("""
                        SELECT count(*)::int FROM iam.user_staff_roles s
                         WHERE s.user_id = ? AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now())
                        """, userId).fetchOne(0, int.class);
        if (staffRoles > 0) {
            out.add(new Blocker(Kind.STAFF_ROLE, staffRoles, null, List.of()));
        }
        return out;
    }

    private void count(List<Blocker> out, Kind kind, String sql, Object... binds) {
        Record r = system.resultQuery(sql, binds).fetchOne();
        int n = r == null ? 0 : r.get("n", Integer.class);
        if (n > 0) {
            OffsetDateTime until = r.get("until", OffsetDateTime.class);
            out.add(new Blocker(kind, n, until == null ? null : until.toInstant(), List.of()));
        }
    }
}
