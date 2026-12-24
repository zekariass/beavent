package com.beavent.backend.comms.internal;

import com.beavent.backend.comms.DirectTexts;
import java.util.Map;

/**
 * Messages to the people of a business's team, in Amharic and English: an invitation to join, and the names of the
 * built-in roles they mention (the same words as the console, {@code access.role.*} in {@code packages/i18n}). Short
 * enough for one or two text messages. Native-speaker review is pending before launch (doc 06).
 */
final class TeamTexts {

    /** A member's role was changed by someone else in the business. */
    static final String ROLE_CHANGED = "TEAM_ROLE_CHANGED";

    private TeamTexts() {}

    private static final Map<String, String> ROLES_AM = Map.ofEntries(
            Map.entry("OWNER", "ባለቤት"),
            Map.entry("ADMIN", "አስተዳዳሪ"),
            Map.entry("MANAGER", "ስራ አስኪያጅ"),
            Map.entry("RECEPTIONIST", "እንግዳ ተቀባይ"),
            Map.entry("PROFESSIONAL", "ባለሙያ"),
            Map.entry("CASHIER", "ገንዘብ ተቀባይ"),
            Map.entry("INVENTORY_MANAGER", "የክምችት ሃላፊ"),
            Map.entry("EVENT_MANAGER", "የዝግጅት ሃላፊ"),
            Map.entry("FINANCE", "ፋይናንስ"),
            Map.entry("MARKETING", "ማስታወቂያ"),
            Map.entry("CHECK_IN_STAFF", "ትኬት አስገቢ"),
            Map.entry("BOX_OFFICE", "የትኬት ቢሮ"),
            Map.entry("VIEWER", "ተመልካች"),
            Map.entry("EVENT_STAFF", "የዝግጅት ሰራተኛ"));

    private static final Map<String, String> ROLES_EN = Map.ofEntries(
            Map.entry("OWNER", "Owner"),
            Map.entry("ADMIN", "Administrator"),
            Map.entry("MANAGER", "Manager"),
            Map.entry("RECEPTIONIST", "Receptionist"),
            Map.entry("PROFESSIONAL", "Professional"),
            Map.entry("CASHIER", "Cashier"),
            Map.entry("INVENTORY_MANAGER", "Inventory manager"),
            Map.entry("EVENT_MANAGER", "Event manager"),
            Map.entry("FINANCE", "Finance"),
            Map.entry("MARKETING", "Marketing"),
            Map.entry("CHECK_IN_STAFF", "Check-in staff"),
            Map.entry("BOX_OFFICE", "Box office"),
            Map.entry("VIEWER", "Viewer"),
            Map.entry("EVENT_STAFF", "Event staff"));

    static String roleName(String lang, String code, String name, boolean system) {
        if (system && code != null) {
            String known = (lang.equals("am") ? ROLES_AM : ROLES_EN).get(code);
            if (known != null) {
                return known;
            }
        }
        return name == null || name.isBlank() ? (lang.equals("am") ? "የቡድን አባል" : "Team member") : name;
    }

    static DirectTexts.Message invitation(String lang, DirectTexts.Invitation invitation) {
        String role = roleName(lang, invitation.roleCode(), invitation.roleName(), invitation.systemRole());
        String business = invitation.business();
        long days = invitation.days();
        if (lang.equals("am")) {
            return new DirectTexts.Message(
                    "«" + business + "» ቢቨንት ላይ ጋብዞዎታል",
                    "ቢቨንት፦ «" + business + "» ቡድኑን እንዲቀላቀሉ ጋብዞዎታል። ሚና፦ " + role + "። በ" + days + " ቀናት ውስጥ ይቀበሉ፦ "
                            + invitation.link(),
                    "ግብዣውን ይቀበሉ");
        }
        return new DirectTexts.Message(
                "Join " + business + " on Beavent",
                "Beavent: " + business + " invited you to join their team as " + role + ". Accept within " + days
                        + (days == 1 ? " day: " : " days: ") + invitation.link(),
                "Accept the invitation");
    }

    /** Rendered for the notification queue: "your role at {business} is now {role}". */
    static Texts.Message render(String code, String lang, Map<String, Object> data) {
        if (!code.equals(ROLE_CHANGED)) {
            throw new IllegalArgumentException("No text for " + code);
        }
        String business = String.valueOf(data.get("business"));
        Object roleCode = data.get("roleCode");
        Object roleName = data.get("roleName");
        String role = roleName(
                lang,
                roleCode == null ? null : String.valueOf(roleCode),
                roleName == null ? null : String.valueOf(roleName),
                Boolean.TRUE.equals(data.get("systemRole")));
        return lang.equals("am")
                ? new Texts.Message(
                        "«" + business + "» · ሚናዎ ተቀይሯል",
                        "ቢቨንት፦ «" + business + "» ላይ ያለዎት ሚና ወደ «" + role + "» ተቀይሯል። ይህ ስህተት ከመሰለዎት የንግዱን ኃላፊ ያነጋግሩ።")
                : new Texts.Message(
                        business + " · your role changed",
                        "Beavent: your role at " + business + " is now " + role
                                + ". If this looks wrong, contact the business's manager.");
    }
}
