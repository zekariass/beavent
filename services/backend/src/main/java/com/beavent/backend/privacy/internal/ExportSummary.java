package com.beavent.backend.privacy.internal;

import java.util.List;
import java.util.Map;

/**
 * The readable half of a person's download: one HTML page, in Amharic or English, with a heading per section and a
 * table of its rows (field names as in the JSON file). Self-contained (no script, no link, no remote font), so it
 * opens offline in any browser. Native-speaker review of the Amharic headings is pending, like the other texts.
 */
final class ExportSummary {

    private ExportSummary() {}

    private static final Map<String, String[]> TITLES = Map.ofEntries(
            Map.entry("profile", new String[] {"መገለጫ", "Profile"}),
            Map.entry("addresses", new String[] {"አድራሻዎች", "Addresses"}),
            Map.entry("signInMethods", new String[] {"የመግቢያ መንገዶች", "Ways you sign in"}),
            Map.entry("contactChanges", new String[] {"የስልክ እና የኢሜይል ለውጦች", "Phone and email changes"}),
            Map.entry("legalAcceptances", new String[] {"የተቀበሏቸው ውሎች", "Terms you accepted"}),
            Map.entry("notificationSettings", new String[] {"የማሳወቂያ ምርጫዎች", "Notification settings"}),
            Map.entry("messagePreferences", new String[] {"የመልዕክት ምርጫዎች", "Message preferences"}),
            Map.entry("sessions", new String[] {"የገቡባቸው ጊዜያት", "Sign-ins"}),
            Map.entry("devices", new String[] {"መሣሪያዎች", "Devices"}),
            Map.entry("bookings", new String[] {"ቀጠሮዎች", "Bookings"}),
            Map.entry("orders", new String[] {"ትዕዛዞች", "Orders"}),
            Map.entry("tickets", new String[] {"ትኬቶች", "Tickets"}),
            Map.entry("ticketTransfers", new String[] {"የትኬት ዝውውሮች", "Ticket transfers"}),
            Map.entry("payments", new String[] {"ክፍያዎች", "Payments"}),
            Map.entry("refunds", new String[] {"ተመላሽ ገንዘቦች", "Refunds"}),
            Map.entry("refundRequests", new String[] {"የተመላሽ ገንዘብ ጥያቄዎች", "Refund requests"}),
            Map.entry("giftCards", new String[] {"የስጦታ ካርዶች", "Gift cards"}),
            Map.entry("accountCredit", new String[] {"ቀሪ ሂሳብ", "Account credit"}),
            Map.entry("reviews", new String[] {"ግምገማዎች", "Reviews"}),
            Map.entry("following", new String[] {"የሚከተሏቸው", "Following"}),
            Map.entry("saved", new String[] {"የተቀመጡ", "Saved"}),
            Map.entry("inbox", new String[] {"የመልዕክት ሳጥን", "Inbox"}),
            Map.entry("waitlist", new String[] {"የመጠባበቂያ ዝርዝር", "Waitlist"}),
            Map.entry("saleReminders", new String[] {"የሽያጭ ማስታወሻዎች", "Sale reminders"}),
            Map.entry("vendorQuoteRequests", new String[] {"የዋጋ ጥያቄዎች", "Quote requests"}),
            Map.entry("vendorQuotes", new String[] {"የተላኩልዎ ዋጋዎች", "Quotes you received"}),
            Map.entry("vendorBookings", new String[] {"የአገልግሎት ሰጪ ቦታ ማስያዣዎች", "Vendor bookings"}),
            Map.entry("memberships", new String[] {"የቡድን አባልነቶች", "Team memberships"}),
            Map.entry("businessClientCards", new String[] {"እርስዎን የሚያውቁ ንግዶች", "Businesses that have you as a client"}),
            Map.entry("supportCases", new String[] {"የድጋፍ ጥያቄዎች", "Support requests"}),
            Map.entry("privacyRequests", new String[] {"የግላዊነት ጥያቄዎች", "Privacy requests"}));

    static String render(Map<String, Object> data, String language) {
        boolean am = "am".equals(language);
        StringBuilder html = new StringBuilder(16_384);
        html.append("<!DOCTYPE html><html lang=\"")
                .append(am ? "am" : "en")
                .append("\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">")
                .append("<title>")
                .append(am ? "የእርስዎ የቢቨንት መረጃ" : "Your Beavent data")
                .append("</title><style>")
                .append("body{font-family:system-ui,'Noto Sans Ethiopic',sans-serif;margin:32px 16px;line-height:1.5;")
                .append(am ? "line-height:1.7;" : "")
                .append("}table{border-collapse:collapse;margin:12px 0 32px}td,th{border-bottom:1px solid #ddd;")
                .append("padding:4px 12px 4px 0;text-align:start;vertical-align:top;font-size:14px}th{font-weight:600}")
                .append("</style></head><body>");
        html.append("<h1>").append(am ? "የእርስዎ የቢቨንት መረጃ" : "Your Beavent data").append("</h1>");
        html.append("<p>")
                .append(
                        am
                                ? "ይህ ገጽ ቢቨንት ስለ እርስዎ የያዘውን መረጃ ያሳያል። ያው መረጃ ለኮምፒውተር በሚነበብ መልኩ beavent-data.json ውስጥ አለ። ቀን፦ "
                                : "This page shows the data Beavent holds about you. The same data, for computers, is in beavent-data.json. Made on ")
                .append(escape(String.valueOf(data.get("generatedAt"))))
                .append("</p>");
        for (Map.Entry<String, Object> section : data.entrySet()) {
            String[] title = TITLES.get(section.getKey());
            if (title == null) continue;
            html.append("<h2>").append(escape(am ? title[0] : title[1])).append("</h2>");
            Object value = section.getValue();
            List<?> rows = value instanceof List<?> list ? list : value == null ? List.of() : List.of(value);
            if (rows.isEmpty()) {
                html.append("<p>").append(am ? "ምንም የለም።" : "Nothing.").append("</p>");
                continue;
            }
            html.append("<table>");
            if (rows.getFirst() instanceof Map<?, ?> first) {
                html.append("<tr>");
                first.keySet()
                        .forEach(k -> html.append("<th>")
                                .append(escape(String.valueOf(k)))
                                .append("</th>"));
                html.append("</tr>");
            }
            for (Object row : rows) {
                html.append("<tr>");
                if (row instanceof Map<?, ?> map) {
                    map.values()
                            .forEach(v -> html.append("<td>")
                                    .append(v == null ? "" : escape(String.valueOf(v)))
                                    .append("</td>"));
                }
                html.append("</tr>");
            }
            html.append("</table>");
        }
        html.append("</body></html>");
        return html.toString();
    }

    static String escape(String text) {
        StringBuilder out = new StringBuilder(text.length());
        for (char c : text.toCharArray()) {
            switch (c) {
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '&' -> out.append("&amp;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&#39;");
                default -> out.append(c);
            }
        }
        return out.toString();
    }
}
