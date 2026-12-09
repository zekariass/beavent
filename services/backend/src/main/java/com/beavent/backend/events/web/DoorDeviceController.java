package com.beavent.backend.events.web;

import com.beavent.backend.events.DoorCounters;
import com.beavent.backend.events.Doors;
import com.beavent.backend.events.Scanning;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * What a scanner device itself calls (plan 7.1). Not a person's session: the device exchanges the pairing code it was
 * shown for a credential ({@code POST /v1/door/pair}, public) and sends the credential as
 * {@code Authorization: Device <credential>} afterwards. Scanning (7.3) and the offline manifest (7.2) are added under
 * {@code /v1/door/} and authenticate with {@link #session}.
 */
@RestController
class DoorDeviceController {

    record PairBody(
            @NotBlank @Size(max = 20) String code,
            @NotBlank @Size(min = 8, max = 100) String installationId,
            @NotBlank @Pattern(regexp = "IOS|ANDROID|WEB") String platform,
            @Size(max = 40) String appVersion,
            @Size(max = 40) String gateName,
            @Size(max = 60) String staffName) {}

    record ScanBody(
            @NotNull UUID clientScanId,
            @Pattern(regexp = "[0-9a-f]{64}") String credentialHash,
            @Size(max = 100) String qr,
            @Size(max = 40) String serial,
            @NotNull Instant scannedAt,
            @Pattern(regexp = "IN|OUT") String direction,
            UUID occurrenceId,
            @Size(max = 40) String gate,
            Boolean offline,

            @Pattern(regexp = "ADMITTED|READMITTED|EXITED|ALREADY_INSIDE|NOT_FOUND|WRONG_OCCURRENCE|VOID|NOT_YET_OPEN")
            String deviceResult) {}

    record ScansBody(@NotEmpty @Size(max = 500) List<@Valid ScanBody> scans) {}

    private final Doors doors;
    private final Scanning scanning;
    private final DoorCounters counters;
    private final RateLimiter rateLimiter;
    private final int pairAttemptsPerIp;

    DoorDeviceController(
            Doors doors,
            Scanning scanning,
            DoorCounters counters,
            RateLimiter rateLimiter,
            @Value("${beavent.events.device-pair-attempts-per-ip-per-10-minutes:20}") int pairAttemptsPerIp) {
        this.doors = doors;
        this.scanning = scanning;
        this.counters = counters;
        this.rateLimiter = rateLimiter;
        this.pairAttemptsPerIp = pairAttemptsPerIp;
    }

    /** The device behind {@code Authorization: Device <credential>}. */
    Doors.DeviceSession session(String authorization) {
        if (authorization == null || !authorization.startsWith("Device ")) {
            throw new ApiException(ProblemCode.UNAUTHENTICATED, "This device is not signed in. Pair it.");
        }
        return doors.authenticate(authorization.substring("Device ".length()).strip());
    }

    @PostMapping("/v1/door/pair")
    Doors.Paired pair(@Valid @RequestBody PairBody body, HttpServletRequest request) {
        rateLimiter.hit("door-pair:ip:" + request.getRemoteAddr(), pairAttemptsPerIp, Duration.ofMinutes(10));
        return doors.pair(new Doors.Pairing(
                body.code(),
                body.installationId(),
                body.platform(),
                body.appVersion(),
                body.gateName(),
                body.staffName()));
    }

    @GetMapping("/v1/door/device")
    Doors.DeviceSelf self(@RequestHeader(value = "Authorization", required = false) String authorization) {
        return doors.self(session(authorization));
    }

    /** The key manifests are signed with (plan 7.2); a device keeps it from pairing and checks every manifest with it. */
    @GetMapping("/v1/door/manifest/key")
    Scanning.ManifestKey manifestKey(@RequestHeader(value = "Authorization", required = false) String authorization) {
        session(authorization);
        return scanning.manifestKey();
    }

    /** The tickets of the device's scope, whole or the changes since a version (plan 7.2). Not cached. */
    @GetMapping("/v1/door/manifest")
    ResponseEntity<Scanning.Manifest> manifest(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "5000") int limit) {
        return noStore(
                scanning.manifest(session(authorization), Math.max(0, since), Math.max(100, Math.min(limit, 20000))));
    }

    /** Scans made online or offline; the server decides each and sending one again returns the first answer (7.3). */
    @PostMapping("/v1/door/scans")
    ResponseEntity<Scanning.ScanReport> scans(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @Valid @RequestBody ScansBody body) {
        Doors.DeviceSession session = session(authorization);
        return noStore(scanning.scan(
                session,
                body.scans().stream()
                        .map(s -> new Scanning.ScanInput(
                                s.clientScanId(),
                                s.credentialHash(),
                                s.qr(),
                                s.serial(),
                                s.scannedAt(),
                                s.direction(),
                                s.occurrenceId(),
                                s.gate(),
                                Boolean.TRUE.equals(s.offline()),
                                s.deviceResult()))
                        .toList()));
    }

    /**
     * The door counters of the device's own event, or of its date (plan 7.4), for the phone that is the device: it asks
     * again every few seconds while it is online. The same numbers as the people's endpoint, for the device's scope only.
     */
    @GetMapping("/v1/door/counters")
    ResponseEntity<DoorCounters.Snapshot> counters(
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        Doors.DeviceSession session = session(authorization);
        if (session.eventId() == null) {
            throw new ApiException(ProblemCode.FORBIDDEN, "This device is not set up for an event.");
        }
        return noStore(counters.snapshot(
                session.orgId(),
                session.eventId(),
                session.occurrenceId(),
                session.occurrenceId() == null ? null : java.util.Set.of(session.occurrenceId())));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    @Configuration(proxyBeanMethods = false)
    static class Endpoints {

        @Bean
        PublicEndpoints doorPublicEndpoints() {
            // Authenticated by the device credential or the pairing code, not by a person's token.
            return () -> List.of("/v1/door/**");
        }
    }
}
