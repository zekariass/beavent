package com.beavent.backend.platform;

/** Contact details as support and notices may show them: enough to recognise, not enough to use. */
public final class Masks {

    private Masks() {}

    /** {@code +251911234567} becomes {@code +251•••••4567}: the country code and the last four digits. */
    public static String phone(String e164) {
        if (e164 == null || e164.isBlank()) {
            return null;
        }
        if (e164.length() <= 8) {
            return "•••" + e164.substring(Math.max(0, e164.length() - 2));
        }
        return e164.substring(0, 4) + "•••••" + e164.substring(e164.length() - 4);
    }

    /** {@code abebe@example.com} becomes {@code a•••@example.com}. */
    public static String email(String email) {
        if (email == null || email.isBlank()) {
            return null;
        }
        int at = email.indexOf('@');
        if (at <= 0) {
            return "•••";
        }
        return email.charAt(0) + "•••" + email.substring(at);
    }
}
