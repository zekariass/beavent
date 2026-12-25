package com.beavent.backend.comms.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.platform.PushGateway;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;

class PushPolicyTest {

    static final Instant NOW = Instant.parse("2026-12-24T10:00:00Z");

    @Test
    void businessNoticesBelongToTheBusinessAppAndCustomerMessagesToTheConsumerApp() {
        for (String code : new String[] {
            Notifier.BOOKING_NEW,
            Notifier.BOOKING_REQUEST,
            Notifier.BOOKING_CANCELLED,
            Notifier.PAYOUT_PAID,
            Notifier.PAYOUT_FAILED,
            Notifier.PAYOUT_CHANGED,
            Notifier.REVIEW_RECEIVED,
            VendorTexts.LEAD_NEW,
            VendorTexts.CANCELLED_BY_CUSTOMER
        }) {
            assertThat(PushPolicy.app(code)).as(code).isEqualTo(PushPolicy.App.BUSINESS);
        }
        for (String code : new String[] {
            Notifier.CONFIRMED,
            Notifier.REMINDER_2H,
            Notifier.REVIEW_REQUEST,
            Notifier.REVIEW_REMOVED,
            TicketNotifier.ISSUED,
            TicketNotifier.TRANSFER_OFFER,
            EventNotifier.CANCELLED,
            "SECURITY_PHONE_CHANGED",
            Notifier.MARKETING_CAMPAIGN,
            VendorTexts.QUOTE_RECEIVED,
            Notifier.GIFT_CARD_RECEIVED
        }) {
            assertThat(PushPolicy.app(code)).as(code).isEqualTo(PushPolicy.App.CONSUMER);
        }
    }

    @Test
    void channelsAndUrgency() {
        var confirmed = PushPolicy.of(Notifier.CONFIRMED, Map.of(), NOW);
        assertThat(confirmed.channel()).isEqualTo("bookings");
        assertThat(confirmed.priority()).isEqualTo(PushGateway.Priority.HIGH);

        var ticket = PushPolicy.of(TicketNotifier.TRANSFER_OFFER, Map.of(), NOW);
        assertThat(ticket.channel()).isEqualTo("tickets");
        assertThat(ticket.priority()).isEqualTo(PushGateway.Priority.HIGH);

        var postponed = PushPolicy.of(EventNotifier.POSTPONED, Map.of(), NOW);
        assertThat(postponed.interruptionLevel()).isEqualTo("time-sensitive");

        var security = PushPolicy.of("SECURITY_PHONE_CHANGED", Map.of(), NOW);
        assertThat(security.channel()).isEqualTo("account");
        assertThat(security.interruptionLevel()).isEqualTo("time-sensitive");

        var marketing = PushPolicy.of(Notifier.MARKETING_CAMPAIGN, Map.of(), NOW);
        assertThat(marketing.channel()).isEqualTo("marketing");
        assertThat(marketing.priority()).isEqualTo(PushGateway.Priority.NORMAL);
        assertThat(marketing.interruptionLevel()).isEqualTo("passive");
        assertThat(marketing.sound()).isFalse();

        assertThat(PushPolicy.of(Notifier.PAYOUT_FAILED, Map.of(), NOW).channel())
                .isEqualTo("payouts");
        assertThat(PushPolicy.of(Notifier.PAYOUT_FAILED, Map.of(), NOW).priority())
                .isEqualTo(PushGateway.Priority.HIGH);
        assertThat(PushPolicy.of(Notifier.PAYOUT_PAID, Map.of(), NOW).priority())
                .isEqualTo(PushGateway.Priority.NORMAL);
        assertThat(PushPolicy.of(Notifier.BOOKING_REQUEST, Map.of(), NOW).interruptionLevel())
                .isEqualTo("time-sensitive");
    }

    @Test
    void aReminderIsOnlyWorthDeliveringBeforeTheVisit() {
        var soon = PushPolicy.of(Notifier.REMINDER_2H, Map.of("startsAt", "2026-12-24T10:45:00Z"), NOW);
        assertThat(soon.ttl()).isEqualTo(Duration.ofMinutes(45));
        var far = PushPolicy.of(Notifier.REMINDER_2H, Map.of("startsAt", "2026-12-25T10:00:00Z"), NOW);
        assertThat(far.ttl()).isEqualTo(Duration.ofHours(2));
        var past = PushPolicy.of(Notifier.REMINDER_2H, Map.of("startsAt", "2026-12-24T09:00:00Z"), NOW);
        assertThat(past.ttl()).isEqualTo(Duration.ofMinutes(1));
        var offer = PushPolicy.of(Notifier.WAITLIST_OFFER, Map.of("expiresAt", "2026-12-24T10:30:00Z"), NOW);
        assertThat(offer.ttl()).isEqualTo(Duration.ofMinutes(30));
        assertThat(PushPolicy.of(Notifier.REMINDER_24H, Map.of(), NOW).ttl()).isEqualTo(Duration.ofHours(12));
    }

    @Test
    void routesLeadToTheScreenOfTheAppThatGetsTheNotification() {
        assertThat(Dispatcher.route(Notifier.CONFIRMED, Map.of("appointmentId", "a1")))
                .isEqualTo(Map.of("route", "/appointment/a1"));
        assertThat(Dispatcher.route(Notifier.BOOKING_NEW, Map.of("appointmentId", "a1")))
                .isEqualTo(Map.of("route", "/visit/a1"));
        assertThat(Dispatcher.route(Notifier.BOOKING_NEW, Map.of())).isEqualTo(Map.of("route", "/calendar"));
        // The visit screen asks the calendar by day, so a booking's route names its local day (23:30 UTC is already the
        // next day in Addis).
        assertThat(Dispatcher.route(
                        Notifier.BOOKING_NEW,
                        Map.of(
                                "appointmentId",
                                "a1",
                                "startsAt",
                                "2026-12-26T23:30:00Z",
                                "timezone",
                                "Africa/Addis_Ababa")))
                .isEqualTo(Map.of("route", "/visit/a1?date=2026-12-27"));
        assertThat(Dispatcher.route(VendorTexts.LEAD_NEW, Map.of("leadId", "l1")))
                .isEqualTo(Map.of("route", "/vendors/request/l1"));
        assertThat(Dispatcher.route(VendorTexts.LEAD_WON, Map.of("bookingId", "b1")))
                .isEqualTo(Map.of("route", "/vendors/booking/b1"));
        assertThat(Dispatcher.route(Notifier.PAYOUT_PAID, Map.of())).isEqualTo(Map.of("route", "/sales"));
        assertThat(Dispatcher.route(EventNotifier.CANCELLED, Map.of())).isEqualTo(Map.of("route", "/bookings"));
    }

    @Test
    void routesReviewNoticesToTheReviewsScreenOfTheBusinessAsTheInboxDoes() {
        Map<String, Object> place = Map.of("orgId", "o1");
        Map<String, Object> event = Map.of("orgId", "o1", "eventId", "e1");
        assertThat(Dispatcher.route(Notifier.REVIEW_RECEIVED, place)).isEqualTo(Map.of("route", "/reviews?orgId=o1"));
        assertThat(Dispatcher.route(Notifier.REVIEW_EVENT_RECEIVED, event))
                .isEqualTo(Map.of("route", "/reviews?orgId=o1&scope=events&eventId=e1"));
        assertThat(Dispatcher.route(Notifier.REVIEW_EVENT_RECEIVED, place))
                .isEqualTo(Map.of("route", "/reviews?orgId=o1&scope=events"));
        assertThat(Dispatcher.route(Notifier.REVIEW_REPORT_OUTCOME, place))
                .isEqualTo(Map.of("route", "/reviews?orgId=o1"));
        assertThat(Dispatcher.route(Notifier.REVIEW_REPORT_OUTCOME, event))
                .isEqualTo(Map.of("route", "/reviews?orgId=o1&scope=events&eventId=e1"));
        // Without the business there is nothing to open.
        assertThat(Dispatcher.route(Notifier.REVIEW_RECEIVED, Map.of())).isEqualTo(Map.of());
    }
}
