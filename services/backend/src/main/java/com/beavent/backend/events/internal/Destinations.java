package com.beavent.backend.events.internal;

import java.util.Locale;
import java.util.regex.Pattern;

/** The two ways to name a person a ticket is for: a phone number in international form, or an email address. */
final class Destinations {

    private static final Pattern PHONE = Pattern.compile("^\\+[1-9][0-9]{6,14}$");
    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]{1,64}@[^@\\s]+\\.[^@\\s]{2,}$");

    private Destinations() {}

    /** The phone as typed without spaces, or {@code null} when it is not an international number. */
    static String phone(String typed) {
        if (typed == null) return null;
        String s = typed.replaceAll("[\\s-]", "");
        return PHONE.matcher(s).matches() ? s : null;
    }

    /** The email in lower case, or {@code null}. */
    static String email(String typed) {
        if (typed == null) return null;
        String s = typed.strip().toLowerCase(Locale.ROOT);
        return s.length() <= 254 && EMAIL.matcher(s).matches() ? s : null;
    }

    /** "+2519•••45" or "a•••@example.com": enough to recognise the address, not to learn it. */
    static String mask(String phone, String email) {
        if (email != null) {
            int at = email.indexOf('@');
            return email.charAt(0) + "•••" + email.substring(at);
        }
        if (phone == null) return "";
        return phone.length() <= 6 ? "•••" : phone.substring(0, 5) + "•••" + phone.substring(phone.length() - 2);
    }
}
