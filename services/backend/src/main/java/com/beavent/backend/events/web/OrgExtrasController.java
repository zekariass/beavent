package com.beavent.backend.events.web;

import com.beavent.backend.events.Extras;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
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

/** The add-ons (merchandise for pickup at the event) of an organization's event (plan 6.4). Needs {@code events.manage}. */
@RestController
class OrgExtrasController {

    private final Extras extras;

    OrgExtrasController(Extras extras) {
        this.extras = extras;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(OrgEventsController.MANAGE);
    }

    record ExtraBody(
            @NotNull Map<String, String> name,
            Map<String, String> description,
            Map<String, String> pickupNote,
            @Min(0) long priceMinor,
            @Min(0) Integer quantity,
            @Min(1) @Max(100) Integer maxPerOrder,
            String status) {

        Extras.Input toInput() {
            return new Extras.Input(name, description, pickupNote, priceMinor, quantity, maxPerOrder, status);
        }
    }

    record ExtraList(List<Extras.View> items) {}

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/extras")
    ExtraList list(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return new ExtraList(extras.list(manage().orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/extras")
    @ResponseStatus(HttpStatus.CREATED)
    Extras.View create(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody ExtraBody body) {
        OrgAccess access = manage();
        return extras.create(access.orgId(), access.userId(), eventId, body.toInput());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/extras/{extraId}")
    Extras.View update(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID extraId,
            @Valid @RequestBody ExtraBody body) {
        OrgAccess access = manage();
        return extras.update(access.orgId(), access.userId(), eventId, extraId, body.toInput());
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/extras/{extraId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID extraId) {
        OrgAccess access = manage();
        extras.delete(access.orgId(), access.userId(), eventId, extraId);
    }
}
