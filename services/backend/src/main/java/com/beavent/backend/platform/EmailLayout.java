package com.beavent.backend.platform;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The one layout every Beavent email shares: a single column on the warm canvas with the Beavent wordmark in text, the
 * wording of the message as paragraphs (links made clickable), an optional highlighted code and an optional button.
 * Colours are the Jacaranda values of {@code @beavent/ui} ({@code packages/ui/src/index.ts}, light and dark), written
 * inline because email clients ignore stylesheets they do not know; a client that supports
 * {@code prefers-color-scheme} gets the dark pair. Ge'ez text gets the Noto Sans Ethiopic stack and a taller line.
 * The wording itself stays in the callers (and in {@code Texts}); this only adds structure.
 */
public final class EmailLayout {

    // @beavent/ui light: background, surfaceRaised, text, textMuted, border, primary, onPrimary, primarySubtle.
    static final String BACKGROUND = "#fbf8f4";
    static final String SURFACE = "#ffffff";
    static final String TEXT = "#1e1714";
    static final String BORDER = "#e6ded5";
    static final String PRIMARY = "#6e2fb3";
    static final String ON_PRIMARY = "#ffffff";
    static final String PRIMARY_SUBTLE = "#f1eafb";
    // @beavent/ui dark.
    static final String DARK_BACKGROUND = "#14100e";
    static final String DARK_SURFACE = "#2a221e";
    static final String DARK_TEXT = "#f6efe9";
    static final String DARK_BORDER = "#3a302b";
    static final String DARK_PRIMARY = "#c3a6ff";
    static final String DARK_ON_PRIMARY = "#1e0f33";
    static final String DARK_PRIMARY_SUBTLE = "#2e2342";

    private static final String LATIN =
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    private static final String GEEZ = "'Noto Sans Ethiopic', 'Nyala', 'Abyssinica SIL', " + LATIN;
    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"]+");

    private EmailLayout() {}

    /** A call to action under the text. */
    public record Button(String label, String url) {}

    /**
     * @param language {@code am} or anything else for English
     * @param text the message wording; blank lines separate paragraphs, links in it become clickable
     * @param code a one-time code to show large and apart, or {@code null}
     * @param button a call to action, or {@code null}
     */
    public static String html(String language, String subject, String text, String code, Button button) {
        boolean am = "am".equals(language);
        String font = am ? GEEZ : LATIN;
        String lineHeight = am ? "1.7" : "1.5";
        StringBuilder body = new StringBuilder();
        for (String paragraph : text.strip().split("\\R\\s*\\R")) {
            body.append("<p class=\"fg\" style=\"margin:0 0 16px 0;font-size:16px;line-height:")
                    .append(lineHeight)
                    .append(";color:")
                    .append(TEXT)
                    .append("\">")
                    .append(linkify(paragraph.strip()).replace("\n", "<br>"))
                    .append("</p>");
        }
        if (code != null) {
            body.append("<p class=\"code\" style=\"margin:8px 0 24px 0;padding:16px;text-align:center;font-size:28px;"
                            + "font-weight:600;letter-spacing:0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;"
                            + "border-radius:8px;background:")
                    .append(PRIMARY_SUBTLE)
                    .append(";color:")
                    .append(TEXT)
                    .append("\">")
                    .append(escape(code))
                    .append("</p>");
        }
        if (button != null) {
            body.append("<p style=\"margin:8px 0 24px 0\"><a class=\"btn\" href=\"")
                    .append(escape(button.url()))
                    .append("\" style=\"display:inline-block;min-height:48px;line-height:48px;padding:0 24px;"
                            + "border-radius:8px;font-size:16px;font-weight:600;text-decoration:none;background:")
                    .append(PRIMARY)
                    .append(";color:")
                    .append(ON_PRIMARY)
                    .append("\">")
                    .append(escape(button.label()))
                    .append("</a></p>");
        }
        return "<!DOCTYPE html>\n<html lang=\"" + (am ? "am" : "en") + "\">\n<head>\n"
                + "<meta charset=\"utf-8\">\n"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
                + "<meta name=\"color-scheme\" content=\"light dark\">\n"
                + "<meta name=\"supported-color-schemes\" content=\"light dark\">\n"
                + "<title>" + escape(subject) + "</title>\n"
                + "<style>\n"
                + "@media (prefers-color-scheme: dark) {\n"
                + "  body, .canvas { background:" + DARK_BACKGROUND + " !important; }\n"
                + "  .panel { background:" + DARK_SURFACE + " !important; border-color:" + DARK_BORDER
                + " !important; }\n"
                + "  .fg { color:" + DARK_TEXT + " !important; }\n"
                + "  .brand { color:" + DARK_PRIMARY + " !important; }\n"
                + "  .code { background:" + DARK_PRIMARY_SUBTLE + " !important; color:" + DARK_TEXT + " !important; }\n"
                + "  .btn { background:" + DARK_PRIMARY + " !important; color:" + DARK_ON_PRIMARY + " !important; }\n"
                + "  a { color:" + DARK_PRIMARY + "; }\n"
                + "}\n"
                + "</style>\n</head>\n"
                + "<body style=\"margin:0;padding:0;background:" + BACKGROUND + "\">\n"
                + "<table role=\"presentation\" class=\"canvas\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
                + "style=\"background:" + BACKGROUND + "\"><tr><td align=\"center\" style=\"padding:24px 16px\">\n"
                + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
                + "style=\"max-width:560px;font-family:" + font + "\">\n"
                + "<tr><td class=\"brand\" style=\"padding:0 0 16px 0;font-size:20px;font-weight:600;color:" + PRIMARY
                + "\">Beavent</td></tr>\n"
                + "<tr><td class=\"panel\" style=\"padding:24px;background:" + SURFACE + ";border:1px solid " + BORDER
                + ";border-radius:12px\">" + body + "</td></tr>\n"
                + "</table>\n</td></tr></table>\n</body>\n</html>\n";
    }

    /** The text with every link made clickable; everything else escaped. */
    static String linkify(String text) {
        Matcher m = URL.matcher(text);
        StringBuilder out = new StringBuilder();
        int from = 0;
        while (m.find()) {
            String url = m.group();
            // Punctuation that ends a sentence is not part of the link.
            String tail = "";
            while (!url.isEmpty() && ".,;:!?)።፣".indexOf(url.charAt(url.length() - 1)) >= 0) {
                tail = url.charAt(url.length() - 1) + tail;
                url = url.substring(0, url.length() - 1);
            }
            out.append(escape(text.substring(from, m.start())))
                    .append("<a href=\"")
                    .append(escape(url))
                    .append("\" style=\"color:")
                    .append(PRIMARY)
                    .append("\">")
                    .append(escape(url))
                    .append("</a>")
                    .append(escape(tail));
            from = m.end();
        }
        return out.append(escape(text.substring(from))).toString();
    }

    static String escape(String s) {
        StringBuilder out = new StringBuilder(s.length() + 16);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&' -> out.append("&amp;");
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&#39;");
                default -> out.append(c);
            }
        }
        return out.toString();
    }
}
