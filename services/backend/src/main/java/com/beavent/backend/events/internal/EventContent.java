package com.beavent.backend.events.internal;

import com.beavent.backend.events.Events;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** The page content of an event (agenda, line-up, FAQs, highlights, links): checked, trimmed and bounded. */
final class EventContent {

    private EventContent() {}

    static final int MAX_ITEMS = 50;
    static final int MAX_COHOSTS = 10;
    private static final Pattern TIME = Pattern.compile("^([01][0-9]|2[0-3]):[0-5][0-9]$");
    private static final List<String> LANGUAGES = List.of("am", "en", "om");

    static Events.Content empty() {
        return new Events.Content(List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    private static <T> List<T> bounded(List<T> list, String what) {
        List<T> out = list == null ? List.of() : list;
        if (out.size() > MAX_ITEMS) {
            throw invalid("At most " + MAX_ITEMS + " " + what + ".");
        }
        return out;
    }

    /** A text per language, each within {@code max} characters; empty texts are dropped. */
    static Map<String, String> text(Map<String, String> value, int max, String what) {
        Map<String, String> out = new LinkedHashMap<>();
        if (value != null) {
            for (String lang : LANGUAGES) {
                String s = value.get(lang);
                if (s != null && !s.isBlank()) {
                    String t = s.strip();
                    if (t.codePointCount(0, t.length()) > max) {
                        throw invalid("Keep " + what + " under " + max + " characters.");
                    }
                    out.put(lang, t);
                }
            }
        }
        return out;
    }

    static Events.Content check(Events.Content in) {
        List<Events.AgendaItem> agenda = new ArrayList<>();
        for (Events.AgendaItem a : bounded(in.agenda(), "agenda items")) {
            if (a.time() != null
                    && !a.time().isBlank()
                    && !TIME.matcher(a.time()).matches()) {
                throw invalid("Write agenda times like 14:30.");
            }
            Map<String, String> title = text(a.title(), 120, "an agenda title");
            if (title.isEmpty()) {
                throw invalid("Every agenda item needs a title.");
            }
            agenda.add(new Events.AgendaItem(
                    a.time() == null || a.time().isBlank() ? null : a.time(),
                    title,
                    text(a.description(), 500, "an agenda description")));
        }
        List<Events.Person> lineup = new ArrayList<>();
        for (Events.Person p : bounded(in.lineup(), "people in the line-up")) {
            if (p.name() == null || p.name().isBlank() || p.name().length() > 120) {
                throw invalid("Every person in the line-up needs a name.");
            }
            lineup.add(new Events.Person(p.name().strip(), text(p.role(), 120, "a role"), text(p.bio(), 800, "a bio")));
        }
        List<Events.Faq> faqs = new ArrayList<>();
        for (Events.Faq f : bounded(in.faqs(), "questions")) {
            Map<String, String> q = text(f.question(), 200, "a question");
            Map<String, String> a = text(f.answer(), 1000, "an answer");
            if (q.isEmpty() || a.isEmpty()) {
                throw invalid("Every question needs an answer.");
            }
            faqs.add(new Events.Faq(q, a));
        }
        List<Map<String, String>> highlights = new ArrayList<>();
        for (Map<String, String> h : bounded(in.highlights(), "highlights")) {
            Map<String, String> t = text(h, 160, "a highlight");
            if (!t.isEmpty()) highlights.add(t);
        }
        List<Events.Link> links = new ArrayList<>();
        for (Events.Link l : bounded(in.links(), "links")) {
            if (l.label() == null || l.label().isBlank() || l.label().length() > 80) {
                throw invalid("Every link needs a label.");
            }
            if (l.url() == null || !l.url().matches("^https?://[^\\s]{3,300}$")) {
                throw invalid("Links start with http:// or https://.");
            }
            links.add(new Events.Link(l.label().strip(), l.url().strip()));
        }
        List<Events.Cohost> cohosts = new ArrayList<>();
        for (Events.Cohost c : bounded(in.cohosts(), "co-hosts")) {
            if (cohosts.size() >= MAX_COHOSTS) {
                throw invalid("At most " + MAX_COHOSTS + " co-hosts.");
            }
            if (c.name() == null || c.name().isBlank() || c.name().strip().length() > 80) {
                throw invalid("Every co-host needs a name of up to 80 characters.");
            }
            String url = c.url() == null || c.url().isBlank() ? null : c.url().strip();
            if (url != null && !url.matches("^https?://[^\\s]{3,300}$")) {
                throw invalid("A co-host's link starts with http:// or https://.");
            }
            cohosts.add(new Events.Cohost(c.name().strip(), url));
        }
        return new Events.Content(agenda, lineup, faqs, highlights, links, cohosts);
    }
}
