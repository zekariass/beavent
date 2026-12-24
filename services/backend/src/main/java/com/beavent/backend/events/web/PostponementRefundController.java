package com.beavent.backend.events.web;

import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.Lifecycle;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.RequestContext;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * A ticket holder who cannot come to a postponed date asks for the money back (plan 6.6), inside the time the organizer
 * gave. A signed-in buyer asks for their own order; a guest proves the order with its key.
 */
@RestController
class PostponementRefundController {

    private final Lifecycle lifecycle;
    private final Checkout checkout;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    PostponementRefundController(Lifecycle lifecycle, Checkout checkout, RateLimiter rateLimiter, Limits limits) {
        this.limits = limits;
        this.lifecycle = lifecycle;
        this.checkout = checkout;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/v1/me/event-orders/{orderId}/postponement-refund")
    Lifecycle.Claim mine(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        rateLimiter.hit(
                "postponement-refund:user:" + userId,
                limits.events().postponementRefundsPerUserPerHour(),
                Duration.ofHours(1));
        UUID orgId = checkout.organizationOf(userId, orderId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such order."));
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> lifecycle.claimPostponementRefund(orderId, userId, Instant.now()));
    }

    @PostMapping("/v1/public/event-orders/{orderId}/postponement-refund")
    Lifecycle.Claim guest(
            @PathVariable UUID orderId,
            @RequestHeader(EventCheckoutController.ORDER_KEY_HEADER) String key,
            HttpServletRequest request) {
        rateLimiter.hit(
                "guest-order-key:ip:" + request.getRemoteAddr(),
                limits.events().guestOrderKeysPerIpPerMinute(),
                Duration.ofMinutes(1));
        UUID orgId = checkout.organizationOfGuestOrder(orderId, key)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such order."));
        return RequestContext.forOrganization(null, orgId)
                .call(() -> lifecycle.claimPostponementRefund(orderId, null, Instant.now()));
    }
}
