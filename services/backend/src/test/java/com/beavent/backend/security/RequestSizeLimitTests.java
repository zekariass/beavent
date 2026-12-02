package com.beavent.backend.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.ApiTestSupport;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

/** Security review: no endpoint reads a body of any size, and the open webhook endpoints take only small ones. */
class RequestSizeLimitTests extends ApiTestSupport {

    private MvcResult send(String path, String body) throws Exception {
        return mvc.perform(post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.getBytes(StandardCharsets.UTF_8)))
                .andReturn();
    }

    @Test
    void aWebhookBodyOverTheLimitIsRefusedBeforeItIsStored() throws Exception {
        String big = "{\"junk\":\"" + "x".repeat(200_000) + "\"}";
        MvcResult result = send("/v1/hooks/arifpay", big);
        assertThat(result.getResponse().getStatus()).isEqualTo(413);
        assertThat(result.getResponse().getContentType()).contains("problem+json");
    }

    @Test
    void aSmallWebhookStillGetsItsAnswer() throws Exception {
        // Not a payment the application knows: acknowledged (stored as a hint), not refused for its size.
        MvcResult result = send("/v1/hooks/arifpay", "{\"hello\":\"" + System.nanoTime() + "\"}");
        assertThat(result.getResponse().getStatus()).isEqualTo(200);
    }

    @Test
    void anyOtherBodyOverTheGeneralLimitIsRefusedToo() throws Exception {
        String big = "{\"code\":\"" + "9".repeat(11 * 1024 * 1024) + "\"}";
        assertThat(send("/v1/auth/otp/verify", big).getResponse().getStatus()).isEqualTo(413);
    }
}
