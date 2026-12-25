package com.beavent.backend.comms.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.beavent.backend.comms.Inbox;
import com.beavent.backend.platform.EthiopianCalendar;
import java.time.LocalTime;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Booking message texts: every code in both languages, dates and times in both conventions. */
class TextsTest {

    static final Map<String, Object> DATA = Map.of(
            "business", "Abeba Beauty",
            "reference", "K7M2QX",
            "startsAt", "2026-11-27T07:00:00Z",
            "timezone", "Africa/Addis_Ababa",
            "landmark", "Behind Edna Mall");

    @Test
    void everyCodeRendersInAmharicAndEnglish() {
        for (String code : new String[] {
            Notifier.CONFIRMED, Notifier.REQUESTED, Notifier.DECLINED, Notifier.EXPIRED,
            Notifier.CANCELLED, Notifier.RESCHEDULED, Notifier.REMINDER_24H, Notifier.REMINDER_2H
        }) {
            for (String language : new String[] {"am", "en", "om", null}) {
                Texts.Message m = Texts.render(code, language, DATA);
                assertThat(m.text())
                        .as(code + " " + language)
                        .contains("K7M2QX")
                        .contains("Abeba Beauty");
                assertThat(m.text().length()).as("fits two SMS").isLessThan(300);
            }
        }
    }

    @Test
    void everyVendorMessageRendersInAmharicAndEnglish() {
        Map<String, Object> data = new java.util.HashMap<>();
        data.put("vendorName", "Habesha Catering");
        data.put("customerName", "Selam");
        data.put("category", Map.of("en", "Catering", "am", "የምግብ አቅርቦት"));
        data.put("guests", 150);
        data.put("eventOn", "2027-01-16");
        data.put("balanceDueOn", "2027-01-15");
        data.put("timezone", "Africa/Addis_Ababa");
        data.put("totalMinor", 9_750_000);
        data.put("depositMinor", 2_925_000);
        data.put("balanceMinor", 6_825_000);
        data.put("currency", "ETB");
        data.put("reason", "Several customers reported deposits taken for days the vendor never came. ".repeat(4));
        for (String code : new String[] {
            VendorTexts.LEAD_NEW,
            VendorTexts.QUOTE_RECEIVED,
            VendorTexts.QUOTE_DECLINED,
            VendorTexts.BOOKING_CONFIRMED,
            VendorTexts.LEAD_WON,
            VendorTexts.LEAD_LOST,
            VendorTexts.LEAD_WITHDRAWN,
            VendorTexts.CANCELLED_BY_CUSTOMER,
            VendorTexts.CANCELLED_BY_VENDOR,
            VendorTexts.CANCELLED_BY_BEAVENT,
            VendorTexts.LEAD_CANCELLED_BY_BEAVENT,
            VendorTexts.LISTING_SUSPENDED,
            VendorTexts.LISTING_RESTORED
        }) {
            for (String language : new String[] {"am", "en", null}) {
                Texts.Message m = Texts.render(code, language, data);
                assertThat(m.subject()).as(code).isNotBlank();
                assertThat(m.text().length()).as(code + " fits two SMS").isBetween(20, 300);
            }
        }
        assertThat(Texts.render(VendorTexts.QUOTE_RECEIVED, "en", data).text()).contains("Br 97,500");
        assertThat(Texts.render(VendorTexts.BOOKING_CONFIRMED, "am", data).text())
                .contains("ብር 29,250")
                .contains("ብር 68,250");
        assertThat(Texts.render(VendorTexts.LEAD_NEW, "am", data).text()).contains("የምግብ አቅርቦት");
        assertThat(Texts.render(VendorTexts.LISTING_SUSPENDED, "en", data).text())
                .contains("Habesha Catering")
                .contains("Several customers reported")
                .contains("…");
    }

    @Test
    void aChangeOfInstructorOrRoomForOneClassDateIsToldInBothLanguages() {
        Map<String, Object> data = Map.of(
                "business", "Abeba Beauty",
                "titles", Map.of("en", "Morning yoga", "am", "የጠዋት ዮጋ"),
                "sourceLanguage", "en",
                "startsAt", "2026-11-27T07:00:00Z",
                "timezone", "Africa/Addis_Ababa",
                "instructorName", "Sara",
                "roomName", "Studio",
                "eventUrl", "https://beavent.test/{lang}/e/abeba/yoga");
        Texts.Message en = Texts.render(EventNotifier.CLASS_CHANGED, "en", data);
        assertThat(en.text())
                .contains("Morning yoga")
                .contains("Sara")
                .contains("Studio")
                .contains("stays valid")
                .contains("https://beavent.test/en/e/abeba/yoga");
        Texts.Message am = Texts.render(EventNotifier.CLASS_CHANGED, "am", data);
        assertThat(am.text())
                .contains("የጠዋት ዮጋ")
                .contains("Sara")
                .contains("Studio")
                .contains("https://beavent.test/am/e/abeba/yoga");
        assertThat(am.text()).isNotEqualTo(en.text());
        // Only the room changed: the instructor is not named.
        Map<String, Object> roomOnly = new java.util.HashMap<>(data);
        roomOnly.remove("instructorName");
        assertThat(Texts.render(EventNotifier.CLASS_CHANGED, "en", roomOnly).text())
                .contains("is in Studio")
                .doesNotContain("Sara");
    }

    @Test
    void theAnswerToARefundRequestIsToldInBothLanguages() {
        Map<String, Object> approved = new java.util.HashMap<>(DATA);
        approved.putAll(Map.of("decision", "APPROVED", "refundMinor", 5_000L, "note", ""));
        Map<String, Object> declined = new java.util.HashMap<>(DATA);
        declined.putAll(Map.of("decision", "DECLINED", "refundMinor", 0L, "note", "The booking was kept"));
        for (String language : new String[] {"am", "en"}) {
            String yes = Texts.render(Notifier.REFUND_REQUEST_DECIDED, language, approved)
                    .text();
            assertThat(yes).contains("K7M2QX").contains("Abeba Beauty").contains("50");
            String no = Texts.render(Notifier.REFUND_REQUEST_DECIDED, language, declined)
                    .text();
            assertThat(no).contains("K7M2QX").contains("The booking was kept");
            assertThat(yes).isNotEqualTo(no);
        }
        assertThat(Texts.render(Notifier.REFUND_REQUEST_DECIDED, "en", approved).text())
                .contains("approved");
        assertThat(Texts.render(Notifier.REFUND_REQUEST_DECIDED, "am", approved).text())
                .contains("ተፈቅዷል");
    }

    @Test
    void timesComeInBothConventionsTheReadersFirst() {
        // 10:00 in Addis Ababa (07:00 UTC) on Friday 27 November 2026 = Hidar 18, 2019 E.C.
        assertThat(Texts.render(Notifier.CONFIRMED, "en", DATA).text())
                .isEqualTo("Abeba Beauty: your booking K7M2QX is confirmed for Fri 27 Nov, 10:00 AM (4:00 in the"
                        + " morning). Behind Edna Mall.");
        assertThat(Texts.render(Notifier.CONFIRMED, "am", DATA).text())
                .isEqualTo("Abeba Beauty፦ ቀጠሮዎ K7M2QX ተረጋግጧል። ኅዳር 18 ቀን 2019 ዓ.ም.፣ ጠዋት 4:00 (10:00 AM)።"
                        + " Behind Edna Mall።");
    }

    @Test
    void ethiopianTimeMatchesTheWebAndAppFormatter() {
        // Same strings as formatEthiopianTime in packages/calendar.
        assertThat(EthiopianCalendar.formatTime(EthiopianCalendar.toEthiopianTime(LocalTime.of(9, 0)), "am"))
                .isEqualTo("ጠዋት 3:00");
        assertThat(EthiopianCalendar.formatTime(EthiopianCalendar.toEthiopianTime(LocalTime.of(15, 30)), "en"))
                .isEqualTo("9:30 in the afternoon");
        assertThat(EthiopianCalendar.formatTime(EthiopianCalendar.toEthiopianTime(LocalTime.of(18, 0)), "am"))
                .isEqualTo("ማታ 12:00");
        assertThat(Dispatcher.mask("+251911223344")).isEqualTo("+2519•••44");
        assertThat(Dispatcher.mask("hana@example.com")).isEqualTo("h•••@example.com");
    }

    @Test
    void reviewRequestsAndMessagesAboutReviewsAndTheMarketplaceRenderInBothLanguages() {
        Map<String, Object> visit = new java.util.HashMap<>(DATA);
        visit.put("web", "https://beavent.example");
        for (String language : new String[] {"am", "en", null}) {
            Texts.Message request = Texts.render(Notifier.REVIEW_REQUEST, language, visit);
            assertThat(request.text()).contains("Abeba Beauty").contains("/account/reviews");
            assertThat(request.text().length()).isLessThan(300);
        }
        assertThat(Texts.render(Notifier.REVIEW_REQUEST, "en", visit).text())
                .isEqualTo("Abeba Beauty: how was your visit on Fri 27 Nov? Rate it in a minute:"
                        + " https://beavent.example/en/account/reviews");

        Map<String, Object> review = Map.of(
                "business",
                "Abeba Beauty",
                "place",
                "Bole",
                "rating",
                2,
                "web",
                "https://beavent.example",
                "orgId",
                "org-1",
                "reason",
                "Insults the staff.",
                "decision",
                "HIDE",
                "status",
                "DELISTED");
        for (String code : new String[] {
            Notifier.REVIEW_RECEIVED,
            Notifier.REVIEW_EVENT_RECEIVED,
            Notifier.REVIEW_REMOVED,
            Notifier.REVIEW_RESTORED,
            Notifier.REVIEW_REPORT_OUTCOME,
            Notifier.MARKETPLACE_CHANGED
        }) {
            for (String language : new String[] {"am", "en"}) {
                Texts.Message m = Texts.render(code, language, review);
                assertThat(m.text()).as(code + " " + language).contains("Abeba Beauty");
                assertThat(m.subject()).as(code + " " + language).isNotBlank();
                assertThat(m.text().length()).as("fits two SMS").isLessThan(320);
            }
        }
        assertThat(Texts.render(Notifier.REVIEW_RECEIVED, "en", review).text())
                .contains("2-star review for Bole")
                .contains("https://beavent.example/en/business/o/org-1/reviews");
        assertThat(Texts.render(Notifier.REVIEW_EVENT_RECEIVED, "en", review).text())
                .contains("2-star review of the event \"Bole\"")
                .contains("https://beavent.example/en/business/o/org-1/reviews?scope=events");
        assertThat(Texts.render(Notifier.REVIEW_REMOVED, "en", review).text()).contains("Reason: Insults the staff.");
        for (String status : new String[] {"LISTED", "DELISTED", "HIDDEN"}) {
            Map<String, Object> change = new java.util.HashMap<>(review);
            change.put("status", status);
            assertThat(Texts.render(Notifier.MARKETPLACE_CHANGED, "en", change).text())
                    .as(status)
                    .contains("Abeba Beauty");
        }
    }

    @Test
    void bookingMessagesForTheBusinessRenderInBothLanguages() {
        Map<String, Object> data = new java.util.HashMap<>(DATA);
        data.put("customer", "Meron T.");
        data.put("services", java.util.List.of("Box braids"));
        data.put("staff", java.util.List.of("Abebe"));
        data.put("web", "https://beavent.example");
        data.put("orgId", "org-1");
        for (String code : new String[] {Notifier.BOOKING_NEW, Notifier.BOOKING_REQUEST, Notifier.BOOKING_CANCELLED}) {
            for (String language : new String[] {"am", "en"}) {
                Texts.Message m = Texts.render(code, language, data);
                assertThat(m.text())
                        .as(code + " " + language)
                        .contains("K7M2QX")
                        .contains("Meron T.")
                        .contains("Abeba Beauty");
                assertThat(m.subject()).isNotBlank();
            }
        }
        assertThat(Texts.render(Notifier.BOOKING_NEW, "en", data).text())
                .isEqualTo(
                        "Abeba Beauty: new booking K7M2QX from Meron T.: Box braids on Fri 27 Nov, 10:00 (4:00 in the"
                                + " morning) with Abebe. https://beavent.example/en/business/o/org-1/calendar");
    }

    @Test
    void anEventCancelledOrMovedIsToldToHoldersInBothLanguagesWithTheirMoneyAndTheirRights() {
        Map<String, Object> data = new java.util.HashMap<>();
        data.put("business", "Abeba Events");
        data.put("titles", Map.of("en", "Courtyard Jazz", "am", "የግቢ ጃዝ"));
        data.put("sourceLanguage", "en");
        data.put("startsAt", "2026-12-20T15:00:00Z");
        data.put("oldStartsAt", "2026-12-12T15:00:00Z");
        data.put("timezone", "Africa/Addis_Ababa");
        data.put("orderNumber", "0000042");
        data.put("paidMinor", 120_000L);
        data.put("eventUrl", "https://beavent.example/{lang}/e/abeba/jazz");

        Texts.Message cancelledEn = Texts.render(EventNotifier.CANCELLED, "en", data);
        assertThat(cancelledEn.text())
                .contains("Courtyard Jazz")
                .contains("0000042")
                .contains("cancelled")
                .contains("Br 1,200 is being refunded");
        Texts.Message cancelledAm = Texts.render(EventNotifier.CANCELLED, "am", data);
        assertThat(cancelledAm.text())
                .contains("የግቢ ጃዝ")
                .contains("0000042")
                .contains("ተሰርዟል")
                .contains("ብር 1,200");
        assertThat(cancelledAm.subject()).isNotBlank();

        // A free order has nothing to refund and says nothing about money.
        data.put("paidMinor", 0L);
        assertThat(Texts.render(EventNotifier.CANCELLED, "en", data).text()).doesNotContain("refunded");

        // Moved: from when to when, the tickets stay valid, and the time to ask for the money back when there is one.
        Texts.Message movedEn = Texts.render(EventNotifier.POSTPONED, "en", data);
        assertThat(movedEn.text()).contains("moved from").contains("stay valid").doesNotContain("money back");
        data.put("paidMinor", 120_000L);
        data.put("refundUntil", "2026-12-16T15:00:00Z");
        for (String language : new String[] {"am", "en"}) {
            Texts.Message moved = Texts.render(EventNotifier.POSTPONED, language, data);
            assertThat(moved.text())
                    .contains("0000042")
                    .contains("https://beavent.example/" + language + "/e/abeba/jazz");
            assertThat(moved.text().length()).as("fits three SMS").isLessThan(500);
        }
        assertThat(Texts.render(EventNotifier.POSTPONED, "en", data).text()).contains("money back until");
    }

    @Test
    void ticketMessagesNameTheSerialsAndTheLinkInBothLanguages() {
        Map<String, Object> issued = new java.util.HashMap<>();
        issued.put("business", "Fendika");
        issued.put("titles", Map.of("en", "Jazz Night", "am", "የጃዝ ምሽት"));
        issued.put("sourceLanguage", "en");
        issued.put("startsAt", "2026-12-12T16:00:00Z");
        issued.put("timezone", "Africa/Addis_Ababa");
        issued.put("web", "https://beavent.example");
        issued.put("link", "https://beavent.example/{lang}/account/tickets");
        issued.put("serials", java.util.List.of("7KQ2-9MXA"));
        for (String language : new String[] {"am", "en"}) {
            Texts.Message one = Texts.render(TicketNotifier.ISSUED, language, issued);
            assertThat(one.text())
                    .as(language)
                    .contains("7KQ2-9MXA")
                    .contains("https://beavent.example/" + language + "/account/tickets");
            assertThat(one.text().length()).as("fits two SMS").isLessThan(320);
        }
        assertThat(Texts.render(TicketNotifier.ISSUED, "en", issued).text())
                .contains("Jazz Night")
                .contains("ticket")
                .contains("is ready");
        assertThat(Texts.render(TicketNotifier.ISSUED, "am", issued).text())
                .contains("የጃዝ ምሽት")
                .contains("ትኬቶችዎ");

        // Many tickets: three serials and a count, not twenty codes in a text message.
        issued.put("serials", java.util.List.of("AAAA-0001", "AAAA-0002", "AAAA-0003", "AAAA-0004", "AAAA-0005"));
        String many = Texts.render(TicketNotifier.ISSUED, "en", issued).text();
        assertThat(many).contains("AAAA-0003").contains("and 2 more").doesNotContain("AAAA-0004");
        assertThat(Texts.render(TicketNotifier.ISSUED, "am", issued).text()).contains("እና ሌሎች 2");

        Map<String, Object> offer = new java.util.HashMap<>(issued);
        offer.put("fromName", "Selam");
        offer.put("expiresAt", "2026-12-05T10:00:00Z");
        offer.put("transferId", "11111111-1111-1111-1111-111111111111");
        offer.put("link", "https://beavent.example/{lang}/tickets/transfer/11111111-1111-1111-1111-111111111111#c=abc");
        for (String language : new String[] {"am", "en"}) {
            Texts.Message m = Texts.render(TicketNotifier.TRANSFER_OFFER, language, offer);
            assertThat(m.text())
                    .as(language)
                    .contains("Selam")
                    .contains("#c=abc")
                    .contains("/" + language + "/tickets/transfer/");
            assertThat(m.subject()).contains("Selam");
        }
        // Read in the inbox, where the sealed link was never opened: a link without the code, to the offer itself.
        offer.remove("link");
        assertThat(Texts.render(TicketNotifier.TRANSFER_OFFER, "en", offer).text())
                .contains("https://beavent.example/en/tickets/transfer/11111111-1111-1111-1111-111111111111")
                .doesNotContain("#c=");
        // Nobody named: still a sentence.
        offer.remove("fromName");
        assertThat(Texts.render(TicketNotifier.TRANSFER_OFFER, "en", offer).text())
                .contains("Someone sent you a ticket");
    }

    @Test
    void anEventReviewMessageToTheBusinessLeadsToTheReviewsOfThatEvent() {
        UUID org = UUID.fromString("55555555-5555-5555-5555-555555555555");
        UUID event = UUID.fromString("66666666-6666-6666-6666-666666666666");
        var data = Map.<String, Object>of("orgId", org.toString(), "eventId", event.toString());
        assertThat(InboxService.target(Notifier.REVIEW_EVENT_RECEIVED, data))
                .isEqualTo(new Inbox.Target("BUSINESS_EVENT_REVIEWS", event, org));
        // A message from before the event travelled with it still opens the event scope, not one event.
        assertThat(InboxService.target(Notifier.REVIEW_EVENT_RECEIVED, Map.of("orgId", org.toString())))
                .isEqualTo(new Inbox.Target("BUSINESS_EVENT_REVIEWS", null, org));
        // What staff decided about a reported event review leads to the same place; about a place review, to places.
        assertThat(InboxService.target(Notifier.REVIEW_REPORT_OUTCOME, data))
                .isEqualTo(new Inbox.Target("BUSINESS_EVENT_REVIEWS", event, org));
        assertThat(InboxService.target(Notifier.REVIEW_REPORT_OUTCOME, Map.of("orgId", org.toString())))
                .isEqualTo(new Inbox.Target("BUSINESS_REVIEWS", null, org));
        assertThat(InboxService.target(Notifier.REVIEW_RECEIVED, data))
                .isEqualTo(new Inbox.Target("BUSINESS_REVIEWS", null, org));
    }

    @Test
    void aBookingMessageToTheBusinessLeadsToItsDayInTheCalendar() {
        String appointment = "44444444-4444-4444-4444-444444444444";
        String org = "55555555-5555-5555-5555-555555555555";
        var data = Map.<String, Object>of(
                "appointmentId",
                appointment,
                "orgId",
                org,
                "startsAt",
                "2026-12-26T23:30:00Z",
                "timezone",
                "Africa/Addis_Ababa");
        assertThat(InboxService.target(Notifier.BOOKING_NEW, data))
                .isEqualTo(new Inbox.Target(
                        "BUSINESS_APPOINTMENT", UUID.fromString(appointment), UUID.fromString(org), "2026-12-27"));
        // Without the time or the zone the item still opens the calendar of the business, just not a day.
        assertThat(InboxService.target(Notifier.BOOKING_NEW, Map.of("appointmentId", appointment, "orgId", org)))
                .isEqualTo(new Inbox.Target(
                        "BUSINESS_APPOINTMENT", UUID.fromString(appointment), UUID.fromString(org), null));
    }

    @Test
    void ticketMessagesOpenThePassOrTheOfferInTheAppFromAPush() {
        String ticket = "22222222-2222-2222-2222-222222222222";
        String transfer = "11111111-1111-1111-1111-111111111111";
        // One ticket opens its pass, several open the list; an offer opens the offer screen.
        assertThat(Dispatcher.route(TicketNotifier.ISSUED, Map.of("ticketId", ticket)))
                .isEqualTo(Map.of("route", "/ticket/" + ticket));
        assertThat(Dispatcher.route(TicketNotifier.ISSUED, Map.of())).isEqualTo(Map.of("route", "/bookings"));
        assertThat(Dispatcher.route(TicketNotifier.TRANSFER_OFFER, Map.of("transferId", transfer)))
                .isEqualTo(Map.of("route", "/ticket-offer/" + transfer));
        // An offer without its id still opens the tickets list rather than nothing.
        assertThat(Dispatcher.route(TicketNotifier.TRANSFER_OFFER, Map.of())).isEqualTo(Map.of("route", "/bookings"));

        // In the inbox: the pass, the order, the offer.
        String order = "33333333-3333-3333-3333-333333333333";
        assertThat(InboxService.target(TicketNotifier.ISSUED, Map.of("ticketId", ticket, "orderId", order)))
                .isEqualTo(new Inbox.Target("TICKET", UUID.fromString(ticket), null));
        assertThat(InboxService.target(TicketNotifier.ISSUED, Map.of("orderId", order)))
                .isEqualTo(new Inbox.Target("EVENT_ORDER", UUID.fromString(order), null));
        assertThat(InboxService.target(TicketNotifier.TRANSFER_OFFER, Map.of("transferId", transfer)))
                .isEqualTo(new Inbox.Target("TICKET_OFFER", UUID.fromString(transfer), null));
        assertThat(InboxService.target(EventNotifier.CANCELLED, Map.of("orderId", order)))
                .isEqualTo(new Inbox.Target("EVENT_ORDER", UUID.fromString(order), null));
        assertThat(InboxService.target(EventNotifier.POSTPONED, Map.of("orderId", order)))
                .isEqualTo(new Inbox.Target("EVENT_ORDER", UUID.fromString(order), null));
        // A message from before the order id was kept leads nowhere rather than somewhere wrong.
        assertThat(InboxService.target(TicketNotifier.ISSUED, Map.of())).isNull();
        assertThat(InboxService.target(EventNotifier.POSTPONED, Map.of())).isNull();
        assertThat(InboxService.target(TicketNotifier.TRANSFER_OFFER, Map.of())).isNull();
    }

    @Test
    void aBoxOfficeSaleIsTextedWithEveryCodeInTheBuyersLanguage() {
        var two = new com.beavent.backend.comms.DirectTexts.BoxOfficeTickets(
                "Ethio Jazz Night", "E-1042", java.util.List.of("TK7M2Q", "TK8N3R"));
        String en = TicketTexts.boxOffice("en", two);
        assertThat(en)
                .startsWith("Beavent: your tickets for \"Ethio Jazz Night\"")
                .contains("E-1042", "TK7M2Q, TK8N3R", "Show a code at the door.");
        String am = TicketTexts.boxOffice("am", two);
        assertThat(am).startsWith("ቢቨንት፦").contains("«Ethio Jazz Night»", "E-1042", "TK7M2Q, TK8N3R", "ትኬቶችዎ");
        var one = new com.beavent.backend.comms.DirectTexts.BoxOfficeTickets(
                "Ethio Jazz Night", "E-1043", java.util.List.of("TK9P4S"));
        assertThat(TicketTexts.boxOffice("en", one))
                .contains("your ticket for", "Ticket code: TK9P4S", "Show the code");
        assertThat(TicketTexts.boxOffice("am", one)).contains("ትኬትዎ", "የትኬት ኮድ፦ TK9P4S");
        assertThat(new DirectTextsCatalogue().boxOfficeTickets("om", one))
                .as("other languages read English")
                .isEqualTo(TicketTexts.boxOffice("en", one));
    }

    @Test
    void aRoleChangeNamesTheNewRoleInTheReadersLanguage() {
        Map<String, Object> builtIn =
                Map.of("business", "Abeba Beauty", "roleCode", "CASHIER", "roleName", "Cashier", "systemRole", true);
        Texts.Message en = Texts.render(TeamTexts.ROLE_CHANGED, "en", builtIn);
        assertThat(en.subject()).isEqualTo("Abeba Beauty · your role changed");
        assertThat(en.text()).contains("Abeba Beauty", "is now Cashier");
        Texts.Message am = Texts.render(TeamTexts.ROLE_CHANGED, "am", builtIn);
        assertThat(am.text()).contains("«Abeba Beauty»", "«ገንዘብ ተቀባይ»").doesNotContain("CASHIER");
        Map<String, Object> own = Map.of(
                "business", "Abeba Beauty", "roleCode", "FRONT_DESK_2", "roleName", "Front desk", "systemRole", false);
        assertThat(Texts.render(TeamTexts.ROLE_CHANGED, "am", own).text()).contains("«Front desk»");
        assertThat(en.text().length()).as("one SMS").isLessThan(160);
    }
}
