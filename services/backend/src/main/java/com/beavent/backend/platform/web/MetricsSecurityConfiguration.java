package com.beavent.backend.platform.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * The Prometheus scrape endpoint ({@code /actuator/prometheus}) answers only to the scraper's bearer token
 * ({@code beavent.ops.metrics-token}, env {@code METRICS_TOKEN}, a long random value from the secret manager). With no
 * token configured the endpoint does not exist (404), so a deployment that forgot the secret exposes nothing. The edge
 * proxy should not route {@code /actuator/*} from the internet at all (docs/ops/README.md); this is the second lock.
 */
@Configuration(proxyBeanMethods = false)
class MetricsSecurityConfiguration {

    static final String PATH = "/actuator/prometheus";

    @Bean
    @Order(1)
    SecurityFilterChain metricsSecurity(HttpSecurity http, @Value("${beavent.ops.metrics-token:}") String token)
            throws Exception {
        http.securityMatcher(PATH)
                .csrf(csrf -> csrf.disable())
                .cors(cors -> cors.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .httpBasic(basic -> basic.disable())
                .formLogin(form -> form.disable())
                .authorizeHttpRequests(requests -> requests.anyRequest().permitAll())
                .addFilterBefore(new TokenFilter(token), BasicAuthenticationFilter.class);
        return http.build();
    }

    /** Lets the request through only with {@code Authorization: Bearer <token>}. */
    static final class TokenFilter extends OncePerRequestFilter {

        private final byte[] token;

        TokenFilter(String token) {
            this.token = token == null ? new byte[0] : token.strip().getBytes(StandardCharsets.UTF_8);
        }

        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            if (token.length == 0) {
                response.sendError(HttpServletResponse.SC_NOT_FOUND);
                return;
            }
            String header = request.getHeader(HttpHeaders.AUTHORIZATION);
            boolean ok = header != null
                    && header.startsWith("Bearer ")
                    && MessageDigest.isEqual(header.substring(7).strip().getBytes(StandardCharsets.UTF_8), token);
            if (!ok) {
                response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
                response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
                return;
            }
            chain.doFilter(request, response);
        }
    }
}
