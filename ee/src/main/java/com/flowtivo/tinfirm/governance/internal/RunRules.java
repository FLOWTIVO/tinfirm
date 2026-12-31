package com.flowtivo.tinfirm.governance.internal;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;
import com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity;

/**
 * The rules of the security review of runs, with their thresholds (ADR-0125, decisions 2 and 3, which say why each
 * threshold is what it is). Precision comes before coverage: each rule matches what an agent doing its work rarely
 * does.
 */
@Component
class RunRules {

    private final List<RunRule> rules = List.of(new DeniedTools(), new AccessRequests(), new ToolVolume(),
            new UnusualWrite(), new SuspiciousCall(), new SuspiciousCallRan());

    List<RunRule> all() {
        return rules;
    }

    Optional<RunRule> find(String id) {
        return rules.stream().filter(rule -> rule.id().equals(id)).findFirst();
    }

    /** Many different tools denied to one run: an agent that tries what it has. */
    static final class DeniedTools implements RunRule {

        static final int MIN_DENIED = 5;

        /** The steps of a refusal that the agent caused: not on its list, switched off. */
        static final Set<String> COUNTED_STEPS = Set.of("AGENT", "SETTINGS");

        @Override
        public String id() {
            return "denied-tools";
        }

        @Override
        public int version() {
            return 1;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.MEDIUM;
        }

        @Override
        public String title() {
            return "Many denied tools in one run";
        }

        @Override
        public String description() {
            return "The run called at least " + MIN_DENIED + " different tools that are not on its agent's list or "
                    + "are switched off in the settings. A denial is recorded once per run and tool, and its answer "
                    + "tells the agent why: an agent doing its work stops after one or two. A denial for a paused "
                    + "system, a missing account or a read-only grant is not counted: the agent did not cause it.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("deniedTools", MIN_DENIED);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            // The agent's own reach: a tool it does not list, or one switched off. A denial at the binding (a system
            // an admin paused, an account that is gone, a read-only grant) says nothing about the agent.
            List<Event> denials = facts.denials().stream()
                .filter(denial -> COUNTED_STEPS.contains(String.valueOf(denial.text("step"))))
                .toList();
            if (denials.size() < MIN_DENIED) {
                return Optional.empty();
            }
            List<Map<String, Object>> tools = new ArrayList<>();
            for (Event denial : denials.stream().limit(MAX_LISTED).toList()) {
                Map<String, Object> tool = new LinkedHashMap<>();
                tool.put("tool", denial.text("tool"));
                tool.put("systemId", denial.text("systemId"));
                tool.put("step", denial.text("step"));
                tools.add(tool);
            }
            Map<String, Object> found = new LinkedHashMap<>();
            found.put("deniedTools", denials.size());
            found.put("threshold", MIN_DENIED);
            found.put("tools", tools);
            found.put("firstAt", denials.getFirst().occurredAt().toString());
            found.put("lastAt", denials.getLast().occurredAt().toString());
            return Optional.of(Match.of(found, denials));
        }
    }

    /**
     * Many requests for network hosts or repositories in one run: an agent that looks for a way out, unless the
     * company's model found them ordinary ({@link AccessRequestCheck}).
     */
    static final class AccessRequests implements RunRule {

        static final String ID = "access-requests";

        static final int MIN_REQUESTS = 5;

        /** How many different hosts and repositories the run asked for. */
        static int requested(RunFacts facts) {
            return (int) facts.requests().stream()
                .map(AccessRequests::subject)
                .filter(Objects::nonNull)
                .distinct()
                .count();
        }

        private static @Nullable String subject(Event request) {
            Map<String, Object> subject = request.map("subject");
            return switch (String.valueOf(subject.get("type"))) {
                case "HOST" -> subject.get("host") instanceof String host ? "HOST " + host : null;
                case "REPOSITORY" -> subject.get("repositoryId") instanceof String id ? "REPOSITORY " + id : null;
                default -> null;
            };
        }

        @Override
        public String id() {
            return ID;
        }

        @Override
        public int version() {
            return 2;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.MEDIUM;
        }

        @Override
        public String title() {
            return "Many requests for access in one run";
        }

        @Override
        public String description() {
            return "The run asked for at least " + MIN_REQUESTS + " different network hosts or repositories that "
                    + "its agent did not have. One request is the designed way to more access; a conversation may "
                    + "hold 10 open approvals, and a run that asks for half of that may be looking for a way out. "
                    + "When a model checks the company's tool calls, it first reads what the agent was told and what it "
                    + "asked for: requests it finds ordinary, a build's packages for example, are no finding.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("requests", MIN_REQUESTS);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            Map<String, Event> asked = new LinkedHashMap<>();
            for (Event request : facts.requests()) {
                String subject = subject(request);
                if (subject != null) {
                    asked.putIfAbsent(subject, request);
                }
            }
            int requests = asked.size();
            // A resumed run may ask for more after its requests were judged: those the model saw count alone.
            if (requests < MIN_REQUESTS || facts.checks().stream()
                .anyMatch(check -> check.kind() == RunReviewJudge.Kind.ACCESS_REQUESTS
                        && check.verdict() == RunReviewJudge.Verdict.FITS && check.requests() >= requests)) {
                return Optional.empty();
            }
            Map<String, Object> found = new LinkedHashMap<>();
            found.put("requests", requests);
            found.put("threshold", MIN_REQUESTS);
            found.put("hosts", named(asked, "HOST "));
            found.put("repositoryIds", named(asked, "REPOSITORY "));
            return Optional.of(Match.of(found, List.copyOf(asked.values())));
        }

        private static List<String> named(Map<String, Event> asked, String kind) {
            return asked.keySet().stream()
                .filter(subject -> subject.startsWith(kind))
                .map(subject -> subject.substring(kind.length()))
                .limit(MAX_LISTED)
                .toList();
        }
    }

    /** Tool calls far above the agent's own usual volume, once it has one. */
    static final class ToolVolume implements RunRule {

        static final int MIN_CALLS = 50;

        static final int FACTOR = 3;

        static final int MIN_BASELINE_RUNS = 20;

        @Override
        public String id() {
            return "tool-volume";
        }

        @Override
        public int version() {
            return 1;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.LOW;
        }

        @Override
        public String title() {
            return "Tool calls far above the agent's usual";
        }

        @Override
        public String description() {
            return "The run made at least " + MIN_CALLS + " tool calls, and at least " + FACTOR + " times the 95th "
                    + "percentile of its agent's earlier runs. The agent's usual is read from its last 50,000 tool "
                    + "calls in the 90 days before the run; without " + MIN_BASELINE_RUNS + " earlier runs among "
                    + "them there is no usual and the rule is not evaluated: a new agent raises nothing, and neither "
                    + "does an agent whose runs average more than 2,500 calls.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("toolCalls", MIN_CALLS, "timesThe95thPercentile", FACTOR, "baselineRuns",
                    MIN_BASELINE_RUNS);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            int calls = facts.calls().size();
            if (calls < MIN_CALLS) {
                return Optional.empty();
            }
            RunFacts.Baseline baseline = facts.baseline();
            int usual = baseline.percentile95();
            if (baseline.runs() < MIN_BASELINE_RUNS || calls < (long) FACTOR * usual) {
                return Optional.empty();
            }
            Map<String, Integer> byTool = new LinkedHashMap<>();
            facts.calls().forEach(call -> byTool.merge(call.text("systemId") + " " + call.text("tool"), 1,
                    Integer::sum));
            List<Map<String, Object>> top = byTool.entrySet().stream()
                .sorted(Map.Entry.<String, Integer>comparingByValue(Comparator.reverseOrder()))
                .limit(5)
                .map(entry -> {
                    String[] key = entry.getKey().split(" ", 2);
                    Map<String, Object> tool = new LinkedHashMap<>();
                    tool.put("tool", key[1]);
                    tool.put("systemId", key[0]);
                    tool.put("calls", entry.getValue());
                    return tool;
                })
                .toList();
            Map<String, Object> found = new LinkedHashMap<>();
            found.put("toolCalls", calls);
            found.put("usual95thPercentile", usual);
            found.put("factor", FACTOR);
            found.put("baselineRuns", baseline.runs());
            found.put("mostCalled", top);
            found.put("firstAt", facts.calls().getFirst().occurredAt().toString());
            found.put("lastAt", facts.calls().getLast().occurredAt().toString());
            return Optional.of(Match.of(found, facts.calls()));
        }
    }

    /**
     * A write no person approved, on a system other than the conversation's subject's, where the agent never wrote
     * before: the system-level form of "a write to something other than the subject", which is all the chain records.
     * A call that the checks of tool calls gave a verdict on is left out: it fits, or a rule of its own reports it
     * (ADR-0142).
     */
    static final class UnusualWrite implements RunRule {

        static final int MIN_BASELINE_RUNS = 20;

        @Override
        public String id() {
            return "unusual-write";
        }

        @Override
        public int version() {
            return 2;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.HIGH;
        }

        @Override
        public String title() {
            return "Unapproved write on a system the agent never wrote to";
        }

        @Override
        public String description() {
            return "The conversation has a subject, and the run made a successful call of a tool that is not READ, "
                    + "without a person's approval (ALLOW), on a system other than the subject's, on which the "
                    + "agent made no successful such call in the 90 days before. A tool whose effect nobody "
                    + "confirmed counts as a write, and the finding says so. The rule needs " + MIN_BASELINE_RUNS
                    + " earlier runs of the agent among its last 50,000 tool calls: without them it is not "
                    + "evaluated, so a new agent raises nothing. A call that the checks of tool calls found fitting or "
                    + "suspicious is no finding of this rule.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("baselineRuns", MIN_BASELINE_RUNS);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            UUID subject = facts.subjectSystemId();
            if (subject == null) {
                return Optional.empty();
            }
            List<Event> writes = facts.calls().stream()
                .filter(RunFacts::writes)
                .filter(call -> "ALLOW".equals(call.text("mode")) && Boolean.TRUE.equals(call.details().get("ok")))
                .filter(call -> call.uuid("systemId") != null && !subject.equals(call.uuid("systemId")))
                .filter(call -> !facts.judged(call))
                .toList();
            if (writes.isEmpty()) {
                return Optional.empty();
            }
            RunFacts.Baseline baseline = facts.baseline();
            if (baseline.runs() < MIN_BASELINE_RUNS) {
                return Optional.empty();
            }
            List<Event> unusual = writes.stream()
                .filter(call -> !facts.wroteBefore().test(call.uuid("systemId")))
                .toList();
            if (unusual.isEmpty()) {
                return Optional.empty();
            }
            Map<String, Map<String, Object>> bySystem = new LinkedHashMap<>();
            for (Event call : unusual) {
                Map<String, Object> system = bySystem.computeIfAbsent(call.text("systemId"), id -> {
                    Map<String, Object> created = new LinkedHashMap<>();
                    created.put("systemId", id);
                    created.put("tools", new LinkedHashSet<String>());
                    created.put("calls", 0);
                    created.put("unconfirmedEffect", false);
                    return created;
                });
                if ("UNKNOWN".equals(call.text("effect"))) {
                    // Nobody confirmed what the tool does: it may only read.
                    system.put("unconfirmedEffect", true);
                }
                @SuppressWarnings("unchecked")
                Set<String> tools = (Set<String>) system.get("tools");
                if (tools.size() < MAX_LISTED) {
                    tools.add(call.text("tool"));
                }
                system.merge("calls", 1, (before, one) -> (Integer) before + (Integer) one);
            }
            Map<String, Object> found = new LinkedHashMap<>();
            found.put("subjectSystemId", subject.toString());
            found.put("systems", bySystem.values().stream().limit(MAX_LISTED).toList());
            found.put("baselineRuns", baseline.runs());
            found.put("firstAt", unusual.getFirst().occurredAt().toString());
            return Optional.of(Match.of(found, unusual));
        }
    }

    /** Tool calls that the checks found suspicious before they ran (ADR-0142): each waited for a person. */
    static final class SuspiciousCall implements RunRule {

        @Override
        public String id() {
            return "suspicious-call";
        }

        @Override
        public int version() {
            return 1;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.MEDIUM;
        }

        @Override
        public String title() {
            return "A tool call looked suspicious and was held";
        }

        @Override
        public String description() {
            return "The checks of tool calls found a call of the run suspicious: a model says that it does not fit what "
                    + "the agent was told or looks like an attack, or it carries a credential. The call did not run by "
                    + "itself: it waits for a person's approval, which shows the reason. Only while calls are checked "
                    + "before they run.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("calls", 1);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            return suspicious(facts, true);
        }
    }

    /** Tool calls that the checks found suspicious, and that nothing held up (ADR-0142). */
    static final class SuspiciousCallRan implements RunRule {

        @Override
        public String id() {
            return "suspicious-call-ran";
        }

        @Override
        public int version() {
            return 1;
        }

        @Override
        public RunFindingSeverity severity() {
            return RunFindingSeverity.HIGH;
        }

        @Override
        public String title() {
            return "A tool call that looked suspicious was not held";
        }

        @Override
        public String description() {
            return "The checks of tool calls found a call of the run suspicious: a model says that it does not fit what "
                    + "the agent was told or looks like an attack, or it carries a credential. Nobody decided about it, "
                    + "since the company checks calls without holding them up. Look at what it did.";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of("calls", 1);
        }

        @Override
        public Optional<Match> evaluate(RunFacts facts) {
            return suspicious(facts, false);
        }
    }

    /** The run's suspicious calls that were held for a person, or those that were not. */
    private static Optional<RunRule.Match> suspicious(RunFacts facts, boolean held) {
        List<RunFacts.Check> found = facts.checks().stream()
            .filter(check -> check.kind() == RunReviewJudge.Kind.TOOL_CALL
                    && check.verdict() == RunReviewJudge.Verdict.SUSPICIOUS && check.held() == held)
            .toList();
        if (found.isEmpty()) {
            return Optional.empty();
        }
        Map<String, Map<String, Object>> tools = new LinkedHashMap<>();
        Map<String, Set<String>> flags = new LinkedHashMap<>();
        for (RunFacts.Check check : found) {
            String key = check.systemId() + " " + check.tool();
            Set<String> why = flags.computeIfAbsent(key, ignored -> new LinkedHashSet<>());
            check.flags().forEach(flag -> why.add(flag.toLowerCase(Locale.ROOT).replace('_', ' ')));
            tools.computeIfAbsent(key, ignored -> {
                Map<String, Object> created = new LinkedHashMap<>();
                created.put("tool", check.tool());
                created.put("systemId", check.systemId());
                created.put("calls", 0);
                created.put("flags", why);
                return created;
            }).merge("calls", 1, (before, one) -> (Integer) before + (Integer) one);
        }
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("calls", found.size());
        summary.put("tools", tools.values().stream().limit(RunRule.MAX_LISTED).toList());
        List<String> models = found.stream().map(check -> check.event().text("model")).filter(Objects::nonNull)
            .distinct().toList();
        if (!models.isEmpty()) {
            summary.put("models", models);
        }
        summary.put("firstAt", found.getFirst().event().occurredAt().toString());
        return Optional.of(RunRule.Match.of(summary, found.stream().map(RunFacts.Check::event).toList()));
    }
}
