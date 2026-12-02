package com.beavent.backend.events.web;

import com.beavent.backend.events.Doors;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.PublicEndpoints;
import com.beavent.backend.platform.RateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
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
            @Size(max = 40) String appVersion) {}

    private final Doors doors;
    private final RateLimiter rateLimiter;
    private final int pairAttemptsPerIp;

    DoorDeviceController(
            Doors doors,
            RateLimiter rateLimiter,
            @Value("${beavent.events.device-pair-attempts-per-ip-per-10-minutes:20}") int pairAttemptsPerIp) {
        this.doors = doors;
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
        return doors.pair(new Doors.Pairing(body.code(), body.installationId(), body.platform(), body.appVersion()));
    }

    @GetMapping("/v1/door/device")
    Doors.DeviceSelf self(@RequestHeader(value = "Authorization", required = false) String authorization) {
        return doors.self(session(authorization));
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
