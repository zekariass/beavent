package com.beavent.backend.events.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Texts an organizer writes in each language for what buyers see at checkout (questions, extras): checked and tidied. */
final class FormTexts {

    private static final Set<String> LANGS = Set.of("am", "en", "om");

    private FormTexts() {}

    static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }

    /** The texts without blanks. Throws when a language is unknown, a text too long, or none is given and one is needed. */
    static Map<String, String> clean(Map<String, String> in, String what, int max, boolean required) {
        Map<String, String> out = new LinkedHashMap<>();
        if (in != null) {
            for (Map.Entry<String, String> e : in.entrySet()) {
                if (!LANGS.contains(e.getKey())) {
                    throw invalid("The " + what + " can be in Amharic (am) or English (en).");
                }
                String text = e.getValue() == null ? "" : e.getValue().strip();
                if (text.isEmpty()) continue;
                if (text.length() > max) {
                    throw invalid("Keep the " + what + " under " + max + " characters.");
                }
                out.put(e.getKey(), text);
            }
        }
        if (required && out.isEmpty()) {
            throw invalid("Give the " + what + " in at least one language.");
        }
        return out;
    }

    /** The text in the language, else the event's own language, else any. */
    static String pick(Map<String, String> texts, String language, String fallback) {
        if (texts == null || texts.isEmpty()) return "";
        String text = texts.get(language);
        if (text == null) text = texts.get(fallback);
        return text != null ? text : texts.values().iterator().next();
    }

    static UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException e) {
            throw invalid("That is not a valid id.");
        }
    }
}
