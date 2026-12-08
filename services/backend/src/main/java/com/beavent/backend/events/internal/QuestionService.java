package com.beavent.backend.events.internal;

import com.beavent.backend.events.Questions;
import com.beavent.backend.platform.ApiException;
import com.beavent.backend.platform.Audit;
import com.beavent.backend.platform.Ids;
import com.beavent.backend.platform.ProblemCode;
import com.beavent.backend.platform.SystemDb;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The questions of an event (plan 6.4). Kept on {@code events.event_questions}; answered at checkout, where {@link
 * CheckoutForms} checks the answers against what is asked here.
 */
@Component
class QuestionService implements Questions {

    private static final TypeReference<Map<String, String>> TEXTS = new TypeReference<>() {};
    private static final TypeReference<List<Choice>> CHOICES = new TypeReference<>() {};
    static final int MAX_QUESTIONS = 20;
    private static final int MAX_CHOICES = 20;

    private final DSLContext system;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Audit audit;

    QuestionService(
            @SystemDb DSLContext system, @SystemDb TransactionTemplate transactions, JsonMapper json, Audit audit) {
        this.system = system;
        this.transactions = transactions;
        this.json = json;
        this.audit = audit;
    }

    private static ApiException notFound() {
        return new ApiException(ProblemCode.NOT_FOUND, "There is no such event.");
    }

    private void requireEvent(UUID orgId, UUID eventId) {
        if (!system.resultQuery(
                        "SELECT EXISTS (SELECT 1 FROM events.events WHERE org_id = ? AND id = ?)", orgId, eventId)
                .fetchOne(0, Boolean.class)) {
            throw notFound();
        }
    }

    private View view(Record r) {
        return new View(
                r.get("id", UUID.class),
                json.readValue(r.get("label", String.class), TEXTS),
                r.get("scope", String.class),
                r.get("kind", String.class),
                r.get("required", Boolean.class),
                json.readValue(r.get("choices", String.class), CHOICES),
                r.get("status", String.class),
                r.get("answers", Integer.class),
                r.get("sort_order", Integer.class),
                r.get("created_at", OffsetDateTime.class).toInstant());
    }

    private static final String SELECT = """
            SELECT q.id, q.label_i18n::text AS label, q.scope, q.kind, q.required, q.choices::text AS choices, q.status,
                   q.sort_order, q.created_at,
                   (SELECT count(*) FROM events.order_answers a WHERE a.question_id = q.id)::int AS answers
              FROM events.event_questions q
            """;

    @Override
    public List<View> list(UUID orgId, UUID eventId) {
        requireEvent(orgId, eventId);
        return system.resultQuery(
                        SELECT + " WHERE q.org_id = ? AND q.event_id = ? ORDER BY q.status, q.sort_order,"
                                + " q.created_at, q.id",
                        orgId,
                        eventId)
                .fetch(this::view);
    }

    private View one(UUID orgId, UUID eventId, UUID id) {
        Record r = system.resultQuery(
                        SELECT + " WHERE q.org_id = ? AND q.event_id = ? AND q.id = ?", orgId, eventId, id)
                .fetchOne();
        if (r == null) throw new ApiException(ProblemCode.NOT_FOUND, "There is no such question.");
        return view(r);
    }

    /** The input checked: choices with keys, the scope and kind known. */
    private record Checked(
            Map<String, String> label, String scope, String kind, boolean required, List<Choice> choices) {}

    private Checked check(Input in, List<Choice> before) {
        if (in == null) throw FormTexts.invalid("Write the question.");
        Map<String, String> label = FormTexts.clean(in.label(), "question", 200, true);
        if (in.scope() == null || !Set.of("ORDER", "ATTENDEE").contains(in.scope())) {
            throw FormTexts.invalid("Say whether the question is asked once for the order or for each ticket.");
        }
        if (in.kind() == null || !Set.of("TEXT", "CHOICE").contains(in.kind())) {
            throw FormTexts.invalid("A question is a text or a choice.");
        }
        List<Choice> choices = new ArrayList<>();
        if (in.kind().equals("CHOICE")) {
            List<Choice> given = in.choices() == null ? List.of() : in.choices();
            if (given.size() < 2 || given.size() > MAX_CHOICES) {
                throw FormTexts.invalid("A choice has two to " + MAX_CHOICES + " answers.");
            }
            Set<String> keys = new HashSet<>();
            int position = 1;
            for (Choice c : given) {
                Map<String, String> text = FormTexts.clean(c.label(), "answer", 100, true);
                String key = c.key() == null || c.key().isBlank()
                        ? keyFor(before, text, position)
                        : c.key().strip();
                if (!key.matches("[A-Za-z0-9_-]{1,40}") || !keys.add(key)) {
                    throw FormTexts.invalid("Each answer needs its own short key (letters, digits, - and _).");
                }
                choices.add(new Choice(key, text));
                position++;
            }
        } else if (in.choices() != null && !in.choices().isEmpty()) {
            throw FormTexts.invalid("Answers to choose from are for a choice question.");
        }
        return new Checked(label, in.scope(), in.kind(), Boolean.TRUE.equals(in.required()), choices);
    }

    /** A key for a new answer: the one an answer with the same text had before, else "c" and a number not in use. */
    private static String keyFor(List<Choice> before, Map<String, String> text, int position) {
        if (before != null) {
            for (Choice b : before) {
                if (b.label().equals(text)) return b.key();
            }
        }
        return "c" + UUID.randomUUID().toString().substring(0, 8);
    }

    @Override
    public View create(UUID orgId, UUID userId, UUID eventId, Input input) {
        UUID[] id = new UUID[1];
        transactions.executeWithoutResult(s -> {
            requireEditable(orgId, eventId);
            Checked c = check(input, null);
            if (system.resultQuery(
                                    "SELECT count(*) FROM events.event_questions WHERE event_id = ? AND status = 'ACTIVE'",
                                    eventId)
                            .fetchOne(0, Integer.class)
                    >= MAX_QUESTIONS) {
                throw FormTexts.invalid("An event has up to " + MAX_QUESTIONS + " questions.");
            }
            id[0] = Ids.newId();
            system.execute(
                    "INSERT INTO events.event_questions (id, org_id, event_id, sort_order, scope, kind, label_i18n,"
                            + " choices, required) VALUES (?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM"
                            + " events.event_questions WHERE event_id = ?), ?, ?, ?::jsonb, ?::jsonb, ?)",
                    id[0],
                    orgId,
                    eventId,
                    eventId,
                    c.scope(),
                    c.kind(),
                    json.writeValueAsString(c.label()),
                    json.writeValueAsString(c.choices()),
                    c.required());
            audited(orgId, userId, eventId, "question_created", id[0]);
        });
        return one(orgId, eventId, id[0]);
    }

    /** The event must exist and not be over; locks it so two edits do not cross. */
    private void requireEditable(UUID orgId, UUID eventId) {
        Record e = system.resultQuery(
                        "SELECT status FROM events.events WHERE org_id = ? AND id = ? FOR UPDATE", orgId, eventId)
                .fetchOne();
        if (e == null) throw notFound();
        String status = e.get("status", String.class);
        if (status.equals("PENDING_REVIEW")) {
            throw new ApiException(
                    ProblemCode.CONFLICT, "This event is waiting for review. Take it back to change it.");
        }
        if (List.of("CANCELLED", "COMPLETED", "ARCHIVED").contains(status)) {
            throw new ApiException(ProblemCode.CONFLICT, "This event is over and cannot be changed.");
        }
    }

    @Override
    public View update(UUID orgId, UUID userId, UUID eventId, UUID questionId, Input input) {
        transactions.executeWithoutResult(s -> {
            requireEditable(orgId, eventId);
            View old = one(orgId, eventId, questionId);
            Checked c = check(input, old.choices());
            if (old.answers() > 0) {
                // What was answered keeps its meaning: the kind and scope stay, and an answer already chosen stays.
                if (!old.kind().equals(c.kind()) || !old.scope().equals(c.scope())) {
                    throw new ApiException(
                            ProblemCode.CONFLICT,
                            "Buyers already answered this question. Archive it and add a new one.");
                }
                Set<String> kept = new HashSet<>();
                c.choices().forEach(x -> kept.add(x.key()));
                Set<String> chosen = new HashSet<>(system.resultQuery(
                                "SELECT DISTINCT choice_key FROM events.order_answers WHERE question_id = ?"
                                        + " AND choice_key IS NOT NULL",
                                questionId)
                        .fetch(r -> r.get(0, String.class)));
                for (Choice b : old.choices()) {
                    if (chosen.contains(b.key()) && !kept.contains(b.key())) {
                        throw new ApiException(
                                ProblemCode.CONFLICT,
                                "Buyers already chose one of the answers you removed. Keep it, or archive the question.");
                    }
                }
            }
            system.execute(
                    "UPDATE events.event_questions SET scope = ?, kind = ?, label_i18n = ?::jsonb, choices = ?::jsonb,"
                            + " required = ?, status = 'ACTIVE' WHERE id = ?",
                    c.scope(),
                    c.kind(),
                    json.writeValueAsString(c.label()),
                    json.writeValueAsString(c.choices()),
                    c.required(),
                    questionId);
            audited(orgId, userId, eventId, "question_saved", questionId);
        });
        return one(orgId, eventId, questionId);
    }

    @Override
    public void delete(UUID orgId, UUID userId, UUID eventId, UUID questionId) {
        transactions.executeWithoutResult(s -> {
            requireEditable(orgId, eventId);
            View old = one(orgId, eventId, questionId);
            if (old.answers() > 0) {
                system.execute("UPDATE events.event_questions SET status = 'ARCHIVED' WHERE id = ?", questionId);
            } else {
                system.execute("DELETE FROM events.event_questions WHERE id = ?", questionId);
            }
            audited(orgId, userId, eventId, "question_removed", questionId);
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
                Map.of("questionId", subject.toString()),
                null));
    }

    /** The active questions of an event, as the checkout checks answers against them. */
    List<Asked> activeFor(UUID eventId) {
        return system.resultQuery(
                        "SELECT q.id, q.label_i18n::text AS label, q.scope, q.kind, q.required, q.choices::text AS choices"
                                + " FROM events.event_questions q WHERE q.event_id = ? AND q.status = 'ACTIVE'"
                                + " ORDER BY q.sort_order, q.created_at, q.id",
                        eventId)
                .fetch(this::asked);
    }

    private Asked asked(Record r) {
        return new Asked(
                r.get("id", UUID.class),
                json.readValue(r.get("label", String.class), TEXTS),
                r.get("scope", String.class),
                r.get("kind", String.class),
                r.get("required", Boolean.class),
                json.readValue(r.get("choices", String.class), CHOICES));
    }

    @Override
    public List<Asked> forBuyer(String organizerSlug, String eventSlug) {
        return system.resultQuery("""
                        SELECT q.id, q.label_i18n::text AS label, q.scope, q.kind, q.required, q.choices::text AS choices
                          FROM events.event_questions q
                          JOIN events.events e ON e.id = q.event_id
                          JOIN tenant.organizations o ON o.id = e.org_id
                         WHERE o.slug = ?::citext AND e.slug = ?::citext AND q.status = 'ACTIVE'
                           AND o.status IN ('ACTIVE','ONBOARDING') AND e.visibility IN ('PUBLIC','UNLISTED')
                           AND e.status IN ('PUBLISHED','SALES_PAUSED')
                         ORDER BY q.sort_order, q.created_at, q.id
                        """, organizerSlug, eventSlug).fetch(this::asked);
    }
}
