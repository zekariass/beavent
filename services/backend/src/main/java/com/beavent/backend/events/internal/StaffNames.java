package com.beavent.backend.events.internal;

/**
 * A staff member's name as the door team shows it: the given name and the initial of the father's name ("Abel T."), so a
 * name is enough to know who is meant and nothing more is shown. Never a phone number or an address.
 */
final class StaffNames {

    private static final int MAX = 60;

    private StaffNames() {}

    /**
     * @param firstName the given name; may be blank
     * @param lastName the father's name; may be blank
     * @param displayName what the person goes by, used when there is no given name
     * @return the short name, or {@code null} when nothing usable is known
     */
    static String shortName(String firstName, String lastName, String displayName) {
        String given = clean(firstName);
        if (given == null) {
            given = clean(displayName);
            // A display name that looks like contact details is never shown.
            if (given != null
                    && (given.contains("@")
                            || given.chars().filter(Character::isDigit).count() >= 5)) {
                given = null;
            }
            return given == null ? null : cut(given);
        }
        String father = clean(lastName);
        if (father == null) return cut(given);
        int initial = father.codePointAt(0);
        return cut(given + " " + new String(Character.toChars(Character.toUpperCase(initial))) + ".");
    }

    private static String clean(String text) {
        if (text == null) return null;
        String t = text.strip();
        return t.isEmpty() ? null : t;
    }

    private static String cut(String text) {
        return text.codePointCount(0, text.length()) <= MAX ? text : text.substring(0, text.offsetByCodePoints(0, MAX));
    }
}
