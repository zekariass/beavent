package com.beavent.backend.comms.internal;

import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Map;

/**
 * The messages of an event's waitlist and of "remind me" (B7), in Amharic and English: tickets came back and are held
 * for you until a time, the organizer closed the waitlist, tickets are on sale now. Short enough for one or two SMS.
 * Times are in the event's zone, in both conventions with the reader's first (DD7). Native-speaker review is pending
 * before launch (doc 06).
 */
final class EventWaitlistTexts {

    private EventWaitlistTexts() {}

    @SuppressWarnings("unchecked")
    private static String pick(Object texts, String lang, Object source) {
        if (!(texts instanceof Map<?, ?> map) || map.isEmpty()) return "";
        Map<String, Object> m = (Map<String, Object>) map;
        Object v = m.get(lang);
        if (v == null) v = m.get(String.valueOf(source));
        if (v == null) v = m.values().iterator().next();
        return String.valueOf(v);
    }

    private static String when(Map<String, Object> data, Object instant, String lang) {
        ZonedDateTime at =
                Instant.parse(String.valueOf(instant)).atZone(ZoneId.of(String.valueOf(data.get("timezone"))));
        return Texts.date(at, lang) + (lang.equals("am") ? "፣ " : ", ") + Texts.time(at.toLocalTime(), lang);
    }

    private static String eventUrl(Map<String, Object> data, String lang) {
        return String.valueOf(data.get("eventUrl")).replace("{lang}", lang);
    }

    static Texts.Message render(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String business = String.valueOf(data.get("business"));
        String title = pick(data.get("titles"), lang, data.get("sourceLanguage"));
        String date = data.get("startsAt") == null ? null : when(data, data.get("startsAt"), lang);
        String dated = date == null ? "" : " (" + date + ")";
        return switch (code) {
            case EventWaitlistNotifier.OFFER -> {
                int n = Integer.parseInt(String.valueOf(data.get("quantity")));
                String until = when(data, data.get("expiresAt"), lang);
                String link = data.get("web") + "/" + lang + "/account/event-waitlist/" + data.get("entryId");
                yield am
                        ? new Texts.Message(
                                business + " · ትኬት ተገኝቷል",
                                business + "፦ ለ«" + title + "»" + dated + " " + n + " ትኬት ተገኝቶልዎታል። እስከ " + until
                                        + " ድረስ ተይዞልዎታል። ይግዙ፦ " + link)
                        : new Texts.Message(
                                business + " · tickets came back",
                                business + ": " + n + (n == 1 ? " ticket" : " tickets") + " for \"" + title + "\""
                                        + dated
                                        + " came back for you. " + (n == 1 ? "It is" : "They are") + " held until "
                                        + until + ". Buy " + (n == 1 ? "it" : "them") + ": " + link);
            }
            case EventWaitlistNotifier.CLOSED ->
                am
                        ? new Texts.Message(
                                business + " · የተጠባባቂ ዝርዝር ተዘግቷል",
                                business + " የ«" + title + "» የተጠባባቂ ዝርዝርን ዘግቷል፤ ከዝርዝሩ ወጥተዋል። ዝግጅቱን ይመልከቱ፦ "
                                        + eventUrl(data, lang))
                        : new Texts.Message(
                                business + " · waitlist closed",
                                business + " closed the waitlist for \"" + title + "\", so you are no longer on it."
                                        + " See the event: " + eventUrl(data, lang));
            default ->
                am
                        ? new Texts.Message(
                                business + " · ትኬቶች በሽያጭ ላይ ናቸው",
                                business + "፦ የ«" + title + "»" + dated + " ትኬቶች አሁን በሽያጭ ላይ ናቸው፦ "
                                        + eventUrl(data, lang))
                        : new Texts.Message(
                                business + " · tickets on sale",
                                business + ": tickets for \"" + title + "\"" + dated + " are on sale now: "
                                        + eventUrl(data, lang));
        };
    }
}
