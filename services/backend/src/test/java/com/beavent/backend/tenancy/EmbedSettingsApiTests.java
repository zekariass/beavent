package com.beavent.backend.tenancy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.ApiTestSupport;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * The embeddable booking widget's settings (plan 8.6): the allowed origins are the only thing the widget page's
 * {@code frame-ancestors} is built from, so the default must deny, a bad origin must never be stored, and only a
 * member who may manage settings can add one.
 */
class EmbedSettingsApiTests extends ApiTestSupport {

    String publicPath(Salon salon) {
        String slug = system.resultQuery("SELECT slug::text FROM tenant.organizations WHERE id = ?", salon.id())
                .fetchOne(0, String.class);
        return "/v1/public/embed/" + slug;
    }

    @Test
    void nothingIsAllowedUntilTheBusinessListsAnOrigin_andOriginsAreStoredNormalised() throws Exception {
        Salon salon = newSalon("Embed Salon");
        String token = salon.owner().token();

        // Default: deny. Both the console and the public page say so.
        Call fresh = call(get(salon.path("/embed-settings")), null, token);
        assertThat(fresh.status()).as(fresh.raw()).isEqualTo(200);
        assertThat(fresh.body().get("allowedOrigins")).isEmpty();
        assertThat(fresh.text("colorMode")).isEqualTo("AUTO");
        Call anonymous = call(get(publicPath(salon)), null, null);
        assertThat(anonymous.status()).as(anonymous.raw()).isEqualTo(200);
        assertThat(anonymous.body().get("allowedOrigins")).isEmpty();

        Call saved = call(
                put(salon.path("/embed-settings")),
                Map.of(
                        "allowedOrigins",
                        List.of(
                                " https://WWW.Selam-Salon.example.com ",
                                "https://www.selam-salon.example.com",
                                "https://book.example.et:8443"),
                        "language",
                        "am",
                        "colorMode",
                        "DARK"),
                token);
        assertThat(saved.status()).as(saved.raw()).isEqualTo(200);
        // Lower-cased, trimmed, de-duplicated, in the order given.
        List<String> expected = List.of("https://www.selam-salon.example.com", "https://book.example.et:8443");
        assertThat(saved.body()
                        .get("allowedOrigins")
                        .valueStream()
                        .map(n -> n.asString())
                        .toList())
                .isEqualTo(expected);

        Call visible = call(get(publicPath(salon)), null, null);
        assertThat(visible.body()
                        .get("allowedOrigins")
                        .valueStream()
                        .map(n -> n.asString())
                        .toList())
                .isEqualTo(expected);
        assertThat(visible.text("language")).isEqualTo("am");
        assertThat(visible.text("colorMode")).isEqualTo("DARK");

        // Emptying the list denies embedding again.
        Call cleared = call(
                put(salon.path("/embed-settings")), Map.of("allowedOrigins", List.of(), "colorMode", "AUTO"), token);
        assertThat(cleared.status()).as(cleared.raw()).isEqualTo(200);
        assertThat(call(get(publicPath(salon)), null, null).body().get("allowedOrigins"))
                .isEmpty();

        // An unknown business looks like any other missing page.
        assertThat(call(get("/v1/public/embed/no-such-business-here"), null, null)
                        .status())
                .isEqualTo(404);
    }

    @Test
    void anOriginThatCouldWidenWhoMayFrameThePageIsRefusedAndNothingIsStored() throws Exception {
        Salon salon = newSalon("Embed Refusals");
        String token = salon.owner().token();
        List<String> bad = List.of(
                "*",
                "https://*.example.com",
                "http://www.example.com",
                "https://www.example.com/path",
                "https://www.example.com/",
                "https://user:pass@www.example.com",
                "https://localhost",
                "https://192.168.1.10",
                "https://example",
                "https://www.example.com:99999",
                "www.example.com",
                "https://www.example.com https://evil.example.org",
                "https://www.example.com;script-src *",
                // Local testing origins are for deployments that turn them on; this one does not.
                "http://localhost:3000");
        for (String origin : bad) {
            Call refused = call(
                    put(salon.path("/embed-settings")),
                    Map.of("allowedOrigins", List.of("https://ok.example.com", origin), "colorMode", "AUTO"),
                    token);
            assertThat(refused.status()).as(origin + " -> " + refused.raw()).isEqualTo(400);
        }
        List<String> eleven = new ArrayList<>();
        for (int i = 0; i < 11; i++) {
            eleven.add("https://site" + i + ".example.com");
        }
        Call tooMany = callInvalid(
                put(salon.path("/embed-settings")), Map.of("allowedOrigins", eleven, "colorMode", "AUTO"), token);
        assertThat(tooMany.status()).as(tooMany.raw()).isEqualTo(400);

        // The whole list is refused together: the good origin next to the bad one was not stored.
        assertThat(call(get(publicPath(salon)), null, null).body().get("allowedOrigins"))
                .isEmpty();
    }

    @Test
    void onlyAMemberWhoManagesSettingsCanChangeThem() throws Exception {
        Salon salon = newSalon("Embed Rights");
        Person professional = newMember(salon, "PROFESSIONAL");
        Map<String, Object> body = Map.of("allowedOrigins", List.of("https://www.example.com"), "colorMode", "AUTO");

        assertThat(call(put(salon.path("/embed-settings")), body, professional.token())
                        .status())
                .isEqualTo(403);
        assertThat(call(get(salon.path("/embed-settings")), null, professional.token())
                        .status())
                .isEqualTo(200);
        assertThat(call(get(publicPath(salon)), null, null).body().get("allowedOrigins"))
                .isEmpty();

        // Someone from another business cannot reach this one's settings at all.
        Salon other = newSalon("Embed Other");
        Call outsider =
                call(put(salon.path("/embed-settings")), body, other.owner().token());
        assertThat(outsider.status()).isIn(403, 404);
        assertThat(call(get(publicPath(salon)), null, null).body().get("allowedOrigins"))
                .isEmpty();
    }
}
