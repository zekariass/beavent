package com.beavent.backend.comms.internal;

import com.beavent.backend.platform.SecurityNotices;
import java.util.Map;

/**
 * Texts of the security notices (account support actions, phone number and email changes), in Amharic and English. Short enough
 * for one text message. They never contain a code or a link that signs anyone in, never say why support acted, and
 * never contain a run of six digits (a person must not mistake a notice for a sign-in code, and the number shown is
 * masked). Native-speaker review of the Amharic is pending, like the other texts (doc 06).
 */
final class SecurityTexts {

    private SecurityTexts() {}

    static Texts.Message render(String code, String lang, Map<String, Object> data) {
        boolean am = lang.equals("am");
        String contact = data.get("supportContact") == null
                        || String.valueOf(data.get("supportContact")).isBlank()
                ? ""
                : " " + data.get("supportContact");
        String subject = am ? "ቢቨንት · ደህንነት" : "Beavent · security";
        SecurityNotices.Kind kind;
        try {
            kind = SecurityNotices.Kind.valueOf(code.substring("SECURITY_".length()));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("No text for " + code);
        }
        String text = switch (kind) {
            case SESSIONS_ENDED ->
                am
                        ? "ቢቨንት፦ የቢቨንት ድጋፍ ከሁሉም መሣሪያዎችዎ አስወጥቶዎታል። እንደገና ለመግባት ወደ ስልክዎ የሚላክ ኮድ ይጠቀሙ። ይህን ያልጠየቁ ከሆነ የቢቨንት ድጋፍን ያነጋግሩ።"
                                + contact
                        : "Beavent: Beavent support signed you out of every device. To sign in again, use the code sent to your phone. If you did not ask for this, contact Beavent support."
                                + contact;
            case ACCOUNT_SUSPENDED ->
                am
                        ? "ቢቨንት፦ መለያዎ ታግዷል፤ ከሁሉም መሣሪያዎችዎም ወጥተዋል። ምክንያቱን ለማወቅ ወይም መለያዎ እንዲመለስ ለመጠየቅ የቢቨንት ድጋፍን ያነጋግሩ።"
                                + contact
                        : "Beavent: your account has been suspended and you are signed out of every device. To find out why, or to ask for it to be restored, contact Beavent support."
                                + contact;
            case ACCOUNT_RESTORED ->
                am
                        ? "ቢቨንት፦ መለያዎ እንደገና ንቁ ሆኗል። ወደ ስልክዎ በሚላክ ኮድ መግባት ይችላሉ።"
                        : "Beavent: your account is active again. You can sign in with the code sent to your phone.";
            case PHONE_CHANGED -> {
                String now = String.valueOf(data.get("newPhone"));
                yield am
                        ? "ቢቨንት፦ በመለያዎ ላይ ያለው ስልክ ቁጥር ወደ " + now
                                + " ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ።"
                                + contact
                        : "Beavent: the phone number on your account was changed to " + now
                                + ". If this was not you, contact Beavent support right away." + contact;
            }
            case EMAIL_CHANGED -> {
                String now = String.valueOf(data.get("newEmail"));
                yield am
                        ? "ቢቨንት፦ በመለያዎ ላይ ያለው የኢሜይል አድራሻ ወደ " + now
                                + " ተቀይሯል። ይህን ያደረጉት እርስዎ ካልሆኑ ወዲያውኑ የቢቨንት ድጋፍን ያነጋግሩ።"
                                + contact
                        : "Beavent: the email address on your account was changed to " + now
                                + ". If this was not you, contact Beavent support right away." + contact;
            }
            case DATA_EXPORT_READY -> {
                String days = days(data, 7);
                yield am
                        ? "ቢቨንት፦ የጠየቁት የመረጃዎ ቅጂ ዝግጁ ነው። በ" + days + " ቀናት ውስጥ ከመለያ › የእርስዎ መረጃ ያውርዱት።"
                        : "Beavent: the copy of your data you asked for is ready. Download it from Account, Your data, within "
                                + days + " days.";
            }
            case DELETION_SCHEDULED -> {
                String days = days(data, 14);
                yield am
                        ? "ቢቨንት፦ መለያዎ ከ" + days
                                + " ቀናት በኋላ ይሰረዛል። እስከዚያው ስምዎ ተደብቋል፤ የማስታወቂያ መልዕክቶችም ቆመዋል። መለያዎን ለማቆየት ይግቡና በመለያ › የእርስዎ መረጃ ውስጥ የስረዛ ጥያቄውን ያቋርጡ። ይህን ያልጠየቁ ከሆነ የቢቨንት ድጋፍን ያነጋግሩ።"
                                + contact
                        : "Beavent: your account will be deleted in " + days
                                + " days. Until then your name is hidden and marketing has stopped. To keep your account, sign in and cancel the deletion in Account, Your data. If you did not ask for this, contact Beavent support."
                                + contact;
            }
            case DELETION_CANCELLED ->
                am
                        ? "ቢቨንት፦ የመለያዎን የስረዛ ጥያቄ አቋርጠዋል። መለያዎ እንዳለ ይቆያል።"
                        : "Beavent: you cancelled the deletion of your account. It stays as it was.";
            case DELETION_POSTPONED ->
                am
                        ? "ቢቨንት፦ ገና ያልተጠናቀቀ ነገር ስላለ (መጪ ቀጠሮ ወይም ትኬት፣ ተመላሽ ገንዘብ፣ የአገልግሎት ሰጪ ቦታ ማስያዝ፣ የስጦታ ካርድ ቀሪ ሂሳብ ወይም የእርስዎ የሆነ ንግድ) መለያዎን ገና መሰረዝ አልቻልንም። ሲጠናቀቅ እንደገና እንሞክራለን። ዝርዝሩን በመለያ › የእርስዎ መረጃ ውስጥ ይመልከቱ።"
                        : "Beavent: we could not delete your account yet because something is still open (an upcoming booking or ticket, a refund, a vendor booking, a gift card balance or a business you own). We will try again once it is done. See Account, Your data for details.";
            case ACCOUNT_DELETED ->
                am
                        ? "ቢቨንት፦ መለያዎ ተሰርዟል። ሕጉ እንድናስቀምጥ የሚያስገድዳቸው እንደ ክፍያ ያሉ መዝገቦች ያለ ስምዎ ይቀመጣሉ። በማንኛውም ጊዜ እንደገና መመዝገብ ይችላሉ።"
                        : "Beavent: your account has been deleted. Records the law requires us to keep, such as payments, are kept without your name. You can sign up again at any time.";
        };
        return new Texts.Message(subject, text);
    }

    /** A whole number of days from the notice's data, or {@code fallback}. */
    private static String days(Map<String, Object> data, int fallback) {
        Object value = data.get("days");
        if (value instanceof Number n) return String.valueOf(n.intValue());
        try {
            return value == null ? String.valueOf(fallback) : String.valueOf(Integer.parseInt(String.valueOf(value)));
        } catch (NumberFormatException e) {
            return String.valueOf(fallback);
        }
    }
}
