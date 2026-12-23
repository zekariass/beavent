package com.beavent.backend.admin.internal;

import static com.beavent.db.ref.Tables.LANGUAGES;
import static com.beavent.db.ref.Tables.MARKETS;

import com.beavent.backend.identity.Assurance;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import com.beavent.db.ref.tables.records.MarketsRecord;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * A market's support contacts ({@code ref.markets.support_contacts}): what people see when they ask for help in the
 * apps and on the web (phone, email, hours, days, a message for outside the hours) and, for staff only, who to
 * escalate to. Hours and days that are not set fall back to the platform's {@code beavent.support.*}. The readiness
 * gate "support contacts" reads the same object.
 */
@Component
public class SupportContacts {

    static final String CHANGE = MarketReadiness.PERMISSION;
    static final String SUPPORT = "admin.support";

    static final Pattern HOURS = Pattern.compile("^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-4]):[0-5][0-9]$");
    static final Pattern DAYS = Pattern.compile("^(MON|TUE|WED|THU|FRI|SAT|SUN)([-,](MON|TUE|WED|THU|FRI|SAT|SUN))*$");

    private static final TypeReference<Map<String, Object>> OBJECT = new TypeReference<>() {};

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;
    private final JsonMapper json;
    private final SupportProperties defaults;

    SupportContacts(
            @SystemDb DSLContext system,
            @SystemDb TransactionTemplate transactions,
            Audit audit,
            JsonMapper json,
            SupportProperties defaults) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
        this.json = json;
        this.defaults = defaults;
    }

    // --- staff --------------------------------------------------------------------------------------------------

    /** Support agents and market managers of the market may read them. */
    public AdminBodies.MarketSupportContacts view(StaffAccess staff, UUID marketId) {
        if (!staff.can(SUPPORT, marketId)) {
            staff.requireInMarket(CHANGE, marketId);
        }
        MarketsRecord market = market(marketId);
        return staffView(market, contacts(market));
    }

    /** Replaces the market's contacts. Needs market management in the market, a fresh code and a reason. */
    public AdminBodies.MarketSupportContacts change(
            StaffAccess staff, UUID marketId, AdminBodies.SupportContactsChange change) {
        staff.requireInMarket(CHANGE, marketId);
        Assurance.requireStepUp();
        Map<String, String> messages = messages(change.outOfHoursMessage());
        return transactions.execute(status -> {
            MarketsRecord market = system.selectFrom(MARKETS)
                    .where(MARKETS.ID.eq(marketId))
                    .forUpdate()
                    .fetchOne();
            if (market == null) {
                throw new ApiException(ProblemCode.NOT_FOUND);
            }
            Map<String, Object> before = contacts(market);
            // Keys this API does not know are kept as they are.
            Map<String, Object> after = new LinkedHashMap<>(before);
            put(after, "phone", change.phone());
            put(after, "email", change.email());
            put(after, "hours", change.hours());
            put(after, "days", change.days());
            put(after, "escalation", change.escalation());
            if (messages.isEmpty()) {
                after.remove("outOfHoursMessage");
            } else {
                after.put("outOfHoursMessage", messages);
            }
            market.setSupportContacts(JSONB.valueOf(json.writeValueAsString(after)));
            market.setUpdatedAt(OffsetDateTime.now());
            market.store();
            audit.record(new Audit.Entry(
                    Audit.Actor.PLATFORM_STAFF,
                    staff.userId(),
                    null,
                    "market.support_contacts_changed",
                    "ref.market",
                    marketId.toString(),
                    before,
                    after,
                    change.reason().strip()));
            return staffView(market, after);
        });
    }

    // --- public -------------------------------------------------------------------------------------------------

    /** What a person asking for help sees: no escalation contact, no internal settings. */
    public AdminBodies.PublicSupport publicView(String marketCode) {
        MarketsRecord market = system.selectFrom(MARKETS)
                .where(MARKETS.CODE.eq(marketCode == null ? "" : marketCode.strip()), MARKETS.STATUS.ne("RETIRED"))
                .fetchOne();
        if (market == null) {
            throw new ApiException(ProblemCode.NOT_FOUND);
        }
        Map<String, Object> c = contacts(market);
        String ownHours = valid(text(c, "hours"), HOURS);
        String ownDays = valid(text(c, "days"), DAYS);
        return new AdminBodies.PublicSupport(
                market.getCode(),
                text(c, "phone"),
                text(c, "email"),
                ownHours != null ? ownHours : defaults.hours().normal(),
                ownDays != null ? ownDays : defaults.days().normal(),
                defaults.hours().eventDay(),
                // The market's own hours are in the market's time; the platform default in the configured zone.
                ownHours != null
                        ? market.getDefaultTimezone()
                        : defaults.timezone().getId(),
                messagesOf(c));
    }

    // --- internals ----------------------------------------------------------------------------------------------

    private MarketsRecord market(UUID marketId) {
        MarketsRecord market =
                system.selectFrom(MARKETS).where(MARKETS.ID.eq(marketId)).fetchOne();
        if (market == null) {
            throw new ApiException(ProblemCode.NOT_FOUND);
        }
        return market;
    }

    private Map<String, Object> contacts(MarketsRecord market) {
        JSONB value = market.getSupportContacts();
        return value == null ? new LinkedHashMap<>() : new LinkedHashMap<>(json.readValue(value.data(), OBJECT));
    }

    private AdminBodies.MarketSupportContacts staffView(MarketsRecord market, Map<String, Object> c) {
        return new AdminBodies.MarketSupportContacts(
                market.getId(),
                market.getCode(),
                text(c, "phone"),
                text(c, "email"),
                text(c, "hours"),
                text(c, "days"),
                text(c, "escalation"),
                messagesOf(c),
                new AdminBodies.SupportDefaults(
                        defaults.hours().normal(),
                        defaults.days().normal(),
                        defaults.timezone().getId()),
                market.getDefaultTimezone());
    }

    /** Language code to text; blank texts are dropped; every language must exist. */
    private Map<String, String> messages(Map<String, String> given) {
        Map<String, String> out = new TreeMap<>();
        if (given == null) {
            return out;
        }
        for (Map.Entry<String, String> e : given.entrySet()) {
            String text = e.getValue() == null ? "" : e.getValue().strip();
            if (text.isEmpty()) {
                continue;
            }
            if (text.length() > 300) {
                throw new ApiException(
                        ProblemCode.VALIDATION_FAILED, "A message outside hours has at most 300 characters.");
            }
            if (!system.fetchExists(LANGUAGES, LANGUAGES.CODE.eq(e.getKey()))) {
                throw new ApiException(ProblemCode.VALIDATION_FAILED, "Unknown language: " + e.getKey());
            }
            out.put(e.getKey(), text);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, String> messagesOf(Map<String, Object> c) {
        if (!(c.get("outOfHoursMessage") instanceof Map<?, ?> map) || map.isEmpty()) {
            return null;
        }
        Map<String, String> out = new TreeMap<>();
        ((Map<Object, Object>) map).forEach((k, v) -> {
            if (k != null && v != null && !String.valueOf(v).isBlank()) {
                out.put(String.valueOf(k), String.valueOf(v));
            }
        });
        return out.isEmpty() ? null : out;
    }

    private static void put(Map<String, Object> map, String key, String value) {
        if (value == null || value.isBlank()) {
            map.remove(key);
        } else {
            map.put(key, value.strip());
        }
    }

    private static String text(Map<String, Object> c, String key) {
        Object value = c.get(key);
        return value == null || String.valueOf(value).isBlank() ? null : String.valueOf(value);
    }

    private static String valid(String value, Pattern pattern) {
        return value != null && pattern.matcher(value).matches() ? value : null;
    }
}
