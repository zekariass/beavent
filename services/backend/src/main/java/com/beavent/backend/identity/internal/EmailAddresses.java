package com.beavent.backend.identity.internal;

import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * The one way an email address is checked and written down before it can become the address that signs a person in.
 * Deliberately narrower than RFC 5322: an address that a real mail provider hands out passes, anything odd is refused,
 * because every odd form is a way to make two spellings of one inbox, or to make "already in use" miss.
 *
 * <ul>
 *   <li>Surrounding spaces are stripped and the address is lower-cased ({@link Locale#ROOT}); the column is
 *       case-insensitive anyway.
 *   <li>ASCII only. An address with other characters (look-alike letters, non-Latin local parts, internationalised
 *       domains written in Unicode) is refused; a domain can be given in its {@code xn--} form.
 *   <li>At most 254 characters, 64 before the {@code @}; one {@code @}; no quoted or commented local part, no spaces.
 *   <li>The local part uses the usual unquoted characters, with no leading, trailing or doubled dot.
 *   <li>The domain has at least two labels, each of letters, digits and hyphens (not at either end), and a last label
 *       of letters ({@code xn--} allowed). IP-literal domains and one-label domains are refused.
 *   <li><b>No plus-tags.</b> {@code abebe+x@example.com} is the inbox of {@code abebe@example.com} at nearly every
 *       provider, so accepting it would put one inbox on two accounts, or let someone pass the "already in use"
 *       check. A new address with a {@code +} is refused ("use the address without the part after +"). Addresses
 *       that already carry a tag (older accounts) are compared WITHOUT the tag when checking whether an address is in
 *       use ({@code users_email_canonical_idx}, {@link EmailChange}).
 * </ul>
 *
 * <b>Not done</b> (residual): dots in Gmail local parts and other provider-specific aliasing are not folded; two
 * spellings of one Gmail inbox can sit on two accounts, but only by someone who controls that inbox, and it gives
 * nobody access to the other account (a code to the inbox proves the inbox, not the other account).
 */
final class EmailAddresses {

    static final int MAX_LENGTH = 254;
    private static final int MAX_LOCAL = 64;
    private static final Pattern LOCAL =
            Pattern.compile("^[a-z0-9!#$%&'*/=?^_`{|}~-]+(\\.[a-z0-9!#$%&'*/=?^_`{|}~-]+)*$");
    private static final Pattern DOMAIN =
            Pattern.compile("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+([a-z]{2,63}|xn--[a-z0-9-]{2,59})$");

    private EmailAddresses() {}

    /** The address as it is stored and compared, or a 400 saying what is wrong. */
    static String normalise(String raw) {
        if (raw == null) {
            throw invalid("Give an email address.");
        }
        String address = raw.strip();
        if (address.isEmpty() || address.length() > MAX_LENGTH) {
            throw invalid("That is not a valid email address.");
        }
        for (int i = 0; i < address.length(); i++) {
            char c = address.charAt(i);
            if (c < 0x21 || c > 0x7e) {
                throw invalid("Use an email address with plain letters, digits and symbols only.");
            }
        }
        address = address.toLowerCase(Locale.ROOT);
        int at = address.indexOf('@');
        if (at <= 0 || at != address.lastIndexOf('@') || at == address.length() - 1) {
            throw invalid("That is not a valid email address.");
        }
        String local = address.substring(0, at);
        String domain = address.substring(at + 1);
        if (local.indexOf('+') >= 0) {
            throw invalid("Use the address without the part after the + sign.");
        }
        if (local.length() > MAX_LOCAL
                || !LOCAL.matcher(local).matches()
                || !DOMAIN.matcher(domain).matches()) {
            throw invalid("That is not a valid email address.");
        }
        return address;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ProblemCode.VALIDATION_FAILED, message);
    }
}
