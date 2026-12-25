package com.beavent.backend.events.web;

import com.beavent.backend.events.Checkout;
import com.beavent.backend.marketing.Marketing;
import com.beavent.backend.payments.Payments;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import com.beavent.backend.platform.RequestContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * Buying tickets (plan 6.4): anyone can ask what tickets cost; a signed-in person places an order, pays it, and sees
 * their orders. A person who is not signed in buys with a phone number proved by a one-time code and reaches the order
 * again with the key they were given; after signing in they claim the orders of that number with a second code.
 */
@RestController
class EventCheckoutController {

    record ExtraBody(
            @NotNull UUID extraId, @Min(1) @Max(100) int quantity) {}

    record ItemBody(
            @NotNull UUID ticketTypeId,
            @Min(1) @Max(500) int quantity,
            @Min(0) Long amountMinor) {}

    record HolderBody(
            @NotNull UUID ticketTypeId,
            @Min(1) @Max(500) int unit,
            @NotBlank @Size(max = 120) String name) {}

    record AnswerBody(
            @NotNull UUID questionId,
            UUID ticketTypeId,
            @Min(1) @Max(500) Integer unit,
            @Size(max = 500) String text,
            @Size(max = 40) String choiceKey) {}

    record QuoteBody(
            UUID occurrenceId,
            @NotEmpty @Size(max = 30) List<@Valid ItemBody> items,
            @Size(max = 40) String promoCode,
            @Size(max = 40) String accessCode,
            @Size(max = 30) List<@Valid ExtraBody> extras,
            @Size(max = 500) List<@Valid HolderBody> holders,
            @Size(max = 1000) List<@Valid AnswerBody> answers,
            UUID waitlistOfferId) {

        Checkout.Request toRequest() {
            return new Checkout.Request(
                    occurrenceId,
                    items.stream()
                            .map(i -> new Checkout.Item(i.ticketTypeId(), i.quantity(), i.amountMinor()))
                            .toList(),
                    promoCode,
                    accessCode,
                    extras == null
                            ? List.of()
                            : extras.stream()
                                    .map(x -> new Checkout.ExtraItem(x.extraId(), x.quantity()))
                                    .toList(),
                    holders == null
                            ? List.of()
                            : holders.stream()
                                    .map(h -> new Checkout.Holder(h.ticketTypeId(), h.unit(), h.name()))
                                    .toList(),
                    answers == null
                            ? List.of()
                            : answers.stream()
                                    .map(a -> new Checkout.Answer(
                                            a.questionId(), a.ticketTypeId(), a.unit(), a.text(), a.choiceKey()))
                                    .toList(),
                    waitlistOfferId);
        }
    }

    record PlaceBody(
            @NotBlank String organizerSlug,
            @NotBlank String eventSlug,
            UUID occurrenceId,
            @NotEmpty @Size(max = 30) List<@Valid ItemBody> items,
            @Size(max = 40) String promoCode,
            @Size(max = 40) String accessCode,
            @Size(max = 30) List<@Valid ExtraBody> extras,
            @Size(max = 500) List<@Valid HolderBody> holders,
            @Size(max = 1000) List<@Valid AnswerBody> answers,
            @Valid Marketing.Agreement marketingAgreement,
            UUID waitlistOfferId) {}

    static final String ORDER_KEY_HEADER = "X-Order-Key";

    record GuestPlaceBody(
            @NotBlank @Size(max = 120) String name,
            @NotNull UUID challengeId,
            @NotNull @Pattern(regexp = "^[0-9]{4,8}$") String code,
            UUID occurrenceId,
            @NotEmpty @Size(max = 30) List<@Valid ItemBody> items,
            @Size(max = 40) String promoCode,
            @Size(max = 40) String accessCode,
            @Size(max = 30) List<@Valid ExtraBody> extras,
            @Size(max = 500) List<@Valid HolderBody> holders,
            @Size(max = 1000) List<@Valid AnswerBody> answers,
            @Valid Marketing.Agreement marketingAgreement) {}

    record ClaimBody(
            @NotNull UUID challengeId,
            @NotNull @Pattern(regexp = "^[0-9]{4,8}$") String code) {}

    record StartPaymentBody(@Size(max = 5) String language) {}

    /** The provider's page to send the person to, and when it stops accepting payment. */
    record PaymentStartBody(UUID attemptId, String redirectUrl, Instant expiresAt, long amountMinor, String currency) {}

    record OrderList(List<Checkout.Summary> items) {}

    private final Checkout checkout;
    private final RateLimiter rateLimiter;
    private final int guestOrdersPerIpPerHour;

    private final Limits limits;

    EventCheckoutController(
            Checkout checkout,
            RateLimiter rateLimiter,
            @org.springframework.beans.factory.annotation.Value("${beavent.events.guest-orders-per-ip-per-hour:20}")
                    int guestOrdersPerIpPerHour,
            Limits limits) {
        this.limits = limits;
        this.checkout = checkout;
        this.rateLimiter = rateLimiter;
        this.guestOrdersPerIpPerHour = guestOrdersPerIpPerHour;
    }

    /** A buyer who types an access code is guessing at what the organizer hid: limit the tries, whoever asks. */
    private void limitCodeTries(String accessCode, String address, String organizer, String event) {
        if (accessCode == null || accessCode.isBlank()) return;
        rateLimiter.hit(
                "access-code:ip:" + address, limits.events().accessCodesPerIpPer10Minutes(), Duration.ofMinutes(10));
        rateLimiter.hit(
                "access-code:event:" + organizer + "/" + event,
                limits.events().accessCodesPerEventPerHour(),
                Duration.ofHours(1));
    }

    private UUID orgOfOrder(UUID userId, UUID orderId) {
        return checkout.organizationOf(userId, orderId)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such order."));
    }

    @PostMapping("/v1/public/events/{organizerSlug}/{eventSlug}/quote")
    Checkout.Quote quote(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @Valid @RequestBody QuoteBody body,
            HttpServletRequest request) {
        rateLimiter.hit(
                "quote:ip:" + request.getRemoteAddr(), limits.events().quotesPerIpPerMinute(), Duration.ofMinutes(1));
        limitCodeTries(body.accessCode(), request.getRemoteAddr(), organizerSlug, eventSlug);
        UUID orgId = checkout.organizationOfEvent(organizerSlug, eventSlug)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
        return RequestContext.forOrganization(null, orgId)
                .call(() -> checkout.quote(organizerSlug, eventSlug, body.toRequest(), Instant.now()));
    }

    @PostMapping("/v1/me/event-orders")
    ResponseEntity<Checkout.Order> place(
            @Valid @RequestBody PlaceBody body, @AuthenticationPrincipal Jwt jwt, HttpServletRequest request) {
        UUID userId = UUID.fromString(jwt.getSubject());
        rateLimiter.hit("order:user:" + userId, limits.events().ordersPerUserPerHour(), Duration.ofHours(1));
        limitCodeTries(body.accessCode(), request.getRemoteAddr(), body.organizerSlug(), body.eventSlug());
        UUID orgId = checkout.organizationOfEvent(body.organizerSlug(), body.eventSlug())
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
        Checkout.Order order = RequestContext.forOrganization(userId, orgId)
                .call(() -> checkout.place(
                        userId,
                        body.organizerSlug(),
                        body.eventSlug(),
                        new QuoteBody(
                                        body.occurrenceId(),
                                        body.items(),
                                        body.promoCode(),
                                        body.accessCode(),
                                        body.extras(),
                                        body.holders(),
                                        body.answers(),
                                        body.waitlistOfferId())
                                .toRequest(),
                        Instant.now()));
        checkout.recordNewsAgreement(order.id(), body.marketingAgreement());
        return ResponseEntity.status(HttpStatus.CREATED).body(order);
    }

    @GetMapping("/v1/me/event-orders")
    OrderList mine(@AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        return new OrderList(checkout.mine(userId));
    }

    @GetMapping("/v1/me/event-orders/{orderId}")
    Checkout.Order order(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOfOrder(userId, orderId);
        return RequestContext.forOrganization(userId, orgId).call(() -> checkout.order(userId, orderId, Instant.now()));
    }

    @PostMapping("/v1/me/event-orders/{orderId}/payment")
    PaymentStartBody startPayment(
            @PathVariable UUID orderId,
            @Valid @RequestBody(required = false) StartPaymentBody body,
            @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOfOrder(userId, orderId);
        Payments.Started started = RequestContext.forOrganization(userId, orgId)
                .call(() ->
                        checkout.startPayment(userId, orderId, body == null ? null : body.language(), Instant.now()));
        return new PaymentStartBody(
                started.attemptId(),
                started.redirectUrl() == null ? null : started.redirectUrl().toString(),
                started.expiresAt(),
                started.amountMinor(),
                started.currency());
    }

    @PostMapping("/v1/me/event-orders/{orderId}/payment/check")
    Checkout.Order checkPayment(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOfOrder(userId, orderId);
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> checkout.checkPayment(userId, orderId, Instant.now()));
    }

    @PostMapping("/v1/me/event-orders/{orderId}/cancel")
    Checkout.Order cancel(@PathVariable UUID orderId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        UUID orgId = orgOfOrder(userId, orderId);
        return RequestContext.forOrganization(userId, orgId)
                .call(() -> checkout.cancel(userId, orderId, Instant.now()));
    }

    // --- guests: no account ---------------------------------------------------------------------------------------

    @PostMapping("/v1/public/events/{organizerSlug}/{eventSlug}/guest-orders")
    ResponseEntity<Checkout.GuestOrder> placeAsGuest(
            @PathVariable String organizerSlug,
            @PathVariable String eventSlug,
            @Valid @RequestBody GuestPlaceBody body,
            HttpServletRequest request) {
        rateLimiter.hit("guest-order:ip:" + request.getRemoteAddr(), guestOrdersPerIpPerHour, Duration.ofHours(1));
        limitCodeTries(body.accessCode(), request.getRemoteAddr(), organizerSlug, eventSlug);
        UUID orgId = checkout.organizationOfEvent(organizerSlug, eventSlug)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such event."));
        Checkout.GuestOrder placed = RequestContext.forOrganization(null, orgId)
                .call(() -> checkout.placeAsGuest(
                        organizerSlug,
                        eventSlug,
                        new QuoteBody(
                                        body.occurrenceId(),
                                        body.items(),
                                        body.promoCode(),
                                        body.accessCode(),
                                        body.extras(),
                                        body.holders(),
                                        body.answers(),
                                        null)
                                .toRequest(),
                        new Checkout.Guest(body.name(), body.challengeId(), body.code()),
                        Instant.now()));
        checkout.recordNewsAgreement(placed.order().id(), body.marketingAgreement());
        return ResponseEntity.status(HttpStatus.CREATED).body(placed);
    }

    private UUID orgOfGuestOrder(UUID orderId, String key, HttpServletRequest request) {
        rateLimiter.hit(
                "guest-order-key:ip:" + request.getRemoteAddr(),
                limits.events().guestOrderKeysPerIpPerMinute(),
                Duration.ofMinutes(1));
        return checkout.organizationOfGuestOrder(orderId, key)
                .orElseThrow(() -> new ApiException(ProblemCode.NOT_FOUND, "There is no such order."));
    }

    @GetMapping("/v1/public/event-orders/{orderId}")
    Checkout.Order guestOrder(
            @PathVariable UUID orderId, @RequestHeader(ORDER_KEY_HEADER) String key, HttpServletRequest request) {
        UUID orgId = orgOfGuestOrder(orderId, key, request);
        return RequestContext.forOrganization(null, orgId).call(() -> checkout.guestOrder(orderId, key, Instant.now()));
    }

    @PostMapping("/v1/public/event-orders/{orderId}/payment")
    PaymentStartBody startGuestPayment(
            @PathVariable UUID orderId,
            @RequestHeader(ORDER_KEY_HEADER) String key,
            @Valid @RequestBody(required = false) StartPaymentBody body,
            HttpServletRequest request) {
        UUID orgId = orgOfGuestOrder(orderId, key, request);
        Payments.Started started = RequestContext.forOrganization(null, orgId)
                .call(() ->
                        checkout.startGuestPayment(orderId, key, body == null ? null : body.language(), Instant.now()));
        return new PaymentStartBody(
                started.attemptId(),
                started.redirectUrl() == null ? null : started.redirectUrl().toString(),
                started.expiresAt(),
                started.amountMinor(),
                started.currency());
    }

    @PostMapping("/v1/public/event-orders/{orderId}/payment/check")
    Checkout.Order checkGuestPayment(
            @PathVariable UUID orderId, @RequestHeader(ORDER_KEY_HEADER) String key, HttpServletRequest request) {
        UUID orgId = orgOfGuestOrder(orderId, key, request);
        return RequestContext.forOrganization(null, orgId)
                .call(() -> checkout.checkGuestPayment(orderId, key, Instant.now()));
    }

    @PostMapping("/v1/public/event-orders/{orderId}/cancel")
    Checkout.Order cancelGuestOrder(
            @PathVariable UUID orderId, @RequestHeader(ORDER_KEY_HEADER) String key, HttpServletRequest request) {
        UUID orgId = orgOfGuestOrder(orderId, key, request);
        return RequestContext.forOrganization(null, orgId)
                .call(() -> checkout.cancelGuestOrder(orderId, key, Instant.now()));
    }

    /** After sign-in: the guest orders of the number the code (purpose CLAIM_GUEST_ORDERS) went to become the person's. */
    @PostMapping("/v1/me/event-orders/claim")
    Checkout.Claimed claim(@Valid @RequestBody ClaimBody body, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        rateLimiter.hit("claim:user:" + userId, limits.events().claimsPerUserPerHour(), Duration.ofHours(1));
        return checkout.claimGuestOrders(userId, body.challengeId(), body.code(), Instant.now());
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints checkoutPublicEndpoints() {
            return () -> List.of(
                    "/v1/public/events/*/*/quote", "/v1/public/events/*/*/guest-orders", "/v1/public/event-orders/**");
        }
    }
}
