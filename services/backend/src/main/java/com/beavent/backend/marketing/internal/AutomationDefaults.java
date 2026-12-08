package com.beavent.backend.marketing.internal;

import com.beavent.backend.marketing.MarketingAutomations;
import java.util.Map;

/** The templates and settings an automation starts with, in Amharic and English (native-speaker review pending). */
final class AutomationDefaults {

    private AutomationDefaults() {}

    static Map<String, String> texts(String trigger) {
        return switch (trigger) {
            case MarketingAutomations.REBOOK_DUE ->
                Map.of(
                        "en", "Hi {name}, it has been a little while since your last visit. Ready to book again?",
                        "am", "ሰላም {name}፣ ካለፈው ጉብኝትዎ ጥቂት ጊዜ አልፏል። እንደገና ለመያዝ ዝግጁ ነዎት?");
            case MarketingAutomations.LAPSED_CUSTOMER ->
                Map.of(
                        "en", "Hi {name}, we miss you! Come back and book your next visit.",
                        "am", "ሰላም {name}፣ ናፍቀውናል! ተመልሰው ቀጣዩን ጉብኝትዎን ይያዙ።");
            default ->
                Map.of(
                        "en", "Happy birthday, {name}! Wishing you a wonderful day from all of us.",
                        "am", "መልካም ልደት {name}! ከሁላችንም ዘንድ መልካም ቀን እንመኛለን።");
        };
    }

    /** Days after the visit (rebook) or without a visit (win-back); a birthday has none. */
    static Integer days(String trigger) {
        return switch (trigger) {
            case MarketingAutomations.REBOOK_DUE -> 30;
            case MarketingAutomations.LAPSED_CUSTOMER -> 90;
            default -> null;
        };
    }
}
