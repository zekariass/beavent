package com.beavent.backend.events.web;

import com.beavent.backend.events.Tickets;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Ticket types, prices, capacity and holds of an organization's event (plan 6.3). Needs {@code events.manage}. */
@RestController
class OrgTicketsController {

    private final Tickets tickets;

    OrgTicketsController(Tickets tickets) {
        this.tickets = tickets;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(OrgEventsController.MANAGE);
    }

    record PhaseBody(
            @NotNull Map<String, String> name,
            @Min(1) long priceMinor,
            Instant startsAt,
            Instant endsAt,
            @Min(1) Integer quantityLimit) {}

    record TicketTypeBody(
            @NotNull Map<String, String> name,
            Map<String, String> description,
            @NotBlank String pricing,
            @Min(0) long priceMinor,
            @Min(0) Long minPriceMinor,
            String visibility,
            @Min(1) Integer quantity,
            @Min(1) Integer minPerOrder,
            @Min(1) @Max(500) Integer maxPerOrder,
            Instant salesStartAt,
            Instant salesEndAt,
            UUID releaseAfterTicketTypeId,
            Boolean transferable,
            Boolean requiresAttendeeDetails,
            String feeHandling,
            @Min(1) @Max(100) Integer admissionsPerUnit,
            String status,
            @Size(max = 6) List<@Valid PhaseBody> phases,
            String validity) {

        Tickets.TicketTypeInput toInput() {
            return new Tickets.TicketTypeInput(
                    name,
                    description,
                    pricing,
                    priceMinor,
                    minPriceMinor,
                    visibility,
                    quantity,
                    minPerOrder,
                    maxPerOrder,
                    salesStartAt,
                    salesEndAt,
                    releaseAfterTicketTypeId,
                    transferable,
                    requiresAttendeeDetails,
                    feeHandling,
                    admissionsPerUnit,
                    status,
                    phases == null
                            ? List.of()
                            : phases.stream()
                                    .map(p -> new Tickets.PhaseInput(
                                            p.name(), p.priceMinor(), p.startsAt(), p.endsAt(), p.quantityLimit()))
                                    .toList(),
                    validity);
        }
    }

    record TicketTypeList(List<Tickets.TicketTypeView> items) {}

    record HoldList(List<Tickets.HoldView> items) {}

    record PoolBody(
            @NotBlank @Size(max = 60) String name,
            @Min(1) int quantity,
            @NotNull @Size(min = 1) List<UUID> ticketTypeIds) {}

    record CapacityBody(
            @Min(1) Integer total, @Size(max = 10) List<@Valid PoolBody> pools) {}

    record HoldBody(
            UUID occurrenceId,
            UUID ticketTypeId,
            @NotBlank @Size(max = 80) String name,
            @Min(1) int quantity) {}

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/ticket-types")
    TicketTypeList types(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return new TicketTypeList(tickets.types(manage().orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/ticket-types")
    @ResponseStatus(HttpStatus.CREATED)
    Tickets.TicketTypeView create(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody TicketTypeBody body) {
        OrgAccess access = manage();
        return tickets.create(access.orgId(), access.userId(), eventId, body.toInput(), Instant.now());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/ticket-types/{typeId}")
    Tickets.TicketTypeView update(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID typeId,
            @Valid @RequestBody TicketTypeBody body) {
        OrgAccess access = manage();
        return tickets.update(access.orgId(), access.userId(), eventId, typeId, body.toInput(), Instant.now());
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/ticket-types/{typeId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID typeId) {
        OrgAccess access = manage();
        tickets.delete(access.orgId(), access.userId(), eventId, typeId, Instant.now());
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/capacity")
    Tickets.Capacity capacity(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return tickets.capacity(manage().orgId(), eventId);
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/capacity")
    Tickets.Capacity saveCapacity(
            @PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody CapacityBody body) {
        OrgAccess access = manage();
        return tickets.saveCapacity(
                access.orgId(),
                access.userId(),
                eventId,
                new Tickets.Capacity(
                        body.total(),
                        body.pools() == null
                                ? List.of()
                                : body.pools().stream()
                                        .map(p -> new Tickets.Pool(p.name(), p.quantity(), p.ticketTypeIds()))
                                        .toList()),
                Instant.now());
    }

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/holds")
    HoldList holds(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return new HoldList(tickets.holds(manage().orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/holds")
    @ResponseStatus(HttpStatus.CREATED)
    Tickets.HoldView hold(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody HoldBody body) {
        OrgAccess access = manage();
        return tickets.hold(
                access.orgId(),
                access.userId(),
                eventId,
                new Tickets.HoldInput(body.occurrenceId(), body.ticketTypeId(), body.name(), body.quantity()));
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/holds/{holdId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void release(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID holdId) {
        OrgAccess access = manage();
        tickets.release(access.orgId(), access.userId(), eventId, holdId);
    }
}
