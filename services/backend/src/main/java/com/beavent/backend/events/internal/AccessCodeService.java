package com.beavent.backend.events.internal;

import com.beavent.backend.events.AccessCodes;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The access codes of an event (plan 6.4) and the check a buyer's code goes through. A code that is unknown, disabled,
 * outside its window or used up is simply not valid: nothing tells the buyer which, so a guess learns nothing about the
 * hidden ticket types.
 */
@Component
class AccessCodeService implements AccessCodes {

    private static final int MAX_CODES = 50;
    private static final Set<String> STATUSES = Set.of("ACTIVE", "DISABLED");

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final Audit audit;

    AccessCodeService(@SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.audit = audit;
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    /** What a valid code unlocks: the code, and the hidden ticket types it shows. */
    record Unlock(UUID codeId, Set<UUID> ticketTypeIds) {}

    private static final String USES = "(SELECT count(*) FROM events.order_access_codes u JOIN commerce.orders o"
            + " ON o.id = u.order_id WHERE u.access_code_id = c.id"
            + " AND o.status IN ('PENDING_PAYMENT','CONFIRMED','COMPLETED'))";

    /**
     * What the code unlocks for this event now, or {@code null} when it is not valid: unknown, disabled, not yet or no
     * longer in its window, or used up.
     */
    Unlock resolve(UUID eventId, String typed, Instant now) {
        String code = typed == null ? "" : typed.strip();
        if (!code.matches("[A-Za-z0-9][A-Za-z0-9_-]{2,31}")) return null;
        Record c = system.resultQuery(
                        "SELECT c.id, c.max_uses, " + USES + "::int AS uses FROM events.access_codes c"
                                + " WHERE c.event_id = ? AND c.code = ?::citext AND c.status = 'ACTIVE'"
                                + " AND (c.valid_from IS NULL OR c.valid_from <= ?::timestamptz)"
                                + " AND (c.valid_until IS NULL OR c.valid_until > ?::timestamptz)",
                        eventId,
                        code,
                        now.toString(),
                        now.toString())
                .fetchOne();
        if (c == null) return null;
        Integer max = c.get("max_uses", Integer.class);
        if (max != null && c.get("uses", Integer.class) >= max) return null;
        UUID id = c.get("id", UUID.class);
        Set<UUID> types = new LinkedHashSet<>(
                system.resultQuery("SELECT ticket_type_id FROM events.access_code_types WHERE access_code_id = ?", id)
                        .fetch(r -> r.get(0, UUID.class)));
        return types.isEmpty() ? null : new Unlock(id, types);
    }

    /**
     * Takes the code for an order being placed: locks it, checks it once more (another order may have taken the last
     * use) and records that the order used it. Runs in the order's transaction.
     */
    void use(DSLContext db, UUID orgId, UUID orderId, UUID codeId) {
        Record c = db.resultQuery(
                        "SELECT c.max_uses, " + USES
                                + "::int AS uses FROM events.access_codes c WHERE c.id = ? FOR UPDATE",
                        codeId)
                .fetchOne();
        if (c == null) throw new ApiException(ProblemCode.CONFLICT, "That access code is not valid any more.");
        Integer max = c.get("max_uses", Integer.class);
        if (max != null && c.get("uses", Integer.class) >= max) {
            throw new ApiException(ProblemCode.CONFLICT, "That access code has been used up.");
        }
        db.execute(
                "INSERT INTO events.order_access_codes (order_id, org_id, access_code_id) VALUES (?, ?, ?)",
                orderId,
                orgId,
                codeId);
    }

    // --- the organizer ----------------------------------------------------------------------------------------

    private static final String SELECT = "SELECT c.id, c.code::text AS code, c.label, c.max_uses, " + USES
            + "::int AS uses, c.valid_from, c.valid_until, c.status, c.created_at,"
            + " (SELECT coalesce(string_agg(t.ticket_type_id::text, ',' ORDER BY t.ticket_type_id), '')"
            + " FROM events.access_code_types t WHERE t.access_code_id = c.id) AS types FROM events.access_codes c";

    private View view(Record r) {
        List<UUID> types = new ArrayList<>();
        String joined = r.get("types", String.class);
        if (joined != null && !joined.isEmpty()) {
            for (String id : joined.split(",")) types.add(UUID.fromString(id));
        }
        return new View(
                r.get("id", UUID.class),
                r.get("code", String.class),
                r.get("label", String.class),
                r.get("max_uses", Integer.class),
                r.get("uses", Integer.class),
                at(r, "valid_from"),
                at(r, "valid_until"),
                r.get("status", String.class),
                types,
                at(r, "created_at"));
    }

    private static Instant at(Record r, String field) {
        OffsetDateTime t = r.get(field, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private void requireEvent(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw notFound();
        }
    }

    @Override
    public List<View> list(UUID orgId, UUID eventId) {
        requireEvent(orgId, eventId);
        return system.resultQuery(
                        SELECT + " WHERE c.org_id = ? AND c.event_id = ? ORDER BY c.created_at DESC, c.id",
                        orgId,
                        eventId)
                .fetch(this::view);
    }

    private View one(UUID orgId, UUID eventId, UUID id) {
        Record r = system.resultQuery(
                        SELECT + " WHERE c.org_id = ? AND c.event_id = ? AND c.id = ?", orgId, eventId, id)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such access code.");
        return view(r);
    }

    private void lockEvent(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT status FROM events.events WHERE org_id = ? AND id = ? FOR UPDATE", orgId, eventId)
                .fetchOne();
        if (e == null) throw notFound();
        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(e.get("status", String.class))) {
            throw new ApiException(ProblemCode.CONFLICT, "This event is over and cannot be changed.");
        }
    }

    private record Checked(String code, String label, Integer maxUses, String status, List<UUID> types) {}

    private Checked check(UUID eventId, Input in) {
        if (in == null) throw FormTexts.invalid("Give the code.");
        String code = in.code() == null ? "" : in.code().strip();
        if (!code.matches("[A-Za-z0-9][A-Za-z0-9_-]{2,31}")) {
            throw FormTexts.invalid("A code is 3 to 32 letters, digits, - or _.");
        }
        String label = in.label() == null ? null : in.label().strip();
        if (label != null && label.length() > 80) throw FormTexts.invalid("Keep the note under 80 characters.");
        if (in.maxUses() != null && in.maxUses() < 1) throw FormTexts.invalid("A code can be used at least once.");
        if (in.validFrom() != null
                && in.validUntil() != null
                && !in.validUntil().isAfter(in.validFrom())) {
            throw FormTexts.invalid("The code must end after it starts.");
        }
        String status = in.status() == null ? "ACTIVE" : in.status();
        if (!STATUSES.contains(status)) throw FormTexts.invalid("A code is active or disabled.");
        Set<UUID> wanted = new LinkedHashSet<>(in.ticketTypeIds() == null ? List.of() : in.ticketTypeIds());
        if (wanted.isEmpty()) throw FormTexts.invalid("Choose the ticket types the code unlocks.");
        Set<UUID> hidden = new HashSet<>(system.resultQuery(
                        "SELECT id FROM events.ticket_types WHERE event_id = ? AND visibility = 'HIDDEN'"
                                + " AND status <> 'ARCHIVED'",
                        eventId)
                .fetch(r -> r.get(0, UUID.class)));
        if (!hidden.containsAll(wanted)) {
            throw FormTexts.invalid("A code unlocks ticket types that are hidden; choose from those.");
        }
        return new Checked(
                code, label == null || label.isEmpty() ? null : label, in.maxUses(), status, List.copyOf(wanted));
    }

    @Override
    public View create(UUID orgId, UUID userId, UUID eventId, Input input) {
        UUID[] id = new UUID[1];
        transactions.executeWithoutResult(s -> {
            lockEvent(orgId, eventId);
            Checked c = check(eventId, input);
            if (system.resultQuery("SELECT count(*) FROM events.access_codes WHERE event_id = ?", eventId)
                            .fetchOne(0, Integer.class)
                    >= MAX_CODES) {
                throw FormTexts.invalid("An event has up to " + MAX_CODES + " access codes.");
            }
            if (system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.access_codes WHERE event_id = ? AND code = ?::citext)",
                            eventId,
                            c.code())
                    .fetchOne(0, Boolean.class)) {
                throw new ApiException(ProblemCode.CONFLICT, "This event already has that code.");
            }
            id[0] = Ids.newId();
            system.execute(
                    "INSERT INTO events.access_codes (id, org_id, event_id, code, label, max_uses, valid_from,"
                            + " valid_until, status, created_by) VALUES (?, ?, ?, ?::citext, ?, ?, ?::timestamptz,"
                            + " ?::timestamptz, ?, ?)",
                    id[0],
                    orgId,
                    eventId,
                    c.code(),
                    c.label(),
                    c.maxUses(),
                    input.validFrom() == null ? null : input.validFrom().toString(),
                    input.validUntil() == null ? null : input.validUntil().toString(),
                    c.status(),
                    userId);
            types(orgId, id[0], c.types());
            audited(orgId, userId, eventId, "access_code_created", id[0]);
        });
        return one(orgId, eventId, id[0]);
    }

    private void types(UUID orgId, UUID codeId, List<UUID> types) {
        system.execute("DELETE FROM events.access_code_types WHERE access_code_id = ?", codeId);
        for (UUID t : types) {
            system.execute(
                    "INSERT INTO events.access_code_types (org_id, access_code_id, ticket_type_id) VALUES (?, ?, ?)",
                    orgId,
                    codeId,
                    t);
        }
    }

    @Override
    public View update(UUID orgId, UUID userId, UUID eventId, UUID codeId, Input input) {
        transactions.executeWithoutResult(s -> {
            lockEvent(orgId, eventId);
            View old = one(orgId, eventId, codeId);
            Checked c = check(eventId, input);
            if (!old.code().equalsIgnoreCase(c.code()) && old.uses() > 0) {
                throw new ApiException(
                        ProblemCode.CONFLICT, "Orders already used this code. Make a new code instead of renaming it.");
            }
            if (system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.access_codes WHERE event_id = ? AND code = ?::citext"
                                    + " AND id <> ?)",
                            eventId,
                            c.code(),
                            codeId)
                    .fetchOne(0, Boolean.class)) {
                throw new ApiException(ProblemCode.CONFLICT, "This event already has that code.");
            }
            system.execute(
                    "UPDATE events.access_codes SET code = ?::citext, label = ?, max_uses = ?, valid_from = ?::timestamptz,"
                            + " valid_until = ?::timestamptz, status = ? WHERE id = ?",
                    c.code(),
                    c.label(),
                    c.maxUses(),
                    input.validFrom() == null ? null : input.validFrom().toString(),
                    input.validUntil() == null ? null : input.validUntil().toString(),
                    c.status(),
                    codeId);
            types(orgId, codeId, c.types());
            audited(orgId, userId, eventId, "access_code_saved", codeId);
        });
        return one(orgId, eventId, codeId);
    }

    @Override
    public void delete(UUID orgId, UUID userId, UUID eventId, UUID codeId) {
        transactions.executeWithoutResult(s -> {
            lockEvent(orgId, eventId);
            one(orgId, eventId, codeId);
            boolean used = system.resultQuery(
                            "SELECT EXISTS (SELECT 1 FROM events.order_access_codes WHERE access_code_id = ?)", codeId)
                    .fetchOne(0, Boolean.class);
            if (used) {
                system.execute("UPDATE events.access_codes SET status = 'DISABLED' WHERE id = ?", codeId);
            } else {
                system.execute("DELETE FROM events.access_code_types WHERE access_code_id = ?", codeId);
                system.execute("DELETE FROM events.access_codes WHERE id = ?", codeId);
            }
            audited(orgId, userId, eventId, "access_code_removed", codeId);
        });
    }

    private void audited(UUID orgId, UUID userId, UUID eventId, String action, UUID subject) {
        audit.record(new Audit.Entry(
                Audit.Actor.USER,
                userId,
                orgId,
                "event." + action,
                "events.event",
                eventId.toString(),
                null,
                Map.of("accessCodeId", subject.toString()),
                null));
    }
}
