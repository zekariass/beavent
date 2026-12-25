package com.beavent.backend.comms.internal;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Locale;
import java.util.Map;

/**
 * The messages about event vendors (docs/11 §6), in Amharic and English: a new quote request and its outcome for the
 * vendor, a quote, a decline, a confirmed or cancelled booking for the customer. Short enough for one or two SMS.
 * Native-speaker review is pending before launch (doc 06).
 */
final class VendorTexts {

    static final String LEAD_NEW = "VENDOR_LEAD_NEW";
    static final String QUOTE_RECEIVED = "VENDOR_QUOTE_RECEIVED";
    static final String QUOTE_DECLINED = "VENDOR_QUOTE_DECLINED";
    static final String BOOKING_CONFIRMED = "VENDOR_BOOKING_CONFIRMED";
    static final String LEAD_WON = "VENDOR_LEAD_WON";
    static final String LEAD_LOST = "VENDOR_LEAD_LOST";
    static final String LEAD_WITHDRAWN = "VENDOR_LEAD_WITHDRAWN";
    static final String CANCELLED_BY_CUSTOMER = "VENDOR_BOOKING_CANCELLED_BY_CUSTOMER";
    static final String CANCELLED_BY_VENDOR = "VENDOR_BOOKING_CANCELLED_BY_VENDOR";
    /** To the customer: platform staff cancelled the booking (on behalf of either side). */
    static final String CANCELLED_BY_BEAVENT = "VENDOR_BOOKING_CANCELLED_BY_BEAVENT";
    /** To the vendor's team: platform staff cancelled one of its bookings. */
    static final String LEAD_CANCELLED_BY_BEAVENT = "VENDOR_LEAD_CANCELLED_BY_BEAVENT";
    /** To the vendor's managers: staff suspended the listing (with the reason) or lifted the suspension. */
    static final String LISTING_SUSPENDED = "VENDOR_LISTING_SUSPENDED";

    static final String LISTING_RESTORED = "VENDOR_LISTING_RESTORED";

    private VendorTexts() {}

    private static String day(Map<String, Object> data, String field, String lang) {
        ZonedDateTime at = LocalDate.parse(String.valueOf(data.get(field)))
                .atStartOfDay(ZoneId.of(String.valueOf(data.getOrDefault("timezone", "Africa/Addis_Ababa"))));
        return Texts.date(at, lang);
    }

    private static String money(Object minor, Object currency, boolean am) {
        long amount = Long.parseLong(String.valueOf(minor));
        String c = String.valueOf(currency);
        if (c.equals("ETB")) return Texts.birr(amount, am);
        return c + " "
                + (amount % 100 == 0
                        ? String.format(Locale.ENGLISH, "%,d", amount / 100)
                        : String.format(Locale.ENGLISH, "%,d.%02d", amount / 100, amount % 100));
    }

    @SuppressWarnings("unchecked")
    private static String category(Map<String, Object> data, String lang) {
        Object c = data.get("category");
        if (c instanceof Map<?, ?> names) {
            Object name = ((Map<String, Object>) names).get(lang);
            if (name == null) name = ((Map<String, Object>) names).get("en");
            if (name != null) return String.valueOf(name);
        }
        return lang.equals("am") ? "አገልግሎት" : "Event service";
    }

    static Texts.Message render(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String vendor = String.valueOf(data.getOrDefault("vendorName", ""));
        return switch (code) {
            case LEAD_NEW -> {
                String date = day(data, "eventOn", lang);
                String what = category(data, lang);
                Object guests = data.get("guests");
                yield am
                        ? new Texts.Message(
                                "አዲስ የዋጋ ጥያቄ",
                                "አዲስ የዋጋ ጥያቄ፦ " + what + "፣ " + guests + " እንግዶች፣ " + date + "። እባክዎ በአንድ ቀን ውስጥ ይመልሱ።")
                        : new Texts.Message(
                                "New quote request",
                                "New quote request: " + what + ", " + guests + " guests, " + date
                                        + ". Please reply within a day.");
            }
            case QUOTE_RECEIVED -> {
                String date = day(data, "eventOn", lang);
                String total = money(data.get("totalMinor"), data.get("currency"), am);
                yield am
                        ? new Texts.Message(
                                vendor + " ዋጋ ልኮልዎታል",
                                vendor + " ለ" + date + " ዝግጅትዎ " + total + " ዋጋ ልኮልዎታል። በBeavent ያወዳድሩ እና ይቀበሉ።")
                        : new Texts.Message(
                                "A quote from " + vendor,
                                vendor + " sent you a quote of " + total + " for " + date
                                        + ". Compare and accept it in Beavent.");
            }
            case QUOTE_DECLINED ->
                am
                        ? new Texts.Message(vendor + " አይችልም", vendor + " ዝግጅትዎን መውሰድ አይችልም። ሌሎች ጥያቄዎችዎ ክፍት ናቸው።")
                        : new Texts.Message(
                                vendor + " cannot take it",
                                vendor + " cannot take your event. Your other requests are still open.");
            case BOOKING_CONFIRMED -> {
                String date = day(data, "eventOn", lang);
                String deposit = money(data.get("depositMinor"), data.get("currency"), am);
                long rest = Long.parseLong(String.valueOf(data.get("balanceMinor")));
                String balance = money(rest, data.get("currency"), am);
                String due = day(data, "balanceDueOn", lang);
                String text = am
                        ? vendor + " ለ" + date + " ተይዟል። ቀብድ " + deposit + " ተከፍሏል"
                                + (rest > 0 ? "፤ ቀሪው " + balance + " እስከ " + due + " ይከፈላል።" : "። ሙሉ በሙሉ ተከፍሏል።")
                        : vendor + " is booked for " + date + ". Deposit of " + deposit + " paid"
                                + (rest > 0
                                        ? "; the rest, " + balance + ", is due by " + due + "."
                                        : ". Paid in full.");
                yield new Texts.Message(am ? vendor + " ተይዟል" : vendor + " is booked", text);
            }
            case LEAD_WON -> {
                String date = day(data, "eventOn", lang);
                String customer = String.valueOf(data.getOrDefault("customerName", ""));
                yield am
                        ? new Texts.Message("ዋጋዎ ተቀባይነት አግኝቷል", customer + " ለ" + date + " ያቀረቡትን ዋጋ ተቀብለው ቀብድ ከፍለዋል።")
                        : new Texts.Message(
                                "Your quote was accepted",
                                customer + " accepted your quote for " + date + " and paid the deposit.");
            }
            case LEAD_LOST -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message("ሌላ አቅራቢ ተመርጧል", "የ" + date + " ደንበኛው ሌላ አቅራቢ መርጠዋል።")
                        : new Texts.Message(
                                "Someone else was chosen", "The customer for " + date + " chose someone else.");
            }
            case LEAD_WITHDRAWN -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message("ጥያቄው ተነስቷል", "የ" + date + " የዋጋ ጥያቄ በደንበኛው ተነስቷል።")
                        : new Texts.Message(
                                "Request withdrawn", "The customer withdrew the quote request for " + date + ".");
            }
            case CANCELLED_BY_CUSTOMER -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message("ቦታ ማስያዣ ተሰርዟል", "ደንበኛው የ" + date + " ቦታ ማስያዣውን ሰርዘዋል።")
                        : new Texts.Message(
                                "Booking cancelled", "The customer cancelled the booking for " + date + ".");
            }
            case CANCELLED_BY_VENDOR -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message(
                                vendor + " ሰርዟል", vendor + " የ" + date + " ቦታ ማስያዣዎን ሰርዟል። የከፈሉት በሙሉ ይመለስልዎታል።")
                        : new Texts.Message(
                                vendor + " cancelled",
                                vendor + " cancelled your booking for " + date
                                        + ". Everything you paid is coming back to you.");
            }
            case CANCELLED_BY_BEAVENT -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message(
                                "የ" + vendor + " ቦታ ማስያዣ ተሰርዟል",
                                "Beavent ከ" + vendor + " ጋር የነበረዎትን የ" + date
                                        + " ቦታ ማስያዣ ሰርዟል። የሚመለስልዎት ገንዘብ ካለ ይላክልዎታል።")
                        : new Texts.Message(
                                "Booking with " + vendor + " cancelled",
                                "Beavent cancelled your booking with " + vendor + " for " + date
                                        + ". Any money due back to you is on its way.");
            }
            case LEAD_CANCELLED_BY_BEAVENT -> {
                String date = day(data, "eventOn", lang);
                yield am
                        ? new Texts.Message("ቦታ ማስያዣው በBeavent ተሰርዟል", "Beavent የ" + date + " ቦታ ማስያዣውን ሰርዟል።")
                        : new Texts.Message(
                                "Booking cancelled by Beavent", "Beavent cancelled the booking for " + date + ".");
            }
            case LISTING_SUSPENDED -> {
                // The reason staff wrote, cut short enough for the message to fit two SMS.
                String reason = String.valueOf(data.getOrDefault("reason", "")).strip();
                if (reason.length() > 100) reason = reason.substring(0, 99).strip() + "…";
                yield am
                        ? new Texts.Message(
                                "ዝርዝርዎ ታግዷል",
                                "Beavent የ" + vendor + " ዝርዝርን አግዷል"
                                        + (reason.isEmpty() ? "" : "፦ " + reason)
                                        + "። እስኪነሳ ድረስ ደንበኞች ሊያገኙዎት ወይም ሊጠይቁዎት አይችሉም። የተረጋገጡ ቦታ ማስያዣዎችዎ ይቀጥላሉ።")
                        : new Texts.Message(
                                "Your listing is suspended",
                                "Beavent suspended the listing of " + vendor
                                        + (reason.isEmpty() ? "" : ": " + reason)
                                        + ". Customers cannot find or ask you until it is lifted."
                                        + " Your confirmed bookings stand.");
            }
            case LISTING_RESTORED ->
                am
                        ? new Texts.Message(
                                "ዝርዝርዎ ተመልሷል", "Beavent የ" + vendor + " እገዳን አንስቷል። ደንበኞች እንደገና ሊያገኙዎት እና ሊጠይቁዎት ይችላሉ።")
                        : new Texts.Message(
                                "Your listing is back",
                                "Beavent lifted the suspension of " + vendor
                                        + ". Customers can find and ask you again.");
            default -> throw new IllegalArgumentException("No text for " + code);
        };
    }
}
