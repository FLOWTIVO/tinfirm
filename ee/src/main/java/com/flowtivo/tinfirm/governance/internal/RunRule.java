package com.flowtivo.tinfirm.governance.internal;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;
import com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity;

/**
 * A rule of the security review of runs (ADR-0125): deterministic, with no model, a pure function of a run's
 * {@link RunFacts}. A change of what it matches is a new {@link #version}.
 */
interface RunRule {

    /** The most audit events a finding names as its evidence ({@code run_finding_evidence_ck}). */
    int MAX_EVIDENCE = 50;

    /** The most entries of a list among a finding's facts. */
    int MAX_LISTED = 20;

    String id();

    int version();

    RunFindingSeverity severity();

    String title();

    String description();

    /** The thresholds, by name, as the rules' page shows them. */
    Map<String, Number> thresholds();

    /** The match, when the run's facts meet the thresholds. */
    Optional<Match> evaluate(RunFacts facts);

    /**
     * What a rule found in a run.
     *
     * @param facts    what makes the finding readable: counts, tool names, ids, hosts and the thresholds met
     * @param evidence the audit events it rests on, at most {@value #MAX_EVIDENCE}
     */
    record Match(Map<String, Object> facts, List<UUID> evidence) {

        static Match of(Map<String, Object> facts, List<Event> events) {
            return new Match(facts, events.stream().limit(MAX_EVIDENCE).map(Event::id).toList());
        }
    }
}
