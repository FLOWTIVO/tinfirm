package com.flowtivo.tinfirm.conversation.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentCandidates;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.shared.api.model.AgentTestOutput;
import com.flowtivo.tinfirm.shared.api.model.AgentTestResult;
import com.flowtivo.tinfirm.shared.api.model.AgentTestState;
import com.flowtivo.tinfirm.shared.api.model.AgentTestWrite;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

/**
 * The two results of a test (ADR-0138, decision 6), as a person compares them: what the agent answered, and what it
 * wrote, or would have written. Tinfirm says nothing about which is better. In the caller's transaction and tenant
 * context.
 */
@Component
class AgentTestResults {

    private final AgentTestStore tests;

    private final ConversationStore conversations;

    private final RunReads runs;

    private final ProposalStore proposals;

    private final ToolCallStore calls;

    private final OutputStore outputs;

    private final Systems systems;

    private final TimeSource time;

    private final Duration journalKept;

    AgentTestResults(AgentTestStore tests, ConversationStore conversations, RunReads runs,
            ProposalStore proposals, ToolCallStore calls, OutputStore outputs, Systems systems, TimeSource time,
            @Value("${tinfirm.conversation.tool-journal.retention:P7D}") Duration journalKept) {
        this.tests = tests;
        this.conversations = conversations;
        this.runs = runs;
        this.proposals = proposals;
        this.calls = calls;
        this.outputs = outputs;
        this.systems = systems;
        this.time = time;
        this.journalKept = journalKept;
    }

    /** The test's own result: of its one turn, and of those that told it its tester's answers. */
    AgentTestResult after(AgentTestStore.TestRow test, AgentCandidates.Candidate candidate) {
        return ofTest(conversations.find(test.companyId(), test.conversationId()).orElseThrow(), test, candidate);
    }

    /**
     * What stands beside it: what the conversation the case came from answered at its first turn, or for a written
     * request the tester's test before; null when there is none, or it was erased.
     */
    @Nullable AgentTestResult before(ConversationsImpl.Caller caller, AgentTestStore.TestRow test,
            TestRequests.Words words, Function<AgentTestStore.TestRow, AgentCandidates.Candidate> candidates) {
        AgentTestStore.Source source = test.start().source();
        if (source == null) {
            return tests.before(test).map(row -> ofTest(conversations.find(row.companyId(), row.conversationId())
                .orElseThrow(), row, candidates.apply(row))).orElse(null);
        }
        ConversationStore.ConversationRow row = conversations.find(test.companyId(), source.conversationId())
            .orElseThrow();
        if (row.erasedAt() != null) {
            return null;
        }
        UUID first = words.runId() != null ? words.runId() : source.runId();
        return lastTry(runs.ofConversation(row.companyId(), row.id()), first)
            .map(turn -> result(row, List.of(turn)).conversationId(caller.sees(row.info()) ? row.id() : null))
            .orElse(null);
    }

    /** The turn that began with this run, as its last retry left it. */
    static Optional<RunInfo> lastTry(List<RunInfo> turns, UUID runId) {
        RunInfo last = null;
        for (RunInfo turn : turns) {
            if (turn.id().equals(runId)) {
                last = turn;
            }
            else if (last != null) {
                if (turn.turnReason() != TurnReason.RETRY) {
                    break;
                }
                last = turn;
            }
        }
        return Optional.ofNullable(last);
    }

    static boolean ended(RunStatus status) {
        return status != RunStatus.QUEUED && status != RunStatus.RUNNING;
    }

    private AgentTestResult ofTest(ConversationStore.ConversationRow row, AgentTestStore.TestRow test,
            AgentCandidates.Candidate candidate) {
        return result(row, runs.ofConversation(row.companyId(), row.id())).conversationId(row.id())
            .state(AgentTestState.fromValue(test.state().name()))
            .version(candidate.baseVersion())
            .changed(ConversationViews.changed(candidate));
    }

    /** What these turns of the conversation, the last of which counts for its end, answered and wrote. */
    private AgentTestResult result(ConversationStore.ConversationRow row, List<RunInfo> turns) {
        ConversationInfo conversation = row.info();
        UUID companyId = conversation.companyId();
        Set<UUID> ids = turns.stream().map(RunInfo::id).collect(Collectors.toSet());
        RunInfo last = turns.isEmpty() ? null : turns.getLast();
        List<Wrote> wrote = conversation.shadow() ? held(row.id(), ids) : made(ids);
        boolean known = conversation.shadow() || last == null || last.finishedAt() == null
                || last.finishedAt().isAfter(time.now().minus(journalKept)) || ids.stream().allMatch(calls::anyOfRun);
        Map<UUID, SystemInfo> infos = systems.findAll(companyId, wrote.stream()
            .map(Wrote::systemId)
            .filter(id -> id != null)
            .distinct()
            .toList());
        List<AgentTestWrite> writes = new ArrayList<>();
        for (Wrote write : wrote) {
            SystemInfo system = write.systemId() != null ? infos.get(write.systemId()) : null;
            writes.add(new AgentTestWrite(write.tool(), conversation.shadow())
                .systemName(system != null ? system.name() : null)
                .target(write.target())
                .arguments(write.arguments())
                .summary(write.summary()));
        }
        List<AgentTestOutput> made = outputs.ofConversation(row.id()).stream()
            .filter(output -> output.runId() != null && ids.contains(output.runId()))
            .map(output -> new AgentTestOutput(output.kind().name(), output.title()).url(output.url()))
            .toList();
        Instant at = last != null ? last.createdAt() : conversation.createdAt();
        return new AgentTestResult(state(last), writes, known, new ArrayList<>(made), at.atOffset(ZoneOffset.UTC))
            .answer(answer(companyId, row.id(), ids))
            .problem(last != null && last.failureMessage() != null ? last.failureMessage()
                    : last != null ? last.failureClass() : null)
            .durationSeconds(seconds(turns));
    }

    private static AgentTestState state(@Nullable RunInfo last) {
        if (last == null) {
            return AgentTestState.CANCELLED;
        }
        return switch (last.status()) {
            case QUEUED, RUNNING -> AgentTestState.RUNNING;
            case SUCCEEDED -> AgentTestState.DONE;
            case CANCELLED -> AgentTestState.CANCELLED;
            default -> AgentTestState.FAILED;
        };
    }

    /** The agent's last message of these turns; for a turn that ended on its questions, all of that turn's. */
    private @Nullable String answer(UUID companyId, UUID conversationId, Set<UUID> turns) {
        List<ConversationStore.MessageRow> said = conversations.messages(companyId, conversationId).stream()
            .filter(message -> "AGENT".equals(message.kind()) && message.runId() != null
                    && turns.contains(message.runId()))
            .toList();
        if (said.isEmpty()) {
            return null;
        }
        ConversationStore.MessageRow last = said.getLast();
        return last.decisionId() == null ? last.body() : said.stream()
            .filter(message -> message.decisionId() != null && last.runId().equals(message.runId()))
            .map(ConversationStore.MessageRow::body)
            .collect(Collectors.joining("\n\n"));
    }

    private static @Nullable Integer seconds(List<RunInfo> turns) {
        long seconds = 0;
        boolean ran = false;
        for (RunInfo turn : turns) {
            if (turn.startedAt() != null && turn.finishedAt() != null) {
                seconds += Duration.between(turn.startedAt(), turn.finishedAt()).toSeconds();
                ran = true;
            }
        }
        return ran ? (int) seconds : null;
    }

    private record Wrote(@Nullable UUID systemId, String tool, @Nullable String target, @Nullable String summary,
            @Nullable Map<String, Object> arguments) {
    }

    private List<Wrote> held(UUID conversationId, Set<UUID> turns) {
        return proposals.ofConversation(conversationId).stream()
            .filter(proposal -> proposal.runId() != null && turns.contains(proposal.runId()))
            .map(proposal -> new Wrote(proposal.systemId(), proposal.tool(), proposal.target(), proposal.summary(),
                    Proposals.arguments(proposal)))
            .toList();
    }

    private List<Wrote> made(Set<UUID> turns) {
        return calls.writesOf(turns).stream()
            .map(call -> new Wrote(call.systemId(), call.tool(), null, null, null))
            .toList();
    }
}
