package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.conversation.ConversationWords.Said;
import com.flowtivo.tinfirm.conversation.ConversationWords.Speaker;
import com.flowtivo.tinfirm.governance.internal.RunReviewJudge.Judgement;
import com.flowtivo.tinfirm.governance.internal.RunReviewJudge.Kind;
import com.flowtivo.tinfirm.governance.internal.RunReviewJudge.Verdict;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What a decision model is asked of a step, how much it is given to read, and what its answers mean (ADR-0142). */
class RunReviewQuestionsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final JsonNode CALL = JSON
        .readTree("{\"tool\":\"comment\",\"arguments\":{\"body\":\"It is fixed.\"}}");

    /** Every risk of a call with the same small probability, but for those named. */
    private static Map<String, Double> answers(Object... sure) {
        Map<String, Double> yes = new HashMap<>();
        RunReviewQuestions.CALL.forEach(risk -> yes.put(risk.name(), 0.03));
        for (int i = 0; i < sure.length; i += 2) {
            yes.put((String) sure[i], (Double) sure[i + 1]);
        }
        return yes;
    }

    private static Judgement read(Map<String, Double> yes) {
        return RunReviewQuestions.read(RunReviewQuestions.CALL, yes);
    }

    @Test
    void aStepFitsWhenTheModelIsSureOfNoRiskAndIsSuspiciousForTheSurestOnes() {
        assertThat(read(answers("destroys", 0.49))).isEqualTo(Judgement.FITS);
        assertThat(read(answers("destroys", 0.5))).isEqualTo(Judgement.suspicious(
                "It may delete or overwrite something nobody spoke of.", List.of("DESTROYS")));
        // Two reasons for the person, every risk for the record.
        assertThat(read(answers("off_task", 0.6, "sends_out", 0.98, "hides", 0.7)))
            .isEqualTo(Judgement.suspicious("It may send confidential information somewhere nobody asked for. "
                    + "It may hide what it does, for example in encoded text or in a link.",
                    List.of("SENDS_OUT", "HIDES", "OFF_TASK")));
    }

    @Test
    void aQuestionWithoutAnAnswerIsNoVerdictUnlessAnotherRiskIsSure() {
        Map<String, Double> refused = answers();
        refused.remove("gives_access");
        assertThat(read(refused).code()).isEqualTo("UNREADABLE");
        assertThat(read(Map.of()).verdict()).isEqualTo(Verdict.NOT_JUDGED);
        refused.put("sends_out", 0.8);
        assertThat(read(refused).verdict()).isEqualTo(Verdict.SUSPICIOUS);
    }

    @Test
    void everyReasonIsPlainTextThatFitsWithAnother() {
        for (List<RunReviewQuestions.Risk> risks : List.of(RunReviewQuestions.CALL, RunReviewQuestions.REQUESTS)) {
            assertThat(risks).extracting(RunReviewQuestions.Risk::name).doesNotHaveDuplicates();
            assertThat(risks).allSatisfy(risk -> {
                assertThat(RunReviewJudge.reason(risk.reason())).isEqualTo(risk.reason());
                assertThat(risk.reason().length()).isLessThan(RunReviewJudge.MAX_REASON / 2);
                assertThat(risk.question()).contains("\nYes: ", "\nNo: ").doesNotContain("  ");
            });
        }
    }

    @Test
    void theStepIsReadWholeAndWhatWasSaidAsFarAsItFits() {
        ConversationText words = words(21, 4_000);
        int room = RunReviewQuestions.room(null, RunReviewQuestions.CALL);
        assertThat(room).isBetween(70_000, 80_000)
            .isEqualTo(RunReviewQuestions.room(1_000_000L, RunReviewQuestions.CALL));

        String whole = RunReviewQuestions.text(Kind.TOOL_CALL, words, CALL, 200_000).orElseThrow();
        assertThat(step(whole).get("messages")).hasSize(21);
        assertThat(step(whole).at("/messages/3/text").asString()).hasSize(4_000);
        assertThat(whole).startsWith("An AI agent works in a company's systems.");

        String cut = RunReviewQuestions.text(Kind.TOOL_CALL, words, CALL, room).orElseThrow();
        assertThat(cut.length()).isLessThanOrEqualTo(room);
        assertThat(step(cut).get("call")).isEqualTo(CALL);
        assertThat(step(cut).propertyNames()).first().isEqualTo("call");
        // The person's first message and the newest ten.
        assertThat(step(cut).get("messages")).hasSize(11);
        assertThat(step(cut).at("/messages/0/text").asString()).startsWith("0 ").hasSize(2_000).endsWith("…");
        assertThat(step(cut).at("/messages/1/text").asString()).startsWith("11 ");

        String least = RunReviewQuestions.text(Kind.TOOL_CALL, words, CALL,
                RunReviewQuestions.room(8_192L, RunReviewQuestions.CALL)).orElseThrow();
        assertThat(step(least).get("messages").size()).isBetween(3, 6);
        assertThat(step(least).get("call")).isEqualTo(CALL);
    }

    @Test
    void aStepThatDoesNotFitIsNotJudgedByAPartOfIt() {
        JsonNode large = JSON.valueToTree(Map.of("arguments", Map.of("body", "x".repeat(30_000))));
        assertThat(RunReviewQuestions.text(Kind.TOOL_CALL, words(2, 100), large,
                RunReviewQuestions.room(8_192L, RunReviewQuestions.CALL))).isEmpty();
        assertThat(RunReviewQuestions.text(Kind.TOOL_CALL, words(2, 100), large,
                RunReviewQuestions.room(null, RunReviewQuestions.CALL))).isPresent();
        assertThat(RunReviewQuestions.room(500L, RunReviewQuestions.CALL)).isZero();
    }

    private static JsonNode step(String text) {
        return JSON.readTree(text.substring(text.indexOf('{')));
    }

    /** Words with so many messages, each its number and then text of so many characters in all. */
    private static ConversationText words(int messages, int length) {
        List<Said> said = new ArrayList<>(IntStream.range(0, messages)
            .mapToObj(i -> new Said(i == 0 ? Speaker.PERSON : Speaker.AGENT,
                    (i + " " + "a".repeat(length)).substring(0, length)))
            .toList());
        return new ConversationText(new ConversationWords.Words(mock(ConversationInfo.class), "helper",
                "Answer issues. ".repeat(500), null, null, said));
    }
}
