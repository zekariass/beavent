package com.beavent.backend.events.web;

import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The tickets of an order (plan 6.5): a signed-in person lists theirs and opens one with its QR text; a guest reads the
 * tickets of their order with the order's key; anyone can ask whether a serial names a good ticket, and learns nothing
 * more. Answers that carry a QR text are never cached.
 */
@RestController
class TicketCredentialController {

    record TicketList(List<TicketCredentials.Ticket> items) {}

    private final TicketCredentials tickets;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    TicketCredentialController(TicketCredentials tickets, RateLimiter rateLimiter, Limits limits) {
        this.limits = limits;
        this.tickets = tickets;
        this.rateLimiter = rateLimiter;
    }

    /** The person's tickets, without their QR texts (open one for that). */
    @GetMapping("/v1/me/tickets")
    ResponseEntity<TicketList> mine(
            @RequestParam(required = false) UUID orderId,
            @RequestParam(defaultValue = "false") boolean validOnly,
            @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        return noStore(new TicketList(tickets.mine(userId, orderId, validOnly)));
    }

    @GetMapping("/v1/me/tickets/{ticketId}")
    ResponseEntity<TicketCredentials.Ticket> mineOne(@PathVariable UUID ticketId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        return noStore(tickets.mineOne(userId, ticketId));
    }

    /**
     * How the holder joins an online or hybrid event: the join link, revealed to the holder of a good ticket only (and
     * not before the organizer's reveal time). Never cached, never logged, limited per person.
     */
    @GetMapping("/v1/me/tickets/{ticketId}/online")
    ResponseEntity<TicketCredentials.OnlineAccess> online(
            @PathVariable UUID ticketId, @AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getSubject());
        rateLimiter.hit(
                "ticket-online:user:" + userId, limits.events().ticketsOnlinePerUserPerMinute(), Duration.ofMinutes(1));
        return noStore(tickets.online(userId, ticketId));
    }

    /** The tickets of a guest's order, with their QR texts; the order's key is the proof. */
    @GetMapping("/v1/public/event-orders/{orderId}/tickets")
    ResponseEntity<TicketList> guestTickets(
            @PathVariable UUID orderId,
            @RequestHeader(EventCheckoutController.ORDER_KEY_HEADER) String key,
            HttpServletRequest request) {
        rateLimiter.hit(
                "guest-order-key:ip:" + request.getRemoteAddr(),
                limits.events().guestOrderKeysPerIpPerMinute(),
                Duration.ofMinutes(1));
        return noStore(new TicketList(tickets.ofGuestOrder(orderId, key)));
    }

    /** Whether a serial names a good ticket: yes or no, and nothing else. */
    @GetMapping("/v1/public/tickets/{serial}")
    ResponseEntity<TicketCredentials.Check> check(@PathVariable String serial, HttpServletRequest request) {
        rateLimiter.hit(
                "ticket-serial:ip:" + request.getRemoteAddr(),
                limits.events().serialLookupsPerIpPerMinute(),
                Duration.ofMinutes(1));
        return noStore(tickets.check(serial));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints ticketPublicEndpoints() {
            return () -> List.of("/v1/public/tickets/*");
        }
    }
}
