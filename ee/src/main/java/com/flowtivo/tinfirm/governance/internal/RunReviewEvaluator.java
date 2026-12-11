package com.flowtivo.tinfirm.governance.internal;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.time.TimeSource;

import tools.jackson.databind.json.JsonMapper;

/**
 * Evaluates rules for one run, on its events up to a position of the chain (ADR-0125, decisions 5 and 6), and stores
 * a finding for each that matches, unless the run has one of that rule already. Every rule is evaluated before
 * anything is stored. A rule that throws in its own code is logged and skipped for the run, and the others go on; a
 * rule whose read of the chain fails ends the run's evaluation with that failure, since the database has aborted
 * the transaction: nothing of the run is stored, and the worker tries the run again. A finding is audited as
 * {@code run_finding.opened}, by SYSTEM. In the caller's transaction and tenant context, which is the worker's,
 * never a run's.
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
    int evaluate(UUID companyId, UUID runId, long uptoSeq, List<RunRule> rules, @Nullable UUID jobId) {
        Optional<RunFacts> read = reader.read(companyId, runId, uptoSeq);
        if (read.isEmpty()) {
            return 0;
        }
        RunFacts facts = read.get();
        Map<RunRule, RunRule.Match> matches = new LinkedHashMap<>();
        for (RunRule rule : rules) {
            try {
                rule.evaluate(facts).ifPresent(match -> matches.put(rule, match));
            }
            catch (DataAccessException | TransactionException ex) {
                // A read of the chain failed inside the rule: the transaction is no longer usable.
                throw ex;
            }
            catch (RuntimeException ex) {
                log.warn("The rule {} v{} failed for run {} and was skipped", rule.id(), rule.version(),
                        facts.runId(), ex);
            }
        }
        int raised = 0;
        for (Map.Entry<RunRule, RunRule.Match> match : matches.entrySet()) {
            if (raise(facts, match.getKey(), match.getValue(), jobId)) {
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
