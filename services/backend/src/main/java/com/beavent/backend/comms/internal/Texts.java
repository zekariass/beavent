package com.beavent.backend.comms.internal;

import com.beavent.backend.platform.EthiopianCalendar;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Map;

/**
 * Message texts for booking notifications, in Amharic and English (Afaan Oromo readers get English until translated).
 * Short enough for one or two SMS. Times are in the business's zone, in both conventions with the reader's first
 * (DD7: Ethiopian time first in Amharic). Native-speaker review is pending before launch (doc 06).
 */
final class Texts {

    private Texts() {}

    record Message(String subject, String text) {}

    static String language(String preferred) {
        return "am".equals(preferred) ? "am" : "en";
    }

    static Message render(String code, String preferred, Map<String, Object> data) {
        String lang = language(preferred);
        if (code.startsWith("SECURITY_")) {
            return SecurityTexts.render(code, lang, data);
        }
        if (code.startsWith("VENDOR_")) {
            return VendorTexts.render(code, lang, data);
        }
        if (code.startsWith("TEAM_")) {
            return TeamTexts.render(code, lang, data);
        }
        if (code.equals(Notifier.PAYOUT_CHANGED)) {
            return payoutChanged(lang, data);
        }
        if (code.equals(EventWaitlistNotifier.OFFER)
                || code.equals(EventWaitlistNotifier.CLOSED)
                || code.equals(EventWaitlistNotifier.SALES_OPEN)) {
            return EventWaitlistTexts.render(code, lang, data);
        }
        if (code.equals(TicketNotifier.ISSUED) || code.equals(TicketNotifier.TRANSFER_OFFER)) {
            return TicketTexts.render(code, lang, data);
        }
        if (code.equals(EventNotifier.CLASS_CHANGED)) {
            return classChanged(lang, data);
        }
        if (code.equals(EventNotifier.CANCELLED) || code.equals(EventNotifier.POSTPONED)) {
            return eventNotice(code, lang, data);
        }
        if (code.equals(Notifier.GIFT_CARD_RECEIVED)) {
            return giftCardReceived(lang, data);
        }
        if (code.equals(Notifier.MARKETING_CAMPAIGN)) {
            return new Message(
                    String.valueOf(data.getOrDefault("subject", data.get("business"))),
                    String.valueOf(data.get("text")));
        }
        if (code.startsWith("BOOKING_")) {
            return forBusiness(code, lang, data);
        }
        if (code.equals(Notifier.RECEIPT_SENT)) {
            return receiptSent(lang, data);
        }
        if (code.startsWith("REVIEW_") || code.startsWith("MARKETPLACE_")) {
            return discovery(code, lang, data);
        }
        if (code.equals(Notifier.PAYOUT_PAID) || code.equals(Notifier.PAYOUT_FAILED)) {
            return payoutOutcome(code.equals(Notifier.PAYOUT_PAID), lang, data);
        }
        String business = String.valueOf(data.get("business"));
        String ref = String.valueOf(data.get("reference"));
        ZonedDateTime start = Instant.parse(String.valueOf(data.get("startsAt")))
                .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        String place = data.get("landmark") == null ? "" : String.valueOf(data.get("landmark"));
        String date = date(start, lang);
        String when = time(start.toLocalTime(), lang);
        boolean am = lang.equals("am");
        if (code.equals(Notifier.WAITLIST_OFFER)) {
            ZonedDateTime until =
                    Instant.parse(String.valueOf(data.get("expiresAt"))).atZone(start.getZone());
            String link = data.get("web") + "/" + lang + "/account/waitlist/" + data.get("entryId");
            String hold = time(until.toLocalTime(), lang);
            String offer = am
                    ? business + "፦ ቦታ ተገኝቷል፤ " + date + "፣ " + when + "። እስከ " + hold + " ድረስ ይያዙት፦ " + link
                    : business + ": a time opened up on " + date + ", " + when + ". Book it by " + hold + ": " + link;
            return new Message(am ? business + " · የተጠባባቂ ዝርዝር" : business + " · waitlist", offer);
        }
        String text = switch (code) {
            case Notifier.CONFIRMED ->
                am
                        ? business + "፦ ቀጠሮዎ " + ref + " ተረጋግጧል። " + date + "፣ " + when + "።" + suffix(place, am)
                        : business + ": your booking " + ref + " is confirmed for " + date + ", " + when + "."
                                + suffix(place, am);
            case Notifier.REQUESTED ->
                am
                        ? business + " የቀጠሮ ጥያቄዎን " + ref + " (" + date + "፣ " + when + ") ተቀብሏል። በቅርቡ ያረጋግጣሉ።"
                        : business + " received your booking request " + ref + " for " + date + ", " + when
                                + ". They will confirm it soon.";
            case Notifier.DECLINED ->
                am
                        ? business + " የቀጠሮ ጥያቄዎን " + ref + " (" + date + "፣ " + when
                                + ") መቀበል አልቻለም። እባክዎ ሌላ ሰዓት ይምረጡ።"
                        : business + " could not accept your booking request " + ref + " for " + date + ", " + when
                                + ". Please choose another time.";
            case Notifier.EXPIRED ->
                am
                        ? business + " ለቀጠሮ ጥያቄዎ " + ref + " (" + date + "፣ " + when
                                + ") በጊዜው ምላሽ አልሰጠም። እባክዎ ሌላ ሰዓት ይምረጡ።"
                        : business + " did not answer your booking request " + ref + " for " + date + ", " + when
                                + " in time. Please choose another time.";
            case Notifier.CANCELLED ->
                am
                        ? business + " ላይ የነበረዎት ቀጠሮ " + ref + " (" + date + "፣ " + when + ") ተሰርዟል።"
                        : "Your booking " + ref + " at " + business + " on " + date + ", " + when + " is cancelled.";
            case Notifier.PAYMENT_LINK -> {
                String amount = birr(Long.parseLong(String.valueOf(data.get("paymentMinor"))), am);
                String url = String.valueOf(data.get("url"));
                boolean balance = "BALANCE".equals(data.get("kind"));
                ZonedDateTime until = Instant.parse(String.valueOf(data.get("linkExpires")))
                        .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
                String by = date(until, lang) + ", " + time(until.toLocalTime(), lang);
                yield am
                        ? business + "፦ "
                                + (balance
                                        ? "የቀጠሮ " + ref + " ቀሪ ሂሳብ "
                                        : "ቀጠሮዎን " + ref + " (" + date + "፣ " + when + ") ለማረጋገጥ ")
                                + amount + " ይክፈሉ፦ " + url + " (እስከ " + by + " ድረስ ክፍት ነው)።"
                        : business + ": pay " + amount
                                + (balance
                                        ? " to settle the balance of booking " + ref
                                        : " to confirm your booking " + ref + " on " + date + ", " + when)
                                + ": " + url + " (open until " + by + ")";
            }
            case Notifier.REFUND_CREDITED -> {
                String amount = birr(Long.parseLong(String.valueOf(data.get("refundMinor"))), am);
                yield am
                        ? business + "፦ " + amount + " ለቀጠሮ " + ref
                                + " በስጦታ ካርድዎ ላይ ወይም በሒሳብዎ ውስጥ ተመልሷል። ቀጣይ ቀጠሮ ሲይዙ መጠቀም ይችላሉ።"
                        : business + ": " + amount + " is back with you for booking " + ref
                                + ", on your gift card or in your balance. You can use it when you pay for your next booking.";
            }
            case Notifier.REFUND_SENT -> {
                String amount = birr(Long.parseLong(String.valueOf(data.get("refundMinor"))), am);
                yield am
                        ? business + "፦ " + amount + " ተመላሽ ተልኳል። ቀጠሮ " + ref + "።"
                        : business + ": " + amount + " was refunded to you for booking " + ref + ".";
            }
            case Notifier.REFUND_REQUEST_DECIDED -> {
                boolean approved = "APPROVED".equals(String.valueOf(data.get("decision")));
                String note = String.valueOf(data.getOrDefault("note", "")).strip();
                if (approved) {
                    String amount = birr(Long.parseLong(String.valueOf(data.get("refundMinor"))), am);
                    yield am
                            ? business + "፦ ለቀጠሮ " + ref + " የጠየቁት ተመላሽ ተፈቅዷል፤ " + amount + " ወደ እርስዎ በመመለስ ላይ ነው።"
                            : business + ": your refund request for booking " + ref + " was approved. " + amount
                                    + " is on its way back to you.";
                }
                yield am
                        ? business + "፦ ለቀጠሮ " + ref + " የጠየቁት ተመላሽ አልተፈቀደም።" + (note.isEmpty() ? "" : " " + note)
                        : business + ": we could not refund booking " + ref + "." + (note.isEmpty() ? "" : " " + note);
            }
            case Notifier.RESCHEDULED ->
                am
                        ? business + "፦ ቀጠሮዎ " + ref + " ወደ " + date + "፣ " + when + " ተዛውሯል።"
                        : business + ": your booking " + ref + " is now on " + date + ", " + when + ".";
            case Notifier.REVIEW_REQUEST -> {
                String link = data.get("web") + "/" + lang + "/account/reviews";
                yield am
                        ? business + "፦ በ" + date + " የነበረው ጉብኝትዎ እንዴት ነበር? በአንድ ደቂቃ ውስጥ ደረጃ ይስጡ፦ " + link
                        : business + ": how was your visit on " + date + "? Rate it in a minute: " + link;
            }
            case Notifier.REMINDER_24H ->
                am
                        ? "ማስታወሻ፦ ነገ " + date + "፣ " + when + " በ" + business + "። ቀጠሮ " + ref + "።" + suffix(place, am)
                        : "Reminder: " + business + " tomorrow, " + date + " at " + when + ". Booking " + ref + "."
                                + suffix(place, am);
            case Notifier.REMINDER_2H ->
                am
                        ? "ማስታወሻ፦ ዛሬ " + when + " በ" + business + "። ቀጠሮ " + ref + "።"
                        : "Reminder: " + business + " today at " + when + ". Booking " + ref + ".";
            default -> throw new IllegalArgumentException("No text for " + code);
        };
        String subject = am ? business + " · ቀጠሮ " + ref : business + " · booking " + ref;
        return new Message(subject, text);
    }

    /** What the business hears about a booking a customer made, asked for or cancelled (plan 8.4). */
    private static Message forBusiness(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String ref = String.valueOf(data.get("reference"));
        String customer = String.valueOf(data.get("customer"));
        ZonedDateTime start = Instant.parse(String.valueOf(data.get("startsAt")))
                .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        String when = date(start, lang) + (am ? "፣ " : ", ") + staffTime(start.toLocalTime(), lang);
        String services = data.get("services") instanceof java.util.List<?> list
                ? list.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(", "))
                : "";
        String with = data.get("staff") instanceof java.util.List<?> staff && !staff.isEmpty()
                ? (am ? " (" : " with ")
                        + staff.stream()
                                .map(String::valueOf)
                                .distinct()
                                .collect(java.util.stream.Collectors.joining(", "))
                        + (am ? ")" : "")
                : "";
        String link = data.get("web") + "/" + lang + "/business/o/" + data.get("orgId") + "/calendar";
        return switch (code) {
            case Notifier.BOOKING_NEW ->
                am
                        ? new Message(
                                business + " · አዲስ ቀጠሮ " + ref,
                                business + "፦ አዲስ ቀጠሮ " + ref + " ከ" + customer + "፦ " + services + "፣ " + when + with
                                        + "። " + link)
                        : new Message(
                                business + " · new booking " + ref,
                                business + ": new booking " + ref + " from " + customer + ": " + services + " on "
                                        + when + with + ". " + link);
            case Notifier.BOOKING_REQUEST ->
                am
                        ? new Message(
                                business + " · የቀጠሮ ጥያቄ " + ref,
                                business + "፦ የቀጠሮ ጥያቄ " + ref + " ከ" + customer + "፦ " + services + "፣ " + when + with
                                        + "። ይቀበሉ ወይም አይቀበሉ፦ " + link)
                        : new Message(
                                business + " · booking request " + ref,
                                business + ": booking request " + ref + " from " + customer + ": " + services + " on "
                                        + when + with + ". Accept or decline: " + link);
            case Notifier.BOOKING_CANCELLED ->
                am
                        ? new Message(
                                business + " · ቀጠሮ ተሰርዟል " + ref,
                                business + "፦ " + customer + " ቀጠሮ " + ref + " (" + services + "፣ " + when + ") ሰርዘዋል።")
                        : new Message(
                                business + " · booking cancelled " + ref,
                                business + ": " + customer + " cancelled booking " + ref + " (" + services + ", " + when
                                        + ").");
            default -> throw new IllegalArgumentException("No text for " + code);
        };
    }

    /** Messages about reviews and about being on the marketplace (plan 8.3 and 8.1), to the business or the author. */
    private static Message discovery(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String place = String.valueOf(data.get("place"));
        String reason = data.get("reason") == null ? "" : String.valueOf(data.get("reason"));
        String why = reason.isBlank() ? "" : (am ? " ምክንያት፦ " : " Reason: ") + reason + (am ? "።" : ".");
        return switch (code) {
            case Notifier.REVIEW_RECEIVED -> {
                String link = data.get("web") + "/" + lang + "/business/o/" + data.get("orgId") + "/reviews";
                String rating = String.valueOf(data.get("rating"));
                yield am
                        ? new Message(
                                business + " · አዲስ ግምገማ",
                                business + "፦ ለ" + place + " አዲስ የ" + rating + " ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦ " + link)
                        : new Message(
                                business + " · new review",
                                business + ": a new " + rating + "-star review for " + place + ". Read and reply: "
                                        + link);
            }
            case Notifier.REVIEW_EVENT_RECEIVED -> {
                String link =
                        data.get("web") + "/" + lang + "/business/o/" + data.get("orgId") + "/reviews?scope=events";
                String rating = String.valueOf(data.get("rating"));
                yield am
                        ? new Message(
                                business + " · አዲስ የዝግጅት ግምገማ",
                                business + "፦ ለዝግጅቱ «" + place + "» አዲስ የ" + rating + " ኮከብ ግምገማ ደርሷል። ያንብቡና ይመልሱ፦ "
                                        + link)
                        : new Message(
                                business + " · new event review",
                                business + ": a new " + rating + "-star review of the event \"" + place
                                        + "\". Read and reply: " + link);
            }
            case Notifier.REVIEW_REMOVED ->
                am
                        ? new Message(
                                business + " · ግምገማ ወርዷል",
                                "ቢቨንት ለ" + business + " (" + place + ") የጻፉትን ግምገማ አውርዶታል። አይቆጠርም፤ መለወጥም አይቻልም።" + why)
                        : new Message(
                                business + " · review taken down",
                                "Beavent took down your review of " + business + " (" + place
                                        + "). It no longer counts and cannot be changed." + why);
            case Notifier.REVIEW_RESTORED ->
                am
                        ? new Message(
                                business + " · ግምገማ ተመልሷል", "ለ" + business + " (" + place + ") የጻፉት ግምገማ እንደገና ታይቷል።")
                        : new Message(
                                business + " · review back",
                                "Your review of " + business + " (" + place + ") is showing again.");
            case Notifier.REVIEW_REPORT_OUTCOME ->
                "HIDE".equals(data.get("decision"))
                        ? (am
                                ? new Message(
                                        business + " · ግምገማ ወርዷል", business + "፦ ያሳወቁት የ" + place + " ግምገማ በቢቨንት ወርዷል።")
                                : new Message(
                                        business + " · review taken down",
                                        business + ": Beavent took down the review you reported for " + place + "."))
                        : (am
                                ? new Message(
                                        business + " · ግምገማ ቀጥሏል",
                                        business + "፦ ያሳወቁትን የ" + place + " ግምገማ ቢቨንት መርምሮ እንዲቆይ ወስኗል።")
                                : new Message(
                                        business + " · review kept",
                                        business + ": Beavent looked at the review you reported for " + place
                                                + " and kept it."));
            case Notifier.MARKETPLACE_CHANGED -> {
                String status = String.valueOf(data.get("status"));
                yield switch (status) {
                    case "LISTED" ->
                        am
                                ? new Message(
                                        business + " · በቢቨንት",
                                        business + "፦ አሁን በቢቨንት ላይ ተዘርዝረዋል። ሰዎች በፍለጋ ሊያገኟችሁ ይችላሉ።")
                                : new Message(
                                        business + " · on Beavent",
                                        business + " is now listed on Beavent. People can find you in search.");
                    case "DELISTED" ->
                        am
                                ? new Message(
                                        business + " · ከቢቨንት ወርዷል", "ቢቨንት " + business + "ን ከገበያ ቦታው አውርዶታል።" + why)
                                : new Message(
                                        business + " · taken off Beavent",
                                        "Beavent took " + business + " off the marketplace." + why);
                    default ->
                        am
                                ? new Message(
                                        business + " · ጥያቄ ተመልሷል",
                                        "ቢቨንት " + business + " ለመዘርዘር ያቀረቡትን ጥያቄ መልሶታል።" + why)
                                : new Message(
                                        business + " · request sent back",
                                        "Beavent sent back the request to list " + business + "." + why);
                };
            }
            default -> throw new IllegalArgumentException("No text for " + code);
        };
    }

    /** The people who manage payouts hear that the account changed and when payouts to it start (plan 3.4). */
    private static Message payoutChanged(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String account = data.get("institution") + " " + data.get("last4");
        ZonedDateTime from = Instant.parse(String.valueOf(data.get("allowedAfter")))
                .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        String when = date(from, lang) + "፣ " + time(from.toLocalTime(), lang);
        return am
                ? new Message(
                        business + " · የክፍያ መቀበያ መለያ",
                        business + "፦ የክፍያ መቀበያ መለያው ወደ " + account + " ተቀይሯል። ክፍያ ወደዚህ መለያ መላክ የሚጀምረው ከ" + when
                                + " በኋላ ነው። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ ያሳውቁን።")
                : new Message(
                        business + " · payout account",
                        business + ": the payout account was changed to " + account + ". Payouts to it start after "
                                + date(from, lang) + ", " + time(from.toLocalTime(), lang)
                                + ". If this wasn't you, tell us right away.");
    }

    /** A gift card for the recipient: who sent it, how much, the code, until when, and where to use it (plan 3.8). */
    private static Message giftCardReceived(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String sender = String.valueOf(data.get("sender"));
        String amount = birr(Long.parseLong(String.valueOf(data.get("amountMinor"))), am);
        String note = String.valueOf(data.get("message"));
        String until = String.valueOf(data.get("expiresAt"));
        String valid = "";
        if (!until.isBlank()) {
            ZonedDateTime z = Instant.parse(until).atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
            valid = am ? " እስከ " + date(z, lang) + " ድረስ ያገለግላል።" : " Valid until " + date(z, lang) + ".";
        }
        String quote = note.isBlank() ? "" : " «" + note + "»";
        String url = String.valueOf(data.get("venueUrl"));
        String code = String.valueOf(data.get("code"));
        return am
                ? new Message(
                        business + " · የስጦታ ካርድ",
                        (sender.isBlank()
                                        ? "የ" + business + " የስጦታ ካርድ ተሰጥቶዎታል፦ "
                                        : sender + " የ" + business + " የስጦታ ካርድ ልኮልዎታል፦ ")
                                + amount + "። ኮድ፦ " + code + "።" + quote + valid
                                + " ቀጠሮ ሲይዙ በክፍያ ላይ ይጠቀሙት፦ " + url)
                : new Message(
                        business + " · gift card",
                        (sender.isBlank()
                                        ? "You have been given a gift card for " + business + ": "
                                        : sender + " sent you a gift card for " + business + ": ")
                                + amount + ". Code: " + code + "." + quote + valid
                                + " Use it when you pay for a booking: " + url);
    }

    /** The receipt of a sale, with the link that opens it (plan 4.3). */
    /** An event or one of its dates was cancelled, or a date moved (plan 6.6): what it means for the tickets and the money. */
    @SuppressWarnings("unchecked")
    private static Message eventNotice(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        Map<String, Object> titles = (Map<String, Object>) data.get("titles");
        Object title = titles.get(lang);
        if (title == null) title = titles.get(String.valueOf(data.get("sourceLanguage")));
        if (title == null) title = titles.values().iterator().next();
        ZonedDateTime start = Instant.parse(String.valueOf(data.get("startsAt")))
                .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        String when = date(start, lang) + (am ? "፣ " : ", ") + staffTime(start.toLocalTime(), lang);
        boolean paid = Long.parseLong(String.valueOf(data.get("paidMinor"))) > 0;
        String amount = birr(Long.parseLong(String.valueOf(data.get("paidMinor"))), am);
        String order = String.valueOf(data.get("orderNumber"));
        String link = String.valueOf(data.get("eventUrl")).replace("{lang}", lang);
        if (code.equals(EventNotifier.CANCELLED)) {
            return am
                    ? new Message(
                            business + " · ተሰርዟል",
                            business + "፦ «" + title + "» (" + when + ") ተሰርዟል። ትኬቶችዎ (ትዕዛዝ " + order
                                    + ") ከዚህ በኋላ አያገለግሉም።" + (paid ? " " + amount + " ወደ እርስዎ ይመለሳል።" : ""))
                    : new Message(
                            business + " · cancelled",
                            business + ": \"" + title + "\" (" + when + ") is cancelled. Your tickets (order " + order
                                    + ") are no longer valid."
                                    + (paid ? " " + amount + " is being refunded to you." : ""));
        }
        ZonedDateTime before =
                Instant.parse(String.valueOf(data.get("oldStartsAt"))).atZone(start.getZone());
        String was = date(before, lang) + (am ? "፣ " : ", ") + time(before.toLocalTime(), lang);
        String until = null;
        if (data.get("refundUntil") != null) {
            ZonedDateTime end =
                    Instant.parse(String.valueOf(data.get("refundUntil"))).atZone(start.getZone());
            until = date(end, lang);
        }
        return am
                ? new Message(
                        business + " · ተዛውሯል",
                        business + "፦ «" + title + "» ከ" + was + " ወደ " + when + " ተዛውሯል። ትኬቶችዎ (ትዕዛዝ " + order
                                + ") አሁንም ያገለግላሉ።"
                                + (until == null ? "" : " መገኘት ካልቻሉ እስከ " + until + " ድረስ ገንዘብዎን መመለስ ይችላሉ።")
                                + " " + link)
                : new Message(
                        business + " · moved",
                        business + ": \"" + title + "\" has moved from " + was + " to " + when
                                + ". Your tickets (order "
                                + order + ") stay valid."
                                + (until == null
                                        ? ""
                                        : " Cannot come? You can ask for your money back until " + until + ".")
                                + " " + link);
    }

    /** One date of a class has another instructor or room; the tickets stay valid (plan 6.7). */
    @SuppressWarnings("unchecked")
    private static Message classChanged(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        Map<String, Object> titles = (Map<String, Object>) data.get("titles");
        Object title = titles.get(lang);
        if (title == null) title = titles.get(String.valueOf(data.get("sourceLanguage")));
        if (title == null) title = titles.values().iterator().next();
        ZonedDateTime start = Instant.parse(String.valueOf(data.get("startsAt")))
                .atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        String when = date(start, lang) + (am ? "፣ " : ", ") + staffTime(start.toLocalTime(), lang);
        String link = String.valueOf(data.get("eventUrl")).replace("{lang}", lang);
        Object instructor = data.get("instructorName");
        Object room = data.get("roomName");
        String change;
        if (instructor != null && room != null) {
            change = am
                    ? "አስተማሪው " + instructor + "፣ ክፍሉ " + room + " ነው"
                    : "is taught by " + instructor + " in " + room;
        } else if (instructor != null) {
            change = am ? "አስተማሪው " + instructor + " ነው" : "is taught by " + instructor;
        } else {
            change = am ? "ክፍሉ " + room + " ነው" : "is in " + room;
        }
        return am
                ? new Message(
                        business + " · የክፍል ለውጥ",
                        business + "፦ «" + title + "» (" + when + ") " + change + "። ትኬትዎ አሁንም ያገለግላል። " + link)
                : new Message(
                        business + " · class change",
                        business + ": \"" + title + "\" on " + when + " " + change + ". Your ticket stays valid. "
                                + link);
    }

    private static Message receiptSent(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String number = String.valueOf(data.get("number"));
        String amount = birr(Long.parseLong(String.valueOf(data.get("totalMinor"))), am);
        String link = data.get("web") + "/" + lang + "/receipt/" + data.get("token");
        return am
                ? new Message(
                        business + " · ደረሰኝ " + number,
                        business + "፦ ደረሰኝ " + number + "፣ " + amount + "። ለማየት ወይም ለማተም፦ " + link)
                : new Message(
                        business + " · receipt " + number,
                        business + ": receipt " + number + ", " + amount + ". View or print it: " + link);
    }

    /** A payout was paid, or did not go through (plan 3.5). */
    private static Message payoutOutcome(boolean paid, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String account = data.get("institution") + " " + data.get("last4");
        String amount = birr(Long.parseLong(String.valueOf(data.get("amountMinor"))), am);
        String note = String.valueOf(data.get("note"));
        if (paid) {
            return am
                    ? new Message(business + " · ክፍያ ተልኳል", business + "፦ " + amount + " ወደ " + account + " ተልኳል።")
                    : new Message(
                            business + " · payout sent", business + ": " + amount + " was sent to " + account + ".");
        }
        String why = note.isBlank() ? "" : (am ? " ምክንያት፦ " : " Reason: ") + note + (am ? "።" : ".");
        return am
                ? new Message(
                        business + " · ክፍያ አልተላከም",
                        business + "፦ ወደ " + account + " የተዘጋጀው የ" + amount
                                + " ክፍያ አልተላከም። ገንዘቡ በሒሳብዎ ውስጥ ነው፤ እንደገና ይሞከራል።" + why)
                : new Message(
                        business + " · payout not sent",
                        business + ": the " + amount + " payout to " + account
                                + " did not go through. The money is still yours and will be tried again." + why);
    }

    /** "Br 1,250" or "Br 88.50": whole birr without decimals (docs/design: never .00). */
    static String birr(long minor, boolean am) {
        String number = minor % 100 == 0
                ? String.format(Locale.ENGLISH, "%,d", minor / 100)
                : String.format(Locale.ENGLISH, "%,d.%02d", minor / 100, minor % 100);
        return (am ? "ብር " : "Br ") + number;
    }

    private static String suffix(String place, boolean am) {
        return place.isBlank() ? "" : " " + place + (am ? "።" : ".");
    }

    /** "ኅዳር 18 ቀን 2019 ዓ.ም." (Ethiopian calendar, Amharic) or "Fri 27 Nov". */
    static String date(ZonedDateTime start, String lang) {
        return lang.equals("am")
                ? EthiopianCalendar.format(EthiopianCalendar.fromGregorian(start.toLocalDate()), "am")
                : start.format(DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH));
    }

    /** "ጠዋት 4:00 (10:00 AM)" in Amharic, "10:00 AM (4:00 in the morning)" otherwise. */
    /** The 24-hour clock staff read (owner decision Q7, doc 06 §2.1) with the Ethiopian reading beside it: "14:30 (8:30 ቀን)". */
    static String staffTime(LocalTime time, String lang) {
        String ethiopian = EthiopianCalendar.formatTime(EthiopianCalendar.toEthiopianTime(time), lang);
        String clock = String.format("%02d:%02d", time.getHour(), time.getMinute());
        return lang.equals("am") ? ethiopian + " (" + clock + ")" : clock + " (" + ethiopian + ")";
    }

    static String time(LocalTime time, String lang) {
        String ethiopian = EthiopianCalendar.formatTime(EthiopianCalendar.toEthiopianTime(time), lang);
        int h12 = time.getHour() % 12 == 0 ? 12 : time.getHour() % 12;
        String clock = h12 + ":" + String.format("%02d", time.getMinute()) + (time.getHour() < 12 ? " AM" : " PM");
        return lang.equals("am") ? ethiopian + " (" + clock + ")" : clock + " (" + ethiopian + ")";
    }
}
