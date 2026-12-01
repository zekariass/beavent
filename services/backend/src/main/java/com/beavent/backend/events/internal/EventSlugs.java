package com.beavent.backend.events.internal;

import java.text.Normalizer;
import java.util.Locale;
import java.util.function.Predicate;

/** The short name of an event in its address: lower-case words from the title, made unique within the organizer. */
final class EventSlugs {

    private EventSlugs() {}

    static String base(String title) {
        String ascii = Normalizer.normalize(title, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (ascii.length() > 60) {
            ascii = ascii.substring(0, 60).replaceAll("-+$", "");
        }
        return ascii.isEmpty() ? "event" : ascii;
    }

    /** {@code base}, or {@code base-2}, {@code base-3} … for the first one not taken. */
    static String unique(String title, Predicate<String> taken) {
        String base = base(title);
        String slug = base;
        for (int n = 2; taken.test(slug); n++) {
            slug = base + "-" + n;
        }
        return slug;
    }
}
