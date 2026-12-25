package com.beavent.backend.comms.internal;

import com.beavent.backend.platform.PushGateway;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;

/**
 * How each kind of notification is pushed: to which of the two apps (a customer's message to the consumer app, a
 * business notice to the business app), on which Android channel (so people can tune each kind in the phone's
 * settings), how urgently, how long it is worth delivering late, and whether it may break through an iOS Focus.
 * Channel ids are created by the apps at start-up and must match {@code channels} in each app's push module.
 */
final class PushPolicy {

    private PushPolicy() {}

    enum App {
        CONSUMER,
        BUSINESS
    }

    /** @param ttl how long it stays worth showing; {@code null} for the default */
    record Profile(
            App app,
            String channel,
            PushGateway.Priority priority,
            Duration ttl,
            String interruptionLevel,
            boolean sound) {}

    private static final Duration DAYS_3 = Duration.ofDays(3);
    private static final Set<String> BUSINESS_NORMAL = Set.of(
            "VENDOR_LEAD_LOST",
            "VENDOR_LEAD_WITHDRAWN",
            "VENDOR_LEAD_WON",
            "VENDOR_LISTING_RESTORED",
            "PAYOUT_PAID",
            "REVIEW_RECEIVED",
            "REVIEW_EVENT_RECEIVED",
            "REVIEW_REPORT_OUTCOME",
            "MARKETPLACE_CHANGED",
            TeamTexts.ROLE_CHANGED);

    /** Which app a notification of this kind belongs to. */
    static App app(String code) {
        boolean business = code.startsWith("BOOKING_")
                || code.startsWith("PAYOUT_")
                || code.equals(Notifier.REVIEW_RECEIVED)
                || code.equals(Notifier.REVIEW_EVENT_RECEIVED)
                || code.equals(Notifier.REVIEW_REPORT_OUTCOME)
                || code.equals(Notifier.MARKETPLACE_CHANGED)
                || code.equals(VendorTexts.LEAD_NEW)
                || code.equals(VendorTexts.LEAD_WON)
                || code.equals(VendorTexts.LEAD_LOST)
                || code.equals(VendorTexts.LEAD_WITHDRAWN)
                || code.equals(VendorTexts.CANCELLED_BY_CUSTOMER)
                || code.equals(VendorTexts.LEAD_CANCELLED_BY_BEAVENT)
                || code.equals(VendorTexts.LISTING_SUSPENDED)
                || code.equals(VendorTexts.LISTING_RESTORED)
                || code.startsWith("TEAM_");
        return business ? App.BUSINESS : App.CONSUMER;
    }

    static Profile of(String code, Map<String, Object> data, Instant now) {
        App app = app(code);
        if (app == App.BUSINESS) {
            if (code.startsWith("PAYOUT_")) {
                boolean urgent = !code.equals(Notifier.PAYOUT_PAID);
                return new Profile(
                        app,
                        "payouts",
                        urgent ? PushGateway.Priority.HIGH : PushGateway.Priority.NORMAL,
                        DAYS_3,
                        code.equals(Notifier.PAYOUT_FAILED) ? "time-sensitive" : null,
                        true);
            }
            if (BUSINESS_NORMAL.contains(code)) {
                boolean bookings = code.startsWith("VENDOR_");
                return new Profile(
                        app, bookings ? "bookings" : "account", PushGateway.Priority.NORMAL, DAYS_3, null, true);
            }
            // A new booking, a request waiting for an answer, a customer's cancellation, a new vendor lead.
            return new Profile(
                    app,
                    "bookings",
                    PushGateway.Priority.HIGH,
                    Duration.ofHours(12),
                    code.equals(Notifier.BOOKING_REQUEST) ? "time-sensitive" : null,
                    true);
        }
        if (code.equals(Notifier.MARKETING_CAMPAIGN)) {
            return new Profile(app, "marketing", PushGateway.Priority.NORMAL, Duration.ofHours(12), "passive", false);
        }
        if (code.startsWith("SECURITY_")) {
            return new Profile(app, "account", PushGateway.Priority.HIGH, Duration.ofDays(1), "time-sensitive", true);
        }
        if (code.equals(EventWaitlistNotifier.OFFER)) {
            return new Profile(
                    app,
                    "tickets",
                    PushGateway.Priority.HIGH,
                    until(data, "expiresAt", now, Duration.ofHours(1)),
                    "time-sensitive",
                    true);
        }
        if (code.startsWith("EVENT_")) {
            boolean breaking = code.equals(EventNotifier.CANCELLED) || code.equals(EventNotifier.POSTPONED);
            return new Profile(
                    app, "tickets", PushGateway.Priority.HIGH, DAYS_3, breaking ? "time-sensitive" : null, true);
        }
        if (code.equals(Notifier.REMINDER_2H)) {
            return new Profile(
                    app,
                    "bookings",
                    PushGateway.Priority.HIGH,
                    until(data, "startsAt", now, Duration.ofHours(2)),
                    "time-sensitive",
                    true);
        }
        if (code.equals(Notifier.REMINDER_24H)) {
            return new Profile(
                    app,
                    "bookings",
                    PushGateway.Priority.NORMAL,
                    until(data, "startsAt", now, Duration.ofHours(12)),
                    null,
                    true);
        }
        if (code.equals(Notifier.WAITLIST_OFFER)) {
            return new Profile(
                    app,
                    "bookings",
                    PushGateway.Priority.HIGH,
                    until(data, "expiresAt", now, Duration.ofHours(6)),
                    "time-sensitive",
                    true);
        }
        if (code.equals(Notifier.PAYMENT_LINK)) {
            return new Profile(
                    app, "bookings", PushGateway.Priority.HIGH, until(data, "linkExpires", now, DAYS_3), null, true);
        }
        if (code.startsWith("APPOINTMENT_")) {
            boolean quiet = code.equals(Notifier.REVIEW_REQUEST)
                    || code.equals(Notifier.REFUND_SENT)
                    || code.equals(Notifier.REFUND_CREDITED);
            return new Profile(
                    app,
                    "bookings",
                    quiet ? PushGateway.Priority.NORMAL : PushGateway.Priority.HIGH,
                    DAYS_3,
                    null,
                    true);
        }
        if (code.startsWith("VENDOR_")) {
            return new Profile(
                    app,
                    "bookings",
                    code.equals(VendorTexts.QUOTE_RECEIVED) ? PushGateway.Priority.HIGH : PushGateway.Priority.NORMAL,
                    DAYS_3,
                    null,
                    true);
        }
        // Reviews of the person's own review, gift cards, receipts.
        return new Profile(app, "account", PushGateway.Priority.NORMAL, DAYS_3, null, true);
    }

    /** Time until the instant in {@code field}, at least a minute and at most {@code cap}; the cap when it is missing. */
    private static Duration until(Map<String, Object> data, String field, Instant now, Duration cap) {
        try {
            Duration left = Duration.between(now, Instant.parse(String.valueOf(data.get(field))));
            if (left.compareTo(Duration.ofMinutes(1)) < 0) return Duration.ofMinutes(1);
            return left.compareTo(cap) > 0 ? cap : left;
        } catch (RuntimeException e) {
            return cap;
        }
    }

    /**
     * The local date (in the place's time zone) of the visit a message is about, from {@code startsAt} and
     * {@code timezone}, or {@code null} when the message does not carry them.
     */
    static String localDate(Map<String, Object> data) {
        try {
            return Instant.parse(String.valueOf(data.get("startsAt")))
                    .atZone(java.time.ZoneId.of(String.valueOf(data.get("timezone"))))
                    .toLocalDate()
                    .toString();
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Where tapping the notification leads in the app, or nothing. */
    static Map<String, String> route(App app, String code, Map<String, Object> data) {
        if (app == App.BUSINESS) {
            if (code.startsWith("BOOKING_")) {
                // The visit screen finds the visit in the calendar of its day, so the route names the day.
                String on = localDate(data);
                return Map.of(
                        "route",
                        data.get("appointmentId") != null
                                ? "/visit/" + data.get("appointmentId") + (on != null ? "?date=" + on : "")
                                : "/calendar");
            }
            if (code.equals(VendorTexts.LEAD_NEW) && data.get("leadId") != null) {
                return Map.of("route", "/vendors/request/" + data.get("leadId"));
            }
            if ((code.equals(VendorTexts.LEAD_WON)
                            || code.equals(VendorTexts.CANCELLED_BY_CUSTOMER)
                            || code.equals(VendorTexts.LEAD_CANCELLED_BY_BEAVENT))
                    && data.get("bookingId") != null) {
                return Map.of("route", "/vendors/booking/" + data.get("bookingId"));
            }
            if (code.startsWith("VENDOR_")) return Map.of("route", "/vendors/requests");
            if (code.startsWith("PAYOUT_")) return Map.of("route", "/sales");
            // Reviews of the places, or of the events (of one event when the message names it): the Reviews screen
            // on the business; the same places the inbox opens.
            boolean eventReview = code.equals(Notifier.REVIEW_EVENT_RECEIVED)
                    || (code.equals(Notifier.REVIEW_REPORT_OUTCOME) && data.get("eventId") != null);
            if ((eventReview || code.equals(Notifier.REVIEW_RECEIVED) || code.equals(Notifier.REVIEW_REPORT_OUTCOME))
                    && data.get("orgId") != null) {
                String reviews = "/reviews?orgId=" + data.get("orgId");
                return Map.of(
                        "route",
                        eventReview
                                ? reviews + "&scope=events"
                                        + (data.get("eventId") != null ? "&eventId=" + data.get("eventId") : "")
                                : reviews);
            }
            return Map.of();
        }
        if (code.equals(Notifier.REVIEW_REQUEST)
                || code.equals(Notifier.REVIEW_REMOVED)
                || code.equals(Notifier.REVIEW_RESTORED)) {
            return Map.of("route", "/reviews");
        }
        if (code.startsWith("APPOINTMENT_")
                && !code.equals(Notifier.WAITLIST_OFFER)
                && data.get("appointmentId") != null) {
            return Map.of("route", "/appointment/" + data.get("appointmentId"));
        }
        if (code.equals(TicketNotifier.ISSUED)) {
            return Map.of("route", data.get("ticketId") != null ? "/ticket/" + data.get("ticketId") : "/bookings");
        }
        if (code.equals(TicketNotifier.TRANSFER_OFFER) && data.get("transferId") != null) {
            return Map.of("route", "/ticket-offer/" + data.get("transferId"));
        }
        if ((code.equals(EventWaitlistNotifier.OFFER) || code.equals(EventWaitlistNotifier.CLOSED))
                && data.get("entryId") != null) {
            return Map.of("route", "/event-waitlist/" + data.get("entryId"));
        }
        if (code.equals(EventWaitlistNotifier.SALES_OPEN) && data.get("organizerSlug") != null) {
            return Map.of("route", "/e/" + data.get("organizerSlug") + "/" + data.get("eventSlug"));
        }
        if (code.startsWith("EVENT_")) return Map.of("route", "/bookings");
        return Map.of();
    }
}
