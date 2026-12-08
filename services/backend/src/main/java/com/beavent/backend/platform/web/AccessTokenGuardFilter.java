package com.beavent.backend.platform.web;

import com.beavent.backend.platform.AccessTokenGuard;
import com.beavent.backend.platform.ProblemCode;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Runs the {@link AccessTokenGuard} on every request that carries a valid person's access token (SEC-11): a token
 * whose session was signed out or revoked is answered {@code 401 UNAUTHENTICATED} at once, not when it expires; when
 * the guard cannot tell and the request may not go ahead without it, {@code 503} with {@code Retry-After}.
 */
final class AccessTokenGuardFilter extends OncePerRequestFilter {

    private final List<AccessTokenGuard> guards;
    private final ProblemResponses problems;

    AccessTokenGuardFilter(List<AccessTokenGuard> guards, ProblemResponses problems) {
        this.guards = guards;
        this.problems = problems;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication instanceof JwtAuthenticationToken token) {
            for (AccessTokenGuard guard : guards) {
                switch (guard.check(token.getToken(), request.getMethod(), request.getRequestURI())) {
                    case REVOKED -> {
                        SecurityContextHolder.clearContext();
                        problems.write(response, ProblemCode.UNAUTHENTICATED);
                        return;
                    }
                    case UNAVAILABLE -> {
                        SecurityContextHolder.clearContext();
                        response.setHeader("Retry-After", "5");
                        problems.write(response, ProblemCode.INTERNAL, HttpStatus.SERVICE_UNAVAILABLE);
                        return;
                    }
                    case ALLOW -> {}
                }
            }
        }
        chain.doFilter(request, response);
    }
}
