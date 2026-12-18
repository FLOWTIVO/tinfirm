package com.flowtivo.tinfirm.assistant.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

/** {@link RunReview}'s bounds of a review's answer (ADR-0130): each section within its share, the whole in the cap. */
class RunReviewTest {

    private static int length(List<String> parts) {
        return parts.stream().mapToInt(part -> part.length() + 2).sum();
    }

    @Test
    void partsWithinTheirShareAreKeptAsTheyAre() {
        List<String> parts = List.of("The person's message:\nPrepare SHOP-12.", "The agent's message:\nDone.");
        assertThat(RunReview.within(parts, 1_000, "messages of the turn")).isSameAs(parts);
        assertThat(RunReview.within(List.of(), 1_000, "messages of the turn")).isEmpty();
    }

    @Test
    void manyPartsKeepTheFirstAndTheLastAndSayHowManyAreLeftOut() {
        List<String> parts = IntStream.rangeClosed(1, 200)
            .mapToObj(i -> "Request " + i + ": " + "x".repeat(400))
            .toList();
        List<String> kept = RunReview.within(parts, RunReview.DECISIONS, "requests and questions of the run");

        assertThat(length(kept)).isLessThanOrEqualTo(RunReview.DECISIONS + 200);
        assertThat(kept.getFirst()).startsWith("Request 1: ");
        assertThat(kept.getLast()).startsWith("Request 200: ");
        String note = kept.stream().filter(part -> part.startsWith("… ")).findFirst().orElseThrow();
        int shown = kept.size() - 1;
        assertThat(note).isEqualTo("… left out here: " + (200 - shown) + " of the requests and questions of the run; "
                + "the conversation in the app shows them all.");
        // The first ones before the note and the last ones after it, each in its order.
        int at = kept.indexOf(note);
        assertThat(kept.subList(0, at)).isEqualTo(parts.subList(0, at));
        assertThat(kept.subList(at + 1, kept.size())).isEqualTo(parts.subList(200 - (shown - at), 200));
    }

    @Test
    void aPartLongerThanTheShareIsLeftOutWithTheNote() {
        List<String> kept = RunReview.within(List.of("y".repeat(5_000)), 1_000, "parts of its outcome");
        assertThat(kept).containsExactly("… left out here: 1 of the parts of its outcome; the conversation in the app "
                + "shows them all.");
    }

    @Test
    void aCutAnswerKeepsItsStartAndItsEndWithinTheCap() {
        String answer = "Start. " + "z".repeat(AssistantTools.MAX_ANSWER) + " The end.";
        String cut = RunReview.cut(answer, AssistantTools.MAX_ANSWER);
        assertThat(cut.length()).isLessThanOrEqualTo(AssistantTools.MAX_ANSWER);
        assertThat(cut).startsWith("Start. ").endsWith(" The end.").contains("(cut)");
    }
}
