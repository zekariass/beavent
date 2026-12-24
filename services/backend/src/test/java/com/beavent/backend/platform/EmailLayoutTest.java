package com.beavent.backend.platform;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

class EmailLayoutTest {

    @Test
    void wrapsTheWordingInParagraphsWithClickableLinksAndEscapesEverythingElse() {
        String html = EmailLayout.html(
                "en", "Join <b> now", "Hello & welcome.\n\nOpen https://beavent.example/a?b=1&c=2. Thanks", null, null);
        assertThat(html).contains("<html lang=\"en\">");
        assertThat(html).contains("Hello &amp; welcome.");
        assertThat(html).contains("<a href=\"https://beavent.example/a?b=1&amp;c=2\"");
        assertThat(html).contains("</a>. Thanks");
        assertThat(html).contains("<title>Join &lt;b&gt; now</title>");
        assertThat(html).doesNotContain("<b>");
    }

    @Test
    void showsACodeAndAButtonWhenGiven() {
        String html = EmailLayout.html(
                "en", "s", "Text", "123456", new EmailLayout.Button("Accept", "https://beavent.example/i?t=1"));
        assertThat(html).contains(">123456</p>");
        assertThat(html).contains("href=\"https://beavent.example/i?t=1\"").contains(">Accept</a>");
    }

    @Test
    void amharicGetsTheGeezFontStackAndATallerLine() {
        String html = EmailLayout.html("am", "ርዕስ", "የBeavent ማረጋገጫ ኮድዎ 123456 ነው።", null, null);
        assertThat(html)
                .contains("<html lang=\"am\">")
                .contains("Noto Sans Ethiopic")
                .contains("line-height:1.7");
        assertThat(EmailLayout.html("en", "s", "Text", null, null)).doesNotContain("Noto Sans Ethiopic");
    }

    @Test
    void offersADarkSchemeAndUsesTheDesignTokenColours() throws Exception {
        String html = EmailLayout.html("en", "s", "Text", null, null);
        assertThat(html).contains("prefers-color-scheme: dark").contains("color-scheme");
        // The inline colours are the @beavent/ui values; fail here when the tokens move.
        Path tokens = Path.of("../../packages/ui/src/index.ts");
        if (Files.exists(tokens)) {
            String ui = Files.readString(tokens);
            for (String hex : new String[] {
                EmailLayout.BACKGROUND,
                EmailLayout.SURFACE,
                EmailLayout.TEXT,
                EmailLayout.BORDER,
                EmailLayout.PRIMARY,
                EmailLayout.ON_PRIMARY,
                EmailLayout.PRIMARY_SUBTLE,
                EmailLayout.DARK_BACKGROUND,
                EmailLayout.DARK_SURFACE,
                EmailLayout.DARK_TEXT,
                EmailLayout.DARK_BORDER,
                EmailLayout.DARK_PRIMARY,
                EmailLayout.DARK_ON_PRIMARY,
                EmailLayout.DARK_PRIMARY_SUBTLE
            }) {
                assertThat(ui).contains("\"" + hex + "\"");
            }
        }
        assertThat(html).contains(EmailLayout.PRIMARY).contains(EmailLayout.DARK_PRIMARY);
    }
}
