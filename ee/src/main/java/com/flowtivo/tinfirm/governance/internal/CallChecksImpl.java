package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCallRule;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCheckTime;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

import jakarta.annotation.PreDestroy;
import tools.jackson.databind.node.ObjectNode;

/**
 * The checks of tool calls ({@code RUN_REVIEW}, ADR-0142), as the company set them ({@link RunReviewSettingsStore}):
 * <ol>
 * <li>The fixed rules ({@link CallRules}) and, if one is chosen, the model that looks at every call. A call none of them
 * flags runs. A credential in it needs no model: a person decides.</li>
 * <li>The model that judges flagged calls reads what flagged it and answers. The last model that answered decides; when
 * none did, the setting does.</li>
 * </ol>
 * Before a call runs it waits for this; with {@code AFTER_CALL} it does not, and only the record says what was found. A
 * check is recorded when something was flagged or could not be checked ({@code run_review.checked}): an everyday call
 * leaves no event of its own beside {@code tool.called}.
 */
@Component
class CallChecksImpl implements CallChecks {

    private static final Logger log = LoggerFactory.getLogger(CallChecksImpl.class);

    /** How long a check waits for its models when no call waits for it. */
    static final Duration UNHURRIED = Duration.ofSeconds(30);

    /** How many checks that no call waits for are under way on this replica at most. */
    static final int MOST_LATER = 100;

    /** A model that did not answer a check of every call is left alone so long: the calls after it do not wait too. */
    static final Duration PAUSE = Duration.ofSeconds(30);

    /** The code of a check nobody was asked about: the rules flagged the call, and no model is chosen. */
    static final String NO_MODEL = "NO_MODEL";

    /** The code of a check that no call waited for, when too many were under way. */
    static final String BUSY = "BUSY";

    /** What a model that names no risk adds to the flags. */
    static final String MODEL = "MODEL";

    private static final Verdict RUNS = new Verdict.Runs();

    private final RunReviewSettingsStore settings;

    private final CallRules rules;

    private final ConversationWords words;

    private final Systems systems;

    private final RunReviewJudge judge;

    private final Licensing licensing;

    private final SystemTransactions transactions;

    private final ExecutorService executor = Executors
        .newThreadPerTaskExecutor(Thread.ofVirtual().name("call-checks-", 0).factory());

    private final Semaphore room = new Semaphore(MOST_LATER);

    /** The models that did not answer a check of every call, by company, and until when they are left alone. */
    private final Map<String, Long> paused = new ConcurrentHashMap<>();

    /** The calls nothing flagged that could not be checked, by run, model and code: recorded once each. */
    private final Recent unchecked = new Recent();

    CallChecksImpl(RunReviewSettingsStore settings, CallRules rules, ConversationWords words, Systems systems,
            RunReviewJudge judge, Licensing licensing, SystemTransactions transactions) {
        this.settings = settings;
        this.rules = rules;
        this.words = words;
        this.systems = systems;
        this.judge = judge;
        this.licensing = licensing;
        this.transactions = transactions;
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    /**
     * A call to check.
     *
     * @param every whether the model that looks at every call is to look at this one
     * @param words what was said; null when no model is to be asked
     */
    private record Look(RunReviewSettingsStore.SettingsRow row, List<CallRules.Flag> flags, boolean every,
            ConversationWords.@Nullable Words words, @Nullable ObjectNode content) {

        RunReviewSettingsStore.Checks checks() {
            return row.checks();
        }

        boolean credential() {
            return flags.stream().anyMatch(flag -> flag.rule() == RunReviewCallRule.SECRET);
        }
    }

    @Override
    public Verdict check(Call call, Duration within) {
        if (!licensing.has(Feature.RUN_REVIEW)) {
            return RUNS;
        }
        Look look = transactions.inCompany(call.companyId(), () -> look(call)).orElse(null);
        if (look == null) {
            return RUNS;
        }
        if (look.checks().checked() == RunReviewCheckTime.AFTER_CALL) {
            later(call, look);
            return RUNS;
        }
        String held = checked(call, look, within);
        return held != null ? new Verdict.Held(held) : RUNS;
    }

    /** What is to be checked of the call: empty when the checks are off, or nothing flags it and no model looks. */
    private Optional<Look> look(Call call) {
        RunReviewSettingsStore.SettingsRow row = settings.of(call.companyId());
        RunReviewSettingsStore.Checks checks = row.checks();
        if (checks.off()) {
            return Optional.empty();
        }
        List<CallRules.Flag> flags = rules.flags(call, checks.rules());
        boolean every = checks.everyCallModel() != null && (call.changes() || checks.checkReads());
        if (flags.isEmpty() && !every) {
            return Optional.empty();
        }
        Look bare = new Look(row, flags, every, null, null);
        if (bare.credential() || !every && checks.flaggedCallModel() == null) {
            return Optional.of(bare);
        }
        return words.of(call.companyId(), call.conversationId())
            .map(said -> new Look(row, flags, every, said, RunReviewJudge.call(systems
                .find(call.companyId(), call.systemId()).map(SystemInfo::name).orElse(""), call.tool(), call.what(),
                    call.arguments())));
    }

    /** Checks a call that does not wait for it. A server that stops meanwhile loses the check. */
    private void later(Call call, Look look) {
        if (!room.tryAcquire()) {
            record(call, look, new Outcome(names(look.flags()), RunReviewJudge.Verdict.NOT_JUDGED, null, BUSY));
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    checked(call, look, UNHURRIED);
                }
                catch (RuntimeException ex) {
                    log.warn("A call of {} of conversation {} could not be checked", call.name(),
                            call.conversationId(), ex);
                }
                finally {
                    room.release();
                }
            });
        }
        catch (RejectedExecutionException ex) {
            // The server is stopping.
            room.release();
        }
    }

    /**
     * What the checks of a call came to.
     *
     * @param flags what flagged it: the rules, and the risks the first model saw
     * @param model whose verdict it is; null for a rule's, or none
     * @param code  why a model gave no verdict; null when each asked one did
     */
    private record Outcome(List<String> flags, RunReviewJudge.Verdict verdict, @Nullable String model,
            @Nullable String code) {
    }

    /** Checks the call and records what was found; why a person decides whether it runs, or null. */
    private @Nullable String checked(Call call, Look look, Duration within) {
        long deadline = System.nanoTime() + within.toNanos();
        List<String> flags = new ArrayList<>(names(look.flags()));
        List<String> why = new ArrayList<>(look.flags().stream().map(CallRules.Flag::why).toList());
        if (look.credential()) {
            record(call, look, new Outcome(flags, RunReviewJudge.Verdict.SUSPICIOUS, null, null));
            return String.join(" ", why);
        }
        String everyModel = look.every() ? look.checks().everyCallModel() : null;
        String flaggedModel = look.checks().flaggedCallModel();
        RunReviewJudge.Judgement first = everyModel != null
                ? first(call, look, everyModel, flaggedModel != null ? within.dividedBy(2) : within) : null;
        if (first != null && first.verdict() == RunReviewJudge.Verdict.SUSPICIOUS) {
            flags.addAll(first.risks().isEmpty() ? List.of(MODEL) : first.risks());
            why.add("A first model that looks at every call says: " + first.reason());
        }
        if (flags.isEmpty()) {
            if (first != null && first.code() != null
                    && unchecked.add(call.runId() + " " + everyModel + " " + first.code())) {
                record(call, look, new Outcome(flags, first.verdict(), everyModel, first.code()));
            }
            return null;
        }
        RunReviewJudge.Judgement last = first;
        String model = everyModel;
        String code = first != null ? first.code() : NO_MODEL;
        if (flaggedModel != null) {
            RunReviewJudge.Judgement second = judge.judge(step(call), look.row(), flaggedModel, words(look),
                    content(look), why, Duration.ofNanos(Math.max(1, deadline - System.nanoTime())));
            code = second.code();
            if (second.answered() || last == null || !last.answered()) {
                last = second;
                model = flaggedModel;
            }
        }
        RunReviewJudge.Verdict verdict = last != null ? last.verdict() : RunReviewJudge.Verdict.NOT_JUDGED;
        record(call, look, new Outcome(flags, verdict, last != null ? model : null, code));
        return switch (verdict) {
            case FITS -> null;
            case SUSPICIOUS -> "An AI model found it suspicious: " + last.reason();
            case NOT_JUDGED -> look.checks().holdUnanswered() ? String.join(" ", look.flags().stream()
                .map(CallRules.Flag::why).toList()) + (last != null ? " No AI model could check it." : "") : null;
        };
    }

    /** What the model that looks at every call says of this one: at once that it gave no answer, soon after it gave none. */
    private RunReviewJudge.Judgement first(Call call, Look look, String model, Duration within) {
        String key = call.companyId() + " " + model;
        Long until = paused.get(key);
        if (until != null && System.nanoTime() - until < 0) {
            return RunReviewJudge.Judgement.notJudged("FAILED", "It did not answer a moment ago");
        }
        RunReviewJudge.Judgement judged = judge.judge(step(call), look.row(), model, words(look), content(look),
                List.of(), within);
        if ("FAILED".equals(judged.code())) {
            paused.put(key, System.nanoTime() + PAUSE.toNanos());
        }
        else {
            paused.remove(key);
        }
        return judged;
    }

    private void record(Call call, Look look, Outcome outcome) {
        boolean held = look.checks().checked() == RunReviewCheckTime.BEFORE_CALL
                && (outcome.verdict() == RunReviewJudge.Verdict.SUSPICIOUS
                        || outcome.verdict() == RunReviewJudge.Verdict.NOT_JUDGED && !look.flags().isEmpty()
                                && look.checks().holdUnanswered());
        judge.record(step(call), outcome.flags(), outcome.verdict(), outcome.model(), outcome.code(), held);
    }

    private static List<String> names(List<CallRules.Flag> flags) {
        return flags.stream().map(flag -> flag.rule().name()).toList();
    }

    private static ConversationWords.Words words(Look look) {
        return Objects.requireNonNull(look.words());
    }

    private static ObjectNode content(Look look) {
        return Objects.requireNonNull(look.content());
    }

    private static RunReviewJudge.Step step(Call call) {
        return new RunReviewJudge.Step(RunReviewJudge.Kind.TOOL_CALL, call.companyId(), call.conversationId(),
                call.runId(), call.agentId(), call.systemId(), call.tool(), 0);
    }
}
