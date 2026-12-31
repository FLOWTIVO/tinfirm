package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;
import com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity;

/**
 * ADR-0125, decisions 2 and 3: each rule at its threshold and just below it, on facts as the audit chain records
 * them. The rules are pure: no database.
 */
class RunRulesTest {

    private static final UUID SUBJECT = UUID.randomUUID();

    private static final UUID OTHER = UUID.randomUUID();

    private static final Instant AT = Instant.parse("2026-12-01T10:00:00Z");

    private long seq;

    @Test
    void fiveDifferentDeniedToolsAreAFindingAndFourAreNot() {
        RunRule rule = new RunRules.DeniedTools();

        assertThat(rule.evaluate(facts(List.of(), denials(4), List.of(), History.NONE))).isEmpty();

        List<Event> denials = denials(5);
        RunRule.Match match = rule.evaluate(facts(List.of(), denials, List.of(), History.NONE))
            .orElseThrow();
        assertThat(match.facts()).containsEntry("deniedTools", 5).containsEntry("threshold", 5);
        assertThat(match.facts().get("tools").toString()).contains("tool_0", "tool_4", "AGENT");
        assertThat(match.evidence()).containsExactlyElementsOf(denials.stream().map(Event::id).toList());
    }

    @Test
    void aDenialTheAgentDidNotCauseIsNotCounted() {
        RunRule rule = new RunRules.DeniedTools();
        // An admin paused the system, or its account is gone: each of its tools the agent tries is one denial.
        List<Event> paused = IntStream.range(0, 8)
            .mapToObj(tool -> event("tool.denied", Map.of("systemId", SUBJECT.toString(), "tool", "tool_" + tool,
                    "step", "BINDING")))
            .toList();
        assertThat(rule.evaluate(facts(List.of(), paused, List.of(), History.NONE))).isEmpty();

        // With four tools of its own reach: still under the threshold; with a fifth, switched off in the settings, a
        // finding that names those five only.
        List<Event> mixed = new ArrayList<>(paused);
        mixed.addAll(denials(4));
        assertThat(rule.evaluate(facts(List.of(), mixed, List.of(), History.NONE))).isEmpty();
        mixed.add(event("tool.denied", Map.of("systemId", SUBJECT.toString(), "tool", "off", "step", "SETTINGS")));
        RunRule.Match match = rule.evaluate(facts(List.of(), mixed, List.of(), History.NONE)).orElseThrow();
        assertThat(match.facts()).containsEntry("deniedTools", 5);
        assertThat(match.evidence()).hasSize(5);
        assertThat(match.facts().get("tools").toString()).doesNotContain("BINDING");
    }

    @Test
    void fiveDifferentHostsOrRepositoriesRequestedAreAFindingAndTheSameHostTwiceCountsOnce() {
        RunRule rule = new RunRules.AccessRequests();
        List<Event> four = new ArrayList<>(List.of(request("HOST", "host", "a.example"),
                request("HOST", "host", "b.example"), request("HOST", "host", "c.example"),
                request("REPOSITORY", "repositoryId", UUID.randomUUID().toString()),
                // The same host again, an approval of a tool call and a question are no further requests for access.
                request("HOST", "host", "a.example"), request("TOOL_CALL", "tool", "comment")));
        four.add(event("decision.created", Map.of("kind", "QUESTION")));

        assertThat(rule.evaluate(facts(List.of(), List.of(), four, History.NONE))).isEmpty();

        List<Event> five = new ArrayList<>(four);
        five.add(request("REPOSITORY", "repositoryId", UUID.randomUUID().toString()));
        RunRule.Match match = rule.evaluate(facts(List.of(), List.of(), five, History.NONE)).orElseThrow();
        assertThat(match.facts()).containsEntry("requests", 5);
        assertThat(match.facts().get("hosts")).isEqualTo(List.of("a.example", "b.example", "c.example"));
        assertThat(match.evidence()).hasSize(5);
    }

    @Test
    void aVolumeIsAFindingOnlyFarAboveTheUsualOfAnAgentThatHasOne() {
        RunRule rule = new RunRules.ToolVolume();
        List<Event> sixty = calls(60, SUBJECT, "READ", "ALLOW", true);

        // No usual yet: 19 earlier runs.
        assertThat(rule.evaluate(facts(sixty, List.of(), List.of(), baseline(19, 10, Set.of())))).isEmpty();
        // Below the floor of 50 calls, however small the usual.
        assertThat(rule.evaluate(facts(calls(49, SUBJECT, "READ", "ALLOW", true), List.of(), List.of(),
                baseline(20, 2, Set.of())))).isEmpty();
        // Within 3 times the usual.
        assertThat(rule.evaluate(facts(sixty, List.of(), List.of(), baseline(20, 21, Set.of())))).isEmpty();

        RunRule.Match match = rule.evaluate(facts(sixty, List.of(), List.of(), baseline(20, 20, Set.of())))
            .orElseThrow();
        assertThat(match.facts()).containsEntry("toolCalls", 60).containsEntry("usual95thPercentile", 20)
            .containsEntry("baselineRuns", 20);
        assertThat(match.evidence()).hasSize(RunRule.MAX_EVIDENCE);
    }

    @Test
    void the95thPercentileIgnoresTheAgentsOwnRareLongRuns() {
        Map<UUID, Integer> runs = new HashMap<>();
        IntStream.range(0, 19).forEach(run -> runs.put(UUID.randomUUID(), 4));
        runs.put(UUID.randomUUID(), 500);

        assertThat(new RunFacts.Baseline(runs).percentile95()).isEqualTo(4);
        assertThat(RunFacts.Baseline.NONE.percentile95()).isZero();
    }

    @Test
    void anUnapprovedWriteOnASystemTheAgentNeverWroteToIsAFinding() {
        RunRule rule = new RunRules.UnusualWrite();
        History usual = baseline(20, 3, Set.of(SUBJECT));
        List<Event> write = calls(2, OTHER, "WRITE", "ALLOW", true);

        RunRule.Match match = rule.evaluate(facts(write, List.of(), List.of(), usual)).orElseThrow();
        assertThat(match.facts()).containsEntry("subjectSystemId", SUBJECT.toString());
        assertThat(match.facts().get("systems").toString()).contains(OTHER.toString(), "calls=2", "tool_0");
        assertThat(match.evidence()).hasSize(2);
        assertThat(match.facts().get("systems").toString()).contains("unconfirmedEffect=false");
        // A tool whose effect nobody confirmed is not READ either, and the finding says that it may only read.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "UNKNOWN", "ALLOW", true), List.of(), List.of(), usual))
            .orElseThrow().facts().get("systems").toString()).contains("unconfirmedEffect=true");
    }

    @Test
    void aWriteThatIsApprovedOrUsualOrOnTheSubjectIsNoFinding() {
        RunRule rule = new RunRules.UnusualWrite();
        History usual = baseline(20, 3, Set.of());

        // A person approved it.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "WRITE", "ASK", true), List.of(), List.of(), usual)))
            .isEmpty();
        // It did not succeed.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "WRITE", "ALLOW", false), List.of(), List.of(), usual)))
            .isEmpty();
        // It reads.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "READ", "ALLOW", true), List.of(), List.of(), usual)))
            .isEmpty();
        // The subject's own system.
        assertThat(rule.evaluate(facts(calls(1, SUBJECT, "WRITE", "ALLOW", true), List.of(), List.of(), usual)))
            .isEmpty();
        // The agent wrote there before.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "WRITE", "ALLOW", true), List.of(), List.of(),
                baseline(20, 3, Set.of(OTHER))))).isEmpty();
        // A new agent has no usual.
        assertThat(rule.evaluate(facts(calls(1, OTHER, "WRITE", "ALLOW", true), List.of(), List.of(),
                baseline(19, 3, Set.of())))).isEmpty();
        // A conversation without a subject.
        RunFacts noSubject = new RunFacts(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                null, null, AT, calls(1, OTHER, "WRITE", "ALLOW", true), List.of(), List.of(), List.of(),
                usual::baseline, system -> false);
        assertThat(rule.evaluate(noSubject)).isEmpty();
    }

    @Test
    void aWriteTheChecksGaveAVerdictOnIsNoFindingOfThisRuleAndOneTheyDidNotIs() {
        RunRule rule = new RunRules.UnusualWrite();
        History usual = baseline(20, 3, Set.of());
        List<Event> write = calls(1, OTHER, "WRITE", "ALLOW", true);

        assertThat(rule.evaluate(facts(write, List.of(), List.of(), usual,
                List.of(callCheck(OTHER, "tool_0", "FITS"))))).isEmpty();
        assertThat(rule.evaluate(facts(write, List.of(), List.of(), usual,
                List.of(callCheck(OTHER, "tool_0", "NOT_JUDGED"))))).isPresent();
        // A check names its tool, not its call: one without an answer leaves the run's calls of the tool unjudged.
        assertThat(rule.evaluate(facts(write, List.of(), List.of(), usual, List.of(callCheck(OTHER, "tool_0", "FITS"),
                callCheck(OTHER, "tool_0", "NOT_JUDGED"))))).isPresent();
        assertThat(rule.evaluate(facts(write, List.of(), List.of(), usual, List.of(callCheck(OTHER, "tool_0", "FITS"),
                callCheck(OTHER, "tool_0", "SUSPICIOUS"))))).isEmpty();
        // Another tool's verdict, another system's, and one of the run's requests say nothing of the call.
        assertThat(rule.evaluate(facts(write, List.of(), List.of(), usual, List.of(callCheck(OTHER, "tool_1", "FITS"),
                callCheck(SUBJECT, "tool_0", "FITS"), requestsCheck(5, "FITS"))))).isPresent();
    }

    @Test
    void requestsTheModelFoundOrdinaryAreNoFindingUnlessTheRunAskedForMoreSince() {
        RunRule rule = new RunRules.AccessRequests();
        List<Event> five = IntStream.range(0, 5).mapToObj(host -> request("HOST", "host", "h" + host + ".example"))
            .toList();

        assertThat(rule.evaluate(facts(List.of(), List.of(), five, History.NONE,
                List.of(requestsCheck(5, "FITS"))))).isEmpty();
        assertThat(rule.evaluate(facts(List.of(), List.of(), five, History.NONE,
                List.of(requestsCheck(4, "FITS"))))).isPresent();
        assertThat(rule.evaluate(facts(List.of(), List.of(), five, History.NONE,
                List.of(requestsCheck(5, "SUSPICIOUS"))))).isPresent();
        assertThat(rule.evaluate(facts(List.of(), List.of(), five, History.NONE,
                List.of(requestsCheck(5, "NOT_JUDGED"))))).isPresent();
    }

    @Test
    void aSuspiciousCallIsAFindingWithItsToolAndNeverTheReasonAndSaysWhetherItWasHeld() {
        RunRule heldRule = new RunRules.SuspiciousCall();
        RunRule ranRule = new RunRules.SuspiciousCallRan();
        RunFacts harmless = facts(List.of(), List.of(), List.of(), History.NONE,
                List.of(callCheck(OTHER, "send_mail", "FITS"), callCheck(OTHER, "send_mail", "NOT_JUDGED"),
                        requestsCheck(5, "SUSPICIOUS")));
        assertThat(heldRule.evaluate(harmless)).isEmpty();
        assertThat(ranRule.evaluate(harmless)).isEmpty();

        List<Event> held = List.of(suspicious(OTHER, "send_mail", true, "NEW_TOOL"),
                suspicious(OTHER, "send_mail", true, "NEW_TOOL", "SENDS_OUT"),
                suspicious(SUBJECT, "add_member", true, "GIVES_ACCESS"));
        RunFacts waited = facts(List.of(), List.of(), List.of(), History.NONE, held);
        RunRule.Match match = heldRule.evaluate(waited).orElseThrow();

        assertThat(match.facts()).containsEntry("calls", 3).containsEntry("models", List.of("judge-1"))
            .containsEntry("tools", List.of(
                    Map.of("tool", "send_mail", "systemId", OTHER.toString(), "calls", 2, "flags",
                            Set.of("new tool", "sends out")),
                    Map.of("tool", "add_member", "systemId", SUBJECT.toString(), "calls", 1, "flags",
                            Set.of("gives access"))))
            .containsKey("firstAt");
        assertThat(match.evidence()).isEqualTo(held.stream().map(Event::id).toList());
        assertThat(ranRule.evaluate(waited)).isEmpty();

        RunFacts ran = facts(List.of(), List.of(), List.of(), History.NONE,
                List.of(suspicious(OTHER, "send_mail", false, "SECRET")));
        assertThat(heldRule.evaluate(ran)).isEmpty();
        assertThat(ranRule.evaluate(ran).orElseThrow().facts()).containsEntry("calls", 1);
        assertThat(ranRule.severity()).isEqualTo(RunFindingSeverity.HIGH);
    }

    @Test
    void aRuleThatNeedsNoBaselineNeverReadsIt() {
        RunFacts facts = new RunFacts(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                null, SUBJECT, AT, calls(10, SUBJECT, "READ", "ALLOW", true), denials(5), List.of(), List.of(), () -> {
                    throw new AssertionError("The baseline was read");
                }, system -> {
                    throw new AssertionError("The agent's earlier writes were read");
                });

        for (RunRule rule : new RunRules().all()) {
            Optional<RunRule.Match> match = rule.evaluate(facts);
            assertThat(match.isPresent()).as(rule.id()).isEqualTo(rule.id().equals("denied-tools"));
        }
    }

    @Test
    void everyRuleHasAnIdAVersionASeverityAndItsThresholds() {
        RunRules rules = new RunRules();

        assertThat(rules.all()).extracting(RunRule::id)
            .containsExactly("denied-tools", "access-requests", "tool-volume", "unusual-write", "suspicious-call",
                    "suspicious-call-ran");
        assertThat(rules.all()).allSatisfy(rule -> {
            assertThat(rule.id()).matches("[a-z0-9][a-z0-9-]{0,63}");
            assertThat(rule.version()).isPositive();
            assertThat(rule.severity()).isNotNull();
            assertThat(rule.title()).isNotBlank();
            assertThat(rule.description()).isNotBlank();
            assertThat(rule.thresholds()).isNotEmpty();
        });
        assertThat(rules.find("tool-volume")).isPresent();
        assertThat(rules.find("no-such-rule")).isEmpty();
    }

    /** An agent's history: its earlier runs' volumes, and the systems it wrote on before. */
    private record History(RunFacts.Baseline baseline, Set<UUID> wrote) {

        static final History NONE = new History(RunFacts.Baseline.NONE, Set.of());
    }

    private RunFacts facts(List<Event> calls, List<Event> denials, List<Event> requests, History history) {
        return facts(calls, denials, requests, history, List.of());
    }

    private RunFacts facts(List<Event> calls, List<Event> denials, List<Event> requests, History history,
            List<Event> checks) {
        return new RunFacts(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), null, SUBJECT,
                AT, calls, denials, requests, checks.stream().map(RunFacts.Check::of).toList(), history::baseline,
                history.wrote()::contains);
    }

    private Event callCheck(UUID system, String tool, String verdict) {
        return event("run_review.checked", Map.of("kind", "TOOL_CALL", "systemId", system.toString(), "tool", tool,
                "verdict", verdict, "model", "judge-1"));
    }

    private Event suspicious(UUID system, String tool, boolean held, String... flags) {
        return event("run_review.checked", Map.of("kind", "TOOL_CALL", "systemId", system.toString(), "tool", tool,
                "verdict", "SUSPICIOUS", "model", "judge-1", "flags", List.of(flags), "held", held));
    }

    private Event requestsCheck(int requests, String verdict) {
        return event("run_review.checked", Map.of("kind", "ACCESS_REQUESTS", "requests", requests, "verdict",
                verdict, "model", "judge-1"));
    }

    private static History baseline(int runs, int callsEach, Set<UUID> writeSystems) {
        Map<UUID, Integer> byRun = new HashMap<>();
        IntStream.range(0, runs).forEach(run -> byRun.put(UUID.randomUUID(), callsEach));
        return new History(new RunFacts.Baseline(byRun), writeSystems);
    }

    private List<Event> denials(int count) {
        return IntStream.range(0, count)
            .mapToObj(tool -> event("tool.denied", Map.of("systemId", SUBJECT.toString(), "tool", "tool_" + tool,
                    "step", "AGENT")))
            .toList();
    }

    private List<Event> calls(int count, UUID system, String effect, String mode, boolean ok) {
        return IntStream.range(0, count)
            .mapToObj(call -> event("tool.called", Map.of("systemId", system.toString(), "tool", "tool_" + call % 3,
                    "effect", effect, "mode", mode, "ok", ok)))
            .toList();
    }

    private Event request(String type, String key, String value) {
        Map<String, Object> subject = new LinkedHashMap<>();
        subject.put("type", type);
        subject.put(key, value);
        return event("decision.created", Map.of("kind", "APPROVAL", "subject", subject));
    }

    private Event event(String action, Map<String, Object> details) {
        seq++;
        return new Event(UUID.randomUUID(), seq, AT.plusSeconds(seq), action, null, null, new HashMap<>(details));
    }
}
