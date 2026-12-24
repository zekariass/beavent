package com.beavent.backend.comms;

/**
 * The words of messages that another module sends itself, at once, because they carry a secret that must never wait in
 * the notification queue: an invitation link's token, the ticket codes of a box-office sale. The texts live here with
 * every other message text, in Amharic and English (doc 06; native-speaker review pending). Any other language gets
 * English.
 */
public interface DirectTexts {

    /**
     * @param subject the email subject (and the inbox title, where there is one)
     * @param text the text message, or the email's plain body
     * @param buttonLabel the email's button, or {@code null}
     */
    record Message(String subject, String text, String buttonLabel) {}

    /**
     * @param business the business's name
     * @param roleCode the role's code ({@code RECEPTIONIST}); a built-in role's name is translated
     * @param roleName the role's own name, used for a role the business made
     * @param systemRole whether the role is built in
     * @param days how many days the invitation stays open
     * @param link the address that opens the invitation, already in the reader's language
     */
    record Invitation(String business, String roleCode, String roleName, boolean systemRole, long days, String link) {}

    /** "You are invited to join {business} as {role}". */
    Message invitation(String language, Invitation invitation);

    /** The name of a role as a person reads it: a built-in role's translated name, else the business's own words. */
    String roleName(String language, String roleCode, String roleName, boolean systemRole);

    /** {@code am} for Amharic, {@code en} for anything else (Afaan Oromo readers get English until translated). */
    static String language(String preferred) {
        return "am".equals(preferred) ? "am" : "en";
    }
}
