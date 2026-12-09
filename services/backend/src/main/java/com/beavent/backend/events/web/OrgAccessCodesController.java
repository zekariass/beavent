package com.beavent.backend.events.web;

import com.beavent.backend.events.AccessCodes;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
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

/** The access codes that unlock an event's hidden ticket types (plan 6.4). Needs {@code events.manage}. */
@RestController
class OrgAccessCodesController {

    private final AccessCodes codes;

    OrgAccessCodesController(AccessCodes codes) {
        this.codes = codes;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(OrgEventsController.MANAGE);
    }

    record CodeBody(
            @NotBlank @Size(max = 32) String code,
            @Size(max = 80) String label,
            @Min(1) Integer maxUses,
            Instant validFrom,
            Instant validUntil,
            String status,
            @NotEmpty @Size(max = 30) List<UUID> ticketTypeIds) {

        AccessCodes.Input toInput() {
            return new AccessCodes.Input(code, label, maxUses, validFrom, validUntil, status, ticketTypeIds);
        }
    }

    record CodeList(List<AccessCodes.View> items) {}

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/access-codes")
    CodeList list(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return new CodeList(codes.list(manage().orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/access-codes")
    @ResponseStatus(HttpStatus.CREATED)
    AccessCodes.View create(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody CodeBody body) {
        OrgAccess access = manage();
        return codes.create(access.orgId(), access.userId(), eventId, body.toInput());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/access-codes/{codeId}")
    AccessCodes.View update(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID codeId,
            @Valid @RequestBody CodeBody body) {
        OrgAccess access = manage();
        return codes.update(access.orgId(), access.userId(), eventId, codeId, body.toInput());
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/access-codes/{codeId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID codeId) {
        OrgAccess access = manage();
        codes.delete(access.orgId(), access.userId(), eventId, codeId);
    }
}
