package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * Has the company's model judge a run's many requests for access before the rule {@code access-requests} is evaluated for
 * the run (ADR-0142): an agent that fetches its packages asks for as many hosts as one that looks for a way out, and only
 * the words tell them apart. The model is the one whose verdict counts for tool calls; while their checks are off, none is
 * asked. The verdict is an event of the run ({@code run_review.checked}), which the rule reads with the others, so that a
 * rule stays a function of the chain and a job over past runs asks the model once for a run. A run that is not judged is
 * a finding, as without a model.
 */
@Component
class AccessRequestCheck {

    private static final Logger log = LoggerFactory.getLogger(AccessRequestCheck.class);

    /** How long the review waits for the model: nobody waits for it. */
    static final Duration WITHIN = Duration.ofSeconds(30);

    private final RunReviewSettingsStore settings;

    private final RunFactsReader reader;

    private final RunReviewStore store;

    private final ConversationWords words;

    private final RunReviewJudge judge;

    private final SystemTransactions transactions;

    AccessRequestCheck(RunReviewSettingsStore settings, RunFactsReader reader, RunReviewStore store,
            ConversationWords words, RunReviewJudge judge, SystemTransactions transactions) {
        this.settings = settings;
        this.reader = reader;
        this.store = store;
        this.words = words;
        this.judge = judge;
        this.transactions = transactions;
    }

    private record Asked(RunReviewSettingsStore.SettingsRow row, String model, RunReviewJudge.Step step,
            ConversationWords.Words words, List<ConversationWords.AccessRequest> requests) {
    }

    /**
     * Judges the run's requests, when a model is chosen, the rule is one of {@code rules} and would match, and no model
     * was asked about as many requests of the run before. Outside any transaction. A failure is logged and judges nothing.
     */
    void check(UUID companyId, UUID runId, long uptoSeq, List<RunRule> rules) {
        if (rules.stream().noneMatch(rule -> rule.id().equals(RunRules.AccessRequests.ID))) {
            return;
        }
        try {
            Optional<Asked> found = transactions.inCompany(companyId, () -> asked(companyId, runId, uptoSeq));
            found.ifPresent(asked -> {
                RunReviewJudge.Judgement judged = judge.judge(asked.step(), asked.row(), asked.model(), asked.words(),
                        RunReviewJudge.requests(asked.requests()), List.of(), WITHIN);
                judge.record(asked.step(), List.of(), judged.verdict(), asked.model(), judged.code(), null);
            });
        }
        catch (RuntimeException ex) {
            log.warn("The requests for access of run {} of company {} could not be judged", runId, companyId, ex);
        }
    }

    private Optional<Asked> asked(UUID companyId, UUID runId, long uptoSeq) {
        RunReviewSettingsStore.SettingsRow row = settings.of(companyId);
        String model = row.checks().judge().orElse(null);
        RunFacts facts = model != null ? reader.read(companyId, runId, uptoSeq).orElse(null) : null;
        if (model == null || facts == null) {
            return Optional.empty();
        }
        int requests = RunRules.AccessRequests.requested(facts);
        if (requests < RunRules.AccessRequests.MIN_REQUESTS
                || facts.checks().stream().anyMatch(check -> check.requests() >= requests)
                || store.found(companyId, RunRules.AccessRequests.ID, runId)) {
            return Optional.empty();
        }
        // What was said is gone (retention, an erasure): nothing to judge the requests by.
        return words.of(companyId, facts.conversationId())
            .filter(said -> !said.said().isEmpty() || said.trigger() != null)
            .map(said -> new Asked(row, model, new RunReviewJudge.Step(RunReviewJudge.Kind.ACCESS_REQUESTS, companyId,
                    facts.conversationId(), runId, facts.agentId(), null, null, requests), said,
                    words.accessRequests(companyId, runId)));
    }
}
