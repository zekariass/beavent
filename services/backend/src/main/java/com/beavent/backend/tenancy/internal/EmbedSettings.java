package com.beavent.backend.tenancy.internal;

import static com.beavent.db.tenant.Tables.EMBED_SETTINGS;
import static com.beavent.db.tenant.Tables.ORGANIZATIONS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Settings of the embeddable booking widget (plan 8.6). The allowed origins are the only thing that lets another
 * website put the widget in a frame: they become the page's {@code frame-ancestors}, nothing else does. The default is
 * none, so embedding is denied until the business lists an origin.
 *
 * <p>An origin is exactly scheme + host (+ port): {@code https://salon.example.com}. No wildcards, no paths, no
 * credentials, no plain http (except {@code http://localhost} for testing, and only when
 * {@code beavent.embed.allow-localhost} is on), at most {@value #MAX_ORIGINS} origins. Changing the list to a
 * non-empty different one needs step-up (a fresh one-time code); clearing it does not.
 */
@Component
public class EmbedSettings {

    static final String MANAGE = "org.settings.manage";
    public static final int MAX_ORIGINS = 10;

    // A DNS name with at least two labels, lower case, an optional port. A numeric last label rules out IP addresses.
    private static final Pattern HTTPS_ORIGIN = Pattern.compile(
            "^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$");
    private static final Pattern LOCAL_ORIGIN = Pattern.compile("^http://localhost(?::[0-9]{1,5})?$");

    public record Input(
            @Size(max = MAX_ORIGINS) List<@NotNull @Size(max = 255) String> allowedOrigins,

            @jakarta.validation.constraints.Pattern(regexp = "am|en")
            String language,

            @NotNull @jakarta.validation.constraints.Pattern(regexp = "AUTO|LIGHT|DARK")
            String colorMode) {}

    public record Body(List<String> allowedOrigins, String language, String colorMode, OffsetDateTime updatedAt) {}

    /** What the public widget page needs: no timestamps. */
    public record Public(List<String> allowedOrigins, String language, String colorMode) {}

    private final DSLContext dsl;
    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final boolean allowLocalhost;

    EmbedSettings(
            DSLContext dsl,
            @SystemDb DSLContext system,
            TransactionTemplate transactions,
            Audit audit,
            @Value("${beavent.embed.allow-localhost:false}") boolean allowLocalhost) {
        this.dsl = dsl;
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.allowLocalhost = allowLocalhost;
    }

    public Body get() {
        return transactions.execute(status -> dsl.selectFrom(EMBED_SETTINGS)
                .fetchOptional()
                .map(r -> new Body(List.of(r.getAllowedOrigins()), r.getLanguage(), r.getColorMode(), r.getUpdatedAt()))
                .orElse(new Body(List.of(), null, "AUTO", null)));
    }

    public Body save(OrgAccess access, Input input) {
        access.require(MANAGE);
        List<String> origins = normalise(input.allowedOrigins());
        return transactions.execute(status -> {
            OffsetDateTime now = OffsetDateTime.now();
            Body before = get();
            // A different list of origins decides who may put the widget in a frame, so it needs a fresh one-time code
            // like a payout account does. Language and colour mode alone do not, and neither does turning embedding
            // off (an empty list only reduces exposure).
            if (!origins.isEmpty() && !origins.equals(before.allowedOrigins())) {
                Assurance.requireStepUp();
            }
            dsl.insertInto(EMBED_SETTINGS)
                    .set(EMBED_SETTINGS.ORG_ID, access.orgId())
                    .set(EMBED_SETTINGS.ALLOWED_ORIGINS, origins.toArray(String[]::new))
                    .set(EMBED_SETTINGS.LANGUAGE, input.language())
                    .set(EMBED_SETTINGS.COLOR_MODE, input.colorMode())
                    .set(EMBED_SETTINGS.UPDATED_BY, access.userId())
                    .set(EMBED_SETTINGS.UPDATED_AT, now)
                    .onConflict(EMBED_SETTINGS.ORG_ID)
                    .doUpdate()
                    .set(EMBED_SETTINGS.ALLOWED_ORIGINS, origins.toArray(String[]::new))
                    .set(EMBED_SETTINGS.LANGUAGE, input.language())
                    .set(EMBED_SETTINGS.COLOR_MODE, input.colorMode())
                    .set(EMBED_SETTINGS.UPDATED_BY, access.userId())
                    .set(EMBED_SETTINGS.UPDATED_AT, now)
                    .execute();
            audit.record(new Audit.Entry(
                    Audit.Actor.USER,
                    access.userId(),
                    access.orgId(),
                    "embed_settings.saved",
                    "tenant.embed_settings",
                    access.orgId().toString(),
                    Map.of("allowedOrigins", before.allowedOrigins()),
                    Map.of("allowedOrigins", origins, "colorMode", input.colorMode()),
                    null));
            return new Body(origins, input.language(), input.colorMode(), now);
        });
    }

    /** The settings of a public business page, by slug; empty when the business is not on Beavent. */
    public Optional<Public> forBusiness(String businessSlug) {
        return system.select(
                        ORGANIZATIONS.ID,
                        EMBED_SETTINGS.ALLOWED_ORIGINS,
                        EMBED_SETTINGS.LANGUAGE,
                        EMBED_SETTINGS.COLOR_MODE)
                .from(ORGANIZATIONS)
                .leftJoin(EMBED_SETTINGS)
                .on(EMBED_SETTINGS.ORG_ID.eq(ORGANIZATIONS.ID))
                .where(ORGANIZATIONS.SLUG.eq(businessSlug), ORGANIZATIONS.STATUS.in("ACTIVE", "ONBOARDING"))
                .fetchOptional(r -> new Public(
                        r.value2() == null ? List.of() : List.of(r.value2()),
                        r.value3(),
                        r.value4() == null ? "AUTO" : r.value4()));
    }

    /** Trims, lower-cases, de-duplicates and checks every origin; one bad entry refuses the whole list. */
    List<String> normalise(List<String> raw) {
        LinkedHashSet<String> origins = new LinkedHashSet<>();
        for (String entry : raw == null ? List.<String>of() : raw) {
            String origin = entry == null ? "" : entry.strip().toLowerCase(java.util.Locale.ROOT);
            boolean ok = HTTPS_ORIGIN.matcher(origin).matches()
                    || (allowLocalhost && LOCAL_ORIGIN.matcher(origin).matches());
            if (!ok || portOutOfRange(origin)) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED,
                        "An allowed origin is a website address like https://www.example.com: https, a full host name,"
                                + " an optional port, no path and no wildcard (\"" + abbreviate(entry) + "\").");
            }
            origins.add(origin);
        }
        if (origins.size() > MAX_ORIGINS) {
            throw new ApiException(ProblemCode.VALIDATION_FAILED, "At most " + MAX_ORIGINS + " origins.");
        }
        return List.copyOf(origins);
    }

    private static boolean portOutOfRange(String origin) {
        java.util.regex.Matcher port = Pattern.compile(":([0-9]{1,5})$").matcher(origin);
        if (!port.find()) {
            return false;
        }
        int number = Integer.parseInt(port.group(1));
        return number < 1 || number > 65535;
    }

    private static String abbreviate(String s) {
        String text = s == null ? "" : s.strip();
        return text.length() > 60 ? text.substring(0, 60) + "…" : text;
    }
}
