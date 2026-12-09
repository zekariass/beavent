package com.beavent.backend.events.internal;

import com.beavent.backend.events.Checkout;
import com.beavent.backend.events.Questions;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Component;

/**
 * What an order says besides the tickets (plan 6.4): the name of the person each ticket is for, and the answers to the
 * organizer's questions. {@link #check} turns what the buyer sent into rows or refuses it in words; {@link #store}
 * writes them with the order, in the same transaction.
 */
@Component
class CheckoutForms {

    /** A ticket type in the order: how many units, and whether each needs the attendee's details. */
    record Ask(UUID ticketTypeId, int quantity, boolean details) {}

    /** The rows to write, with the line each belongs to named by its position among the tickets of the order. */
    record Plan(List<HolderRow> holders, List<AnswerRow> answers) {
        static final Plan NONE = new Plan(List.of(), List.of());
    }

    record HolderRow(int line, int unit, String name) {}

    record AnswerRow(UUID questionId, Integer line, Integer unit, String text, String choiceKey) {}

    private final QuestionService questions;

    CheckoutForms(QuestionService questions) {
        this.questions = questions;
    }

    /**
     * @throws com.beavent.backend.platform.ApiException {@code VALIDATION_FAILED} saying what is missing or wrong
     */
    Plan check(UUID eventId, List<Ask> asks, Checkout.Request request) {
        List<Checkout.Holder> holders = request.holders() == null ? List.of() : request.holders();
        List<Checkout.Answer> answers = request.answers() == null ? List.of() : request.answers();

        // The person each ticket is for, wherever the ticket type asks for it.
        Map<String, Checkout.Holder> given = new HashMap<>();
        for (Checkout.Holder h : holders) {
            if (h == null || h.ticketTypeId() == null) throw FormTexts.invalid("Name the person each ticket is for.");
            if (given.put(h.ticketTypeId() + ":" + h.unit(), h) != null) {
                throw FormTexts.invalid("Each ticket is named once.");
            }
        }
        List<HolderRow> holderRows = new ArrayList<>();
        Map<UUID, Integer> lineOf = new HashMap<>();
        boolean anyDetails = false;
        for (int line = 0; line < asks.size(); line++) {
            Ask a = asks.get(line);
            lineOf.put(a.ticketTypeId(), line);
            if (!a.details()) continue;
            anyDetails = true;
            for (int unit = 1; unit <= a.quantity(); unit++) {
                Checkout.Holder h = given.get(a.ticketTypeId() + ":" + unit);
                String name =
                        h == null || h.name() == null ? "" : h.name().strip().replaceAll("\\s+", " ");
                if (name.isEmpty()) throw FormTexts.invalid("Give the name of the person each ticket is for.");
                if (name.length() > 120) throw FormTexts.invalid("A name can have up to 120 characters.");
                holderRows.add(new HolderRow(line, unit, name));
            }
        }

        // The answers, against the questions the event asks now.
        Map<UUID, Questions.Asked> asked = new HashMap<>();
        for (Questions.Asked q : questions.activeFor(eventId)) asked.put(q.id(), q);
        Set<String> seen = new HashSet<>();
        List<AnswerRow> rows = new ArrayList<>();
        Map<String, AnswerRow> byKey = new HashMap<>();
        for (Checkout.Answer a : answers) {
            Questions.Asked q = a == null || a.questionId() == null ? null : asked.get(a.questionId());
            if (q == null) throw FormTexts.invalid("That question is not asked any more.");
            boolean perTicket = q.scope().equals("ATTENDEE");
            Integer line = null;
            Integer unit = null;
            if (perTicket) {
                line = a.ticketTypeId() == null ? null : lineOf.get(a.ticketTypeId());
                unit = a.unit();
                Ask ask = line == null ? null : asks.get(line);
                if (ask == null || !ask.details() || unit == null || unit < 1 || unit > ask.quantity()) {
                    throw FormTexts.invalid("That answer is not for one of the tickets.");
                }
            } else if (a.ticketTypeId() != null || a.unit() != null) {
                throw FormTexts.invalid("An answer for the whole order does not name a ticket.");
            }
            String key = q.id() + ":" + line + ":" + unit;
            if (!seen.add(key)) throw FormTexts.invalid("Each question is answered once.");
            AnswerRow row = row(q, line, unit, a);
            if (row != null) {
                rows.add(row);
                byKey.put(key, row);
            }
        }
        // Required questions: once for the order, or for every ticket that is asked about.
        for (Questions.Asked q : asked.values()) {
            if (!q.required()) continue;
            if (q.scope().equals("ORDER")) {
                if (!byKey.containsKey(q.id() + ":null:null"))
                    throw FormTexts.invalid("Answer every required question.");
            } else if (anyDetails) {
                for (int line = 0; line < asks.size(); line++) {
                    Ask a = asks.get(line);
                    if (!a.details()) continue;
                    for (int unit = 1; unit <= a.quantity(); unit++) {
                        if (!byKey.containsKey(q.id() + ":" + line + ":" + unit)) {
                            throw FormTexts.invalid("Answer every required question for each ticket.");
                        }
                    }
                }
            }
        }
        return holderRows.isEmpty() && rows.isEmpty() ? Plan.NONE : new Plan(holderRows, rows);
    }

    /** An answer as a row; {@code null} for a blank optional answer. */
    private AnswerRow row(Questions.Asked q, Integer line, Integer unit, Checkout.Answer a) {
        if (q.kind().equals("CHOICE")) {
            String key = a.choiceKey() == null ? "" : a.choiceKey().strip();
            if (key.isEmpty()) return null;
            if (q.choices().stream().noneMatch(c -> c.key().equals(key))) {
                throw FormTexts.invalid("Choose one of the answers offered.");
            }
            return new AnswerRow(q.id(), line, unit, null, key);
        }
        String text = a.text() == null ? "" : a.text().strip();
        if (text.isEmpty()) return null;
        if (text.length() > 500) throw FormTexts.invalid("An answer can have up to 500 characters.");
        return new AnswerRow(q.id(), line, unit, text, null);
    }

    /** Writes the plan with the order. {@code lineIds} are the order lines of the ticket lines, in the order of the asks. */
    void store(DSLContext db, UUID orgId, UUID orderId, Plan plan, List<UUID> lineIds) {
        for (HolderRow h : plan.holders()) {
            db.execute(
                    "INSERT INTO events.order_attendees (org_id, order_id, order_line_id, unit_index, holder_name)"
                            + " VALUES (?, ?, ?, ?, ?)",
                    orgId,
                    orderId,
                    lineIds.get(h.line()),
                    h.unit(),
                    h.name());
        }
        for (AnswerRow a : plan.answers()) {
            db.execute(
                    "INSERT INTO events.order_answers (org_id, order_id, question_id, order_line_id, unit_index,"
                            + " answer_text, choice_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    orgId,
                    orderId,
                    a.questionId(),
                    a.line() == null ? null : lineIds.get(a.line()),
                    a.unit(),
                    a.text(),
                    a.choiceKey());
        }
    }
}
