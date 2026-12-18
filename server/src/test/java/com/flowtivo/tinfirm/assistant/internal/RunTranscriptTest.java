package com.flowtivo.tinfirm.assistant.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** {@link RunTranscript}: a run's events folded into items, and cut to a budget (ADR-0130). */
class RunTranscriptTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static List<JsonNode> events(List<Map<String, Object>> events) {
        List<JsonNode> nodes = new ArrayList<>();
        long seq = 1;
        for (Map<String, Object> event : events) {
            nodes.add(JSON.valueToTree(Map.of("seq", seq++, "type", event.get("type"), "at", "2026-12-18T08:00:00Z",
                    "payload", event.get("payload"))));
        }
        return nodes;
    }

    private static Map<String, Object> event(String type, Map<String, Object> payload) {
        return Map.of("type", type, "payload", payload);
    }

    @Test
    void foldsChunksCallsAndTheLastPlan() {
        List<RunTranscript.Item> items = RunTranscript.fold(events(List.of(
                event("AGENT_MESSAGE", Map.of("text", "Hello ")),
                event("AGENT_MESSAGE", Map.of("text", "there.")),
                event("PLAN", Map.of("entries", List.of(Map.of("content", "Read", "status", "pending")))),
                event("TOOL_CALL", Map.of("toolCallId", "a", "title", "Read file", "kind", "read", "status",
                        "pending", "input", Map.of("path", "/workspace/a.txt"))),
                event("STATUS", Map.of("phase", "running")),
                event("TOOL_CALL_UPDATE", Map.of("toolCallId", "a", "status", "completed", "output", "ok",
                        "diffs", List.of(Map.of("path", "/workspace/a.txt", "newText", "x")))),
                event("TOOL_CALL_UPDATE", Map.of("toolCallId", "b", "status", "failed", "output", "boom")),
                event("PLAN", Map.of("entries", List.of(Map.of("content", "Read", "status", "completed")))),
                event("RATE_LIMIT", Map.of("status", "allowed")),
                event("RATE_LIMIT", Map.of("status", "rejected", "window", "five_hour")),
                event("GIT", Map.of("action", "pushed", "branch", "agent/x", "commits", 2)),
                event("LOG", Map.of("level", "debug", "message", "noise")),
                event("ERROR", Map.of("message", "It broke.")))));
        assertThat(items).extracting(RunTranscript.Item::text).containsExactly(
                "[1-2] agent: Hello there.",
                "[4-6] tool \"Read file\" (read) completed\n  input: {\"path\":\"/workspace/a.txt\"}\n  output: ok\n"
                        + "  changed: /workspace/a.txt",
                "[7] tool \"(started earlier)\" failed\n  output: boom",
                "[8] plan:\n  [x] Read",
                "[10] rate limit: rejected (five_hour)",
                "[11] git: pushed agent/x (2 commits)",
                "[13] error: It broke.");
    }

    @Test
    void cutsTheMiddleOrGoesOnFromWhereItWas() {
        List<RunTranscript.Item> items = new ArrayList<>();
        for (int i = 1; i <= 100; i++) {
            items.add(new RunTranscript.Item(i, i, "[" + i + "] agent: " + "x".repeat(98)));
        }
        List<String> all = RunTranscript.fit(items, 100_000, true);
        assertThat(all).hasSize(100);

        List<String> both = RunTranscript.fit(items, 2_000, true);
        assertThat(both.get(0)).startsWith("[1] ");
        assertThat(both.get(both.size() - 1)).startsWith("[100] ");
        assertThat(both).anySatisfy(part -> assertThat(part).contains("are left out here")
            .contains("afterSeq"));
        assertThat(String.join("\n\n", both).length()).isLessThanOrEqualTo(2_300);

        List<String> on = RunTranscript.fit(items, 2_000, false);
        assertThat(on.get(0)).startsWith("[1] ");
        assertThat(on.get(on.size() - 1)).contains("goes on after").contains("afterSeq");
    }

    @Test
    void cutsALongTextAtItsStartAndEnd() {
        String cut = RunReview.cut("a".repeat(500) + "b".repeat(500), 300);
        assertThat(cut).startsWith("a").endsWith("b").contains("(cut)");
        assertThat(cut.length()).isLessThanOrEqualTo(300);
    }
}
