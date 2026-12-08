package com.flowtivo.tinfirm.governance.internal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.time.TimeSource;

import tools.jackson.databind.json.JsonMapper;

/**
 * Evaluates rules for one run, as of one of its {@code run.finished} events (ADR-0125, decisions 5 and 6), and stores
 * a finding for each that matches, unless the run has one of that rule already. A rule that throws is logged and
 * skipped for the run; the others go on. A finding is audited as {@code run_finding.opened}, by SYSTEM. In the
 * caller's transaction and tenant context, which is the worker's, never a run's.
 */
@Component
class RunReviewEvaluator {

    private static final Logger log = LoggerFactory.getLogger(RunReviewEvaluator.class);

    static final String TARGET = "run_finding";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final RunFactsReader reader;

    private final RunReviewStore store;

    private final AuditLog auditLog;

    private final TimeSource time;

    RunReviewEvaluator(RunFactsReader reader, RunReviewStore store, AuditLog auditLog, TimeSource time) {
        this.reader = reader;
        this.store = store;
        this.auditLog = auditLog;
        this.time = time;
    }

    /**
     * @param jobId the job over past runs that evaluates; null when the run just ended
     * @return how many findings were raised
     */
    int evaluate(UUID companyId, Event end, List<RunRule> rules, @Nullable UUID jobId) {
        Optional<RunFacts> read = reader.read(companyId, end);
        if (read.isEmpty()) {
            return 0;
        }
        RunFacts facts = read.get();
        int raised = 0;
        for (RunRule rule : rules) {
            Optional<RunRule.Match> match;
            try {
                match = rule.evaluate(facts);
            }
            catch (RuntimeException ex) {
                log.warn("The rule {} v{} failed for run {} and was skipped", rule.id(), rule.version(),
                        facts.runId(), ex);
                continue;
            }
            if (match.isPresent() && raise(facts, rule, match.get(), jobId)) {
                raised++;
            }
        }
        return raised;
    }

    private boolean raise(RunFacts facts, RunRule rule, RunRule.Match match, @Nullable UUID jobId) {
        RunReviewStore.FindingRow finding = new RunReviewStore.FindingRow(Ids.newId(), facts.companyId(), rule.id(),
                rule.version(), rule.severity().name(), facts.runId(), facts.conversationId(), facts.agentId(),
                facts.triggerId(), facts.endedAt(), time.now(), jobId, JSON.writeValueAsString(match.facts()),
                match.evidence(), "OPEN", null, null, null);
        if (!store.insert(finding)) {
            return false;
        }
        auditLog.record(AuditRecord.company(facts.companyId(), AuditAction.RUN_FINDING_OPENED, Actor.SYSTEM)
            .target(TARGET, finding.id())
            .detail("ruleId", rule.id())
            .detail("ruleVersion", rule.version())
            .detail("severity", rule.severity().name())
            .detail("runId", facts.runId().toString())
            .detail("conversationId", facts.conversationId().toString())
            .detail("agentId", facts.agentId().toString())
            .detail("jobId", jobId != null ? jobId.toString() : null)
            .build());
        log.info("The rule {} v{} matched run {} of conversation {}", rule.id(), rule.version(), facts.runId(),
                facts.conversationId());
        return true;
    }
}
