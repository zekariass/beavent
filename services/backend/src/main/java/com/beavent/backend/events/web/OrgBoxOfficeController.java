package com.beavent.backend.events.web;

import com.beavent.backend.commerce.CashDrawers;
import com.beavent.backend.commerce.Receipts;
import com.beavent.backend.events.BoxOffice;
import com.beavent.backend.events.Checkout;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Idempotency;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Selling tickets at the door (plan 7.5). The rights are those of the door roles, for the event or for one date: {@code
 * pos.sell} to look at what is for sale and to sell (the {@code BOX_OFFICE} role holds it, and holds nothing else of the
 * counter: the organization's own till is not reachable from here), {@code pos.cash_drawer} for the drawer of the date,
 * and {@code refunds.create}, held for the organization, to give money back. Answers that carry a QR text are never
 * cached.
 */
@RestController
class OrgBoxOfficeController {

    static final String SELL = "pos.sell";
    static final String DRAWER = "pos.cash_drawer";
    static final String REFUND = "refunds.create";

    record ItemBody(
            @NotNull UUID ticketTypeId,
            @Min(1) @Max(100) int quantity,
            @Min(0) @Max(100_000_000_00L) Long amountMinor) {}

    record SaleBody(
            UUID occurrenceId,
            @NotEmpty @Size(max = 20) List<@Valid ItemBody> items,
            @Min(0) @Max(100_000_000_00L) Long cashTenderedMinor,
            @Size(max = 120) String buyerName,
            @Size(max = 30) String buyerPhone,
            @Pattern(regexp = "am|en") String language) {

        BoxOffice.Sale toSale() {
            return new BoxOffice.Sale(
                    occurrenceId,
                    items.stream()
                            .map(i -> new Checkout.Item(i.ticketTypeId(), i.quantity(), i.amountMinor()))
                            .toList(),
                    cashTenderedMinor,
                    buyerName,
                    buyerPhone,
                    language);
        }
    }

    record OpenBody(
            @NotNull UUID occurrenceId,
            @Min(0) @Max(100_000_000_00L) long openingFloatMinor) {}

    record MovementBody(
            @NotBlank @Pattern(regexp = "PAY_IN|PAY_OUT|DROP")
            String kind,

            @Min(1) @Max(100_000_000_00L) long amountMinor,
            @Size(max = 200) String note) {}

    record CloseBody(@Min(0) @Max(100_000_000_00L) long countedMinor) {}

    record RefundLineBody(
            @NotNull UUID orderLineId, @Min(1) @Max(1000) int quantity) {}

    record RefundBody(
            @Size(max = 20) List<@Valid RefundLineBody> lines,

            @NotBlank @Pattern(regexp = "CUSTOMER_REQUEST|GOODWILL|ORDER_ADJUSTMENT")
            String reason,

            @NotBlank @Size(min = 3, max = 300) String note) {}

    record Sales(List<BoxOffice.SaleRow> items) {}

    record ReceiptSent(String via) {}

    private final BoxOffice boxOffice;

    OrgBoxOfficeController(BoxOffice boxOffice) {
        this.boxOffice = boxOffice;
    }

    private static ApiException forbidden(String permission) {
        return new ApiException(ProblemCode.FORBIDDEN, "Your role does not allow this (" + permission + ").");
    }

    /**
     * The date a request is about, when the person may use {@code permission} there: anyone with the permission for the
     * event may use any date (and none given means the date under way); someone assigned to dates only, those dates.
     */
    private static UUID dateFor(OrgAccess access, String permission, UUID eventId, UUID occurrenceId) {
        if (access.canForEvent(permission, eventId)) {
            return occurrenceId;
        }
        var assigned = access.occurrencesWith(permission, eventId);
        if (assigned.isEmpty()) {
            throw forbidden(permission);
        }
        if (occurrenceId == null) {
            if (assigned.size() == 1) return assigned.iterator().next();
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a date.");
        }
        if (!assigned.contains(occurrenceId)) {
            throw forbidden(permission);
        }
        return occurrenceId;
    }

    private static <T> ResponseEntity<T> noStore(HttpStatus status, T body) {
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .body(body);
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/box-office")
    ResponseEntity<BoxOffice.Menu> menu(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @RequestParam(required = false) UUID occurrenceId) {
        OrgAccess access = OrgAccess.current();
        UUID date = dateFor(access, SELL, eventId, occurrenceId);
        return noStore(HttpStatus.OK, boxOffice.menu(access.orgId(), eventId, date, Instant.now()));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/quote")
    ResponseEntity<Checkout.Quote> quote(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody SaleBody body) {
        OrgAccess access = OrgAccess.current();
        BoxOffice.Sale sale = body.toSale();
        UUID date = dateFor(access, SELL, eventId, sale.occurrenceId());
        return noStore(
                HttpStatus.OK,
                boxOffice.quote(
                        access.orgId(),
                        eventId,
                        new BoxOffice.Sale(date, sale.items(), null, null, null, null),
                        Instant.now()));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales")
    ResponseEntity<BoxOffice.Sold> sell(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @RequestHeader(Idempotency.HEADER) String key,
            @Valid @RequestBody SaleBody body) {
        OrgAccess access = OrgAccess.current();
        BoxOffice.Sale sale = body.toSale();
        UUID date = dateFor(access, SELL, eventId, sale.occurrenceId());
        BoxOffice.Sold sold = boxOffice.sell(
                access.orgId(),
                access.userId(),
                eventId,
                key,
                new BoxOffice.Sale(
                        date,
                        sale.items(),
                        sale.cashTenderedMinor(),
                        sale.buyerName(),
                        sale.buyerPhone(),
                        sale.language()),
                Instant.now());
        return ResponseEntity.status(sold.replayed() ? HttpStatus.OK : HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore())
                .header(Idempotency.REPLAYED_HEADER, String.valueOf(sold.replayed()))
                .body(sold);
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales")
    ResponseEntity<Sales> sales(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @RequestParam(required = false) UUID occurrenceId) {
        OrgAccess access = OrgAccess.current();
        UUID date = dateFor(access, SELL, eventId, occurrenceId);
        if (date == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a date.");
        }
        return noStore(HttpStatus.OK, new Sales(boxOffice.sales(access.orgId(), eventId, date)));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}")
    ResponseEntity<BoxOffice.Sold> sale(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID orderId) {
        OrgAccess access = OrgAccess.current();
        dateFor(access, SELL, eventId, boxOffice.saleOccurrence(access.orgId(), eventId, orderId));
        return noStore(HttpStatus.OK, boxOffice.sale(access.orgId(), eventId, orderId));
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/receipt")
    ResponseEntity<Receipts.View> receipt(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID orderId) {
        OrgAccess access = OrgAccess.current();
        dateFor(access, SELL, eventId, boxOffice.saleOccurrence(access.orgId(), eventId, orderId));
        return noStore(HttpStatus.OK, boxOffice.receipt(access.orgId(), eventId, orderId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/receipt/send")
    ResponseEntity<ReceiptSent> sendReceipt(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID orderId) {
        OrgAccess access = OrgAccess.current();
        dateFor(access, SELL, eventId, boxOffice.saleOccurrence(access.orgId(), eventId, orderId));
        Receipts.Sent sent = boxOffice.sendReceipt(access.orgId(), access.userId(), eventId, orderId, Instant.now());
        return noStore(HttpStatus.OK, new ReceiptSent(sent.via()));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/refunds")
    ResponseEntity<BoxOffice.Refunded> refund(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID orderId,
            @RequestHeader(Idempotency.HEADER) String key,
            @Valid @RequestBody RefundBody body) {
        OrgAccess access = OrgAccess.current().require(REFUND);
        boxOffice.saleOccurrence(access.orgId(), eventId, orderId);
        return noStore(
                HttpStatus.OK,
                boxOffice.refund(
                        access.orgId(),
                        access.userId(),
                        eventId,
                        orderId,
                        key,
                        new BoxOffice.RefundRequest(
                                body.lines() == null
                                        ? null
                                        : body.lines().stream()
                                                .map(l -> new BoxOffice.RefundLine(l.orderLineId(), l.quantity()))
                                                .toList(),
                                body.reason(),
                                body.note()),
                        Instant.now()));
    }

    // --- the drawer ----------------------------------------------------------------------------------------------

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer")
    ResponseEntity<BoxOffice.Drawer> drawer(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @RequestParam(required = false) UUID occurrenceId) {
        OrgAccess access = OrgAccess.current();
        UUID date = dateFor(access, DRAWER, eventId, occurrenceId);
        if (date == null) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "Choose a date.");
        }
        return noStore(HttpStatus.OK, boxOffice.drawer(access.orgId(), eventId, date));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/open")
    @ResponseStatus(HttpStatus.CREATED)
    CashDrawers.Session open(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody OpenBody body) {
        OrgAccess access = OrgAccess.current();
        UUID date = dateFor(access, DRAWER, eventId, body.occurrenceId());
        return boxOffice.openDrawer(access.orgId(), access.userId(), eventId, date, body.openingFloatMinor());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/{sessionId}/movements")
    CashDrawers.Session movement(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID sessionId,
            @Valid @RequestBody MovementBody body) {
        OrgAccess access = OrgAccess.current();
        dateFor(access, DRAWER, eventId, boxOffice.drawerOccurrence(access.orgId(), eventId, sessionId));
        return boxOffice.drawerMovement(
                access.orgId(), access.userId(), eventId, sessionId, body.kind(), body.amountMinor(), body.note());
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/{sessionId}/close")
    CashDrawers.Session close(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID sessionId,
            @Valid @RequestBody CloseBody body) {
        OrgAccess access = OrgAccess.current();
        dateFor(access, DRAWER, eventId, boxOffice.drawerOccurrence(access.orgId(), eventId, sessionId));
        return boxOffice.closeDrawer(access.orgId(), access.userId(), eventId, sessionId, body.countedMinor());
    }
}
