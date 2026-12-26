package com.beavent.backend.platform.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.beavent.backend.platform.RateLimiter;
import java.net.ServerSocket;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * A rate limit that cannot be counted (the code request and others) is refused with 503 and Retry-After, never a 500
 * and never let through.
 */
class RedisUnavailableTest {

    @RestController
    static class Limited {
        private final RateLimiter limiter;
        boolean wentAhead;

        Limited(RateLimiter limiter) {
            this.limiter = limiter;
        }

        @PostMapping("/limited")
        void limited() {
            limiter.hit("key", 1, Duration.ofMinutes(1));
            wentAhead = true;
        }
    }

    @Test
    void aRedisThatDoesNotAnswerIsA503() throws Exception {
        // Accepts connections (the backlog does) and never answers.
        try (ServerSocket silent = new ServerSocket(0)) {
            assertUnavailable(silent.getLocalPort());
        }
    }

    @Test
    void aRedisThatCannotBeConnectedToIsA503() throws Exception {
        int port;
        try (ServerSocket closed = new ServerSocket(0)) {
            port = closed.getLocalPort();
        }
        assertUnavailable(port);
    }

    private static void assertUnavailable(int port) throws Exception {
        LettuceConnectionFactory connections = new LettuceConnectionFactory(
                new RedisStandaloneConfiguration("127.0.0.1", port),
                LettuceClientConfiguration.builder()
                        .commandTimeout(Duration.ofMillis(300))
                        .shutdownTimeout(Duration.ZERO)
                        .build());
        connections.afterPropertiesSet();
        connections.start();
        try {
            Limited controller = new Limited(new RedisRateLimiter(new StringRedisTemplate(connections)));
            MockHttpServletResponse response = MockMvcBuilders.standaloneSetup(controller)
                    .setControllerAdvice(new ProblemHandler())
                    .build()
                    .perform(post("/limited"))
                    .andReturn()
                    .getResponse();
            assertThat(response.getStatus()).isEqualTo(503);
            assertThat(response.getHeader("Retry-After")).isEqualTo("5");
            assertThat(response.getContentAsString()).contains("INTERNAL");
            assertThat(controller.wentAhead).isFalse();
        } finally {
            connections.destroy();
        }
    }
}
