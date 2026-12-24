package com.beavent.backend.events.web;

import com.beavent.backend.events.TicketCredentials;
import com.beavent.backend.events.TicketTransfers;
import com.beavent.backend.platform.Limits;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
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
 * Giving a ticket to someone else (plan 6.5): the holder (a signed-in person, or the guest of an order with its key)
 * offers one ticket to a phone number or an email address; the recipient accepts with an account, by being the person
 * the offer names or by holding the link with its code. The code travels in a header, never in a path that is logged.
 * Every answer is {@code no-store}: an accepted ticket carries its new QR text.
 */
@RestController
class TicketTransferController {

    static final String CODE_HEADER = "X-Transfer-Code";

    record OfferBody(
            @Size(max = 40) String phone,
            @Size(max = 254) String email,
            @Size(max = 5) String language) {}

    record AnswerBody(@Size(max = 100) String code) {}

    record TransferList(List<TicketTransfers.Transfer> items) {}

    private final TicketTransfers transfers;
    private final RateLimiter rateLimiter;

    private final Limits limits;

    TicketTransferController(TicketTransfers transfers, RateLimiter rateLimiter, Limits limits) {
        this.limits = limits;
        this.transfers = transfers;
        this.rateLimiter = rateLimiter;
    }

    private static UUID user(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }

    private static <T> ResponseEntity<T> noStore(HttpStatus status, T body) {
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .body(body);
    }

    private static ResponseEntity<TicketTransfers.Transfer> sent(TicketTransfers.Sent sent) {
        return noStore(sent.created() ? HttpStatus.CREATED : HttpStatus.OK, sent.transfer());
    }

    private static TicketTransfers.Recipient to(OfferBody body) {
        return new TicketTransfers.Recipient(body.phone(), body.email());
    }

    @PostMapping("/v1/me/tickets/{ticketId}/transfers")
    ResponseEntity<TicketTransfers.Transfer> offer(
            @PathVariable UUID ticketId, @Valid @RequestBody OfferBody body, @AuthenticationPrincipal Jwt jwt) {
        return sent(transfers.offer(user(jwt), ticketId, to(body), body.language()));
    }

    @PostMapping("/v1/public/event-orders/{orderId}/tickets/{ticketId}/transfers")
    ResponseEntity<TicketTransfers.Transfer> offerAsGuest(
            @PathVariable UUID orderId,
            @PathVariable UUID ticketId,
            @RequestHeader(EventCheckoutController.ORDER_KEY_HEADER) String key,
            @Valid @RequestBody OfferBody body,
            HttpServletRequest request) {
        rateLimiter.hit(
                "guest-order-key:ip:" + request.getRemoteAddr(),
                limits.events().guestOrderKeysPerIpPerMinute(),
                Duration.ofMinutes(1));
        return sent(transfers.offerAsGuest(orderId, key, ticketId, to(body), body.language()));
    }

    @PostMapping("/v1/me/ticket-transfers/{transferId}/cancel")
    ResponseEntity<TicketTransfers.Transfer> cancel(@PathVariable UUID transferId, @AuthenticationPrincipal Jwt jwt) {
        return noStore(HttpStatus.OK, transfers.cancel(user(jwt), transferId));
    }

    @PostMapping("/v1/public/event-orders/{orderId}/ticket-transfers/{transferId}/cancel")
    ResponseEntity<TicketTransfers.Transfer> cancelAsGuest(
            @PathVariable UUID orderId,
            @PathVariable UUID transferId,
            @RequestHeader(EventCheckoutController.ORDER_KEY_HEADER) String key,
            HttpServletRequest request) {
        rateLimiter.hit(
                "guest-order-key:ip:" + request.getRemoteAddr(),
                limits.events().guestOrderKeysPerIpPerMinute(),
                Duration.ofMinutes(1));
        return noStore(HttpStatus.OK, transfers.cancelAsGuest(orderId, key, transferId));
    }

    @GetMapping("/v1/me/ticket-transfers")
    ResponseEntity<TransferList> incoming(@AuthenticationPrincipal Jwt jwt) {
        return noStore(HttpStatus.OK, new TransferList(transfers.incoming(user(jwt))));
    }

    @GetMapping("/v1/me/ticket-transfers/{transferId}")
    ResponseEntity<TicketTransfers.Transfer> one(
            @PathVariable UUID transferId,
            @RequestHeader(value = CODE_HEADER, required = false) String code,
            @AuthenticationPrincipal Jwt jwt) {
        return noStore(HttpStatus.OK, transfers.view(user(jwt), transferId, code));
    }

    @PostMapping("/v1/me/ticket-transfers/{transferId}/accept")
    ResponseEntity<TicketCredentials.Ticket> accept(
            @PathVariable UUID transferId,
            @RequestBody(required = false) @Valid AnswerBody body,
            @AuthenticationPrincipal Jwt jwt) {
        return noStore(HttpStatus.OK, transfers.accept(user(jwt), transferId, body == null ? null : body.code()));
    }

    @PostMapping("/v1/me/ticket-transfers/{transferId}/decline")
    ResponseEntity<TicketTransfers.Transfer> decline(
            @PathVariable UUID transferId,
            @RequestBody(required = false) @Valid AnswerBody body,
            @AuthenticationPrincipal Jwt jwt) {
        return noStore(HttpStatus.OK, transfers.decline(user(jwt), transferId, body == null ? null : body.code()));
    }
}
