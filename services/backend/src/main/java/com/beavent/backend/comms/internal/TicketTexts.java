package com.beavent.backend.comms.internal;

import com.beavent.backend.comms.DirectTexts;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;

/**
 * The messages about tickets (plan 6.5), in Amharic and English: "your tickets" after an order is confirmed (the serials
 * and the link to open them) and "someone sent you a ticket" (the link with its code). Short enough for one or two SMS:
 * a long list of serials is cut after three. Native-speaker review is pending before launch (doc 06).
 */
final class TicketTexts {

    private static final int SERIALS_SHOWN = 3;

    private TicketTexts() {}

    @SuppressWarnings("unchecked")
    private static String title(String lang, Map<String, Object> data) {
        Map<String, Object> titles = (Map<String, Object>) data.get("titles");
        Object title = titles.get(lang);
        if (title == null) title = titles.get(String.valueOf(data.get("sourceLanguage")));
        if (title == null) title = titles.values().iterator().next();
        return String.valueOf(title);
    }

    private static String when(ZonedDateTime at, String lang) {
        return Texts.date(at, lang) + (lang.equals("am") ? "፣ " : ", ") + Texts.time(at.toLocalTime(), lang);
    }

    private static ZonedDateTime zoned(Object instant, Map<String, Object> data) {
        return Instant.parse(String.valueOf(instant)).atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
    }

    /**
     * The link in the message. A message read in the inbox has no secret in it (the sealed link is for the person's
     * phone or mailbox), so there it leads to the offer, or to the wallet, which sign-in opens.
     */
    private static String link(String lang, Map<String, Object> data) {
        if (data.get("link") != null) return String.valueOf(data.get("link")).replace("{lang}", lang);
        String web = String.valueOf(data.get("web"));
        return data.get("transferId") != null
                ? web + "/" + lang + "/tickets/transfer/" + data.get("transferId")
                : web + "/" + lang + "/account/tickets";
    }

    static Texts.Message render(String code, String lang, Map<String, Object> data) {
        return code.equals(TicketNotifier.ISSUED) ? issued(lang, data) : offer(lang, data);
    }

    @SuppressWarnings("unchecked")
    private static Texts.Message issued(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String title = title(lang, data);
        String when = when(zoned(data.get("startsAt"), data), lang);
        List<Object> all = (List<Object>) data.get("serials");
        String serials = String.join(
                ", ", all.stream().limit(SERIALS_SHOWN).map(String::valueOf).toList());
        int more = all.size() - SERIALS_SHOWN;
        if (more > 0) serials += am ? " እና ሌሎች " + more : " and " + more + " more";
        String link = link(lang, data);
        return am
                ? new Texts.Message(
                        business + " · ትኬቶችዎ",
                        business + "፦ ወደ «" + title + "» (" + when + ") ትኬቶችዎ ዝግጁ ናቸው። ቁጥር፦ " + serials + "። ለመክፈት፦ "
                                + link)
                : new Texts.Message(
                        business + " · your tickets",
                        business + ": your " + (all.size() == 1 ? "ticket" : "tickets") + " for \"" + title + "\" ("
                                + when + ") " + (all.size() == 1 ? "is" : "are") + " ready. " + serials
                                + ". Open " + (all.size() == 1 ? "it" : "them") + ": " + link);
    }

    private static Texts.Message offer(String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String title = title(lang, data);
        ZonedDateTime start = zoned(data.get("startsAt"), data);
        String when = when(start, lang);
        String until = when(zoned(data.get("expiresAt"), data), lang);
        Object named = data.get("fromName");
        String from =
                named == null || String.valueOf(named).isBlank() ? (am ? "አንድ ሰው" : "Someone") : String.valueOf(named);
        String link = link(lang, data);
        return am
                ? new Texts.Message(
                        from + " ትኬት ልኮልዎታል",
                        business + "፦ " + from + " ወደ «" + title + "» (" + when + ") ትኬት ልኮልዎታል። እስከ " + until
                                + " ድረስ ይቀበሉ፦ " + link)
                : new Texts.Message(
                        from + " sent you a ticket",
                        business + ": " + from + " sent you a ticket to \"" + title + "\" (" + when + "). Accept it by "
                                + until + ": " + link);
    }

    /** The tickets of a box-office sale, by text: every code, since the buyer shows one at the door. */
    static String boxOffice(String lang, DirectTexts.BoxOfficeTickets tickets) {
        String serials = String.join(", ", tickets.serials());
        boolean one = tickets.serials().size() == 1;
        return lang.equals("am")
                ? "ቢቨንት፦ የ«" + tickets.event() + "» " + (one ? "ትኬትዎ" : "ትኬቶችዎ") + "። ትዕዛዝ " + tickets.orderNumber()
                        + "። " + (one ? "የትኬት ኮድ" : "የትኬት ኮዶች") + "፦ " + serials + "። በመግቢያው ላይ ኮዱን ያሳዩ።"
                : "Beavent: your " + (one ? "ticket" : "tickets") + " for \"" + tickets.event() + "\". Order "
                        + tickets.orderNumber() + ". " + (one ? "Ticket code" : "Ticket codes") + ": " + serials
                        + ". Show " + (one ? "the" : "a") + " code at the door.";
    }
}
