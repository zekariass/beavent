package com.beavent.backend.events.web;

import com.beavent.backend.events.Questions;
import com.beavent.backend.tenancy.OrgAccess;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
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

/** The questions an organizer asks buyers of an event at checkout (plan 6.4). Needs {@code events.manage}. */
@RestController
class OrgQuestionsController {

    private final Questions questions;

    OrgQuestionsController(Questions questions) {
        this.questions = questions;
    }

    private static OrgAccess manage() {
        return OrgAccess.current().require(OrgEventsController.MANAGE);
    }

    record ChoiceBody(@Size(max = 40) String key, @NotNull Map<String, String> label) {}

    record QuestionBody(
            @NotNull Map<String, String> label,
            @NotBlank String scope,
            @NotBlank String kind,
            Boolean required,
            @Size(max = 20) List<@Valid ChoiceBody> choices) {

        Questions.Input toInput() {
            return new Questions.Input(
                    label,
                    scope,
                    kind,
                    required,
                    choices == null
                            ? List.of()
                            : choices.stream()
                                    .map(c -> new Questions.Choice(c.key(), c.label()))
                                    .toList());
        }
    }

    record QuestionList(List<Questions.View> items) {}

    @GetMapping("/v1/orgs/{orgId}/events/{eventId}/questions")
    QuestionList list(@PathVariable UUID orgId, @PathVariable UUID eventId) {
        return new QuestionList(questions.list(manage().orgId(), eventId));
    }

    @PostMapping("/v1/orgs/{orgId}/events/{eventId}/questions")
    @ResponseStatus(HttpStatus.CREATED)
    Questions.View create(@PathVariable UUID orgId, @PathVariable UUID eventId, @Valid @RequestBody QuestionBody body) {
        OrgAccess access = manage();
        return questions.create(access.orgId(), access.userId(), eventId, body.toInput());
    }

    @PutMapping("/v1/orgs/{orgId}/events/{eventId}/questions/{questionId}")
    Questions.View update(
            @PathVariable UUID orgId,
            @PathVariable UUID eventId,
            @PathVariable UUID questionId,
            @Valid @RequestBody QuestionBody body) {
        OrgAccess access = manage();
        return questions.update(access.orgId(), access.userId(), eventId, questionId, body.toInput());
    }

    @DeleteMapping("/v1/orgs/{orgId}/events/{eventId}/questions/{questionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable UUID orgId, @PathVariable UUID eventId, @PathVariable UUID questionId) {
        OrgAccess access = manage();
        questions.delete(access.orgId(), access.userId(), eventId, questionId);
    }
}
