package com.beavent.backend.events.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.beavent.backend.TestAddresses;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * Attendee questions at checkout (plan 6.4): the organizer asks, the buyer answers with the order, the answers and the
 * name of each ticket's holder are kept with the order and shown in the attendee list and its spreadsheet.
 */
class CheckoutFormsTests extends EventSalesTestSupport {

    final String ip = TestAddresses.next();

    static MockHttpServletRequestBuilder from(MockHttpServletRequestBuilder request, String address) {
        return request.with(r -> {
            r.setRemoteAddr(address);
            return r;
        });
    }

    String owner(Live live) {
        return live.salon().owner().token();
    }

    String url(Live live, String rest) {
        return path(live.salon(), "/" + live.eventId() + rest);
    }

    Map<String, Object> question(String label, String scope, String kind, boolean required, List<String> choices) {
        Map<String, Object> body = new HashMap<>();
        body.put("label", Map.of("en", label, "am", label + " (አማ)"));
        body.put("scope", scope);
        body.put("kind", kind);
        body.put("required", required);
        if (choices != null) {
            List<Map<String, Object>> list = new ArrayList<>();
            for (String c : choices) list.add(Map.of("label", Map.of("en", c)));
            body.put("choices", list);
        }
        return body;
    }

    JsonNode ask(Live live, Map<String, Object> q) throws Exception {
        Call c = call(post(url(live, "/questions")), q, owner(live));
        assertThat(c.status()).as(c.raw()).isEqualTo(201);
        return c.body();
    }

    Map<String, Object> holder(String typeId, int unit, String name) {
        return Map.of("ticketTypeId", typeId, "unit", unit, "name", name);
    }

    Map<String, Object> text(String questionId, String text) {
        return Map.of("questionId", questionId, "text", text);
    }

    Map<String, Object> attendeeText(String questionId, String typeId, int unit, String text) {
        return Map.of("questionId", questionId, "ticketTypeId", typeId, "unit", unit, "text", text);
    }

    Map<String, Object> attendeeChoice(String questionId, String typeId, int unit, String key) {
        return Map.of("questionId", questionId, "ticketTypeId", typeId, "unit", unit, "choiceKey", key);
    }

    Map<String, Object> order(Live live, String typeId, int quantity, List<?> holders, List<?> answers) {
        Map<String, Object> body = new HashMap<>(order(live, typeId, quantity));
        body.put("holders", holders);
        body.put("answers", answers);
        return body;
    }

    String lastCsv(Live live) throws Exception {
        ageChallenges(live.salon().owner().phone());
        String fresh = stepUp(live.salon().owner());
        var response = mvc.perform(get(url(live, "/attendees/export")).header("Authorization", "Bearer " + fresh))
                .andReturn()
                .getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        return response.getContentAsString(StandardCharsets.UTF_8);
    }

    // --- tests ------------------------------------------------------------------------------------------------

    @Test
    void theBuyerIsAskedAndAnswersAndTheAnswersAndNamesAreKeptWithTheTickets() throws Exception {
        Map<String, Object> party = type("Party", "FREE", 0, 20);
        party.put("requiresAttendeeDetails", true);
        Live live = live("Asked Night", false, List.of(party, type("Plain", "FREE", 0, 20)));
        String partyId = typeId(live, "Party");
        String plainId = typeId(live, "Plain");

        // The organizer asks one question for the order and two for each ticket.
        JsonNode orderQ = ask(live, question("How did you hear about us?", "ORDER", "TEXT", true, null));
        JsonNode shirt = ask(live, question("T-shirt size", "ATTENDEE", "CHOICE", true, List.of("Small", "Large")));
        JsonNode diet = ask(live, question("Dietary needs", "ATTENDEE", "TEXT", false, null));
        assertThat(shirt.get("choices")).hasSize(2);
        String small = shirt.get("choices").get(0).get("key").asString();
        assertThat(small).isNotBlank();

        // The buyer reads them, without signing in; the type says it needs details.
        Call asked = call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/questions"), null, null);
        assertThat(asked.status()).isEqualTo(200);
        assertThat(asked.body().get("items")).hasSize(3);
        assertThat(asked.body().get("items").get(1).get("scope").asString()).isEqualTo("ATTENDEE");
        assertThat(option(options(live), "Party").get("requiresAttendeeDetails").asBoolean())
                .isTrue();
        assertThat(option(options(live), "Plain").get("requiresAttendeeDetails").asBoolean())
                .isFalse();

        Person buyer = newPerson();
        String oq = orderQ.get("id").asString();
        String sq = shirt.get("id").asString();
        String dq = diet.get("id").asString();

        // Without the required answers, or the names, nothing is placed and nothing is kept.
        assertThat(call(post("/v1/me/event-orders"), order(live, partyId, 2, List.of(), List.of()), buyer.token())
                        .status())
                .isEqualTo(400);
        List<Map<String, Object>> names = List.of(holder(partyId, 1, "Hana Girma"), holder(partyId, 2, "Sara Tadesse"));
        Call noOrderAnswer = call(
                post("/v1/me/event-orders"),
                order(
                        live,
                        partyId,
                        2,
                        names,
                        List.of(attendeeChoice(sq, partyId, 1, small), attendeeChoice(sq, partyId, 2, small))),
                buyer.token());
        assertThat(noOrderAnswer.status()).isEqualTo(400);
        Call noShirt = call(
                post("/v1/me/event-orders"),
                order(live, partyId, 2, names, List.of(text(oq, "A friend"), attendeeChoice(sq, partyId, 1, small))),
                buyer.token());
        assertThat(noShirt.status()).as("the second ticket has no size").isEqualTo(400);
        Call badKey = call(
                post("/v1/me/event-orders"),
                order(
                        live,
                        partyId,
                        2,
                        names,
                        List.of(
                                text(oq, "A friend"),
                                attendeeChoice(sq, partyId, 1, "nope"),
                                attendeeChoice(sq, partyId, 2, small))),
                buyer.token());
        assertThat(badKey.status()).isEqualTo(400);
        assertThat(bucket(live, "sold", partyId)).isZero();
        assertThat(count("SELECT count(*) FROM events.order_answers WHERE org_id = ?::uuid", org(live)))
                .isZero();

        // A formula typed as an answer or a name is kept as text and made safe in the spreadsheet.
        String large = shirt.get("choices").get(1).get("key").asString();
        Call placed = call(
                post("/v1/me/event-orders"),
                order(
                        live,
                        partyId,
                        2,
                        List.of(holder(partyId, 1, "Hana Girma"), holder(partyId, 2, "=HYPERLINK(\"http://x\")")),
                        List.of(
                                text(oq, "A friend, Hana"),
                                attendeeChoice(sq, partyId, 1, small),
                                attendeeChoice(sq, partyId, 2, large),
                                attendeeText(dq, partyId, 2, "=1+1"))),
                buyer.token());
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        String orderId = placed.text("id");
        assertThat(bucket(live, "sold", partyId)).isEqualTo(2);

        // The name of each ticket's person is the holder of the ticket, not the buyer's.
        List<String> holders = system.resultQuery(
                        "SELECT holder_name FROM events.tickets WHERE order_id = ?::uuid ORDER BY unit_index", orderId)
                .fetch(0, String.class);
        assertThat(holders).containsExactly("Hana Girma", "=HYPERLINK(\"http://x\")");
        assertThat(count("SELECT count(*) FROM events.order_attendees WHERE order_id = ?::uuid", orderId))
                .isEqualTo(2);
        assertThat(count("SELECT count(*) FROM events.order_answers WHERE order_id = ?::uuid", orderId))
                .isEqualTo(4);

        // A type that needs no details asks only the order's questions; the buyer's name is the holder.
        Call plain = call(
                post("/v1/me/event-orders"),
                order(live, plainId, 1, List.of(), List.of(text(oq, "Radio"))),
                buyer.token());
        assertThat(plain.status()).as(plain.raw()).isEqualTo(201);
        assertThat(count("SELECT count(*) FROM events.order_attendees WHERE order_id = ?::uuid", plain.text("id")))
                .isZero();
        // An answer to a question for each ticket, for a type that does not ask, is refused.
        assertThat(call(
                                post("/v1/me/event-orders"),
                                order(
                                        live,
                                        plainId,
                                        1,
                                        List.of(),
                                        List.of(text(oq, "Radio"), attendeeChoice(sq, plainId, 1, small))),
                                buyer.token())
                        .status())
                .isEqualTo(400);

        // The attendee list shows them with each ticket.
        JsonNode list = call(get(url(live, "/attendees?ticketTypeId=" + partyId)), null, owner(live))
                .body();
        assertThat(list.get("matching").asInt()).isEqualTo(2);
        JsonNode second = null;
        for (JsonNode a : list.get("items")) {
            if (a.get("holderName").asString().startsWith("=")) second = a;
        }
        assertThat(second).isNotNull();
        assertThat(second.get("answers")).hasSize(3);
        JsonNode sizeAnswer = null;
        for (JsonNode a : second.get("answers")) {
            if (a.get("questionId").asString().equals(sq)) sizeAnswer = a;
        }
        assertThat(sizeAnswer.get("choice").get("en").asString()).isEqualTo("Large");

        // The spreadsheet has a column for each question; formulas are neutralised.
        String csv = lastCsv(live);
        String[] lines = csv.split("\r\n");
        assertThat(lines[0]).endsWith(",How did you hear about us?,T-shirt size,Dietary needs");
        assertThat(csv).contains("\"A friend, Hana\"").contains(",Small,").contains(",'=1+1");
        assertThat(csv).contains("'=HYPERLINK").doesNotContain(",=HYPERLINK").doesNotContain(",=1+1");
    }

    @Test
    void aGuestAnswersTooAndAnotherOrganizersQuestionsAreNotTheirs() throws Exception {
        Map<String, Object> party = type("Party", "FREE", 0, 20);
        party.put("requiresAttendeeDetails", true);
        Live live = live("Guest Asked", false, List.of(party));
        Live other = live("Other Asked", false, List.of(type("Plain", "FREE", 0, 20)));
        String partyId = typeId(live, "Party");
        JsonNode q = ask(live, question("Allergies", "ORDER", "TEXT", false, null));
        JsonNode otherQ = call(
                        post(url(other, "/questions")), question("Secret", "ORDER", "TEXT", false, null), owner(other))
                .body();

        // Another organizer cannot read or change them.
        assertThat(call(get(url(live, "/questions")), null, owner(other)).status())
                .as("someone else's workspace")
                .isIn(403, 404);
        assertThat(call(get(path(other.salon(), "/" + live.eventId() + "/questions")), null, owner(other))
                        .status())
                .isEqualTo(404);
        assertThat(call(
                                put(path(
                                        other.salon(),
                                        "/" + other.eventId() + "/questions/"
                                                + q.get("id").asString())),
                                question("Hijacked", "ORDER", "TEXT", false, null),
                                owner(other))
                        .status())
                .isEqualTo(404);

        // A question of another event is not asked here.
        String phone = newPhone();
        String challenge = requestCode(phone, "GUEST_CHECKOUT", null, "WEB_MARKETPLACE");
        Map<String, Object> body = new HashMap<>();
        body.put("name", "Abebe Kebede");
        body.put("challengeId", challenge);
        body.put("code", lastCode(phone));
        body.put("items", List.of(Map.of("ticketTypeId", partyId, "quantity", 1)));
        body.put("holders", List.of(holder(partyId, 1, "Abebe Kebede")));
        body.put("answers", List.of(text(otherQ.get("id").asString(), "x")));
        String guestPath = "/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/guest-orders";
        assertThat(call(from(post(guestPath), ip), body, null).status()).isEqualTo(400);

        // The code was not used up by the refused order: the same one places it with the right answer.
        body.put("answers", List.of(text(q.get("id").asString(), "Peanuts")));
        Call placed = call(from(post(guestPath), ip), body, null);
        assertThat(placed.status()).as(placed.raw()).isEqualTo(201);
        assertThat(count(
                        "SELECT count(*) FROM events.order_answers WHERE order_id = ?::uuid AND answer_text = 'Peanuts'",
                        placed.body().get("order").get("id").asString()))
                .isEqualTo(1);
    }

    @Test
    void aQuestionThatWasAnsweredIsArchivedNotDeletedAndItsMeaningStays() throws Exception {
        Live live = live("Changing Questions", false, List.of(type("Open", "FREE", 0, 20)));
        String open = typeId(live, "Open");
        JsonNode pick = ask(live, question("Which day?", "ORDER", "CHOICE", false, List.of("Friday", "Saturday")));
        JsonNode never = ask(live, question("Never asked", "ORDER", "TEXT", false, null));

        // One nobody answered can be deleted.
        assertThat(call(delete(url(live, "/questions/" + never.get("id").asString())), null, owner(live))
                        .status())
                .isEqualTo(204);

        // A choice with fewer than two answers, a choice with a text kind, and an unknown scope are refused.
        assertThat(call(
                                post(url(live, "/questions")),
                                question("Few", "ORDER", "CHOICE", false, List.of("Only")),
                                owner(live))
                        .status())
                .isEqualTo(400);
        assertThat(call(
                                post(url(live, "/questions")),
                                question("Mixed", "ORDER", "TEXT", false, List.of("a", "b")),
                                owner(live))
                        .status())
                .isEqualTo(400);
        assertThat(callInvalid(
                                post(url(live, "/questions")),
                                question("Scope", "EVERYONE", "TEXT", false, null),
                                owner(live))
                        .status())
                .isEqualTo(400);

        // A buyer answers; now the question's kind stays, and an answer chosen cannot be taken away.
        String friday = pick.get("choices").get(0).get("key").asString();
        Person buyer = newPerson();
        assertThat(call(
                                post("/v1/me/event-orders"),
                                order(
                                        live,
                                        open,
                                        1,
                                        List.of(),
                                        List.of(Map.of(
                                                "questionId", pick.get("id").asString(), "choiceKey", friday))),
                                buyer.token())
                        .status())
                .isEqualTo(201);
        String id = pick.get("id").asString();
        assertThat(call(
                                put(url(live, "/questions/" + id)),
                                question("Which day?", "ORDER", "TEXT", false, null),
                                owner(live))
                        .status())
                .isEqualTo(409);
        Map<String, Object> reworded = question("Which day will you come?", "ORDER", "CHOICE", true, null);
        reworded.put(
                "choices",
                List.of(
                        Map.of("key", friday, "label", Map.of("en", "Friday night")),
                        Map.of("label", Map.of("en", "Sunday"))));
        Call saved = call(put(url(live, "/questions/" + id)), reworded, owner(live));
        assertThat(saved.status()).as(saved.raw()).isEqualTo(200);
        assertThat(saved.body().get("answers").asInt()).isEqualTo(1);
        assertThat(saved.body().get("choices").get(0).get("key").asString()).isEqualTo(friday);
        reworded.put(
                "choices", List.of(Map.of("label", Map.of("en", "Sunday")), Map.of("label", Map.of("en", "Monday"))));
        assertThat(call(put(url(live, "/questions/" + id)), reworded, owner(live))
                        .status())
                .as("Friday was chosen by a buyer")
                .isEqualTo(409);

        // Deleting it archives it; it is no longer asked, and the answer given stays in the list.
        assertThat(call(delete(url(live, "/questions/" + id)), null, owner(live))
                        .status())
                .isEqualTo(204);
        assertThat(call(get("/v1/public/events/" + live.orgSlug() + "/" + live.slug() + "/questions"), null, null)
                        .body()
                        .get("items"))
                .isEmpty();
        JsonNode all =
                call(get(url(live, "/questions")), null, owner(live)).body().get("items");
        assertThat(all).hasSize(1);
        assertThat(all.get(0).get("status").asString()).isEqualTo("ARCHIVED");
        JsonNode attendee = call(get(url(live, "/attendees")), null, owner(live))
                .body()
                .get("items")
                .get(0);
        assertThat(attendee.get("answers").get(0).get("choice").get("en").asString())
                .isEqualTo("Friday night");
        // The question is not asked any more: an answer to it is refused.
        assertThat(call(
                                post("/v1/me/event-orders"),
                                order(live, open, 1, List.of(), List.of(Map.of("questionId", id, "choiceKey", friday))),
                                buyer.token())
                        .status())
                .isEqualTo(400);
    }

    UUID org(Live live) {
        return live.salon().id();
    }
}
