package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentAccessUsage;
import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

/**
 * The check of unusual tool calls ({@code RUN_REVIEW}, ADR-0142): with a model chosen, a call of a tool the agent has not
 * used on that system in the last {@link #PERIOD} is judged ({@link RunReviewJudge}), and so is every later call of that
 * tool in the same run, so that a harmless first call opens nothing. Whether it is unusual is read from the counts of
 * the agent's access review (ADR-0128), by their key.
 */
@Component
class CallChecksImpl implements CallChecks {

    /** How far back a use of the tool makes it usual, as the review's baseline (ADR-0125). */
    static final Duration PERIOD = RunFactsReader.BASELINE_PERIOD;

    private static final Verdict NOT_ASKED = new Verdict.NotAsked();

    private final RunReviewSettingsStore settings;

    private final AgentAccessUsage usage;

    private final ObjectProvider<AuditRunEvents> events;

    private final ConversationWords words;

    private final Systems systems;

    private final RunReviewJudge judge;

    private final Licensing licensing;

    private final SystemTransactions transactions;

    private final TimeSource time;

    CallChecksImpl(RunReviewSettingsStore settings, AgentAccessUsage usage, ObjectProvider<AuditRunEvents> events,
            ConversationWords words, Systems systems, RunReviewJudge judge, Licensing licensing,
            SystemTransactions transactions, TimeSource time) {
        this.settings = settings;
        this.usage = usage;
        this.events = events;
        this.words = words;
        this.systems = systems;
        this.judge = judge;
        this.licensing = licensing;
        this.transactions = transactions;
        this.time = time;
    }

    /** An unusual call, with what the model needs to judge it. */
    private record Unusual(String model, ConversationWords.Words words, String system) {
    }

    @Override
    public Verdict check(Call call, Duration within) {
        if (!licensing.has(Feature.RUN_REVIEW)) {
            return NOT_ASKED;
        }
        Optional<Unusual> found = transactions.inCompany(call.companyId(), () -> unusual(call));
        if (found.isEmpty()) {
            return NOT_ASKED;
        }
        Unusual unusual = found.get();
        RunReviewJudge.Judgement judged = judge.judge(
                new RunReviewJudge.Step(RunReviewJudge.Kind.TOOL_CALL, call.companyId(), call.conversationId(),
                        call.runId(), call.agentId(), call.systemId(), call.tool(), 0),
                unusual.model(), unusual.words(),
                RunReviewJudge.call(unusual.system(), call.tool(), call.what(), call.arguments()), within);
        return switch (judged.verdict()) {
            case FITS -> new Verdict.Fits();
            case SUSPICIOUS -> new Verdict.Suspicious(String.valueOf(judged.reason()));
            case NOT_JUDGED -> new Verdict.NotJudged();
        };
    }

    private Optional<Unusual> unusual(Call call) {
        UUID companyId = call.companyId();
        String model = settings.model(companyId).orElse(null);
        if (model == null) {
            return Optional.empty();
        }
        LocalDate since = time.now().minus(PERIOD).atZone(ZoneOffset.UTC).toLocalDate();
        if (usage.calledSince(companyId, call.agentId(), call.systemId(), call.tool(), since)
                && (call.runId() == null || !events.getObject()
                    .callChecked(companyId, call.runId(), call.systemId(), call.tool()))) {
            return Optional.empty();
        }
        return words.of(companyId, call.conversationId())
            .map(said -> new Unusual(model, said, systems.find(companyId, call.systemId())
                .map(SystemInfo::name)
                .orElse("")));
    }
}
