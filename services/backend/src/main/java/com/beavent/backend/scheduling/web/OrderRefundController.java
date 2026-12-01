package com.beavent.backend.scheduling.web;

import com.beavent.backend.scheduling.internal.OrderRefunds;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Refunds the business starts for a sale (plan 5.1). */
@RestController
@RequestMapping("/v1/orgs/{orgId}/orders/{orderId}")
class OrderRefundController {

    record LineInput(@NotNull UUID lineId, @Min(1) @Max(999) int quantity, Boolean restock) {}

    record RefundInput(
            List<@Valid LineInput> lines,
            @Min(1) Long amountMinor,

            @NotNull @Pattern(regexp = "CUSTOMER_REQUEST|GOODWILL|ORDER_ADJUSTMENT")
            String reason,

            @NotNull @Size(min = 3, max = 300) String note,
            @Pattern(regexp = "ORIGINAL|CREDIT") String destination,
            @Size(min = 8, max = 80) String key) {}

    private final OrderRefunds refunds;

    OrderRefundController(OrderRefunds refunds) {
        this.refunds = refunds;
    }

    @GetMapping("/refundable")
    OrderRefunds.Refundable refundable(@PathVariable UUID orgId, @PathVariable UUID orderId) {
        return refunds.refundable(OrgAccess.current(), orderId);
    }

    @PostMapping("/refunds")
    @ResponseStatus(HttpStatus.CREATED)
    OrderRefunds.Result refund(
            @PathVariable UUID orgId, @PathVariable UUID orderId, @Valid @RequestBody RefundInput body) {
        return refunds.issue(
                OrgAccess.current(),
                orderId,
                new OrderRefunds.Request(
                        body.lines() == null
                                ? null
                                : body.lines().stream()
                                        .map(l -> new OrderRefunds.LineRequest(
                                                l.lineId(), l.quantity(), Boolean.TRUE.equals(l.restock())))
                                        .toList(),
                        body.amountMinor(),
                        body.reason(),
                        body.note(),
                        body.destination() == null ? "ORIGINAL" : body.destination(),
                        null,
                        body.key(),
                        false),
                Instant.now());
    }
}
