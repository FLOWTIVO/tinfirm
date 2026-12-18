package com.flowtivo.tinfirm.assistant.internal;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import tools.jackson.databind.JsonNode;

/**
 * A run's transcript folded for a reader with a budget, the Setup assistant's {@code review} (ADR-0130): the agent's
 * message chunks joined into its messages, its thoughts shortened, each tool call with its last status, its input and
 * its output in one item (a failed call's output kept longer), errors, warnings, git steps and rejected rate limits as
 * they came, the last plan only. Status, usage and debug or info logs are left out: the run's header says what they
 * add. Each item starts with the sequence numbers of its events, {@code [12]} or {@code [12-40]}.
 */
final class RunTranscript {

    /** The longest message of the agent, thought, tool input, output of a call that worked and of one that failed. */
    static final int MESSAGE = 4_000;

    static final int THOUGHT = 600;

    static final int INPUT = 600;

    static final int OUTPUT = 500;

    static final int FAILED_OUTPUT = 2_000;

    static final int ERROR = 2_000;

    static final int LOG = 500;

    /** The share of the budget the start of the transcript gets when its middle must be cut; the end gets the rest. */
    static final int HEAD_PERCENT = 25;

    private static final Set<String> SHOWN_LOGS = Set.of("warn", "error");

    private RunTranscript() {
    }

    /** One item of the transcript: its first and last event's sequence numbers and its text, which starts with them. */
    record Item(long from, long to, String text) {
    }

    /** The events, oldest first, as the Runs API answers them ({@code seq}, {@code type}, {@code payload}). */
    static List<Item> fold(List<JsonNode> events) {
        List<Builder> built = new ArrayList<>();
        Map<String, Builder> calls = new LinkedHashMap<>();
        Builder plan = null;
        for (JsonNode event : events) {
            long seq = event.path("seq").asLong();
            JsonNode payload = event.path("payload");
            String type = event.path("type").asString("");
            Builder previous = built.isEmpty() ? null : built.get(built.size() - 1);
            switch (type) {
                case "AGENT_MESSAGE", "AGENT_THOUGHT" -> {
                    String kind = type.equals("AGENT_MESSAGE") ? "agent" : "thinking";
                    if (previous != null && previous.kind.equals(kind)) {
                        previous.to = seq;
                        previous.text.append(payload.path("text").asString(""));
                    }
                    else {
                        built.add(new Builder(kind, seq, payload.path("text").asString("")));
                    }
                }
                case "TOOL_CALL" -> {
                    String id = payload.path("toolCallId").asString("");
                    Builder call = new Builder("tool", seq, "");
                    call.title = payload.path("title").asString("");
                    call.toolKind = payload.path("kind").asString("");
                    call.status = payload.path("status").asString("");
                    JsonNode input = payload.get("input");
                    if (input != null && !input.isNull()) {
                        call.input = input.isString() ? input.asString() : input.toString();
                    }
                    built.add(call);
                    calls.put(id, call);
                }
                case "TOOL_CALL_UPDATE" -> {
                    Builder call = calls.get(payload.path("toolCallId").asString(""));
                    if (call == null) {
                        // An update of a call whose start is before this page: an item of its own.
                        call = new Builder("tool", seq, "");
                        call.title = payload.path("title").asString("(started earlier)");
                        calls.put(payload.path("toolCallId").asString(""), call);
                        built.add(call);
                    }
                    call.to = Math.max(call.to, seq);
                    if (payload.hasNonNull("status")) {
                        call.status = payload.path("status").asString();
                    }
                    if (payload.hasNonNull("title")) {
                        call.title = payload.path("title").asString();
                    }
                    if (payload.hasNonNull("output")) {
                        call.output = payload.path("output").asString();
                    }
                    if (payload.path("diffs").isArray()) {
                        for (JsonNode diff : payload.path("diffs")) {
                            call.files.add(diff.path("path").asString(""));
                        }
                    }
                }
                case "PLAN" -> {
                    StringBuilder entries = new StringBuilder();
                    for (JsonNode entry : payload.path("entries")) {
                        String status = entry.path("status").asString("");
                        entries.append(status.equals("completed") ? "\n  [x] " : status.equals("in_progress")
                                ? "\n  [~] " : "\n  [ ] ").append(RunReview.cut(entry.path("content").asString(""),
                                        200));
                    }
                    if (plan == null) {
                        plan = new Builder("plan", seq, "");
                        built.add(plan);
                    }
                    plan.from = seq;
                    plan.to = seq;
                    plan.text.setLength(0);
                    plan.text.append(entries);
                }
                case "ERROR" -> built.add(new Builder("error", seq, (payload.hasNonNull("failureClass")
                        ? "(" + payload.path("failureClass").asString() + ") " : "")
                        + RunReview.cut(payload.path("message").asString(""), ERROR)));
                case "LOG" -> {
                    String level = payload.path("level").asString("");
                    if (SHOWN_LOGS.contains(level)) {
                        built.add(new Builder("log " + level, seq, RunReview.cut(payload.path("message")
                            .asString(""), LOG)));
                    }
                }
                case "GIT" -> {
                    StringBuilder git = new StringBuilder(payload.path("action").asString("")).append(' ')
                        .append(payload.path("branch").asString(""));
                    if (payload.hasNonNull("commits")) {
                        git.append(" (").append(payload.path("commits").asInt()).append(" commits)");
                    }
                    if (payload.hasNonNull("dir")) {
                        git.append(" in ").append(payload.path("dir").asString());
                    }
                    built.add(new Builder("git", seq, git.toString()));
                }
                case "RATE_LIMIT" -> {
                    String status = payload.path("status").asString("");
                    if (!status.equals("allowed")) {
                        built.add(new Builder("rate limit", seq, status + (payload.hasNonNull("window") ? " ("
                                + payload.path("window").asString() + ")" : "") + (payload.hasNonNull("resetsAt")
                                        ? ", resets " + payload.path("resetsAt").asString() : "")));
                    }
                }
                default -> {
                    // STATUS, USAGE: the run's header has what they add.
                }
            }
        }
        // The last plan only, where it came: the sort below moves it there.
        List<Item> items = new ArrayList<>(built.size());
        for (Builder builder : built) {
            items.add(builder.item());
        }
        items.sort((a, b) -> Long.compare(a.from(), b.from()));
        return items;
    }

    /**
     * The items that fit the budget, in characters. All when they fit. Else, with {@code both}, the start (a quarter of
     * the budget) and the end, with a note of the events left out between them and how to read them; without, from the
     * start until the budget, with a note of where to go on.
     */
    static List<String> fit(List<Item> items, int budget, boolean both) {
        int total = items.stream().mapToInt(item -> item.text().length() + 2).sum();
        List<String> parts = new ArrayList<>();
        if (total <= budget) {
            items.forEach(item -> parts.add(item.text()));
            return parts;
        }
        if (!both) {
            int used = 0;
            long last = items.get(0).from() - 1;
            for (Item item : items) {
                if (used + item.text().length() + 2 > budget && !parts.isEmpty()) {
                    parts.add("… the transcript goes on after " + last + ": review with this runId and afterSeq "
                            + last + " reads on from there.");
                    return parts;
                }
                parts.add(item.text());
                used += item.text().length() + 2;
                last = item.to();
            }
            return parts;
        }
        int head = budget * HEAD_PERCENT / 100;
        int tail = budget - head - 300;
        int start = 0;
        int used = 0;
        while (start < items.size() && used + items.get(start).text().length() + 2 <= head) {
            used += items.get(start).text().length() + 2;
            start++;
        }
        int end = items.size();
        used = 0;
        while (end > start && used + items.get(end - 1).text().length() + 2 <= tail) {
            used += items.get(end - 1).text().length() + 2;
            end--;
        }
        if (start == 0 && end == items.size()) {
            // One item larger than the budget: its start.
            parts.add(RunReview.cut(items.get(0).text(), budget));
            return parts;
        }
        for (int i = 0; i < start; i++) {
            parts.add(items.get(i).text());
        }
        if (start < end) {
            long from = items.get(start).from();
            long to = items.get(end - 1).to();
            parts.add("… events " + from + " to " + to + " are left out here: review with this runId and afterSeq "
                    + (from - 1) + " reads them.");
        }
        for (int i = end; i < items.size(); i++) {
            parts.add(items.get(i).text());
        }
        return parts;
    }

    /** An item while its events come in. */
    private static final class Builder {

        private final String kind;

        private long from;

        private long to;

        private final StringBuilder text;

        private String title = "";

        private String toolKind = "";

        private String status = "";

        private String input = "";

        private String output = "";

        private final List<String> files = new ArrayList<>();

        Builder(String kind, long seq, String text) {
            this.kind = kind;
            this.from = seq;
            this.to = seq;
            this.text = new StringBuilder(text);
        }

        Item item() {
            String range = from == to ? "[" + from + "] " : "[" + from + "-" + to + "] ";
            String body = switch (kind) {
                case "agent" -> "agent: " + RunReview.cut(text.toString().strip(), MESSAGE);
                case "thinking" -> "thinking: " + RunReview.cut(text.toString().strip(), THOUGHT);
                case "tool" -> tool();
                case "plan" -> "plan:" + text;
                default -> kind + ": " + text;
            };
            return new Item(from, to, range + body);
        }

        private String tool() {
            StringBuilder call = new StringBuilder("tool \"").append(RunReview.cut(title, 200)).append('"');
            if (!toolKind.isEmpty()) {
                call.append(" (").append(toolKind).append(')');
            }
            call.append(' ').append(status.isEmpty() ? "pending" : status);
            if (!input.isEmpty()) {
                call.append("\n  input: ").append(RunReview.cut(input, INPUT));
            }
            if (!output.isEmpty()) {
                call.append("\n  output: ").append(RunReview.cut(output.strip(), status.equals("failed") ? FAILED_OUTPUT
                        : OUTPUT));
            }
            if (!files.isEmpty()) {
                call.append("\n  changed: ").append(String.join(", ", files.subList(0, Math.min(files.size(), 10))));
                if (files.size() > 10) {
                    call.append(" and ").append(files.size() - 10).append(" more");
                }
            }
            return call.toString();
        }
    }
}
